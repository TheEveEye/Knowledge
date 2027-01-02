import SwiftUI

func tutorOpeningFailure(_ title: LocalizedStringKey, error: String, loading: Bool, retry: @escaping () -> Void) -> some View {
    ContentUnavailableView {
        Label(title, systemImage: "exclamationmark.triangle")
    } description: {
        Text(error)
    } actions: {
        Button(action: retry) {
            ActionProgressLabel(title: "Retry", isBusy: loading, busyTitle: "Opening…")
        }.disabled(loading)
    }
}

struct TutorSessionView: View {
    let subjectID: UUID
    let sessionID: UUID
    let startVoice: Bool
    var opening: TutorSession?
    var voicePreparation: TutorLivePreparation?
    var reviewingEarlierGoal = false
    var expectedReading: TutorReading?
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.scenePhase) private var phase
    @Environment(\.horizontalSizeClass) private var width
    @State private var controller: TutorSessionController?
    @State private var error: String?
    @State private var retry = 0
    @State private var loading = false
    @State private var mayStartVoice = true
    @State private var staleOnOpen = false

    private var unavailableReason: String? {
        // Use local labels only. The server error and account details
        // never belong in the voice trace.
        if !library.isForeground { return "Library left foreground" }
        switch library.state {
        case .loading: return "Library reloading"
        case .unavailable: return "Library connection unavailable"
        case .closed: return "Library closed"
        case .ready: break
        }
        if library.activeSubjectID != subjectID { return "Active subject changed" }
        if library.loadedSubjectID != subjectID { return "Subject no longer loaded" }
        return nil
    }

    private var available: Bool { unavailableReason == nil }

    private func topicTitle(_ lesson: TutorSession) -> String? {
        if let reading = lesson.settings.reading {
            return reading.item(in: library.subjectMaterials)?.text("title") ?? lesson.objective.title
        }
        if let topic = lesson.guidedTopic?.title, !topic.isEmpty { return topic }
        if lesson.settings.mode == "problem" { return "Your problem" }
        return library.conceptIndex.byID[lesson.objective.conceptID]?.concept.title
    }

    private var title: String {
        guard let lesson = controller?.lesson else { return "Tutor" }
        if lesson.finished { return reviewingEarlierGoal ? "Goal review" : "Session review" }
        if width == .compact && lesson.settings.reading != nil { return "Tutor" }
        return topicTitle(lesson) ?? "Tutor"
    }

    private var subtitle: String {
        guard let controller, !controller.readingChanged else { return "" }
        if controller.isClosing && !controller.lesson.finished && controller.action != .finish { return "Wrapping up…" }
        if let review = controller.lesson.audioReview, !controller.lesson.finished {
            if controller.voice.recordingProblem || review.problem { return "Check audio review" }
            if review.recordingID != nil {
                return controller.voice.active ? "Recording for review" : "Audio review on"
            }
        }
        if controller.diagnostics.warning != nil { return "Check diagnostics" }
        if controller.lesson.finished { return topicTitle(controller.lesson) ?? "" }
        return controller.diagnostics.enabled ? "Diagnostics on" : ""
    }

    var body: some View {
        Group {
            if staleOnOpen || controller?.readingChanged == true {
                TutorChangedReading(model: controller)
            } else if let controller {
                TutorLessonView(model: controller, reviewingEarlierGoal: reviewingEarlierGoal)
                    #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
                    .task { await TutorRehearsalView.handleControls(controller) }
                    #endif
            } else if let error {
                tutorOpeningFailure("Couldn’t open Tutor", error: error, loading: loading) { retry += 1 }
            } else { ProgressView("Opening Tutor…") }
        }
        .navigationTitle(title)
        .navigationSubtitle(subtitle)
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: library.displayedRevisionID) { _, revision in
            guard available, revision != nil, let controller,
                  let readings = controller.lesson.readingItems,
                  readings.contains(where: { $0.item(in: library.subjectMaterials) == nil }) else { return }
            controller.invalidateReading()
        }
        .task(id: available ? retry : -1) {
            guard !staleOnOpen else { return }
            if let unavailableReason {
                controller?.suspend(reason: unavailableReason, interrupted: library.activeSubjectID == subjectID)
                return
            }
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
                if let expectedReading, lesson.settings.reading != expectedReading {
                    throw KnowledgeAccountError.invalidResponse
                }
                let value = TutorSessionController(library: library, lesson: lesson)
                controller = value
                let beginCall = !reviewingEarlierGoal && startVoice && mayStartVoice && phase == .active
                if !beginCall { voicePreparation?.cancel() }
                value.appear(startVoice: beginCall, preparation: beginCall && retry == 0 ? voicePreparation : nil)
                mayStartVoice = false
            } catch is CancellationError { voicePreparation?.cancel() }
            catch let failure as CloudFailure where failure.code == "TUTOR_STALE" {
                voicePreparation?.cancel()
                guard !Task.isCancelled else { return }
                mayStartVoice = false
                staleOnOpen = true
            } catch {
                voicePreparation?.cancel()
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
        .onChange(of: phase) { _, next in
            controller?.setSceneActive(next == .active)
            if next == .background {
                mayStartVoice = false
                voicePreparation?.cancel()
                controller?.suspend(reason: "App entered the background", interrupted: true)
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

private struct TutorChangedReading: View {
    let model: TutorSessionController?
    @State private var notebook = false

    var body: some View {
        List {
            Section {
                Label("Reading changed", systemImage: "doc.badge.clock").font(.headline)
                Text("This lesson can’t continue with the old version. Go back and open the current reading from your subject to start a new lesson.")
            }
            if let model {
                let pending = model.pendingWords
                if model.hasText || !pending.isEmpty {
                    Section {
                        if model.hasText { Text(model.draft).textSelection(.enabled) }
                        if !pending.isEmpty { Text(pending).textSelection(.enabled) }
                    } header: {
                        Text("Draft and unconfirmed messages")
                    } footer: {
                        Text("Copy anything you want to keep before leaving.")
                    }
                }
                Section {
                    NavigationLink("Conversation") {
                        TutorConversation(model: model).navigationTitle("Conversation")
                    }
                    if !model.notebookHistory.entries.isEmpty {
                        Button("Notebook pages") { notebook = true }
                            .sheet(isPresented: $notebook) {
                                TutorNotebookHistoryView(entries: model.notebookHistory.entries).cloudConnectionGate()
                            }
                    }
                    if model.lesson.board.kind != "prompt" || !model.work.strokes.isEmpty {
                        NavigationLink("View board") {
                            TutorWorkReview(board: model.lesson.board, original: model.work).navigationTitle("Board")
                        }
                    }
                }
            }
        }
        .modifier(ImportReadingWidth())
    }
}

// Build each part in its own SwiftUI body. Constructing the notebook,
// conversation and board inline exhausted the main stack on iPad even
// when the active branch contained no board.
private struct TutorWorkspaceSection<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View { content() }
}

private struct TutorLessonView: View {
    let model: TutorSessionController
    let reviewingEarlierGoal: Bool
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var horizontalSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @State private var panel: TutorPanel?
    @State private var showsReviewConversation = false
    @State private var showsNotebookHistory = false
    @State private var requestedNotebookReview: UUID?
    @State private var practiceOptions = false
    @State private var practiceSession: UUID?
    @State private var practicePreparation = PracticePreparation()
    @State private var preparedPractice: UUID?
    @State private var source: EvidencePresentation?
    @State private var confirmReload = false
    @State private var confirmDiscardCall = false
    @State private var dismissedGap: String?
    @State private var usingKeyboard = false
    @State private var showsCaptions = true
    @State private var notebookText: TutorNotebookText?
    @State private var diagramDetail: TutorFigureDetail?
    @State private var notebookHeight: CGFloat = 600
    @State private var referenceHeight: CGFloat = 0
    @State private var notebookControlHeight: CGFloat = 0
    @ScaledMetric(relativeTo: .body) private var graphPromptAllowance: CGFloat = 78
    @State private var conversationWidth: CGFloat = 0
    @State private var loggedQuestion: TutorNotebookQuestion.Cue?
    @AppStorage("knowledge.tutor.notebook.questionOnPage") private var questionOnPage = true
    @State private var conversationExpanded = false
    @Environment(\.layoutDirection) private var layoutDirection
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
    private var regularWindow: Bool { horizontalSize == .regular && verticalSize != .compact }
    private var splitNotebook: Bool {
        model.usesNotebook && regularWindow && conversationWidth > 0 && !typeSize.isAccessibilitySize && showsCaptions
    }

    private var notebookQuestion: TutorNotebookQuestion? {
        guard let text = TutorNotebookQuestion.current(model) else { return nil }
        return TutorNotebookQuestion(model: model, text: text, obscured: showingPanel, loggedCue: $loggedQuestion)
    }

    private var conversationFirst: Bool {
        let page = model.notebook.page(for: model.notebookKey)
        return (page.writingHand == .right) == (layoutDirection == .leftToRight)
    }

    // Keep the prompt in reach when the keyboard or conversation would
    // cover the bottom of the page, without changing the saved preference.
    private var questionInConversation: Bool {
        !questionOnPage || usingKeyboard || (!splitNotebook && conversationExpanded)
    }

    private var notebookConversation: some View {
        TutorNotebookConversation(model: model, showsCaptions: showsCaptions, isColumn: splitNotebook,
                                  question: questionInConversation ? notebookQuestion : nil,
                                  expanded: $conversationExpanded, detail: $notebookText)
            .frame(width: splitNotebook ? conversationWidth : nil,
                   height: !splitNotebook && conversationExpanded ? min(356, notebookHeight * 0.4) : nil)
    }

    private var separateConversation: Bool {
        regularWindow && wide && typeSize < .xxLarge && !inCall && lesson.board.kind == "graph" &&
            !lesson.history.isEmpty
    }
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
        voice.active || voice.connecting || model.notebookPaused || (model.action == .finish && lesson.history.last?.isLive == true)
    }
    private var showActivityChoices: Bool {
        guard !model.isClosing, model.action != .finish else { return false }
        if !inCall, model.error != nil, model.offeredGoal?.automatic == true { return true }
        return lesson.detour != nil || (lesson.nextGoal?.automatic != true && (!inCall || lesson.liveGoal?.automatic != true))
    }
    private var offerExample: Bool {
        lesson.canTryExample == true && !inCall && !usingKeyboard && !hasBoard &&
            model.draft.isEmpty && !model.unsaved && !model.saving
    }
    private var showingPanel: Bool {
        panel != nil || source != nil || notebookText != nil || diagramDetail != nil || confirmReload ||
            model.leaving != nil || practiceOptions || practiceSession != nil ||
            showsNotebookHistory || requestedNotebookReview != nil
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
        // Switching straight back shouldn't put both questions (or two
        // copies of the explanation) in front of the learner.
        if last.action == "restore", lesson.board.kind == "prompt", lesson.canRestore,
           let index = messages.lastIndex(where: { $0.action != "restore" || $0.role != "tutor" }),
           messages[index].action == "next", messages[index].role == "tutor", index > 0,
           !messages.contains(where: \.isLive) {
            if messages[index].text == last.text { return Array(messages[...index]) }
            if messages[index - 1].role == "tutor", messages[index - 1].text == last.text {
                return Array(messages[..<index])
            }
        }
        let first = messages.lastIndex { $0.role != "tutor" || !["start", "restore", "showStep"].contains($0.action) }
            .map { messages.index(after: $0) } ?? messages.startIndex
        guard messages[first...].contains(where: { $0.action == "showStep" }) else { return messages }
        return Array(messages[..<first]) + [last]
    }
    private var duplicatePrompt: Bool {
        guard let message = displayedPrompt else { return false }
        let instructions = lesson.board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        let spoken = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !instructions.isEmpty, spoken.hasSuffix(instructions) else { return false }
        let preceding = spoken.dropLast(instructions.count).trimmingCharacters(in: .whitespaces)
        return preceding.last.map { ".!?。！？\n".contains($0) } ?? true
    }

    // Keep the original evidence with its own exercise. Never overlay
    // the learner's drawing or attach it to a new example or illustration.
    private var referenceItem: CloudJSON? {
        guard let reading = lesson.settings.reading, !lesson.finished, !model.earlierFeedback,
              lesson.detour == nil, model.illustration == nil, model.voiceReference == nil,
              !inCall || !model.exerciseHidden, lesson.board.kind == "prompt",
              lesson.history.first?.text == lesson.board.instructions,
              let item = reading.item(in: library.subjectMaterials) else { return nil }
        // The file link beside the prompt already opens all supporting
        // details. Reserve the top of the workspace for actual evidence.
        if item.value("reference").text("kind") == "reading" { return nil }
        if item.value("reference") == .null {
            if lesson.objective.reading?.showPassage == true {
                // Keep the text alongside the first invitation only.
                // Leave the notebook free for a new spoken case.
                return !inCall && lesson.history.count == 1 ? item : nil
            }
            guard item.text("role") == "account", item.value("links").array.contains(where: { $0.text("relation") == "compares" })
            else { return nil }
        }
        return item
    }

    private var paperHeight: CGFloat {
        referenceItem == nil ? notebookHeight : max(0, notebookHeight - referenceHeight - 8)
    }

    // Fit the whole page and its tools into a landscape window when possible.
    // Keep a useful writing width in shorter windows and scroll the page instead.
    private var workspaceWidth: CGFloat {
        guard model.usesNotebook else { return hasBoard ? 1050 : 680 }
        let graph = (model.illustration?.board ?? model.notebookLesson.board).kind == "graph"
        // A wide graph has a minimum aspect ratio. Reserve a two-line
        // question before fitting it, so the coordinate controls still fit
        // when the transcript column is closed. Longer problems can scroll.
        let height = graph && !splitNotebook ? paperHeight - graphPromptAllowance : paperHeight
        return TutorNotebook.workspaceWidth(height: height, hasGraph: graph)
    }

    // In a wide text lesson, keep the exchange in its own scroll view.
    // Long answers then leave the graph, slope and drawing tools in place.
    private var conversationColumn: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Conversation").font(.headline).accessibilityAddTraits(.isHeader)
                conversation
                promptAndActions
            }
            .padding(.horizontal)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        .defaultScrollAnchor(.top, for: .alignment)
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxWidth: 390)
    }

    private var activeWorkspace: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: model.usesNotebook ? 8 : 20) {
                TutorWorkspaceSection { status }
                if let item = referenceItem {
                    TutorReadingReference(item: item, model: model, notebook: model.usesNotebook, offerOriginal: !inCall)
                    .id(lesson.objective.version)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                        referenceHeight = height
                    }
                }
                if inCall {
                    TutorCallWorkspace(model: model)
                    TutorWorkspaceSection {
                        if let overview = model.overview {
                            TutorTopicOverview(model: model, sheet: overview)
                                .id(overview.board.id)
                        }
                    }
                    if !model.introducingTopic {
                        TutorWorkspaceSection {
                            if model.usesNotebook {
                                notebook.id(model.surfaceID)
                            } else if hasBoard, model.illustration?.overviewTitle == nil { board.id(model.surfaceID) }
                        }
                        if model.editable { practiceOffer }
                    }
                } else {
                    if !separateConversation { TutorWorkspaceSection { conversation } }
                    TutorWorkspaceSection { activity }
                }
                if showActivityChoices, let next = model.offeredGoal {
                    Button { model.advanceGoal(next) } label: {
                        ActionProgressLabel(title: "Continue with \(next.topic)", systemImage: "arrow.right",
                                            isBusy: model.action == .advanceGoal, busyTitle: "Opening…")
                            .foregroundStyle(.primary)
                    }
                    .buttonStyle(.bordered)
                    .disabled(!model.canAdvanceGoal)
                } else if showActivityChoices && (lesson.wrapped == true || offerExample) && model.editable && !model.earlierFeedback
                            && lesson.suggestion == nil && voice.media.source == nil {
                    let next: TutorAction = lesson.detour == nil ? .next : .resume
                    let title = next == .resume ? "Return to problem" :
                        offerExample && (lesson.settings.reading != nil || lesson.history.count == 1) ? "Give me a case to try" :
                        offerExample ? "Try a new example" : "New example"
                    Button { model.leave(next) } label: {
                        ActionProgressLabel(title: title,
                                            systemImage: next == .next ? "arrow.right" : "arrow.uturn.backward",
                                            isBusy: model.action == next, busyTitle: "Opening…")
                            .foregroundStyle(Color(uiColor: .label))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(!model.canAct || model.tooLong)
                }
                if !model.isClosing && model.action != .finish { TutorWorkspaceSection { recommendation } }
            }
            .coordinateSpace(.named("sessionContent"))
            .padding(.horizontal)
            .padding(.vertical, model.usesNotebook ? 4 : 12)
            .frame(maxWidth: workspaceWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
            .id("sessionContent")
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
            if TutorNotebook.enabled, height > 0, !usingKeyboard, splitNotebook || !conversationExpanded {
                notebookHeight = height
            }
        }
        .defaultScrollAnchor(anchorAtEnd ? .bottom : .top, for: .initialOffset)
        .defaultScrollAnchor(anchorAtEnd ? .bottom : .top, for: .sizeChanges)
        .defaultScrollAnchor(.top, for: .alignment)
        .modifier(TutorCallViewport(aboveControls: inCall))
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
                    .libraryInspector(selection: showsReviewConversation ? lesson.id : nil,
                                      isPresented: $showsReviewConversation) {
                        NavigationStack {
                            TutorConversation(model: model)
                                .navigationTitle("Conversation")
                                .navigationBarTitleDisplayMode(.inline)
                                .toolbar {
                                    ToolbarItem(placement: .cancellationAction) {
                                        Button("Close conversation", systemImage: "xmark") {
                                            showsReviewConversation = false
                                        }
                                    }
                                }
                        }
                    }
                } else {
                    HStack(alignment: .top, spacing: 0) {
                        if separateConversation {
                            TutorWorkspaceSection { conversationColumn }
                            Divider()
                        }
                        if splitNotebook && conversationFirst {
                            notebookConversation
                            Divider()
                        }
                        TutorWorkspaceSection { activeWorkspace }
                        if splitNotebook && !conversationFirst {
                            Divider()
                            notebookConversation
                        }
                    }
                    .frame(maxWidth: separateConversation ? workspaceWidth : .infinity)
                    .frame(maxWidth: .infinity)
                    .onGeometryChange(for: Bool.self) { $0.size.width >= 812 } action: { wide = $0 }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .simultaneousGesture(TapGesture().onEnded {
                if usingKeyboard { usingKeyboard = false }
            }, isEnabled: usingKeyboard)
            .onChange(of: DisplayedRevision(sessionID: lesson.id, version: lesson.history.last?.version ?? 0)) { _, _ in
                guard !model.earlierFeedback, !lesson.finished, !model.usesNotebook,
                      !inCall || lesson.history.last?.isLive != true else { return }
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
            .onChange(of: voice.recoveryHint) { _, hint in
                if hint != nil, inCall, !model.usesNotebook, !model.interacting {
                    reader.scrollTo("sessionContent", anchor: .top)
                }
            }
            .onChange(of: model.visualIssue) { _, issue in
                guard issue != nil, !TutorNotebook.enabled, inCall, !model.interacting,
                      !usingKeyboard, !showingPanel, voice.media.source == nil else { return }
                reader.scrollTo("sessionContent", anchor: .top)
            }
            .onChange(of: model.questionChoice != nil) { _, resolving in
                if resolving, inCall, !model.interacting { reader.scrollTo("sessionContent", anchor: .top) }
            }
            .onChange(of: usingKeyboard) { _, typing in
                if typing && !splitNotebook { conversationExpanded = false }
            }
            .onChange(of: voice.visibleCheck) { _, check in
                guard let check, inCall, !lesson.finished, check == lesson.liveRepair else { return }
                if model.usesNotebook { revealQuestion(using: reader) }
                else { reader.scrollTo(check.version, anchor: .top) }
            }
            .onChange(of: model.notebookLesson.liveQuestion) { _, question in
                if question != nil, model.usesNotebook { revealQuestion(using: reader) }
            }
            .onChange(of: lesson.liveQuestionPhraseID) { _, phrase in
                guard phrase != nil, voice.active, !model.usesNotebook, !model.interacting, !usingKeyboard, !showingPanel,
                      model.illustration == nil, voice.visibleCheck == nil,
                      TutorCallPrompt.current(model) != nil else { return }
                reader.scrollTo("sessionContent", anchor: .top)
            }
            // A new editable step needs its answer field in view. Changes
            // to a reference or a transcript revision leave the reader alone.
            .onChange(of: model.illustration?.board.id, initial: true) { previous, id in
                guard let id, inCall, !lesson.finished else { return }
                if model.illustration?.board.kind == "diagram" {
                    revealFigure(reader)
                } else if previous != id, model.illustration?.board.progression != nil {
                    reader.scrollTo(TutorBoardDecision.ScrollTarget(boardID: id), anchor: .center)
                }
            }
            .onChange(of: verticalSize) { revealFigure(reader) }
            .onPreferenceChange(TutorInstalledDrawing.self) { drawing in
                guard let drawing, drawing == model.notebookFigure?.sketch, model.illustration != nil,
                      model.usesNotebook, inCall, !model.interacting, !showingPanel,
                      voice.visibleCheck == nil, model.questionChoice == nil else { return }
                // An unchanged or already visible drawing leaves the scroll
                // position alone. Only bring the new drawing into view.
                reader.scrollTo(drawing)
            }
            .onPreferenceChange(TutorDiagramAnnotation.self) { id in
                if let id { reader.scrollTo(TutorFigureScrollTarget(boardID: id), anchor: .top) }
            }
        }
    }

    private func revealFigure(_ reader: ScrollViewProxy) {
        guard !TutorNotebook.enabled, let board = model.illustration?.board, board.kind == "diagram",
              voice.visibleCheck == nil, model.questionChoice == nil, voice.visualQuestion == nil,
              inCall, !lesson.finished, !model.interacting, !usingKeyboard, !showingPanel else { return }
        // A text flow can be taller than the viewport. Bring its actual
        // nodes into view before the layout deadline, keeping the prompt
        // on screen when the two already fit together.
        reader.scrollTo(TutorFigureScrollTarget(boardID: board.id), anchor: .top)
    }

    private func revealQuestion(using reader: ScrollViewProxy) {
        guard !model.interacting, !showingPanel, !questionInConversation, notebookQuestion != nil else { return }
        reader.scrollTo("notebookQuestion")
    }

    private var showVoiceHeader: Bool {
        !model.usesNotebook && voice.active && !lesson.finished && model.action != .finish
    }

    private var workspace: some View {
        VStack(spacing: 0) {
            if !TutorNotebook.enabled && showVoiceHeader {
                TutorCallHeader(model: model, showsCaptions: showsCaptions, keyboard: usingKeyboard)
            }
            lessonContent
            if model.usesNotebook && !splitNotebook {
                notebookConversation
            } else if TutorNotebook.enabled && showVoiceHeader {
                TutorCallHeader(model: model, showsCaptions: showsCaptions, keyboard: usingKeyboard)
            }
            if model.editable && model.action != .finish && !model.notebookPaused {
                TutorComposer(model: model, usingKeyboard: $usingKeyboard)
                    .layoutPriority(1)
            }
        }
        .background {
            // Measure the session window, not the physical device. Typing
            // must not turn a portrait workspace into a landscape one.
            Color.clear
                .onGeometryChange(for: CGFloat.self) { proxy -> CGFloat in
                    let size = proxy.size
                    guard size.width >= 960, size.width > size.height * 1.1 else { return 0 }
                    return min(380, max(288, (size.width * 0.27).rounded()))
                } action: { conversationWidth = $0 }
                .ignoresSafeArea(.keyboard)
        }
        .modifier(TutorNotebookFocus(active: TutorNotebook.enabled && inCall && !lesson.finished))
        .toolbar {
            lessonToolbar
            if model.editable && voice.active && !usingKeyboard {
                TutorVoiceToolbar(model: model, usingKeyboard: $usingKeyboard)
            }
        }
    }

    var body: some View {
        let revision = DisplayedRevision(sessionID: lesson.id, version: lesson.version)
        workspace
        .sheet(item: $notebookText) { content in
            content.cloudConnectionGate()
        }
        .sheet(item: $diagramDetail) { detail in
            detail.cloudConnectionGate()
        }
        .onChange(of: model.surfaceID) {
            diagramDetail = nil
            if !TutorNotebook.enabled { notebookText = nil }
        }
        .sheet(item: $panel) { panel in
            TutorPanelView(panel: panel, model: model).cloudConnectionGate()
        }
        .sheet(isPresented: $showsNotebookHistory) {
            TutorNotebookHistoryView(entries: earlierPages).cloudConnectionGate()
        }
        .confirmationDialog("Include shared notebook pages in audio review?", isPresented: Binding(
            get: { requestedNotebookReview != nil },
            set: { if !$0 { requestedNotebookReview = nil } }
        ), titleVisibility: .visible, presenting: requestedNotebookReview) { id in
            Button("Include shared pages") {
                if id == TutorNotebookReview.availableID(for: lesson), model.action != .finish {
                    model.notebookReview.setEnabled(true, recordingID: id)
                }
            }
        } message: { _ in
            Text("At Finish, up to six images of pages you edit while sharing will be sent with the audio for this review only. Knowledge discards the images after use. Turn this off before Finish to discard them now.")
        }
        .onChange(of: voice.awaitingGreeting) { _, awaiting in
            if !awaiting { model.confirmVisibleSurface() }
        }
        .sheet(item: $source) { presentation in
            EvidenceView(presentation: presentation).cloudConnectionGate()
        }
        .sheet(isPresented: $practiceOptions, onDismiss: {
            if let preparedPractice { practiceSession = preparedPractice; self.preparedPractice = nil }
        }) {
            NavigationStack {
                PracticeVariantView(preparation: practicePreparation) { format, note in
                    preparedPractice = try await practicePreparation.create(lesson.practiceTarget, in: library,
                                                                           format: format, preference: note)
                }
            }
            .presentationDetents([.medium, .large])
            .cloudConnectionGate()
        }
        .navigationDestination(item: $practiceSession) { id in
            PracticeSessionScreen(sessionID: id)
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
        .confirmationDialog("Discard the unsaved part of this call?", isPresented: $confirmDiscardCall, titleVisibility: .visible) {
            Button("Discard unsaved conversation", role: .destructive) { model.discardExpiredCall() }
            Button("Cancel", role: .cancel) {}
        }
        // Versions start over at each goal, including during one voice call.
        .task(id: revision) {
            guard model.lesson.id == revision.sessionID else { return }
            model.displayed(version: revision.version)
        }
    }

    @ToolbarContentBuilder private var lessonToolbar: some ToolbarContent {
        if lesson.settings.reading != nil, !lesson.finished, inCall || displayedPrompt == nil {
            ToolbarItem(placement: .primaryAction) {
                Button("View reading", systemImage: "book") { panel = .reading }
                    .disabled(model.action == .finish)
            }
        }
        if model.editable && voice.active && usingKeyboard {
            ToolbarItem(placement: .primaryAction) { TutorMicrophoneButton(voice: voice) }
        }
        ToolbarItem(placement: .primaryAction) {
            Menu {
                if model.editable {
                    messageActions
                    if lesson.awaitingProblem != true { Section { TutorLessonActions(model: model) } }
                }
                if TutorNotebook.enabled {
                    notebookActions
                }
                if !lesson.finished && !model.introducingTopic {
                    Button("Conversation", systemImage: "text.bubble") { panel = .conversation }
                }
                if lesson.settings.reading == nil, library.supportsPractice, !inCall, !lesson.outdated, lesson.awaitingProblem != true {
                    Button("Create practice example", systemImage: StudyTool.practice.icon) { practiceOptions = true }
                        .disabled(model.action != nil || model.retryingAssessments)
                }
                if lesson.settings.reading == nil && lesson.finished && !lesson.outdated && lesson.awaitingProblem != true {
                    NavigationLink {
                        CloudConceptMapView(subjectID: lesson.subjectID, initialConceptID: lesson.objective.conceptID,
                                            returnSessionID: lesson.id)
                    } label: {
                        Label("View on concept map", systemImage: "point.3.connected.trianglepath.dotted")
                    }
                }
                if lesson.settings.reading == nil && !lesson.finished && lesson.awaitingProblem != true {
                    Button("Goal and progress", systemImage: "checklist") { panel = .progress }
                }
                if lesson.settings.reading == nil, let message = lesson.current, !message.citations.isEmpty {
                    Button(lesson.restricted ? "View selected notes" : "View notes", systemImage: "text.quote") {
                        model.revealSupport()
                        source = EvidencePresentation(references: message.citations)
                    }
                    .accessibilityHint(model.editable ? "Opening supporting passages counts as help on this problem." : "")
                }
                if model.editable {
                    Button("Session settings", systemImage: "slider.horizontal.3") { panel = .preferences }
                    if model.diagnostics.canMark {
                        Button("Flag this moment", systemImage: "flag") { model.diagnostics.flagMoment() }
                    }
                }
                if lesson.audioReview != nil {
                    Button("Audio review", systemImage: "waveform") { panel = .audioReview }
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
                Button { model.requestFinish() } label: {
                    ActionProgressLabel(title: "Finish", isBusy: model.action == .finish, busyTitle: "Finishing…")
                }
                .disabled(!model.canRequestFinish || model.tooLong)
            }
        }
    }

    // The active sheet is already on screen. After voice ends, every
    // page is available here, including the last one used on the call.
    private var earlierPages: [TutorNotebookHistory.Entry] {
        let current = model.usesNotebook ? model.notebookKey : nil
        return model.notebookHistory.entries.filter { $0.id != current }
    }

    @ViewBuilder private var notebookActions: some View {
        if !earlierPages.isEmpty {
            Button("Notebook pages", systemImage: "book.pages") { showsNotebookHistory = true }
                .disabled(model.interacting)
        }
        if let id = TutorNotebookReview.availableID(for: lesson),
           model.usesNotebook || model.notebookReview.isEnabled(for: id) {
            Toggle("Include shared pages in review", systemImage: "doc.viewfinder", isOn: Binding(
                get: { model.notebookReview.isEnabled(for: id) },
                set: { enabled in
                    if enabled { requestedNotebookReview = id }
                    else { model.notebookReview.clear() }
                }))
            .disabled(model.action == .finish || model.isClosing)
        }
    }

    @ViewBuilder private var messageActions: some View {
        @Bindable var library = library
        let boardID = lesson.board.id
        let surface = model.surfaceID
        let displayed = model.illustration?.board.id
        // The menu can remain open while a guide reaches the same paper.
        let stillDisplayed = { surface == model.surfaceID && displayed == model.illustration?.board.id }
        if voice.active {
            Toggle("Tutor captions", systemImage: "captions.bubble", isOn: $showsCaptions)
            if (usingKeyboard && voice.sharingAnything) || voice.boardIdle || (model.usesNotebook && voice.sharing) {
                Button("Stop sharing", systemImage: "stop.circle") { voice.stopSharing() }
            }
            if usingKeyboard {
                Button("End voice", systemImage: "phone.down.fill", role: .destructive) { model.stopVoice() }
            }
            if model.usesNotebook || TutorCallPrompt.forPhoneFigure(model) != nil,
               let original = TutorCallPrompt.current(model)?.reference, !original.isEmpty {
                Button("Read original exercise", systemImage: "doc.text") {
                    guard stillDisplayed(), original == TutorCallPrompt.current(model)?.reference else { return }
                    notebookText = TutorNotebookText(title: "Original exercise", text: original)
                }
            }
            if model.canDrawSetup {
                Button("Draw current setup", systemImage: "pencil.and.outline") {
                    if stillDisplayed() { model.drawSetup() }
                }
            }
            if model.usesNotebook && model.canDrawSetup {
                Button("New notebook page", systemImage: "doc.badge.plus") {
                    if stillDisplayed() { model.newNotebookPage() }
                }
            }
            if let prior = model.undoDrawing {
                Button("Undo Tutor edit", systemImage: "arrow.uturn.backward.circle") {
                    if stillDisplayed(), prior.board.id == model.undoDrawing?.board.id {
                        model.restoreIllustration(prior.board.id)
                    }
                }
            }
            if model.canRevealStep {
                Button("Show the next step", systemImage: "list.number") { model.revealStep() }
                    .disabled(!model.canAct || model.unsaved || model.saving || !model.draft.isEmpty || model.preparingIllustration)
            }
            if model.illustration != nil || model.exerciseHidden {
                Button("Show exercise", systemImage: "arrow.uturn.backward") {
                    if stillDisplayed() { model.showExercise() }
                }
            }
            if !model.earlierIllustrations.isEmpty {
                Menu("Earlier visuals", systemImage: "rectangle.stack") {
                    ForEach(model.earlierIllustrations.reversed(), id: \.board.id) { item in
                        Button(item.board.progression.map { "\(item.board.title) · \($0.index)" } ?? item.board.title) {
                            if stillDisplayed() { model.restoreIllustration(item.board.id) }
                        }
                    }
                }
            }
            if voice.media.source == nil && !TutorNotebook.enabled {
                Toggle("Automatically share board video", isOn: $library.automaticallyShareTutorBoards)
                    .accessibilityHint("Send Tutor the visible graph or sketchpad during voice sessions.")
                if hasBoard && model.illustration?.overviewTitle == nil && (!voice.sharing || voice.boardIdle) {
                    Button(voice.boardIdle ? "Resume board video" : "Share board video now", systemImage: "rectangle.on.rectangle") {
                        guard stillDisplayed() else { return }
                        model.updateBoardSharing(manual: true)
                    }
                    .disabled(!model.canShareBoard)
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
                if let transcript = model.expiredConversation {
                    DisclosureGroup("Unsaved conversation") {
                        Text(verbatim: transcript).textSelection(.enabled)
                    }
                    Button("Discard unsaved conversation", role: .destructive) { confirmDiscardCall = true }
                }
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
        if let error = voice.error ?? (model.notebookPaused ? "Voice paused." : nil), !lesson.finished {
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
            if model.notebookPaused {
                Button("Continue with text", systemImage: "keyboard") {
                    voice.continueWithText()
                    usingKeyboard = true
                }
                .disabled(model.interacting)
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
        // Put the clue away when the learner chooses a fresh question.
        // Keep the discussion accessible and leave new feedback in view.
        let start = exampleStart(in: messages)
        if start > messages.startIndex {
            DisclosureGroup {
                VStack(spacing: 20) {
                    ForEach(messages[..<start]) { dialogueLine($0) }
                }
            } label: {
                Text("Earlier conversation")
                    .foregroundStyle(Color(uiColor: .label))
                    .frame(minHeight: 44)
            }
            .id(lesson.board.id)
        }
        ForEach(messages[start...]) { message in
            if message.role == "student" || message.id != messages.last?.id {
                dialogueLine(message)
            }
        }
    }

    private func exampleStart(in messages: [TutorSession.Message]) -> Int {
        guard lesson.canRestore, lesson.board.kind == "prompt", !messages.contains(where: \.isLive),
              let index = messages.lastIndex(where: { $0.action == "next" || $0.action == "restore" }),
              messages[index].action == "next", messages[index].role == "tutor",
              messages[index].text == lesson.board.instructions else { return messages.startIndex }
        return index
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
            if !student, message.supplemental, message.action == "next" {
                if lesson.settings.reading != nil {
                    Text("Example by Tutor").font(.footnote).foregroundStyle(.secondary)
                } else {
                    Label("Supplementary example", systemImage: "book")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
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

    private var promptAndActions: some View {
        VStack(alignment: .leading) {
            if let bridge { dialogueLine(bridge.feedback).padding(.bottom, 8) }
            if let preview = lesson.sessionArc?.preview, lesson.history.count == 1,
               !preview.isEmpty, preview != displayedPrompt?.text {
                Text(preview).font(.subheadline).foregroundStyle(.secondary)
            }
            if let detour = lesson.detour { Text(detour).font(.headline) }
            else if lesson.caseKind == "transfer" { Text("New case").font(.subheadline).foregroundStyle(.secondary) }
            prompt
            if let reference = model.voiceReference, !TutorNotebook.enabled {
                TutorBoardView(board: reference.board, work: .constant(reference.work),
                               editable: false, sharing: false, onFrame: { _ in },
                               figure: phoneFigure(reference, live: false), diagramPaper: model.diagramPaper(for: reference))
            }
            if model.editable { practiceOffer }
        }
    }

    @ViewBuilder private var activity: some View {
        let split = wide && typeSize < .xxLarge && hasBoard && displayedPrompt != nil
        let layout = split ? AnyLayout(HStackLayout(alignment: .top)) : AnyLayout(VStackLayout(alignment: .leading))
        layout {
            if !separateConversation {
                promptAndActions.frame(maxWidth: split ? 355 : .infinity, alignment: .leading)
            }
            if hasBoard { board }
        }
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
                    if lesson.settings.reading != nil {
                        Text(message.action == "next" ? "Example by Tutor" : "Includes Tutor’s explanation")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else {
                        Label(message.action == "next" ? "Supplementary example" : "Supplementary explanation", systemImage: "book")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if !inCall { readingLink }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var readingLink: some View {
        if !model.readingChanged, !lesson.outdated, let scope = lesson.objective.reading,
           let item = lesson.settings.reading?.item(in: library.subjectMaterials) {
            let file = scope.files == 1 ? library.readingName(item.guideSource) : nil
            Button { panel = .reading } label: {
                HStack(spacing: 8) {
                    Image(systemName: "book")
                    VStack(alignment: .leading, spacing: 2) {
                        Text(scope.title).fontWeight(.medium)
                        if let file { Text(file).foregroundStyle(.secondary) }
                    }
                    Image(systemName: "chevron.right").imageScale(.small)
                }
                .font(.subheadline)
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .accessibilityLabel(scope.title)
            .accessibilityValue(file ?? "")
            .tint(Color(uiColor: .label))
            .disabled(model.action == .finish)
        }
    }

    @ViewBuilder private var notebook: some View {
        let surface = model.surfaceID
        let item = model.illustration?.board ?? model.notebookLesson.board
        let sketch = model.notebookFigure?.sketch
        let graph = item.kind == "graph" && item.axes != nil
        let program = model.illustration?.board.sketch?.scene?.program
        // The notebook normally fills its viewport. Reserve the actual
        // controls and stack spacing so a forecast can be made in view of
        // the graph. The page retains its coordinates once writing begins.
        let controlsHeight = program == nil || graph ? 0 : notebookControlHeight + 8
        let empty = (item.kind == "prompt" || item.kind == "canvas") &&
            (model.illustration?.work ?? model.work).strokes.isEmpty
        let writing = model.notebook.page(for: model.notebookKey)
        let sharing = voice.sharingSurface == surface && !voice.boardIdle
        let context = TutorNotebookSurface(page: writing, editable: model.canDraw,
            canShare: model.canShareBoard, sharing: sharing,
            changeSharing: { includeNewPages in
                guard surface == model.surfaceID else { return }
                if sharing { voice.stopSharing() }
                else if sketch == model.notebookFigure?.sketch {
                    model.updateBoardSharing(manual: true, includeNewPages: includeNewPages)
                }
            }, visibility: { visible in
                model.notebookVisibility(surface, visible: visible, ownsSurface: empty && sketch == nil)
            }, interaction: { active in
                if surface == model.surfaceID { model.boardInteraction(active) }
            }, submit: { image in
                guard sketch == model.notebookFigure?.sketch else { return }
                model.submitBoardFrame(image, surface: surface)
            },
            sketchVisibility: { shown in
                guard sketch == model.notebookFigure?.sketch else { return }
                model.notebookDiagramVisibility(surface, shown: shown)
            },
            settled: { count, image in
                guard sketch == model.notebookFigure?.sketch else { return }
                model.settledNotebook(count, image: image, surface: surface)
            },
            display: { visible in
                guard sketch == model.notebookFigure?.sketch else { return }
                model.surfaceVisibility(surface, visible: visible)
            }, question: notebookQuestion, questionOnPage: $questionOnPage,
               questionInConversation: questionInConversation, availableHeight: max(0, paperHeight - controlsHeight))
        if graph {
            board.environment(\.tutorNotebook, context)
        } else {
            if !empty && sketch == nil {
                board.environment(\.tutorNotebook, context)
            } else if item.kind == "canvas", !item.instructions.isEmpty, item.instructions != TutorCallPrompt.current(model)?.text {
                TutorBoardText(item.instructions)
            }
            if let program, program.isSingleChoice { notebookControls(program) }
            TutorNotebookView(surface: context, sketch: sketch, inspectFigure: notebookInspection(surface: surface))
                .environment(\.tutorFigureDescription, model.notebookFigure?.instructions ?? "")
            if let program, !program.isSingleChoice { notebookControls(program) }
        }
    }

    @ViewBuilder private func notebookControls(_ program: TutorCanvasProgram) -> some View {
        if let sheet = model.illustration {
            TutorCanvasControls(program: program, work: model.illustrationBinding(sheet))
                .id(sheet.board.id)
                .disabled(!model.canDraw || model.interacting)
                .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded(.up) } action: {
                    notebookControlHeight = $0
                }
        }
    }

    private func notebookInspection(surface: String) -> (() -> Void)? {
        guard let board = model.notebookFigure, let sketch = board.sketch else { return nil }
        return {
            guard !showingPanel, surface == model.surfaceID, model.notebookFigure == board else { return }
            let page = model.notebook.page(for: model.notebookKey)
            guard !page.writing, !page.sketchHidden, let diagram = page.diagram, diagram.sketch == sketch else { return }
            diagramDetail = TutorFigureDetail(board: board, sketch: sketch, ink: .page(page.completedInk, frame: diagram.frame))
        }
    }

    private func phoneFigure(_ sheet: TutorIllustration, live: Bool = true) -> TutorPhoneFigure? {
        guard !TutorNotebook.enabled, let sketch = sheet.board.sketch?.presenting(sheet.work.canvas) else { return nil }
        let surface = model.surfaceID
        let question = live ? TutorCallPrompt.forPhoneFigure(model) : nil
        let visible = question.map { TutorDisplayedPrompt(text: $0, model: model) }
        return TutorPhoneFigure(sketch: sketch, question: visible, readQuestion: {
            guard !showingPanel, surface == model.surfaceID, let question,
                  question == TutorCallPrompt.forPhoneFigure(model) else { return }
            notebookText = TutorNotebookText(title: "Question", text: question)
        }, inspect: {
            guard !showingPanel, surface == model.surfaceID, !model.interacting,
                  let current = live ? model.illustration : model.voiceReference,
                  current.board == sheet.board else { return }
            diagramDetail = TutorFigureDetail(board: current.board, sketch: sketch, ink: .phone(current.work.strokes))
        })
    }

    private var board: some View {
        let surface = model.surfaceID
        let extra = inCall ? model.illustration : nil
        let showInstructions: Bool
        if let extra {
            showInstructions = !lesson.exerciseRetired && extra.board.instructions != TutorCallPrompt.current(model)?.text
        } else {
            let pinned = model.usesNotebook && (TutorNotebookQuestion.current(model) != nil || lesson.liveQuestion != nil)
            showInstructions = !pinned && lesson.wrapped != true && lesson.instructionActive != false &&
                (inCall ? !lesson.exerciseRetired && lesson.liveQuestion == nil : !duplicatePrompt)
        }
        let followUp = inCall && model.work.points == lesson.checkedPoints ? lesson.constructionQuestion : nil
        let edits = extra.map { model.illustrationBinding($0) } ?? model.workBinding(for: lesson.board)
        return TutorBoardView(board: extra?.board ?? lesson.board.displaying(followUp), work: edits,
                              editable: model.canDraw, sharing: !TutorNotebook.enabled && voice.sharingSurface == surface && !voice.boardIdle,
                              onFrame: { model.submitBoardFrame($0, surface: surface) },
                              showInstructions: showInstructions,
                              figure: extra.flatMap { phoneFigure($0) }, diagramPaper: model.diagramPaper(for: extra),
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
        let recap = TutorSessionRecap(
            summary: lesson.audioReview, recap: lesson.voiceRecap, history: lesson.history,
            referenceOnly: reviewingEarlierGoal || lesson.outdated, suspended: showingPanel,
            fetch: { try await TutorAudioReview.fetch($0, path: model.audioReviewPath, client: library.client) },
            removed: model.removedAudioReview, open: { panel = .audioReview })
        if lesson.settings.reading != nil {
            Section {
                if let first = lesson.history.first, first.role == "tutor", first.action == "start" {
                    TutorPromptText(text: first.text)
                }
                readingLink
            } header: {
                Text("Where you started")
            } footer: {
                Text("This lesson was ungraded. Your Recall schedule hasn’t changed.")
            }
            recap
        } else {
            TutorProgressContent(model: model, reviewingEarlierGoal: reviewingEarlierGoal, voiceReview: recap)
        }
        Section {
            Button {
                if UIDevice.current.userInterfaceIdiom == .pad && (regularWindow || showsReviewConversation) {
                    showsReviewConversation.toggle()
                }
                else { panel = .conversation }
            } label: {
                Label {
                    Text(showsReviewConversation ? "Hide conversation" : "Conversation").foregroundStyle(Color.primary)
                } icon: { Image(systemName: "text.bubble") }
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
        if lesson.settings.reading == nil, let gap = lesson.gaps.first(where: { $0.criterionID != lesson.settings.gapCriterionID }),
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
struct TutorPromptText: View {
    let text: String

    static func question(in text: String) -> Range<String.Index>? {
        guard text.last == "?" || text.last == "？" else { return nil }
        let boundaries: [String] = [". ", "! ", "? ", ".” ", "!” ", "?” ", ".\" ", "\n", "。", "！", "？"]
        let preceding = text.dropLast()
        var split = text.startIndex
        for separator in boundaries {
            if let range = preceding.range(of: separator, options: .backwards) {
                split = max(split, range.upperBound)
            }
        }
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

// The written task remains authoritative for the board and its visibility
// receipts. A same-case follow-up keeps the exercise as a reference.
struct TutorCallPrompt {
    let text: String
    var reference: String?

    // Keep checks and choices in the regular call workspace. Move the
    // written question and its visibility receipt together with the drawing.
    static func forPhoneFigure(_ model: TutorSessionController) -> String? {
        guard !TutorNotebook.enabled, model.illustration?.board.sketch != nil,
              model.voice.visibleCheck == nil, model.questionChoice == nil else { return nil }
        return current(model)?.text
    }

    static func current(_ model: TutorSessionController) -> Self? {
        let lesson = model.notebookLesson
        guard model.editable, !model.introducingTopic, !model.earlierFeedback, lesson.suggestion == nil,
              !lesson.exerciseRetired, model.usesNotebook || model.voice.visualQuestion == nil,
              lesson.wrapped != true, !model.exerciseHidden, model.illustration?.restored != true,
              model.voice.media.source == nil else { return nil }
        let supplement = model.illustration?.board
        // A supporting picture never replaces the problem or its givens.
        // A walkthrough owns just its current line.
        guard supplement?.progression == nil else { return nil }
        if let setup = lesson.notebookPage?.setup { return Self(text: setup) }
        if let followUp = lesson.liveQuestion {
            if model.usesNotebook || supplement?.sketch != nil,
               let setup = lesson.notebookPage?.reference, setup != followUp.text {
                return Self(text: followUp.text, reference: setup)
            }
            if followUp.sameCase, lesson.instructionActive != false, lesson.board.instructions != followUp.text {
                return Self(text: followUp.text, reference: lesson.board.instructions)
            }
            return Self(text: followUp.text)
        }
        if lesson.instructionActive != false {
            let page = model.usesNotebook && lesson.board.progression == nil && lesson.constructionQuestion == nil
            guard supplement != nil || page || lesson.board.kind == "prompt" && model.work.strokes.isEmpty else { return nil }
            let task = lesson.board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
            return task.isEmpty ? nil : Self(text: task)
        }
        guard let text = lesson.current?.text.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        // Keep the setup with the question, including notation and units.
        return Self(text: text)
    }
}

/// The actual text must be in view. Neither a collapsed Question button
/// nor the presence of the adjacent picture acknowledges a follow-up.
struct TutorDisplayedPrompt: View {
    let text: String
    let model: TutorSessionController

    var body: some View {
        let surface = model.surfaceID
        let followUp = model.lesson.liveQuestion
        TutorPromptText(text: text)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(FormulaSpeech.readable(text))
            .accessibilityAddTraits(.isHeader)
            .background {
                Color.clear
                    .onScrollVisibilityChange(threshold: 0.1) { shown in
                        guard surface == model.surfaceID, model.lesson.liveQuestion == followUp,
                              !model.lesson.exerciseRetired else { return }
                        if shown, let followUp {
                            model.diagnostics.record("cue", "Follow-up question visible · \(followUp.version) · \(text)",
                                                     stream: model.voice.streamID)
                        }
                        if !model.usesNotebook, model.illustration == nil, model.lesson.board.kind == "prompt", model.work.strokes.isEmpty {
                            model.surfaceVisibility(surface, visible: shown)
                        }
                    }
                    .id("\(surface)-\(followUp?.version ?? 0)")
            }
    }
}

private struct TutorCallHeader: View {
    let model: TutorSessionController
    let showsCaptions: Bool
    let keyboard: Bool
    @Environment(\.verticalSizeClass) private var vertical
    private var voice: TutorVoice { model.voice }

    private var status: (title: String, symbol: String) {
        if let source = voice.media.source {
            if voice.media.isLoading {
                return source == .camera ? ("Starting camera…", "video") : ("Loading photo…", "photo")
            }
            return source == .camera ? ("Sharing camera", "video.fill") : ("Sharing photo", "photo.fill")
        }
        if voice.sharing {
            if model.usesNotebook {
                let active = voice.sharesNewPages ? "Sharing new pages" : "Sending full page"
                return (voice.boardTransmitting ? active : "Starting notebook sharing…", "rectangle.on.rectangle")
            }
            if voice.boardIdle { return ("Board video paused", "pause.rectangle") }
            return (voice.boardTransmitting ? "Sharing board" : "Starting board video…", "rectangle.on.rectangle")
        }
        return voice.muted ? ("Microphone off", "mic.slash") : ("Voice on", "waveform")
    }

    var body: some View {
        let figure = !TutorNotebook.enabled && model.illustration?.board.kind == "diagram"
        let beside = figure && vertical == .compact
        let layout = beside ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
        VStack(spacing: 0) {
            layout {
                ActionProgressLabel(title: status.title, systemImage: status.symbol,
                                    isBusy: model.action == .voice || model.preparingIllustration,
                                    busyTitle: model.preparingIllustration ? "Preparing visual…" : voice.sharingAnything ? status.title : "Thinking…")
                    .controlSize(.small)
                    .font(.subheadline)
                    .foregroundStyle(.primary)
                    .layoutPriority(beside ? 1 : 0)
                if showsCaptions {
                    if beside, voice.spokenTurn != nil { Divider().frame(height: 22) }
                    TutorSpokenTurn(model: model, keyboard: keyboard, besideFigure: beside || (keyboard && figure))
                }
            }
            .frame(maxWidth: 680, alignment: .leading)
            .padding(.horizontal)
            .padding(.vertical, 8)
            Divider()
        }
    }
}

// Caption changes leave the lesson's scroll position, board identity and editable work intact.
private struct TutorSpokenTurn: View {
    let model: TutorSessionController
    let keyboard: Bool
    let besideFigure: Bool

    var body: some View {
        if let turn = model.voice.spokenTurn {
            let plain = !model.usesNotebook && model.lesson.board.kind == "prompt" && model.work.strokes.isEmpty &&
                model.illustration == nil && !model.voice.sharingAnything && model.voice.visibleCheck == nil
            let capacity = !plain ? 3 : TutorCallPrompt.current(model) == nil ? 10 : 6
            let text = besideFigure ? turn.text.replacingOccurrences(of: "\n", with: " ") : turn.text
            TutorCaptionText(text: text, keyboard: keyboard, capacity: besideFigure ? 1 : capacity)
                .id(turn.id)
        }
    }
}

private struct TutorCaptionText: View {
    let text: String
    let keyboard: Bool
    let capacity: Int
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var following = true
    @State private var arrivals: [Arrival] = []
    @State private var displayed = Text(verbatim: "")

    private var lines: Int {
        if capacity == 1 || verticalSize == .compact && (keyboard || typeSize.isAccessibilitySize) { return 1 }
        if keyboard || verticalSize == .compact || typeSize.isAccessibilitySize { return 2 }
        return typeSize > .xxLarge ? min(capacity, 4) : capacity
    }

    var body: some View {
        // Grow into unused space. Keep the height stable over shared work.
        Text(verbatim: text)
            .lineLimit(min(3, lines)...lines)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .hidden()
            .overlay {
                // One landscape line should follow the most recent words,
                // without leaving just a final wrapped word in view.
                let inline = capacity == 1
                let end: UnitPoint = inline ? .trailing : .bottom
                ScrollView(inline ? .horizontal : .vertical) {
                    TimelineView(.animation(paused: arrivals.isEmpty)) { tick in
                        displayed
                            .textRenderer(CaptionRenderer(now: tick.date))
                            .onChange(of: tick.date) { _, now in
                                if let last = arrivals.last, now.timeIntervalSince(last.date) >= CaptionRenderer.duration {
                                    settle()
                                }
                            }
                    }
                    .fixedSize(horizontal: inline, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel("Tutor")
                    .accessibilityValue(Text(verbatim: text))
                    .onChange(of: text, initial: true) { previous, current in
                        updateCaption(after: previous == current ? "" : previous)
                    }
                    .onChange(of: reduceMotion) { settle() }
                }
                .scrollBounceBehavior(.basedOnSize)
                .defaultScrollAnchor(end, for: .initialOffset)
                .defaultScrollAnchor(following ? end : nil, for: .sizeChanges)
                .defaultScrollAnchor(inline ? .leading : .top, for: .alignment)
                .onScrollPhaseChange { _, phase, context in
                    if phase == .interacting {
                        following = false
                    } else if phase == .idle {
                        let geometry = context.geometry
                        following = inline ? geometry.visibleRect.maxX >= geometry.contentSize.width - 1
                                           : geometry.visibleRect.maxY >= geometry.contentSize.height - 1
                    }
                }
            }
            .font(.callout)
            .foregroundStyle(.primary)
    }

    private func settle() {
        arrivals = []
        displayed = Text(verbatim: text)
    }

    private func updateCaption(after previous: String) {
        // Corrections and question handoffs replace the text immediately.
        guard !reduceMotion, following, text.hasPrefix(previous) else { settle(); return }
        let now = Date.now
        arrivals.removeAll { previous.isEmpty || now.timeIntervalSince($0.date) >= CaptionRenderer.duration }
        arrivals.append(Arrival(date: now, suffix: String(text.dropFirst(previous.count))))

        // Keep only the last fraction of a second split into animated runs.
        let settled = text.dropLast(arrivals.reduce(0) { $0 + $1.suffix.count })
        displayed = arrivals.reduce(Text(verbatim: String(settled))) { prefix, arrival in
            let addition = Text(verbatim: arrival.suffix).customAttribute(arrival)
            return Text("\(prefix)\(addition)")
        }
    }

    private nonisolated struct Arrival: TextAttribute {
        let date: Date
        let suffix: String
    }

    // Animate only the ink. Layout and accessibility get the whole caption
    // immediately, even when several transcript updates arrive in one fade.
    private nonisolated struct CaptionRenderer: TextRenderer {
        static let duration = 0.15
        let now: Date

        func draw(layout: Text.Layout, in context: inout GraphicsContext) {
            for line in layout {
                for run in line {
                    var layer = context
                    if let arrival = run[Arrival.self] {
                        let progress = min(1, max(0, now.timeIntervalSince(arrival.date) / Self.duration))
                        let remaining = (1 - progress) * (1 - progress)
                        layer.opacity = 1 - 0.8 * remaining
                        layer.translateBy(x: 0, y: 2 * remaining)
                    }
                    layer.draw(run, options: .disablesSubpixelQuantization)
                }
            }
        }
    }
}

// An overview is a read-only supporting table. The original task and any
// work stay in the lesson. Only a laid-out table can send a display receipt.
private struct TutorTopicOverview: View {
    let model: TutorSessionController
    let sheet: TutorIllustration
    private var expanded: Binding<Bool> {
        Binding {
            model.illustration?.board.id == sheet.board.id
        } set: { show in
            guard model.overview?.board.id == sheet.board.id else { return }
            if show { model.restoreIllustration(sheet.board.id) }
            else { model.showExercise() }
        }
    }

    var body: some View {
        let surface = model.surfaceID
        let board = sheet.board
        DisclosureGroup(isExpanded: expanded) {
            TutorOverviewTable(board: board)
                .onScrollVisibilityChange(threshold: 0.1) { shown in
                    guard model.illustration?.board.id == board.id else { return }
                    model.surfaceVisibility(surface, visible: shown)
                }
        } label: {
            Text(board.title)
                .font(.headline)
                .foregroundStyle(Color.primary)
                .frame(minHeight: 44)
        }
    }
}

// Both callers verify fitsTopicOverview before presenting a sealed table.
struct TutorOverviewTable: View {
    let board: TutorBoard
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var width
    @ScaledMetric(relativeTo: .callout) private var nameWidth = 116

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if typeSize >= .xxLarge {
                ForEach(board.rows.indices, id: \.self) { i in
                    let row = board.rows[i]
                    if i > 0 { Divider() }
                    VStack(alignment: .leading, spacing: 6) {
                        Text(row[0]).font(.headline)
                        Text(row[1])
                        Text(row[2]).font(.subheadline)
                    }
                    .accessibilityElement(children: .combine)
                }
            } else {
                Grid(alignment: .topLeading, horizontalSpacing: 12, verticalSpacing: 8) {
                    GridRow {
                        Text(board.columns[0])
                        Text(board.columns[1])
                        if width == .regular { Text(board.columns[2]) }
                    }
                    .font(.subheadline.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                    ForEach(board.rows.indices, id: \.self) { i in
                        let row = board.rows[i]
                        Divider().gridCellUnsizedAxes(.horizontal)
                        GridRow {
                            Text(row[0]).fontWeight(.medium)
                                .frame(maxWidth: nameWidth, alignment: .leading)
                            Text(row[1])
                            if width == .regular { Text(row[2]) }
                        }
                        .accessibilityElement(children: .combine)
                        if width != .regular {
                            Text(row[2])
                                .font(.subheadline)
                                .gridCellColumns(2)
                                .accessibilityLabel(board.columns[2] + ", " + row[2])
                        }
                    }
                }
                .font(.callout)
            }
            Text(board.instructions)
                .font(.footnote)
                .foregroundStyle(.primary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }
}

private struct TutorCallWorkspace: View {
    let model: TutorSessionController
    private var voice: TutorVoice { model.voice }
    private var lesson: TutorSession { model.lesson }

    var body: some View {
        VStack(alignment: .leading) {
            if voice.active {
                if !model.usesNotebook, let hint = voice.recoveryHint, voice.error == nil, model.error == nil, model.action == nil {
                    Text(hint)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if model.introducingTopic {
                // Keep captions available. Exclude the prepared exercise
                // from layout, VoiceOver and display receipts until asked.
                Button("Show question", systemImage: "text.bubble") {
                    voice.showOpeningQuestion()
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .tint(.primary)
                .task(id: voice.active) {
                    // Some tasks are imperatives. A lost final caption should
                    // not leave the exercise hidden. Never time the reveal
                    // from a short gap between words in the introduction.
                    guard voice.active else { return }
                    do { try await Task.sleep(for: .seconds(30)) } catch { return }
                    if model.introducingTopic { voice.showOpeningQuestion() }
                }
            } else if voice.media.source != nil, let preview = voice.media.preview {
                Image(decorative: preview, scale: 1)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: 420)
            } else {
                if !model.usesNotebook, voice.awaitingGreeting, voice.recoveryHint == nil,
                   lesson.sessionArc?.phase == "orientation", let preview = lesson.sessionArc?.preview {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let choice = model.questionChoice {
                    Menu {
                        Button("Keep this question", systemImage: "arrow.uturn.backward") {
                            model.chooseQuestion(choice, .current)
                        }
                        Button(choice.goal.withinGoal == true ? "Open the next question" : "Move on to \(choice.goal.topic)",
                               systemImage: "arrow.right") {
                            model.chooseQuestion(choice, .next)
                        }
                        .disabled(model.changed || !model.work.strokes.isEmpty)
                    } label: {
                        ActionProgressLabel(title: "Choose question", systemImage: "arrow.triangle.branch",
                                            isBusy: model.action == .advanceGoal, busyTitle: "Opening…")
                            .foregroundStyle(Color.primary)
                    }
                    .buttonStyle(.bordered)
                    .disabled(!model.canChooseQuestion)
                }
                if !model.usesNotebook, let question = voice.visualQuestion {
                    TutorPromptText(text: question)
                } else if !TutorNotebook.enabled, voice.active, voice.media.source == nil,
                          !model.isClosing, let issue = model.visualIssue {
                    // Phones have no notebook conversation to show a failed drawing.
                    Text(issue)
                        .font(.callout)
                        .fixedSize(horizontal: false, vertical: true)
                    if model.canDrawSetup {
                        Button("Draw current setup", systemImage: "pencil.and.outline") { model.drawSetup() }
                            .buttonStyle(.bordered)
                            .controlSize(.large)
                            .tint(.primary)
                    }
                }
                if !model.usesNotebook, let check = voice.visibleCheck, check == lesson.liveRepair,
                   check.version == lesson.version, check.boardID == lesson.board.id, let question = check.learnerCheck {
                    TutorPromptText(text: question)
                        .id(check.version)
                        .onScrollVisibilityChange(threshold: 0.5) { visible in
                            if visible, check == model.lesson.liveRepair { voice.checkAppeared(check) }
                        }
                } else if !model.usesNotebook, TutorCallPrompt.forPhoneFigure(model) == nil,
                          let prompt = TutorCallPrompt.current(model) {
                    TutorDisplayedPrompt(text: prompt.text, model: model)
                    if let reference = prompt.reference, !reference.isEmpty {
                        DisclosureGroup {
                            TutorBoardText(reference)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } label: {
                            Text("Original exercise")
                                .foregroundStyle(Color.primary)
                                .frame(minHeight: 44)
                        }
                        .font(.callout)
                        .id(lesson.board.id)
                    }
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
