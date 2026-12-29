import AppKit
import PDFKit

// Compile with the app's PDFPageIndex.swift. In-memory originals only.
@main struct CheckPageIndex {
    static func main() async throws {
        let bytes = NSMutableData()
        var bounds = CGRect(x: 0, y: 0, width: 400, height: 600)
        let consumer = CGDataConsumer(data: bytes)!
        let canvas = CGContext(consumer: consumer, mediaBox: &bounds, nil)!
        for text in ["An   orchard", "", "A Café near the orchard"] {
            canvas.beginPDFPage(nil)
            canvas.textPosition = CGPoint(x: 15, y: 500)
            let line = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 14)])
            CTLineDraw(CTLineCreateWithAttributedString(line), canvas)
            canvas.endPDFPage()
        }
        let heading: [CFString: Any] = [kCGPDFOutlineTitle: "Map of the trees", kCGPDFOutlineDestination: 2]
        CGPDFContextSetOutline(canvas, [kCGPDFOutlineChildren: [heading]] as CFDictionary)
        canvas.closePDF()
        let data = bytes as Data
        let index = try await PDFPageIndex.read(data: data, total: 3)
        precondition(index.pages.map(\.id) == [1,2,3])
        precondition(index.hasWords && !index.incomplete)
        let checks = [
            "oRCHARD": [1,3], "Trees": [2], "cafe": [3], "An orchard": [1],
            "Page 3": [3], " 2 ": [2], "Page 4": [], "missing": []
        ]
        for (term, pages) in checks {
            let found = try await index.matching(term, total: 3)
            precondition(found.map(\.id) == pages, "Wrong page for \(term)")
        }
        let stale = try await PDFPageIndex.read(data: data, total: 2)
        precondition(stale.pages.isEmpty)
        let missing = try await stale.matching("2", total: 2)
        precondition(missing.map(\.id) == [2] && missing.first?.text == "")
        let long = PDFPageIndex(pages: [.init(id: 1, headings: "", text: String(repeating: "seed ", count: 100) + "plant")],
                                incomplete: false)
        let snippets = try await long.matching("plant", total: 1)
        precondition(snippets.first?.text.contains("plant") == true && snippets.first!.text.count < 180)
        print("PDF page search passed for text, bookmark, physical numbers, snippets and changed page count.")
    }
}
