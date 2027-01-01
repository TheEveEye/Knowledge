// Host check. Compile with CloudJSON.swift and TutorAudioReview.swift.
// The player and network are deliberately absent. These fixtures exercise
// the same decoding, playback and replay decisions as the phone.
import Foundation

struct TutorBoard: Decodable, Sendable {}
struct TutorBoardWork: Decodable, Sendable {}
enum KnowledgeAccountError: Error { case invalidResponse }
enum CloudDates {
    static func date(_ value: String) -> Date? {
        precondition(!value.hasPrefix("9999"), "Never schedule a timer for permanent audio.")
        return ISO8601DateFormatter().date(from: value)
    }
}
struct CloudClient: Sendable {
    let response: Data
    func decoded<T: Decodable>(_ type: T.Type, path: String) async throws -> T {
        try JSONDecoder().decode(type, from: response)
    }
    func json(_ path: String, method: String, body: CloudJSON) async throws -> CloudJSON {
        fatalError("The offline check must never send markers.")
    }
}

@main @MainActor struct CheckAudioReview {
    static func main() async throws {
        let id = UUID()
        let summary = try JSONDecoder().decode(TutorAudioReviewSummary.self, from: Data("""
            { "id":"\(id)", "status":"collecting", "problem":true, "retainsAudio":true,
              "diagnosticAudioReview":true, "notebookReview":true, "expiresAt":"9999-12-31T23:59:59.999Z" }
            """.utf8))
        precondition(summary.expiry == nil && summary.recordingID == id, "Reconnect even after an interrupted call.")
        let body = Data("""
            { "available":true, "id":"\(id)", "status":"failed", "issue":"provider", "revision":1,
              "expiresAt":"9999-12-31T23:59:59.999Z", "retainsAudio":true, "diagnosticAudioReview":true,
              "streams":[{ "id":"\(UUID())", "call":1, "durationMs":992000, "hasLearner":true, "hasTutor":true,
                "startedAt":"2026-12-31T12:00:00Z", "endedAt":"2026-12-31T12:16:32Z" }],
              "runs":[{ "revision":1, "startedAt":"2026-12-31T12:16:32Z", "elapsedMs":5000, "model":"fixture",
                "effort":"low", "policy":"fixture", "issue":"provider", "sections":2 }] }
            """.utf8)
        let failed = try await TutorAudioReview.fetch(summary, path: "/fixture", client: .init(response: body))
        precondition(failed.expiry == nil && failed.hasRecording && failed.canReplay)
        precondition(!failed.pending && failed.runs?.first?.sections == 2 && failed.currentObservations.isEmpty)
        let temporary = try JSONDecoder().decode(TutorAudioReviewSummary.self, from: Data("""
            { "id":"\(id)", "status":"collecting", "problem":false, "retainsAudio":false,
              "expiresAt":"2000-01-01T00:00:00Z" }
            """.utf8))
        precondition(temporary.recordingID == nil && temporary.expiry != nil)
        let suppressed = try await TutorAudioReview.fetch(temporary, path: "/fixture", client: .init(response: body))
        precondition(!suppressed.hasRecording && !suppressed.canReplay)
        print("Passed recording retention, reconnect, failed review playback, retry and expiry checks")
    }
}
