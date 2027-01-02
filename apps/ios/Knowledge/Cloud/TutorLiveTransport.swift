import AVFAudio
import CoreGraphics
import Foundation
import UIKit
@preconcurrency import WebRTC

/// One local offer for one explicit voice tap. Only empty sender slots and
/// the data channel are created here. No microphone, audio session, remote
/// description or authenticated request belongs to this preparation.
@MainActor final class TutorLivePreparation {
    fileprivate struct Slots {
        let peer: RTCPeerConnection
        let channel: RTCDataChannel
        let audio: RTCRtpTransceiver
        let board: RTCRtpTransceiver
    }

    let startedAt: ContinuousClock.Instant
    let channelID: Int?
    private enum State { case available, claimed, closed }
    private var state = State.available
    private var slots: Slots?
    private var local: Task<Void, Error>?
    private var expiry: Task<Void, Never>?
    private var backgroundObserver: NotificationCenter.ObservationToken?

    fileprivate init(channelID: Int?, startedAt: ContinuousClock.Instant) {
        self.channelID = channelID
        self.startedAt = startedAt
        guard UIApplication.shared.applicationState == .active else { state = .closed; return }
        backgroundObserver = NotificationCenter.default.addObserver(for: UIApplication.DidEnterBackgroundMessage.self) { [weak self] _ in
            self?.cancel()
        }
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        if TutorRehearsalEvents.offer != nil { return }
        #endif
        // A first permission request belongs to the actual call screen.
        guard AVAudioApplication.shared.recordPermission == .granted else { return }
        gatherIfNeeded()
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(15)) } catch { return }
            guard let self, state == .available else { return }
            // A long-running lesson launch should use fresh local addresses.
            discardSlots()
        }
    }

    isolated deinit { close() }

    fileprivate func gatherIfNeeded() {
        guard state != .closed, local == nil else { return }
        local = Task { [weak self] in
            // Let the launch request and the button's feedback start first.
            await Task.yield()
            try Task.checkCancellation()
            guard let peer = try self?.makePeer() else { throw CancellationError() }
            try await TutorLiveTransport.applyDescription(on: peer)
            try Task.checkCancellation()
        }
    }

    private func makePeer() throws -> RTCPeerConnection {
        guard state != .closed, UIApplication.shared.applicationState != .background else { throw CancellationError() }
        let configuration = RTCConfiguration()
        configuration.sdpSemantics = .unifiedPlan
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let peer = TutorLiveTransport.factory.peerConnection(with: configuration, constraints: constraints, delegate: nil)
        else { throw URLError(.cannotConnectToHost) }
        let voice = RTCRtpTransceiverInit()
        voice.direction = .sendRecv
        voice.streamIds = ["tutor"]
        // H.264 must be in the first SDP even when video is never shared.
        let visual = RTCRtpTransceiverInit()
        visual.direction = .sendOnly
        visual.streamIds = ["tutor"]
        // Establish the event channel on both ends before the offer. This
        // avoids a second in-band negotiation after the transport connects.
        let events = RTCDataChannelConfiguration()
        if let channelID {
            events.isNegotiated = true
            events.channelId = Int32(channelID)
        }
        guard let audio = peer.addTransceiver(of: .audio, init: voice),
              let board = peer.addTransceiver(of: .video, init: visual),
              let channel = peer.dataChannel(forLabel: "oai-events", configuration: events),
              channel.isNegotiated == events.isNegotiated,
              !events.isNegotiated || channel.channelId == events.channelId else {
            peer.close()
            throw URLError(.cannotConnectToHost)
        }
        audio.receiver.track?.isEnabled = false
        slots = Slots(peer: peer, channel: channel, audio: audio, board: board)
        return peer
    }

    /// Claim synchronously. A disappearing start screen can cancel its
    /// own pending work without tearing down the call it handed off.
    fileprivate func claim() -> Bool {
        guard state == .available else { return false }
        state = .claimed
        expiry?.cancel()
        expiry = nil
        backgroundObserver = nil
        return true
    }

    fileprivate func take() async throws -> Slots {
        guard state == .claimed, let local else { throw CancellationError() }
        try await local.value
        try Task.checkCancellation()
        guard state == .claimed, let slots else { throw CancellationError() }
        self.slots = nil
        self.local = nil
        state = .closed
        return slots
    }

    func cancel() {
        if state == .available { close() }
    }

    fileprivate func close() {
        state = .closed
        expiry?.cancel()
        expiry = nil
        backgroundObserver = nil
        discardSlots()
    }

    private func discardSlots() {
        local?.cancel()
        local = nil
        slots?.channel.close()
        slots?.peer.close()
        slots = nil
    }
}

