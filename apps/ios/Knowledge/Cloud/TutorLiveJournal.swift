import Foundation

/// The ordered, unsent part of a conversation. A retry sends the same event
/// and operation ID. A new transcript revision always has a new operation.
@MainActor
final class TutorLiveJournal {
    typealias Phrase = TutorLiveTranscript.Phrase

    enum VisualOutcome: String { case shown, unavailable, cancelled }

    struct VisualReceipt {
        let session: UUID
        let stream: UUID
        let board: String
        let prompt: Int
        let phrase: UUID
        let revision: Int
        let outcome: VisualOutcome

        func matches(_ entry: Entry) -> Bool {
            entry.sessionID == session && entry.phrase.streamID == stream &&
                entry.boardID == board && entry.promptVersion == prompt
        }

        var wire: CloudJSON {
            .object(["phraseID": .string(phrase.uuidString.lowercased()), "revision": .number(revision),
                     "outcome": .string(outcome.rawValue)])
        }
    }

    struct Entry {
        var operationID = UUID()
        let capturedAt = ContinuousClock.now
        let sessionID: UUID
        let boardID: String
        let promptVersion: Int
        let receipt: String
        let phrase: Phrase
        let typed: Bool
        let visual: Bool
        let helped: Bool
        let work: TutorBoardWork?
        let choice: TutorSession.NextGoal?
        let stamp: UUID
        var releasedTransitionID: String?
        var displayedCheckVersion: Int?
        var sharedBoardID: String?
        var illustration: TutorIllustration.Sample?
        // A spoken variation can supersede an in-flight phone illustration
        // too. Keep this local revision separate from notebook receipts.
        var sourcePage: TutorIllustration.Page?
        var notebookVersion: Int? { TutorNotebook.enabled ? sourcePage?.version : nil }
        var displayedFigure: Bool?
        var workspace: TutorSpeechRouting.WorkspaceAction?
        var delegated = false
        var pageDelegation: String?
        // A short overlap at the very end of an explicit display request
        // stays uncertain for all academic, consent and control purposes.
        var displayOnly: Bool {
            guard phrase.uncertain, phrase.role == "student", !typed, !visual, !handoff,
                  let prefix = phrase.clearPrefix, phrase.text.utf16.count <= 420,
                  prefix.length > 0, prefix.length < phrase.text.utf16.count else { return false }
            let words = String(decoding: phrase.text.utf16.prefix(prefix.length), as: UTF16.self)
            let ending = String(decoding: phrase.text.utf16.dropFirst(prefix.length), as: UTF16.self).lowercased()
            guard ending.contains(/^[\s,.!?:…]*(?:(?:on |in )?(?:the |my )?(?:screen|notebook|board|page|please|diagram|drawing|table|graph|thanks))?[\s,.!?…]*$/) else { return false }
            return TutorSpeechRouting.workspaceAction(words, tutor: false, hasPaper: true) == .illustrate &&
                TutorSpeechRouting.workspaceAction(phrase.text, tutor: false, hasPaper: true) == .illustrate
        }
        var advanceLine = false
        var topicOverview = false
        var handoff = false
        var visualReceipts: [VisualReceipt]?

        mutating func detachDrawing() {
            if sharedBoardID == illustration?.boardID { sharedBoardID = nil }
            illustration = nil
            displayedFigure = nil
            advanceLine = false
        }

