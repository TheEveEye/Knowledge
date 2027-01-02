import SwiftUI

extension EnvironmentValues {
    @Entry var tutorSidebar: Binding<NavigationSplitViewVisibility>?
}

// Make room once at call start, allowing the learner to show the sidebar again.
struct TutorNotebookFocus: ViewModifier {
    let active: Bool
    @Environment(\.tutorSidebar) private var sidebar
    @State private var prior: NavigationSplitViewVisibility?

    func body(content: Content) -> some View {
        content
            .onChange(of: active, initial: true) { _, active in
                if active, let sidebar, sidebar.wrappedValue != .detailOnly {
                    prior = sidebar.wrappedValue
                    sidebar.wrappedValue = .detailOnly
                } else if !active {
                    restore()
                }
            }
            .onDisappear { restore() }
    }

    private func restore() {
        if let prior, sidebar?.wrappedValue == .detailOnly { sidebar?.wrappedValue = prior }
        prior = nil
    }
}

struct TutorNotebookText: Identifiable, View {
    let title: String
    let text: String
    let id = UUID()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                TutorPromptText(text: text)
                    .frame(maxWidth: 680, alignment: .leading)
                    .padding()
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// A question has one visible home. Keep its visibility receipt tied to
/// the actual text, even when it moves between the page and the conversation.
struct TutorNotebookQuestion: View {
    let model: TutorSessionController
    let text: String
    let obscured: Bool
    @Binding var loggedCue: Cue?
    @Environment(\.scenePhase) private var phase
    @State private var visibleCue: Cue?

    static func current(_ model: TutorSessionController) -> String? {
        guard !model.introducingTopic else { return nil }
        let voice = model.voice
        let lesson = model.notebookLesson
        if let check = voice.visibleCheck, check == lesson.liveRepair, check.version == lesson.version,
           check.boardID == lesson.board.id, let question = check.learnerCheck { return question }
        if let prompt = lesson.constructionQuestion, model.work.points == lesson.checkedPoints,
           !lesson.exerciseRetired, lesson.liveQuestion == nil, model.illustration == nil {
            return prompt
        }
        if let task = TutorCallPrompt.current(model) { return task.text }
        if voice.waitingForTutor, lesson.sessionArc?.phase == "orientation" { return lesson.sessionArc?.preview }
        return nil
    }

    struct Cue: Hashable {
        let session: UUID
        let surface: String
        let version: Int
        let text: String
    }

    private var cue: Cue? {
        let lesson = model.notebookLesson
        guard let followUp = lesson.liveQuestion, model.voice.visibleCheck?.learnerCheck == nil,
              !lesson.exerciseRetired else { return nil }
        return Cue(session: lesson.id, surface: model.surfaceID, version: followUp.version, text: text)
    }

    var body: some View {
        let current = cue
        let check = model.voice.visibleCheck
        TutorPromptText(text: text)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(FormulaSpeech.readable(text))
            .accessibilityAddTraits(.isHeader)
            .onScrollVisibilityChange(threshold: check == nil ? 0.98 : 0.5) { visible in
                guard current == cue else { return }
                visibleCue = visible ? current : nil
                if visible, let check, check == model.lesson.liveRepair, check == model.voice.visibleCheck,
                   check.version == model.lesson.version, check.boardID == model.lesson.board.id,
                   check.learnerCheck == text { model.voice.checkAppeared(check) }
            }
            .id(check?.version)
            .id(current)
            .onChange(of: obscured || phase != .active ? nil : visibleCue) { _, seen in
                guard let seen, seen == cue, seen != loggedCue else { return }
                loggedCue = seen
                model.diagnostics.record("cue", "Follow-up question visible · \(seen.version) · \(seen.text)",
                                         stream: model.voice.streamID)
            }
    }
}

private struct NotebookQuestionExcerpt: View {
    let question: TutorNotebookQuestion
    @Binding var detail: TutorNotebookText?
    @State private var overflows = false

