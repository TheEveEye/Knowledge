import Foundation

nonisolated enum ImportActivity: Sendable, Equatable {
    case processing, receiving, validating, saved

    var label: String {
        switch self {
        case .processing: "Processing this batch…"
        case .receiving: "Receiving concepts and facts…"
        case .validating: "Checking evidence and references…"
        case .saved: "Batch checked and saved"
        }
    }
}

nonisolated struct ExtractionProgress: Sendable {
    enum Stage: String, Sendable { case preparingSource, extracting, connecting, reviewing, naming, organizing, reconciling }
    let stage: Stage
    var completed: Int
    let total: Int
    var startedAt: Date = .now
    var receivedCharacters = 0
    var isRepairing = false
    var batches: [ImportBatchActivity] = []
    var feed: [ImportConceptFeedEntry] = []
    var stageCompleted = 0
    var stageTotal = 0
    var sourceSections: [ImportSourceSection] = []
    var activeWorkerCount: Int { batches.filter { $0.state == .active }.count }
}

nonisolated struct ImportBatchActivity: Sendable, Identifiable {
    enum State: Sendable { case queued, active, checked, failed, paused }
    let index: Int
    var state: State = .queued
    var label = "Queued"
    var location: String?
    var error: String?
    var isChecking = false
    // Older saved progress has no complete warning list.
    var reviewSegmentIDs: Set<String>?
    var id: Int { index }
}
