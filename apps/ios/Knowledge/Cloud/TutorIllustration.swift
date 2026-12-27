import Foundation

nonisolated extension TutorBoard {
    var fitsTopicOverview: Bool {
        kind == "table" && columns.count == 3 && (2...6).contains(rows.count) &&
            rows.allSatisfy { $0.count == 3 && $0.allSatisfy { !$0.isEmpty } }
    }
}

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
    // Set locally only after the sealed sheet matches the learner's request.
    private(set) var overviewTitle: String?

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

    func sample(sharingInk: Bool) -> Sample {
        // The text model doesn't see ink. Keep freehand work local to this
        // visual. The learner can separately opt in to sharing board video.
        return Sample(reference: reference, work: work.withoutInk, boardID: board.id,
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
                                   version: Int, parent: TutorIllustration?, resumed: TutorIllustration?,
                                   ready: CloudJSON?, workspaces: Bool) async throws -> Self {
        let phrase = entry.phrase
        func validated(_ result: Self) throws -> Self {
            guard result.version == version, result.sessionID == entry.sessionID, result.streamID == phrase.streamID,
                  result.boardID == entry.boardID, result.promptVersion == entry.promptVersion,
                  result.phraseID == phrase.id, result.revision == phrase.revision, !result.reference.isEmpty,
                  result.board.id != entry.boardID, result.board.kind != "prompt", result.work.fits(result.board)
            else { throw KnowledgeAccountError.invalidResponse }
            var sheet = result
            let table = result.board
            sheet.overviewTitle = entry.topicOverview && result.restored != true && table.fitsTopicOverview ? table.title : nil
            return sheet
        }
        try Task.checkCancellation()
        if let ready, parent == nil, resumed == nil {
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
        if workspaces { fields["workspaceControls"] = .bool(true) }
        if entry.notebookVersion != nil { fields["sketchControls"] = .bool(true) }
        if entry.advanceLine {
            guard let parent, parent.canExtend, parent.board.id == entry.illustration?.boardID else {
                throw KnowledgeAccountError.invalidResponse
            }
            fields["advanceLine"] = .bool(true)
        }
        if let parent { fields["parent"] = await parent.sample(sharingInk: false).value() }
        if let resumed, let page = entry.notebookVersion {
            guard parent == nil, resumed.streamID != phrase.streamID, resumed.sessionID == entry.sessionID,
                  resumed.boardID == entry.boardID, resumed.promptVersion == entry.promptVersion,
                  resumed.board.sketch != nil else { throw KnowledgeAccountError.invalidResponse }
            fields["resumeSketch"] = .object([
                "streamID": .string(resumed.streamID.uuidString.lowercased()),
                "reference": .string(resumed.reference), "pageVersion": .number(page)
            ])
        }
        try Task.checkCancellation()
        let data = try await client.data(path + "/illustrations", method: "POST", body: .object(fields))
        let result = try await CloudCoding.decode(Self.self, data: data)
        try Task.checkCancellation()
        return try validated(result)
    }
}
