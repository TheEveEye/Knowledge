import AVFAudio
import SwiftUI

/// Fetch short authenticated windows. No file URLs, downloads folder or
/// persistent player cache. Seeking and changing speaker cancel the old fetch.
@MainActor @Observable
private final class TutorAudioPlayer {
    private(set) var playing = false
    private(set) var loading = false
    private(set) var error: String?
    var position = 0.0
    @ObservationIgnored private var current: AVAudioPlayer?
    @ObservationIgnored private var session: VoiceAudioSession?
    @ObservationIgnored private var task: Task<Void, Never>?

    func stop() {
        task?.cancel()
        task = nil
        current?.stop()
        current = nil
        session?.release()
        session = nil
        playing = false
        loading = false
        error = nil
    }

    func play(client: CloudClient, path: String, track: String, end: Int) {
        stop()
        guard Int(position) < end else { return }
        let audio = VoiceAudioSession(playbackOnly: true)
        session = audio
        task = Task {
            do {
                while Int(position) < end {
                    try Task.checkCancellation()
                    loading = true
                    playing = false
                    let from = Int(position)
                    let to = min(end, from + 60_000)
                    let bytes = try await client.data(path + "?track=\(track)&from=\(from)&to=\(to)")
                    try Task.checkCancellation()
                    if !audio.active { try await audio.activate() }
                    try Task.checkCancellation()
                    let player = try AVAudioPlayer(data: bytes)
                    current = player
                    guard player.play() else { throw KnowledgeAccountError.invalidResponse }
                    loading = false
                    playing = true
                    while player.isPlaying {
                        try await Task.sleep(for: .milliseconds(100))
                        try Task.checkCancellation()
                        position = min(Double(to), Double(from) + player.currentTime * 1000)
                    }
                    try Task.checkCancellation()
                    position = Double(to)
                    current = nil
                }
                stop()
            } catch {
                guard session === audio else { return }
                stop()
                if !(error is CancellationError) {
                    self.error = (error as? CloudFailure)?.localizedDescription ?? "Couldn’t play this recording."
                }
            }
        }
    }
}

struct TutorAudioPlayback: View {
    let path: String
    let stream: TutorAudioReview.Stream
    let clip: TutorAudioReview.Range?
    let events: [TutorAudioReview.Call.Event]
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.scenePhase) private var phase
    @State private var player = TutorAudioPlayer()
    @State private var track = "both"
    @State private var fullCall = false

    private var start: Int { fullCall ? 0 : max(0, (clip?.startMs ?? 0) - 3000) }
    private var end: Int { fullCall ? stream.durationMs : min(stream.durationMs, (clip?.endMs ?? stream.durationMs) + 3000) }
    private var visibleEvents: [TutorAudioReview.Call.Event] {
        events.filter { $0.atMs >= start && $0.atMs <= end }
    }

    var body: some View {
        List {
            Section {
                if stream.hasLearner && stream.hasTutor {
                    Picker("Speaker", selection: $track) {
                        Text("Both").tag("both")
                        Text("You").tag("learner")
                        Text("Tutor").tag("tutor")
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: track) { _, _ in player.stop() }
                } else {
                    Text(stream.tracks)
                }
                if let clip {
                    LabeledContent("Evidence", value: evidenceTime(clip.startMs) + " – " + evidenceTime(clip.endMs))
                    Toggle("Full call", isOn: $fullCall)
                        .onChange(of: fullCall) { _, _ in
                            player.stop()
                            player.position = Double(max(0, clip.startMs - 3000))
                        }
                }
                VStack {
                    Slider(value: Binding(get: { min(Double(end), max(Double(start), player.position)) }, set: {
                        player.stop()
                        player.position = $0
                    }), in: Double(start)...Double(end))
                    .accessibilityLabel("Position in call")
                    .accessibilityValue(audioTime(Int(player.position)))
                    HStack {
                        Text(audioTime(Int(player.position)))
                        Spacer()
                        Text(audioTime(end))
                    }.font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
                HStack {
                    Button { jump(-10_000) } label: {
                        Label("Back 10 seconds", systemImage: "gobackward.10")
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    Spacer()
                    Button {
                        if player.loading || player.playing { player.stop() }
                        else {
                            if Int(player.position) >= end { player.position = Double(start) }
                            play()
                        }
                    } label: {
                        ActionProgressLabel(title: player.playing ? "Pause" : "Play",
                                            systemImage: player.playing ? "pause.fill" : "play.fill",
                                            isBusy: player.loading, busyTitle: "Loading…")
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityHint(player.loading ? "Cancel loading" : "")
                    Spacer()
                    Button { jump(10_000) } label: {
                        Label("Forward 10 seconds", systemImage: "goforward.10")
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                }
                .buttonStyle(.plain)
                .foregroundStyle(.primary)
                if let error = player.error { InlineErrorMessage(message: error) }
            }
            if !visibleEvents.isEmpty {
                Section("Approximate timing") {
                    ForEach(Array(visibleEvents.enumerated()), id: \.offset) { _, event in
                        Button {
                            player.stop()
                            player.position = Double(max(start, event.atMs - 1500))
                        } label: {
                            LabeledContent(event.label, value: audioTime(event.atMs))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .navigationTitle("Call \(stream.call)")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if !stream.hasTutor { track = "learner" }
            if !stream.hasLearner { track = "tutor" }
            if player.position < Double(start) { player.position = Double(start) }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in player.stop() }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { note in
            if (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                player.stop()
            }
        }
        .onChange(of: phase) { _, phase in if phase != .active { player.stop() } }
        .onDisappear { player.stop() }
    }

    private func jump(_ offset: Int) {
        let resume = player.playing
        player.stop()
        player.position = min(Double(end), max(Double(start), player.position + Double(offset)))
        if resume { play() }
    }

    private func play() {
        guard phase == .active else { return }
        player.play(client: library.client, path: path + "/audio/" + stream.id.uuidString.lowercased(), track: track, end: end)
    }
}
