import SwiftUI

struct CloudImportFundingLabel: View {
    let selection: CloudJSON
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        LabeledContent("Save checks", value: library.aiSelectionSummary(selection))
            .font(.subheadline)
    }
}

/// Display data that changes only when the server publishes new material.
private struct ImportReviewSource {
    let existingWarnings: [CloudJSON]
    let changedIDs: Set<UUID>
    let previousTargets: [UUID: CloudJSON]
    let topics: [UUID: TopicRecord]
    var paths: [UUID: String] = [:]
    var savedNames: [UUID: String] = [:]
    var savedFacts: [UUID: CloudEntity] = [:]
    var savedPlacements: [UUID: ConceptPlacementRecord] = [:]
    var proposals: [ConceptPlacementRecord] = []

    init(saved: CloudJSON, entries: [CloudEntity]) {
        existingWarnings = saved.value("existingFactReviews").array
        let warningIDs = Set(existingWarnings.compactMap { UUID(uuidString: $0.text("factID")) })
        changedIDs = Set(saved.value("changedDecisionIDs").array.compactMap { $0.string.flatMap(UUID.init(uuidString:)) })
        // Null means there was no accepted merge. Older drafts can omit the key.
        previousTargets = saved.value("previousMergeTargets").object.reduce(into: [:]) { result, pair in
            if let id = UUID(uuidString: pair.key) { result[id] = pair.value }
        }
        var byID: [UUID: TopicRecord] = [:]
        for entry in entries {
            if entry.kind == "concept" { savedNames[entry.id] = entry.title }
            if entry.kind == "fact", warningIDs.contains(entry.id) { savedFacts[entry.id] = entry }
            guard !entry.isRetired else { continue }
            if entry.kind == "topic" {
                byID[entry.id] = Self.topic(entry.id, .object(entry.fields))
            } else if entry.kind == "placement", let placement = Self.placement(.object(entry.fields)) {
                savedPlacements[placement.conceptID] = placement
            }
        }
        for entry in saved.value("entries").array {
            let record = entry.value("record")
            switch record.text("kind") {
            case "topic":
                if let id = UUID(uuidString: record.text("id")), byID[id] == nil {
                    byID[id] = Self.topic(id, record.value("fields"))
                }
            case "placement":
                if let placement = Self.placement(record.value("fields")) { proposals.append(placement) }
            default: break
            }
        }
        topics = byID
        for topic in topics.values {
            paths[topic.id] = TopicTree.path(for: topic.id, byID: byID)
        }
    }

    private static func topic(_ id: UUID, _ fields: CloudJSON) -> TopicRecord {
        .init(id: id, parentTopicID: UUID(uuidString: fields.text("parentID")),
              name: fields.value("name").string ?? "Topic", sortOrder: fields.value("sortOrder").int)
    }

    private static func placement(_ fields: CloudJSON) -> ConceptPlacementRecord? {
        guard let id = UUID(uuidString: fields.text("conceptID")) else { return nil }
        return .init(conceptID: id, topicID: UUID(uuidString: fields.text("topicID")), reason: fields.value("reason").string)
    }
}

/// Resolves only the presentation. The editor keeps the student's direct
/// decision, including any explicit lock on that decision.
private struct ImportReviewIndex {
    private enum Destination {
        case target(UUID), excluded, cycle
    }

    private let source: ImportReviewSource
    private let destinations: [UUID: Destination]
    let concepts: [UUID: DraftConcept]
    let facts: [UUID: [DraftFact]]
    let placements: [UUID: ConceptPlacementRecord]
    let topics: [ImportTopicSummary]
    let flagCounts: [UUID?: Int]

