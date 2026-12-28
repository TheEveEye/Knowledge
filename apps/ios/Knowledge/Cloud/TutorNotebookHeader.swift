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

/// Keep writing, scrolling back through captions, and reading the task independent.
/// The page should never move because Tutor started or stopped speaking.
struct TutorNotebookHeader: View {
    let model: TutorSessionController
    let showsCaptions: Bool
    let obscured: Bool
    let width: CGFloat
    @Binding var detail: TutorNotebookText?

    @Environment(\.horizontalSizeClass) private var horizontalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.scenePhase) private var phase
    @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 82
    @State private var overflows = false
    @State private var visibleCue: Cue?
    @State private var loggedCue: Cue?

    private var voice: TutorVoice { model.voice }
    private var stacked: Bool { horizontalSize == .compact || typeSize.isAccessibilitySize }

    private var prompt: String? {
        let lesson = model.notebookLesson
        if let check = voice.visibleCheck, check == lesson.liveRepair, check.version == lesson.version,
           check.boardID == lesson.board.id, check.learnerCheck != nil { return nil }
        if let task = TutorCallPrompt.current(model) { return task.text }
        if voice.waitingForTutor, lesson.sessionArc?.phase == "orientation" { return lesson.sessionArc?.preview }
        return nil
    }

    private struct Cue: Hashable {
        let session: UUID
        let surface: String
        let version: Int
        let text: String
    }

    private var cue: Cue? {
        let lesson = model.notebookLesson
        guard let followUp = lesson.liveQuestion,
              let prompt, !lesson.exerciseRetired else { return nil }
        return Cue(session: lesson.id, surface: model.surfaceID, version: followUp.version, text: prompt)
    }

    var body: some View {
        let height = min(160, rowHeight)
        let speaking = !voice.connecting && model.action != .finish
        VStack(spacing: 0) {
            GeometryReader { space in
                let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                                     : AnyLayout(HStackLayout(alignment: .top, spacing: 20))
                layout {
                    if let prompt {
                        task(prompt)
                        if !stacked { Divider().opacity(speaking ? 1 : 0) }
                    }
                    call
                        .frame(width: stacked || prompt == nil ? nil : space.size.width * 0.36,
                               height: stacked ? min(typeSize.isAccessibilitySize ? 128 : 96, height * 0.8) : nil,
                               alignment: .topLeading)
                        .opacity(speaking ? 1 : 0)
                        .accessibilityHidden(!speaking)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            .frame(height: stacked ? min(264, height * 1.8) : height)
            .padding(.horizontal)
            .frame(maxWidth: stacked ? .infinity : width)
            .padding(.vertical, 6)
            Divider()
        }
        .onChange(of: obscured || phase != .active ? nil : visibleCue) { _, seen in
            guard let seen, seen == cue, seen != loggedCue else { return }
            loggedCue = seen
            model.diagnostics.record("cue", "Follow-up question visible · \(seen.version) · \(seen.text)",
                                     stream: voice.streamID)
        }
    }

    @ViewBuilder private func task(_ text: String) -> some View {
        let current = cue
        let full = TutorPromptText(text: text)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(FormulaSpeech.readable(text))
            .accessibilityAddTraits(.isHeader)
            .onScrollVisibilityChange(threshold: 0.98) { visible in
                guard current == cue else { return }
                visibleCue = visible ? current : nil
            }
        if typeSize.isAccessibilitySize {
            // A second line of captions can arrive while the learner writes.
            // Fold the setup only if it would cut through the question.
            GeometryReader { area in
                ScrollView {
                    ViewThatFits(in: .vertical) {
                        full
                        Button {
                            detail = TutorNotebookText(title: "Question", text: text)
                        } label: {
                            ViewThatFits {
                                if let range = TutorPromptText.question(in: text), range.lowerBound != text.startIndex {
                                    HStack {
                                        TutorBoardText(String(text[range])).font(.body.weight(.medium))
                                            .fixedSize(horizontal: false, vertical: true)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                                    }
                                    .multilineTextAlignment(.leading)
                                }
                                Label("Question", systemImage: "doc.text")
                                Image(systemName: "doc.text")
                            }
                            .frame(minWidth: 44, minHeight: 44)
                            .foregroundStyle(Color(.label))
                        }
                        .accessibilityLabel("Show full question")
                        .accessibilityValue(FormulaSpeech.readable(text))
                    }
                    .frame(maxWidth: .infinity, maxHeight: area.size.height, alignment: .topLeading)
                }
                .scrollBounceBehavior(.basedOnSize)
                .id(current)
            }
        } else {
            scrollingTask(full, text: text, current: current)
        }
    }

    private func scrollingTask(_ full: some View, text: String, current: Cue?) -> some View {
        HStack(alignment: .top) {
            ScrollView {
                full
            }
            .scrollBounceBehavior(.basedOnSize)
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .defaultScrollAnchor(.top, for: .alignment)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentSize.height > geometry.containerSize.height + 1
            } action: { _, clipped in overflows = clipped }
            .id(current)
            if overflows {
                Button {
                    detail = TutorNotebookText(title: "Question", text: text)
                } label: {
                    Label("Show full question", systemImage: "arrow.up.left.and.arrow.down.right")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
            }
        }
    }

    private var call: some View {
        let status = status
        return VStack(alignment: .leading, spacing: 5) {
            ActionProgressLabel(title: status.title, systemImage: status.symbol, isBusy: status.busy)
                .controlSize(.small)
                .font(.subheadline)
            ScrollView {
                Group {
                    // A choice about the drawing belongs beside the problem.
                    // Keep the givens in place even with captions turned off.
                    if let question = voice.visualQuestion {
                        Text(verbatim: question)
                    } else if let hint = voice.recoveryHint, !voice.waitingForTutor, voice.error == nil,
                       model.error == nil, model.action == nil {
                        Text(hint)
                    } else if showsCaptions, let turn = voice.spokenTurn,
                              let caption = Self.caption(turn.text, alongside: prompt) {
                        Text(verbatim: caption)
                            .accessibilityLabel("Tutor")
                            .accessibilityValue(Text(verbatim: caption))
                    }
                }
                .font(.callout)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .defaultScrollAnchor(.top, for: .alignment)
            .id(voice.spokenTurn?.id)
        }
    }

    private var status: (title: String, symbol: String, busy: Bool) {
        if model.notebookPaused { return ("Voice paused", "pause.circle", false) }
        if voice.sharing {
            return voice.boardTransmitting ? ("Sending full page", "rectangle.on.rectangle", false)
                : ("Starting notebook sharing…", "rectangle.on.rectangle", true)
        }
        if voice.waitingForTutor { return (voice.recoveryHint ?? "Waiting for Tutor…", "waveform", true) }
        if model.preparingIllustration { return ("Preparing visual…", "pencil", true) }
        if model.action == .voice { return ("Thinking…", "waveform", true) }
        return voice.muted ? ("Microphone off", "mic.slash", false) : ("Voice on", "waveform", false)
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
