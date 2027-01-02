import SwiftUI

private struct PreviewButton: View {
    let preview: TutorVoicePreview
    let options: TutorVoiceOptions

    var body: some View {
        let selected = preview.voice == options.voice
        let busy = selected && preview.loading
        Button {
            preview.toggle(options)
        } label: {
            if busy {
                ActionProgressLabel(title: "Loading…", isBusy: true)
                    .foregroundStyle(Color.primary)
            } else {
                Label {
                    Text(selected ? "Stop preview" : "Preview voice").foregroundStyle(Color.primary)
                } icon: { Image(systemName: selected ? "stop.fill" : "play.fill") }
            }
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(selected ? "Stop preview" : "Preview \(options.voice)")
        .accessibilityValue(busy ? "Loading" : "")
    }
}

struct TutorVoiceWaveform: View {
    let index: Int
    let diameter: CGFloat
    var preview: TutorVoicePreview?
    let active: Bool
    var speakerLevels: [CGFloat] = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var appearance

    private static let heights: [CGFloat] = [0.16, 0.34, 0.57, 0.38, 0.49, 0.2]

    // Spread neighboring voices around the hue wheel. Vary saturation
    // across the catalog while keeping the dark bars legible in both modes.
    private var color: Color {
        let hue = (0.475 + Double(index) * 0.381966).truncatingRemainder(dividingBy: 1)
        let saturation = 0.48 + 0.08 * Double((index + 3) % 4)
        return Color(hue: hue, saturation: saturation, brightness: appearance == .dark ? 0.96 : 0.92)
    }

    var body: some View {
        let playing = active && preview?.loading != true
        let animate = active && !reduceMotion
        Circle()
            .fill(color.gradient)
            .frame(width: diameter, height: diameter)
            .scaleEffect(playing ? 1.08 : 0.90)
            .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: playing)
            .overlay {
                if let preview {
                    TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !animate)) { tick in
                        bars(animate ? preview.waveformLevels() : [], pulseAt: animate ? tick.date : nil)
                    }
                } else {
                    bars(animate ? speakerLevels : [])
                        .animation(animate ? .linear(duration: 0.14) : nil, value: speakerLevels)
                }
            }
    }

    private func bars(_ levels: [CGFloat], pulseAt date: Date? = nil) -> some View {
        HStack(spacing: diameter * 0.04) {
            ForEach(Self.heights.indices, id: \.self) { bar in
                let height = Self.heights[bar]
                let pulse = date.map { 0.8 + 0.2 * sin($0.timeIntervalSinceReferenceDate * 6 - Double(bar)) } ?? 1
                let length = levels.indices.contains(bar) ? 0.09 + levels[bar] * height : height * pulse
                Capsule().fill(.black).frame(width: diameter * 0.058, height: diameter * length)
            }
        }
    }
}

private struct VoiceCarousel: View {
    @Binding var options: TutorVoiceOptions
    @State private var preview = TutorVoicePreview()
    let canPreview: Bool
    @State private var centered: String?
    @State private var scrolling = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let voices = TutorVoiceOptions.groups.flatMap(\.voices)
    private var name: String { centered ?? options.voice }
    private var sample: TutorVoiceOptions {
        var value = options
        value.voice = name
        return value
    }
    private var autoplay: String? {
        canPreview && phase == .active && !scrolling ? centered : nil
    }

    init(options: Binding<TutorVoiceOptions>, canPreview: Bool) {
        _options = options
        _centered = State(initialValue: options.wrappedValue.voice)
        self.canPreview = canPreview
    }

