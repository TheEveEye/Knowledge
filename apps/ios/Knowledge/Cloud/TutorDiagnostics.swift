import Foundation
import Observation

nonisolated struct TutorDiagnosticStatus: Decodable, Sendable, Equatable {
    let captureID: UUID?
    let expiresAt: String?
    let enabled: Bool
    // Absent on older servers, whose strict upload schema rejects receipts.
    var traceVersion: Int?

    static let off = Self(captureID: nil, expiresAt: nil, enabled: false)
    var expiry: Date? { expiresAt.flatMap(CloudDates.date) }
}

nonisolated struct TutorDiagnosticEvent: Decodable, Sendable {
    let at: Int
    let version: Int
    let boardID: String?
    let kind: String
    var text: String
    let startMs: Int?
    var endMs: Int?
    let streamID: UUID?
    var trace: CloudJSON?
    var delivery: CloudJSON?
    // Derived only when reading a saved log. Never sent to the server.
    var timing: String?
    var requestToUpdateMs: Int?
    var inputToReplyMs: Int?

    var date: Date { Date(timeIntervalSince1970: Double(at) / 1000) }
    var spoken: Bool { kind == "student" || kind == "tutor" }
    // Keep silent guidance and future cases inside the expandable details.
    var containsGuidance: Bool {
        guard let delivery else { return false }
        return ["sent", "failed"].contains(delivery.text("state"))
    }
    var label: String {
        switch kind {
        case "student": "You"
        case "tutor": "Tutor"
        case "request": "Sent to the lesson engine"
        case "prepared": "Reply prepared"
        case "submitted": "Saved contribution"
        case "response": "Planned reply"
        case "presented": "Lesson updated"
        case "recognition": "Understood in conversation"
        case "revisit": "Worth revisiting"
        case "focus": "Learning focus"
        case "decision": "Teaching decision"
        case "assessment": "Checked work"
        case "delegation": "Live handoff"
        case "discarded": "Reply discarded"
        case "edit": "Board edit"
        case "marker": "Flagged moment"
        case "resources": "Available material"
        case "brief": "Teaching brief"
        case "exercise": "Exercise selection"
        case "learning":
            if let state = trace?["review"]?["status"]?.string { "Learning evidence · " + state }
            else { "Learning evidence" }
        case "delivery": deliveryLabel
        default: kind.capitalized
        }
    }

    private var deliveryLabel: String {
        guard let delivery else { return "Voice delivery" }
        let state = delivery.text("state"), channel = delivery.text("channel")
        var title = channel.capitalized + " · " + state
        if let n = delivery["chunks"]?.int, n > 1 { title += " · \(delivery.value("chunk").int)/\(n)" }
        if let n = delivery["parts"]?.int, n > 1 { title += " · part \(delivery.value("part").int)/\(n)" }
        if let elapsed = delivery["elapsedMs"]?.int { title += " · " + Self.elapsed(elapsed) }
        title += " · " + delivery.text("id").prefix(8)
        return title
    }

    var json: CloudJSON {
        var fields: [String: CloudJSON] = [
            "at": .number(at), "version": .number(version), "boardID": boardID.map(CloudJSON.string) ?? .null,
            "kind": .string(kind), "text": .string(text),
            "startMs": startMs.map(CloudJSON.number) ?? .null, "endMs": endMs.map(CloudJSON.number) ?? .null,
            "streamID": streamID.map { .string($0.uuidString.lowercased()) } ?? .null
        ]
        if let delivery { fields["delivery"] = delivery }
        return .object(fields)
    }

    static func elapsed(_ milliseconds: Int) -> String {
        if milliseconds < 1_000 { return "\(milliseconds) ms" }
        return (Double(milliseconds) / 1000).formatted(.number.precision(.fractionLength(2))) + " s"
    }

    /// The Live media clock measures transcript gaps. The device clock
    /// measures requests through display, including networking. Server
    /// timestamps and playback timing do not enter either calculation.
    static func grouped(_ raw: [Self], separateDeliveries: Bool = false) -> [Self] {
        var result: [Self] = []
        var lastSpeaker: Int?
        var studentEnd: [UUID: Int] = [:]
        var handoffs: [UUID: Int] = [:]
        var requests: [UUID: (version: Int, sent: Int, prepared: Int?, inputEnd: Int?)] = [:]
        var updated: [UUID: (version: Int, inputEnd: Int)] = [:]
        for var item in raw {
            if let stream = item.streamID {
                switch item.kind {
                case "student":
                    studentEnd[stream] = item.endMs
                    updated[stream] = nil
                case "tutor":
                    // A filler phrase can arrive several seconds before the
                    // actual lesson response. Keep both timings distinct.
                    let end = studentEnd.removeValue(forKey: stream)
                    if let last = updated.removeValue(forKey: stream), last.version == item.version,
                       let start = item.startMs, start >= last.inputEnd {
                        item.inputToReplyMs = start - last.inputEnd
                        item.timing = "End of speech to reply transcript · " + elapsed(start - last.inputEnd)
                    } else if let end, let start = item.startMs, start >= end {
                        let label = requests[stream] == nil ? "Gap between speakers" : "Speech while waiting for the lesson"
                        item.timing = label + " · " + elapsed(start - end)
                    }
                case "delegation":
                    handoffs[stream] = item.at
                case "request":
                    if let handoff = handoffs.removeValue(forKey: stream) {
                        item.timing = "Live handoff to request · " + elapsed(item.at - handoff)
                    }
                    requests[stream] = (item.version, item.at, nil, studentEnd[stream])
                    updated[stream] = nil
                case "prepared":
                    if let request = requests[stream], item.version == request.version {
                        item.timing = "Request to reply · " + elapsed(item.at - request.sent)
                        requests[stream]?.prepared = item.at
                    }
                case "presented":
                    if let request = requests.removeValue(forKey: stream), item.version == request.version + 1 {
                        item.requestToUpdateMs = item.at - request.sent
                        if let end = request.inputEnd { updated[stream] = (item.version, end) }
                        var timing = "Request to lesson update · " + elapsed(item.at - request.sent)
                        if let prepared = request.prepared {
                            timing += "\nTime to apply reply · " + elapsed(item.at - prepared)
                        }
                        item.timing = timing
                    }
                case "discarded", "error", "interruption", "connection":
                    requests[stream] = nil
                    updated[stream] = nil
                    if item.kind == "connection" {
                        studentEnd[stream] = nil
                        handoffs[stream] = nil
                    }
                default: break
                }
            }
            if item.spoken {
                if let index = lastSpeaker, result[index].kind == item.kind,
                   item.streamID != nil, result[index].streamID == item.streamID, result[index].boardID == item.boardID,
                   let previous = result[index].endMs, let start = item.startMs,
                   start >= previous - 100, start - previous < 1700 {
                    result[index].text += item.text
                    result[index].endMs = item.endMs
                    continue
                }
                lastSpeaker = result.count
            } else if ["connection", "request", "presented", "marker"].contains(item.kind) ||
                        (separateDeliveries && item.kind == "delivery") {
                // Interruption events can follow a single transcript delta.
                // Leave those out of this boundary list to keep words intact.
                lastSpeaker = nil
            }
            result.append(item)
        }
        return result
    }

    var details: String {
        var lines = ["Revision \(version)"]
        if let boardID { lines.append("Board \(boardID)") }
        if let streamID { lines.append("Live session \(streamID.uuidString.lowercased())") }
        if let startMs {
            lines.append("Live offset \(startMs)" + (endMs.map { "–\($0)" } ?? "") + " ms")
        }
        if let data = trace ?? delivery {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            if let bytes = try? encoder.encode(data) { lines.append(String(decoding: bytes, as: UTF8.self)) }
            else { lines.append("Diagnostic details unavailable.") }
        }
        return lines.joined(separator: "\n")
    }
}

