import AVFAudio
import Observation

/// Voice auditions always play a bundled clip, including after a settings change.
@MainActor @Observable
final class TutorVoicePreview: NSObject, AVAudioPlayerDelegate {
    private(set) var voice: String?
    private(set) var loading = false
    private(set) var error: String?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var player: AVAudioPlayer?
    @ObservationIgnored private var session: VoiceAudioSession?
    @ObservationIgnored private var levels: [CGFloat] = []

    // Keep a short history of the actual output level for the six waveform bars.
    func waveformLevels() -> [CGFloat] {
        guard let player, player.isPlaying else { return [] }
        player.updateMeters()
        let level = CGFloat((player.averagePower(forChannel: 0) + 52) / 42)
        levels.insert(min(1, max(0, level)), at: 0)
        levels.removeLast()
        return levels
    }

    func stop() {
        task?.cancel()
        task = nil
        player?.stop()
        player = nil
        session?.release()
        session = nil
        voice = nil
        loading = false
        error = nil
    }

    func toggle(_ options: TutorVoiceOptions) {
        if voice == options.voice { stop() }
        else { play(options) }
    }

    func play(_ options: TutorVoiceOptions) {
        stop()
        guard let url = options.sampleURL else {
            error = "Voice sample unavailable."
            return
        }
        voice = options.voice
        loading = true
        let audio = VoiceAudioSession(playbackOnly: true)
        session = audio
        task = Task {
            do {
                try await audio.activate()
                try Task.checkCancellation()
                let player = try AVAudioPlayer(contentsOf: url)
                player.delegate = self
                player.isMeteringEnabled = true
                // Approximate the requested pacing locally. Live handles tone in the lesson.
                if options.speed != .normal {
                    player.enableRate = true
                    player.rate = options.speed == .slower ? 0.85 : 1.15
                }
                levels = Array(repeating: 0, count: 6)
                self.player = player
                loading = false
                if !player.play() { fail() }
            } catch {
                guard session === audio else { return }
                fail()
            }
        }
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard self.player === player else { return }
        if flag { stop() } else { fail() }
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        if self.player === player { fail() }
    }

    private func fail() {
        stop()
        error = "Couldn’t play the voice sample."
    }
}