        func send(version: Int, client: CloudClient) async throws -> CloudJSON {
            var event: [String: CloudJSON] = [
                "expectedVersion": .number(version), "operationID": .string(operationID.uuidString.lowercased()),
                "boardID": .string(boardID), "promptVersion": .number(promptVersion), "receiptToken": .string(receipt),
                "phraseID": .string(phrase.id.uuidString.lowercased()), "streamID": .string(phrase.streamID.uuidString.lowercased()),
                "revision": .number(phrase.revision), "role": .string(phrase.role), "text": .string(phrase.text),
                "startMs": .number(phrase.startMs), "endMs": .number(phrase.endMs), "uncertain": .bool(phrase.uncertain),
                "origin": .string(handoff ? "handoff" : typed ? "typed" : "speech"),
                "visual": .bool(visual), "liveAssistance": .bool(helped)
            ]
            if !handoff, !visual, let visualReceipts, !visualReceipts.isEmpty {
                event["visualOutcomes"] = .array(visualReceipts.map(\.wire))
            }
            if !handoff, !visual, phrase.role == "tutor", let releasedTransitionID {
                event["releasedTransitionID"] = .string(releasedTransitionID)
            }
            if !handoff, !visual, phrase.role == "student", let displayedCheckVersion {
                event["displayedCheckVersion"] = .number(displayedCheckVersion)
            }
            if !handoff, !visual, phrase.role == "student", let sharedBoardID {
                event["sharedBoardID"] = .string(sharedBoardID)
                if let illustration, illustration.boardID == sharedBoardID, let readings = illustration.readings {
                    event["visualInk"] = readings
                }
            }
            if !handoff, !visual, !phrase.uncertain, workspace == .restore {
                event["requestPrevious"] = .bool(true)
            }
            if !handoff, !visual, !phrase.uncertain || displayOnly, workspace == .illustrate {
                event["requestGraph"] = .bool(true)
                event["stepControls"] = .bool(true)
                // Both devices render requested drawings. Only the notebook
                // can acknowledge a page or resume a previous call's sketch.
                event["sketchControls"] = .bool(true)
            }
            if !handoff, !visual, phrase.role == "student", let notebookVersion, let displayedFigure {
                event["displayedPage"] = .object(["version": .number(notebookVersion), "figure": .bool(displayedFigure)])
            }
            if !handoff, !visual, phrase.uncertain, phrase.role == "tutor", let cleanTail = phrase.cleanTail {
                event["cleanTail"] = .string(cleanTail)
                if let boundary = phrase.cleanTailAfterMs { event["cleanTailAfterMs"] = .number(boundary) }
            }
            if !handoff, !typed, !visual, phrase.uncertain, phrase.role == "student", let prefix = phrase.clearPrefix {
                event["clearPrefix"] = .object(["length": .number(prefix.length), "beforeMs": .number(prefix.beforeMs)])
            }
            if !handoff, !typed, !visual, !phrase.uncertain, phrase.role == "student", phrase.confirmationOverlap {
                event["confirmationOverlap"] = .bool(true)
            }
            if !handoff, !typed, phrase.role == "tutor", !phrase.acknowledgments.isEmpty {
                event["acknowledgments"] = .array(phrase.acknowledgments.map {
                    .object(["text": .string($0.text), "startMs": .number($0.startMs), "endMs": .number($0.endMs)])
                })
            }
            if !handoff, !typed, phrase.endedWithConnection {
                event["endedWithConnection"] = .bool(true)
            }
            if let work { event["work"] = await work.wireValue() }
            if !handoff, !visual, phrase.role == "student", let illustration {
                event["illustration"] = await illustration.value()
            }
            let path = "/api/v1/tutor/sessions/" + sessionID.uuidString.lowercased() + "/live-events?view=session"
            return try await client.json(path, method: "POST", body: .object(event))
        }
    }

    nonisolated struct Status: Decodable, Sendable {
        let sessionID: UUID
        let version: Int
        let liveProgress: TutorSession.LiveProgress?
        let earlierPending: Int?
    }

    struct Choice {
        let goal: TutorSession.NextGoal
        let sessionID: UUID
        let version: Int
        let streamID: UUID
        let stamp: UUID
        let delegation: String?
        var delivered: Phrase?
    }

