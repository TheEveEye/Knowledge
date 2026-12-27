import Foundation
import ImageIO
import Observation
import UniformTypeIdentifiers

/// One optional supplement to an audio review. Live sharing by itself never enables it.
/// Only settled notebook renders enter this object, never Pencil data or a screen capture.
@MainActor @Observable final class TutorNotebookReview {
    private struct Page {
        let sessionID: UUID
        let streamID: UUID
        let question: Int
        let elapsed: Int
        let jpeg: Data

        var json: CloudJSON {
            .object(["sessionID": .string(sessionID.uuidString.lowercased()),
                     "streamID": .string(streamID.uuidString.lowercased()),
                     "questionVersion": .number(question), "elapsedMs": .number(elapsed),
                     "jpeg": .string(jpeg.base64EncodedString())])
        }
    }

    private var recordingID: UUID?
    @ObservationIgnored private var pages: [Page] = []
    @ObservationIgnored private var encoding: Task<Void, Never>?
    @ObservationIgnored private var upload: Task<Void, Never>?

    static func availableID(for lesson: TutorSession) -> UUID? {
        guard !lesson.finished, !lesson.outdated, !lesson.restricted, let review = lesson.audioReview,
              review.retainsAudio == false, review.notebookReview == true, !review.problem else { return nil }
        return review.recordingID
    }

    func isEnabled(for id: UUID?) -> Bool { id != nil && recordingID == id }

    func setEnabled(_ enabled: Bool, recordingID id: UUID) {
        if enabled, isEnabled(for: id) { return }
        clear()
        if enabled { recordingID = id }
    }

    func clear() {
        recordingID = nil
        encoding?.cancel()
        encoding = nil
        upload?.cancel()
        upload = nil
        pages.removeAll()
    }

    func offer(_ image: CGImage, lesson: TutorSession, streamID: UUID, elapsedMs: Int?,
               stillSharing: @escaping @MainActor () -> Bool) {
        encoding?.cancel()
        guard let id = Self.availableID(for: lesson), isEnabled(for: id), stillSharing(),
              !lesson.exerciseRetired, lesson.notebookPage?.setup == nil,
              lesson.liveTaskPending != true, lesson.pendingTransitionID == nil,
              let question = lesson.liveQuestion?.version ?? lesson.current?.version, question > 0,
              let elapsedMs, (0...1_200_000).contains(elapsedMs) else { return }
        let sessionID = lesson.id
        encoding = Task { [weak self] in
            guard let data = await Self.compress(image), !Task.isCancelled,
                  let self, self.isEnabled(for: id), stillSharing() else { return }
            let page = Page(sessionID: sessionID, streamID: streamID, question: question, elapsed: elapsedMs, jpeg: data)
            self.collect(page)
        }
    }

    // Keep distinct steps across questions. While a learner is writing quickly,
    // replace the last partial step with the more complete page.
    private func collect(_ page: Page) {
        if let last = pages.last, last.streamID == page.streamID {
            guard page.elapsed >= last.elapsed, last.jpeg != page.jpeg else { return }
            if last.sessionID == page.sessionID, last.question == page.question, page.elapsed - last.elapsed < 4_000 {
                pages.removeLast()
            }
        }
        pages.append(page)
        if pages.count > 6 {
            let repeated = pages.indices.dropLast().first { i in
                pages[i].sessionID == pages[i + 1].sessionID && pages[i].question == pages[i + 1].question
            }
            pages.remove(at: repeated ?? 0)
        }
    }

    @concurrent nonisolated private static func compress(_ image: CGImage) async -> Data? {
        guard image.width <= 1_600, image.height <= 1_600 else { return nil }
        for quality in [0.8, 0.55] {
            let data = NSMutableData()
            guard !Task.isCancelled,
                  let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
            CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            if CGImageDestinationFinalize(output), data.length <= 110 * 1_024 { return data as Data }
        }
        return nil
    }

    // Never use the mutation/outbox path for images. Stage once in the same
    // temporary capture as the audio. Unavailable or slow uploads are optional.
    func finish(client: CloudClient, lesson: TutorSession, operationID: UUID) async {
        guard let id = Self.availableID(for: lesson), isEnabled(for: id), !pages.isEmpty,
              !Task.isCancelled else { clear(); return }
        let body: CloudJSON = .object(["recordingID": .string(id.uuidString.lowercased()),
                                      "operationID": .string(operationID.uuidString.lowercased()),
                                      "expectedVersion": .number(lesson.version),
                                      "consent": .string("shared-notebook-review-v1"),
                                      "pages": .array(pages.map(\.json))])
        clear()
        let path = "/api/v1/tutor/sessions/" + lesson.id.uuidString.lowercased() + "/audio-review/notebook"
        let send = Task {
            _ = try? await client.json(path, method: "POST", body: body, timeout: 2)
        }
        upload = send
        let deadline = Task {
            try await Task.sleep(for: .seconds(2))
            send.cancel()
        }
        await withTaskCancellationHandler { await send.value } onCancel: { send.cancel() }
        deadline.cancel()
        if upload == send { upload = nil }
    }
}
