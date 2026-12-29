import SwiftUI

struct ImportReviewLabel: View {
    let title: String
    let selected: Bool
    let subtitle: String
    var detail = ""
    var flagged = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading) {
            Text(title).font(.headline).lineLimit(typeSize.isAccessibilitySize ? nil : 3)
            Label {
                Text([subtitle, selected ? "Included" : "Excluded"].filter { !$0.isEmpty }.joined(separator: " · "))
            } icon: {
                Image(systemName: selected ? "checkmark.circle" : "circle")
            }
            .font(.subheadline)
            .foregroundStyle(Color(.label))
            if !detail.isEmpty {
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
            }
            if flagged {
                Label("Needs review", systemImage: "exclamationmark.circle")
                    .font(.subheadline).foregroundStyle(Color(.label))
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Keep excluded proposals accessible without treating them as blockers.
struct ImportReviewIssues: View {
    let editor: CloudImportEditor
    let source: ImportReviewSource
    let index: ImportReviewIndex
    @Binding var evidence: EvidencePresentation?

    var body: some View {
        let draft = editor.draft
        let concepts = draft.concepts.filter { $0.reviewReason != nil }
        let facts = draft.facts.filter { $0.reviewReason != nil }
        let links = draft.connections.filter { $0.reviewReason != nil }
        let pending = Set(draft.passagesNeedingReview.map(\.segmentID))
        let unreviewed = pending.subtracting(source.excludedPassages)
        let other = pending.intersection(source.excludedPassages)
        let warnings = source.existingWarnings.filter { !$0.value("reviewed").flag }
        let flagged = concepts.count + facts.count + links.count
        let excluded = concepts.count { !$0.selected } + facts.count { !$0.selected } + links.count { !$0.selected }
        let count = flagged - excluded + unreviewed.count + warnings.count
        if count > 0 || excluded > 0 || !other.isEmpty {
            Section(count == 0 ? "Review decisions" : "Needs review (\(count))") {
                entries(included: true)
                ForEach(warnings.indices, id: \.self) { i in
                    ExistingFactReviewRow(editor: editor, evidence: $evidence, source: source, warning: warnings[i])
                }
                if !unreviewed.isEmpty {
                    passages(unreviewed, title: "Source passages")
                }
                if !other.isEmpty {
                    passages(other, title: "Excluded or private passages")
                }
                if excluded > 0 {
                    DisclosureGroup("Excluded suggestions (\(excluded))") { entries(included: false) }
                }
            }
        }
    }

    private func passages(_ ids: Set<String>, title: String) -> some View {
        let coverage = editor.draft.coverage
        return DisclosureGroup("\(title) (\(ids.count))") {
            ForEach(coverage.indices.filter { ids.contains(coverage[$0].segmentID) }, id: \.self) { i in
                PassageReviewRow(editor: editor, evidence: $evidence, decision: coverage[i], number: i + 1,
                                 title: source.passageTitles[coverage[i].segmentID])
            }
        }
    }

    @ViewBuilder private func entries(included: Bool) -> some View {
        let draft = editor.draft
        ForEach(draft.concepts.filter { $0.selected == included && $0.reviewReason != nil }) { concept in
            NavigationLink { detail(.concept(concept.id)) } label: {
                ImportReviewLabel(title: concept.name, selected: included, subtitle: "Concept", detail: concept.reviewReason ?? "")
            }
        }
        ForEach(draft.facts.filter { $0.selected == included && $0.reviewReason != nil }) { fact in
            NavigationLink { detail(.fact(fact.id)) } label: {
                ImportReviewLabel(title: fact.statement, selected: included, subtitle: "Fact", detail: fact.reviewReason ?? "")
            }
        }
        ForEach(draft.connections.filter { $0.selected == included && $0.reviewReason != nil }) { link in
            NavigationLink { detail(.connection(link.id)) } label: {
                ImportReviewLabel(title: index.connectionTitle(link), selected: included, subtitle: "Connection",
                                  detail: link.reviewReason ?? "")
            }
        }
    }

    private func detail(_ item: ImportReviewItem) -> some View {
        ImportReviewDetail(item: item, editor: editor)
    }
}

struct ImportCoverageSection: View {
    let editor: CloudImportEditor
    let source: ImportReviewSource
    @Binding var evidence: EvidencePresentation?

    var body: some View {
        let draft = editor.draft
        let coverage = draft.coverage
        let reviewedIDs = Set(draft.reviewedPassageIDs)
        let excluded = coverage.indices.filter { coverage[$0].disposition == .excluded }
        let reviewed = coverage.indices.filter { coverage[$0].disposition == .uncertain && reviewedIDs.contains(coverage[$0].segmentID) }
        let facts = source.existingWarnings.filter { $0.value("reviewed").flag }
        if !coverage.isEmpty {
            Section("Source passages") {
                NavigationLink {
                    CloudSourcePassagesView(sourceID: draft.sourceID.uuidString.lowercased())
                } label: {
                    VStack(alignment: .leading) {
                        Label("View original source", systemImage: "doc.text")
                        let extracted = coverage.count { $0.disposition == .extracted }
                        Text("\(extracted) used for concepts · \(excluded.count) other passages · \(coverage.count - extracted - excluded.count) uncertain")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                if !excluded.isEmpty {
                    DisclosureGroup("Other passages") {
                        ForEach(excluded, id: \.self) { i in
                            PassageReviewRow(editor: editor, evidence: $evidence, decision: coverage[i], number: i + 1)
                        }
                    }
                }
            }
        }
        if !reviewed.isEmpty || !facts.isEmpty {
            Section {
                DisclosureGroup("Reviewed · \(reviewed.count + facts.count)") {
                    ForEach(reviewed, id: \.self) { i in
                        PassageReviewRow(editor: editor, evidence: $evidence, decision: coverage[i], number: i + 1)
                    }
                    ForEach(facts.indices, id: \.self) { i in
                        ExistingFactReviewRow(editor: editor, evidence: $evidence, source: source, warning: facts[i])
                    }
                }
            }
        }
    }
}

private struct PassageReviewRow: View {
    let editor: CloudImportEditor
    @Binding var evidence: EvidencePresentation?
    let decision: CoverageDecision
    let number: Int
    var title: String? = nil

    var body: some View {
        VStack(alignment: .leading) {
            Button {
                let ref = EvidenceReference(sourceID: editor.draft.sourceID, segmentID: decision.segmentID, quote: "")
                evidence = .init(references: [ref], showsContext: true)
            } label: {
                VStack(alignment: .leading) {
                    Label(title ?? "View passage \(number)", systemImage: "text.quote").font(.headline).lineLimit(2)
                    if !decision.reason.isEmpty { Text(decision.reason).font(.subheadline).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
            .accessibilityHint("Shows this source passage")
            if decision.disposition == .uncertain {
                AcknowledgeImportIssue(editor: editor, review: .passage(decision.segmentID),
                                       reviewed: editor.draft.reviewedPassageIDs.contains(decision.segmentID))
                    .accessibilityValue("Passage \(number)")
            }
        }
        .buttonStyle(.borderless)
        .foregroundStyle(Color(.label))
    }
}

private struct ExistingFactReviewRow: View {
    let editor: CloudImportEditor
    @Binding var evidence: EvidencePresentation?
    let source: ImportReviewSource
    let warning: CloudJSON

    var body: some View {
        let factID = warning.text("factID")
        let fact = UUID(uuidString: factID).flatMap { source.savedFacts[$0] }
        VStack(alignment: .leading) {
            Text("Existing fact").font(.subheadline).foregroundStyle(.secondary)
            Text(fact?.text("statement") ?? "Saved fact unavailable").font(.headline)
            Text(warning.text("reason")).font(.callout)
            if let fact, !fact.evidencePresentation.references.isEmpty {
                Button { evidence = fact.evidencePresentation.withContext } label: {
                    Label("View source", systemImage: "text.quote")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(.rect)
                }
                .accessibilityValue(fact.text("statement"))
            }
            AcknowledgeImportIssue(editor: editor, review: .fact(factID), reviewed: warning.value("reviewed").flag)
                .accessibilityValue(fact?.text("statement") ?? warning.text("reason"))
        }
        .buttonStyle(.borderless)
        .foregroundStyle(Color(.label))
    }
}

private struct AcknowledgeImportIssue: View {
    let editor: CloudImportEditor
    let review: CloudImportEditor.Review
    let reviewed: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var failure: String?

    var body: some View {
        let key = review.actionKey(for: editor.importID)
        let saving = library.busyActions.contains(key)
        Button {
            library.perform(key, reportError: { failure = $0 }) {
                try await editor.acknowledge(review, reviewed: !reviewed)
            }
        } label: {
            ActionProgressLabel(title: reviewed ? "Reopen review" : "Mark as reviewed",
                                systemImage: reviewed ? "arrow.uturn.backward" : "checkmark.circle",
                                isBusy: saving, busyTitle: "Saving review…")
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
        }
        .disabled(editor.requiresReview || saving)
        .errorAlert("Knowledge", message: $failure)
    }
}
