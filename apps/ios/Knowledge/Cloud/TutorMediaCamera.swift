import AVFoundation
import CoreGraphics
import CoreImage
import CoreMedia
import Dispatch
import Foundation

/// Session configuration and frame delivery run on one serial queue. In
/// particular, the blocking start/stop calls never run on the main actor.
actor TutorMediaCamera {
    private nonisolated let queue = DispatchSerialQueue(label: "dev.kiwiapps.Knowledge.TutorCamera",
                                                       qos: .userInitiated, autoreleaseFrequency: .workItem)
    nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private var generation: UUID?
    private var session: AVCaptureSession?
    private var output: AVCaptureVideoDataOutput?
    private var receiver: TutorCameraFrames?
    private var observers: [any NSObjectProtocol] = []

    func start(_ id: UUID, frames: AsyncStream<CGImage>.Continuation) -> Bool {
        guard !Task.isCancelled else { return false }
        if let generation { stop(generation) }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device) else { return false }

        let session = AVCaptureSession()
        let output = AVCaptureVideoDataOutput()
        guard configure(session, input: input, output: output), !Task.isCancelled,
              let connection = output.connection(with: .video) else { return false }

        let receiver = TutorCameraFrames(device: device, queue: queue, frames: frames)
        receiver.orient(connection)
        output.setSampleBufferDelegate(receiver, queue: queue)
        self.generation = id
        self.session = session
        self.output = output
        self.receiver = receiver
        let events = [AVCaptureSession.wasInterruptedNotification, AVCaptureSession.runtimeErrorNotification,
                      AVCaptureSession.didStopRunningNotification]
        observers = events.map { name in
            NotificationCenter.default.addObserver(forName: name, object: session, queue: nil) { @Sendable _ in
                frames.finish()
            }
        }
        session.startRunning()
        guard session.isRunning, !session.isInterrupted, !Task.isCancelled else {
            stop(id)
            return false
        }
        return true
    }

    private func configure(_ session: AVCaptureSession, input: AVCaptureDeviceInput,
                           output: AVCaptureVideoDataOutput) -> Bool {
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        // Live owns the microphone and the audio route. This capture session
        // has exactly one video input and no recording outputs.
        session.automaticallyConfiguresApplicationAudioSession = false
        guard session.canAddInput(input) else { return false }
        session.addInput(input)
        if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
        else if session.canSetSessionPreset(.medium) { session.sessionPreset = .medium }
        else { return false }
        guard session.canAddOutput(output) else { return false }
        output.alwaysDiscardsLateVideoFrames = true
        session.addOutput(output)
        return true
    }

    func stop(_ id: UUID) {
        guard generation == id else { return }
        generation = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        output?.setSampleBufferDelegate(nil, queue: nil)
        receiver?.finish()
        session?.stopRunning()
        receiver = nil
        output = nil
        session = nil
    }
}

/// Accessed only on the capture session's serial queue. Neither the camera's
/// sample buffers nor their attachments leave this queue.
private nonisolated final class TutorCameraFrames: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let rotation: AVCaptureDevice.RotationCoordinator
    private let frames: AsyncStream<CGImage>.Continuation
    private let timeout: any DispatchSourceTimer
    private var nextFrame = ContinuousClock.now

    init(device: AVCaptureDevice, queue: DispatchQueue, frames: AsyncStream<CGImage>.Continuation) {
        self.frames = frames
        rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        timeout = DispatchSource.makeTimerSource(queue: queue)
        super.init()
        // Never keep publishing a frozen camera view as if it were live.
        timeout.setEventHandler { frames.finish() }
        timeout.schedule(deadline: .now() + .seconds(8))
        timeout.activate()
    }

    func finish() {
        timeout.cancel()
        frames.finish()
    }

    @discardableResult func orient(_ connection: AVCaptureConnection) -> Bool {
        let angle = rotation.videoRotationAngleForHorizonLevelCapture
        guard connection.videoRotationAngle != angle, connection.isVideoRotationAngleSupported(angle) else { return false }
        connection.videoRotationAngle = angle
        return true
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = ContinuousClock.now
        guard now >= nextFrame, !orient(connection), let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        nextFrame = now + .milliseconds(250)
        let image = CIImage(cvPixelBuffer: pixels)
        guard let frame = context.createCGImage(image, from: image.extent) else { frames.finish(); return }
        timeout.schedule(deadline: .now() + .seconds(8))
        frames.yield(frame)
    }
}
