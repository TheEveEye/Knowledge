import SwiftUI

/// Checked batches can be read independently while the final draft is still being prepared.
struct CloudImportBatchPreviews: View {
    let importID: String
    let batches: [ImportBatchActivity]
    @Environment(CloudLibraryStore.self) private var library
    @State private var loadingIndex: Int?
    @State private var preview: ImportBatchPreview?
    @State private var failure: (index: Int, message: String)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Provisional results").font(.headline).accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 8) {
                if let first = batches.first { previewButton(first) }
                if batches.count > 1 {
                    Divider()
                    DisclosureGroup(batches.count == 2 ? "1 more batch" : "\(batches.count - 1) more batches") {
                        ForEach(batches.dropFirst()) { batch in previewButton(batch) }
                    }
                    .frame(minHeight: 44)
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
        }
        .task(id: loadingIndex) {
            guard let index = loadingIndex else { return }
            await load(index)
        }
        .sheet(item: $preview) { value in
            ImportBatchPreviewView(batch: value).cloudConnectionGate()
        }
    }

    @ViewBuilder private func previewButton(_ batch: ImportBatchActivity) -> some View {
        Button {
            failure = nil
            loadingIndex = batch.index
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                ActionProgressLabel(title: "View batch \(batch.index + 1)", systemImage: "doc.text.magnifyingglass",
                                    isBusy: loadingIndex == batch.index, busyTitle: "Opening batch \(batch.index + 1)…")
                if let location = batch.location, !location.isEmpty {
                    Text(location).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .disabled(loadingIndex != nil)
        if let failure, failure.index == batch.index { InlineErrorMessage(message: failure.message) }
    }

    private func load(_ index: Int) async {
        let subjectID = library.activeSubjectID
        defer { if loadingIndex == index { loadingIndex = nil } }
        do {
            guard let id = UUID(uuidString: importID), index >= 0 else { throw KnowledgeAccountError.invalidResponse }
            let path = "/api/v1/imports/\(id.uuidString.lowercased())/batches/\(index)"
            let result = try await library.client.decoded(ImportBatchPreview.self, path: path)
            try Task.checkCancellation()
            guard library.isForeground, library.activeSubjectID == subjectID, loadingIndex == index else { return }
            guard result.index == index, result.provisional else { throw KnowledgeAccountError.invalidResponse }
            preview = result
        } catch is CancellationError { }
        catch {
            guard !Task.isCancelled else { return }
            failure = (index, error.localizedDescription)
            if (error as? CloudFailure)?.code == "NOT_FOUND" { library.scheduleRefresh() }
        }
    }
}

private nonisolated struct ImportBatchPreview: Decodable, Identifiable, Sendable {
    enum Kind: String, Decodable, CaseIterable, Sendable {
        case concept, fact, connection
        var title: String {
            switch self {
            case .concept: "Concepts"
            case .fact: "Facts"
            case .connection: "Explicit connections"
            }
        }
    }

    struct Item: Decodable, Sendable {
        struct Citation: Decodable, Sendable {
            let passage: Int
            let quote: String
        }
        let kind: Kind
        let concept: String
        let relatedConcept: String?
        let category: String
        let aliases: [String]
        let wording, qualifications: String
        let needsReview: Bool
        let evidence: [Citation]

        var title: String {
            switch kind {
            case .concept: concept
            case .fact: "\(concept) · \(category.capitalized)"
            case .connection: "\(concept) \(ConnectionKind(rawValue: category)?.label ?? "→") \(relatedConcept ?? "")"
            }
        }
    }

    struct Passage: Decodable, Identifiable, Sendable {
        let number: Int
        let section: String?
        let page: Int?
        let text: String
        let disposition: String?
        var id: Int { number }
        var location: String {
            var parts = ["Passage \(number)"]
            if let section, !section.isEmpty { parts.append(section) }
            if let page { parts.append("Page \(page)") }
            return parts.joined(separator: " · ")
        }
        var status: String {
            switch disposition.flatMap(CoverageDisposition.init(rawValue:)) {
            case .extracted: "Extracted"
            case .excluded: "Excluded"
            case .uncertain: "Needs review"
            case nil: "Context"
            }
        }
    }

    let index: Int
    let provisional: Bool
    let items: [Item]
    let passages: [Passage]
    var id: Int { index }
    var coverage: String {
        let extracted = passages.count { $0.disposition == "extracted" }
        let excluded = passages.count { $0.disposition == "excluded" }
        let uncertain = passages.count { $0.disposition == "uncertain" }
        return "\(extracted) extracted · \(excluded) excluded · \(uncertain) uncertain"
    }
}

private struct ImportBatchPreviewView: View {
    let batch: ImportBatchPreview
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                NavigationLink {
                    List(batch.passages) { passage in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(passage.location).font(.headline)
                            Text(passage.status).font(.subheadline).foregroundStyle(.secondary)
                            Text(passage.text).textSelection(.enabled)
                        }
                    }
                    .navigationTitle("Source coverage")
                    .navigationBarTitleDisplayMode(.inline)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Label("Source coverage", systemImage: "doc.text")
                        Text(batch.coverage).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                ForEach(ImportBatchPreview.Kind.allCases, id: \.self) { kind in
                    let items = batch.items.filter { $0.kind == kind }
                    if !items.isEmpty {
                        Section(kind.title) {
                            ForEach(items.indices, id: \.self) { index in itemRow(items[index]) }
                        }
                    }
                }
            }
            .navigationTitle("Provisional batch \(batch.index + 1)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func itemRow(_ item: ImportBatchPreview.Item) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(item.title).font(.headline)
            if !item.aliases.isEmpty {
                Text(item.aliases.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            }
            Text(item.wording).textSelection(.enabled)
            if !item.qualifications.isEmpty { Text(item.qualifications).font(.callout).textSelection(.enabled) }
            if item.needsReview { Label("Needs review", systemImage: "exclamationmark.circle").font(.callout) }
            if !item.evidence.isEmpty {
                DisclosureGroup("Evidence") {
                    ForEach(item.evidence.indices, id: \.self) { index in
                        let source = item.evidence[index]
                        let passage = batch.passages.first { $0.number == source.passage }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(passage?.location ?? "Passage \(source.passage)").font(.caption).foregroundStyle(.secondary)
                            Text("“\(source.quote)”").font(.callout).textSelection(.enabled)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
                    }
                }
            }
        }.padding(.vertical, 4)
    }
}
