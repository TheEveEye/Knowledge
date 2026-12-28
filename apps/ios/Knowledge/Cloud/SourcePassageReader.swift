import SwiftUI

/// The evidence sheet and the source reader use the same passage order. Keep
/// reference lookups independent of filtering and of the source's page count.
nonisolated struct SourceReadings: Sendable {
    let id = UUID()
    let passages: [SourceSegment]
    let overview: [SourceSegment]
    let tables: [String: Table]
    let starts: [SourceSegment]
    let hasTranscriptions: Bool
    private let offsets: [String: Int]

    @concurrent static func make(_ values: [CloudJSON]) async throws -> Self {
        var passages: [SourceSegment] = []
        var offsets: [String: Int] = [:]
        var starts: [SourceSegment] = []
        for value in values {
            try Task.checkCancellation()
            let passage = SourceSegment(value)
            guard !passage.id.isEmpty, offsets[passage.id] == nil else { throw KnowledgeAccountError.invalidResponse }
            if passage.page != passages.last?.page || passage.section != passages.last?.section ||
                passage.reading.text("role") == "heading" {
                starts.append(passage)
            }
            offsets[passage.id] = passages.count
            passages.append(passage)
        }
        var tables: [String: Table] = [:]
        var overview: [SourceSegment] = []
        var i = 0
        while i < passages.count {
            try Task.checkCancellation()
            let first = passages[i]
            overview.append(first)
            if let table = Table(passages[i...]) {
                tables[first.id] = table
                i += table.lines.count
            } else {
                i += 1
            }
        }
        return Self(passages: passages, overview: overview, tables: tables, starts: starts,
                    hasTranscriptions: passages.contains(where: \.isTranscription),
                    offsets: offsets)
    }

    // Keep individual lines addressable for search and citations. Only group
    // small, complete text tables. Longer tables keep List's lazy rows.
    struct Table: Sendable {
        let lines: ArraySlice<SourceSegment>
        let headings: [String]
        let rows: [[String]]

        init?(_ tail: ArraySlice<SourceSegment>) {
            guard let header = tail.first, header.reading.text("role") == "table",
                  header.reading.text("method") == "text" else { return nil }
            // Read at most one optional alignment line and one extra row
            // beyond the preview limit so no partial table looks complete.
            let maxRows = 20
            let lines = tail.dropFirst().prefix(maxRows + 2).prefix { $0.reading.text("parentID") == header.id }
            guard !lines.isEmpty, lines.count <= maxRows + 1 else { return nil }
            let headings = header.reading.value("cells").array.compactMap(\.string)
            guard headings.count > 1, headings.count == header.reading.value("cells").array.count else { return nil }
            var rows: [[String]] = []
            for line in lines {
                let role = line.reading.text("role")
                if role == "annotation", line.id == lines.first?.id, line.reading.text("marks") == "Column alignment only" { continue }
                let values = line.reading.value("cells").array.compactMap(\.string)
                guard role == "row" || role == "blank", values.count == headings.count,
                      values.count == line.reading.value("cells").array.count else { return nil }
                rows.append(values)
            }
            guard !rows.isEmpty, rows.count <= maxRows, rows.count * headings.count <= 100 else { return nil }
            self.lines = tail.prefix(lines.count + 1)
            guard self.lines.allSatisfy({ line in
                line.reading.text("method") == "text" && line.section == header.section && line.page == nil &&
                line.uncertainty.isEmpty && line.reading.value("links").array.isEmpty &&
                (line.reading.text("marks").isEmpty || line.reading.text("role") == "annotation")
            }) else { return nil }
            self.headings = headings
            self.rows = rows
        }
    }

    func isTableLine(_ id: String?) -> Bool {
        guard let id, let passage = self[id] else { return false }
        return tables[id] != nil || tables[passage.reading.text("parentID")] != nil
    }

    subscript(id: String) -> SourceSegment? {
        offsets[id].map { passages[$0] }
    }

    func label(for passage: SourceSegment) -> String {
        guard let offset = offsets[passage.id] else { return "Passage" }
        return "Passage \((offset + 1).formatted())"
    }

    @concurrent func matching(_ query: String) async throws -> [SourceSegment] {
        try passages.filter { passage in
            try Task.checkCancellation()
            return passage.text.localizedStandardContains(query) ||
                passage.locationLabel.localizedStandardContains(query) ||
                passage.reading.text("marks").localizedStandardContains(query) ||
                passage.uncertainty.localizedStandardContains(query) || label(for: passage).localizedStandardContains(query)
        }
    }
}

@MainActor @Observable final class SourcePassageReader {
    private(set) var source = CloudJSON.null
    private(set) var readings: SourceReadings?
    private(set) var loading = false
    private(set) var failure: String?
    fileprivate var attempt = 0

    fileprivate struct Request: Equatable {
        let subjectID: UUID?
        let sourceID: String
        let attempt: Int
        let foreground: Bool
    }

    @ObservationIgnored private var previous: Request?

    fileprivate func load(_ request: Request, in library: CloudLibraryStore) async {
        if previous?.sourceID != request.sourceID || previous?.subjectID != request.subjectID {
            source = .null
            readings = nil
            failure = nil
        }
        guard request.foreground, let subjectID = request.subjectID, readings == nil else { return }
        previous = request
        loading = true
        defer { if previous == request { loading = false } }
        do {
            guard let sourceID = UUID(uuidString: request.sourceID) else { throw KnowledgeAccountError.invalidResponse }
            let path = "/api/v1/sources/" + sourceID.uuidString.lowercased()
            let metadata = try await library.client.json(path)
            try Task.checkCancellation()
            guard library.isForeground, library.activeSubjectID == subjectID else { return }
            guard UUID(uuidString: metadata.text("id")) == sourceID,
                  UUID(uuidString: metadata.text("subjectID")) == subjectID else {
                throw CloudFailure(code: "SOURCE_UNAVAILABLE", message: "This source is unavailable in this subject.")
            }
            // Keep the original file accessible even when a passage page fails.
            source = metadata
            let values = try await library.client.pages(CloudJSON.self, path: path + "/passages")
            let document = try await SourceReadings.make(values)
            try Task.checkCancellation()
            guard library.isForeground, library.activeSubjectID == subjectID else { return }
            readings = document
            failure = nil
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled, library.activeSubjectID == subjectID { failure = error.localizedDescription }
        }
    }
}

extension View {
    func loadPassages(_ sourceID: String, into reader: SourcePassageReader) -> some View {
        modifier(LoadSourcePassages(sourceID: sourceID, reader: reader))
    }
}

private struct LoadSourcePassages: ViewModifier {
    let sourceID: String
    let reader: SourcePassageReader
    @Environment(CloudLibraryStore.self) private var library

    func body(content: Content) -> some View {
        let request = SourcePassageReader.Request(subjectID: library.activeSubjectID, sourceID: sourceID,
                                                   attempt: reader.attempt, foreground: library.isForeground)
        content.task(id: request) { await reader.load(request, in: library) }
    }
}

struct SourceReadingStatus: View {
    let reader: SourcePassageReader

    var body: some View {
        if let message = reader.failure {
            InlineErrorMessage(message: message)
            Button { reader.attempt += 1 } label: {
                ActionProgressLabel(title: "Retry passages", systemImage: "arrow.clockwise",
                                    isBusy: reader.loading, busyTitle: "Loading passages…")
                    .foregroundStyle(Color(.label))
            }
            .disabled(reader.loading)
        } else if reader.readings == nil {
            HStack {
                ProgressView().accessibilityHidden(true)
                Text("Loading passages…")
            }
            .accessibilityElement(children: .combine)
        }
    }
}