/// One Live session per instance. Knowledge's authenticated client exchanges
/// the complete offer for the answer. Only the server creates the session.
@MainActor final class TutorLiveTransport: NSObject {
    fileprivate static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        return RTCPeerConnectionFactory(encoderFactory: RTCVideoEncoderFactoryH264(),
                                        decoderFactory: RTCVideoDecoderFactoryH264(), audioDevice: TutorRehearsalAudio())
        #else
        return RTCPeerConnectionFactory(encoderFactory: RTCVideoEncoderFactoryH264(),
                                        decoderFactory: RTCVideoDecoderFactoryH264())
        #endif
    }()

    private enum Phase { case idle, connecting, active, closing, closed }
    private let connect: @MainActor (String) async throws -> String
    private let receive: @MainActor (String, CloudJSON) -> Void
    private var phase = Phase.idle
    private var peer: RTCPeerConnection?
    private var channel: RTCDataChannel?
    #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
    private var rehearsal: TutorRehearsalEvents?
    #endif
    private var audio: RTCRtpTransceiver?
    private var board: RTCRtpTransceiver?
    private var video: TutorLiveVideo?
    private var muted = false
    private let audioSession = VoiceAudioSession()
    private var audioRunning = false
    // The idle timer belongs to the application, not to an individual scene.
    // A previous connection can still be draining when its successor starts.
    private static var awakeCalls = Set<ObjectIdentifier>()
    private static var restoreIdleTimer = false
    private var audioReadiness: Task<Void, Never>?
    private var deactivationObserver: NotificationCenter.ObservationToken?
    private var interruptionObserver: (any NSObjectProtocol)?
    private var backgroundObserver: NotificationCenter.ObservationToken?
    private var preparation: TutorLivePreparation?
    private var iceWaiter: CheckedContinuation<Void, Error>?
    private var iceDeadline: Task<Void, Never>?
    private var firstAudio: Task<Void, Never>?
    private var firstAudioStart: ContinuousClock.Instant?
    private var startedAt = ContinuousClock.now
    private var setupStep = "audio session activation"
    private var lastEventAt: ContinuousClock.Instant?
    private var outageAt: ContinuousClock.Instant?
    private var peerReady = false
    private var observedIncoming = false
    private var observedOutgoing = false
    private var observedSamples = false
    var shouldMeasureFirstAudio: (@MainActor () -> Bool)?
    private var connection: Task<Void, Never>?
    private var deadline: Task<Void, Never>?
    private var disconnected: Task<Void, Never>?
    private var lastReceiverRead: ContinuousClock.Instant?
    private var lastClosingRead: ContinuousClock.Instant?
    private var receiverEpoch = UUID()
    private struct ReceiverRead {
        let continuation: CheckedContinuation<InboundAudio?, Never>
        let timeout: Task<Void, Never>
    }
    private var receiverReads: [UUID: ReceiverRead] = [:]

    init(connect: @escaping @MainActor (String) async throws -> String,
         receive: @escaping @MainActor (String, CloudJSON) -> Void) {
        self.connect = connect
        self.receive = receive
    }

    isolated deinit { finish() }

    static let eventChannelID = 4
    static func prepare(negotiated: Bool = true, startedAt: ContinuousClock.Instant) -> TutorLivePreparation {
        TutorLivePreparation(channelID: negotiated ? eventChannelID : nil, startedAt: startedAt)
    }

    func start(preparation pending: TutorLivePreparation) {
        guard phase == .idle else { return }
        phase = .connecting
        startedAt = pending.startedAt
        backgroundObserver = NotificationCenter.default.addObserver(for: UIApplication.DidEnterBackgroundMessage.self) { [weak self] _ in
            self?.enteredBackground()
        }
        guard UIApplication.shared.applicationState == .active else { enteredBackground(); return }
        guard pending.claim() else {
            fail("Voice setup ended. Start voice again to connect.", cause: "Local preparation expired")
            return
        }
        self.preparation = pending
        connection = Task { [weak self] in
            guard !Task.isCancelled, self?.phase == .connecting else { return }
            #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
            guard let self, !Task.isCancelled, phase == .connecting else { return }
            #else
            let allowed: Bool
            switch AVAudioApplication.shared.recordPermission {
            case .granted: allowed = true
            case .denied: allowed = false
            case .undetermined:
                self?.diagnostic("Waiting for microphone permission")
                allowed = await AVAudioApplication.requestRecordPermission()
            @unknown default: allowed = false
            }
            guard let self, !Task.isCancelled, phase == .connecting else { return }
            guard UIApplication.shared.applicationState != .background else { enteredBackground(); return }
            guard allowed else {
                fail("Allow microphone access for Knowledge in Settings to use Tutor.", cause: "Microphone permission denied")
                return
            }
            #endif
            deadline = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                guard let self, !Task.isCancelled,
                      phase == .connecting || (phase == .active && !audioRunning) else { return }
                fail("Tutor took too long to connect. Try again.", cause: "Timeout waiting for " + setupStep)
            }
            do {
                #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
                if let offer = TutorRehearsalEvents.offer {
                    pending.close()
                    preparation = nil
                    setupStep = "local transcript handshake"
                    guard try await connect(offer) == offer else { throw URLError(.badServerResponse) }
                    try Task.checkCancellation()
                    guard phase == .connecting else { return }
                    rehearsal = try TutorRehearsalEvents(receive: { [weak self] data in self?.received(data) },
                        failed: { [weak self] in self?.closed("Local transcript connection lost") })
                    return
                }
                pending.gatherIfNeeded()
                #else
                observeAudioInterruptions()
                // First permission or an expired launch can leave us without
                // an offer. Gather empty sender slots during audio setup too.
                // Only negotiate after activation, with the original consent.
                pending.gatherIfNeeded()
                diagnostic("Activating voice audio session")
                try await audioSession.activate()
                guard phase == .connecting else { return }
                guard UIApplication.shared.applicationState != .background else { enteredBackground(); return }
                RTCAudioSession.sharedInstance().add(self)
                diagnostic("Audio session configured")
                #endif
                try await negotiate(pending)
            } catch {
                guard !Task.isCancelled else { return }
                let timedOut = (error as? URLError)?.code == .timedOut
                // Never include NSError details, URLs or server text in the log.
                fail((error as? CloudFailure)?.message ?? "Couldn’t connect to GPT-Live-1.2. Try again.",
                     cause: (timedOut ? "Timeout waiting for " : "Failed during ") + setupStep)
            }
        }
    }

    func setMuted(_ muted: Bool) {
        if self.muted != muted { receiverEpoch = UUID() }
        self.muted = muted
        // Live listens during its own speech so the learner can interrupt.
        audio?.sender.track?.isEnabled = phase == .active && !muted
    }

    private func keepAwake(_ enabled: Bool) {
        let id = ObjectIdentifier(self)
        if enabled {
            guard Self.awakeCalls.insert(id).inserted, Self.awakeCalls.count == 1 else { return }
            Self.restoreIdleTimer = !UIApplication.shared.isIdleTimerDisabled
            if Self.restoreIdleTimer { UIApplication.shared.isIdleTimerDisabled = true }
        } else if Self.awakeCalls.remove(id) != nil, Self.awakeCalls.isEmpty {
            if Self.restoreIdleTimer { UIApplication.shared.isIdleTimerDisabled = false }
            Self.restoreIdleTimer = false
        }
    }

    private func audioStarted(_ label: String) {
        guard phase == .connecting || phase == .active, audioSession.active, !audioRunning else { return }
        audioRunning = true
        audioReadiness?.cancel()
        audioReadiness = nil
        diagnostic(label)
        if phase == .active { deadline?.cancel(); deadline = nil }
    }

    // RTCAudioSession is shared. On a quick reconnect its audio unit can
    // already be running, so a new delegate may never receive a start event.
    // Verify THIS peer's media independently of optional diagnostic capture.
    // The data channel, incoming silence or a transcript alone cannot do it.
    private func checkAudioStartup() {
        guard !audioRunning, phase == .active else { return }
        audioReadiness = Task { [weak self] in
            var delay = Duration.milliseconds(500)
            while !Task.isCancelled {
                do { try await Task.sleep(for: delay) } catch { return }
                guard let self, phase == .active, !audioRunning else { return }
                delay = min(delay * 2, .seconds(4))
                inspectStartupMedia()
            }
        }
    }

    // Keep the full RTC report on its callback queue. A peer torn down
    // during the read need not call back to let our task finish.
    private func inspectStartupMedia() {
        guard let peer, peer.connectionState == .connected, disconnected == nil else { return }
        let epoch = receiverEpoch
        peer.statistics { @Sendable [weak self] report in
            guard let inbound = InboundAudio(report.statistics, epoch: epoch),
                  inbound.hasPackets, inbound.hasSamples else { return }
            let sending = Self.hasSentAudio(report.statistics)
            Task { @MainActor [weak self] in
                guard let self, phase == .active, !audioRunning, receiverEpoch == epoch,
                      disconnected == nil, self.peer?.connectionState == .connected,
                      audio?.receiver.track?.isEnabled == true, muted || sending else { return }
                #if !TUTOR_REHEARSAL || !DEBUG || !targetEnvironment(simulator)
                let session = RTCAudioSession.sharedInstance()
                guard session.isActive, session.isAudioEnabled else { return }
                #endif
                audioStarted("WebRTC audio startup confirmed from active media")
            }
        }
    }

    nonisolated private static func hasSentAudio(_ statistics: [String: RTCStatistics]) -> Bool {
        statistics.values.contains { stat in
            stat.type == "outbound-rtp" && stat.values["kind"] as? String == "audio" &&
                ((stat.values["packetsSent"] as? NSNumber)?.int64Value ?? 0) > 0
        }
    }

    /// Counters for the incoming audio stream. The report and its other
    /// fields stay on the WebRTC callback queue. The key is used only to
    /// reject comparisons across a stream replacement.
    nonisolated struct InboundAudio: Sendable {
        private let epoch: UUID
        private let key: String
        private let at = ContinuousClock.now
        private let packets: Int64?
        private let energy: Double?
        private let duration: Double?
        private let emitted: Int64?
        private let concealed: Int64?
        private let silent: Int64?
        private let lost: Int64?
        private let discarded: Int64?

        fileprivate init?(_ statistics: [String: RTCStatistics], epoch: UUID) {
            let incoming = statistics.filter {
                $0.value.type == "inbound-rtp" && $0.value.values["kind"] as? String == "audio"
            }
            guard incoming.count == 1, let (id, stat) = incoming.first else { return nil }
            let counters = stat.values
            self.epoch = epoch
            key = id
            packets = (counters["packetsReceived"] as? NSNumber)?.int64Value
            energy = (counters["totalAudioEnergy"] as? NSNumber)?.doubleValue
            duration = (counters["totalSamplesDuration"] as? NSNumber)?.doubleValue
            emitted = (counters["jitterBufferEmittedCount"] as? NSNumber)?.int64Value
            concealed = (counters["concealedSamples"] as? NSNumber)?.int64Value
            silent = (counters["silentConcealedSamples"] as? NSNumber)?.int64Value
            lost = (counters["packetsLost"] as? NSNumber)?.int64Value
            discarded = (counters["packetsDiscarded"] as? NSNumber)?.int64Value
            guard packets != nil || energy != nil else { return nil }
        }

        fileprivate var hasEnergy: Bool {
            guard let energy else { return false }
            return energy.isFinite && energy > 0
        }

        fileprivate var hasPackets: Bool { (packets ?? 0) > 0 }
        fileprivate var hasSamples: Bool { (emitted ?? 0) > 0 }

        var meterSample: TutorVoiceActivity.Sample? {
            guard let energy, let duration else { return nil }
            return .init(epoch: epoch, stream: key, energy: energy, duration: duration, at: at)
        }

        /// A local guard against cutting off a confirmed closing reply.
        /// RMS uses the interval between two inbound RTP reports. Silence
        /// alone never identifies an ending or confirms speaker playback.
        func isQuiet(since first: Self) -> Bool? {
            let seconds = first.at.duration(to: at) / .seconds(1)
            guard epoch == first.epoch, key == first.key, (0.75...3).contains(seconds),
                  let packets, let earlierPackets = first.packets, earlierPackets >= 0, packets > earlierPackets,
                  let energy, let earlierEnergy = first.energy, earlierEnergy > 0, energy.isFinite, energy >= earlierEnergy,
                  let duration, let earlierDuration = first.duration, earlierDuration >= 0, duration.isFinite else { return nil }
            let span = duration - earlierDuration
            guard span >= 0.75, span >= seconds * 0.8, span <= seconds * 1.2 else { return nil }
            // A stalled jitter buffer or missing packets cannot establish
            // that speech finished. Opus DTX can also synthesize comfort
            // noise. Allow only explicitly silent samples with no new loss.
            if let emitted, let prior = first.emitted, emitted <= prior { return nil }
            guard lost == first.lost, discarded == first.discarded else { return nil }
            if concealed != first.concealed {
                guard let concealed, let prior = first.concealed, prior >= 0, concealed > prior,
                      let silent, let oldSilent = first.silent, oldSilent >= 0, silent > oldSilent,
                      silent - oldSilent == concealed - prior, lost != nil, discarded != nil else { return nil }
            }
            return (energy - earlierEnergy) / span <= 1e-7 // −70 dBFS
        }

        func change(since first: Self) -> String? {
            let seconds = first.at.duration(to: at) / .seconds(1)
            guard epoch == first.epoch, key == first.key, (2...6).contains(seconds) else { return nil }
            var changes: [String] = []
            if let packets, let prior = first.packets {
                guard prior >= 0, packets >= prior else { return nil }
                changes.append("\(packets - prior) packets")
            }
            if let energy, let prior = first.energy {
                guard prior >= 0, energy.isFinite, energy >= prior else { return nil }
                if energy > prior, let duration, let previous = first.duration,
                   previous >= 0, duration.isFinite, duration > previous {
                    // Report the level of the received samples, never a
                    // claim that speech played or the learner heard it.
                    let level = 10 * log10((energy - prior) / (duration - previous))
                    if level.isFinite {
                        changes.append("\(level.formatted(.number.precision(.fractionLength(0)))) dBFS RMS")
                    }
                } else {
                    changes.append(energy > prior ? "energy increased" : "energy unchanged")
                }
            }
            if let emitted, let prior = first.emitted, prior >= 0, emitted >= prior {
                changes.append("\(emitted - prior) samples released")
            }
            if let lost, let prior = first.lost, prior >= 0, lost >= prior {
                changes.append("\(lost - prior) packets lost")
            }
            if let discarded, let prior = first.discarded, prior >= 0, discarded >= prior {
                changes.append("\(discarded - prior) discarded")
            }
            guard !changes.isEmpty else { return nil }
            return "Incoming WebRTC audio over \(seconds.formatted(.number.precision(.fractionLength(1)))) s · "
                + changes.joined(separator: " · ")
        }
    }

    // The WebRTC callback can disappear with its receiver. Completion,
    // cancellation, timeout and peer teardown race for one main-actor slot.
    private func completeReceiverRead(_ id: UUID, _ value: InboundAudio?) {
        guard let read = receiverReads.removeValue(forKey: id) else { return }
        read.timeout.cancel()
        read.continuation.resume(returning: value)
    }

    enum AudioRead { case diagnostic, closing, meter }

    func inboundAudio(_ purpose: AudioRead = .diagnostic) async -> InboundAudio? {
        // Mute stops the learner's microphone only. The speaker still
        // plays Tutor, and its meter never takes a closing or diagnostic slot.
        guard !Task.isCancelled, phase == .active, !muted || purpose == .meter,
              disconnected == nil, let peer, let audio else { return nil }
        if purpose == .closing && (!audioRunning || peer.connectionState != .connected) { return nil }
        let now = ContinuousClock.now
        if purpose != .meter {
            if let previous = purpose == .closing ? lastClosingRead : lastReceiverRead, now - previous < .milliseconds(750) { return nil }
            if purpose == .closing { lastClosingRead = now } else { lastReceiverRead = now }
        }
        let epoch = receiverEpoch, id = UUID()
        let result: InboundAudio? = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                guard !Task.isCancelled, phase == .active, receiverEpoch == epoch else {
                    continuation.resume(returning: nil)
                    return
                }
                let timeout = Task { [weak self] in
                    do { try await Task.sleep(for: .seconds(1)) } catch { return }
                    self?.completeReceiverRead(id, nil)
                }
                receiverReads[id] = ReceiverRead(continuation: continuation, timeout: timeout)
                peer.statistics(for: audio.receiver) { @Sendable [weak self] report in
                    let value = InboundAudio(report.statistics, epoch: epoch)
                    Task { @MainActor [weak self] in self?.completeReceiverRead(id, value) }
                }
            }
        } onCancel: { [weak self] in
            Task { @MainActor [weak self] in self?.completeReceiverRead(id, nil) }
        }
        guard !Task.isCancelled, phase == .active, !muted || purpose == .meter,
              disconnected == nil, receiverEpoch == epoch else { return nil }
        if purpose == .closing && (!audioRunning || peer.connectionState != .connected) { return nil }
        return result
    }

    private var elapsedMS: Int { Int(startedAt.duration(to: .now) / .milliseconds(1)) }

    // All labels are local descriptions. No session identifiers, network
    // addresses, app data or provider-supplied explanations are recorded.
    private func diagnostic(_ label: String) {
        guard phase == .active || phase == .connecting, shouldMeasureFirstAudio?() == true else { return }
        receive("transport.diagnostic", .object(["message": .string("\(label) · \(elapsedMS) ms since voice tap.")]))
    }

    private func endMessage(_ cause: String) -> String {
        var details = [cause, "\(elapsedMS) ms since voice tap"]
        if let lastEventAt {
            details.append("\(Int(lastEventAt.duration(to: .now) / .milliseconds(1))) ms since prior Live event")
        }
        if let outageAt {
            details.append("\(Int(outageAt.duration(to: .now) / .milliseconds(1))) ms disconnected")
        }
        return details.joined(separator: " · ") + "."
    }

    /// Passive startup measurements only. No PCM or raw report enters diagnostics.
    private func observeFirstAudio() {
        guard let start = firstAudioStart, phase == .active, disconnected == nil, !muted,
              let peer, shouldMeasureFirstAudio?() == true else { return }
        guard start.duration(to: .now) < .seconds(25) else {
            firstAudioStart = nil
            diagnostic("No positive incoming audio energy observed during startup")
            return
        }
        let epoch = receiverEpoch, needsSender = !observedOutgoing
        let sample: @Sendable (RTCStatisticsReport) -> Void = { [weak self] report in
            // Read only RTP counters on the WebRTC queue. This separates
            // network arrival, jitter buffer release and signal energy.
            let statistics = report.statistics
            let incoming = InboundAudio(statistics, epoch: epoch)
            let received = incoming?.hasPackets == true
            let emitted = incoming?.hasSamples == true
            let positive = incoming?.hasEnergy == true
            let sent = needsSender && Self.hasSentAudio(statistics)
            DispatchQueue.main.async { [weak self] in
                guard let self, phase == .active, disconnected == nil, receiverEpoch == epoch, !muted,
                      shouldMeasureFirstAudio?() == true else { return }
                if sent && !observedOutgoing {
                    observedOutgoing = true
                    diagnostic("First outgoing audio packets observed")
                }
                if received && !observedIncoming {
                    observedIncoming = true
                    diagnostic("First incoming audio packets observed")
                }
                if emitted && !observedSamples {
                    observedSamples = true
                    diagnostic("First audio samples released by WebRTC jitter buffer")
                }
                if positive {
                    firstAudioStart = nil
                    receive("transport.firstAudio", .object(["message": .string(
                        "First inbound audio energy observed · \(elapsedMS) ms since voice tap.")]))
                    return
                }
                firstAudio = Task { [weak self] in
                    do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
                    self?.observeFirstAudio()
                }
            }
        }
        // Once the first outbound packet is known, request only the audio
        // receiver's stats instead of bridging the full report on every tick.
        if !needsSender, let audio {
            peer.statistics(for: audio.receiver) { @Sendable report in sample(report) }
        } else {
            peer.statistics { @Sendable report in sample(report) }
        }
    }

    func setSharing(_ enabled: Bool) {
        guard phase != .closing, phase != .closed else { return }
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        if let rehearsal, TutorRehearsalEvents.interactive {
            rehearsal.setPageSharing(enabled)
            return
        }
        #endif
        guard enabled else {
            video?.stop()
            video = nil
            return
        }
        guard phase == .active, video == nil else { return }
        guard let peer, let board,
              let stream = TutorLiveVideo(factory: Self.factory, peer: peer, transceiver: board,
                                          outbound: { [weak self] in self?.receive("transport.videoOutbound", .object([:])) },
                                          failed: { [weak self] in self?.videoFailed() })
        else { videoFailed(); return }
        video = stream
    }

    func submitFrame(_ image: CGImage) {
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        if let rehearsal, TutorRehearsalEvents.interactive {
            guard phase == .active else { return }
            do {
                try rehearsal.publishPage(image)
                receive("transport.videoOutbound", .object([:]))
            } catch { videoFailed() }
            return
        }
        #endif
        video?.submit(image)
    }

    @discardableResult func send(_ event: CloudJSON) -> Bool {
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        if let rehearsal { return phase == .active && rehearsal.send(event) }
        #endif
        guard phase == .active, let channel, channel.readyState == .open,
              channel.bufferedAmount < 1_000_000, let data = try? JSONEncoder().encode(event) else { return false }
        return channel.sendData(RTCDataBuffer(data: data, isBinary: false))
    }

    func stop(immediately: Bool = false) {
        guard phase != .closed else { return }
        if phase == .closing {
            if immediately { finish() }
            return
        }
        let draining = send(.object(["type": .string("session.close")]))
        phase = .closing
        // A revoked reading cannot keep a peer alive for the close receipt.
        guard draining, !immediately else { finish(); return }
        releaseMedia()
        // The view can release its transport immediately. Retain only until
        // session.closed or this deadline, without forwarding late events.
        deadline = Task { [self] in
            do { try await Task.sleep(for: .seconds(15)) } catch { return }
            finish()
        }
    }

    private func observeAudioInterruptions() {
        // A system deactivation is a privacy boundary, even if the WebRTC
        // delegate has not yet reported the interruption. Never restart a
        // microphone or a paid call when the system suggests resuming.
        guard #available(iOS 27, *) else {
            interruptionObserver = VoiceAudioSession.observeInterruptionBegan { [weak self] in
                self?.audioInterrupted()
            }
            return
        }
        deactivationObserver = NotificationCenter.default.addObserver(
            of: AVAudioSession.sharedInstance(), for: AVAudioSession.DidBecomeInactiveMessage.self
        ) { [weak self] message in
            guard case .systemInterruption = message.deactivationResult else { return }
            // Let the notification finish before tearing down the audio
            // session, which can itself post a deactivation notification.
            Task { @MainActor [weak self] in self?.audioInterrupted() }
        }
    }

    private func negotiate(_ pending: TutorLivePreparation) async throws {
        setupStep = "local WebRTC offer"
        let slots = try await pending.take()
        guard !Task.isCancelled, phase == .connecting else {
            slots.channel.close()
            slots.peer.close()
            throw CancellationError()
        }
        let peer = slots.peer, audio = slots.audio
        self.peer = peer
        self.audio = audio
        channel = slots.channel
        board = slots.board
        preparation = nil
        peer.delegate = self
        slots.channel.delegate = self
        diagnostic("Local offer adopted")
        // The delegate may have attached after gathering completed. Read
        // current state as well as future callbacks, never send partial SDP.
        setupStep = "local ICE gathering"
        try await waitForCandidates()
        try Task.checkCancellation()
        diagnostic("Local ICE candidates ready")
        setupStep = "local media negotiation"
        guard phase == .connecting, UIApplication.shared.applicationState != .background,
              peer.connectionState != .failed, peer.connectionState != .closed,
              peer.iceGatheringState == .complete, let offer = peer.localDescription?.sdp,
              offer.contains("m=audio "), offer.contains("m=video "),
              offer.localizedCaseInsensitiveContains("H264/90000") else {
            throw URLError(.cannotConnectToHost)
        }
        // The microphone joins the reserved sender only after the learner
        // has permission and an active lesson. Keep it disabled until the
        // provider confirms session.started and the exact model.
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let mic = Self.factory.audioTrack(with: Self.factory.audioSource(with: constraints), trackId: "tutor-microphone")
        mic.isEnabled = false
        audio.sender.track = mic
        guard audio.sender.track?.trackId == mic.trackId else { throw URLError(.cannotConnectToHost) }
        receive("transport.prepared", .object(["message": .string("Local WebRTC offer ready · \(elapsedMS) ms since voice tap.")]))
        try Task.checkCancellation()
        setupStep = "server voice handshake"
        let answer = try await connect(offer)
        try Task.checkCancellation()
        setupStep = "remote WebRTC answer"
        try await Self.applyDescription(on: peer, answer: answer)
        try Task.checkCancellation()
        diagnostic("Remote WebRTC answer installed")
        var direction = RTCRtpTransceiverDirection.inactive
        guard audio.currentDirection(&direction), direction == .sendRecv, audio.receiver.track is RTCAudioTrack
        else { throw URLError(.cannotDecodeContentData) }
        if phase == .connecting { setupStep = "Live readiness" }
    }

    private func waitForCandidates() async throws {
        guard peer?.iceGatheringState != .complete else { return }
        try await withCheckedThrowingContinuation { (waiter: CheckedContinuation<Void, Error>) in
            iceWaiter = waiter
            iceDeadline = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(10)) } catch { return }
                self?.finishGathering(.failure(URLError(.timedOut)))
            }
            if peer?.iceGatheringState == .complete { finishGathering(.success(())) }
        }
    }

    private func finishGathering(_ result: Result<Void, Error>) {
        let waiter = iceWaiter
        iceWaiter = nil
        iceDeadline?.cancel()
        iceDeadline = nil
        waiter?.resume(with: result)
    }

    // Let Unified Plan generate the local offer from the two transceivers.
    // SDK completions can run on a WebRTC queue.
    nonisolated fileprivate static func applyDescription(on peer: RTCPeerConnection, answer: String? = nil) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
            let complete: @Sendable (Error?) -> Void = { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
            if let answer {
                peer.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: answer), completionHandler: complete)
            } else {
                let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
                peer.offer(for: constraints) { offer, error in
                    if let error { complete(error) }
                    else if let offer { peer.setLocalDescription(offer, completionHandler: complete) }
                    else { complete(URLError(.cannotConnectToHost)) }
                }
            }
        }
    }

    private func received(_ data: Data) {
        guard phase != .closed else { return }
        guard data.count <= 1_000_000, let event = try? JSONDecoder().decode(CloudJSON.self, from: data),
              let type = event["type"]?.string, !type.isEmpty else {
            fail("Tutor returned an unreadable event. Try again.", cause: "Unreadable Live event")
            return
        }
        // The transport.* namespace carries only local events. Never
        // interpret a remote payload as a device diagnostic or user alert.
        guard !type.hasPrefix("transport.") else { return }
        if phase == .closing {
            if type == "session.closed" { finish() }
            return
        }
        switch type {
        case "session.started":
            guard phase == .connecting else { return }
            // The server can now accept session.close even if its reported
            // model disqualifies this session. Keep all media gated until then.
            phase = .active
            guard UIApplication.shared.applicationState != .background else { enteredBackground(); return }
            let model = event.value("session")["model"]
            guard model == nil || model == .string("gpt-live-1.2") else {
                fail("GPT-Live-1.2 is unavailable. Try again.", cause: "Unexpected Live model")
                return
            }
            #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
            if rehearsal != nil {
                keepAwake(true)
                deadline?.cancel()
                deadline = nil
                lastEventAt = .now
                receive(type, event)
                return
            }
            #endif
            setupStep = "audio device startup"
            if audioRunning { deadline?.cancel(); deadline = nil }
            keepAwake(true)
            setMuted(muted)
            audio?.receiver.track?.isEnabled = true
            #if !TUTOR_REHEARSAL || !DEBUG || !targetEnvironment(simulator)
            RTCAudioSession.sharedInstance().isAudioEnabled = true
            #endif
            checkAudioStartup()
            guard phase == .active else { return }
        case "session.closed":
            // The provider may include arbitrary text in its final event.
            // Forward a fixed category only, distinct from a channel failure.
            let message = endMessage("Live reported session.closed")
            finish()
            receive(type, .object(["message": .string(message)]))
            return
        default: break
        }
        lastEventAt = .now
        receive(type, event)
        if type == "session.started", phase == .active {
            firstAudioStart = .now
            observeFirstAudio()
        }
    }

    private func videoFailed() {
        guard phase == .active else { return }
        setSharing(false)
        receive("transport.videoError", .object(["message": .string("Sharing stopped. You can keep talking or try sharing again.")]))
    }

    private func changedConnection() {
        guard let peer else { return }
        if phase == .closing {
            if peer.connectionState == .closed || peer.connectionState == .failed { finish() }
            return
        }
        switch peer.connectionState {
        case .closed: closed("WebRTC peer closed")
        case .failed: fail("Tutor lost its connection. Try again.", cause: "WebRTC peer failed")
        case .disconnected where disconnected == nil:
            // The same receiver can survive a temporary loss of connectivity.
            receiverEpoch = UUID()
            firstAudio?.cancel()
            firstAudio = nil
            outageAt = .now
            diagnostic("WebRTC peer temporarily disconnected")
            disconnected = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(10)) } catch { return }
                guard let self, !Task.isCancelled, let peer = self.peer, outageAt != nil else { return }
                // A recovered connection may still have its delegate
                // callback enqueued. Inspect it before ending the call.
                if peer.connectionState == .connected || peer.connectionState == .failed || peer.connectionState == .closed {
                    changedConnection()
                } else {
                    fail("Tutor lost its connection. Try again.", cause: "WebRTC reconnection timeout")
                }
            }
        case .connected:
            disconnected?.cancel()
            disconnected = nil
            if let outageAt {
                let millis = Int(outageAt.duration(to: .now) / .milliseconds(1))
                diagnostic("WebRTC peer recovered on the same connection after \(millis) ms")
                self.outageAt = nil
                observeFirstAudio()
            } else if !peerReady {
                diagnostic("WebRTC peer connected")
            }
            peerReady = true
        default: break
        }
    }

    private func enteredBackground() {
        guard phase == .active || phase == .connecting else { return }
        let message = endMessage(UIApplication.shared.applicationState == .background
            ? "App entered the background" : "App inactive during voice setup")
        stop()
        receive("transport.closed", .object(["message": .string(message)]))
    }

    private func closed(_ cause: String) {
        guard phase != .closed else { return }
        let unexpected = phase != .closing
        let message = endMessage(cause)
        finish()
        if unexpected { receive("transport.closed", .object(["message": .string(message)])) }
    }

    private func fail(_ message: String, cause: String, audioInterruption: Bool = false) {
        guard phase == .active || phase == .connecting else { return }
        receive("transport.diagnostic", .object(["message": .string(endMessage(cause))]))
        stop()
        receive("transport.error", .object(["message": .string(message), "audioInterruption": .bool(audioInterruption)]))
    }

    private func audioInterrupted() {
        fail("Voice was interrupted by the system.", cause: "System audio interruption", audioInterruption: true)
    }

    private func releaseMedia() {
        keepAwake(false)
        audioReadiness?.cancel()
        audioReadiness = nil
        for id in Array(receiverReads.keys) { completeReceiverRead(id, nil) }
        backgroundObserver = nil
        deactivationObserver = nil
        if let interruptionObserver {
            NotificationCenter.default.removeObserver(interruptionObserver)
            self.interruptionObserver = nil
        }
        firstAudio?.cancel()
        firstAudio = nil
        firstAudioStart = nil
        shouldMeasureFirstAudio = nil
        connection?.cancel()
        connection = nil
        preparation?.close()
        preparation = nil
        finishGathering(.failure(CancellationError()))
        deadline?.cancel()
        deadline = nil
        disconnected?.cancel()
        disconnected = nil
        outageAt = nil
        video?.stop()
        video = nil
        board = nil
        audio?.sender.track?.isEnabled = false
        audio?.sender.track = nil
        audio?.receiver.track?.isEnabled = false
        audio = nil
        if audioSession.active { RTCAudioSession.sharedInstance().remove(self) }
        audioSession.release()
    }

    private func finish() {
        guard phase != .closed else { return }
        phase = .closed
        releaseMedia()
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        rehearsal?.close()
        rehearsal = nil
        #endif
        channel?.delegate = nil
        channel?.close()
        channel = nil
        peer?.delegate = nil
        peer?.close()
        peer = nil
    }
}

