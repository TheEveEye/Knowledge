import Foundation
import Observation
import SwiftUI

/// The native Recall screen issues server commands through this account-scoped adapter.
@MainActor @Observable final class CloudRecallController {
    let sessionID: String
    private(set) var state = RecallSessionState(episode: nil)
    private(set) var isRequesting = false
    private(set) var error: String?
    private(set) var usageLimited = false
    private(set) var hasStaleInput = false
    private var presentation = CloudJSON.null
    private var formDirty = false
    private var upcoming: [RecallSessionState] = []
    private(set) var isPresentingPreloadedQuestion = false
    private var closed = false
    private var generation = UUID()
    @ObservationIgnored private unowned let library: CloudLibraryStore
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var previewTask: Task<Void, Never>?
    @ObservationIgnored private var sources = CloudRecallPresentation.SessionSources()
    private var pending: Pending?
    private(set) var requestAction: String?
    private enum Pending {
        case answer(version: Int, answer: String, value: CloudJSON)
        case assessment(version: Int, dispute: String?, scope: String)
        case explanation(version: Int)
        case command(path: String, fields: [String: CloudJSON])
        case refresh
    }
    init(sessionID: String, library: CloudLibraryStore) { self.sessionID = sessionID; self.library = library }
    private var version: Int { presentation.value("session").value("version").int }
    private var prefix: String { "/api/v1/recall/sessions/" + sessionID }
    var sessionIssue: String? { presentation.value("issue").value("message").string }
    var linkedPracticeID: UUID? {
        guard library.supportsPractice else { return nil }
        return UUID(uuidString: presentation.value("session").value("state").text("practiceID"))
    }
    var unavailableFinishVersion: Int? {
        guard !closed, sessionIssue != nil, version > 0, !presentation.value("session").value("finished").flag else { return nil }
        switch pending {
        case nil, .command("/finish", _): return version
        default: return nil
        }
    }

    func finishUnavailableSession(expectedVersion: Int) {
        guard !isRequesting, unavailableFinishVersion == expectedVersion, library.ready, library.isForeground else { return }
        if let pending { start(pending) } else { finishSession() }
    }

    var canReloadUnavailableSession: Bool {
        if case .refresh = pending { return true }
        return false
    }

    func reloadUnavailableSession() {
        guard sessionIssue != nil, !isRequesting, canReloadUnavailableSession else { return }
        start(.refresh)
    }

    var requestLabel: String {
        switch pending {
        case .answer: "Saving…"
        case .assessment: "Checking…"
        case .explanation: "Preparing an explanation…"
        case .command, .refresh:
            requestAction == "/advance" || requestAction == "/unknown" ? "Saving…" : requestAction == "/undo" ? "Undoing…" : requestAction == "/finish" ? "Finishing…" : "Updating…"
        case nil: "Refreshing session…"
        }
    }
    var canRetryRequest: Bool { pending != nil }
    var retryLabel: String {
        switch pending {
        case .refresh: "Reload session"
        case .assessment, .answer, nil: sessionUsesAPI ? "Retry with API" : "Retry"
        default: "Retry"
        }
    }
    private var sessionUsesAPI: Bool { presentation.value("session").value("state").value("selection").text("funding") == "api" }
    var canEditPendingAnswer: Bool {
        guard state.episode?.phase == "awaiting" else { return false }
        // A streamed save receipt is authoritative even before the full presentation arrives.
        if case .assessment(_, nil, _) = pending { return true }
        return presentation.value("session").value("state").value("episode").value("assessmentPending").flag
    }

