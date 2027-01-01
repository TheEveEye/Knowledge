import Foundation
import Observation

/// Owns the current catalog and the single operation allowed to leave the
/// start screen. Reading recommendations never creates a session or microphone.
@MainActor @Observable
final class TutorStartController {
    enum Action: Equatable {
        case voice, randomVoice, text, prepare
        var startsVoice: Bool { self == .voice || self == .randomVoice }
    }
    struct Destination: Hashable {
        let sessionID: UUID
        let startVoice: Bool
    }

    struct Request: Equatable {
        let subjectID: UUID
        let revisionID: UUID?
        var filter: TutorStartDraft.Filter
        let objectives: Int
        let changes: Int
        let progress: Int
        let jobStates: [String]
        let reload: Int

        var path: String { "/api/v1/subjects/\(subjectID.uuidString.lowercased())" }
        var wholeSubject: Self {
            if filter.reading != nil { return self }
            var key = self
            key.filter = .init(focus: .init(), objectiveID: nil, sourceIDs: filter.sourceIDs)
            return key
        }
    }

    struct SubjectChoices {
        let key: Request
        let items: [TutorStartRecommendation]
        let sessions: [TutorStartCatalog.Session]
    }

    private var loaded: (request: Request, catalog: TutorStartCatalog)?
    private var choices: SubjectChoices?
    private var reload = 0
    private var loadingID: UUID?
    private var submittedJob: (filter: TutorStartDraft.Filter, id: UUID)?
    private(set) var conflictingJob: TutorStartDraft.Filter?
    private(set) var action: Action?
    private(set) var catalogError: String?
    private(set) var actionError: (kind: Action, message: String)?
    private(set) var opening: TutorSession?
    private(set) var voicePreparation: TutorLivePreparation?
    @ObservationIgnored private var operation: Task<Void, Never>?
    var destination: Destination?
    var diagnostics = !TutorNotebook.enabled
    // Keep an explicit choice through topic changes and catalog refreshes.
    // Both devices default to recording for the development account.
    private var recordingChoice: Bool?
    var audioReview: Bool {
        get { recordingChoice ?? (loaded?.catalog.diagnosticAudioReview == true || !TutorNotebook.enabled) }
        set { recordingChoice = newValue }
    }
    var loading: Bool { loadingID != nil }

    static func available(_ library: CloudLibraryStore, subjectID: UUID) -> Bool {
        library.activeSubjectID == subjectID && library.loadedSubjectID == subjectID && library.ready && library.isForeground
    }

    func request(_ library: CloudLibraryStore, subjectID: UUID, filter: TutorStartDraft.Filter) -> Request {
        let active = destination == nil && Self.available(library, subjectID: subjectID)
        return Request(subjectID: subjectID, revisionID: active ? library.displayedRevisionID : nil,
                       filter: filter, objectives: library.objectiveInvalidationID(for: subjectID),
                       changes: library.invalidationID(for: subjectID), progress: library.tutorInvalidationID(for: subjectID),
                       jobStates: library.jobs.filter { $0.text("kind") == "prepareObjectives" }.map { $0.cloudID + $0.text("status") },
                       reload: reload)
    }

    // Keep search and history available during a refresh of the same
    // subject and source scope. Only an exact catalog can start a lesson.
    func recommendations(for key: Request) -> SubjectChoices? {
        guard let choices, choices.key.subjectID == key.subjectID, choices.key.revisionID == key.revisionID,
              choices.key.filter.sourceIDs == key.filter.sourceIDs else { return nil }
        return choices
    }

    func catalog(for key: Request) -> TutorStartCatalog? {
        guard let loaded, loaded.request == key else { return nil }
        return loaded.catalog
    }

    func job(for filter: TutorStartDraft.Filter) -> UUID? {
        submittedJob?.filter == filter ? submittedJob?.id : nil
    }

    func refresh() { reload += 1 }

    func returned() {
        voicePreparation?.cancel()
        voicePreparation = nil
        opening = nil
        refresh()
    }

    func selectionChanged() {
        cancel()
        actionError = nil
        conflictingJob = nil
        if catalogError != nil { catalogError = nil; refresh() }
    }

    func cancel() {
        operation?.cancel()
        operation = nil
        action = nil
    }