    private(set) var entries: [Entry] = []
    private var previous: Phrase?
    private var precedingTutor: Phrase?
    private var transitionDelegationID: String?
    private var lastChoice: Entry?
    var pendingChoice: Choice?
    private var lastGuidance: Int?
    private var lastCoverage: String?
    private var guidanceContext: (entry: Entry, version: Int)?
    private var visualReceipts: [VisualReceipt] = []
    private var studentRequest: (stream: UUID, board: String, prompt: Int, id: UUID)?

    func settleVisual(_ entry: Entry, _ outcome: VisualOutcome) {
        guard entry.workspace == .illustrate || entry.workspace == .restore else { return }
        let phrase = entry.phrase
        guard !visualReceipts.contains(where: { $0.phrase == phrase.id && $0.revision == phrase.revision }) else { return }
        visualReceipts.append(VisualReceipt(session: entry.sessionID, stream: phrase.streamID, board: entry.boardID,
                                             prompt: entry.promptVersion, phrase: phrase.id, revision: phrase.revision,
                                             outcome: outcome))
        if visualReceipts.count > 8 { visualReceipts.removeFirst() }
    }

    // Freeze receipts before the first attempt so a retry has the exact
    // same body, even if a visual becomes visible while the write is in flight.
    func nextEntry(for lesson: TutorSession) -> Entry? {
        guard let entry = entries.first, !entry.visual, !entry.handoff,
              entry.visualReceipts == nil else { return entries.first }
        // A reply can queue before the preceding question's page arrives.
        // Drop the retired attachment before freezing the first attempt.
        // Keep sourcePage so the old command cannot target the new paper.
        if lesson.exerciseRetired || entry.sourcePage != TutorIllustration.Page(lesson) {
            entries[0].detachDrawing()
        }
        entries[0].visualReceipts = visualReceipts.filter { $0.matches(entry) }
        visualReceipts.removeAll { $0.matches(entry) }
        return entries[0]
    }

    func resetContext(keepingVisualReceipts: Bool = false) {
        previous = nil
        precedingTutor = nil
        lastChoice = nil
        transitionDelegationID = nil
        pendingChoice = nil
        lastGuidance = nil
        lastCoverage = nil
        guidanceContext = nil
        if !keepingVisualReceipts { visualReceipts.removeAll() }
        studentRequest = nil
    }

    /// There is exactly one outstanding invitation, bound to the spoken
    /// question. A plain yes after a subject question is never a topic change.
    func choice(for phrase: Phrase, lesson: TutorSession) -> TutorSession.NextGoal? {
        guard phrase.role == "student", !phrase.uncertain, let next = lesson.liveGoal,
              lesson.detour == nil, lesson.suggestion == nil, lesson.settings.mode == "topic" else { return nil }
        let needsInvitation = lesson.guidedTopic != nil && next.automatic == false
        if !needsInvitation && TutorSpeechRouting.skipsGoal(phrase.text) { return next }
        guard lesson.liveFocus == nil else { return nil }
        let invitation = phrase.id == previous?.id ? precedingTutor : previous
        guard let invitation, invitation.role == "tutor", !invitation.uncertain,
              invitation.streamID == phrase.streamID, TutorSpeechRouting.acceptsGoal(phrase.text),
              TutorSpeechRouting.goalOffered(invitation.text, topic: next.topic) else { return nil }
        return next
    }

    func typed(_ text: String, streamID: UUID) -> Phrase {
        Phrase(id: UUID(), streamID: streamID, revision: 1, role: "student", text: text,
               startMs: 0, endMs: 0, uncertain: false)
    }