    init(draft: ImportDraft, source: ImportReviewSource) {
        self.source = source
        let concepts = Dictionary(draft.concepts.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let facts = Dictionary(grouping: draft.facts, by: \.conceptID)
        let destinations = Self.resolveMerges(concepts)
        self.concepts = concepts
        self.facts = facts
        self.destinations = destinations

        func destination(_ id: UUID) -> UUID {
            if case let .target(target) = destinations[id] { return target }
            return id
        }
        // The first placement for a merged concept wins in draft order.
        // An existing placement takes priority, including a locked Unsorted.
        var proposed: [UUID: ConceptPlacementRecord] = [:]
        for placement in source.proposals {
            let id = destination(placement.conceptID)
            if proposed[id] == nil { proposed[id] = placement }
        }
        var placements: [UUID: ConceptPlacementRecord] = [:]
        for concept in draft.concepts {
            let id = destination(concept.id)
            if let placement = source.savedPlacements[id] ?? proposed[id] {
                placements[concept.id] = .init(conceptID: concept.id, topicID: placement.topicID, reason: placement.reason)
            }
        }
        self.placements = placements
        let summaries = ImportTopicSummary.make(topics: source.topics, placements: placements,
                                                 concepts: draft.concepts.map { ($0.id, $0.name) })
        var counts: [UUID?: Int] = [:]
        var flagged: [ImportTopicSummary] = [], remaining: [ImportTopicSummary] = []
        for topic in summaries {
            var count = 0
            for id in topic.conceptIDs {
                if concepts[id]?.reviewReason != nil { count += 1 }
                count += facts[id]?.count(where: { $0.reviewReason != nil }) ?? 0
            }
            counts[topic.id] = count
            if count > 0 { flagged.append(topic) } else { remaining.append(topic) }
        }
        flagCounts = counts
        topics = flagged + remaining
    }

    // Cache every visited alias. An incomplete edit may temporarily create a
    // cycle or exclude a target. Never follow it indefinitely or mutate the form.
    private static func resolveMerges(_ concepts: [UUID: DraftConcept]) -> [UUID: Destination] {
        var resolved: [UUID: Destination] = [:]
        for concept in concepts.values where concept.selected && concept.acceptMerge && resolved[concept.id] == nil {
            var id = concept.id, path: Set<UUID> = []
            let result: Destination
            while true {
                if let cached = resolved[id] { result = cached; break }
                guard let entry = concepts[id] else { result = .target(id); break }
                guard entry.selected else { result = .excluded; break }
                guard entry.acceptMerge, let target = entry.mergeTargetID else { result = .target(id); break }
                guard path.insert(id).inserted else { result = .cycle; break }
                id = target
            }
            for alias in path { resolved[alias] = result }
        }
        return resolved
    }

    func path(for conceptID: UUID) -> String {
        placements[conceptID]?.topicID.flatMap { source.paths[$0] } ?? "Unsorted"
    }

    func conceptName(_ id: UUID, identifyDraft: Bool = false) -> String {
        if let match = concepts[id] { return identifyDraft ? "\(match.name) (this import)" : match.name }
        return source.savedNames[id] ?? "Unavailable concept"
    }

    func proposedTargetName(_ concept: DraftConcept) -> String? {
        guard let id = concept.mergeTargetID else { return nil }
        if case let .target(target) = destinations[id], target != concept.id {
            return conceptName(target, identifyDraft: true)
        }
        return conceptName(id, identifyDraft: true)
    }

    func previousMergeSummary(_ concept: DraftConcept) -> String? {
        guard let previous = source.previousTargets[concept.id] else { return nil }
        // Warnings and inclusion changes can also appear in changedDecisionIDs.
        // Compare actual IDs, since different concepts may share a name.
        let current: UUID?
        if case let .target(id) = destinations[concept.id] { current = id } else { current = nil }
        if previous == .null { return current == nil ? nil : "No merge" }
        guard let target = previous.string.flatMap(UUID.init(uuidString:)) else { return nil }
        guard target != current else { return nil }
        // The prior ID was already resolved by the server before this revision.
        return "Merge with \(conceptName(target, identifyDraft: true))"
    }

    func mergeSummary(_ concept: DraftConcept) -> String {
        guard concept.selected else { return "Excluded" }
        switch destinations[concept.id] {
        case .target(let id): return "Merge with \(conceptName(id, identifyDraft: true))"
        case .cycle: return "Merge cycle"
        case .excluded: return "Merge target excluded"
        case nil:
            guard let target = proposedTargetName(concept) else { return "Keep separate" }
            return "Keep separate from \(target)"
        }
    }
}

struct CloudImportReviewSections: View {
    let editor: CloudImportEditor
    let title: String
    let onRecheck: (CloudJSON) -> Void
    var isRechecking = false
    @Binding var evidence: EvidencePresentation?
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        // Only the child reads editor.draft, so typing does not re-index the
        // saved subject and the server's copy of every draft entry.
        let row = library.drafts.first { $0.text("id") == editor.importID } ?? .null
        ImportReviewContent(editor: editor, title: title, onRecheck: onRecheck, isRechecking: isRechecking,
                            evidence: $evidence, selection: row.value("selection"),
                            source: ImportReviewSource(saved: row.value("draft"), entries: library.entries))
    }
}

