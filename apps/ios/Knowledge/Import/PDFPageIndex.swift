import Foundation
import PDFKit

/// A temporary index for finding a physical page in the original. Neither
/// the bookmarks nor the extracted text become course or Tutor material.
nonisolated struct PDFPageIndex: Sendable {
    struct Page: Identifiable, Sendable {
        let id: Int
        let headings: String
        let text: String
    }

    let pages: [Page]
    let incomplete: Bool
    var hasWords: Bool { pages.contains { !$0.headings.isEmpty || !$0.text.isEmpty } }

    // Keep PDFKit and all its objects inside one background operation.
    // Pages remain browsable even if extraction is restricted or fails.
    @concurrent static func read(data: Data, total: Int) async throws -> Self {
        try Task.checkCancellation()
        guard let pdf = PDFDocument(data: data), !pdf.isLocked, pdf.allowsCopying, pdf.pageCount == total else {
            return Self(pages: [], incomplete: false)
        }
        var titles: [Int: [String]] = [:]
        var remaining = 2_000
        var partial = false
        func visit(_ node: PDFOutline, depth: Int) throws {
            guard depth < 16 else { partial = true; return }
            for i in 0..<node.numberOfChildren {
                try Task.checkCancellation()
                guard remaining > 0 else { partial = true; return }
                remaining -= 1
                guard let entry = node.child(at: i) else { continue }
                // Only resolve local page destinations. Never execute an action.
                if let page = entry.destination?.page, page.document === pdf, let title = entry.label {
                    let index = pdf.index(for: page)
                    if (0..<total).contains(index) {
                        let label = normalized(String(title.prefix(140)))
                        if !label.isEmpty { titles[index, default: []].append(label) }
                    }
                }
                try visit(entry, depth: depth + 1)
            }
        }
        if let root = pdf.outlineRoot { try visit(root, depth: 0) }
        var results: [Page] = []
        // A small compressed file can expand to enormous text. Leave
        // the number field and thumbnails available beyond this budget.
        var budget = 1_000_000
        for i in 0..<min(total, 1_000) {
            try Task.checkCancellation()
            guard budget > 0 else { break }
            let text = autoreleasepool {
                let raw = pdf.page(at: i)?.string ?? ""
                let limit = min(budget, 24_000)
                if raw.utf16.count > limit { partial = true }
                return normalized(String(decoding: raw.utf16.prefix(limit), as: UTF16.self))
            }
            budget -= text.utf16.count
            results.append(Page(id: i + 1, headings: titles[i]?.joined(separator: " · ") ?? "", text: text))
        }
        return Self(pages: results, incomplete: partial || results.count < total)
    }

    private static func normalized(_ input: String) -> String {
        input.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Return the matching passage, even when a term is far down the page.
    @concurrent func matching(_ query: String, total: Int) async throws -> [Page] {
        let term = Self.normalized(query)
        let digits = term.lowercased().hasPrefix("page ") ? String(term.dropFirst(5)) : term
        if let page = Int(digits), (1...total).contains(page) {
            return [pages.indices.contains(page - 1) ? pages[page - 1] : Page(id: page, headings: "", text: "")]
        }
        guard !term.isEmpty else { return pages }
        var matches: [Page] = []
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive, .widthInsensitive]
        for page in pages {
            try Task.checkCancellation()
            if let hit = page.text.range(of: term, options: options) {
                let first = page.text.index(hit.lowerBound, offsetBy: -35, limitedBy: page.text.startIndex) ?? page.text.startIndex
                let snippet = (first == page.text.startIndex ? "" : "…") + page.text[first...].prefix(175)
                matches.append(Page(id: page.id, headings: page.headings, text: String(snippet)))
            } else if page.headings.range(of: term, options: options) != nil {
                matches.append(page)
            }
        }
        return matches
    }
}
