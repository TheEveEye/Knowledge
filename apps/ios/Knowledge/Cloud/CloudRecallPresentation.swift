import Foundation

/// Explicitly maps the v1 JSON contract into the existing, presentation-only Recall values.
@MainActor enum CloudRecallPresentation {
    // Review commits invalidate the dashboard and its schedule data. Retain
    // only source references for the small session queue, never target state.
    @MainActor struct SessionSources {
        private var revision: UUID?
        private var rows: [String: CloudJSON] = [:]

        mutating func update(from value: CloudJSON, library: CloudLibraryStore) {
            let session = value.value("session")
            guard !session.value("finished").flag, let subject = library.activeSubject,
                  subject.id == library.loadedSubjectID, subject.id == UUID(uuidString: session.text("subjectID")) else {
                self = SessionSources()
                return
            }
            if revision != subject.revisionID { rows.removeAll(); revision = subject.revisionID }
            let materials = library.recall.value("materials").array
            guard !materials.isEmpty else { return }
            let queue = Set(session.value("state").value("queue").array.compactMap(\.string))
            rows.removeAll(keepingCapacity: true)
            for row in materials where queue.contains(row.text("id")) && row.value("current").flag {
                rows[row.text("id")] = .object([
                    "id": row.value("id"), "entityID": row.value("entityID"), "signature": row.value("signature"),
                    "snapshot": .object(["evidence": row.value("snapshot").value("evidence")])
                ])
            }
        }

        func sources(for question: CloudJSON, target: String, library: CloudLibraryStore) -> [CloudJSON]? {
            guard let revision, revision == library.activeSubject?.revisionID else { return nil }
            let signatures = question.value("targetSignatures")
            let keys = Set(question.value("criteria").array.map { $0.text("unitKey") }).union([target])
            guard keys.allSatisfy({ !signatures.text($0).isEmpty && rows[$0]?.text("signature") == signatures.text($0) }) else { return nil }
            return keys.compactMap { rows[$0] }
        }
    }