private struct ImportReviewContent: View {
    let editor: CloudImportEditor
    let title: String
    let onRecheck: (CloudJSON) -> Void
    let isRechecking: Bool
    @Binding var evidence: EvidencePresentation?
    let selection: CloudJSON
    let source: ImportReviewSource
    @Environment(CloudLibraryStore.self) private var library
    @State private var recheckSelection: CloudJSON?

    var body: some View {
        let draft = editor.draft
        let index = ImportReviewIndex(draft: draft, source: source)
        let flaggedConcepts = draft.concepts.filter { $0.reviewReason != nil }
        let flaggedFacts = draft.facts.filter { $0.reviewReason != nil }
        let flaggedConnections = draft.connections.filter { $0.reviewReason != nil }
        let flaggedEntries = flaggedConcepts.count + flaggedFacts.count + flaggedConnections.count
        let uncertain = draft.passagesNeedingReview.count
        let issues = flaggedEntries + uncertain + source.existingWarnings.count { !$0.value("reviewed").flag }
        Group {
            Section {
                Text(title).font(.headline)
                let concepts = draft.concepts.count(where: \.selected)
                let facts = draft.facts.count(where: \.selected)
                let connections = draft.connections.count(where: \.selected)
                Text([concepts == 1 ? "1 concept" : "\(concepts) concepts",
                      facts == 1 ? "1 fact" : "\(facts) facts",
                      connections == 1 ? "1 connection" : "\(connections) connections"].joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
                if issues > 0 { ReviewFlag(text: issues == 1 ? "1 issue needs review." : "\(issues) issues need review.") }
                CloudImportFundingLabel(selection: selection)
                Button {
                    if selection.text("funding") == "api" || selection != library.selection(for: "import").json {
                        recheckSelection = selection
                    } else { onRecheck(selection) }
                } label: {
                    ActionProgressLabel(
                        title: isRechecking ? "Rechecking source…" : "Recheck with source",
                        systemImage: "text.magnifyingglass",
                        isBusy: isRechecking
                    )
                }
                .disabled(editor.requiresReview || selection == .null)
                .confirmationDialog("Recheck with source?", isPresented: Binding(
                    get: { recheckSelection != nil }, set: { if !$0 { recheckSelection = nil } }
                ), titleVisibility: .visible, presenting: recheckSelection) { approved in
                    Button("Recheck with source") { onRecheck(approved) }
                    Button("Cancel", role: .cancel) {}
                } message: { approved in
                    Text("This recheck will use \(library.aiSelectionSummary(approved)).")
                }
            }
            reviewNotes(index)
            if flaggedEntries > 0 {
                Section("Needs review") {
                    ForEach(flaggedConcepts) { concept in
                        NavigationLink { Form { conceptFields(concept, index) } } label: { issueLabel(concept.name, reason: concept.reviewReason ?? "") }
                    }
                    ForEach(flaggedFacts) { fact in
                        NavigationLink { Form { factFields(fact) } } label: { issueLabel(fact.statement, reason: fact.reviewReason ?? "") }
                    }
                    ForEach(flaggedConnections) { connection in
                        NavigationLink { Form { connectionFields(connection, index) } } label: { issueLabel(connection.explanation, reason: connection.reviewReason ?? "") }
                    }
                }
            }
            let suggestions = draft.concepts.filter { $0.resolutionSuggestion?.status == .pending || index.placements[$0.id]?.reason != nil }
            if !suggestions.isEmpty {
                Section("Optional suggestions") {
                    ForEach(suggestions) { concept in
                        NavigationLink { Form { conceptFields(concept, index) } } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(concept.name)
                                let pending = concept.resolutionSuggestion.flatMap { $0.status == .pending ? $0.rationale : nil }
                                Text(pending ?? index.placements[concept.id]?.reason ?? "Topic suggestion")
                                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                }
            }
            if !source.existingWarnings.isEmpty {
                Section("Existing facts to revisit") {
                    ForEach(Array(source.existingWarnings.enumerated()), id: \.offset) { _, warning in
                        let fact = UUID(uuidString: warning.text("factID")).flatMap { source.savedFacts[$0] }
                        VStack(alignment: .leading, spacing: 8) {
                            Text(fact?.text("statement") ?? "Saved fact unavailable").font(.headline)
                            ReviewFlag(text: warning.text("reason"))
                            if let fact { Button("View source") { evidence = fact.evidencePresentation }.buttonStyle(.borderless) }
                            let review = CloudImportEditor.Review.fact(warning.text("factID"))
                            let reviewed = warning.value("reviewed").flag
                            CloudActionButton(reviewed ? "Reopen review" : "Mark as reviewed", key: review.actionKey(for: editor.importID)) {
                                try await editor.acknowledge(review, reviewed: !reviewed)
                            }.buttonStyle(.borderless).disabled(editor.requiresReview)
                        }
                    }
                }
            }
            Section("Review by topic") {
                ForEach(index.topics) { topic in
                    DisclosureGroup {
                        ForEach(topic.conceptIDs.compactMap { index.concepts[$0] }) { concept in
                            DisclosureGroup {
                                conceptFields(concept, index)
                                ForEach(index.facts[concept.id] ?? []) { fact in factFields(fact) }
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Label(concept.name, systemImage: concept.selected ? "checkmark.circle.fill" : "circle")
                                    Text(concept.explanation).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                                    Label(index.path(for: concept.id), systemImage: "folder").font(.caption).foregroundStyle(.secondary)
                                    if let reason = concept.reviewReason { ReviewFlag(text: reason) }
                                    if concept.mergeTargetID != nil { Text(index.mergeSummary(concept)).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(topic.name).font(.headline)
                            Text(topic.examples.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                            if let flags = index.flagCounts[topic.id], flags > 0 {
                                ReviewFlag(text: flags == 1 ? "1 entry needs review" : "\(flags) entries need review")
                            }
                        }.padding(.vertical, 4)
                    }.accessibilityHint("Shows the concepts and facts in this topic")
                }
            }
            if !editor.draft.connections.isEmpty {
                Section("Connections") {
                    DisclosureGroup(draft.connections.count == 1 ? "Review 1 connection" : "Review \(draft.connections.count) connections") {
                        if editor.draft.connections.contains(where: \.isInferred) { Button("Include suggested connections") { ReviewSelection.includeSuggested(draft: &editor.draft); editor.edited() } }
                        ForEach(draft.connections) { connection in connectionFields(connection, index) }
                    }
                }
            }
            Section("Passage coverage") {
                Text("\(draft.coverage.count { $0.disposition == .extracted }) extracted · \(draft.coverage.count { $0.disposition == .excluded }) excluded · \(uncertain) need review").font(.callout)
                DisclosureGroup("Inspect excluded and uncertain passages") {
                    ForEach(editor.draft.coverage.filter { $0.disposition != .extracted }, id: \.segmentID) { decision in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(decision.reason).foregroundStyle(.secondary)
                            Button("View source") { evidence = .init(references: [.init(sourceID: editor.draft.sourceID, segmentID: decision.segmentID, quote: "")]) }
                            if decision.disposition == .uncertain {
                                let review = CloudImportEditor.Review.passage(decision.segmentID)
                                let reviewed = draft.reviewedPassageIDs.contains(decision.segmentID)
                                CloudActionButton(reviewed ? "Reopen review" : "Mark as reviewed", key: review.actionKey(for: editor.importID),
                                                  systemImage: reviewed ? "arrow.uturn.backward" : "checkmark.circle") {
                                    try await editor.acknowledge(review, reviewed: !reviewed)
                                }.buttonStyle(.borderless).disabled(editor.requiresReview)
                            }
                        }
                    }
                }
            }
        }
    }
    @ViewBuilder private func reviewNotes(_ index: ImportReviewIndex) -> some View {
        let changed = source.changedIDs
        let notes = editor.draft.processingNotes
        if !notes.isEmpty || !changed.isEmpty {
            Section(changed.isEmpty ? "Import notes" : "Changes to review") {
                ForEach(notes.indices, id: \.self) { index in Text(notes[index]).font(.callout) }
                ForEach(editor.draft.concepts.filter { changed.contains($0.id) }) { concept in
                    NavigationLink { Form { conceptFields(concept, index) } } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Label(concept.name, systemImage: concept.selected ? "checkmark.circle.fill" : "circle")
                            if let previous = index.previousMergeSummary(concept) {
                                LabeledContent("Before", value: previous)
                                LabeledContent("Now", value: index.mergeSummary(concept))
                            } else {
                                Text(index.mergeSummary(concept)).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                ForEach(editor.draft.facts.filter { changed.contains($0.id) }) { fact in
                    NavigationLink { Form { factFields(fact) } } label: {
                        Label(fact.statement, systemImage: fact.selected ? "checkmark.circle.fill" : "circle")
                    }
                }
                ForEach(editor.draft.connections.filter { changed.contains($0.id) }) { connection in
                    NavigationLink { Form { connectionFields(connection, index) } } label: {
                        let label = "\(index.conceptName(connection.fromConceptID)) \(connection.kind.label) \(index.conceptName(connection.toConceptID))"
                        Label(label, systemImage: connection.selected ? "checkmark.circle.fill" : "circle")
                    }
                }
            }
        }
    }
    private func issueLabel(_ title: String, reason: String) -> some View {
        VStack(alignment: .leading, spacing: 6) { ReviewFlag(text: "Needs review"); Text(title).foregroundStyle(.primary); Text(reason).font(.caption).foregroundStyle(.secondary).lineLimit(2) }.padding(.vertical, 4)
    }
    private func conceptFields(_ fallback: DraftConcept, _ index: ImportReviewIndex) -> some View {
        ConceptReviewFields(value: Binding(get: { editor.draft.concepts.first { $0.id == fallback.id } ?? fallback }, set: { value in
            guard let index = editor.draft.concepts.firstIndex(where: { $0.id == fallback.id }) else { return }; editor.draft.concepts[index] = value; editor.edited()
        }), target: index.proposedTargetName(fallback), onSelect: {
            ReviewSelection.concept(fallback.id, selected: $0, draft: &editor.draft); editor.edited()
        }, onEvidence: { evidence = .init(references: fallback.evidence) }, onResolutionEvidence: { evidence = .init(references: $0) })
    }
    private func factFields(_ fallback: DraftFact) -> some View {
        FactReviewFields(value: Binding(get: { editor.draft.facts.first { $0.id == fallback.id } ?? fallback }, set: { value in
            guard let index = editor.draft.facts.firstIndex(where: { $0.id == fallback.id }) else { return }; editor.draft.facts[index] = value; editor.edited()
        }), onSelect: { ReviewSelection.fact(fallback.id, selected: $0, draft: &editor.draft); editor.edited() }, onEvidence: { evidence = .init(references: fallback.evidence) })
    }
    private func connectionFields(_ fallback: DraftConnection, _ index: ImportReviewIndex) -> some View {
        return ConnectionReviewFields(value: Binding(get: { editor.draft.connections.first { $0.id == fallback.id } ?? fallback }, set: { value in
            guard let index = editor.draft.connections.firstIndex(where: { $0.id == fallback.id }) else { return }; editor.draft.connections[index] = value; editor.edited()
        }), from: index.conceptName(fallback.fromConceptID), to: index.conceptName(fallback.toConceptID), onSelect: { ReviewSelection.connection(fallback.id, selected: $0, draft: &editor.draft); editor.edited() }, onEvidence: { evidence = .init(references: fallback.evidence) })
    }
}