    func enqueue(_ phrase: Phrase, typed: Bool, lesson: TutorSession, voice: TutorVoice,
                 work: TutorBoardWork, helped: Bool, interacting: Bool, illustration: TutorIllustration.Sample?,
                 displayedFigure: Bool? = nil, explicitDrawing: Bool = false) {
        guard let token = voice.receiptToken, phrase.streamID == voice.streamID,
              let current = lesson.current, !lesson.restricted, !lesson.finished else { return }
        let visual = voice.media.source != nil || voice.media.isLoading
        let student = phrase.role == "student"
        let advanceLine = illustration?.canExtend == true &&
            TutorSpeechRouting.requestsNextLine(phrase.text, tutor: !student)
        let next = !visual && !interacting && !advanceLine ? choice(for: phrase, lesson: lesson) : nil
        var entry = Entry(sessionID: lesson.id, boardID: lesson.board.id, promptVersion: current.version,
                          receipt: token, phrase: phrase, typed: typed, visual: visual, helped: helped,
                          work: student ? work : nil, choice: next, stamp: voice.stamp, illustration: illustration)
        entry.sourcePage = TutorIllustration.Page(lesson)
        if TutorNotebook.enabled { entry.displayedFigure = displayedFigure }
        if !student, voice.releasedTransitionID == (lesson.liveGoal?.transitionID ?? lesson.pendingTransitionID) {
            entry.releasedTransitionID = voice.releasedTransitionID
        }
        if student, let repair = lesson.liveRepair, repair.learnerCheck != nil, repair.streamID == phrase.streamID,
           repair.version == lesson.version, voice.displayedCheckVersion == repair.version {
            entry.displayedCheckVersion = repair.version
        }
        if student, !interacting, !visual, voice.boardTransmitting {
            if let illustration {
                if illustration.readings != nil { entry.sharedBoardID = illustration.boardID }
            } else if lesson.board.kind == "graph", !work.strokes.isEmpty {
                entry.sharedBoardID = lesson.board.id
            }
        }
        if lesson.liveIllustrations == true, !visual, !interacting || TutorNotebook.enabled, !phrase.uncertain || entry.displayOnly, next == nil,
           lesson.suggestion == nil {
            let paper = TutorNotebook.enabled || illustration != nil || lesson.board.kind == "graph" ||
                lesson.board.kind == "canvas" || !work.strokes.isEmpty
            entry.advanceLine = advanceLine
            entry.workspace = advanceLine || explicitDrawing || entry.displayOnly ? .illustrate : TutorSpeechRouting.workspaceAction(
                phrase.text, tutor: !student, hasPaper: paper, hasDiagram: displayedFigure == true || illustration?.isDiagram == true,
                topicOverviews: lesson.supportsTopicOverview)
            entry.topicOverview = student && lesson.supportsTopicOverview && entry.workspace == .illustrate &&
                TutorSpeechRouting.requestsOverview(phrase.text)
            if !paper, lesson.canRestore, entry.workspace == nil,
               TutorSpeechRouting.workspaceAction(phrase.text, tutor: !student, hasPaper: true) == .restore {
                entry.workspace = .restore
            }
            if student, entry.workspace == nil, !(paper && TutorSpeechRouting.discussingSketch(phrase.text)),
               acceptedActivity(phrase.text, streamID: phrase.streamID) { entry.workspace = .illustrate }
        }
        // A spoken promise to show the thing just requested is not a
        // second generation. A fresh student request can always retry.
        if student {
            let requested = entry.workspace == .illustrate || entry.workspace == .restore
            if !typed, requested || studentRequest?.id == phrase.id {
                voice.trackVisualRequest(phrase, requested: requested)
            }
            if requested {
                studentRequest = (phrase.streamID, entry.boardID, entry.promptVersion, phrase.id)
            } else if studentRequest?.id != phrase.id, !TutorSpeechRouting.visualTail(phrase.text) {
                studentRequest = nil
            }
        } else if let request = studentRequest, request.stream == phrase.streamID,
                  request.board == entry.boardID, request.prompt == entry.promptVersion,
                  entry.workspace == .illustrate || entry.workspace == .restore {
            entry.workspace = nil
        }
        if previous?.id != phrase.id {
            precedingTutor = previous?.role == "tutor" ? previous : nil
            transitionDelegationID = nil
        }
        previous = phrase
        lastChoice = next == nil ? nil : entry
        pendingChoice = nil
        if student { guidanceContext = nil }
        entries.append(entry)
    }

