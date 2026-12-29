import Foundation

nonisolated enum ImportActivity: Sendable, Equatable {
    case processing, receiving, validating, saved

    var label: String {
        switch self {
        case .processing: "Processing this batch…"
        case .receiving: "Receiving concepts and facts…"
        case .validating: "Checking evidence and references…"
        case .saved: "Batch checked"
        }
    }
}

nonisolated struct ExtractionProgress: Sendable {
    enum Stage: String, Sendable {
        case preparingSource, mapping, extracting, connecting, reviewing, naming, organizing, reconciling, preparingCommit

        func title(phase: String) -> String {
            switch self {
            case .preparingSource: "Reading your material"
            case .mapping: "Building your study guide"
            case .extracting: "Reading your notes"
            case .reviewing:
                switch phase {
                case "directions": "Checking connection directions"
                case "sourceFollowup": "Rechecking changed passages"
                case "inferences": "Verifying inferred connections"
                default: "Checking against your notes"
                }
            case .naming: "Naming concepts"
            case .organizing: "Organizing topics"
            case .connecting, .reconciling: phase == "verify" ? "Verifying possible matches" : "Matching concepts"
            case .preparingCommit: phase == "changedInferences" ? "Verifying changed connections" : "Updating your subject"
            }
        }

        func countLabel(completed: Int, total: Int) -> String? {
            guard total > 0, self != .connecting else { return nil }
            let count = "\(min(total, max(0, completed)).formatted()) of \(total.formatted())"
            return switch self {
            case .preparingSource: total == 1 ? "\(count) page read" : "\(count) pages read"
            case .mapping: (Double(min(total, max(0, completed))) / Double(total))
                .formatted(.percent.precision(.fractionLength(0)).rounded(rule: .down)) + " organized"
            case .extracting: total == 1 ? "\(count) batch checked" : "\(count) batches checked"
            case .reviewing, .preparingCommit: total == 1 ? "\(count) check complete" : "\(count) checks complete"
            case .naming, .organizing, .connecting, .reconciling: total == 1 ? "\(count) concept" : "\(count) concepts"
            }
        }
    }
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
    var phase = ""
    var sectionCount = 0
    var previews: [ImportGuidePreview] = []
    var sourceSections: [ImportSourceSection] = []
    var activeWorkerCount: Int { batches.filter { $0.state == .active }.count }

    // Count each checked batch once, including when it spans several headings.
    // Legacy progress may contain examples only, which aren't totals.
    var provisionalCounts: ImportMaterialCounts? {
        var result = ImportMaterialCounts()
        for batch in batches where batch.state == .checked {
            guard let counts = batch.counts else { return nil }
            result.concepts += counts.concepts
            result.facts += counts.facts
            result.connections += counts.connections
        }
        return result
    }
}

nonisolated struct ImportGuidePreview: Sendable, Identifiable {
    let id: String
    let title: String
    let role: String
    let page: Int?
}

nonisolated struct ImportBatchActivity: Sendable, Identifiable {
    enum State: Sendable { case queued, active, checked, failed, paused }
    let index: Int
    var state: State = .queued
    var label = "Queued"
    var location: String?
    var error: String?
    var isChecking = false
    var counts: ImportMaterialCounts?
    // Older saved progress has no complete warning list.
    var reviewSegmentIDs: Set<String>?
    var id: Int { index }
}

nonisolated struct ImportMaterialCounts: Sendable {
    var concepts = 0
    var facts = 0
    var connections = 0

    var isEmpty: Bool { concepts == 0 && facts == 0 && connections == 0 }

    var labels: [String] {
        var parts: [String] = []
        if concepts > 0 { parts.append(concepts == 1 ? "1 concept" : "\(concepts.formatted()) concepts") }
        if facts > 0 { parts.append(facts == 1 ? "1 fact" : "\(facts.formatted()) facts") }
        if connections > 0 { parts.append(connections == 1 ? "1 connection" : "\(connections.formatted()) connections") }
        return parts
    }

    var summary: String { isEmpty ? "No items extracted" : labels.joined(separator: " · ") }
}
