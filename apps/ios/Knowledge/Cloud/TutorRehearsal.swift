#if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
import SwiftUI
import PencilKit
import Combine
@preconcurrency import WebRTC

/// A loopback-only event channel for transcript and screenshot tests. The
/// normal Live admission request still supplies the lesson and signed receipt.
/// This replaces only the media peer, never the app's transcript or journal.
@MainActor final class TutorRehearsalEvents {
    static let offer = ProcessInfo.processInfo.environment["REHEARSAL_TEXT_OFFER"]
    static let interactive = offer != nil && ProcessInfo.processInfo.environment["REHEARSAL_INTERACTIVE"] == "1"
    private let session: URLSession
    private let socket: URLSessionWebSocketTask
    private let outgoing: AsyncStream<Data>.Continuation
    private var reader: Task<Void, Never>?
    private var writer: Task<Void, Never>?

    init(receive: @escaping @MainActor (Data) -> Void,
         failed: @escaping @MainActor () -> Void) throws {
        guard KnowledgeAccountClient.isLocal, let port = KnowledgeAccountClient.rehearsalPort, port >= 1024,
              let key = ProcessInfo.processInfo.environment["REHEARSAL_TEXT_KEY"], UUID(uuidString: key) != nil,
              let url = URL(string: "ws://127.0.0.1:\(port)/rehearsal") else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        session = URLSession(configuration: .ephemeral, delegate: KnowledgeRedirectPolicy(), delegateQueue: nil)
        socket = session.webSocketTask(with: request)
        socket.maximumMessageSize = 1_000_000
        if Self.interactive {
            try? FileManager.default.removeItem(at: Self.pageURL)
            try? FileManager.default.removeItem(at: RehearsalInk.request)
        }
        let (stream, continuation) = AsyncStream<Data>.makeStream(bufferingPolicy: .bufferingOldest(128))
        outgoing = continuation
        socket.resume()
        reader = Task { [socket] in
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    guard !Task.isCancelled else { return }
                    switch message {
                    case .data(let data): receive(data)
                    case .string(let text): receive(Data(text.utf8))
                    @unknown default: throw URLError(.cannotDecodeContentData)
                    }
                }
            } catch { if !Task.isCancelled { failed() } }
        }
        writer = Task { [socket] in
            do {
                for await data in stream { try await socket.send(.data(data)) }
            } catch { if !Task.isCancelled { failed() } }
        }
    }

    func send(_ event: CloudJSON) -> Bool {
        guard let data = try? JSONEncoder().encode(event), data.count <= 1_000_000,
              case .enqueued = outgoing.yield(data) else { return false }
        return true
    }

    // The local peer has no video sender. Only admit frames submitted by
    // production sharing, never a screenshot of the whole learner interface.
    static let pageURL = FileManager.default.temporaryDirectory.appendingPathComponent("shared-page.png")
    private var pageSharing = false

    func setPageSharing(_ enabled: Bool) {
        pageSharing = enabled
        try? FileManager.default.removeItem(at: Self.pageURL)
    }

    func publishPage(_ image: CGImage) throws {
        guard pageSharing, let png = UIImage(cgImage: image).pngData() else { throw URLError(.cannotCreateFile) }
        try png.write(to: Self.pageURL, options: .atomic)
    }

    func close() {
        if Self.interactive { setPageSharing(false) }
        outgoing.finish()
        reader?.cancel()
        writer?.cancel()
        socket.cancel(with: .normalClosure, reason: nil)
        session.invalidateAndCancel()
    }
}

/// Compiled only by the disposable simulator test. No production origin or existing login.
struct TutorRehearsalView: View {
    let account: KnowledgeAccountStore
    @State private var target: Target?
    @State private var status = "Loading the synthetic lesson…"

    private struct Target {
        let library: CloudLibraryStore
        let lesson: TutorSession
    }

