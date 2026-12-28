import Foundation
import Observation

/// Unsent form input is kept separately from confirmed server state, scoped to this account.
@MainActor @Observable final class CloudImportEditor {
    let importID: String
    var draft: ImportDraft
    private(set) var version: Int
    private(set) var saving = false
    private(set) var chatEditing = false
    private(set) var dirty = false
    private(set) var requiresReview = false
    var error: String?
    private var baseline: ImportDraft
    private var closed = false
    @ObservationIgnored private unowned let library: CloudLibraryStore
    @ObservationIgnored private var debounce: Task<Void, Never>?
    @ObservationIgnored private var request: Task<Void, Error>?
    private var pending: Pending?
    private var lastMove: (conceptID: UUID, changeID: UUID, version: Int)?
    private struct Pending {
        let version: Int
        let draft: ImportDraft
        let changes: [CloudJSON]
    }
    enum Review {
        case fact(String), passage(String)

        func actionKey(for importID: String) -> String {
            switch self {
            case .fact(let id): "review-fact-\(importID)-\(id)"
            case .passage(let id): "review-passage-\(importID)-\(id)"
            }
        }
    }

    // CloudActionButton marks its row busy synchronously and keeps it busy
    // through the refresh. Passage IDs can recur in other imports.
    var acknowledging: Bool {
        !closed && library.busyActions.contains {
            $0.hasPrefix("review-fact-\(importID)-") || $0.hasPrefix("review-passage-\(importID)-") || $0 == moveKey
        }
    }
    var moveKey: String { "review-move-" + importID }

