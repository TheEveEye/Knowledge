import SwiftUI

struct TutorSessionView: View {
    let subjectID: UUID
    let sessionID: UUID
    let startVoice: Bool
    var opening: TutorSession?
    var voicePreparation: TutorLivePreparation?
    var reviewingEarlierGoal = false
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.scenePhase) private var phase
    @State private var controller: TutorSessionController?
    @State private var error: String?
    @State private var retry = 0
    @State private var loading = false
    @State private var mayStartVoice = true

    private var available: Bool {
        library.ready && library.isForeground && library.activeSubjectID == subjectID && library.loadedSubjectID == subjectID
    }

    private func topicTitle(_ lesson: TutorSession) -> String? {
        if let topic = lesson.guidedTopic?.title, !topic.isEmpty { return topic }
        if lesson.settings.mode == "problem" { return "Your problem" }
        return library.conceptIndex.byID[lesson.objective.conceptID]?.concept.title
    }

    private var title: String {
        guard let lesson = controller?.lesson else { return "Tutor" }
        if lesson.finished { return reviewingEarlierGoal ? "Goal review" : "Session review" }
        return topicTitle(lesson) ?? "Tutor"
    }

    private var subtitle: String {
        guard let controller else { return "" }
        if controller.isClosing && !controller.lesson.finished && controller.action != .finish { return "Wrapping up…" }
        if controller.diagnostics.warning != nil { return "Check diagnostics" }
        if controller.lesson.finished { return topicTitle(controller.lesson) ?? "" }
        return controller.diagnostics.enabled ? "Diagnostics on" : ""
    }

    var body: some View {
        Group {
            if let controller {
                TutorLessonView(model: controller, reviewingEarlierGoal: reviewingEarlierGoal)
            } else if let error {
                ContentUnavailableView {
                    Label("Couldn’t open Tutor", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button { retry += 1 } label: {
                        ActionProgressLabel(title: "Retry", isBusy: loading, busyTitle: "Opening…")
                    }.disabled(loading)
                }
            } else { ProgressView("Opening Tutor…") }
        }
        .navigationTitle(title)
        .navigationSubtitle(subtitle)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: available ? retry : -1) {
            guard available else { controller?.suspend(); return }
            if let controller {
                controller.appear(startVoice: false)
                // Removing evidence in an earlier goal changes this recap
                // without changing the last goal's own revision.
                if controller.lesson.finished, controller.lesson.guidedTopic?.earlier.isEmpty == false {
                    await controller.refreshPresentation()
                }
                return
            }
            loading = true
            defer { loading = false }
            do {
                let lesson: TutorSession
                if mayStartVoice, retry == 0, let opening, opening.id == sessionID, opening.subjectID == subjectID {
                    lesson = opening
                } else {
                    lesson = try await TutorSessionController.fetch(sessionID, subjectID: subjectID, library: library)
                }
                guard available, !Task.isCancelled else { return }
                guard !reviewingEarlierGoal || lesson.finished else { throw KnowledgeAccountError.invalidResponse }
                let value = TutorSessionController(library: library, lesson: lesson)
                controller = value
                let beginCall = !reviewingEarlierGoal && startVoice && mayStartVoice && phase == .active
                if !beginCall { voicePreparation?.cancel() }
                value.appear(startVoice: beginCall, preparation: beginCall ? voicePreparation : nil)
                mayStartVoice = false
            } catch is CancellationError { voicePreparation?.cancel() }
            catch {
                voicePreparation?.cancel()
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
        .onChange(of: phase) { _, next in
            controller?.setSceneActive(next == .active)
            if next == .background {
                mayStartVoice = false
                voicePreparation?.cancel()
                controller?.suspend(reason: "App entered the background")
            }
            if next == .active, available { controller?.appear(startVoice: false) }
        }
        .onDisappear {
            mayStartVoice = false
            voicePreparation?.cancel()
            controller?.suspend(reason: "Left the lesson screen")
        }
    }
}

private struct TutorLessonView: View {
    let model: TutorSessionController
    let reviewingEarlierGoal: Bool
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var panel: TutorPanel?
    @State private var source: EvidencePresentation?
    @State private var confirmReload = false
    @State private var dismissedGap: String?
    @State private var usingKeyboard = false
    @State private var replacement: Transcript?
    @State private var wide = false
    @AccessibilityFocusState private var questionFocused: Bool

    private struct Transcript {
        let boardID: String
        let stamp: UUID
        let text: String
    }

    private struct DisplayedRevision: Equatable {
        let sessionID: UUID
        let version: Int
    }

    private var lesson: TutorSession { model.lesson }
    private var voice: TutorVoice { model.voice }
    private var hasBoard: Bool {
        if inCall && model.exerciseHidden { return false }
        return (inCall && model.illustration != nil) || lesson.board.kind != "prompt" || !model.work.strokes.isEmpty
    }
    private var anchorAtEnd: Bool {
        if inCall { return !model.exerciseHidden && (model.illustration?.board ?? lesson.board).progression != nil }
        return !hasBoard || (lesson.board.progression != nil && displayedPrompt == nil)
    }
    // Finishing stops the transport before the server confirms the review.
    // Keep the workspace visible during that handoff, without flashing the
    // transcript or switching to the text composer.
    private var inCall: Bool {
        voice.active || voice.connecting || (model.action == .finish && lesson.history.last?.isLive == true)
    }
    private var showActivityChoices: Bool {
        guard !model.isClosing, model.action != .finish else { return false }
        return lesson.detour != nil || (lesson.nextGoal?.automatic != true && (!inCall || lesson.liveGoal?.automatic != true))
    }
    private var showingPanel: Bool {
        panel != nil || source != nil || confirmReload || model.leaving != nil
    }
    // Text mode puts only a trailing Tutor message beside the board.
    // A final student message can still be awaiting a reply.
    private var displayedPrompt: TutorSession.Message? {
        guard let last = lesson.dialogue.last, last.role == "tutor" else { return nil }
        // A walkthrough owns its question. Keep it with the current
        // expression and editor, even when the learner restores the board.
        if lesson.board.progression != nil, lesson.instructionActive != false,
           lesson.wrapped != true, last.text == lesson.board.instructions { return nil }
        return last
    }

    // Board reveals and switches are consecutive representations of one
    // exercise. Keep the full sequence in Conversation, leaving one active
    // question here. Never collapse a learner turn or actual feedback.
    private var visibleDialogue: [TutorSession.Message] {
        let messages = lesson.dialogue
        guard let last = messages.last, last.action == "showStep" || last.action == "restore" else { return messages }
        let first = messages.lastIndex { $0.role != "tutor" || !["start", "restore", "showStep"].contains($0.action) }
            .map { messages.index(after: $0) } ?? messages.startIndex
        guard messages[first...].contains(where: { $0.action == "showStep" }) else { return messages }
        return Array(messages[..<first]) + [last]
    }
    private var duplicatePrompt: Bool {
        guard let message = displayedPrompt, !lesson.finished else { return false }
        let instructions = lesson.board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        let spoken = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !instructions.isEmpty, spoken.hasSuffix(instructions) else { return false }
        let preceding = spoken.dropLast(instructions.count).trimmingCharacters(in: .whitespaces)
        return preceding.last.map { ".!?。！？\n".contains($0) } ?? true
    }

    private var lessonContent: some View {
        ScrollViewReader { reader in
            Group {
                if lesson.finished {
                    List {
                        status
                        review
                        if !reviewingEarlierGoal { recommendation }
                    }
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 20) {
                            status
                            if inCall {
                                TutorCallWorkspace(model: model)
                                if hasBoard { board.id(model.surfaceID) }
                                if model.editable { practiceOffer }
                            } else {
                                conversation
                                activity
                            }
                            if showActivityChoices, let next = model.offeredGoal {
                                Button { model.advanceGoal() } label: {
                                    ActionProgressLabel(title: "Continue with \(next.topic)", systemImage: "arrow.right",
                                                        isBusy: model.action == .advanceGoal, busyTitle: "Opening…")
                                        .foregroundStyle(.primary)
                                }
                                .buttonStyle(.bordered)
                                .disabled(!model.canAdvanceGoal)
                            } else if showActivityChoices && lesson.wrapped == true && model.editable && !model.earlierFeedback
                                        && lesson.suggestion == nil && voice.media.source == nil {
                                let next: TutorAction = lesson.detour == nil ? .next : .resume
                                Button { model.leave(next) } label: {
                                    ActionProgressLabel(title: next == .next ? "New example" : "Return to problem",
                                                        systemImage: next == .next ? "arrow.right" : "arrow.uturn.backward",
                                                        isBusy: model.action == next, busyTitle: "Opening…")
                                        .foregroundStyle(.primary)
                                }
                                .buttonStyle(.bordered)
                                .disabled(!model.canAct || model.tooLong)
                            }
                            if !model.isClosing && model.action != .finish { recommendation }
                        }
                        .padding(.horizontal)
                        .padding(.vertical, 12)
                        .frame(maxWidth: hasBoard ? 1050 : 680, alignment: .leading)
                        .frame(maxWidth: .infinity)
                        .id("sessionContent")
                    }
                    .defaultScrollAnchor(anchorAtEnd ? .bottom : .top, for: .initialOffset)
                    .defaultScrollAnchor(anchorAtEnd ? .bottom : .top, for: .sizeChanges)
                    .defaultScrollAnchor(.top, for: .alignment)
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .simultaneousGesture(TapGesture().onEnded {
                if usingKeyboard { usingKeyboard = false }
            }, isEnabled: usingKeyboard)
            .onChange(of: DisplayedRevision(sessionID: lesson.id, version: lesson.history.last?.version ?? 0)) { _, _ in
                guard !model.earlierFeedback, !lesson.finished, !inCall || lesson.history.last?.isLive != true else { return }
                if !inCall, lesson.board.progression != nil, displayedPrompt == nil {
                    reader.scrollTo(TutorBoardDecision.ScrollTarget(boardID: lesson.board.id), anchor: .center)
                } else {
                    reader.scrollTo(inCall ? "sessionContent" : "lesson", anchor: .top)
                }
                if !inCall && displayedPrompt != nil && panel == nil && source == nil { questionFocused = true }
            }
            .onChange(of: lesson.finished) { _, finished in
                if finished { usingKeyboard = false }
            }
            .onChange(of: model.error) { _, error in if error != nil { reader.scrollTo("error", anchor: .top) } }
            .onChange(of: voice.error) { _, error in if error != nil { reader.scrollTo("voiceError", anchor: .top) } }
            .onChange(of: inCall) { _, active in
                guard !lesson.finished, model.action != .finish else { return }
                reader.scrollTo(active ? "sessionContent" : "lesson", anchor: .top)
            }
            .onChange(of: voice.media.source) { _, value in
                if value != nil { reader.scrollTo("sessionContent", anchor: .top) }
            }
            .onChange(of: voice.visibleCheck) { _, check in
                guard let check, inCall, !lesson.finished, check == lesson.liveRepair else { return }
                reader.scrollTo(check.version, anchor: .top)
            }
            .onChange(of: lesson.liveQuestion) { _, question in
                guard question != nil, voice.active, !model.interacting, !model.exerciseHidden,
                      !model.earlierFeedback, voice.media.source == nil, model.illustration == nil,
                      voice.visibleCheck == nil, !lesson.finished else { return }
                reader.scrollTo("sessionContent", anchor: .top)
            }
            .onChange(of: model.surfaceID) { _, id in
                guard inCall, !lesson.finished, !model.exerciseHidden else { return }
                if let board = model.illustration?.board, board.progression != nil {
                    reader.scrollTo(TutorBoardDecision.ScrollTarget(boardID: board.id), anchor: .center)
                } else {
                    reader.scrollTo(model.illustration == nil ? "sessionContent" : id, anchor: .top)
                }
            }
        }
    }

    var body: some View {
        let revision = DisplayedRevision(sessionID: lesson.id, version: lesson.version)
        VStack(spacing: 0) {
            lessonContent
            if model.editable && model.action != .finish {
                TutorComposer(model: model, usingKeyboard: $usingKeyboard)
                    .layoutPriority(1)
            }
        }
        .toolbar {
            lessonToolbar
            if model.editable && voice.active && !usingKeyboard {
                TutorVoiceToolbar(model: model, usingKeyboard: $usingKeyboard)
            }
        }
        .sheet(item: $panel) { panel in
            TutorPanelView(panel: panel, model: model).cloudConnectionGate()
        }
        .sheet(item: $source) { presentation in
            EvidenceView(presentation: presentation).cloudConnectionGate()
        }
        .onChange(of: showingPanel) { _, value in
            model.setCovered(value)
        }
        .onChange(of: usingKeyboard) { _, focused in
            model.keyboardFocusChanged(focused)
        }
        .confirmationDialog("Leave this work?", isPresented: .init(
            get: { model.leaving != nil }, set: { if !$0 { model.leaving = nil } }
        ), presenting: model.leaving) { departure in
            Button(departure.action == .next ? "Start new example" : "Return to problem") {
                if departure.boardID == lesson.board.id, departure.promptVersion == lesson.current?.version {
                    model.submit(departure.action)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { departure in
            if departure.action == .next && lesson.liveGoal?.withinGoal == true {
                Text("You can return to this board with Switch board. An unsent message will be discarded.")
            } else {
                Text("You won’t be able to keep editing this board or draft.")
            }
        }
        .onChange(of: model.revisionDraft) { _, _ in usingKeyboard = true }
        .confirmationDialog("Replace your draft with your last words?", isPresented: .init(
            get: { replacement != nil }, set: { if !$0 { replacement = nil } }
        ), titleVisibility: .visible, presenting: replacement) { transcript in
            Button("Use as draft") { use(transcript) }
            Button("Cancel", role: .cancel) {}
        }
        .onChange(of: voice.active) { _, _ in replacement = nil }
        .onChange(of: voice.awaitingGreeting) { _, waiting in
            if !waiting { model.updateBoardSharing() }
        }
        .onChange(of: voice.boardTransmitting) { _, sending in
            if sending { model.shareInkMeasurements() }
        }
        .onChange(of: library.automaticallyShareTutorBoards) { _, enabled in
            model.boardPreferenceChanged(enabled)
        }
        .onChange(of: lesson.board.id) { _, _ in replacement = nil }
        .sensoryFeedback(.selection, trigger: model.diagnostics.marks)
        .alert("Replace unsaved edits with the saved session?", isPresented: $confirmReload) {
            Button("Reload", role: .destructive) { model.reload() }
            Button("Cancel", role: .cancel) {}
        }
        // Versions start over at each goal, including during one voice call.
        .task(id: revision) {
            guard model.lesson.id == revision.sessionID else { return }
            model.displayed(version: revision.version)
        }
    }

    @ToolbarContentBuilder private var lessonToolbar: some ToolbarContent {
        if model.editable && voice.active && usingKeyboard {
            ToolbarItem(placement: .primaryAction) { TutorMicrophoneButton(voice: voice) }
        }
        ToolbarItem(placement: .primaryAction) {
            Menu {
                if model.editable {
                    messageActions
                    if lesson.awaitingProblem != true { Section { TutorLessonActions(model: model) } }
                }
                if !lesson.finished {
                    Button("Conversation", systemImage: "text.bubble") { panel = .conversation }
                }
                if lesson.finished && !lesson.outdated && lesson.awaitingProblem != true {
                    NavigationLink {
                        CloudConceptMapView(subjectID: lesson.subjectID, initialConceptID: lesson.objective.conceptID,
                                            returnSessionID: lesson.id)
                    } label: {
                        Label("View on concept map", systemImage: "point.3.connected.trianglepath.dotted")
                    }
                }
                if !lesson.finished && lesson.awaitingProblem != true {
                    Button("Goal and progress", systemImage: "checklist") { panel = .progress }
                }
                if let message = lesson.current, !message.citations.isEmpty {
                    Button(lesson.restricted ? "View selected notes" : "View notes", systemImage: "text.quote") {
                        model.revealSupport()
                        source = EvidencePresentation(references: message.citations)
                    }
                    .accessibilityHint("Opening supporting passages counts as help on this problem.")
                }
                if model.editable {
                    Button("Session settings", systemImage: "slider.horizontal.3") { panel = .preferences }
                    if model.diagnostics.canMark {
                        Button("Flag this moment", systemImage: "flag") { model.diagnostics.flagMoment() }
                    }
                }
                Button("Diagnostics", systemImage: "waveform.path.ecg") { panel = .diagnostics }
            } label: {
                let busy = model.action.map { [.hint, .explain, .showStep, .next, .resume, .restore].contains($0) } ?? false
                ActionProgressLabel(title: busy ? "Working…" : "Session", systemImage: "ellipsis", isBusy: busy, style: .toolbar)
                    .labelStyle(.iconOnly)
            }
            .disabled(model.action == .advanceGoal || model.action == .finish)
        }
        if model.editable {
            ToolbarItem(placement: .confirmationAction) {
                Button { model.submit(.finish) } label: {
                    ActionProgressLabel(title: "Finish", isBusy: model.action == .finish, busyTitle: "Finishing…")
                }
                .disabled(!model.canAct || model.tooLong)
            }
        }
    }

    @ViewBuilder private var messageActions: some View {
        @Bindable var library = library
        let boardID = lesson.board.id
        if voice.active {
            if (usingKeyboard && voice.sharingAnything) || voice.boardIdle {
                Button("Stop sharing", systemImage: "stop.circle") { voice.stopSharing() }
            }
            if usingKeyboard {
                Button("End voice", systemImage: "phone.down.fill", role: .destructive) { model.stopVoice() }
            }
            if model.canRevealStep {
                Button("Show the next step", systemImage: "list.number") { model.revealStep() }
                    .disabled(!model.canAct || model.unsaved || model.saving || !model.draft.isEmpty || model.preparingIllustration)
            }
            if model.illustration != nil || model.exerciseHidden {
                Button("Show exercise", systemImage: "arrow.uturn.backward") { model.showExercise() }
            }
            if !model.earlierIllustrations.isEmpty {
                Menu("Earlier visuals", systemImage: "rectangle.stack") {
                    ForEach(model.earlierIllustrations.reversed(), id: \.board.id) { item in
                        Button(item.board.progression.map { "\(item.board.title) · \($0.index)" } ?? item.board.title) {
                            model.restoreIllustration(item.board.id)
                        }
                    }
                }
            }
            if voice.media.source == nil && !voice.media.isLoading {
                Toggle("Automatically share board video", isOn: $library.automaticallyShareTutorBoards)
                    .accessibilityHint("Send Tutor the visible graph or sketchpad during voice sessions.")
                if hasBoard && (!voice.sharing || voice.boardIdle) {
                    Button(voice.boardIdle ? "Resume board video" : "Share board video now", systemImage: "rectangle.on.rectangle") {
                        model.updateBoardSharing(manual: true)
                    }
                }
            }
            if !voice.studentCaption.isEmpty {
                let transcript = Transcript(boardID: boardID, stamp: voice.stamp, text: voice.studentCaption)
                Button("Use my last words as a draft", systemImage: "text.quote") {
                    if model.hasText && model.draft != transcript.text { replacement = transcript }
                    else { use(transcript) }
                }
                .disabled(!model.canAct)
            }
        } else if !lesson.restricted && library.apiEnabled &&
                    (model.hasText || model.changed && lesson.board.drawing?.track == nil || usingKeyboard) {
            Button("Start voice", systemImage: "waveform") {
                usingKeyboard = false
                model.connect()
            }
            .disabled(!model.canAct || model.saving)
        }
        if model.hasText && lesson.awaitingProblem != true && voice.media.source == nil {
            Button("Check answer", systemImage: "checkmark.circle") {
                guard boardID == lesson.board.id, model.hasText, model.canAct, !model.tooLong else { return }
                usingKeyboard = false
                model.submit(.answer)
            }
            .disabled(!model.canAct || model.tooLong)
        }
    }

    private func use(_ transcript: Transcript) {
        guard voice.active, model.canAct, transcript.stamp == voice.stamp,
              transcript.boardID == lesson.board.id, transcript.text == voice.studentCaption else { return }
        model.draft = transcript.text
        usingKeyboard = true
    }

    @ViewBuilder private var status: some View {
        if model.error != nil || model.reloading {
            Section {
                if let error = model.error { InlineErrorMessage(message: error).id("error") }
                if model.canRetrySave {
                    Button { model.retrySave() } label: {
                        ActionProgressLabel(title: "Retry save", systemImage: "arrow.clockwise",
                                            isBusy: model.saving, busyTitle: "Saving…")
                    }
                    .disabled(model.saving || !model.canAct)
                }
                if model.needsReload || model.reloading {
                    Button {
                        if model.unsaved { confirmReload = true }
                        else { model.reload() }
                    } label: {
                        ActionProgressLabel(title: "Reload session", systemImage: "arrow.clockwise",
                                            isBusy: model.reloading, busyTitle: "Reloading…")
                    }
                    .disabled(model.reloading)
                }
            }
        }
        if let error = voice.error, !lesson.finished {
            InlineErrorMessage(message: error).id("voiceError")
            if voice.audioInterrupted, !lesson.restricted, library.apiEnabled, model.editable {
                Button("Resume voice", systemImage: "waveform") {
                    usingKeyboard = false
                    model.connect()
                }
                .buttonStyle(.bordered)
                .disabled(!model.canResumeVoice)
                .accessibilityHint("Reconnects to GPT-Live 1.2 using the server allowance.")
            }
        }
        if lesson.outdated {
            Label("The material changed. This session is available for review.", systemImage: "clock.arrow.circlepath")
        }
    }

    @ViewBuilder private var conversation: some View {
        ForEach(model.earlierDialogues) { step in
            ForEach(step.messages) { message in
                dialogueLine(message)
            }
            if step.id != bridge?.id { dialogueLine(step.feedback) }
        }
        let messages = visibleDialogue
        ForEach(messages) { message in
            if message.role == "student" || message.id != messages.last?.id {
                dialogueLine(message)
            }
        }
    }

    private func dialogueLine(_ message: TutorSession.Message) -> some View {
        let student = message.role == "student"
        return VStack(alignment: student ? .trailing : .leading, spacing: 4) {
            if student {
                Text("You").font(.caption.weight(.medium)).foregroundStyle(.secondary)
            }
            TutorBoardText(message.text)
                .textSelection(.enabled)
                .multilineTextAlignment(student ? .trailing : .leading)
        }
        .padding(student ? .leading : .trailing, 24)
        .frame(maxWidth: .infinity, alignment: student ? .trailing : .leading)
        .accessibilityElement(children: .combine)
    }

    // Keep the bridge and the first question in one scroll target. The
    // previous goal's message IDs start over in each new server record.
    private var bridge: TutorSessionController.EarlierDialogue? {
        lesson.history.count == 1 ? model.earlierDialogues.last : nil
    }

    @ViewBuilder private var activity: some View {
        let split = wide && typeSize < .xxLarge && hasBoard && displayedPrompt != nil
        let layout = split ? AnyLayout(HStackLayout(alignment: .top)) : AnyLayout(VStackLayout(alignment: .leading))
        layout {
            VStack(alignment: .leading) {
                if let bridge { dialogueLine(bridge.feedback).padding(.bottom, 8) }
                if let preview = lesson.sessionArc?.preview, lesson.history.count == 1,
                   !preview.isEmpty, preview != displayedPrompt?.text {
                    Text(preview).font(.subheadline).foregroundStyle(.secondary)
                }
                if let detour = lesson.detour { Text(detour).font(.headline) }
                else if lesson.caseKind == "transfer" { Text("New case").font(.subheadline).foregroundStyle(.secondary) }
                prompt
                if let reference = model.voiceReference {
                    TutorBoardView(board: reference.board, work: .constant(reference.work),
                                   editable: false, sharing: false, onFrame: { _ in })
                }
                if model.editable { practiceOffer }
            }
            .frame(maxWidth: split ? 355 : .infinity, alignment: .leading)
            if hasBoard { board }
        }
        .onGeometryChange(for: Bool.self) { $0.size.width >= 780 } action: { wide = $0 }
        .id("lesson")
    }

    private var prompt: some View {
        VStack(alignment: .leading) {
            if model.earlierFeedback {
                Label("Feedback on the previous work", systemImage: "clock.arrow.circlepath")
                    .font(.callout).foregroundStyle(.secondary)
            }
            if let message = displayedPrompt {
                TutorPromptText(text: message.text)
                    .accessibilityElement(children: .combine)
                    .accessibilityFocused($questionFocused)
                if message.supplemental && !(["start", "restore"].contains(message.action) && lesson.settings.mode == "topic") {
                    Label("Supplementary explanation", systemImage: "book")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var board: some View {
        let surface = model.surfaceID
        let extra = inCall ? model.illustration : nil
        let active = lesson.wrapped != true && lesson.instructionActive != false &&
            (!inCall || lesson.liveQuestion?.sameCase != false)
        let followUp = inCall && model.work.points == lesson.checkedPoints ? lesson.constructionQuestion : nil
        let edits = extra.map { model.illustrationBinding($0) } ?? model.workBinding(for: lesson.board)
        return TutorBoardView(board: extra?.board ?? lesson.board.displaying(followUp), work: edits,
                              editable: model.canDraw, sharing: voice.sharingSurface == surface && !voice.boardIdle,
                              onFrame: { model.submitBoardFrame($0, surface: surface) },
                              showInstructions: extra != nil || lesson.finished || (active && (inCall || !duplicatePrompt)),
                              onInteractionChange: model.boardInteraction,
                              onSurfaceVisibility: inCall ? { model.surfaceVisibility(surface, visible: $0) } : nil)
            .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var practiceOffer: some View {
        if let suggestion = lesson.suggestion {
            VStack(alignment: .leading) {
                Text(suggestion.reason).foregroundStyle(.secondary)
                let question = suggestion.question ?? "Practice \(suggestion.skill) first, or stay here?"
                if inCall || displayedPrompt?.text.contains(question) != true { Text(question).font(.headline) }
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
                layout {
                    Button { model.submit(.detour) } label: {
                        ActionProgressLabel(title: "Practice", isBusy: model.action == .detour, busyTitle: "Opening…")
                    }
                    Button { model.submit(.stay) } label: {
                        ActionProgressLabel(title: "Stay here", isBusy: model.action == .stay, busyTitle: "Continuing…")
                    }
                }
                .buttonStyle(.bordered)
            }
            .disabled(!model.canAct || model.tooLong)
        }
    }

    @ViewBuilder private var review: some View {
        TutorProgressContent(model: model, reviewingEarlierGoal: reviewingEarlierGoal)
        Section {
            Button { panel = .conversation } label: {
                Label { Text("Conversation").foregroundStyle(Color.primary) } icon: { Image(systemName: "text.bubble") }
            }
            if !lesson.draft.isEmpty {
                VStack(alignment: .leading) {
                    Text("Unsubmitted draft").font(.headline)
                    Text(lesson.draft).textSelection(.enabled)
                }
            }
            if lesson.board.kind != "prompt" || !lesson.work.strokes.isEmpty {
                NavigationLink {
                    TutorWorkReview(board: lesson.board, original: lesson.work)
                        .navigationTitle("Board")
                        .navigationBarTitleDisplayMode(.inline)
                } label: {
                    Label("View board", systemImage: "pencil.and.scribble")
                }
            }
        }
    }

    @ViewBuilder private var recommendation: some View {
        if let gap = lesson.gaps.first(where: { $0.criterionID != lesson.settings.gapCriterionID }),
           gap.criterionID != dismissedGap, lesson.detour == nil {
            Section("Suggested practice") {
                VStack(alignment: .leading) {
                    Text(gap.skill).font(.headline)
                    Text("This came up on \(gap.episodes) separate problems. \(gap.reason)")
                        .foregroundStyle(.secondary)
                }
                if let examples = gap.examples, !examples.isEmpty {
                    TutorGapExamples(examples: examples)
                }
                NavigationLink {
                    TutorStartView(subjectID: lesson.subjectID, gap: gap, sourceIDs: lesson.settings.sourceIDs)
                } label: {
                    Label("Plan a focused session", systemImage: "graduationcap")
                }.disabled(model.action != nil)
                Button {
                    if let id = gap.evidenceID {
                        model.submit(.later, extra: ["deferGap": .string(id)])
                    } else { dismissedGap = gap.criterionID }
                } label: {
                    ActionProgressLabel(title: "Later", isBusy: model.action == .later, busyTitle: "Saving…")
                }
                .disabled(!model.canCorrect || model.tooLong)
            }
        }
    }
}

/// Keep explanatory text readable and bring a final short question forward.
private struct TutorPromptText: View {
    let text: String

    static func question(in text: String) -> Range<String.Index>? {
        guard text.last == "?" || text.last == "？" else { return nil }
        let split = [". ", "! ", "? ", ".” ", "!” ", "?” ", ".\" ", "\n", "。", "！", "？"].compactMap { separator in
            text.dropLast().range(of: separator, options: .backwards)?.upperBound
        }.max() ?? text.startIndex
        guard text[split...].count <= 200 else { return nil }
        return split..<text.endIndex
    }

    var body: some View {
        VStack(alignment: .leading) {
            if let question = Self.question(in: text) {
                let setup = text[..<question.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
                if !setup.isEmpty { TutorBoardText(setup) }
                TutorBoardText(String(text[question])).font(.body.weight(.medium))
                    .accessibilityAddTraits(.isHeader)
            } else {
                TutorBoardText(text)
                    .font(.body)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
    }
}

private struct TutorCallWorkspace: View {
    let model: TutorSessionController
    private var voice: TutorVoice { model.voice }
    private var lesson: TutorSession { model.lesson }

    // Keep the committed task visible through learner answers. Follow-ups
    // can change the question without replacing the exercise or its edits.
    private var taskText: String? {
        guard model.editable, !model.earlierFeedback, lesson.suggestion == nil,
              lesson.wrapped != true, !model.exerciseHidden, model.illustration?.restored != true,
              voice.media.source == nil else { return nil }
        let supplement = model.illustration?.board
        // A supporting picture never replaces the problem or its givens.
        // A walkthrough owns just its current line.
        guard supplement?.progression == nil else { return nil }
        if let followUp = lesson.liveQuestion {
            if followUp.sameCase, supplement != nil || lesson.board.kind == "prompt" && model.work.strokes.isEmpty,
               lesson.instructionActive != false, lesson.board.instructions != followUp.text {
                return lesson.board.instructions + "\n" + followUp.text
            }
            return followUp.text
        }
        if lesson.instructionActive != false {
            guard supplement != nil || lesson.board.kind == "prompt" && model.work.strokes.isEmpty else { return nil }
            let task = lesson.board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
            return task.isEmpty || supplement?.instructions == task || supplement?.title == task ? nil : task
        }
        guard let text = lesson.current?.text.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        // Keep the setup with the question, including notation and units.
        return text
    }

    private var status: (title: String, symbol: String) {
        if let source = voice.media.source {
            return source == .camera ? ("Sharing camera", "video.fill") : ("Sharing photo", "photo.fill")
        }
        if voice.sharing {
            if voice.boardIdle { return ("Board video paused", "pause.rectangle") }
            return (voice.boardTransmitting ? "Sharing board" : "Starting board video…", "rectangle.on.rectangle")
        }
        return voice.muted ? ("Microphone off", "mic.slash") : ("Voice on", "waveform")
    }

    var body: some View {
        VStack(alignment: .leading) {
            if voice.active {
                ActionProgressLabel(title: status.title, systemImage: status.symbol,
                                    isBusy: model.action == .voice || model.preparingIllustration,
                                    busyTitle: model.preparingIllustration ? "Preparing visual…" : voice.sharingAnything ? status.title : "Thinking…")
                    .controlSize(.small)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if let hint = voice.recoveryHint, voice.error == nil, model.error == nil, model.action == nil {
                    Text(hint)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if voice.media.source != nil, let preview = voice.media.preview {
                Image(decorative: preview, scale: 1)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: 420)
            } else {
                // The opening exercise is usable as soon as it arrives,
                // even if the first audible words take longer than usual.
                if voice.awaitingGreeting, voice.recoveryHint == nil,
                   lesson.sessionArc?.phase == "orientation", let preview = lesson.sessionArc?.preview {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let question = voice.visualQuestion {
                    TutorPromptText(text: question)
                }
                if let check = voice.visibleCheck, check == lesson.liveRepair, check.version == lesson.version,
                   check.boardID == lesson.board.id, let question = check.learnerCheck {
                    TutorPromptText(text: question)
                        .id(check.version)
                        .onScrollVisibilityChange(threshold: 0.5) { visible in
                            if visible, check == model.lesson.liveRepair { voice.checkAppeared(check) }
                        }
                } else if let taskText {
                    let surface = model.surfaceID
                    let followUp = lesson.liveQuestion
                    TutorPromptText(text: taskText)
                        .onScrollVisibilityChange(threshold: 0.1) { shown in
                            if shown, let followUp, model.lesson.liveQuestion == followUp, surface == model.surfaceID {
                                model.diagnostics.record("cue", "Follow-up question visible · \(followUp.version) · \(taskText)",
                                                         stream: voice.streamID)
                            }
                            if model.illustration == nil, model.lesson.liveQuestion == followUp,
                               lesson.board.kind == "prompt", model.work.strokes.isEmpty {
                                model.surfaceVisibility(surface, visible: shown)
                            }
                        }
                        .id("\(surface)-\(followUp?.version ?? 0)")
                }
            }
        }
    }
}

struct TutorLessonActions: View {
    let model: TutorSessionController

    var body: some View {
        Group {
            if !model.voice.active, model.lesson.canShowStep == true {
                Button(model.lesson.board.progression == nil ? "Work step by step" : "Show next step",
                       systemImage: "list.number") {
                    model.submit(.showStep)
                }
                .disabled(!model.draft.isEmpty || !model.work.strokes.isEmpty)
            }
            Button("Hint", systemImage: "lightbulb") { model.submit(.hint) }
            Button("Explain", systemImage: "text.book.closed") { model.submit(.explain) }
            if model.lesson.canRestore {
                Button("Switch board", systemImage: "rectangle.on.rectangle") { model.submit(.restore) }
            }
            if model.lesson.detour == nil {
                Button("New example", systemImage: "arrow.right") { model.leave(.next) }
                if let goal = model.skippableGoal, goal.withinGoal != true {
                    Button("Skip this concept", systemImage: "forward.end") { model.skipConcept() }
                        .disabled(model.saving || !model.draft.isEmpty || model.unsaved)
                }
            } else {
                Button("Return to problem", systemImage: "arrow.uturn.backward") { model.leave(.resume) }
            }
        }
        .disabled(!model.canAct || model.tooLong)
    }
}