nonisolated struct TutorResponseTimes: Sendable {
    let count: Int
    let median: String
    let longest: String

    init?(_ samples: [Int]) {
        let durations = samples.filter { $0 >= 0 }.sorted()
        guard let maximum = durations.last else { return nil }
        count = durations.count
        let middle = count / 2
        let elapsed = count.isMultiple(of: 2) ? (durations[middle - 1] + durations[middle]) / 2 : durations[middle]
        median = TutorDiagnosticEvent.elapsed(elapsed)
        longest = TutorDiagnosticEvent.elapsed(maximum)
    }
}

/// A link into the saved timeline. An absent transcript says nothing about
/// audio playback. A handoff alone also doesn't imply a request was sent.
nonisolated struct TutorVoiceReview: Identifiable, Sendable {
    let id: Int
    let date: Date
    let summary: String

    private nonisolated struct Turn {
        let index: Int
        let version: Int
        var prepared = false
        var presented = false
        var earlyTranscript = false
        var context: String?
    }

    static func moments(in events: [TutorDiagnosticEvent], captureEnded: Bool) -> [Self] {
        var pending: [UUID: Turn] = [:]
        var moments: [Self] = []
        func close(_ stream: UUID, boundary: String) {
            guard let turn = pending.removeValue(forKey: stream) else { return }
            let result = if turn.presented {
                "Lesson updated without a later Tutor transcript."
            } else if turn.prepared {
                "Reply prepared without a recorded lesson update."
            } else {
                "No lesson update recorded."
            }
            let early = turn.earlyTranscript ? "Tutor transcript received during the check. " : ""
            moments.append(Self(id: turn.index, date: events[turn.index].date,
                                summary: early + result + " " + (turn.context ?? boundary)))
        }

        for (index, event) in events.enumerated() {
            guard let stream = event.streamID else { continue }
            if event.kind == "request" {
                close(stream, boundary: "Another request followed.")
                pending[stream] = Turn(index: index, version: event.version)
                continue
            }
            guard let turn = pending[stream] else { continue }
            // Punctuation can arrive separately after a revision changes.
            if event.spoken && !event.text.contains(where: { $0.isLetter || $0.isNumber }) { continue }
            switch event.kind {
            case "prepared" where event.version == turn.version:
                pending[stream]?.prepared = true
            case "presented":
                // A later unrelated revision cannot establish what happened
                // to this request. Only pair the next confirmed revision.
                if event.version == turn.version + 1 { pending[stream]?.presented = true }
                else if event.version > turn.version { pending[stream] = nil }
            case "tutor":
                if turn.presented && event.version == turn.version + 1 { pending[stream] = nil }
                else if !turn.presented && event.version == turn.version { pending[stream]?.earlyTranscript = true }
            case "student" where turn.presented:
                close(stream, boundary: "New learner speech followed.")
            case "connection":
                close(stream, boundary: "The voice connection changed.")
            case "interruption", "discarded", "error":
                // These can describe routine corrections. Show the recorded
                // reason rather than classifying an interruption as a failure.
                let context = event.text.trimmingCharacters(in: .whitespacesAndNewlines)
                if !context.isEmpty && context.count <= 160 {
                    pending[stream]?.context = context
                }
            default: break
            }
        }
        // The last request in an active stream may simply be in flight.
        if captureEnded {
            for stream in Array(pending.keys) { close(stream, boundary: "Capture ended.") }
        }
        return moments.sorted { $0.id < $1.id }
    }
}

