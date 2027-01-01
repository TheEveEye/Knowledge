import Foundation

nonisolated struct TutorAudioReviewSummary: Decodable, Sendable {
    let id: UUID
    let status: String
    let expiresAt: String
    let problem: Bool
    let retainsAudio: Bool?
    let diagnosticAudioReview: Bool?
    let notebookReview: Bool?

    // A diagnostic recording is retained until deletion. Never schedule
    // a local expiration timer for the server's placeholder timestamp.
    var expiry: Date? { diagnosticAudioReview == true ? nil : CloudDates.date(expiresAt) }

    var recordingID: UUID? {
        guard status == "collecting" else { return nil }
        if diagnosticAudioReview == true { return id }
        guard let expiry, expiry > .now else { return nil }
        return id
    }
}

/// Timing hints only. These are never a source of audio and never enable capture.
/// Keep the original route across a change of goal on the same connection.
@MainActor final class TutorRecordingMarkers {
    let client: CloudClient
    let path: String
    let recordingID: UUID
    let streamID: UUID
    private var start = ContinuousClock.now
    private var events: [CloudJSON] = []

    init(client: CloudClient, path: String, recordingID: UUID, streamID: UUID) {
        self.client = client
        self.path = path
        self.recordingID = recordingID
        self.streamID = streamID
    }

    var elapsedMs: Int { Int(start.duration(to: .now) / .milliseconds(1)) }

    func mark(_ kind: String) {
        guard events.count < 511 || kind == "ended" else { return }
        if kind == "connected" { start = .now }
        events.append(.object(["kind": .string(kind), "elapsedMs": .number(min(43_200_000, max(0, elapsedMs)))]))
    }

    func finish() {
        mark("ended")
        let body: CloudJSON = .object(["recordingID": .string(recordingID.uuidString.lowercased()),
                                       "streamID": .string(streamID.uuidString.lowercased()), "events": .array(events)])
        // Closing the peer and saving the ordinary transcript must never wait
        // for markers. Missing markers are visible in the review timeline.
        Task { [client, path] in
            _ = try? await client.json(path + "/audio-review/markers", method: "POST", body: body)
        }
    }
}