extension TutorLiveTransport: RTCPeerConnectionDelegate, RTCDataChannelDelegate, RTCAudioSessionDelegate {
    nonisolated func audioSessionDidStartPlayOrRecord(_ session: RTCAudioSession) {
        DispatchQueue.main.async { [weak self] in
            self?.audioStarted("WebRTC audio device started")
        }
    }

    nonisolated func audioSessionDidStopPlayOrRecord(_ session: RTCAudioSession) {
        DispatchQueue.main.async { [weak self] in
            guard let self, audioRunning else { return }
            fail("Tutor audio stopped. Check your audio device and try again.", cause: "WebRTC audio device stopped")
        }
    }

    nonisolated func audioSessionDidBeginInterruption(_ session: RTCAudioSession) {
        DispatchQueue.main.async { [weak self] in self?.audioInterrupted() }
    }

    nonisolated func audioSessionDidChangeRoute(_ session: RTCAudioSession, reason: AVAudioSession.RouteChangeReason,
                                               previousRoute: AVAudioSessionRouteDescription) {
        guard reason == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async { [weak self] in
            self?.fail("Your audio device disconnected. Check the output and try again.", cause: "Audio route disconnected")
        }
    }

    nonisolated func audioSessionMediaServerTerminated(_ session: RTCAudioSession) {
        DispatchQueue.main.async { [weak self] in
            self?.fail("Tutor audio became unavailable. Try again.", cause: "System media services terminated")
        }
    }

    nonisolated func audioSessionMediaServerReset(_ session: RTCAudioSession) {
        DispatchQueue.main.async { [weak self] in
            self?.fail("Tutor audio became unavailable. Try again.", cause: "System media services reset")
        }
    }

    nonisolated func audioSession(_ session: RTCAudioSession, audioUnitStartFailedWithError error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.fail("Tutor couldn’t start the audio device. Try again.", cause: "Audio unit startup failed")
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
        guard newState == .complete else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, phase == .connecting, peer?.iceGatheringState == .complete else { return }
            finishGathering(.success(()))
        }
    }
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        DispatchQueue.main.async { [weak self] in self?.changedConnection() }
    }

    nonisolated func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        switch dataChannel.readyState {
        case .open:
            DispatchQueue.main.async { [weak self] in self?.diagnostic("WebRTC event channel open") }
        case .closed:
            DispatchQueue.main.async { [weak self] in self?.closed("WebRTC event channel closed") }
        default: break
        }
    }

    nonisolated func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        let data = Data(buffer.data)
        DispatchQueue.main.async { [weak self] in self?.received(data) }
    }
}
