nonisolated struct ImportSourceSection: Sendable, Identifiable {
    let id: String
    let title: String
    var segmentIDs: Set<String> = []
    var batchIndices: Set<Int> = []
}

nonisolated struct ImportSourceSummary: Sendable, Identifiable {
    nonisolated enum Status: String, Sendable {
        case waiting = "Waiting", reading = "Reading", checking = "Checking", checked = "Checked", preview = "Preview ready"
        case needsReview = "Needs review", needsAttention = "Needs attention", paused = "Paused"

        var symbol: String {
            switch self {
            case .waiting: "clock"
            case .reading: "doc.text"
            case .checking: "magnifyingglass"
            case .checked: "checkmark.circle"
            case .preview: "doc.text.magnifyingglass"
            case .needsReview, .needsAttention: "exclamationmark.circle"
            case .paused: "pause.circle"
            }
        }
    }

    let id: String
    let title: String
    let status: Status
    let examples: [String]
    let batches: [ImportBatchActivity]
    let hasReviewFlags: Bool

    static func make(progress: ExtractionProgress, isRunning: Bool) -> [Self] {
        let sectionForSegment = Dictionary(progress.sourceSections.flatMap { section in
            section.segmentIDs.map { ($0, section.id) }
        }, uniquingKeysWith: { first, _ in first })
        var cardsBySection: [String: [ImportConceptFeedEntry]] = [:]
        for card in progress.feed {
            let sectionIDs = Set(card.sourceSegmentIDs.compactMap { sectionForSegment[$0] })
            for id in sectionIDs { cardsBySection[id, default: []].append(card) }
        }
        let batchesByIndex = Dictionary(progress.batches.map { ($0.index, $0) }, uniquingKeysWith: { first, _ in first })
        let mapped = Set(progress.sourceSections.flatMap(\.batchIndices))
        // Earlier progress records can lack an outline. A checked batch must
        // remain readable even when its section metadata is missing.
        let ungrouped = progress.batches.filter { !mapped.contains($0.index) }.map { batch in
            let location = batch.location?.trimmed ?? ""
            return ImportSourceSection(id: "batch-\(batch.index)", title: location.isEmpty ? "Batch \(batch.index + 1)" : location,
                                       batchIndices: [batch.index])
        }
        return (progress.sourceSections + ungrouped).map { section in
            let cards = cardsBySection[section.id] ?? []
            var seen: Set<String> = [section.title.normalizedName]
            var sample: [String] = []
            for card in cards {
                let name = card.name.normalizedWhitespace
                guard !name.isEmpty, seen.insert(name.normalizedName).inserted else { continue }
                sample.append(name)
                if sample.count == 3 { break }
            }
            let batches = section.batchIndices.sorted().compactMap { batchesByIndex[$0] }
            let active = batches.filter { $0.state == .active }
            let hasReviewFlags = batches.contains { batch in
                guard batch.state == .checked else { return false }
                guard let ids = batch.reviewSegmentIDs else { return cards.contains(where: \.needsReview) }
                return section.segmentIDs.isEmpty ? !ids.isEmpty : !ids.isDisjoint(with: section.segmentIDs)
            }
            let status: Status
            if batches.contains(where: { $0.state == .failed }) { status = .needsAttention }
            else if !batches.isEmpty, batches.count == section.batchIndices.count,
                    batches.allSatisfy({ $0.state == .checked }) {
                if hasReviewFlags {
                    status = .needsReview
                } else if batches.contains(where: { $0.reviewSegmentIDs == nil }) {
                    // Legacy examples can prove a warning, but cannot rule one out.
                    status = .preview
                } else { status = .checked }
            } else if !isRunning { status = .paused }
            else if !active.isEmpty { status = active.allSatisfy(\.isChecking) ? .checking : .reading }
            else { status = .waiting }
            return .init(id: section.id, title: section.title, status: status, examples: sample,
                         batches: batches, hasReviewFlags: hasReviewFlags)
        }
    }
}