    var body: some View {
        GeometryReader { area in
            let width = min(area.size.width * 0.62, 320)
            let stationary = reduceMotion
            let diameter = min(width * 0.72, max(96, area.size.height * 0.27))
            ScrollView {
                VStack(spacing: 20) {
                    Spacer(minLength: 8)
                    ScrollView(.horizontal) {
                        LazyHStack(spacing: 0) {
                            ForEach(Self.voices.enumerated(), id: \.element) { index, voice in
                                Button {
                                    if name != voice { move(to: voice) }
                                    else if canPreview { preview.toggle(sample) }
                                } label: {
                                    TutorVoiceWaveform(index: index, diameter: diameter, preview: preview, active: preview.voice == voice)
                                        .frame(width: width, height: diameter * 1.15)
                                        .contentShape(.rect)
                                }
                                .buttonStyle(.plain)
                                .scrollTransition(.interactive, axis: .horizontal) { view, phase in
                                    view.opacity(phase.isIdentity ? 1 : 0.32)
                                        .scaleEffect(phase.isIdentity || stationary ? 1 : 0.74)
                                }
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .frame(height: diameter * 1.2)
                    .scrollIndicators(.hidden)
                    .safeAreaPadding(.horizontal, (area.size.width - width) / 2)
                    .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne, anchor: .center))
                    .scrollPosition(id: $centered, anchor: .center)
                    .onScrollPhaseChange { _, phase in
                        scrolling = phase != .idle
                        if scrolling { preview.stop() }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Voice")
                    .accessibilityValue(name)
                    .accessibilityAdjustableAction { direction in
                        guard let index = Self.voices.firstIndex(of: name) else { return }
                        let next = index + (direction == .increment ? 1 : -1)
                        if Self.voices.indices.contains(next) { move(to: Self.voices[next]) }
                    }
                    VStack(spacing: 6) {
                        Text(name).font(.largeTitle.bold())
                        if let group = TutorVoiceOptions.groups.first(where: { $0.voices.contains(name) }) {
                            Text(group.name).foregroundStyle(.secondary)
                        }
                    }
                    .multilineTextAlignment(.center)
                    if canPreview {
                        PreviewButton(preview: preview, options: sample)
                            .frame(minHeight: 44)
                            .disabled(scrolling)
                        if let error = preview.error { InlineErrorMessage(message: error).padding(.horizontal) }
                    }
                    Spacer(minLength: 8)
                    Button {
                        options.voice = name
                        dismiss()
                    } label: {
                        Text("Use \(name)").foregroundStyle(Color.black).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(scrolling)
                    .frame(maxWidth: 420)
                    .padding()
                }
                .frame(minHeight: area.size.height)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .vertical)
        }
        .navigationTitle("Choose a voice")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Jump to voice", systemImage: "list.bullet") {
                    ForEach(TutorVoiceOptions.groups, id: \.name) { group in
                        Menu(group.name) {
                            ForEach(group.voices, id: \.self) { voice in
                                Button(voice) { move(to: voice) }
                            }
                        }
                    }
                }
            }
        }
        .task(id: autoplay) {
            guard autoplay != nil else { preview.stop(); return }
            guard !Task.isCancelled else { return }
            preview.play(sample)
        }
        .onDisappear { preview.stop() }
    }

    private func move(to voice: String) {
        preview.stop()
        withAnimation(reduceMotion ? nil : .snappy) { centered = voice }
    }
}

/// During a lesson the parent holds a draft until Apply. Before a lesson,
/// Save writes the same choices to the signed-in account.
struct TutorVoiceSettings: View {
    @Binding var options: TutorVoiceOptions
    var inCall = false
    @State private var preview = TutorVoicePreview()
    @Environment(\.scenePhase) private var phase
    private var canPreview: Bool { !inCall }

    var body: some View {
        Form {
            Section {
                NavigationLink {
                    VoiceCarousel(options: $options, canPreview: canPreview)
                        .onAppear { preview.stop() }
                } label: {
                    LabeledContent("Voice", value: options.voice)
                }
                if canPreview { PreviewButton(preview: preview, options: options) }
                if let error = preview.error { InlineErrorMessage(message: error) }
                if inCall { timing }
            } header: {
                if inCall { Text("Next voice call") }
            }
            Section {
                Picker("Tone", selection: $options.tone) {
                    ForEach(TutorVoiceOptions.Tone.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                }
                Picker("Speaking speed", selection: $options.speed) {
                    ForEach(TutorVoiceOptions.Speed.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                }
                if !inCall { timing }
            }
            if options != TutorVoiceOptions() {
                Button { options = TutorVoiceOptions() } label: {
                    Text("Reset to defaults").foregroundStyle(Color.primary)
                }
            }
        }
        .navigationTitle("Tutor voice")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: options) { _, _ in preview.stop() }
        .onChange(of: phase) { _, value in if value != .active { preview.stop() } }
        .onChange(of: canPreview) { _, value in if !value { preview.stop() } }
        .onDisappear { preview.stop() }
    }

    private var timing: some View {
        Picker("Response timing", selection: $options.timing) {
            ForEach(TutorVoiceOptions.Timing.allCases, id: \.self) { Text($0.title).tag($0) }
        }
    }
}

struct TutorVoiceDefaults: View {
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var draft: TutorVoiceOptions
    @State private var original: TutorVoiceOptions
    @State private var saving = false
    @State private var error: String?

    init(options: TutorVoiceOptions) {
        _draft = State(initialValue: options)
        _original = State(initialValue: options)
    }

    var body: some View {
        TutorVoiceSettings(options: $draft)
            .disabled(saving)
            .navigationBarBackButtonHidden(saving)
            .interactiveDismissDisabled(saving)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        saving = true
                        Task {
                            defer { saving = false }
                            guard original == TutorVoiceOptions(preferences: library.preferences) else {
                                error = "Tutor voice changed elsewhere. Reopen these settings to review the latest choices."
                                return
                            }
                            do {
                                try await library.saveTutorVoice(draft)
                                dismiss()
                            } catch is CancellationError {} catch { self.error = error.localizedDescription }
                        }
                    } label: {
                        ActionProgressLabel(title: "Save", isBusy: saving, busyTitle: "Saving…")
                    }
                    .disabled(saving || draft == TutorVoiceOptions(preferences: library.preferences))
                }
            }
            .alert("Couldn’t save tutor voice", isPresented: Binding(get: { error != nil },
                                                                    set: { if !$0 { error = nil } })) {
                Button("OK") { error = nil }
            } message: { Text(error ?? "") }
    }
}
