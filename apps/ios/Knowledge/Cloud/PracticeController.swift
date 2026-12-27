import Foundation
import Observation

// Scope live progress to the initiating screen, including its options sheet.
@MainActor @Observable
final class PracticePreparation {
    private(set) var status = "Preparing example…"

    func create(_ target: PracticeTarget, in library: CloudLibraryStore, format: PracticeFormat = .automatic,
                preference: String = "") async throws -> UUID {
        status = "Preparing example…"
        let subject = target.scope.subjectID.uuidString.lowercased()
        var fields = target.fields
        fields["selection"] = library.selection(for: "chat").forTutor.json
        fields["format"] = .string(format.rawValue)
        if library.supportsFunctionGraphs { fields["functionGraphs"] = .bool(true) }
        fields["preference"] = .string(preference)
        let result = try await library.mutate("/api/v1/subjects/\(subject)/practice/sessions?view=session",
                                              fields: fields, streaming: true, onProgress: { phase in
            switch phase {
            case "checking": self.status = "Checking example…"
            case "revising": self.status = "Revising example…"
            default: break
            }
        })
        guard let id = UUID(uuidString: result.text("sessionID")) else { throw KnowledgeAccountError.invalidResponse }
        library.studyChanged()
        return id
    }
}

private nonisolated struct PracticeRecovery: Codable {
    let base: PracticeDraft
    let draft: PracticeDraft
}

// All paths, including a return from Tutor, share the same versioned draft.
// Only one save may be in flight. Edits made while it runs stay in the local
// draft and are sent against the acknowledged version on the following save.
@MainActor @Observable
final class PracticeController {
    enum Action { case submit, hint, ask, explain, question, retry, skip, sources, recall, leave, another, plan, unplan }
    let preparation = PracticePreparation()
    private(set) var session: PracticeSession?
    private(set) var draft: PracticeDraft = []
    private(set) var action: Action?
    private(set) var conflict: PracticeDraft?
    private(set) var loading = false
    private var failure: (any Error)?
    var error: String? { failure?.localizedDescription }
    var saveError: String?
    private(set) var sessionID: UUID
    private let library: CloudLibraryStore
    @ObservationIgnored private var debounce: Task<Void, Never>?
    private var saving: Task<Void, Error>?
    var syncingDraft: Bool { saving != nil }

    init(id: UUID, library: CloudLibraryStore) {
        sessionID = id
        self.library = library
    }

    var busy: Bool { action != nil || loading }
    private var path: String { "/api/v1/practice/sessions/" + sessionID.uuidString.lowercased() }
    private var file: URL { library.practiceRecoveryURL(sessionID) }

    func load() async {
        guard !loading, action == nil else { return }
        preserveEdits()
        loading = true
        defer { loading = false }
        do {
            // A prior save failure must not block fetching the server copy.
            _ = try? await saving?.value
            try Task.checkCancellation()
            try await read()
            failure = nil
        } catch is CancellationError {
        } catch { failure = error }
    }

    @concurrent nonisolated private static func unpack(_ view: CloudJSON) async throws -> PracticeSession {
        try JSONDecoder().decode(PracticeSession.self, from: JSONEncoder().encode(view))
    }

    private func read() async throws {
        let id = sessionID
        let latest: PracticeSession
        if let view = library.takePracticeView(id), let confirmed = try? await Self.unpack(view) {
            latest = confirmed
        } else {
            latest = try await library.client.decoded(PracticeSession.self, path: path)
        }
        try Task.checkCancellation()
        guard latest.id == id, id == sessionID, latest.subjectID == library.activeSubjectID, latest.workspace.fits(latest.draft),
              latest.hints.allSatisfy({ latest.workspace.fits($0.draft) }),
              latest.responses.allSatisfy({ latest.workspace.ready($0.draft) }) else {
            throw KnowledgeAccountError.invalidResponse
        }
        session = latest
        draft = latest.draft
        conflict = nil
        saveError = nil
        if let data = try? Data(contentsOf: file), let local = try? JSONDecoder().decode(PracticeRecovery.self, from: data),
           latest.workspace.fits(local.draft), local.draft != latest.draft {
            if latest.editable && local.base == latest.draft {
                draft = local.draft
                scheduleSave()
            } else {
                conflict = local.draft
            }
        } else {
            try? FileManager.default.removeItem(at: file)
        }
    }

    func chooseCopy(local: Bool) {
        guard let recovered = conflict else { return }
        conflict = nil
        if local, session?.editable == true {
            update(recovered)
        } else {
            try? FileManager.default.removeItem(at: file)
        }
    }

    func update(_ values: PracticeDraft) {
        guard session?.editable == true, conflict == nil, !busy, draft != values else { return }
        draft = values
        scheduleSave()
    }

    func preserveEdits() {
        debounce?.cancel()
        remember()
    }