    // Exercise the same explicit retry action as the notebook button.
    // Wait for the first failure and the runner's command before executing.
    static func handleControls(_ model: TutorSessionController) async {
        if TutorRehearsalEvents.interactive {
            // End via the actual Finish action when the participant stops or
            // the experiment reaches its turn budget. Never add fake speech.
            let finish = FileManager.default.temporaryDirectory.appendingPathComponent("finish")
            while !Task.isCancelled, !model.lesson.finished {
                if FileManager.default.fileExists(atPath: RehearsalInk.request.path) {
                    await RehearsalInk.handle(model)
                }
                if model.canRequestFinish, FileManager.default.fileExists(atPath: finish.path) {
                    try? FileManager.default.removeItem(at: finish)
                    model.requestFinish()
                    return
                }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
            return
        }
        guard ProcessInfo.processInfo.environment["REHEARSAL_RETRY"] == "1" else { return }
        let trigger = FileManager.default.temporaryDirectory.appendingPathComponent("retry")
        let deadline = ContinuousClock.now.advanced(by: .seconds(45))
        while !Task.isCancelled, ContinuousClock.now < deadline {
            if model.visualIssue != nil, model.canDrawSetup, FileManager.default.fileExists(atPath: trigger.path) {
                try? FileManager.default.removeItem(at: trigger)
                model.drawSetup()
                return
            }
            do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
        }
    }

    var body: some View {
        NavigationStack {
            if let target {
                TutorSessionView(subjectID: target.lesson.subjectID, sessionID: target.lesson.id,
                                 startVoice: true, opening: target.lesson)
                    .environment(target.library)
                    .environment(account)
            } else {
                Text(status)
            }
        }
        .task {
            do {
                let env = ProcessInfo.processInfo.environment
                guard KnowledgeAccountClient.isLocal, let port = KnowledgeAccountClient.rehearsalPort, port >= 1024,
                      let password = env["REHEARSAL_PASSWORD"],
                      let subjectID = UUID(uuidString: env["REHEARSAL_SUBJECT"] ?? ""),
                      let sessionID = UUID(uuidString: env["REHEARSAL_SESSION"] ?? "") else {
                    status = "Missing the local runner"
                    return
                }
                await account.signIn(email: "rehearsal@example.test", password: password)
                guard let id = account.user?.id else { status = account.message ?? "Login failed"; return }
                let library = try CloudLibraryStore(account: account, userID: id)
                library.select(subjectID, loadSnapshot: false)
                library.start()
                let deadline = ContinuousClock.now.advanced(by: .seconds(12))
                while !library.ready || library.loadedSubjectID != subjectID {
                    guard .now < deadline else { status = "Could not load the synthetic subject"; return }
                    try await Task.sleep(for: .milliseconds(50))
                }
                let lesson = try await TutorSessionController.fetch(sessionID, subjectID: subjectID, library: library)
                target = Target(library: library, lesson: lesson)
            } catch {
                status = error.localizedDescription
            }
        }
    }
}

@MainActor struct RehearsalInk: Decodable {
    static let phone = PassthroughSubject<(id: String, command: RehearsalInk), Never>()
    static let request = FileManager.default.temporaryDirectory.appendingPathComponent("ink.json")
    let id: UUID
    let action: String
    let strokes: [[[CGFloat]]]?
    let box: [CGFloat]?