    // Only replies after a verified spoken question can use the new exercise.
    // Never carry earlier work or revisions without their first entry across sessions.
    func handoff(from oldID: UUID, to next: TutorSession, after question: Phrase? = nil) {
        resetContext()
        let pending = entries.filter { $0.sessionID == oldID }
        let complete = Set(pending.filter { $0.phrase.revision == 1 }.map { $0.phrase.id })
        var seen = Set<UUID>()
        let tail = pending.reversed().filter { entry in
            (question != nil && complete.contains(entry.phrase.id)) || seen.insert(entry.phrase.id).inserted
        }
        entries = tail.reversed().map { entry in
            let p = entry.phrase
            if let question, complete.contains(p.id) {
                let belongs = p.streamID == question.streamID && (entry.typed || p.startMs >= question.endMs)
                    && p.id != question.id && !entry.visual && !entry.handoff
                return Entry(sessionID: next.id, boardID: next.board.id, promptVersion: next.current?.version ?? 1,
                             receipt: entry.receipt, phrase: p, typed: entry.typed, visual: entry.visual,
                             helped: entry.helped || entry.illustration != nil,
                             work: belongs && p.role == "student" ? next.work : nil, choice: nil,
                             stamp: entry.stamp, handoff: !belongs)
            }
            let fragment = Phrase(id: UUID(), streamID: p.streamID, revision: 1, role: p.role, text: p.text,
                                  startMs: p.startMs, endMs: p.endMs, uncertain: true)
            return Entry(sessionID: next.id, boardID: next.board.id, promptVersion: next.current?.version ?? 1,
                         receipt: entry.receipt, phrase: fragment, typed: false, visual: entry.visual, helped: false,
                         work: nil, choice: nil, stamp: entry.stamp, handoff: true)
        }
        if question != nil { previous = entries.last?.phrase }
    }

    // After an interrupted response the server may already have the words.
    // Remove confirmed revisions before rebasing any remaining writes. A
    // phrase from another task must never change this board or its evidence.
    func reconcile(with lesson: TutorSession) {
        resetContext()
        entries.removeAll { entry in
            lesson.history.contains { $0.phraseID == entry.phrase.id && ($0.phraseRevision ?? 0) >= entry.phrase.revision }
        }
        for i in entries.indices {
            entries[i].operationID = UUID()
            entries[i].handoff = entries[i].handoff || entries[i].boardID != lesson.board.id ||
                entries[i].promptVersion != lesson.current?.version
        }
    }