    init(importID: String, library: CloudLibraryStore) throws {
        self.importID = importID; self.library = library
        let row = library.drafts.first { $0.text("id") == importID } ?? .null
        version = row.value("version").int
        let decoded = try Self.decode(row); draft = decoded; baseline = decoded
    }
    func synchronize() throws {
        guard !closed, !saving, !dirty else { return }
        let row = library.drafts.first { $0.text("id") == importID } ?? .null
        // A refresh started before our confirmed edit may still publish its row.
        // Never move the editor's acknowledged version backwards.
        guard row.text("status") == "review", row.value("draft") != .null, row.value("version").int > version else { return }
        draft = try Self.decode(row); baseline = draft; version = row.value("version").int
    }
    func beginChat() async throws {
        guard !acknowledging else { throw CloudFailure(code: "DRAFT_BUSY", message: "Wait for the current review to finish before sending a message.") }
        guard !chatEditing else { throw CloudFailure(code: "DRAFT_BUSY", message: "Another chat request is updating this draft.") }
        chatEditing = true
        do { try await flush() }
        catch { chatEditing = false; throw error }
    }
    func endChat() {
        chatEditing = false
        do { try synchronize() } catch { self.error = error.localizedDescription }
    }
    func edited() {
        guard !closed else { return }
        dirty = true
        debounce?.cancel()
        guard !requiresReview else { return }
        debounce = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(400)); try Task.checkCancellation(); try await self?.flush() }
            catch is CancellationError { }
            catch { self?.error = error.localizedDescription }
        }
    }
    func flush() async throws { try await submit() }

    func acknowledge(_ item: Review, reviewed: Bool) async throws {
        try await submit(review: (item, reviewed))
    }

    enum PlacementChange {
        case move(to: UUID?)
        case undo(UUID)
    }

    func undoID(for conceptID: UUID) -> UUID? {
        guard let lastMove, lastMove.conceptID == conceptID, lastMove.version == version,
              !dirty, !saving, !requiresReview else { return nil }
        return lastMove.changeID
    }

    /// Placements use the versioned draft commands, separate from field
    /// patches. Serialize them with typing and never undo a later edit.
    func changePlacement(of conceptID: UUID, change: PlacementChange, expectedVersion: Int) async throws {
        let changed = CloudFailure(code: "VERSION_CONFLICT", message: "This draft changed. Check its current topic and try again.")
        guard !closed, !chatEditing, !requiresReview, version == expectedVersion else { throw changed }
        try await flush()
        guard !closed, !dirty, !saving, !chatEditing, !requiresReview, library.ready, library.isForeground,
              let subjectID = library.activeSubjectID, library.loadedSubjectID == subjectID,
              let row = library.drafts.first(where: { $0.text("id") == importID }),
              UUID(uuidString: row.text("subjectID")) == subjectID, row.text("status") == "review",
              row.value("version").int <= version,
              let concept = draft.concepts.first(where: { $0.id == conceptID }), concept.selected, !concept.acceptMerge
        else { throw changed }
        let sentVersion = version
        var path = "/api/v1/imports/\(importID)/changes"
        var body: [String: CloudJSON] = ["expectedVersion": .number(sentVersion)]
        switch change {
        case .move(let topicID):
            body["changes"] = .array([.object([
                "operation": .string("move_concept"), "entryID": .string(conceptID.uuidString.lowercased()),
                "topicID": topicID.map { .string($0.uuidString.lowercased()) } ?? .null, "value": .null
            ])])
        case .undo(let id):
            guard undoID(for: conceptID) == id else { throw changed }
            path += "/\(id.uuidString.lowercased())/undo"
        }
        let result = try await library.mutate(path, fields: body)
        guard !closed, library.activeSubjectID == subjectID else { throw CancellationError() }
        let confirmed = result.value("version").int
        guard confirmed == sentVersion + 1 || confirmed == sentVersion else { throw KnowledgeAccountError.invalidResponse }
        version = max(version, confirmed)
        lastMove = UUID(uuidString: result.text("undoID")).map { (conceptID, $0, confirmed) }
        // The editor doesn't duplicate the server's placement graph. Refresh it
        // before closing the picker, even if a background snapshot is in flight.
        do {
            try await library.loadDraft(importID)
            try synchronize()
        } catch {
            library.scheduleRefresh()
            throw error
        }
    }

    private func submit(review: (item: Review, reviewed: Bool)? = nil) async throws {
        while let request { try await request.value }
        guard !closed, dirty || review != nil else { return }
        guard review == nil || !chatEditing else { throw CloudFailure(code: "DRAFT_BUSY", message: "Wait for chat to finish updating this draft.") }
        guard library.ready, library.isForeground else { throw CloudFailure(code: "RECONNECT", message: "Reconnect to save your draft changes. Your input is kept here.") }
        guard !requiresReview else { throw CloudFailure(code: "VERSION_CONFLICT", message: "This draft changed on the server. Review the saved draft before replacing your input.") }
        saving = true; error = nil
        let task = Task { [self] in
            defer {
                saving = false
                request = nil
                // A newer confirmed draft can arrive while a PATCH is in
                // flight. Its version won't change again just because we finished.
                do { try synchronize() } catch { self.error = error.localizedDescription }
            }
            var remaining = review
            while !closed, dirty || remaining != nil {
                if !dirty, let action = remaining {
                    try await sendReview(action.item, reviewed: action.reviewed)
                    remaining = nil
                    continue
                }
                let sent = pending ?? Pending(version: version, draft: draft, changes: Self.changes(from: baseline, to: draft))
                if sent.changes.isEmpty { dirty = false; continue }
                pending = sent
                do {
                    let result = try await library.mutate("/api/v1/imports/" + importID, method: "PATCH", fields: ["expectedVersion": .number(sent.version), "changes": .array(sent.changes)])
                    guard !closed else { throw CancellationError() }
                    baseline = sent.draft; version = result.value("version").int; pending = nil
                    dirty = !Self.changes(from: baseline, to: draft).isEmpty
                    library.scheduleRefresh()
                } catch is CancellationError {
                    // Closing the account/editor is cancellation, not a failed edit.
                    throw CancellationError()
                } catch {
                    if let failure = error as? CloudFailure {
                        if failure.code == "VERSION_CONFLICT" { requiresReview = true }
                        if !["OPERATION_PENDING", "INTERNAL_ERROR", "MUTATION_UNCERTAIN"].contains(failure.code) { pending = nil }
                    }
                    self.error = error.localizedDescription
                    throw error
                }
            }
        }
        request = task
        try await task.value
    }

    private func sendReview(_ item: Review, reviewed: Bool) async throws {
        let resource: String
        switch item {
        case .fact(let id):
            resource = "existing-facts/" + id
        case .passage(let id):
            let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?#%"))
            guard let encoded = id.addingPercentEncoding(withAllowedCharacters: allowed) else { throw KnowledgeAccountError.invalidResponse }
            resource = "passages/" + encoded
        }
        let result = try await library.mutate("/api/v1/imports/\(importID)/\(resource)/review",
            fields: ["expectedVersion": .number(version), "reviewed": .bool(reviewed)])
        guard !closed else { throw CancellationError() }
        guard result.value("version").int == version + 1 else { throw KnowledgeAccountError.invalidResponse }
        // The confirmation advances the same version as form edits. A cancelled
        // or superseded display refresh must not cause the next edit to conflict.
        version = result.value("version").int
        if case .passage(let id) = item {
            var ids = Set(draft.reviewedPassageIDs)
            if reviewed { ids.insert(id) } else { ids.remove(id) }
            draft.reviewedPassageIDs = ids.sorted()
        }
    }
    func reloadSaved() throws {
        guard !saving else { return }
        let row = library.drafts.first { $0.text("id") == importID } ?? .null
        guard row.text("status") == "review", row.value("version").int > version else {
            throw CloudFailure(code: "VERSION_CONFLICT", message: "Refresh the saved draft before replacing your changes.")
        }
        draft = try Self.decode(row); baseline = draft; version = row.value("version").int
        pending = nil; dirty = false; requiresReview = false; error = nil
    }
    func close() {
        closed = true; debounce?.cancel(); request?.cancel(); debounce = nil; request = nil; pending = nil; lastMove = nil
        draft = .init(sourceID: draft.sourceID, concepts: [], facts: [], connections: [], coverage: [])
        baseline = draft; dirty = false; error = nil
    }

    private static func decode(_ row: CloudJSON) throws -> ImportDraft {
        guard row.value("draft") != .null else { throw CloudFailure(code: "DRAFT_UNAVAILABLE", message: "This import draft has not loaded yet.") }
        guard let sourceID = UUID(uuidString: row.text("sourceID")) else { throw CloudFailure(code: "DRAFT_UNAVAILABLE", message: "This import draft is unavailable.") }
        let entries = row.value("draft").value("entries").array
        var result = ImportDraft(sourceID: sourceID, concepts: [], facts: [], connections: [], coverage: [])
        result.coverage = row.value("draft").value("coverage").array.compactMap {
            guard let disposition = CoverageDisposition(rawValue: $0.text("disposition")) else { return nil }
            return CoverageDecision(segmentID: $0.text("segmentID"), disposition: disposition, reason: $0.text("reason"))
        }
        result.processingNotes = row.value("draft").value("reviewNotes").array.compactMap(\.string)
        result.reviewedPassageIDs = row.value("draft").value("reviewedPassageIDs").array.compactMap(\.string)
        for entry in entries {
            let record = entry.value("record"), fields = record.value("fields"), original = entry.value("original")
            guard let id = UUID(uuidString: record.text("id")) else { throw KnowledgeAccountError.invalidResponse }
            let evidence = fields.value("evidence").evidenceReferences, reason = entry.value("reviewReason").string
            switch record.text("kind") {
            case "concept":
                var value = DraftConcept(id: id, name: fields.text("name"), aliases: fields.value("aliases").array.compactMap(\.string), explanation: fields.text("explanation"), evidence: evidence,
                    original: .init(name: original.text("name"), aliases: original.value("aliases").array.compactMap(\.string), explanation: original.text("explanation")), reviewReason: reason, selected: entry.value("selected").flag)
                value.mergeTargetID = UUID(uuidString: entry.text("mergeTargetID")); value.mergeReason = entry.value("mergeReason").string
                value.acceptMerge = entry.value("acceptMerge").flag
                value.mergeDecisionLocked = entry.value("mergeDecisionLocked").flag
                value.resolutionSuggestion = CloudSuggestion.decode(fields.value("resolutionSuggestion"))
                result.concepts.append(value)
            case "fact":
                guard let conceptID = UUID(uuidString: fields.text("conceptID")), let kind = FactKind(rawValue: fields.text("kind")) else { throw KnowledgeAccountError.invalidResponse }
                result.facts.append(.init(id: id, conceptID: conceptID, statement: fields.text("statement"), kind: kind, qualifications: fields.text("qualifications"), evidence: evidence,
                    original: .init(statement: original.text("statement"), kind: FactKind(rawValue: original.text("kind")) ?? kind, qualifications: original.text("qualifications")), reviewReason: reason, selected: entry.value("selected").flag))
            case "connection":
                guard let from = UUID(uuidString: fields.text("fromConceptID")), let to = UUID(uuidString: fields.text("toConceptID")), let kind = ConnectionKind(rawValue: fields.text("kind")) else { throw KnowledgeAccountError.invalidResponse }
                result.connections.append(.init(id: id, fromConceptID: from, toConceptID: to, kind: kind, explanation: fields.text("explanation"), supportingFactIDs: fields.value("supportingFactIDs").array.compactMap { $0.string.flatMap(UUID.init(uuidString:)) }, evidence: evidence,
                    original: .init(kind: ConnectionKind(rawValue: original.text("kind")) ?? kind, explanation: original.text("explanation")), isInferred: fields.value("isInferred").flag, reviewReason: reason, selected: entry.value("selected").flag))
            default: break
            }
        }
        return result
    }
    private static func indexed<Entry: Identifiable>(_ entries: [Entry]) -> [Entry.ID: Entry] {
        Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
    private static func changes(from before: ImportDraft, to after: ImportDraft) -> [CloudJSON] {
        var result: [CloudJSON] = []
        let concepts = indexed(before.concepts), facts = indexed(before.facts), connections = indexed(before.connections)
        func append(_ id: UUID, fields: [String: CloudJSON], selected: Bool?, merge: Bool? = nil, resolution: String? = nil, finalName: String? = nil) {
            guard !fields.isEmpty || selected != nil || merge != nil || resolution != nil || finalName != nil else { return }
            var value: [String: CloudJSON] = ["id": .string(id.uuidString.lowercased())]
            if !fields.isEmpty { value["fields"] = .object(fields) }
            if let finalName { value["name"] = .string(finalName) }
            if let selected { value["selected"] = .bool(selected) }; if let merge { value["acceptMerge"] = .bool(merge) }; if let resolution { value["resolutionAction"] = .string(resolution) }
            result.append(.object(value))
        }
        for value in after.concepts {
            guard let old = concepts[value.id] else { continue }
            let oldStatus = old.resolutionSuggestion?.status, status = value.resolutionSuggestion?.status
            let reapplied = status == .applied && oldStatus == .applied
                && value.resolutionSuggestion?.previousName != old.resolutionSuggestion?.previousName
            let resolution: String? = status == oldStatus && !reapplied ? nil : status == .applied ? "apply" : status == .dismissed ? "dismiss" : oldStatus == .dismissed ? "restore" : "undo"
            var fields: [String: CloudJSON] = [:]
            if value.name != old.name && resolution == nil { fields["name"] = .string(value.name) }
            // Multiple suggestion actions and edits can share one debounce window.
            // Restore the intermediate state, then send the exact final name after
            // the action, even if a custom edit returned to the original name.
            if status == .applied, oldStatus == .dismissed { append(value.id, fields: [:], selected: nil, resolution: "restore") }
            if reapplied || (status == .dismissed && oldStatus == .applied) { append(value.id, fields: [:], selected: nil, resolution: "undo") }
            if resolution == "apply", let previous = value.resolutionSuggestion?.previousName, reapplied || previous != old.name {
                fields["name"] = .string(previous)
            }
            let finalName = resolution != nil && (value.name != old.name || status == .applied || oldStatus == .applied) ? value.name : nil
            if value.explanation != old.explanation { fields["explanation"] = .string(value.explanation) }
            if value.aliases != old.aliases { fields["aliases"] = .array(value.aliases.map { .string($0) }) }
            let lock = value.mergeDecisionLocked && !old.mergeDecisionLocked
            append(value.id, fields: fields, selected: value.selected == old.selected ? nil : value.selected,
                   merge: lock || value.acceptMerge != old.acceptMerge ? value.acceptMerge : nil, resolution: resolution, finalName: finalName)
        }
        for value in after.facts {
            guard let old = facts[value.id] else { continue }
            var fields: [String: CloudJSON] = [:]
            if value.statement != old.statement { fields["statement"] = .string(value.statement) }
            if value.kind != old.kind { fields["kind"] = .string(value.kind.rawValue) }
            if value.qualifications != old.qualifications { fields["qualifications"] = .string(value.qualifications) }
            append(value.id, fields: fields, selected: value.selected == old.selected ? nil : value.selected)
        }
        for value in after.connections {
            guard let old = connections[value.id] else { continue }
            var fields: [String: CloudJSON] = [:]
            if value.explanation != old.explanation { fields["explanation"] = .string(value.explanation) }
            if value.kind != old.kind { fields["kind"] = .string(value.kind.rawValue) }
            append(value.id, fields: fields, selected: value.selected == old.selected ? nil : value.selected)
        }
        return result
    }
}