    static func handle(_ model: TutorSessionController) async {
        guard let data = try? Data(contentsOf: request), data.count < 500_000,
              let command = try? JSONDecoder().decode(Self.self, from: data) else { return }
        let id = command.id.uuidString.lowercased()
        let url = request.deletingLastPathComponent().appendingPathComponent(id + ".json")
        var result: [String: Any] = ["id": id, "error": true]
        defer {
            try? FileManager.default.removeItem(at: request)
            try? JSONSerialization.data(withJSONObject: result).write(to: url, options: .atomic)
        }
        guard model.canShareBoard, model.canDraw else { return }
        if !TutorNotebook.enabled {
            if let reply = await command.phoneReceipt(model) { result = reply }
            return
        }
        guard model.usesNotebook else { return }
        let surface = model.surfaceID
        let page = model.notebook.page(for: model.notebookKey)
        guard !page.writing, let canvas = page.rehearsalCanvas, canvas.window != nil,
              canvas.drawing == page.ink else { return }
        let size = canvas.contentSize
        let before = page.ink.strokes.count
        let sharing = model.voice.sharingSurface == surface && !model.voice.boardIdle
        let frame = TutorRehearsalEvents.pageURL
        switch command.action {
        case "share":
            if !sharing { model.updateBoardSharing(manual: true) }
        case "unshare":
            if sharing { model.voice.stopSharing() }
        default:
            guard command.edit(page, size: size) else { return }
            // SwiftUI publishes the updated snapshot on the next render pass.
            if sharing { try? FileManager.default.removeItem(at: frame) }
        }
        let expected = command.action == "share" || (sharing && command.action != "unshare")
        let drawing = page.ink
        // Let the real view update and the notebook's 700 ms quiet period
        // settle. Refuse a stale page, mismatched canvas or absent frame.
        do {
            try await Task.sleep(for: .milliseconds(850))
            for _ in 0..<40 {
                guard surface == model.surfaceID, canvas.window != nil, page.ink == drawing else { return }
                if canvas.drawing == drawing, expected == (model.voice.sharingSurface == surface && !model.voice.boardIdle),
                   expected == FileManager.default.fileExists(atPath: frame.path),
                   !expected || model.voice.boardTransmitting {
                    result = ["id": id, "before": before, "after": drawing.strokes.count,
                              "width": size.width, "height": size.height, "sharing": expected]
                    return
                }
                try await Task.sleep(for: .milliseconds(50))
            }
        } catch { return }
    }

    // On a phone the gesture and undo stack belong to the figure's SwiftUI
    // workspace. Let that view handle the same action as a finger stroke.
    private func phoneReceipt(_ model: TutorSessionController) async -> [String: Any]? {
        guard let figure = model.illustration, figure.board.sketch != nil else { return nil }
        let surface = model.surfaceID
        let before = figure.work.strokes.count
        let sharing = model.voice.sharingSurface == surface && !model.voice.boardIdle
        let frame = TutorRehearsalEvents.pageURL
        switch action {
        case "share":
            if !sharing { model.updateBoardSharing(manual: true) }
        case "unshare":
            if sharing { model.voice.stopSharing() }
        case "ink", "undo", "redo":
            if sharing { try? FileManager.default.removeItem(at: frame) }
            Self.phone.send((figure.board.id, self))
        default: return nil
        }
        let expected = action == "share" || (sharing && action != "unshare")
        for _ in 0..<60 {
            do { try await Task.sleep(for: .milliseconds(50)) } catch { return nil }
            guard model.surfaceID == surface, let active = model.illustration,
                  active.board.id == figure.board.id else { return nil }
            let after = active.work.strokes.count
            if (action == "share" || action == "unshare" || before != after),
               expected == (model.voice.sharingSurface == surface && !model.voice.boardIdle),
               expected == FileManager.default.fileExists(atPath: frame.path),
               !expected || model.voice.boardTransmitting {
                let size = TutorFigurePaper.size
                return ["id": id.uuidString.lowercased(), "before": before, "after": after,
                        "width": size.width, "height": size.height, "sharing": expected]
            }
        }
        return nil
    }