    static func upcoming(_ value: CloudJSON, library: CloudLibraryStore, sessionID: String, sources: SessionSources) throws -> [RecallSessionState] {
        try value.value("upcoming").array.map { item in
            var wire = value.object, session = value.value("session").object, raw = session["state"]?.object ?? [:]
            raw["index"] = item.value("index"); raw["episode"] = item.value("episode"); raw["lastEventID"] = .null
            session["state"] = .object(raw); session["finished"] = .bool(false)
            wire["session"] = .object(session); wire["question"] = item.value("episode").value("question")
            return try state(.object(wire), library: library, sessionID: sessionID, sources: sources)
        }
    }
    static func state(_ value: CloudJSON, library: CloudLibraryStore, sessionID: String, sources: SessionSources) throws -> RecallSessionState {
        let session = value.value("session"), raw = session.value("state"), summary = value.value("summary")
        var result = RecallSessionState(episode: nil)
        result.completed = summary.value("completed").int; result.independent = summary.value("independent").int
        result.supported = summary.value("supported").int; result.needsPractice = summary.value("needsPractice").int
        result.skipped = summary.value("skipped").int; result.additionalRecalled = summary.value("additionalRecalled").int
        let episode = raw.value("episode")
        let preservesAnswer = episode.value("assessmentPending").flag || !episode.value("turns").array.isEmpty || episode.value("draft") != .null
        if !preservesAnswer { result.lastReviewEventID = UUID(uuidString: raw.text("lastEventID")) }
        guard !session.value("finished").flag, value.value("question") != .null else { return result }
        let wireQuestion = value.value("question")
        guard let targetID = UUID(uuidString: episode.text("targetID")) else { throw KnowledgeAccountError.invalidResponse }
        // An integrated question may advance several targets. Use the actual
        // queue slot, including the server-provided index for a preloaded episode.
        let queue = raw.value("queue").array
        if case .number(let offset) = raw.value("index"), let index = Int(exactly: offset),
           queue.indices.contains(index), UUID(uuidString: queue[index].string ?? "") == targetID {
            result.targetPosition = (index + 1, queue.count)
        }
        let key = targetID.uuidString.lowercased()
        let question = try question(wireQuestion, targetID: key, library: library,
                                    bank: sources.sources(for: wireQuestion, target: key, library: library))
        var current = RecallEpisode(targetID: targetID, question: question)
        current.voiceAssistanceBeforeAnswer = episode.value("voiceAssistanceBeforeAnswer").flag
        let assessments = episode.value("assessments").array, turns = episode.value("turns").array
        current.turns = try turns.enumerated().map { index, turn in
            let input = try input(turn.value("input"))
            var result = RecallTurn(id: LibraryCoding.stableID(sessionID + "/turn/\(index)/" + turn.text("submittedAt")), prompt: turn.text("prompt"),
                kind: RecallPromptKind(rawValue: turn.text("kind")) ?? .initial, answer: turn.text("answer"), input: input)
            if assessments.indices.contains(index) { result.assessment = try assessment(assessments[index]) }
            if index == turns.count - 1, assessments.count > turns.count, let latest = assessments.last { result.assessment = try assessment(latest) }
            return result
        }
        current.phase = episode.value("assessmentPending").flag ? "awaiting" : current.turns.isEmpty || current.lastAssessment?.followUp != nil ? "answer" : "feedback"
        current.initialSourceRevealed = episode.value("sourceRevealed").flag; current.disputed = episode.value("disputed").flag
        current.effort = RecallEffort(rawValue: episode.text("effort")); current.explanation = episode.value("explanation").string
        let override = episode.value("initialOverride")
        if override != .null {
            // Older sessions stored only the judgment here. Match it to its graded record.
            if override.value("outcome") == .null, !override.object.isEmpty,
               let grade = assessments.last(where: { grade in
                   override.object.allSatisfy { grade.value($0.key) == $0.value }
               }) {
                current.initialOverride = try assessment(grade)
            } else {
                current.initialOverride = try assessment(override)
            }
        }
        if let dispute = episode.value("disputes").array.last { current.reconsiderationScope = .init(rawValue: dispute.text("scope")) }
        if episode.value("draft") != .null {
            let draft = episode.value("draft"), input = try input(draft.value("input"))
            current.draft = draft.text("answer"); current.response = response(draft.value("inputValue"), for: input)
        }
        result.episode = current
        return result
    }
    static func input(_ value: CloudJSON) throws -> RecallInput {
        if value == .null { return .text }
        return try JSONDecoder().decode(RecallInput.self, from: JSONEncoder().encode(value))
    }
    static func inputValue(_ response: RecallResponse?, for input: RecallInput) -> CloudJSON {
        guard let response else { return .null }
        switch input.kind {
        case .text: return .null
        case .choice: return response.optionID.map { .string($0) } ?? .null
        case .number, .slider: return response.number.map { .number($0) } ?? .null
        case .ordering: return .array((response.order ?? []).map { .string($0) })
        case .matching: return .object(Dictionary((response.pairs ?? []).map { ($0.leftID, .string($0.rightID)) }, uniquingKeysWith: { first, _ in first }))
        }
    }
    private static func response(_ value: CloudJSON, for input: RecallInput) -> RecallResponse? {
        if value == .null { return nil }
        switch input.kind {
        case .text: return nil
        case .choice: return .init(optionID: value.string)
        case .number, .slider: if case .number(let number) = value { return .init(number: number) }; return nil
        case .ordering: return .init(order: value.array.compactMap(\.string))
        case .matching: return .init(pairs: value.object.compactMap { key, value in value.string.map { .init(leftID: key, rightID: $0) } })
        }
    }
    static func question(_ value: CloudJSON, targetID: String, library: CloudLibraryStore, bank: [CloudJSON]? = nil) throws -> RecallQuestion {
        let rows = bank ?? library.recall.value("materials").array
        let keys = Array(Set(value.value("criteria").array.map { $0.text("unitKey") })).sorted()
        let units = try Dictionary(uniqueKeysWithValues: keys.map { ($0, try material($0, rows: rows, library: library)) })
        let root = try units[targetID] ?? material(targetID, rows: rows, library: library)
        let criteria = value.value("criteria").array.map { RecallCriterion(id: $0.text("id"), point: $0.text("point")) }
        var question = RecallQuestion(prompt: value.text("prompt"), expectedAnswer: value.text("expectedAnswer"), criteria: criteria, material: root)
        question.designID = UUID(uuidString: value.text("id")); question.input = try input(value.value("input"))
        question.supportingMaterials = keys.filter { $0 != targetID }.compactMap { units[$0] }
        question.bindings = keys.compactMap { key in
            guard let material = units[key] else { return nil }
            return .init(materialID: key, label: material.statement,
                criterionIDs: value.value("criteria").array.filter { $0.text("unitKey") == key }.map { $0.text("id") },
                completeCoverage: value.value("verified").flag && value.value("verification").value("coverage").value(key).text("status") == "complete")
        }
        question.precisionNotes = value.value("precisionNotes").array.map { .init(id: $0.text("id"), text: $0.text("text")) }
        return question
    }
    private static func material(_ id: String, rows: [CloudJSON], library: CloudLibraryStore) throws -> RecallMaterialSnapshot {
        guard let row = rows.first(where: { $0.text("id").lowercased() == id.lowercased() }),
              let entity = library.entries.first(where: { $0.id.uuidString.lowercased() == row.text("entityID").lowercased() }),
              let conceptID = UUID(uuidString: entity.kind == "connection" ? entity.text("fromConceptID") : entity.text("conceptID")) else {
            throw CloudFailure(code: "MATERIAL_CHANGED", message: "This question's saved material is unavailable. Refresh the subject before continuing.")
        }
        let concept = library.entries.first { $0.id == conceptID }
        let savedEvidence = row.value("snapshot").value("evidence").array.compactMap { value -> EvidenceReference? in
            guard let data = try? JSONEncoder().encode(value) else { return nil }
            return try? JSONDecoder().decode(EvidenceReference.self, from: data)
        }
        return .init(conceptName: concept?.title ?? "Concept", statement: entity.kind == "fact" ? entity.text("statement") : entity.text("explanation"),
            evidence: savedEvidence.isEmpty ? entity.evidencePresentation.references : savedEvidence)
    }
    private static func assessment(_ value: CloudJSON) throws -> RecallAssessment {
        let decisions = value.value("decisions").object, followUp = value.value("followUp")
        func ids(_ status: String) -> [String] { decisions.filter { $0.value.text("status") == status }.map(\.key).sorted() }
        var result = RecallAssessment(outcome: .init(rawValue: value.text("outcome")) ?? .uncertain, metCriterionIDs: ids("met"),
            feedback: value.text("feedback"), followUp: followUp.value("prompt").string,
            followUpKind: .init(rawValue: followUp.text("kind")), sourceConcern: value.value("sourceConcern").string)
        result.partialCriterionIDs = ids("partial")
        result.usesAnswerKey = ["server:self-reported-unknown", "server:structured-answer-v1"].contains(value.text("model"))
        if followUp != .null { result.followUpInput = try input(followUp.value("input")) }
        result.ambiguousCriterionIDs = value.value("ambiguities").object.filter { !$0.value.array.isEmpty }.map(\.key)
        result.creditRetractions = value.value("creditRetractions").array.map { .init(criterionID: $0.text("criterionID"), reason: $0.text("reason")) }
        result.additionalRecall = value.value("additionalCredits").array.compactMap { credit in
            guard let id = UUID(uuidString: credit.text("targetID")) else { return nil }
            let evidence = credit.value("verification").value("decisions").object.mapValues { $0.value("evidenceQuotes").array.compactMap(\.string) }
            return .init(targetID: id, label: credit.text("claim"), evidenceByCriterion: evidence, verificationPolicy: credit.value("verificationPolicy").string)
        }
        return result
    }
}