    func refresh(duringRequest: Bool = false) async throws {
        // Verified extra credit may invalidate the same version while grading is in flight.
        if !duringRequest, isRequesting, let task {
            await task.value
            try Task.checkCancellation()
            guard pending == nil else { return }
        }
        guard !closed else { throw CancellationError() }
        guard duringRequest || !isRequesting else { return }
        // An unconfirmed advance must retain both its preview and retry command.
        if !duringRequest, isPresentingPreloadedQuestion, pending != nil { return }
        guard let id = UUID(uuidString: sessionID) else { throw KnowledgeAccountError.invalidResponse }
        let run = generation
        let value = try await library.client.json(prefix)
        try Task.checkCancellation()
        guard !closed, generation == run else { throw CancellationError() }
        let session = value.value("session")
        guard UUID(uuidString: session.text("id")) == id else { throw KnowledgeAccountError.invalidResponse }
        try await applyPresentation(value, run: run)
    }
    private func applyPresentation(_ value: CloudJSON, run: UUID) async throws {
        guard !closed, generation == run, value.value("session").value("version").int >= version else { return }
        func decode() throws -> (RecallSessionState, [RecallSessionState]) {
            sources.update(from: value, library: library)
            return try (CloudRecallPresentation.state(value, library: library, sessionID: sessionID, sources: sources),
                        CloudRecallPresentation.upcoming(value, library: library, sessionID: sessionID, sources: sources))
        }
        var (updated, previews): (RecallSessionState, [RecallSessionState])
        do {
            (updated, previews) = try decode()
        } catch let failure as CloudFailure where failure.code == "MATERIAL_CHANGED" {
            guard let subjectID = UUID(uuidString: value.value("session").text("subjectID")) else { throw failure }
            // An invalidation may supersede the shared material read. Retry the
            // read without treating cancellation of that cache task as grading failure.
            for attempt in 0..<3 {
                do { try await library.loadRecallMaterials(for: subjectID); break }
                catch is CancellationError {
                    try Task.checkCancellation()
                    guard !closed, generation == run, attempt < 2 else { throw CancellationError() }
                }
            }
            try Task.checkCancellation()
            guard !closed, generation == run, value.value("session").value("version").int >= version else { return }
            (updated, previews) = try decode()
        }
        try Task.checkCancellation()
        if formDirty, let previous = state.episode {
            guard updated.episode?.targetID == previous.targetID, updated.episode?.turns.count == previous.turns.count,
                  updated.episode?.question.designID == previous.question.designID,
                  updated.episode?.question.prompt == previous.question.prompt,
                  updated.episode?.nextInput == previous.nextInput else {
                hasStaleInput = true; error = "This session changed on another device. Your unsent answer is kept here."
                return
            }
            updated.episode?.draft = previous.draft; updated.episode?.response = previous.response; updated.episode?.effort = previous.effort
        } else if let previous = state.episode, let first = previous.turns.first,
                  previous.targetID == updated.episode?.targetID, first.id == updated.episode?.turns.first?.id,
                  previous.canAdjustReviewEffort, updated.episode?.canAdjustReviewEffort == true {
            // Verified extras can arrive while the learner is choosing effort.
            // That choice remains local until they advance.
            updated.episode?.effort = previous.effort
        }
        if hasStaleInput { hasStaleInput = false; error = nil }
        upcoming = previews
        presentation = value; state = updated; isPresentingPreloadedQuestion = false
        previewTask?.cancel(); previewTask = nil
        if value.value("deferredUpcoming").flag, updated.episode?.phase == "feedback" {
            preloadNext(run: run, expectedVersion: version)
        }
        if !value.value("issue").text("message").isEmpty { error = value.value("issue").text("message") }
    }
    private func preloadNext(run: UUID, expectedVersion: Int) {
        // A missing preview only means Next will wait for the confirmed advance.
        // Never let an old read replace a newer session, draft or grade.
        previewTask = Task { [weak self] in
            guard let self, !Task.isCancelled, !closed, generation == run else { return }
            guard let result = try? await library.client.json(prefix + "/upcoming?version=\(expectedVersion)"),
                  !Task.isCancelled, !closed, generation == run, version == expectedVersion,
                  result.value("version").int == expectedVersion else { return }
            var wire = presentation.object
            wire["upcoming"] = result.value("upcoming")
            upcoming = (try? CloudRecallPresentation.upcoming(.object(wire), library: library, sessionID: sessionID, sources: sources)) ?? []
        }
    }
    func setDraft(_ value: String) {
        guard (!isRequesting || isPresentingPreloadedQuestion), !hasStaleInput, state.episode?.phase == "answer" else { return }
        state.episode?.draft = String(value.prefix(8000)); formDirty = true
    }
    func reloadSession() {
        guard !isRequesting, !closed else { return }
        formDirty = false; hasStaleInput = false; pending = nil; requestAction = nil; isPresentingPreloadedQuestion = false; isRequesting = true
        let run = UUID(); generation = run
        task = Task { [weak self] in
            guard let self else { return }
            defer { if generation == run { isRequesting = false; task = nil } }
            do { try await refresh(duringRequest: true); if generation == run { error = nil } } catch { if generation == run, !closed { self.error = error.localizedDescription } }
        }
    }
    func setResponse(_ value: RecallResponse) {
        guard (!isRequesting || isPresentingPreloadedQuestion), !hasStaleInput, let episode = state.episode, episode.phase == "answer" else { return }
        state.episode?.response = value; state.episode?.draft = value.rendered(for: episode.nextInput) ?? ""; formDirty = true
    }
    func setEffort(_ value: RecallEffort?) { guard !isRequesting, state.episode?.canAdjustReviewEffort == true else { return }; state.episode?.effort = value }
    func submit() {
        guard !isRequesting, pending == nil, !hasStaleInput, let episode = state.episode, episode.phase == "answer", !episode.draft.trimmed.isEmpty else { return }
        guard episode.draft.unicodeScalars.count <= 20_000 else { error = "Shorten your answer before submitting it."; return }
        start(.answer(version: version, answer: episode.draft, value: episode.nextInput.kind == .text ? .string(episode.draft) : CloudRecallPresentation.inputValue(episode.response, for: episode.nextInput)))
    }
    func dontKnow() {
        guard !isRequesting, pending == nil, !hasStaleInput, library.ready, library.isForeground,
              !closed, var episode = state.episode, episode.phase == "answer" else { return }
        // This result is deterministic and the answer is already on the device.
        // Reveal it immediately; advancement still requires server confirmation.
        if episode.turns.isEmpty {
            var turn = RecallTurn(id: UUID(), prompt: episode.question.prompt, kind: .initial, answer: "I don't know.", input: .text)
            turn.assessment = RecallAssessment(outcome: .incorrect, metCriterionIDs: [],
                feedback: "", followUp: nil, followUpKind: nil, sourceConcern: nil, usesAnswerKey: true)
            episode.turns = [turn]
        }
        episode.phase = "feedback"; episode.draft = ""; episode.response = nil
        state.episode = episode
        command("/unknown")
    }
    func retry() {
        guard !isRequesting else { return }
        usageLimited = false
        if let pending { start(pending) }
        else if presentation.value("session").value("state").value("episode").value("assessmentPending").flag { start(.assessment(version: version, dispute: nil, scope: "initial")) }
    }
    func interrupt(message: String) {
        guard isRequesting else { return }
        generation = UUID(); task?.cancel(); task = nil; isRequesting = false; error = message
    }
    func close() {
        closed = true; generation = UUID(); task?.cancel(); task = nil; pending = nil; requestAction = nil
        previewTask?.cancel(); previewTask = nil
        sources = .init()
        state = .init(episode: nil); presentation = .null; upcoming = []; isPresentingPreloadedQuestion = false
        error = nil; isRequesting = false; formDirty = false; hasStaleInput = false
    }
    func skip(problem: String? = nil) {
        if let problem { command("/report", fields: ["reason": .string(problem)]) }
        else { command("/advance", fields: ["skip": .bool(true)]) }
    }
    func disagree(reason: String, scope: RecallReconsiderationScope) {
        guard !isRequesting, !reason.trimmed.isEmpty else { return }
        start(.assessment(version: version, dispute: reason.trimmed, scope: scope.rawValue))
    }
    func next() {
        guard !isRequesting, pending == nil, !hasStaleInput, state.episode?.phase == "feedback" else { return }
        let effort = state.episode?.effort.map { CloudJSON.string($0.rawValue) } ?? .null
        let preview = upcoming.first
        command("/advance", fields: ["effort": effort])
        if isRequesting, var preview {
            preview.completed = state.completed + 1
            state = preview; formDirty = false; isPresentingPreloadedQuestion = true
        }
    }
    func explainMore() { guard !isRequesting else { return }; start(.explanation(version: version)) }
    func stopExplanation() {
        interrupt(message: "Explanation stopped."); pending = nil; state.episode?.phase = "feedback"; error = nil
    }
    func undoLastReview() { guard !isRequesting, state.lastReviewEventID != nil else { return }; command("/undo") }
    func finishSession() { guard !isRequesting else { return }; command("/finish") }
    func revealSourceConfirmed() async -> Bool {
        guard !isRequesting, let targetID = state.episode?.targetID else { return false }
        do {
            try await library.refresh()
            let subjectID = presentation.value("session").text("subjectID")
            guard let id = UUID(uuidString: subjectID), library.activeSubjectID == id else { throw KnowledgeAccountError.invalidResponse }
            try await library.loadRecallMaterials(for: id)
            guard state.episode?.targetID == targetID, library.activeSubjectID == id,
                  let material = library.recall.value("materials").array.first(where: { $0.value("target").text("id").lowercased() == targetID.uuidString.lowercased() }) else { throw KnowledgeAccountError.invalidResponse }
            _ = try await library.mutate("/api/v1/subjects/\(subjectID)/recall/targets/\(targetID.uuidString.lowercased())/exposure", fields: ["expectedVersion": material.value("target").value("version")])
            try await refresh(); return true
        } catch { if !closed { self.error = error.localizedDescription }; return false }
    }
    func stopGradingAndEditAnswerConfirmed() async -> Bool {
        guard canEditPendingAnswer else { return false }
        let expectedVersion: Int
        if case .assessment(let savedVersion, nil, _) = pending { expectedVersion = savedVersion }
        else { expectedVersion = version }
        interrupt(message: "Assessment stopped. Your answer was kept.")
        do {
            try await refresh()
            guard version == expectedVersion else {
                pending = nil
                error = "This session changed. Check the latest answer before editing."
                return false
            }
            guard presentation.value("session").value("state").value("episode").value("assessmentPending").flag else { error = "This answer has already been assessed. You can reconsider its assessment."; return false }
            _ = try await library.mutate(prefix + "/answer/edit", fields: ["expectedVersion": .number(version)])
            pending = nil; formDirty = false; error = nil
            try await refresh(); return true
        } catch { if !closed { self.error = error.localizedDescription }; return false }
    }
    private func command(_ path: String, fields: [String: CloudJSON] = [:]) {
        guard pending == nil else { return }
        var fields = fields; fields["expectedVersion"] = .number(version)
        start(.command(path: path, fields: fields))
    }
    private func assess(version: Int, dispute: String?, scope: String, submission: [String: CloudJSON]? = nil, run: UUID) async throws {
        var fields: [String: CloudJSON] = ["expectedVersion": .number(version), "dispute": dispute.map { .string($0) } ?? .null, "disputeScope": .string(scope)]
        if presentation.value("inlineAssessment").flag { fields["deferUpcoming"] = .bool(true) }
        let result = try await library.mutate(prefix + "/assess", fields: fields, streaming: true, submission: submission) { [weak self] savedVersion in
            guard let self, generation == run, !closed else { return }
            formDirty = false
            pending = .assessment(version: savedVersion, dispute: nil, scope: "initial")
        }
        guard generation == run, !closed else { throw CancellationError() }
        // Once grading is confirmed only retry the read, never the provider call.
        pending = .refresh; formDirty = false
        if result.value("presentation") != .null {
            try await applyPresentation(result.value("presentation"), run: run)
            guard generation == run else { throw CancellationError() }
            pending = nil; requestAction = nil
        }
    }
    private func start(_ operation: Pending) {
        guard !isRequesting, !closed, library.ready, library.isForeground else { return }
        previewTask?.cancel(); previewTask = nil
        pending = operation; isRequesting = true; error = nil; usageLimited = false
        if case .command(let path, _) = operation { requestAction = path }
        else if case .refresh = operation { /* Keep the initiating action during a read retry. */ }
        else { requestAction = nil }
        let run = UUID(); generation = run
        if case .explanation = operation { state.episode?.phase = "awaitingExplanation" }
        else if case .answer(_, let answer, _) = operation {
            if var episode = state.episode, episode.phase == "answer" {
                // Show the submitted answer before the save request completes.
                // Retries keep this turn until the server replaces it on refresh.
                let turn = RecallTurn(id: UUID(), prompt: episode.nextPrompt,
                    kind: episode.turns.isEmpty ? .initial : (episode.lastAssessment?.followUpKind ?? .clarification),
                    answer: answer, input: episode.nextInput)
                episode.turns.append(turn)
                episode.phase = "awaiting"
                state.episode = episode
            }
        }
        else if case .assessment = operation { state.episode?.phase = "awaiting" }
        task = Task { [weak self] in
            guard let self else { return }
            defer { if generation == run { isRequesting = false; task = nil } }
            do {
                while let operation = pending {
                    try Task.checkCancellation(); guard generation == run, !closed else { throw CancellationError() }
                    switch operation {
                    case .answer(let version, let answer, let value):
                        let submission: [String: CloudJSON] = ["expectedVersion": .number(version), "answer": .string(answer), "inputValue": value]
                        if presentation.value("inlineAssessment").flag {
                            try await assess(version: version + 1, dispute: nil, scope: "initial", submission: submission, run: run)
                            continue
                        }
                        let result = try await library.mutate(prefix + "/answer", fields: submission)
                        guard generation == run else { return }
                        formDirty = false; pending = .assessment(version: result.value("version").int, dispute: nil, scope: "initial")
                        if result.value("presentation") != .null {
                            try await applyPresentation(result.value("presentation"), run: run)
                        } else {
                            // Compatibility with servers that return only the receipt.
                            try await refresh(duringRequest: true)
                        }
                    case .assessment(let version, let dispute, let scope):
                        try await assess(version: version, dispute: dispute, scope: scope, run: run)
                    case .explanation(let version):
                        _ = try await library.mutate(prefix + "/explain", fields: ["expectedVersion": .number(version)], streaming: true)
                        guard generation == run else { return }; pending = .refresh
                    case .command(let path, let fields):
                        _ = try await library.mutate(prefix + path, fields: fields)
                        guard generation == run else { return }; pending = .refresh
                        if !isPresentingPreloadedQuestion { formDirty = false }
                    case .refresh:
                        try await refresh(duringRequest: true)
                        guard generation == run else { return }; pending = nil; requestAction = nil
                    }
                }
                library.scheduleRefresh()
            } catch {
                guard generation == run, !closed else { return }
                usageLimited = (error as? CloudFailure)?.code == "AI_LIMIT" && presentation.value("session").value("state").value("selection").text("funding") == "chatgpt"
                let message = error is CancellationError ? "Session refresh interrupted. Retry to continue." : error.localizedDescription
                if (error as? CloudFailure)?.code == "UNDO_UNAVAILABLE", requestAction == "/undo" {
                    pending = nil; requestAction = nil; state.lastReviewEventID = nil
                } else if let failure = error as? CloudFailure, ["VERSION_CONFLICT", "INVALID_SESSION"].contains(failure.code) {
                    if case .answer = pending, state.episode?.phase == "awaiting" {
                        // The server rejected the write before issuing a save receipt.
                        _ = state.episode?.turns.popLast()
                        state.episode?.phase = "answer"
                        formDirty = true
                    } else if !isPresentingPreloadedQuestion { formDirty = false }
                    pending = .refresh
                }
                // A failed command retains its original version and operation ID
                // for an idempotent retry. A confirmed command retries only its read.
                self.error = message
                switch pending {
                case .explanation: state.episode?.phase = "awaitingExplanation"
                case .answer, .assessment: state.episode?.phase = "awaiting"
                default: break
                }
            }
        }
    }
}

