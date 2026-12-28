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
struct ImportReviewSource {
    let materials: [CloudJSON]
    var excludedPassages = Set<String>()
    var passageTitles: [String: String] = [:]
    let existingWarnings: [CloudJSON]
    let changedIDs: Set<UUID>
    let previousTargets: [UUID: CloudJSON]
    let topics: [UUID: TopicRecord]
    var paths: [UUID: String] = [:]
    var savedNames: [UUID: String] = [:]
    var savedFacts: [UUID: CloudEntity] = [:]
    var savedPlacements: [UUID: ConceptPlacementRecord] = [:]
    var proposals: [ConceptPlacementRecord] = []
    var savedTopicIDs: Set<UUID> = []
    var draftTopicIDs: Set<UUID> = []

    init(saved: CloudJSON, entries: [CloudEntity]) {
        materials = saved.value("materials").array
        for item in materials {
            for part in item.value("parts").array {
                let key = part.text("segmentID")
                let page = part.value("page").int
                let title = part.text("visibility") == "open" ? String(item.text("title").prefix(80)) : materialKind(part.text("role"))
                passageTitles[key] = page > 0 ? "Page \(page) · \(title)" : title
                if !item.value("selected").flag || part.text("visibility") == "private" { excludedPassages.insert(key) }
            }
        }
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
                savedTopicIDs.insert(entry.id)
            } else if entry.kind == "placement", let placement = Self.placement(.object(entry.fields)) {
                savedPlacements[placement.conceptID] = placement
            }
        }
        for entry in saved.value("entries").array {
            let record = entry.value("record")
            if entry.value("selected").flag {
                for ref in record.value("fields").value("evidence").array {
                    excludedPassages.remove(ref.text("segmentID"))
                }
            }
            switch record.text("kind") {
            case "topic":
                if let id = UUID(uuidString: record.text("id")), byID[id] == nil {
                    byID[id] = Self.topic(id, record.value("fields"))
                    if entry.value("selected").flag, !record.value("isRetired").flag { draftTopicIDs.insert(id) }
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
        // A locked placement can retain the original suggestion's rationale.
        // Do not attribute that rationale to the student's chosen destination.
        return .init(conceptID: id, topicID: UUID(uuidString: fields.text("topicID")),
                     reason: fields.value("isLocked").flag ? nil : fields.value("reason").string)
    }
}

/// Resolves only the presentation. The editor keeps the student's direct
/// decision, including any explicit lock on that decision.
struct ImportReviewIndex {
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
    let movable: Set<UUID>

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
        var movable: Set<UUID> = []
        for concept in draft.concepts {
            let id = destination(concept.id)
            if concept.selected, !concept.acceptMerge, source.savedPlacements[id] == nil,
               proposed[id] == nil || proposed[id]?.conceptID == concept.id {
                movable.insert(concept.id)
            }
            if let placement = source.savedPlacements[id] ?? proposed[id] {
                placements[concept.id] = .init(conceptID: concept.id, topicID: placement.topicID, reason: placement.reason)
            }
        }
        self.placements = placements
        self.movable = movable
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

    func connectionTitle(_ link: DraftConnection) -> String {
        "\(conceptName(link.fromConceptID)) \(link.kind.label) \(conceptName(link.toConceptID))"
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
    var query = ""
    let onMaterial: (CloudJSON) -> Void
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        // Only the child reads editor.draft, so typing does not re-index the
        // saved subject and the server's copy of every draft entry.
        let row = library.drafts.first { $0.text("id") == editor.importID } ?? .null
        ImportReviewContent(editor: editor, title: title, onRecheck: onRecheck, isRechecking: isRechecking,
                            evidence: $evidence, query: query.trimmed, selection: row.value("selection"),
                            source: ImportReviewSource(saved: row.value("draft"), entries: library.entries), onMaterial: onMaterial)
    }
}

private struct ImportReviewContent: View {
    let editor: CloudImportEditor
    let title: String
    let onRecheck: (CloudJSON) -> Void
    let isRechecking: Bool
    @Binding var evidence: EvidencePresentation?
    let query: String
    let selection: CloudJSON
    let source: ImportReviewSource
    let onMaterial: (CloudJSON) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var recheckSelection: CloudJSON?

    var body: some View {
        let draft = editor.draft
        let index = ImportReviewIndex(draft: draft, source: source)
        if query.isEmpty {
            overview(draft)
            reviewNotes(index)
            ImportReviewIssues(editor: editor, source: source, index: index, evidence: $evidence)
        }
        MaterialReviewSection(items: source.materials, query: query, select: onMaterial)
        if query.isEmpty {
            topics(index)
            suggestions(draft)
            connections(draft, index)
            ImportCoverageSection(editor: editor, source: source, evidence: $evidence)
        } else {
            search(draft, index)
        }
    }

    private func overview(_ draft: ImportDraft) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                if let subject = library.activeSubject {
                    Label(subject.name, systemImage: "book.closed").foregroundStyle(.secondary)
                }
                let counts = draft.includedCounts
                if counts.isEmpty {
                    if source.materials.isEmpty {
                        Text(draft.concepts.isEmpty && draft.facts.isEmpty && draft.connections.isEmpty
                             ? "No study material found" : "Select material to save")
                    }
                } else {
                    LabeledContent("Included") {
                        ImportCountText(counts: counts).foregroundStyle(Color(.label))
                    }
                    .font(.subheadline)
                }
            }
            CloudImportFundingLabel(selection: selection)
            Button {
                if selection.text("funding") == "api" || selection != library.selection(for: "import").json {
                    recheckSelection = selection
                } else { onRecheck(selection) }
            } label: {
                ActionProgressLabel(title: "Recheck with source", systemImage: "text.magnifyingglass",
                                    isBusy: isRechecking, busyTitle: "Rechecking source…")
                    .foregroundStyle(Color(.label))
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
    }

    @ViewBuilder private func topics(_ index: ImportReviewIndex) -> some View {
        if !index.topics.isEmpty {
            Section("By topic") {
                ForEach(index.topics) { topic in
                    let concepts = topic.conceptIDs.compactMap { index.concepts[$0] }
                    DisclosureGroup {
                        ForEach(concepts) { concept in conceptLink(concept, index) }
                    } label: {
                        VStack(alignment: .leading) {
                            Text(topic.name).font(.headline)
                            Text(topic.examples.joined(separator: " · ")).font(.subheadline)
                                .foregroundStyle(.secondary).lineLimit(2)
                            let included = concepts.count(where: \.selected)
                            let flags = index.flagCounts[topic.id, default: 0]
                            Text(flags == 0 ? "\(included) of \(concepts.count) included"
                                 : "\(included) of \(concepts.count) included · \(flags) flagged")
                                .font(.subheadline)
                        }
                    }
                    .accessibilityHint("Shows the concepts and facts in this topic")
                }
            }
        }
    }

    private func conceptLink(_ concept: DraftConcept, _ index: ImportReviewIndex) -> some View {
        NavigationLink {
            entry(.concept(concept.id))
        } label: {
            ImportReviewLabel(title: concept.name, selected: concept.selected, subtitle: index.path(for: concept.id),
                              detail: concept.mergeTargetID == nil ? concept.explanation : index.mergeSummary(concept),
                              flagged: concept.reviewReason != nil)
        }
    }

    @ViewBuilder private func suggestions(_ draft: ImportDraft) -> some View {
        let pending = draft.concepts.filter { $0.resolutionSuggestion?.status == .pending }
        if !pending.isEmpty {
            Section("Suggested wording") {
                ForEach(pending) { concept in
                    NavigationLink { entry(.concept(concept.id)) } label: {
                        VStack(alignment: .leading) {
                            Text(concept.name).font(.headline)
                            if let suggestion = concept.resolutionSuggestion {
                                Text(suggestion.rationale).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func connections(_ draft: ImportDraft, _ index: ImportReviewIndex) -> some View {
        if !draft.connections.isEmpty {
            Section {
                DisclosureGroup("\(draft.connections.count(where: \.selected)) of \(draft.connections.count) connections included") {
                    if draft.connections.contains(where: { $0.isInferred && !$0.selected }) {
                        Button("Include suggested connections") {
                            ReviewSelection.includeSuggested(draft: &editor.draft)
                            editor.edited()
                        }
                    }
                    ForEach(draft.connections) { link in connectionLink(link, index) }
                }
            }
        }
    }

    private func connectionLink(_ link: DraftConnection, _ index: ImportReviewIndex) -> some View {
        NavigationLink { entry(.connection(link.id)) } label: {
            ImportReviewLabel(title: index.connectionTitle(link), selected: link.selected,
                              subtitle: link.isInferred ? "Inferred connection" : "Connection",
                              detail: link.explanation, flagged: link.reviewReason != nil)
        }
    }

    @ViewBuilder private func search(_ draft: ImportDraft, _ index: ImportReviewIndex) -> some View {
        let concepts = draft.concepts.filter { concept in
            matches([concept.name, concept.explanation, index.path(for: concept.id)] + concept.aliases)
        }
        let facts = draft.facts.filter { matches([$0.statement, $0.qualifications, index.conceptName($0.conceptID)]) }
        let links = draft.connections.filter { matches([index.connectionTitle($0), $0.explanation]) }
        if concepts.isEmpty && facts.isEmpty && links.isEmpty && !source.materials.contains(where: { MaterialReviewSection.matches($0, query: query) }) {
            ContentUnavailableView.search(text: query)
        }
        if !concepts.isEmpty {
            Section("Concepts") { ForEach(concepts) { concept in conceptLink(concept, index) } }
        }
        if !facts.isEmpty {
            Section("Facts") {
                ForEach(facts) { fact in
                    NavigationLink { entry(.fact(fact.id)) } label: {
                        ImportReviewLabel(title: fact.statement, selected: fact.selected, subtitle: index.conceptName(fact.conceptID),
                                          detail: fact.qualifications, flagged: fact.reviewReason != nil)
                    }
                }
            }
        }
        if !links.isEmpty {
            Section("Connections") { ForEach(links) { link in connectionLink(link, index) } }
        }
    }

    private func matches(_ fields: [String]) -> Bool {
        fields.contains { $0.localizedStandardContains(query) }
    }

    private func entry(_ item: ImportReviewItem) -> some View {
        ImportReviewDetail(item: item, editor: editor)
    }

    @ViewBuilder private func reviewNotes(_ index: ImportReviewIndex) -> some View {
        let changed = source.changedIDs
        let notes = editor.draft.processingNotes
        if !notes.isEmpty || !changed.isEmpty {
            Section(changed.isEmpty ? "Import notes" : "Changes to review") {
                ForEach(notes.indices, id: \.self) { index in Text(notes[index]).font(.callout) }
                ForEach(editor.draft.concepts.filter { changed.contains($0.id) }) { concept in
                    NavigationLink { entry(.concept(concept.id)) } label: {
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
                    NavigationLink { entry(.fact(fact.id)) } label: {
                        Label(fact.statement, systemImage: fact.selected ? "checkmark.circle.fill" : "circle")
                    }
                }
                ForEach(editor.draft.connections.filter { changed.contains($0.id) }) { connection in
                    NavigationLink { entry(.connection(connection.id)) } label: {
                        Label(index.connectionTitle(connection), systemImage: connection.selected ? "checkmark.circle.fill" : "circle")
                    }
                }
            }
        }
    }
}
