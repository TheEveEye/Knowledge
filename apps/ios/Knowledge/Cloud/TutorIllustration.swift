import Foundation

/// A supporting visual belongs to one spoken exercise. It never replaces
/// the board or the answers used by a formal check.
nonisolated struct TutorIllustration: Decodable, Sendable {
    let sessionID: UUID
    let version: Int
    let streamID: UUID
    let boardID: String
    let promptVersion: Int
    let phraseID: UUID
    let revision: Int
    let reference: String
    let board: TutorBoard
    var work: TutorBoardWork
    let restored: Bool?

    nonisolated struct Sample: Sendable {
        let reference: String
        let work: TutorBoardWork
        let boardID: String
        let readings: CloudJSON?
        let canExtend: Bool

        func value() async -> CloudJSON {
            .object(["reference": .string(reference), "work": await work.wireValue()])
        }
    }

    var sample: Sample { sample(sharingInk: false) }

    func sample(sharingInk: Bool) -> Sample {
        // The text model doesn't see ink. Keep freehand work local to this
        // visual. The learner can separately opt in to sharing board video.
        var copy = work
        copy.strokes = []
        return Sample(reference: reference, work: copy, boardID: board.id,
                      readings: sharingInk ? work.inkReadings(on: board) : nil, canExtend: canExtend)
    }

    var canExtend: Bool {
        guard restored != true, let stage = board.progression else { return false }
        return stage.index < stage.count
    }

    func belongs(to lesson: TutorSession, stream: UUID) -> Bool {
        lesson.id == sessionID && lesson.board.id == boardID && lesson.current?.version == promptVersion &&
            streamID == stream && !lesson.finished && !lesson.outdated
    }

    @concurrent nonisolated private static func unpack(_ value: CloudJSON) async throws -> Self {
        try JSONDecoder().decode(Self.self, from: JSONEncoder().encode(value))
    }

    @MainActor static func request(client: CloudClient, path: String, entry: TutorLiveJournal.Entry,
                                   version: Int, parent: TutorIllustration?, ready: CloudJSON?) async throws -> Self {
        let phrase = entry.phrase
        func validated(_ result: Self) throws -> Self {
            guard result.version == version, result.sessionID == entry.sessionID, result.streamID == phrase.streamID,
                  result.boardID == entry.boardID, result.promptVersion == entry.promptVersion,
                  result.phraseID == phrase.id, result.revision == phrase.revision, !result.reference.isEmpty,
                  result.board.id != entry.boardID, result.board.kind != "prompt", result.work.fits(result.board)
            else { throw KnowledgeAccountError.invalidResponse }
            return result
        }
        try Task.checkCancellation()
        if let ready, parent == nil {
            let result = try await unpack(ready)
            try Task.checkCancellation()
            return try validated(result)
        }
        // A request to return never creates a replacement via inference.
        guard entry.workspace != .restore else { throw KnowledgeAccountError.invalidResponse }
        var fields: [String: CloudJSON] = [
            "curveControls": .bool(true),
            "activityControls": .bool(true),
            "stepControls": .bool(true),
            "operationID": .string(UUID().uuidString.lowercased()), "expectedVersion": .number(version),
            "boardID": .string(entry.boardID), "promptVersion": .number(entry.promptVersion),
            "streamID": .string(phrase.streamID.uuidString.lowercased()), "receiptToken": .string(entry.receipt),
            "phraseID": .string(phrase.id.uuidString.lowercased()), "revision": .number(phrase.revision)
        ]
        if entry.advanceLine {
            guard let parent, parent.canExtend, parent.board.id == entry.illustration?.boardID else {
                throw KnowledgeAccountError.invalidResponse
            }
            fields["advanceLine"] = .bool(true)
        }
        if let parent { fields["parent"] = await parent.sample.value() }
        try Task.checkCancellation()
        let data = try await client.data(path + "/illustrations", method: "POST", body: .object(fields))
        let result = try await CloudCoding.decode(Self.self, data: data)
        try Task.checkCancellation()
        return try validated(result)
    }
}