private nonisolated struct TutorDiagnosticLog: Decodable, Sendable {
    let status: TutorDiagnosticStatus
    let events: [TutorDiagnosticEvent]
    let transcript: [TutorDiagnosticEvent]
    let timelineExport: String
    let transcriptExport: String
    let markers: [Int]
    let voiceReview: [TutorVoiceReview]
    let deliverySummary: TutorDeliverySummary?
    let responseTimes: TutorResponseTimes?
    let transcriptTimes: TutorResponseTimes?

    private enum CodingKeys: CodingKey { case status, events, sessionID }

    init(from decoder: any Decoder) throws {
        // CloudCoding decodes this off the main actor. Group the potentially
        // thousands of speech fragments here, once per refresh.
        let container = try decoder.container(keyedBy: CodingKeys.self)
        status = try container.decode(TutorDiagnosticStatus.self, forKey: .status)
        let raw = try container.decode([TutorDiagnosticEvent].self, forKey: .events)
        // The transcript keeps a sentence intact across silent updates.
        // On the timeline its fragments stay on either side of the receipt.
        deliverySummary = TutorDeliverySummary(raw)
        let grouped = TutorDiagnosticEvent.grouped(raw, separateDeliveries: deliverySummary != nil)
        events = grouped
        markers = grouped.indices.filter { grouped[$0].kind == "marker" }
        voiceReview = TutorVoiceReview.moments(in: grouped, captureEnded: !status.enabled)
        responseTimes = TutorResponseTimes(grouped.compactMap(\.requestToUpdateMs))
        transcriptTimes = TutorResponseTimes(grouped.compactMap(\.inputToReplyMs))
        transcript = deliverySummary == nil ? events.filter(\.spoken) : TutorDiagnosticEvent.grouped(raw).filter(\.spoken)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var timeline = ["Tutor · Diagnostic timeline"], voice = ["Tutor · Live transcript"]
        if let session = try container.decodeIfPresent(UUID.self, forKey: .sessionID) {
            timeline.append("Lesson " + session.uuidString.lowercased())
        }
        if let deliverySummary { timeline.append(deliverySummary.report) }
        if !voiceReview.isEmpty {
            let moments = voiceReview.map { formatter.string(from: $0.date) + " · " + $0.summary }
            timeline.append("Voice turns to review\n" + moments.joined(separator: "\n"))
        }
        if let times = responseTimes {
            timeline.append("Voice request to lesson update · \(times.count) measured · median \(times.median) · longest \(times.longest)")
        }
        if let times = transcriptTimes {
            timeline.append("End of speech to first Tutor transcript after the update · \(times.count) measured · median \(times.median) · longest \(times.longest)")
        }
        for event in transcript {
            let heading = formatter.string(from: event.date) + " · " + event.label
            voice.append(heading + "\n" + event.text.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        for event in events {
            let heading = formatter.string(from: event.date) + " · " + event.label
            let text = event.text.trimmingCharacters(in: .whitespacesAndNewlines)
            timeline.append([heading, text, event.timing, event.details].compactMap { $0 }.joined(separator: "\n"))
        }
        timelineExport = timeline.joined(separator: "\n\n")
        transcriptExport = voice.joined(separator: "\n\n")
    }
}

private nonisolated struct TutorDiagnosticReceipt: Decodable, Sendable {
    let status: TutorDiagnosticStatus
}

/// Session-scoped, memory-only buffer. No raw media, transport envelopes,
/// credentials or draft keystrokes are sent through the diagnostic channel.
@MainActor @Observable
final class TutorDiagnostics {
    enum Change: String { case enable, disable, delete }
    private(set) var status: TutorDiagnosticStatus
    private var log: TutorDiagnosticLog?
    var events: [TutorDiagnosticEvent] { log?.events ?? [] }
    var transcript: [TutorDiagnosticEvent] { log?.transcript ?? [] }
    var markers: [Int] { log?.markers ?? [] }
    var voiceReview: [TutorVoiceReview] { log?.voiceReview ?? [] }
    var responseTimes: TutorResponseTimes? { log?.responseTimes }
    var transcriptTimes: TutorResponseTimes? { log?.transcriptTimes }
    var deliverySummary: TutorDeliverySummary? { log?.deliverySummary }
    private(set) var marks = 0
    func report(voice: Bool) -> String {
        guard let log else { return "" }
        return voice ? log.transcriptExport : log.timelineExport
    }
    private(set) var changing: Change?
    private(set) var loading = false
    private(set) var error: String?
    private var captureWarning: String?
    private var unconfirmedChange: Change?
    private var uploadDelayed = false
    var warning: String? {
        if unconfirmedChange != nil {
            return "Capture paused on this device. Check whether the server received the change."
        }
        return captureWarning ?? (uploadDelayed ? "Some diagnostic events are waiting to upload." : nil)
    }

    // The buffer stays append-only until a matching receipt. Both the ID
    // and the exact prefix must survive an ambiguous network failure.
    private struct Batch {
        let id = UUID()
        let count: Int
        var retries = 0
    }

    private static let backoff = [1, 2, 4, 8, 16, 32]

    @ObservationIgnored private let library: CloudLibraryStore
    @ObservationIgnored private let path: String
    @ObservationIgnored private var version: Int
    @ObservationIgnored private var boardID: String
    @ObservationIgnored private var buffer: [TutorDiagnosticEvent] = []
    @ObservationIgnored private var pendingDelivery = 0
    @ObservationIgnored private var batch: Batch?
    @ObservationIgnored private var finishDeadline: ContinuousClock.Instant?
    @ObservationIgnored private var finishTimer: Task<Void, Never>?
    @ObservationIgnored private var delay: Task<Void, Never>?
    @ObservationIgnored private var upload: Task<Void, Never>?
    @ObservationIgnored private var expiryTimer: Task<Void, Never>?
    @ObservationIgnored private var voiceStream: UUID?
    @ObservationIgnored let deliveries = TutorDeliveryLog()
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var viewer: UUID?
    @ObservationIgnored private var expires: Date?
    @ObservationIgnored private var limitReached = false
    private var localOptOut = false
    private var finished: Bool

    var enabled: Bool { status.enabled && status.captureID != nil && !finished && !localOptOut }
    var canMark: Bool { enabled && !limitReached && changing == nil }
    var busy: Bool { changing != nil || loading }
    var currentRevision: (version: Int, board: String) { (version, boardID) }

    init(library: CloudLibraryStore, path: String, lesson: TutorSession) {
        self.library = library
        self.path = path + "/diagnostics"
        version = lesson.version
        boardID = lesson.board.id
        finished = lesson.finished
        status = lesson.diagnostics ?? .off
        deliveries.log = self
        scheduleExpiry()
    }

    deinit {
        expiryTimer?.cancel()
        finishTimer?.cancel()
        delay?.cancel()
    }

    private func scheduleExpiry() {
        expiryTimer?.cancel()
        expires = status.expiry
        guard let expiry = expires else { return }
        expiryTimer = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(max(0, expiry.timeIntervalSinceNow))) } catch { return }
            guard !Task.isCancelled else { return }
            self?.setStatus(.off)
        }
    }

    private func cancelDelivery() {
        deliveries.clear()
        generation = UUID()
        finishTimer?.cancel()
        finishTimer = nil
        delay?.cancel()
        delay = nil
        upload?.cancel()
        upload = nil
        buffer.removeAll()
        pendingDelivery = 0
        batch = nil
        uploadDelayed = false
        voiceStream = nil
    }

    private func abandonUnconfirmed() {
        cancelDelivery()
        if captureWarning == nil { captureWarning = "Some diagnostic events couldn’t be confirmed." }
    }

    private func setStatus(_ value: TutorDiagnosticStatus) {
        guard value != status else { return }
        if value.captureID != status.captureID || value.expiresAt == nil {
            cancelDelivery()
            limitReached = false
            if value.enabled || value.expiresAt == nil { captureWarning = nil }
        }
        if value.captureID != status.captureID || value.expiresAt != status.expiresAt { log = nil }
        status = value
        scheduleExpiry()
    }

    /// A save receipt contains only the revision. Its cached lesson may have
    /// been fetched before the learner opted in, stopped or deleted capture.
    func saved(version: Int) {
        self.version = max(self.version, version)
    }

    func installed(_ lesson: TutorSession) {
        guard lesson.version >= version else { return }
        version = lesson.version
        boardID = lesson.board.id
        if !finished && lesson.finished && !buffer.isEmpty {
            // The server allows final batches only for two minutes after
            // Finish. Don't extend that window when review changes a revision.
            let deadline = ContinuousClock.now + .seconds(115)
            finishDeadline = deadline
            finishTimer = Task { [weak self] in
                do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
                guard let self, !Task.isCancelled, !self.buffer.isEmpty else { return }
                self.abandonUnconfirmed()
            }
        }
        finished = lesson.finished
        if finished { flush() }
        guard !busy, let current = lesson.diagnostics, current != status else { return }
        if current.captureID == status.captureID {
            setStatus(current)
            return
        }
        // Settings change independently of the lesson revision. Verify a
        // different capture rather than adopting a stale response or losing
        // a new local opt-in. Avoid loading the transcript into the UI.
        let run = generation
        Task {
            do {
                let receipt = try await library.client.decoded(TutorDiagnosticReceipt.self, path: path)
                guard run == generation, !busy else { return }
                let reloadLog = viewer != nil && receipt.status != status
                setStatus(receipt.status)
                if reloadLog { await refresh() }
            } catch {
                guard run == generation, !busy else { return }
                captureWarning = "Refresh diagnostics to check the capture setting."
            }
        }
    }

    func edit(_ board: TutorBoard, from old: TutorBoardWork, to current: TutorBoardWork) {
        guard enabled, !limitReached else { return }
        // The board binding already reports completed actions. Preserve
        // quick edits and their reversals, batching only the HTTP delivery.
        let before = TutorLiveBoard(board: board, work: old)
        var text = TutorLiveBoard(board: board, work: current).summary(board: board, since: before)
        if old.selected != current.selected {
            let labels = board.items.indices.compactMap { index -> String? in
                let now = current.selected.contains(index)
                guard now != old.selected.contains(index) else { return nil }
                return (now ? "Selected " : "Deselected ") + board.items[index].label
            }
            if !labels.isEmpty { text = labels.joined(separator: "\n") }
        }
        if !text.isEmpty { record("edit", text) }
    }

    func flagMoment() {
        guard canMark else { return }
        let count = buffer.count
        record("marker", "Marked by the learner for review.")
        if buffer.count > count {
            marks += 1
            flush()
        }
    }

    func record(_ kind: String, _ text: String, stream: UUID? = nil, start: Double? = nil, end: Double? = nil,
                delivery: CloudJSON? = nil) {
        guard enabled, !limitReached else { return }
        guard let expires, expires > .now else { setStatus(.off); return }
        if kind == "connection" { voiceStream = nil }
        if let stream, kind == "student" || kind == "delegation" { voiceStream = stream }
        guard buffer.count < 768 else {
            captureWarning = "The diagnostic upload fell behind. Some events are missing."
            schedule()
            return
        }
        func offset(_ value: Double?) -> Int? {
            guard let value, value >= 0, value < 9_007_199_254_740_991 else { return nil }
            return Int(value.rounded())
        }
        let clean = text.replacingOccurrences(of: "\0", with: "�")
        let content = clean.utf16.count > 6000 ? String(decoding: clean.utf16.prefix(5999), as: UTF16.self) + "…" : clean
        buffer.append(.init(at: Int(Date.now.timeIntervalSince1970 * 1000), version: version, boardID: boardID,
                            kind: kind, text: content, startMs: offset(start), endMs: offset(end), streamID: stream ?? voiceStream,
                            delivery: delivery))
        schedule()
    }

    private func schedule() {
        guard delay == nil, upload == nil, !localOptOut, !limitReached else { return }
        // This batches only diagnostic uploads. Voice and lesson requests
        // never wait for delivery. After automatic retries run out, only a
        // new event or an explicit flush can wake the pending batch.
        let interval: Duration = batch == nil ? .milliseconds(1500) : .seconds(30)
        delay = Task { [weak self] in
            do { try await Task.sleep(for: interval) } catch { return }
            guard !Task.isCancelled else { return }
            self?.delay = nil
            self?.flush()
        }
    }

    private func nextBatch() -> Batch {
        var count = 0, bytes = 0
        for event in buffer.prefix(min(48, pendingDelivery)) {
            // JSON escapes can use six bytes per UTF-16 code unit.
            bytes += event.text.utf16.count * 6 + (event.delivery == nil ? 384 : 1_280)
            if bytes > 100_000 { break }
            count += 1
        }
        return Batch(count: count)
    }

    // The shared client also serves long AI requests. Give these small,
    // idempotent writes a shorter bound, especially during a manual refresh.
    private func send(_ body: CloudJSON) async throws -> CloudJSON {
        let client = library.client, route = path
        return try await withThrowingTaskGroup(of: CloudJSON.self) { group in
            group.addTask { try await client.json(route, method: "POST", body: body) }
            group.addTask {
                try await Task.sleep(for: .seconds(6))
                throw URLError(.timedOut)
            }
            defer { group.cancelAll() }
            guard let reply = try await group.next() else { throw CancellationError() }
            return reply
        }
    }

    private func deliveryFailed(_ failure: Error, sending: Batch) {
        let code = (failure as? CloudFailure)?.code
        if code == "TUTOR_DIAGNOSTICS_OFF" {
            setStatus(.off)
            captureWarning = "Capture stopped. Refresh to see the current setting."
            return
        }
        if code == "TUTOR_DIAGNOSTIC_LIMIT" {
            cancelDelivery()
            limitReached = true
            captureWarning = failure.localizedDescription
            return
        }
        let temporary: Bool
        if let code {
            temporary = ["", "CONNECTION", "INTERNAL_ERROR", "SERVICE_UNAVAILABLE", "RATE_LIMITED"].contains(code)
        } else {
            temporary = failure is URLError || failure is DecodingError ||
                (failure as? KnowledgeAccountError) == .invalidResponse
        }
        guard temporary, !localOptOut else {
            abandonUnconfirmed()
            return
        }
        if !uploadDelayed { uploadDelayed = true }
        guard Self.backoff.indices.contains(sending.retries) else { return }
        let wait = Duration.seconds(Self.backoff[sending.retries])
        batch?.retries += 1
        // A refresh can cancel this wait and retry immediately. The upload
        // task itself never sleeps, so the viewer doesn't await the backoff.
        delay = Task {
            do { try await Task.sleep(for: wait) } catch { return }
            guard !Task.isCancelled, batch?.id == sending.id, !localOptOut else { return }
            delay = nil
            flush()
        }
    }

    func flush() {
        delay?.cancel()
        delay = nil
        guard !localOptOut || changing == .disable else { return }
        // Stop may drain the already collected events once. Never restart a
        // failed upload after the learner has stopped capture.
        if localOptOut && uploadDelayed && upload == nil {
            abandonUnconfirmed()
            return
        }
        // A refresh should wait only for the already captured events. New
        // speech can continue during this upload without delaying the viewer.
        pendingDelivery = buffer.count
        guard upload == nil, !buffer.isEmpty, let capture = status.captureID, !limitReached else { return }
        let run = generation
        upload = Task {
            defer {
                if generation == run {
                    upload = nil
                    if buffer.count > pendingDelivery { schedule() }
                }
            }
            while pendingDelivery > 0, generation == run, !Task.isCancelled {
                guard let expires, expires > .now else { setStatus(.off); return }
                if let finishDeadline, finishDeadline <= ContinuousClock.now {
                    abandonUnconfirmed()
                    return
                }
                let sending = batch ?? nextBatch()
                batch = sending
                let body: CloudJSON = .object([
                    "batchID": .string(sending.id.uuidString.lowercased()),
                    "captureID": .string(capture.uuidString.lowercased()),
                    "events": .array(buffer.prefix(sending.count).map(\.json))
                ])
                do {
                    let reply = try await send(body)
                    guard UUID(uuidString: reply.text("batchID")) == sending.id else {
                        throw KnowledgeAccountError.invalidResponse
                    }
                } catch {
                    guard generation == run, !Task.isCancelled else { return }
                    deliveryFailed(error, sending: sending)
                    return
                }
                guard generation == run, !Task.isCancelled else { return }
                buffer.removeFirst(sending.count)
                pendingDelivery -= sending.count
                batch = nil
                if uploadDelayed { uploadDelayed = false }
            }
        }
    }

    func refresh() async {
        if viewer == nil { viewer = UUID() }
        guard !busy else { return }
        let ticket = UUID()
        viewer = ticket
        loading = true
        defer { if viewer == ticket { loading = false } }
        error = nil
        flush()
        await upload?.value
        guard viewer == ticket, !Task.isCancelled else { return }
        do { try await read(ticket) }
        catch is CancellationError {}
        catch { if viewer == ticket { self.error = error.localizedDescription } }
    }

    func closeViewer() {
        viewer = nil
        loading = false
        log = nil
    }

    private func read(_ ticket: UUID) async throws {
        let run = generation
        let result = try await library.client.decoded(TutorDiagnosticLog.self, path: path)
        guard viewer == ticket, generation == run, !Task.isCancelled else { return }
        setStatus(result.status)
        if unconfirmedChange == .disable && !result.status.enabled ||
            unconfirmedChange == .delete && result.status.expiresAt == nil {
            unconfirmedChange = nil
            error = nil
        }
        log = expires.map { $0 > .now } == true ? result : nil
    }

    func change(_ update: Change, lesson: TutorSession, work: TutorBoardWork? = nil) {
        guard changing == nil, update != .enable || !loading else { return }
        // Stopping or deleting takes priority over an in-flight log read.
        let captureID = status.captureID
        viewer = UUID()
        loading = false
        changing = update
        error = nil
        if update != .enable { localOptOut = true; deliveries.clear() }
        if update == .delete { cancelDelivery(); log = nil }
        Task {
            if update == .disable { flush(); await upload?.value }
            do {
                let result = try await library.mutate(path + "/settings", fields: [
                    "action": .string(update.rawValue),
                    "captureID": captureID.map { .string($0.uuidString.lowercased()) } ?? .null
                ])
                guard result.value("applied").flag else { throw KnowledgeAccountError.invalidResponse }
                let receipt = try JSONDecoder().decode(TutorDiagnosticReceipt.self, from: JSONEncoder().encode(result))
                unconfirmedChange = nil
                setStatus(receipt.status)
                if update == .enable {
                    localOptOut = false
                    if boardID == lesson.board.id, version == lesson.version {
                        let board = TutorLiveBoard(board: lesson.board, work: work ?? lesson.work)
                        record("board", board.summary(board: lesson.board, since: nil))
                    }
                }
            } catch {
                self.error = error.localizedDescription
                if update != .enable { unconfirmedChange = update }
            }
            changing = nil
            guard let viewer, update != .delete || error != nil else { return }
            loading = true
            defer { if self.viewer == viewer { loading = false } }
            if update == .enable { flush(); await upload?.value }
            guard self.viewer == viewer else { return }
            do { try await read(viewer) }
            catch { if self.viewer == viewer { self.error = error.localizedDescription } }
        }
    }
}
