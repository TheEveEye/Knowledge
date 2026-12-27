import CryptoKit
import Foundation

/// Count physical appends once, regardless of how many receipts follow.
/// A split plan can have some accepted pieces and some missing pieces.
nonisolated struct TutorDeliverySummary: Sendable {
    let sent: Int
    let acknowledged: Int
    let failed: Int
    let rejected: Int
    let earlyOutput: Int
    var unconfirmed: Int { sent - acknowledged - rejected }

    init?(_ events: [TutorDiagnosticEvent]) {
        var updates: [String: Set<String>] = [:]
        for event in events {
            guard let stream = event.streamID, let delivery = event.delivery else { continue }
            let key = stream.uuidString + "/" + delivery.text("id")
            updates[key, default: []].insert(delivery.text("state"))
            if delivery.text("state") == "accepted", delivery.value("afterOutput").flag {
                updates[key, default: []].insert("earlyOutput")
            }
        }
        let submitted = updates.values.filter { $0.contains("sent") }
        let failures = updates.values.filter { $0.contains("failed") }.count
        guard !submitted.isEmpty || failures > 0 else { return nil }
        sent = submitted.count
        failed = failures
        acknowledged = submitted.filter { $0.contains("accepted") }.count
        rejected = submitted.filter { $0.contains("rejected") && !$0.contains("accepted") }.count
        earlyOutput = submitted.filter { $0.contains("earlyOutput") }.count
    }

    var report: String {
        "Teaching updates · \(sent) parts sent · \(acknowledged) acknowledged · \(rejected) rejected · " +
        "\(failed) failed to send · \(unconfirmed) unconfirmed · \(earlyOutput) acknowledged after further Tutor transcript"
    }
}

/// Passive observations only. An acknowledgment is a transport receipt.
/// The first later transcript fragment may belong to speech already underway.
@MainActor final class TutorDeliveryLog {
    weak var log: TutorDiagnostics?

    // Hash the unmodified UTF-8 string so a reused plan can be joined to
    // its server record. A group represents one logical append, including
    // any silent parts before the final spoken instruction.
    static func digest(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    struct Group {
        let id = UUID().uuidString.lowercased()
        let channel: String
        let digest: String
        let optionID: String?
        let count: Int
        let focusID: String?
        let chunk: Int
        let chunks: Int

        func part(_ index: Int) -> [String: CloudJSON] {
            var data: [String: CloudJSON] = [
                "groupID": .string(id), "channel": .string(channel), "digest": .string(digest),
                "part": .number(index + 1), "parts": .number(count)
            ]
            if let optionID { data["optionID"] = .string(optionID) }
            if let focusID {
                data["focusID"] = .string(focusID)
                data["chunk"] = .number(chunk)
                data["chunks"] = .number(chunks)
            }
            return data
        }
    }

    func group(_ text: String, count: Int, speak: Bool, option: String?,
               focusID: String? = nil, chunk: Int = 1, chunks: Int = 1) -> Group {
        let held = option.flatMap { !$0.isEmpty && text.hasSuffix($0) ? Self.digest($0) : nil }
        let channel = focusID != nil ? "plan" : held != nil ? "option" : speak ? "response" : "guidance"
        return Group(channel: channel, digest: Self.digest(text), optionID: held, count: count,
                     focusID: focusID, chunk: chunk, chunks: chunks)
    }

    private struct Pending {
        let sent = ContinuousClock.now
        let stream: UUID
        let fields: [String: CloudJSON]
        var accepted = false
        var output = false
    }

    private var pending: [String: Pending] = [:]
    private var order: [String] = []

    func clear() {
        pending.removeAll()
        order.removeAll()
    }

    func handshake(_ id: String, stream: UUID) {
        guard UUID(uuidString: id) != nil else { return }
        log?.record("delivery", "Received voice connection details.", stream: stream, delivery: .object([
            "id": .string(id), "state": .string("connected"), "channel": .string("handshake")
        ]))
    }

    func held(_ option: String, stream: UUID, prompt: Int) {
        log?.record("delivery", "Held an optional teaching cue on the device.", stream: stream, delivery: .object([
            "id": .string(UUID().uuidString.lowercased()), "state": .string("held"),
            "channel": .string("option"), "digest": .string(Self.digest(option)), "promptVersion": .number(max(0, prompt))
        ]))
    }

    func dispatch(id: String, stream: UUID, prompt: Int, part: [String: CloudJSON], text: String, sent: Bool,
                  speech: Bool? = nil) {
        guard let log, UUID(uuidString: id) != nil else { return }
        var fields = part
        fields["id"] = .string(id)
        if let speech { fields["speech"] = .bool(speech) }
        fields["sentVersion"] = .number(log.currentRevision.version)
        if let board = UUID(uuidString: log.currentRevision.board) {
            fields["sentBoard"] = .string(board.uuidString.lowercased())
        }
        if prompt >= 0 { fields["promptVersion"] = .number(prompt) }
        if sent {
            if order.count >= 128, let oldest = order.first { retire(oldest) }
            pending[id] = Pending(stream: stream, fields: fields)
            order.append(id)
        }
        fields["state"] = .string(sent ? "sent" : "failed")
        log.record("delivery", text, stream: stream, delivery: .object(fields))
    }

    func receipt(_ id: String, stream: UUID, accepted: Bool) {
        guard var item = pending[id], item.stream == stream, !item.accepted else { return }
        emit(item, state: accepted ? "accepted" : "rejected",
             text: accepted ? "Live acknowledged this update." : "Live rejected this update.")
        if !accepted || item.output { remove(id) }
        else {
            item.accepted = true
            pending[id] = item
        }
    }

    func observedOutput(stream: UUID, offset: Double) {
        for id in order {
            guard var item = pending[id], item.stream == stream, !item.output else { continue }
            emit(item, state: "output", text: item.accepted
                ? "First later Tutor transcript arrived after acknowledgment."
                : "First later Tutor transcript arrived before any acknowledgment.", offset: offset)
            if item.accepted { remove(id) }
            else {
                item.output = true
                pending[id] = item
            }
        }
    }

    func finish() {
        for id in order { retire(id) }
    }

    private func emit(_ item: Pending, state: String, text: String, offset: Double? = nil) {
        var fields = item.fields
        fields["state"] = .string(state)
        fields["elapsedMs"] = .number(Int(item.sent.duration(to: .now) / .milliseconds(1)))
        fields["afterOutput"] = .bool(item.output)
        log?.record("delivery", text, stream: item.stream, start: offset, delivery: .object(fields))
    }

    private func retire(_ id: String) {
        if let item = pending[id], !item.accepted {
            emit(item, state: "unconfirmed", text: "No acknowledgment recorded before tracking ended.")
        }
        remove(id)
    }

    private func remove(_ id: String) {
        pending[id] = nil
        order.removeAll { $0 == id }
    }
}
