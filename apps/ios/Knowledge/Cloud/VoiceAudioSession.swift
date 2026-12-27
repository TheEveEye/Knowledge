import AVFAudio
import Foundation
import OSLog
@preconcurrency import WebRTC

/// WebRTC balances its own activation count. Keep its blocking configuration
/// calls on a serial queue and reserve the shared device before suspending.
@MainActor final class VoiceAudioSession {
    private static let queue = DispatchQueue(label: "dev.kiwiapps.Knowledge.VoiceAudio", qos: .userInitiated)
    private static var owner: VoiceAudioSession?
    private static var pendingRelease: Task<Void, Never>?
    private var activation: Task<Void, Error>?
    private(set) var active = false
    private let playbackOnly: Bool

    init(playbackOnly: Bool = false) {
        self.playbackOnly = playbackOnly
    }

    @available(iOS, obsoleted: 27)
    static func observeInterruptionBegan(_ onBegin: @escaping @MainActor @Sendable () -> Void) -> any NSObjectProtocol {
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification,
                                               object: AVAudioSession.sharedInstance(), queue: nil) { notification in
            let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard type == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor in onBegin() }
        }
    }

    func activate() async throws {
        try Task.checkCancellation()
        guard Self.owner == nil else {
            throw CloudFailure(code: "audio_in_use", message: "End your other voice session first.")
        }
        Self.owner = self
        let previous = Self.pendingRelease
        let task = Task { [playbackOnly] in
            await previous?.value
            try Task.checkCancellation()
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                Self.queue.async {
                    continuation.resume(with: Result {
                        if playbackOnly {
                            let session = AVAudioSession.sharedInstance()
                            try session.setCategory(.playback, mode: .spokenAudio)
                            try session.setActive(true)
                        } else {
                            try Self.configure()
                        }
                    })
                }
            }
        }
        activation = task
        do {
            try await task.value
            try Task.checkCancellation()
            guard Self.owner === self else { throw CancellationError() }
            active = true
        } catch {
            release()
            throw error
        }
    }

    nonisolated private static func configure() throws {
        let session = RTCAudioSession.sharedInstance()
        guard !session.useManualAudio || !session.isAudioEnabled else {
            throw CloudFailure(code: "audio_in_use", message: "End your other voice session first.")
        }
        session.lockForConfiguration()
        defer { session.unlockForConfiguration() }
        let configuration = RTCAudioSessionConfiguration()
        configuration.category = AVAudioSession.Category.playAndRecord.rawValue
        configuration.mode = AVAudioSession.Mode.voiceChat.rawValue
        configuration.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
        configuration.sampleRate = 48_000
        configuration.ioBufferDuration = 0.01
        configuration.inputNumberOfChannels = 1
        configuration.outputNumberOfChannels = 1
        RTCAudioSessionConfiguration.setWebRTC(configuration)
        try session.setConfiguration(configuration, active: true)
        session.useManualAudio = true
        session.isAudioEnabled = false
    }

    func release() {
        guard Self.owner === self, let activation else { return }
        Self.owner = nil
        self.activation = nil
        if active && !playbackOnly { RTCAudioSession.sharedInstance().isAudioEnabled = false }
        active = false
        activation.cancel()
        // A stop can arrive while WebRTC is still activating. Balance only a
        // successful activation, before the next connection takes the device.
        Self.pendingRelease = Task { [playbackOnly] in
            guard case .success = await activation.result else { return }
            Self.queue.async {
                if playbackOnly {
                    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                    return
                }
                let session = RTCAudioSession.sharedInstance()
                session.lockForConfiguration()
                defer { session.unlockForConfiguration() }
                do { try session.setActive(false) } catch {
                    Logger(subsystem: "dev.kiwiapps.Knowledge", category: "VoiceAudio").error("Couldn’t deactivate voice audio")
                }
            }
        }
    }
}
