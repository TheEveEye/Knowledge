import PhotosUI
import SwiftUI

private extension ToolbarContent {
    @ToolbarContentBuilder func prioritizeVoiceControl() -> some ToolbarContent {
        if #available(iOS 27, *) {
            visibilityPriority(.high)
        } else {
            self
        }
    }
}

struct TutorVoiceToolbar: ToolbarContent {
    let model: TutorSessionController
    @Binding var usingKeyboard: Bool
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var choosingPhoto = false
    @Environment(\.horizontalSizeClass) private var width
    private var voice: TutorVoice { model.voice }

    var body: some ToolbarContent {
        ToolbarItem(placement: .bottomBar) {
            TutorMicrophoneButton(voice: voice)
        }
        .prioritizeVoiceControl()
        if voice.sharingAnything && !voice.boardIdle && !(model.usesNotebook && voice.sharing) {
            ToolbarItem(placement: .bottomBar) {
                Button {
                    voice.stopSharing()
                } label: {
                    if voice.media.isLoading {
                        ActionProgressLabel(title: "Cancel", isBusy: true)
                    } else {
                        Label("Stop sharing", systemImage: "stop.circle.fill")
                    }
                }
                .accessibilityLabel(voice.media.isLoading ? "Cancel sharing" : "Stop sharing")
            }
            .prioritizeVoiceControl()
        } else if !voice.sharingAnything || voice.boardIdle {
            if width == .regular {
                ToolbarItem(placement: .bottomBar) { camera }
            }
            ToolbarItem(placement: .bottomBar) {
                photoPicker
                    .onChange(of: selectedPhoto) { _, item in
                        guard let item else { return }
                        selectedPhoto = nil
                        voice.sharePhoto(item)
                    }
            }
        }
        ToolbarSpacer(.flexible, placement: .bottomBar)
        ToolbarItem(placement: .bottomBar) {
            TutorInterruptButton(voice: voice, name: model.voiceOptions.voice)
        }
        .sharedBackgroundVisibility(.hidden)
        .prioritizeVoiceControl()
        ToolbarSpacer(.flexible, placement: .bottomBar)
        ToolbarItem(placement: .bottomBar) {
            Button("Type a message", systemImage: "keyboard") {
                usingKeyboard = true
            }
            .accessibilityValue(model.hasText ? "Draft available" : "")
        }
        .prioritizeVoiceControl()
        ToolbarSpacer(.fixed, placement: .bottomBar)
        ToolbarItem(placement: .bottomBar) {
            Button(role: .destructive) { model.stopVoice() } label: {
                if model.usesNotebook {
                    Text("End voice")
                } else {
                    Label("End voice", systemImage: "phone.down.fill")
                }
            }
            .accessibilityHint("Leave the call and continue in text.")
        }
        .prioritizeVoiceControl()
    }

    private var camera: some View {
        Button("Share camera", systemImage: "camera") { voice.shareCamera() }
            .accessibilityHint("Shows the rear camera to Tutor during this call.")
    }

    @ViewBuilder private var picker: some View {
        if width == .regular {
            PhotosPicker(selection: $selectedPhoto, matching: .images) {
                Label("Share a photo", systemImage: "photo")
            }
            .accessibilityHint("Shares the selected photo with Tutor during this call.")
        } else {
            // Keep the keyboard and call controls in reach on narrow phones.
            Menu("Share with Tutor", systemImage: "camera") {
                camera
                Button("Share a photo", systemImage: "photo") { choosingPhoto = true }
            }
            .photosPicker(isPresented: $choosingPhoto, selection: $selectedPhoto, matching: .images)
        }
    }

    @ViewBuilder private var photoPicker: some View {
        if #available(iOS 27, *) {
            picker.photosPickerMetadataOptions([.removeLocation, .removeCaptions])
        } else {
            // Tutor shares rendered video frames only. The original photo stays local.
            picker
        }
    }
}

private struct TutorInterruptButton: View {
    let voice: TutorVoice
    let name: String
    @Environment(\.scenePhase) private var phase
    @State private var levels: [CGFloat] = []
    @State private var requested = false
    private static let voices = TutorVoiceOptions.groups.flatMap(\.voices)