    static func configured(_ selection: CloudSelection, in library: CloudLibraryStore) -> Bool {
        if selection.funding == "api" { return library.apiEnabled }
        guard let id = selection.connectionID else { return false }
        return library.connections.contains { UUID(uuidString: $0.cloudID) == id && $0.text("status") == "active" }
    }

    private func read(_ query: Request, in library: CloudLibraryStore) async throws -> TutorStartCatalog {
        var fields = query.filter.fields
        fields["query"] = .string("")
        if query.filter.reading != nil { fields["previewReading"] = .bool(true) }
        let versions = TutorVoiceVersion.allCases.map(\.rawValue).joined(separator: ",")
        let data = try await library.client.data(query.path + "/tutor/catalog?voiceVersions=" + versions, method: "POST", body: .object(fields))
        try Task.checkCancellation()
        return try await CloudCoding.decode(TutorStartCatalog.self, data: data)
    }

    func load(_ key: Request, in library: CloudLibraryStore) async {
        guard let revision = key.revisionID else { return }
        let id = UUID()
        loadingID = id
        defer { if loadingID == id { loadingID = nil } }
        func current() -> Bool {
            !Task.isCancelled && loadingID == id && request(library, subjectID: key.subjectID, filter: key.filter) == key
        }
        do {
            let result = try await read(key, in: library)
            guard current() else { return }
            try library.checkObjectiveRevision(result.revisionID, expected: revision)
            loaded = (key, result)
            catalogError = nil
            if key.filter.reading != nil { return }
            let whole = key.wholeSubject
            if key != whole && choices?.key == whole { return }
            // Failure to fetch optional recommendations leaves the verified
            // selection usable. Never cache a partial result as the whole subject.
            let extra = key == whole ? nil : try? await read(whole, in: library)
            guard current() else { return }
            let source = extra?.revisionID == revision ? extra : nil
            let catalog = source ?? result
            choices = SubjectChoices(key: source == nil ? key : whole,
                items: TutorStartRecommendation.choices(catalog, index: library.conceptIndex, recall: library.recall),
                sessions: catalog.sessions)
        } catch {
            guard current() else { return }
            catalogError = (error as? CloudFailure)?.message.hasPrefix("Route POST:") == true
                ? "Update the Knowledge server to use Tutor." : error.localizedDescription
        }
    }

    // The whole-subject catalog is ranked and capped. Shuffle populated folders
    // directly so large topics and highly ranked goals get no extra weight.
    private func randomTopic(for key: Request, in library: CloudLibraryStore) async throws
        -> (id: UUID, catalog: TutorStartCatalog)? {
        let hierarchy = library.conceptIndex.hierarchy
        let topics = Set(hierarchy.placements.values.compactMap(\.topicID))
            .intersection(hierarchy.topics.map(\.id))
        for id in topics.shuffled() {
            try Task.checkCancellation()
            var candidate = key
            candidate.filter = .init(focus: .init(topicID: id), objectiveID: nil, sourceIDs: key.filter.sourceIDs)
            let result = try await read(candidate, in: library)
            try Task.checkCancellation()
            try library.checkObjectiveRevision(result.revisionID, expected: key.revisionID)
            if !result.objectives.isEmpty { return (id, result) }
        }
        return nil
    }

