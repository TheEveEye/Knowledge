import AVFoundation
import CoreGraphics
import CoreTransferable
import Foundation
import ImageIO
import Observation
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// One visual source per live lesson. The preview and the frame delivered to
/// the WebRTC sender are the same oriented, downsampled pixels.
@MainActor @Observable final class TutorMedia {
    enum Source { case camera, photo }

    private(set) var source: Source?
    private(set) var preview: CGImage?
    var isLoading: Bool { source != nil && preview == nil }

    @ObservationIgnored var onFrame: (@MainActor (CGImage) -> Void)?
    @ObservationIgnored var onStop: (@MainActor (String?) -> Void)?
    @ObservationIgnored private let camera = TutorMediaCamera()
    @ObservationIgnored private var generation: UUID?
    @ObservationIgnored private var feed: Task<Void, Never>?
    @ObservationIgnored private var photo: Task<CGImage?, Error>?
    @ObservationIgnored private var background: NotificationCenter.ObservationToken?

    isolated deinit { stop() }

    func startCamera() async {
        guard let id = begin(.camera) else { return }
        let allowed: Bool
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: allowed = true
        case .notDetermined: allowed = await AVCaptureDevice.requestAccess(for: .video)
        case .restricted:
            endSharing(id, message: "Camera access is restricted on this device.")
            return
        default: allowed = false
        }
        guard generation == id else { return }
        guard !Task.isCancelled else { stop(); return }
        guard allowed else {
            endSharing(id, message: "Allow camera access for Knowledge in Settings to share your work.")
            return
        }
        let (frames, continuation) = AsyncStream<CGImage>.makeStream(bufferingPolicy: .bufferingNewest(1))
        feed = Task { [weak self, camera] in
            guard !Task.isCancelled else { return }
            guard await camera.start(id, frames: continuation) else {
                self?.endSharing(id, message: "The rear camera is unavailable. Try sharing a photo instead.")
                return
            }
            for await image in frames {
                guard !Task.isCancelled, self?.generation == id else { return }
                self?.accept(image)
            }
            self?.endSharing(id, message: "Camera sharing was interrupted. Turn it on again to resume.")
        }
    }

    func loadPhoto(_ item: PhotosPickerItem) async {
        guard let id = begin(.photo) else { return }
        let task = Task { try await Self.thumbnail(item) }
        photo = task
        let image = await withTaskCancellationHandler {
            try? await task.value
        } onCancel: { task.cancel() }
        guard generation == id else { return }
        photo = nil
        guard !Task.isCancelled else { stop(); return }
        guard let image else {
            endSharing(id, message: "Couldn’t load that photo. Try another image.")
            return
        }
        accept(image)
    }

    func stop() {
        let previous = generation
        generation = nil
        background = nil
        feed?.cancel()
        feed = nil
        photo?.cancel()
        photo = nil
        if source == .camera, let previous {
            Task { [camera] in await camera.stop(previous) }
        }
        source = nil
        preview = nil
    }

    private func begin(_ requested: Source) -> UUID? {
        guard !Task.isCancelled, UIApplication.shared.applicationState != .background else { return nil }
        stop()
        let id = UUID()
        generation = id
        source = requested
        background = NotificationCenter.default.addObserver(for: UIApplication.DidEnterBackgroundMessage.self) { [weak self] _ in
            self?.endSharing(id, message: nil)
        }
        return id
    }

    private func accept(_ image: CGImage) {
        preview = image
        onFrame?(image)
    }

    private func endSharing(_ id: UUID, message: String?) {
        guard generation == id else { return }
        // Flush pending speech while it still belongs to this visual source.
        onStop?(message)
        if generation == id { stop() }
    }

    @concurrent private static func thumbnail(_ item: PhotosPickerItem) async throws -> CGImage? {
        try Task.checkCancellation()
        guard let data = try await item.loadTransferable(type: Data.self) else { return nil }
        try Task.checkCancellation()
        let types = item.supportedContentTypes.filter { $0.conforms(to: .image) } + [.jpeg, .png, .heic, .heif]
        let options: [CFString: Any] = [
            kCGImageSourceAllowableTypes: types.map(\.identifier),
            kCGImageSourceShouldCache: false
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, options as CFDictionary) else { return nil }
        let thumbnail: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: 1280
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnail as CFDictionary)
    }
}