    private func edit(_ page: TutorInkPage, size: CGSize) -> Bool {
        func position(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: x * size.width / 1000, y: y * size.height / 1000)
        }
        let original = page.ink
        switch action {
        case "ink":
            guard let strokes, (1...32).contains(strokes.count), strokes.allSatisfy({ path in
                (2...128).contains(path.count) && path.contains(where: { $0 != path.first }) &&
                    path.allSatisfy { $0.count == 2 && $0.allSatisfy { (0...1000).contains($0) } }
            }) else { return false }
            for path in strokes {
                let points = path.enumerated().map { index, pair in
                    PKStrokePoint(location: position(pair[0], pair[1]), timeOffset: Double(index) / 60,
                                  size: CGSize(width: 4, height: 4), opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
                }
                let stroke = PKStroke(ink: PKInk(.pen, color: .systemPurple),
                                      path: PKStrokePath(controlPoints: points, creationDate: .now))
                guard page.rehearse(PKDrawing(strokes: page.ink.strokes + [stroke]), tool: .pen) else { return false }
            }
        case "erase":
            guard let box, box.count == 4, box.allSatisfy({ (0...1000).contains($0) }),
                  box[0] < box[2], box[1] < box[3] else { return false }
            let origin = position(box[0], box[1])
            let end = position(box[2], box[3])
            let region = CGRect(x: origin.x, y: origin.y, width: end.x - origin.x, height: end.y - origin.y)
            let kept = original.strokes.filter { stroke in
                guard stroke.renderBounds.intersects(region) else { return true }
                return !stroke.path.interpolatedPoints(by: .distance(1)).contains { point in
                    region.insetBy(dx: -point.size.width / 2, dy: -point.size.height / 2)
                        .contains(point.location.applying(stroke.transform))
                }
            }
            guard kept.count < original.strokes.count,
                  page.rehearse(PKDrawing(strokes: kept), tool: .eraser) else { return false }
        case "undo": page.undo()
        case "redo": page.redo()
        case "clear": page.clear()
        default: return false
        }
        return original != page.ink
    }
}

/// A dedicated audio clock supplies 10 ms frames. WebRTC still encodes and decodes
/// Opus on the real peer. Nothing accesses a physical microphone or loudspeaker.
nonisolated final class TutorRehearsalAudio: NSObject, RTCAudioDevice, @unchecked Sendable {
    let deviceInputSampleRate = 48_000.0, deviceOutputSampleRate = 48_000.0
    let inputIOBufferDuration = 0.01, outputIOBufferDuration = 0.01
    let inputLatency = 0.01, outputLatency = 0.01
    let inputNumberOfChannels = 1, outputNumberOfChannels = 1
    private(set) var isInitialized = false
    private(set) var isRecordingInitialized = false
    private(set) var isPlayoutInitialized = false
    private let lock = NSLock()
    private var playing = false, recording = false
    private var clock: Thread?
    var isRecording: Bool { lock.withLock { recording } }
    var isPlaying: Bool { lock.withLock { playing } }

    func initialize(with delegate: any RTCAudioDeviceDelegate) -> Bool {
        guard clock == nil else { return true }
        isInitialized = true
        let thread = Thread { [weak self] in
            var frame = [Int16](repeating: 0, count: 480)
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("learner.pcm")
            var clip = Data()
            var cursor = 0
            var tick = 0
            var stamp = AudioTimeStamp()
            stamp.mFlags = .sampleTimeValid
            while !Thread.current.isCancelled {
                let input = self?.isRecording == true
                let output = self?.isPlaying == true
                // The runner atomically renames a complete PCM clip into place.
                // Keep both the read and playout callbacks on this one thread.
                if input, cursor >= clip.count, tick % 5 == 0,
                   let next = try? Data(contentsOf: file), next.count <= 4_800_000 {
                    try? FileManager.default.removeItem(at: file)
                    clip = next
                    cursor = 0
                }
                tick += 1
                frame.withUnsafeMutableBytes { bytes in
                    var flags = AudioUnitRenderActionFlags()
                    var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                        mNumberChannels: 1, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
                    if output { _ = delegate.getPlayoutData(&flags, &stamp, 0, 480, &list) }
                    if input {
                        bytes.initializeMemory(as: UInt8.self, repeating: 0)
                        let end = min(cursor + bytes.count, clip.count)
                        if cursor < end {
                            _ = clip.copyBytes(to: bytes, from: cursor..<end)
                            cursor = end
                        }
                        _ = delegate.deliverRecordedData(&flags, &stamp, 1, 480, &list, nil, nil)
                    }
                }
                stamp.mSampleTime += 480
                Thread.sleep(forTimeInterval: 0.01)
            }
        }
        clock = thread
        thread.start()
        return true
    }

    func terminateDevice() -> Bool {
        clock?.cancel()
        clock = nil
        isInitialized = false
        isRecordingInitialized = false
        isPlayoutInitialized = false
        return true
    }
    func initializeRecording() -> Bool { isRecordingInitialized = true; return true }
    func initializePlayout() -> Bool { isPlayoutInitialized = true; return true }
    func startRecording() -> Bool { lock.withLock { recording = true }; return true }
    func stopRecording() -> Bool { lock.withLock { recording = false }; return true }
    func startPlayout() -> Bool { lock.withLock { playing = true }; return true }
    func stopPlayout() -> Bool { lock.withLock { playing = false }; return true }
}
#endif