    var body: some View {
        HStack(alignment: .top) {
            ScrollView { question }
                .frame(maxHeight: 160)
                .fixedSize(horizontal: false, vertical: true)
                .scrollBounceBehavior(.basedOnSize)
                .defaultScrollAnchor(.top, for: .initialOffset)
                .defaultScrollAnchor(.top, for: .alignment)
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    geometry.contentSize.height > geometry.containerSize.height + 1
                } action: { _, clipped in overflows = clipped }
                .id(question.text)
            if overflows {
                Button {
                    detail = TutorNotebookText(title: "Question", text: question.text)
                } label: {
                    Label("Show full question", systemImage: "arrow.up.left.and.arrow.down.right")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
            }
        }
    }
}

/// Keep speech outside the sheet of paper. In landscape this is the
/// non-writing side of the window. In portrait it sits above the call controls.
struct TutorNotebookConversation: View {
    let model: TutorSessionController
    let showsCaptions: Bool
    let isColumn: Bool
    let question: TutorNotebookQuestion?
    @Binding var expanded: Bool
    @Binding var detail: TutorNotebookText?

    private var voice: TutorVoice { model.voice }
    private var prompt: String? { TutorNotebookQuestion.current(model) }
    private var showingMessages: Bool { isColumn || expanded }
    private var showsCompactBar: Bool {
        !isColumn && (expanded || (showsCaptions && question == nil) || notice != nil || status != nil)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if showsCompactBar { compactBar }
            if !showingMessages, let issue = drawingIssue { drawingRecovery(issue) }
            if showingMessages { messages }
            if let question {
                if showingMessages { Divider() }
                HStack {
                    NotebookQuestionExcerpt(question: question, detail: $detail)
                    if !showingMessages && !showsCompactBar {
                        Button {
                            expanded = true
                        } label: {
                            Label("Expand conversation", systemImage: "bubble.left.and.bubble.right")
                                .labelStyle(.iconOnly)
                                .frame(width: 44, height: 44)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, showingMessages ? 12 : 6)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, isColumn ? 12 : 0)
        .frame(maxWidth: .infinity, maxHeight: isColumn ? .infinity : nil, alignment: .bottomLeading)
        .background(Color(uiColor: .secondarySystemBackground))
    }

    private var compactBar: some View {
        Button {
            expanded.toggle()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "bubble.left.and.bubble.right")
                Text(expanded ? "Conversation" : preview)
                    .foregroundStyle(Color.primary)
                    .font(.callout)
                    .lineLimit(expanded ? 1 : drawingIssue == nil ? 2 : 4)
                    .truncationMode(drawingIssue == nil ? .tail : .head)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: expanded ? "chevron.down" : "chevron.up")
                    .font(.footnote.weight(.semibold))
            }
            .padding(.vertical, 6)
            .frame(minHeight: 48)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(expanded ? "Collapse conversation" : "Expand conversation")
        .accessibilityValue(expanded ? "" : preview)
    }

    private var preview: String {
        // A failed drawing can be followed by a verbal explanation in the
        // same turn. Keep the latest words visible above the retry action.
        if drawingIssue != nil { return liveCaption ?? status?.title ?? "Conversation" }
        if let notice { return notice }
        if let status { return status.title }
        if let spoken = liveCaption { return spoken }
        return "Conversation"
    }

    private var drawingIssue: String? {
        guard voice.visualQuestion == nil, !voice.connecting, model.action != .finish else { return nil }
        return model.visualIssue
    }

    private func drawingRecovery(_ issue: String) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { recoveryControls(issue) }
                .fixedSize(horizontal: true, vertical: false)
            VStack(alignment: .leading, spacing: 4) { recoveryControls(issue) }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func recoveryControls(_ issue: String) -> some View {
        Text(issue).font(.callout).foregroundStyle(.secondary)
        if model.canDrawSetup {
            Button("Draw current setup", systemImage: "pencil.and.outline") { model.drawSetup() }
                .buttonStyle(.bordered)
        }
    }

