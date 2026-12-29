import SwiftUI

/// Opened explicitly from the page picker. Returning here only changes
/// the draft selection. Confirmation and funding stay on the import sheet.
struct PDFPageFinder: View {
    let data: Data
    let total: Int
    let title: String
    let choose: (Int) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var content: PDFPageIndex?
    @State private var query = ""
    @State private var result: (query: String, pages: [PDFPageIndex.Page])?

    private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        List {
            Section {
                if term.isEmpty {
                    ForEach(0..<total, id: \.self) { i in
                        let pages = content?.pages ?? []
                        row(page: i + 1, entry: i < pages.count ? pages[i] : nil)
                    }
                } else if let result, result.query == term {
                    if result.pages.isEmpty {
                        ContentUnavailableView.search(text: term)
                    } else {
                        ForEach(result.pages) { page in row(page: page.id, entry: page) }
                    }
                } else {
                    ProgressView("Searching the PDF…")
                }
            } header: {
                if let content {
                    if content.incomplete {
                        Text("Only part of this PDF could be searched. Browse the pages to see the rest.")
                    } else if !content.hasWords {
                        Text("No searchable text or bookmarks. Choose a thumbnail or enter a page number.")
                    } else {
                        Text("Search looks at selectable text and bookmarks. Scans may have no matches.")
                    }
                } else {
                    Text("Preparing on-device search…")
                }
            }
            .textCase(nil)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                    prompt: "Words or page number")
        .scrollDismissesKeyboard(.interactively)
        .task {
            content = try? await PDFPageIndex.read(data: data, total: total)
        }
        .task(id: content == nil ? nil : term) {
            guard let content, !term.isEmpty else { return }
            let search = term
            do {
                try await Task.sleep(for: .milliseconds(130))
                let pages = try await content.matching(search, total: total)
                try Task.checkCancellation()
                result = (search, pages)
            } catch is CancellationError {
            } catch {
                result = (search, [])
            }
        }
    }

    private func row(page: Int, entry: PDFPageIndex.Page?) -> some View {
        Button {
            choose(page)
            dismiss()
        } label: {
            HStack(spacing: 14) {
                PageThumbnail(data: data, page: page, height: 98, caption: false)
                    .frame(width: 76)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Page \(page)").font(.headline)
                    if let entry, !entry.headings.isEmpty {
                        Text(verbatim: entry.headings).font(.subheadline.weight(.medium)).lineLimit(2)
                    }
                    if let text = entry?.text, !text.isEmpty {
                        Text(verbatim: String(text.prefix(175)))
                            .font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}