    var body: some View {
        let stream = voice.streamID
        let speaking = !levels.isEmpty
        Button {
            guard speaking, !requested else { return }
            voice.interruptTutor(on: stream)
            requested = true
        } label: {
            TutorVoiceWaveform(index: Self.voices.firstIndex(of: name) ?? 0, diameter: 44,
                               active: speaking, speakerLevels: levels)
                .frame(width: 48, height: 48)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .disabled(!speaking || requested)
        .accessibilityLabel(speaking ? "Interrupt Tutor" : "Tutor voice")
        .accessibilityValue(requested ? "Interruption requested" : speaking ? "Speaking" : "Quiet")
        .accessibilityHint(speaking && !requested ? "Ask Tutor to stop speaking and listen." : "")
        .accessibilityIdentifier("TutorInterrupt")
        .task(id: phase == .active ? stream : nil) {
            levels = []
            requested = false
            guard phase == .active else { return }
            // Keep the samples local to this control. The board and captions
            // should not redraw at the audio meter's refresh rate.
            var activity = TutorVoiceActivity()
            while !Task.isCancelled, voice.active, stream == voice.streamID {
                let sample = await voice.speakerSample(for: stream)
                guard !Task.isCancelled, voice.active, stream == voice.streamID else { return }
                let next = activity.update(sample)
                if levels != next { levels = next }
                if next.isEmpty && requested { requested = false }
                do { try await Task.sleep(for: .milliseconds(140)) } catch { return }
            }
        }
    }
}

struct TutorMicrophoneButton: View {
    let voice: TutorVoice

    var body: some View {
        Button(voice.muted ? "Unmute microphone" : "Mute microphone",
               systemImage: voice.muted ? "mic.slash.fill" : "mic.fill") {
            voice.toggleMute()
        }
        .accessibilityValue(voice.muted ? "Muted" : "Microphone on")
    }
}

struct TutorComposer: View {
    @Bindable var model: TutorSessionController
    @Binding var usingKeyboard: Bool
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var writing: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var voice: TutorVoice { model.voice }
    private var canStartVoice: Bool { !voice.active && !model.lesson.restricted && library.apiEnabled }
    private var checkWork: Bool {
        if model.action == .check { return true }
        if model.illustration != nil {
            return model.canCheckVisibleWork && !model.hasText && model.action == nil
        }
        // Exploring a graph gives Tutor context without submitting an answer.
        let board = model.lesson.board
        if board.drawing?.track != nil || board.sketch?.scene?.program?.isSingleChoice == true { return false }
        if model.work.strokes.isEmpty, model.work.points == model.lesson.checkedPoints { return false }
        return model.lesson.awaitingProblem != true && !model.hasText && model.action?.submitsText != true && model.canCheckVisibleWork
    }
    private var voiceOnly: Bool { voice.active && !usingKeyboard }
    private var sending: Bool { model.action?.submitsText == true }

    var body: some View {
        VStack {
            if voice.connecting {
                HStack {
                    ActionProgressLabel(title: "Connecting…", isBusy: true)
                    Spacer()
                    Button("Cancel") { model.stopVoice() }
                }
                .frame(minHeight: 44)
            } else if voiceOnly {
                if checkWork && (model.canAct || model.action == .check) {
                    checkWorkButton.buttonStyle(.glass)
                } else if sending {
                    ActionProgressLabel(title: model.action == .answer ? "Checking…" : "Sending…", isBusy: true)
                }
            } else {
                if model.tooLong { InlineErrorMessage(message: "Shorten your message to 6,000 characters or fewer.") }
                messageBar
            }
        }
        .padding(.horizontal)
        .padding(.bottom, voiceOnly && !checkWork ? 0 : 6)
        .onChange(of: voice.active) { _, active in
            if active { writing = false }
            usingKeyboard = false
        }
        .onChange(of: usingKeyboard) { _, enabled in writing = enabled }
        .onChange(of: writing) { _, focused in
            usingKeyboard = focused
        }
        .onChange(of: model.action) { old, next in
            if old?.submitsText == true, next == nil, !model.hasText, model.error == nil {
                usingKeyboard = false
                if voice.active { writing = false }
            }
        }
        .onChange(of: model.lesson.board.id) { _, _ in
            if !model.hasText { usingKeyboard = false; writing = false }
        }
    }

