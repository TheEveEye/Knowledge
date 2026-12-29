import SwiftUI

/// A sheet can cite several passages from one source. Read each source once
/// and keep other sources and the quoted words available if a request fails.
struct MaterialEvidence: View {
    let references: [EvidenceReference]

    var body: some View {
        if references.isEmpty {
            ContentUnavailableView("No supporting passages", systemImage: "text.quote")
        } else {
            let grouped = Dictionary(grouping: references, by: \.sourceID)
            ForEach(orderedSources, id: \.self) { id in
                MaterialEvidenceSource(id: id, references: grouped[id] ?? [])
            }
        }
    }

    private var orderedSources: [UUID] {
        var seen = Set<UUID>()
        return references.map(\.sourceID).filter { seen.insert($0).inserted }
    }
}

private struct MaterialEvidenceSource: View {
    let id: UUID
    let references: [EvidenceReference]
    @Environment(CloudLibraryStore.self) private var library
    @State private var reader = SourcePassageReader()

    private var title: String {
        reader.source.value("title").string
            ?? library.sources.first { UUID(uuidString: $0.cloudID) == id }?.text("title")
            ?? "Source"
    }

    var body: some View {
        Section(title) {
            SourceReadingStatus(reader: reader)
            ForEach(Array(references.enumerated()), id: \.offset) { _, reference in
                if let document = reader.readings {
                    if let passage = document[reference.segmentID] {
                        content(for: reference, passage: passage, document: document)
                    } else {
                        if !reference.quote.isEmpty { Text(reference.quote).textSelection(.enabled) }
                        InlineErrorMessage(message: "This original passage is unavailable.")
                        NavigationLink("View original source") { CloudSourcePassagesView(sourceID: id.uuidString.lowercased()) }
                    }
                } else if !reference.quote.isEmpty {
                    Text(reference.quote).textSelection(.enabled)
                }
            }
        }
        .loadPassages(id.uuidString.lowercased(), into: reader)
    }

    @ViewBuilder private func content(for reference: EvidenceReference, passage: SourceSegment, document: SourceReadings) -> some View {
        let quote = reference.quote
        if !quote.isEmpty, !passage.text.contains(quote) {
            VStack(alignment: .leading) {
                Text("Quoted text").font(.subheadline.weight(.medium))
                Text(quote).textSelection(.enabled)
            }
        }
        SourcePassageContent(passage: passage, document: document, quote: quote)
        if let parent = document[passage.reading.text("parentID")], passage.reading.text("role") != "row" {
            VStack(alignment: .leading) {
                Text("Context · \(document.label(for: parent))").font(.subheadline.weight(.medium))
                Text(parent.text).textSelection(.enabled)
            }
        }
        if let page = passage.page {
            CloudSourceRegion(sourceID: id, page: page, isPhoto: reader.source.text("kind") == "images",
                              segment: passage, controlsFirst: true)
                .foregroundStyle(Color(.label))
        }
        NavigationLink {
            CloudSourcePassagesView(sourceID: id.uuidString.lowercased(), focus: passage.id, quote: quote)
        } label: {
            Label("View in source", systemImage: "doc.text")
        }
        .accessibilityHint("Opens \(document.label(for: passage)) in \(title)")
    }
}