nonisolated struct TutorAudioReview: Decodable, Sendable {
    struct Stream: Decodable, Sendable, Identifiable {
        let id: UUID
        let call: Int
        let durationMs: Int
        let issue: String?
        let startedAt: String
        let endedAt: String?
        let hasLearner: Bool
        let hasTutor: Bool

        var playable: Bool { endedAt != nil && durationMs > 0 && (hasLearner || hasTutor) }
        var tracks: String {
            switch (hasLearner, hasTutor) {
            case (true, true): "Both tracks"
            case (true, false): "Microphone only"
            case (false, true): "Tutor only"
            default: "No audio"
            }
        }
    }

    struct Range: Decodable, Sendable, Hashable {
        let call: Int
        let startMs: Int
        let endMs: Int
    }

    struct Observation: Decodable, Sendable {
        let title: String
        let observation: String
        let moments: [Int]
        let goals: [Int]
        let audio: [Range]
    }

    struct Run: Decodable, Sendable, Identifiable {
        var id: Int { revision }
        let revision: Int
        let startedAt: String
        let elapsedMs: Int
        let model: String
        let effort: String
        let policy: String
        let inputDigest: String?
        let dispatched: Bool?
        let sections: Int?
        let issue: String?
        let observations: [Observation]?
        let withheld: Int?
        let inputTokens: Int?
        let outputTokens: Int?
        let estimatedUSD: Double?
    }

    struct Moment: Decodable, Sendable, Identifiable {
        let id: Int
        let goal: Int
        let kind: String
        let text: String
        let role: String?
        let board: Int?
        let call: Int?
        let startMs: Int?
        let endMs: Int?
        let uncertain: Bool?
        let retired: Bool?

        var label: String {
            let speaker = role == "learner" ? "You" : (role == "tutor" ? "Tutor" : "Lesson")
            return [speaker, kind, call.map { "Call \($0)" }, startMs.map(audioTime), uncertain == true ? "Uncertain" : nil,
                    retired == true ? "Replaced" : nil].compactMap { $0 }.joined(separator: " · ")
        }
    }

    struct Goal: Decodable, Sendable, Identifiable {
        struct Criterion: Decodable, Sendable {
            let meaning: String
            let excerpts: [String]
        }
        struct Settings: Decodable, Sendable {
            let mode: String
            let scope: String
            let practice: String
            let feedback: String
        }
        let id: Int
        let title: String
        let version: String
        let topic: String
        let intent: String
        let question: String
        let candidateOnly: Bool?
        let concepts: [String]
        let prerequisites: [String]
        let criteria: [Criterion]
        let teaching: [String]
        let settings: Settings
    }

    struct Board: Decodable, Sendable, Identifiable {
        let id: Int
        let board: TutorBoard
        let work: TutorBoardWork
        let offered: Bool
        let topicOverview: Bool?
    }

    struct Call: Decodable, Sendable {
        struct Event: Decodable, Sendable {
            let kind: String
            let atMs: Int
            let lengthMs: Int?

            var label: String {
                switch kind {
                case "session.started": "Live session started"
                case "session.input_audio.muted", "Phone · muted": "Microphone muted"
                case "session.input_audio.unmuted", "Phone · unmuted": "Microphone unmuted"
                case "Phone · connected": "Device connected"
                case "Phone · ended": "Voice stopped"
                case "Phone · stoppedSharing": "Sharing stopped"
                case "Phone · sharing": "Sharing started"
                case "Phone · interrupted": "Audio interrupted"
                case "Phone · board": "Task changed"
                case "Phone · overlap": "Possible overlap"
                default: kind.prefix(1).uppercased() + kind.dropFirst()
                }
            }
        }
        let call: Int
        let events: [Event]
    }

    struct Context: Decodable, Sendable {
        let subject: String
        let goals: [Goal]
        let boards: [Board]
        let moments: [Moment]
        let calls: [Call]
        let warnings: [String]
    }

    let available: Bool
    private(set) var retainsAudio: Bool?
    let diagnosticAudioReview: Bool?
    let id: UUID?
    let status: String?
    let revision: Int?
    let issue: String?
    let expiresAt: String?
    let streams: [Stream]?
    let runs: [Run]?
    let context: Context?

    var expiry: Date? { diagnosticAudioReview == true ? nil : expiresAt.flatMap(CloudDates.date) }
    var pending: Bool { ["collecting", "queued", "preparing", "assessing"].contains(status ?? "") }
    // Older reviews predate the retention flag and still have playable streams.
    var allowsPlayback: Bool { retainsAudio != false }
    var hasRecording: Bool { available && allowsPlayback && streams?.contains(where: { $0.playable }) == true }
    var canReplay: Bool { allowsPlayback && (status == "complete" || status == "failed") }

    // A previous run can still be inspected during a retry. Only preview
    // observations that belong to this completed revision in the recap.
    var currentObservations: [Observation] {
        guard available, status == "complete", issue == nil, let revision,
              let run = runs?.first(where: { $0.revision == revision }), run.issue == nil else { return [] }
        return run.observations ?? []
    }

    @MainActor static func fetch(_ summary: TutorAudioReviewSummary, path: String, client: CloudClient) async throws -> Self {
        var result = try await client.decoded(Self.self, path: path)
        try Task.checkCancellation()
        guard !result.available || result.id == summary.id else { throw KnowledgeAccountError.invalidResponse }
        if summary.retainsAudio == false { result.retainsAudio = false }
        return result
    }

    var title: String {
        switch status {
        case "collecting": "Awaiting lesson finish"
        case "queued": "Queued"
        case "preparing": "Preparing recordings"
        case "assessing": "Listening to the lesson"
        case "complete": "Review complete"
        case "incomplete": "Incomplete recording"
        case "oversize": "Review limit reached"
        case "failed": "Review failed"
        default: "Review unavailable"
        }
    }

    static func problem(_ code: String) -> String {
        switch code {
        case "missingCall": "A voice connection could not be matched to the recording."
        case "storageLimit": "Recording stopped at the storage limit."
        case "disconnected", "lateAttach": "The recording connection broke or started too late."
        case "shutdown", "interrupted": "The review stopped before it could finish."
        case "noAudio", "noCall": "No audio was recorded."
        case "missingTrack": "A call is missing one or both audio tracks."
        case "storage", "unreadable", "invalidAudio": "Part of the recording could not be processed."
        case "oversize": "The lesson exceeds the audio review limit."
        case "allowance": "The server API allowance is unavailable."
        case "authorization": "The server could not authorize this audio request."
        case "providerInput": "The audio request was rejected."
        case "response": "The review could not be verified against this lesson."
        case "provider": "The audio service did not return a usable review."
        default: "The lesson could not be prepared for review."
        }
    }
}

nonisolated func audioTime(_ ms: Int) -> String {
    String(format: "%d:%02d", ms / 60_000, (ms / 1000) % 60)
}

nonisolated func evidenceTime(_ ms: Int) -> String {
    audioTime(ms) + "." + String((ms % 1000) / 100)
}