    func submit(_ kind: Action, in library: CloudLibraryStore, subjectID: UUID,
                start: TutorStartDraft, continuing: UUID?) {
        let key = request(library, subjectID: subjectID, filter: start.filter)
        let selection = library.selection(for: kind == .prepare ? "preparation" : "chat").forTutor
        guard action == nil, let revision = key.revisionID, let current = catalog(for: key),
              catalogError == nil, Self.configured(selection, in: library),
              start.sourceIDs.count <= TutorStartDraft.sourceLimit else { return }
        if let reading = start.reading {
            guard kind == .voice || kind == .text, continuing == nil, reading.item(in: library.subjectMaterials) != nil else { return }
        }
        if let skill = start.skill {
            guard kind == .voice || kind == .text, continuing == nil, skill.item(in: library.subjectMaterials) != nil else { return }
        }
        actionError = nil
        conflictingJob = nil
        action = kind
        let tappedAt = ContinuousClock.now
        operation = Task {
            defer {
                if !Task.isCancelled { action = nil; operation = nil }
            }
            do {
                try Task.checkCancellation()
                var start = start
                var catalog = current
                let continuing = kind == .randomVoice ? nil : continuing
                if kind == .randomVoice {
                    guard start.mode == .topic, !start.restricted, library.apiEnabled else { return }
                    guard let lesson = try await randomTopic(for: key, in: library) else {
                        actionError = (kind, "No topics are ready for a voice lesson yet.")
                        return
                    }
                    guard request(library, subjectID: subjectID, filter: key.filter) == key,
                          library.selection(for: "chat").forTutor == selection else { refresh(); return }
                    start.focus = .init(topicID: lesson.id)
                    start.objectiveID = nil
                    catalog = lesson.catalog
                }
                let endpoint: String
                var fields: [String: CloudJSON]
                if kind == .prepare {
                    guard !start.restricted, !catalog.pendingConceptIDs.isEmpty else { return }
                    endpoint = key.path + "/objectives/prepare"
                    fields = [
                        "selection": selection.json,
                        "topicID": start.filter.focus.topicID.map { .string($0.uuidString.lowercased()) } ?? .null,
                        "conceptIDs": .array(catalog.pendingConceptIDs.prefix(12).map { .string($0.uuidString.lowercased()) })
                    ]
                } else {
                    guard !kind.startsVoice || library.apiEnabled && !start.restricted,
                          let body = start.sessionFields(catalog: catalog, selection: selection) else { return }
                    endpoint = key.path + "/tutor/sessions?view=session"
                    fields = body
                    fields["curveControls"] = .bool(true)
                    fields["activityControls"] = .bool(true)
                    if library.supportsPractice { fields["workspaceControls"] = .bool(true) }
                    fields["diagnostics"] = .bool(diagnostics)
                    if !start.restricted && audioReview {
                        if kind.startsVoice { fields["audioReview"] = .bool(true) }
                        else if library.apiEnabled && catalog.diagnosticAudioReview == true {
                            fields["audioReview"] = .string("onVoice")
                        }
                    }
                    if !start.restricted {
                        let explicit = library.hasSavedTutorVersion
                        if let version = library.tutorVoiceVersion.negotiated(with: catalog.voiceVersions, explicit: explicit) {
                            fields["voiceVersion"] = .string(version.rawValue)
                        } else if explicit {
                            throw CloudFailure(code: "UNSUPPORTED_TUTOR_VERSION", message: "Choose a supported Tutor version in Developer settings or update the server.")
                        }
                    }
                    if let continuing { fields["continueFrom"] = .string(continuing.uuidString.lowercased()) }
                    else if start.mode == .topic && !start.fromMaterial { fields["guidedTopic"] = .bool(true) }
                }
                let needsTeaching = kind != .prepare && (start.mode == .gaps || continuing != nil)
                let preparation = kind.startsVoice ? TutorLiveTransport.prepare(startedAt: tappedAt) : nil
                var handedOff = false
                defer { if !handedOff { preparation?.cancel() } }
                let result = try await library.mutate(endpoint, fields: fields, streaming: needsTeaching)
                try Task.checkCancellation()
                guard Self.available(library, subjectID: subjectID) else { return }
                if kind == .prepare {
                    if result["jobID"] == .null {
                        submittedJob = nil
                    } else {
                        guard let id = UUID(uuidString: result.text("jobID")) else { throw KnowledgeAccountError.invalidResponse }
                        submittedJob = (start.filter, id)
                    }
                    library.scheduleRefresh()
                    refresh()
                    return
                }
                guard let id = UUID(uuidString: result.text("sessionID")) else { throw KnowledgeAccountError.invalidResponse }
                let initial = await TutorSessionController.confirmedView(result["session"], sessionID: id, subjectID: subjectID,
                                                                         version: result.value("version").int)
                try Task.checkCancellation()
                guard Self.available(library, subjectID: subjectID), library.displayedRevisionID == revision,
                      destination == nil, library.selection(for: "chat").forTutor == selection,
                      !kind.startsVoice || library.apiEnabled else { refresh(); return }
                opening = initial
                voicePreparation = preparation
                handedOff = true
                diagnostics = !TutorNotebook.enabled
                recordingChoice = nil
                destination = Destination(sessionID: id, startVoice: kind.startsVoice)
            } catch {
                guard !Task.isCancelled, Self.available(library, subjectID: subjectID) else { return }
                if (error as? CloudFailure)?.code == "OBJECTIVES_ACTIVE" { conflictingJob = start.filter }
                actionError = (kind, error.localizedDescription)
                refresh()
            }
        }
    }
}
