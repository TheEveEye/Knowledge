import CoreGraphics
import CoreVideo
import Foundation
@preconcurrency import WebRTC

/// One explicit sharing interval. No camera, window or display capture is involved.
@MainActor final class TutorLiveVideo {
    private let peer: RTCPeerConnection
    private let sender: RTCRtpSender
    private let source: RTCVideoSource
    private let capturer: RTCVideoCapturer
    private let track: RTCVideoTrack
    private let failed: @MainActor () -> Void
    private let outbound: @MainActor () -> Void
    private var confirmed = false
    private var checking = false
    private var pending: CGImage?
    private var current: RTCCVPixelBuffer?
    private var conversion: Task<Void, Never>?
    private var refresh: Task<Void, Never>?
    private var lastSent = ContinuousClock.now
    private var lastBytes: UInt64 = 0
    private var stalled = false
    private var changed = false

    init?(factory: RTCPeerConnectionFactory, peer: RTCPeerConnection,
          transceiver: RTCRtpTransceiver, outbound: @escaping @MainActor () -> Void,
          failed: @escaping @MainActor () -> Void) {
        var direction = RTCRtpTransceiverDirection.inactive
        guard transceiver.currentDirection(&direction), direction == .sendOnly else { return nil }
        self.peer = peer
        self.failed = failed
        self.outbound = outbound
        sender = transceiver.sender
        source = factory.videoSource(forScreenCast: true)
        capturer = RTCVideoCapturer(delegate: source)
        track = factory.videoTrack(with: source, trackId: "tutor-board")
        sender.track = track
        guard sender.track?.isEqual(track) == true else {
            sender.track = nil
            return nil
        }

        // The workspace renders only when it changes. Repeat the last buffer at
        // low cadence so a static board is still available for Live to sample.
        refresh = Task { [weak self] in
            var ticks = 0
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
                guard let self, !Task.isCancelled else { return }
                if lastSent.duration(to: .now) >= .milliseconds(900) { publish() }
                guard peer.connectionState == .connected else { continue }
                // Allow the tenth connected sample to return before timing out.
                if ticks >= 10 && !confirmed { failed(); return }
                ticks += 1
                if current != nil && (!confirmed || ticks.isMultiple(of: 10)) { checkOutboundVideo() }
            }
        }
        // The negotiated sender is reused across boards and camera/photo
        // intervals. Old cumulative bytes cannot confirm this interval.
        checkOutboundVideo(baseline: true)
    }

    func stop() {
        refresh?.cancel()
        refresh = nil
        conversion?.cancel()
        conversion = nil
        pending = nil
        current = nil
        track.isEnabled = false
        sender.track = nil
        capturer.delegate = nil
    }

    func submit(_ image: CGImage) {
        // Bound memory to one conversion, the most recent pending image, and
        // the converted buffer. Never queue every pencil movement.
        pending = image
        guard conversion == nil else { return }
        conversion = Task { [weak self] in
            while let image = self?.pending {
                self?.pending = nil
                let buffer = await Self.convert(image)
                guard let self, !Task.isCancelled else { return }
                guard let buffer else { failed(); return }
                current = buffer
                changed = true
                publish()
            }
            self?.conversion = nil
        }
    }

    private func publish() {
        guard let current else { return }
        let frame = RTCVideoFrame(buffer: current, rotation: ._0, timeStampNs: Int64(DispatchTime.now().uptimeNanoseconds))
        source.capturer(capturer, didCapture: frame)
        lastSent = .now
    }

    private func checkOutboundVideo(baseline: Bool = false) {
        guard !checking else { return }
        checking = true
        let expectProgress = changed || stalled
        changed = false
        peer.statistics(for: sender) { @Sendable [weak self] report in
            let bytes = report.statistics.values.compactMap { stat -> UInt64? in
                let kind = stat.values["kind"] ?? stat.values["mediaType"]
                guard stat.type == "outbound-rtp", kind as? String == "video" else { return nil }
                return (stat.values["bytesSent"] as? NSNumber)?.uint64Value
            }.max() ?? 0
            DispatchQueue.main.async { [weak self] in
                guard let self, refresh != nil else { return }
                checking = false
                defer { lastBytes = bytes }
                guard !baseline, peer.connectionState == .connected, current != nil else { return }
                if !confirmed {
                    if bytes > lastBytes {
                        confirmed = true
                        outbound()
                    }
                    return
                }
                // A static board can send no new payload. Allow another sample
                // when a change coincides with the statistics snapshot.
                let noProgress = expectProgress && (bytes == 0 || bytes == lastBytes)
                if noProgress && stalled { failed(); return }
                stalled = noProgress
            }
        }
    }

    @concurrent private static func convert(_ image: CGImage) async -> sending RTCCVPixelBuffer? {
        guard !Task.isCancelled, image.width > 0, image.height > 0 else { return nil }
        let scale = min(1, 1280 / CGFloat(max(image.width, image.height)))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        // H.264 needs even dimensions. Pad fractional edges instead of
        // stretching or cropping a graph, its labels or the student's ink.
        let width = Int(ceil(size.width / 2)) * 2
        let height = Int(ceil(size.height / 2)) * 2
        let attributes = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as CFDictionary
        var buffer: CVPixelBuffer?
        guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, attributes, &buffer) == kCVReturnSuccess,
              let buffer, CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let pixels = CVPixelBufferGetBaseAddress(buffer),
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: pixels, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: space,
                                      bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)
        else { return nil }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.draw(image, in: CGRect(origin: .zero, size: size))
        return RTCCVPixelBuffer(pixelBuffer: buffer)
    }
}