    private func remember() {
        guard let session, session.id == sessionID, session.editable, conflict == nil else { return }
        if draft == session.draft && saving == nil {
            saveError = nil
            try? FileManager.default.removeItem(at: file)
            return
        }
        do {
            let data = try JSONEncoder().encode(PracticeRecovery(base: session.draft, draft: draft))
            try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch { saveError = "This device couldn’t save your draft. Keep Practice open until it syncs." }
    }

    private func scheduleSave() {
        debounce?.cancel()
        debounce = Task { [weak self] in
            // A slider can emit many edits per frame. Never encode or
            // write a file in its setter. Leaving the view flushes directly.
            do { try await Task.sleep(for: .milliseconds(160)) } catch { return }
            self?.remember()
            do { try await Task.sleep(for: .milliseconds(540)) } catch { return }
            self?.saveIfNeeded()
        }
    }

    func saveIfNeeded() {
        guard session?.editable == true, !busy, conflict == nil else { return }
        preserveEdits()
        Task {
            do {
                try await flush()
            } catch { await saveFailed(error) }
        }
    }

    private func saveFailed(_ failure: Error) async {
        if let cloud = failure as? CloudFailure, cloud.code == "VERSION_CONFLICT", !busy {
            preserveEdits()
            loading = true
            defer { loading = false }
            do { try await read() }
            catch { saveError = error.localizedDescription }
        } else {
            saveError = "Your draft hasn’t synced. " + failure.localizedDescription
        }
    }

    private func flush() async throws {
        if let saving { try await saving.value }
        guard let current = session, current.editable, current.draft != draft, conflict == nil else { return }
        // Recheck after awaiting another writer. No main-actor suspension
        // occurs between assigning this task and publishing its handle.
        if saving != nil { return try await flush() }
        let values = draft
        let task = Task { @MainActor in
            defer { saving = nil }
            let version = try await edit("save", current, values: values)
            guard session?.id == current.id, session?.version == current.version else { return }
            session?.version = version
            session?.draft = values
            if draft == values { try? FileManager.default.removeItem(at: file) }
            else { remember() }
            saveError = nil
        }
        saving = task
        try await task.value
    }

    private func edit(_ name: String, _ current: PracticeSession, values: PracticeDraft? = nil) async throws -> Int {
        var fields: [String: CloudJSON] = ["action": .string(name), "expectedVersion": .number(current.version)]
        if let values { fields["draft"] = .array(values.map { .array($0.map(CloudJSON.string)) }) }
        if name == "recall" { fields["selection"] = library.selection(for: "assessment").json }
        let response = try await library.mutate(path + "/edit", fields: fields)
        guard response.value("version").int == current.version + 1 else { throw KnowledgeAccountError.invalidResponse }
        return current.version + 1
    }

    private func turn(_ name: String, version: Int, message: String = "") async throws {
        _ = try await library.mutate(path + "/turn?view=session", fields: [
            "action": .string(name), "expectedVersion": .number(version), "message": .string(message),
            "selection": library.selection(for: "chat").forTutor.json,
        ], streaming: true)
    }

    func prepareVariation(format: PracticeFormat, note: String) async throws {
        guard await perform(.another, message: note, format: format) else {
            // A failed request belongs to the sheet. Keep the existing task intact.
            defer { failure = nil }
            throw failure ?? CancellationError()
        }
    }

    @discardableResult
    func perform(_ command: Action, message: String = "", format: PracticeFormat = .automatic) async -> Bool {
        guard !busy, conflict == nil, session != nil else { return false }
        preserveEdits()
        action = command
        defer { action = nil }
        failure = nil
        do {
            try await saving?.value
            if command != .submit { try await flush() }
            guard var current = session else { return false }
            switch command {
            case .leave:
                library.studyChanged()
                return true
            case .another:
                sessionID = try await preparation.create(current.next, in: library, format: format, preference: message)
                session = nil
                draft = []
                // Creation has committed. Close customization even if loading
                // the new task fails. Retry must fetch this ID, never regenerate.
                do { try await read() }
                catch { failure = error }
                return true
            case .submit:
                if current.editable {
                    let version = try await edit("submit", current, values: draft)
                    current.version = version
                    current.draft = draft
                    current.status = .pending
                    session = current
                    saveError = nil
                    try? FileManager.default.removeItem(at: file)
                    library.studyChanged()
                }
                guard current.status == .pending else { return false }
                try await turn("check", version: current.version)
            case .ask, .hint:
                try await turn("help", version: current.version, message: message)
            case .explain:
                try await turn("explain", version: current.version, message: message)
            case .question:
                try await turn("question", version: current.version, message: message)
            case .skip: _ = try await edit("skip", current)
            case .retry: _ = try await edit("retry", current)
            case .sources: _ = try await edit("sources", current)
            case .recall: _ = try await edit("recall", current)
            case .plan: _ = try await edit("plan", current)
            case .unplan: _ = try await edit("unplan", current)
            }
            library.studyChanged()
            try await read()
            return true
        } catch is CancellationError {
            return false
        } catch {
            // Recover a committed receipt after an interrupted final read.
            // Never replace a newer device's draft without an explicit choice.
            if let failure = error as? CloudFailure, ["VERSION_CONFLICT", "PRACTICE_STALE", "REVIEW_UNAVAILABLE", "PRACTICE_CHANGED"].contains(failure.code) {
                try? await read()
            } else if session?.id == sessionID && library.ready {
                try? await read()
            }
            failure = error
            return false
        }
    }
}
