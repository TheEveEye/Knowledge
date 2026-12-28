import Observation
import SwiftUI

/// Keep a single request above the list. One source section can span several
/// batches, and a batch may appear under several headings.
@MainActor @Observable final class ImportBatchReader {
    struct Request: Equatable {
        let sectionID: String
        let index: Int
    }
    private(set) var request: Request?
    private(set) var failure: (request: Request, message: String)?
    var preview: ImportBatchPreview?

    func open(_ item: Request) {
        guard request == nil else { return }
        failure = nil
        request = item
    }

    func load(importID: String, in library: CloudLibraryStore) async {
        guard let item = request else { return }
        defer { if request == item { request = nil } }
        do {
            guard let id = UUID(uuidString: importID), item.index >= 0,
                  let subjectID = library.activeSubjectID else { throw KnowledgeAccountError.invalidResponse }
            let path = "/api/v1/imports/\(id.uuidString.lowercased())/batches/\(item.index)"
            let result = try await library.client.decoded(ImportBatchPreview.self, path: path)
            try Task.checkCancellation()
            guard library.isForeground, library.activeSubjectID == subjectID, request == item else { return }
            guard result.index == item.index, result.provisional else { throw KnowledgeAccountError.invalidResponse }
            preview = result
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, request == item else { return }
            failure = (item, error.localizedDescription)
            if (error as? CloudFailure)?.code == "NOT_FOUND" { library.scheduleRefresh() }
        }
    }
}

nonisolated struct ImportBatchPreview: Decodable, Identifiable, Sendable {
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

struct ImportBatchPreviewView: View {
    let batch: ImportBatchPreview
    let reviewReady: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    NavigationLink(value: Passages()) {
                        VStack(alignment: .leading) {
                            Label("Source coverage", systemImage: "doc.text")
                            Text(batch.coverage).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .disabled(batch.passages.isEmpty)
                }
                if batch.items.isEmpty {
                    ContentUnavailableView("No items extracted", systemImage: "text.magnifyingglass")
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
            .navigationTitle("Provisional results")
            .navigationSubtitle("Batch \(batch.index + 1)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } }
                if reviewReady {
                    ToolbarItem(placement: .confirmationAction) { Button("Review") { dismiss() } }
                }
            }
            .navigationDestination(for: Passages.self) { target in
                List(batch.passages.filter { target.number == nil || $0.number == target.number }) { passage in
                    VStack(alignment: .leading) {
                        Text(passage.location).font(.headline).accessibilityAddTraits(.isHeader)
                        Text(passage.status).font(.subheadline).foregroundStyle(.secondary)
                        SourcePassageText(text: passage.text, quote: target.quote)
                    }
                }
                .navigationTitle(target.number == nil ? "Source coverage" : "Source passage")
                .navigationBarTitleDisplayMode(.inline)
            }
        }
    }

    private struct Passages: Hashable {
        var number: Int?
        var quote = ""
    }

    @ViewBuilder private func itemRow(_ item: ImportBatchPreview.Item) -> some View {
        VStack(alignment: .leading) {
            Text(item.title).font(.headline).accessibilityAddTraits(.isHeader)
            if !item.aliases.isEmpty {
                Text(item.aliases.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            }
            Text(item.wording).textSelection(.enabled)
            if !item.qualifications.isEmpty {
                Text(item.qualifications).font(.callout).textSelection(.enabled)
            }
            if item.needsReview {
                Label("Needs review", systemImage: "exclamationmark.circle")
                    .font(.callout).foregroundStyle(Color(.label))
            }
        }
        ForEach(item.evidence.indices, id: \.self) { index in
            let citation = item.evidence[index]
            let passage = batch.passages.first { $0.number == citation.passage }
            NavigationLink(value: Passages(number: citation.passage, quote: citation.quote)) {
                VStack(alignment: .leading) {
                    Label(passage?.location ?? "Passage \(citation.passage)", systemImage: "text.quote")
                        .font(.subheadline)
                    if !citation.quote.isEmpty && citation.quote != item.wording {
                        Text("“\(citation.quote)”").font(.callout).foregroundStyle(.secondary)
                    }
                }
            }
            .disabled(passage == nil)
        }
    }
}
