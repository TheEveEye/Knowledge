import SwiftUI

struct ConceptSummarySection: View {
    let explanation: String
    let aliases: [String]
    let onViewSource: () -> Void
    var body: some View {
        Section {
            Text(explanation)
            if !aliases.isEmpty { Text("Also known as: " + aliases.joined(separator: ", ")).foregroundStyle(.secondary) }
            Button("View source", action: onViewSource)
        }
    }
}

struct SavedFactRow: View {
    let kind: String
    var origin = ""
    var backgroundNote: String?
    let statement: String
    let qualifications: String
    let isUserEdited: Bool
    let reviewNote: String?
    let onViewSource: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(origin.isEmpty ? kind.capitalized : kind.capitalized + " · " + origin.capitalized).font(.caption).foregroundStyle(.secondary)
            Text(statement).textSelection(.enabled)
            if !qualifications.isEmpty { Text(qualifications).foregroundStyle(.secondary) }
            if let backgroundNote, !backgroundNote.isEmpty {
                DisclosureGroup("Inferred background") { Text(backgroundNote).textSelection(.enabled) }
            }
            if isUserEdited { Text("Edited by you").font(.caption).foregroundStyle(.secondary) }
            if let reviewNote { ReviewFlag(text: reviewNote) }
            Button("View source", action: onViewSource)
        }.padding(.vertical, 4)
    }
}

struct SavedConnectionRow<Heading: View>: View {
    @ViewBuilder let heading: () -> Heading
    let explanation: String
    let isInferred: Bool
    let isUserEdited: Bool
    let reviewNote: String?
    let onViewSource: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            heading()
            Text(explanation)
            if isInferred { Label("Inferred connection", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary) }
            if isUserEdited { Text("Edited by you").font(.caption).foregroundStyle(.secondary) }
            if let reviewNote { ReviewFlag(text: reviewNote) }
            Button("View supporting passages", action: onViewSource)
        }.padding(.vertical, 4)
    }
}

struct SourceDetailContent: View {
    let title: String
    let importedAt: Date?
    let segments: [SourceSegment]
    var reviewNotes: [String] = []
    var error: String? = nil
    var isReady = true
    var openingPage: Int?
    var photos: [String] = []
    let onOpenOriginal: (Int?) -> Void
    var body: some View {
        let byID = Dictionary(uniqueKeysWithValues: segments.map { ($0.id, $0) })
        List {
            Section {
                if let importedAt { Text("Imported \(importedAt.formatted(date: .abbreviated, time: .shortened))").foregroundStyle(.secondary) }
                if photos.isEmpty {
                    Button { onOpenOriginal(nil) } label: {
                        ActionProgressLabel(title: openingPage == 0 ? "Opening original file…" : "Open original file",
                                            systemImage: "doc", isBusy: openingPage == 0)
                    }.disabled(!isReady || openingPage != nil)
                } else {
                    ForEach(photos.indices, id: \.self) { i in
                        Button { onOpenOriginal(i + 1) } label: {
                            ActionProgressLabel(title: openingPage == i + 1 ? "Opening photo…" : "Page \(i + 1) · \(photos[i])",
                                                systemImage: "photo", isBusy: openingPage == i + 1)
                        }.disabled(!isReady || openingPage != nil)
                    }
                }
            }
            if !segments.isEmpty {
                Section(segments.contains(where: \.isTranscription) ? "Source readings" : "Original passages") {
                    ForEach(segments) { segment in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(segment.locationLabel).font(.caption).foregroundStyle(.secondary)
                            if !segment.reading.text("marks").isEmpty {
                                Text(segment.reading.text("marks")).font(.caption).foregroundStyle(.secondary)
                            }
                            let cells = segment.reading.value("cells").array
                            let parent = byID[segment.reading.text("parentID")]
                            let headers = parent?.reading.value("cells").array ?? []
                            if segment.reading.text("role") == "row", !headers.isEmpty, headers.count == cells.count {
                                let values = cells.map { $0.string ?? "" }.joined(separator: " | ").normalizedWhitespace
                                let annotation = segment.text.hasSuffix(values) ? String(segment.text.dropLast(values.count)).trimmed : segment.text
                                if !annotation.isEmpty { Text(annotation).textSelection(.enabled) }
                                ForEach(cells.indices, id: \.self) { column in
                                    VStack(alignment: .leading) {
                                        Text(headers[column].string ?? "").font(.subheadline.weight(.medium))
                                        let value = cells[column].string ?? ""
                                        if value.isEmpty { Text("Blank").foregroundStyle(.secondary) }
                                        else { Text(value).textSelection(.enabled) }
                                    }
                                }
                            } else {
                                Text(segment.text)
                                    .font(segment.reading.text("role") == "heading" ? .headline : .body)
                                    .strikethrough(segment.reading.text("role") == "deleted")
                                    .textSelection(.enabled)
                            }
                            ForEach(Array(segment.reading.value("links").array.enumerated()), id: \.offset) { _, link in
                                if let target = byID[link.text("targetID")] {
                                    Label(link.text("label") + " → " + target.text, systemImage: "arrow.turn.down.right")
                                        .font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                            if !segment.uncertainty.isEmpty { ReviewFlag(text: segment.uncertainty) }
                        }.padding(.vertical, 4).id(segment.id)
                    }
                }
            }
            if !reviewNotes.isEmpty { Section("Review notes") { ForEach(reviewNotes, id: \.self) { ReviewFlag(text: $0) } } }
            if let error { InlineErrorMessage(message: error) }
        }.navigationTitle(title)
    }
}