    private var messageBar: some View {
        ChatComposer(
            text: $model.draft, focus: $writing, placeholder: placeholder, inputLabel: "Message Tutor",
            lineCount: lineCount, inputEnabled: model.action?.switchesActivity != true && !sending
        ) {
            if let action = composerAction {
                ChatComposerButton(
                    title: action.title, symbol: action.symbol, busy: action == .sending || action == .checking,
                    prominent: action == .send || action == .check, action: { perform(action) }
                )
                .accessibilityHint(action.hint)
                .disabled(disabled(action))
                .keyboardShortcut(action == .send ? KeyboardShortcut(.return, modifiers: .command) : nil)
                .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: action)
            }
        }
    }

    // One action beside the shared field. Dismissing an empty draft never
    // starts or ends a voice call.
    private enum ComposerAction {
        case voice, send, dismiss, check, checking, sending

        var symbol: String {
            switch self {
            case .voice: "waveform"
            case .send, .sending: "arrow.up"
            case .dismiss: "keyboard.chevron.compact.down"
            case .check, .checking: "checkmark"
            }
        }

        var title: String {
            switch self {
            case .voice: "Start voice"
            case .send: "Send"
            case .dismiss: "Dismiss keyboard"
            case .check: "Check work"
            case .checking: "Checking…"
            case .sending: "Sending…"
            }
        }

        var hint: String {
            switch self {
            case .voice: "Connects to GPT-Live 1.2 with the server allowance."
            case .check: "Requests a check of your board edits."
            default: ""
            }
        }
    }

    private var composerAction: ComposerAction? {
        if sending { return model.action == .ask ? .sending : .checking }
        if model.hasText { return .send }
        if checkWork { return .check }
        if writing || usingKeyboard { return .dismiss }
        return canStartVoice ? .voice : nil
    }

    private func disabled(_ action: ComposerAction) -> Bool {
        switch action {
        case .voice: !model.canAct || model.saving
        case .send: !model.canAct || model.tooLong || voice.media.isLoading
        case .dismiss: false
        case .check: !model.canAct || model.tooLong
        case .checking, .sending: true
        }
    }

    private func perform(_ action: ComposerAction) {
        guard action == composerAction, !disabled(action) else { return }
        switch action {
        case .voice: model.connect()
        case .send: submit(.ask)
        case .dismiss: writing = false; usingKeyboard = false
        case .check: submit(.check)
        case .checking, .sending: break
        }
    }

    private var placeholder: String {
        if typeSize.isAccessibilitySize { return "Message" }
        if voice.media.source != nil { return "Ask about the image" }
        if model.lesson.awaitingProblem == true { return "Describe your problem" }
        if model.lesson.settings.reading != nil { return "Answer or ask a question" }
        if model.lesson.board.drawing?.track != nil && model.changed { return "What did you notice?" }
        if !model.changed && !model.work.strokes.isEmpty { return "Describe your sketch" }
        return "Message Tutor"
    }

    private var lineCount: Int {
        if verticalSize == .compact { return 1 }
        return typeSize.isAccessibilitySize ? 2 : 5
    }

    private var checkWorkButton: some View {
        Button { submit(.check) } label: {
            ActionProgressLabel(title: "Check work", isBusy: model.action == .check, busyTitle: "Checking…")
                .font(.subheadline.weight(.medium))
                .frame(minHeight: 44)
        }
        .accessibilityHint("Requests a check of your board edits.")
        .disabled(!model.canAct || model.tooLong || model.hasText || !model.canCheckVisibleWork)
    }

    private func submit(_ action: TutorAction) {
        let hasInput = action == .check ? model.canCheckVisibleWork && !model.hasText : model.hasText
        guard model.canAct, !model.tooLong, hasInput else { return }
        writing = false
        model.submit(action)
    }
}
