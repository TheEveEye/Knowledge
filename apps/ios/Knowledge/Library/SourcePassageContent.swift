import SwiftUI

struct SourcePassageContent: View {
    let passage: SourceSegment
    let document: SourceReadings
    var quote = ""
    var cited = false
    var match = ""

    private var role: String { passage.reading.text("role") }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if cited {
                Label("Cited passage", systemImage: "text.quote")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
            }
            Text([document.label(for: passage), passage.page.map { "Page \($0)" }, passage.section]
                .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(cited || !match.isEmpty ? Color(.label) : Color(.secondaryLabel))
            let marks = [passage.isTranscription ? "Transcription" : "", passage.isTranscription ? role.capitalized : "",
                         passage.reading.text("marks")].filter { !$0.isEmpty }
            if !marks.isEmpty { Text(marks.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }

            let parent = document[passage.reading.text("parentID")]
            let headings = parent?.reading.value("cells").array ?? []
            let cells = passage.reading.value("cells").array
            if role == "row", !headings.isEmpty, headings.count == cells.count {
                tableRow(headings, cells)
            } else {
                SourcePassageText(text: passage.text, quote: quote, match: match)
                    .font(role == "heading" ? .headline : .body)
                    .strikethrough(role == "deleted")
            }

            if !passage.uncertainty.isEmpty {
                SourceReviewNote(text: passage.uncertainty)
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func tableRow(_ headings: [CloudJSON], _ cells: [CloudJSON]) -> some View {
        let values = cells.map { $0.string ?? "" }.joined(separator: " | ").normalizedWhitespace
        let text = passage.text.normalizedWhitespace
        let annotation = text.hasSuffix(values) ? String(text.dropLast(values.count)).trimmed : text
        if passage.reading.text("method") == "text" {
            if cited || !quote.isEmpty || !match.isEmpty {
                SourcePassageText(text: passage.text, quote: quote, match: match)
            }
        } else if !annotation.isEmpty {
            SourcePassageText(text: annotation, quote: quote, match: match)
        }
        ForEach(cells.indices, id: \.self) { column in
            let value = cells[column].string ?? ""
            let heading = headings[column].string ?? ""
            LabeledContent {
                if value.isEmpty { Text("Blank").foregroundStyle(.secondary) }
                else { SourcePassageText(text: value, quote: quote, match: match).foregroundStyle(Color(.label)) }
            } label: {
                Text(heading.isEmpty ? "Column \(column + 1)" : heading).font(.subheadline.weight(.medium))
            }
        }
    }
}

struct SourceReviewNote: View {
    let text: String
    var informational = false

    var body: some View {
        Label {
            Text(text).textSelection(.enabled)
        } icon: {
            Image(systemName: informational ? "info.circle" : "exclamationmark.triangle")
        }
        .font(.callout)
        .foregroundStyle(Color(.label))
        .accessibilityLabel("Review note, \(text)")
    }
}