    private var messages: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 18) {
                transcript
                if let status, !voice.connecting, model.action != .finish {
                    ActionProgressLabel(title: status.title, systemImage: status.symbol, isBusy: status.busy)
                        .font(.subheadline)
                        .controlSize(.small)
                }
                if let notice, !voice.connecting, model.action != .finish {
                    if let issue = drawingIssue { drawingRecovery(issue) }
                    else { line(notice, student: false) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.bottom)
        .accessibilityLabel("Conversation")
    }

    @ViewBuilder private var transcript: some View {
        // The preloaded exercise is also the first saved Tutor message.
        // Until it is asked, only show the actual live captions.
        let messages = model.introducingTopic ? [] : model.notebookLesson.dialogue
        let latest = messages.last
        let lastTutor = latest?.role == "tutor" ? latest : nil
        let savedCaption = lastTutor.flatMap { Self.caption($0.text, alongside: prompt) }
        let live = liveCaption
        let samePhrase = lastTutor?.phraseID != nil && lastTutor?.phraseID == voice.spokenTurn?.id
        let replacing = live != nil && !voice.studentSpeakingLast && (samePhrase || live == savedCaption)
        ForEach(messages) { message in
            if message.id == lastTutor?.id {
                if let savedCaption, !replacing { line(savedCaption, student: false) }
            } else {
                line(message.text, student: message.role == "student")
            }
        }
        if let live {
            if voice.studentSpeakingLast {
                if latest?.role != "student" || latest?.text != live { line(live, student: true) }
            } else {
                line(live, student: false)
            }
        }
    }

    private var liveCaption: String? {
        guard showsCaptions, !voice.connecting, model.action != .finish else { return nil }
        if voice.studentSpeakingLast {
            return voice.studentCaption.isEmpty ? nil : voice.studentCaption
        }
        guard let turn = voice.spokenTurn else { return nil }
        return Self.caption(turn.text, alongside: prompt)
    }

    private func line(_ text: String, student: Bool) -> some View {
        VStack(alignment: student ? .trailing : .leading, spacing: 4) {
            Text(student ? "You" : "Tutor")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
            TutorBoardText(text)
                .multilineTextAlignment(student ? .trailing : .leading)
                .textSelection(.enabled)
        }
        .padding(student ? .leading : .trailing, 16)
        .frame(maxWidth: .infinity, alignment: student ? .trailing : .leading)
        .accessibilityElement(children: .combine)
    }

    private var notice: String? {
        // A choice about the drawing belongs beside the problem even with
        // captions turned off. Never repeat the question as a caption.
        if let question = voice.visualQuestion { return question }
        if let issue = model.visualIssue { return issue }
        if let hint = voice.recoveryHint, !voice.waitingForTutor, voice.error == nil,
           model.error == nil, model.action == nil { return hint }
        return nil
    }

    private var status: (title: String, symbol: String, busy: Bool)? {
        if model.notebookPaused { return ("Voice paused", "pause.circle", false) }
        if voice.sharing {
            if model.preparingIllustration && voice.boardTransmitting {
                return ("Drawing · Sharing full page", "rectangle.on.rectangle", true)
            }
            return voice.boardTransmitting ? ("Sending full page", "rectangle.on.rectangle", false)
                : ("Starting notebook sharing…", "rectangle.on.rectangle", true)
        }
        if model.preparingIllustration { return ("Preparing visual…", "pencil", true) }
        if voice.waitingForTutor { return (voice.recoveryHint ?? "Waiting for Tutor…", "waveform", true) }
        if model.action == .voice { return ("Thinking…", "waveform", true) }
        // The microphone button already displays and announces its mute state.
        return nil
    }

    // Only collapse the part that is already on screen. Keep feedback, numbers
    // and changes of units intact, and leave the underlying transcript untouched.
    static func caption(_ spoken: String, alongside prompt: String?) -> String? {
        guard let prompt, !prompt.isEmpty else { return spoken }
        let speech = spoken.trimmingCharacters(in: .whitespacesAndNewlines)
        if speech.isEmpty || speech == prompt { return nil }
        if prompt.hasPrefix(speech), speech.last?.isNumber == false,
           prompt.dropFirst(speech.count).first?.isWhitespace == true { return nil }
        let question = TutorPromptText.question(in: prompt).map { String(prompt[$0]) }
        if speech == question { return nil }
        guard let range = speech.range(of: prompt, options: .literal)
            ?? question.flatMap({ speech.range(of: $0, options: .literal) }) else { return speech }
        let before = speech[..<range.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
        let after = speech[range.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines)
        guard before.isEmpty || before.last.map({ ".!?。！？".contains($0) }) == true,
              after.isEmpty || prompt.last.map({ ".!?。！？".contains($0) }) == true else { return speech }
        return [before, after].filter { !$0.isEmpty }.joined(separator: " ")
    }
}
