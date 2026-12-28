import SwiftUI

private enum SourceAnchor: Hashable {
    case beginning
    case passage(String)
}

struct SourceDetailContent: View {
    let title: String
    let reader: SourcePassageReader
    let focus: String?
    let quote: String
    let openingPage: Int?
    let onOpenOriginal: (Int?) -> Void

    @State private var query = ""
    @State private var searching = false
    @State private var result: (request: Search, passages: [SourceSegment])?
    @State private var destination: SourceAnchor?
    @State private var selectedMatch: (id: String, text: String)?
    @AccessibilityFocusState private var focusedPassage: SourceAnchor?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private struct Search: Equatable {
        let id: UUID?
        let text: String
    }

    var body: some View {
        let document = reader.readings
        let request = Search(id: document?.id, text: query.trimmed)
        ScrollViewReader { proxy in
            List {
                if let document, !request.text.isEmpty {
                    matches(request, document: document)
                } else {
                    if reader.source != .null {
                        SourceDetails(source: reader.source, openingPage: openingPage, onOpenOriginal: onOpenOriginal)
                        LinkedMaterials(sourceID: reader.source.cloudID, collapsed: true)
                    }
                    SourceReadingStatus(reader: reader)
                    if let document { content(document) }
                }
            }
            .modifier(ImportReadingWidth())
            .navigationTitle(title)
            .scrollDismissesKeyboard(.interactively)
            .searchable(text: $query, isPresented: $searching, placement: .toolbar, prompt: "Search source")
            .searchToolbarBehavior(.minimize)
            .task(id: request) {
                guard let document, !request.text.isEmpty else { result = nil; return }
                if let values = try? await document.matching(request.text), !Task.isCancelled {
                    result = (request, values)
                }
            }
            .onChange(of: document?.id, initial: true) {
                if let focus, document?[focus] != nil { destination = .passage(focus) }
            }
            .onChange(of: destination) {
                guard let destination else { return }
                proxy.scrollTo(destination, anchor: destination == .beginning ? .top : .center)
                focusedPassage = destination
                self.destination = nil
            }
            .toolbar {
                if sizeClass == .compact { DefaultToolbarItem(kind: .search, placement: .topBarTrailing) }
            }
            .toolbar {
                if let document, !document.passages.isEmpty {
                    Menu("Go to passage", systemImage: "list.bullet") {
                        if let focus, document[focus] != nil {
                            Button("Cited passage", systemImage: "text.quote") { jump(to: .passage(focus)) }
                        }
                        Button("Beginning", systemImage: "arrow.up.to.line") { jump(to: .beginning) }
                        Section {
                            ForEach(document.starts) { start in
                                Button {
                                    jump(to: .passage(start.id))
                                } label: {
                                    let name = start.reading.text("role") == "heading" ? start.text : start.locationLabel
                                    Text(name.isEmpty ? document.label(for: start) : name)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func content(_ document: SourceReadings) -> some View {
        if let focus, document[focus] == nil {
            InlineErrorMessage(message: "This source passage is unavailable.")
        } else if document.passages.isEmpty, reader.source.text("error").isEmpty {
            ContentUnavailableView("No passages available", systemImage: "doc.text")
        }
        if !document.passages.isEmpty {
            let showLines = document.isTableLine(focus) || document.isTableLine(selectedMatch?.id)
            Section(document.hasTranscriptions ? "Source readings" : "Original passages") {
                ForEach(showLines ? document.passages : document.overview) { passage in
                    VStack(alignment: .leading) {
                        if !showLines, let table = document.tables[passage.id] {
                            sourceTable(table, document: document)
                        } else {
                            SourcePassageContent(passage: passage, document: document,
                                                 quote: passage.id == focus ? quote : "", cited: passage.id == focus,
                                                 match: selectedMatch?.id == passage.id ? selectedMatch?.text ?? "" : "")
                        }
                        let links = passage.reading.value("links").array
                        ForEach(links.indices, id: \.self) { i in
                            let link = links[i]
                            if let target = document[link.text("targetID")] {
                                Button { jump(to: .passage(target.id)) } label: {
                                    Label {
                                        Text(link.text("label") + " → " + target.text)
                                            .foregroundStyle(Color(.label))
                                    } icon: { Image(systemName: "arrow.turn.down.right") }
                                    .font(.subheadline)
                                    .frame(minHeight: 44)
                                }
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                    .accessibilityFocused($focusedPassage, equals: .passage(passage.id))
                    .id(SourceAnchor.passage(passage.id))
                }
            }
        }
    }

    private func sourceTable(_ table: SourceReadings.Table, document: SourceReadings) -> some View {
        let label = "Passages \((table.lines.startIndex + 1).formatted())–\(table.lines.endIndex.formatted())"
        return VStack(alignment: .leading, spacing: 8) {
            Text([label, table.lines.first?.section].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
            ReadingTable(headings: table.headings, rows: table.rows)
            DisclosureGroup {
                ForEach(table.lines) { line in
                    VStack(alignment: .leading) {
                        Text(document.label(for: line)).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                        Text(verbatim: line.text).textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 4)
                }
            } label: {
                Text("Original lines")
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
                    .accessibilityValue(label)
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func matches(_ request: Search, document: SourceReadings) -> some View {
        if let result, result.request == request {
            if result.passages.isEmpty {
                ContentUnavailableView.search(text: request.text)
            } else {
                Section("Results · \(result.passages.count)") {
                    ForEach(result.passages) { passage in
                        let text = passage.text
                        let range = text.localizedStandardRange(of: request.text)
                        let match = range.map { String(text[$0]) } ?? ""
                        Button { jump(to: .passage(passage.id), match: match) } label: {
                            VStack(alignment: .leading) {
                                let label = [document.label(for: passage), passage.locationLabel]
                                Text(label.filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.subheadline.weight(.medium))
                                if let range {
                                    let start = text.index(range.lowerBound, offsetBy: -48, limitedBy: text.startIndex) ?? text.startIndex
                                    let snippet = (start == text.startIndex ? "" : "…") + text[start...]
                                    SourcePassageText(text: String(snippet), quote: match).textSelection(.disabled).lineLimit(4)
                                } else {
                                    Text(text).lineLimit(4)
                                }
                            }
                            .foregroundStyle(Color(.label))
                        }
                        .accessibilityHint("Shows this passage in the source")
                    }
                }
            }
        }
    }

    private func jump(to anchor: SourceAnchor, match: String = "") {
        searching = false
        query = ""
        if case .passage(let id) = anchor { selectedMatch = (id, match) }
        else { selectedMatch = nil }
        destination = anchor
    }
}

private struct SourceDetails: View {
    let source: CloudJSON
    let openingPage: Int?
    let onOpenOriginal: (Int?) -> Void
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let photos = source.value("photos").array
        Section {
            if let date = CloudDates.date(source.text("createdAt")) {
                Text("Imported \(date.formatted(date: .abbreviated, time: .shortened))")
                    .foregroundStyle(.secondary)
            }
            if photos.isEmpty {
                openOriginal(nil, title: "Open original file")
            } else {
                DisclosureGroup("Original photos · \(photos.count)") {
                    ForEach(photos.indices, id: \.self) { index in
                        openOriginal(index + 1, title: "Page \(index + 1) · \(photos[index].text("name"))")
                    }
                }
            }
            if let sourceID = UUID(uuidString: source.cloudID), let subject = library.activeSubject,
               subject.id == UUID(uuidString: source.text("subjectID")), library.loadedSubjectID == subject.id {
                let material = ImportedMaterial(sourceID: sourceID, subjectID: subject.id, library: library)
                if !material.counts.isEmpty {
                    NavigationLink {
                        List { ImportedMaterialSections(material: material) }
                            .modifier(ImportReadingWidth())
                            .navigationTitle("Study material")
                    } label: {
                        VStack(alignment: .leading) {
                            Label("Study material", systemImage: "book")
                            ImportCountText(counts: material.counts).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if !source.text("error").isEmpty { InlineErrorMessage(message: source.text("error")) }
        }
        .id(SourceAnchor.beginning)
        let notes = source.value("reviewNotes").array.compactMap(\.string)
        if !notes.isEmpty {
            Section("Review notes") {
                ForEach(notes.indices, id: \.self) { i in SourceReviewNote(text: notes[i]) }
            }
        }
    }

    private func openOriginal(_ page: Int?, title: String) -> some View {
        Button { onOpenOriginal(page) } label: {
            ActionProgressLabel(title: title, systemImage: page == nil ? "doc" : "photo",
                                isBusy: openingPage == (page ?? 0),
                                busyTitle: page == nil ? "Opening original file…" : "Opening photo…")
                .foregroundStyle(Color(.label))
        }
        .disabled(openingPage != nil)
    }
}