struct CloudRecallSessionScreen: View {
    let sessionID: String
    var isHistory = false
    var backToPractice: (() -> Void)?
    @Environment(CloudLibraryStore.self) private var library
    @State private var controller: CloudRecallController?
    @State private var finishVersion: Int?
    @State private var error: String?
    @State private var refreshError: String?
    var body: some View {
        Group {
            if let controller, let issue = controller.sessionIssue {
                ContentUnavailableView { Label("Session unavailable", systemImage: "exclamationmark.bubble") }
                description: {
                    Text(issue)
                    if let error = controller.error, error != issue { Text(error) }
                }
                actions: {
                    if controller.canReloadUnavailableSession {
                        Button { controller.reloadUnavailableSession() } label: {
                            ActionProgressLabel(
                                title: "Reload session",
                                isBusy: controller.isRequesting,
                                busyTitle: controller.requestLabel
                            )
                        }.disabled(controller.isRequesting)
                    }
                    if let version = controller.unavailableFinishVersion {
                        Button { finishVersion = version } label: {
                            ActionProgressLabel(
                                title: "Finish session",
                                isBusy: controller.isRequesting && controller.requestAction == "/finish",
                                busyTitle: "Finishing session…"
                            )
                        }.disabled(controller.isRequesting)
                    }
                }
            }
            else if let controller { RecallSessionContent(controller: controller, isHistory: isHistory, backToPractice: backToPractice) }
            else if let error { ContentUnavailableView("Session unavailable", systemImage: "exclamationmark.bubble", description: Text(error)) }
            else { ProgressView("Opening session…") }
        }
        .navigationTitle(isHistory ? "Session summary" : "Recall")
        .navigationBarTitleDisplayMode(.inline)
        .errorAlert("Recall", message: $refreshError)
        .modifier(FinishSessionConfirmation(selection: $finishVersion, unavailable: true) { version in
            controller?.finishUnavailableSession(expectedVersion: version)
        })
        .task(id: library.invalidationID(for: library.activeSubjectID)) {
            do {
                let current = library.recallController(for: sessionID)
                try await current.refresh()
                controller = current; error = nil; refreshError = nil
            } catch is CancellationError { }
            catch {
                if controller == nil { self.error = error.localizedDescription }
                else { refreshError = error.localizedDescription }
            }
        }
    }
}