    func isTransition(_ text: String) -> Bool {
        guard let phrase = lastChoice?.phrase else { return false }
        return phrase.text.trimmingCharacters(in: .whitespacesAndNewlines) == text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func acceptedActivity(_ text: String, streamID: UUID) -> Bool {
        guard let last = previous, !last.uncertain, last.streamID == streamID else { return false }
        let offer: Phrase?
        if last.role == "tutor" {
            offer = last
        } else {
            guard last.text.trimmingCharacters(in: .whitespacesAndNewlines) ==
                    text.trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
            offer = precedingTutor
        }
        guard let offer, offer.role == "tutor", !offer.uncertain, offer.streamID == streamID else { return false }
        return TutorSpeechRouting.acceptsActivity(text, after: offer.text)
    }

    func delegatedTransition(_ id: String) { transitionDelegationID = id }

    func discardExpiredCall() {
        guard let receipt = entries.first?.receipt else { return }
        entries.removeAll { $0.receipt == receipt }
        resetContext()
    }

    func acknowledge(_ entry: Entry, version: Int) {
        guard entries.first?.operationID == entry.operationID else { return }
        entries.removeFirst()
        if entry.phrase.role == "student" && !entries.contains(where: { $0.phrase.role == "student" }) {
            guidanceContext = (entry, version)
        }
        if let goal = entry.choice, lastChoice?.operationID == entry.operationID, entries.isEmpty {
            pendingChoice = Choice(goal: goal, sessionID: entry.sessionID, version: version,
                streamID: entry.phrase.streamID, stamp: entry.stamp, delegation: transitionDelegationID)
        }
    }

    func current(_ choice: Choice, lesson: TutorSession, voice: TutorVoice) -> Bool {
        guard entries.isEmpty, !voice.hasUnpublishedSpeech, lesson.liveGoal?.transitionID == choice.goal.transitionID else { return false }
        if let prompt = choice.delivered {
            if let receipt = choice.goal.delivery {
                guard receipt == lesson.liveGoal?.delivery, receipt.streamID == choice.streamID,
                      receipt.version == choice.version, receipt.phraseID == prompt.id,
                      receipt.revision == prompt.revision, receipt.endMs == prompt.endMs,
                      lesson.pendingTransitionID == choice.goal.transitionID else { return false }
            } else if lesson.version != choice.version { return false }
            return voice.active && voice.streamID == choice.streamID && lesson.id == choice.sessionID &&
                lesson.version >= choice.version && lesson.liveGoal?.spokenVersion == choice.version &&
                lesson.liveGoal?.objectiveID == choice.goal.objectiveID &&
                lesson.liveGoal?.objectiveVersion == choice.goal.objectiveVersion &&
                voice.stamp == choice.stamp
        }
        guard voice.active, voice.stamp == choice.stamp, voice.streamID == choice.streamID,
              lesson.id == choice.sessionID, lesson.version >= choice.version,
              lesson.history.last?.version == choice.version, lesson.history.last?.role == "student",
              let goal = lesson.liveGoal else { return false }
        return goal.objectiveID == choice.goal.objectiveID && goal.objectiveVersion == choice.goal.objectiveVersion
    }

    func guide(_ lesson: TutorSession, voice: TutorVoice, work: TutorBoardWork) {
        guard voice.natural, voice.active, entries.isEmpty, !lesson.finished, !lesson.outdated,
              lesson.sessionArc?.phase != "closing", lesson.sessionArc?.phase != "complete",
              lesson.liveRepair == nil, lesson.pendingTransitionID == nil, lesson.liveGoal?.spokenVersion == nil, pendingChoice == nil,
              !voice.media.isLoading, voice.media.source == nil, !voice.muted else { return }
        if lesson.settings.voiceVersion?.usesLiveTeacher == true {
            // A review can outlive a spoken reply. Its scope is the task.
            if work == lesson.work { voice.refreshRecord(lesson) }
            return
        }
        guard let (entry, version) = guidanceContext, !entry.visual, !entry.handoff, !entry.phrase.uncertain,
              entry.sessionID == lesson.id, entry.phrase.streamID == voice.streamID,
              entry.promptVersion == lesson.current?.version, entry.boardID == lesson.board.id,
              entry.work == work, work == lesson.work, voice.stamp == entry.stamp,
              lesson.history.last?.role == "student", lesson.history.last?.version == version,
              lastGuidance != version else { return }
        let scope: TutorSession.LiveCoverage
        if let coverage = lesson.liveCoverage {
            scope = coverage
        } else {
            // Only a material new conflict can use the fallback. Routine
            // assessment summaries stay in the review, even on older servers.
            guard lesson.settings.voiceVersion != .c21, lesson.liveProgress?.lastVersion == version,
                  let point = lesson.liveProgress?.attention, !point.isEmpty else { return }
            scope = .init(streamID: voice.streamID, promptVersion: entry.promptVersion, answerVersion: version,
                          followUp: true, text: point)
        }
        guard !scope.text.isEmpty, scope.text != lastCoverage,
              voice.offerCoverage(scope, boardID: lesson.board.id, version: version) else { return }
        lastGuidance = version
        lastCoverage = scope.text
    }
}
