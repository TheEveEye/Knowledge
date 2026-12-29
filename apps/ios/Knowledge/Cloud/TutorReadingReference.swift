import SwiftUI

/// The saved summary holds locators only. Fetch exactly the Tutor
/// projection of this edition before showing any of its content.
struct TutorReadingReference: View {
    let item: CloudJSON
    let subjectID: UUID
    let notebook: Bool
    let openReading: () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var expanded = true
    @State private var lines: [ReadingLine]?
    @State private var failed = false

    private var reference: CloudJSON { item.value("reference") }
    private var kind: String { reference.text("kind") }
    private var title: String {
        let first = reference.value("parts").array.first?.text("sourceID")
        let name = library.sources.first { $0.cloudID == first }?.text("title") ?? "Reading"
        if kind == "update" { return "Linked update · " + name }
        let pages = Set((lines ?? []).map { $0.part.value("page").int }.filter { $0 > 0 })
        if pages.count == 1, let page = pages.first { return name + " · Page \(page)" }
        return name
    }

    var body: some View {
        if kind == "original" {
            fallback("Check the drawing in the original. It may also show answers.")
        } else if kind == "reading" || failed {
            fallback("Use the full reading for the supporting details.")
        } else {
            DisclosureGroup(isExpanded: $expanded) {
                if let lines {
                    evidence(lines)
                        .padding(.top, 6)
                } else {
                    ProgressView("Opening reading…").frame(maxWidth: .infinity, minHeight: 52)
                }
            } label: {
                Label(title, systemImage: kind == "figure" ? "photo" : kind == "table" ? "tablecells" : "book")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Color(uiColor: .label))
                    .frame(minHeight: 38)
            }
            .tint(Color(uiColor: .label))
            .padding(.horizontal, 14)
            .padding(.top, 4)
            .padding(.bottom, expanded ? 14 : 4)
            .background(.quaternary.opacity(0.55), in: .rect(cornerRadius: 16))
            .task(id: item.text("version")) { await fetch() }
        }
    }

    private func fallback(_ explanation: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(explanation).font(.subheadline)
            Button("View reading", systemImage: "book", action: openReading)
                .buttonStyle(.bordered)
                .tint(Color(uiColor: .label))
        }
    }

    @ViewBuilder private func evidence(_ rows: [ReadingLine]) -> some View {
        if kind == "figure", let line = rows.first {
            MaterialDiagram(item: item, part: line.part, labels: line.labels, maxHeight: notebook ? 172 : 280)
                .id(line.id)
        } else if kind == "update", let change = rows.first(where: { $0.part.value("correctionFrom") != .null })?.part {
            VStack(alignment: .leading, spacing: 8) {
                let note = change.value("correctionFrom")
                ForEach(rows.filter { $0.part.text("sourceID") == note.text("sourceID") }) { row in
                    let heading = row.part.value("reading").text("role") == "heading"
                    let witness = row.part.text("segmentID") == note.text("segmentID")
                    Text(heading ? row.part.text("text").readingHeading : row.part.text("text"))
                        .font(.callout.weight(heading || witness ? .medium : .regular))
                        .fixedSize(horizontal: false, vertical: true)
                }
                Divider()
                let name = library.readingName(change.text("sourceID"))
                Label(name.map { "Your correction · " + $0 } ?? "Your correction", systemImage: "pencil")
                    .font(.subheadline.weight(.medium))
                if change.value("reading").text("role") == "row" {
                    table(rows.filter { $0.part.text("sourceID") == change.text("sourceID") })
                } else {
                    Text(change.text("text")).font(.callout).fixedSize(horizontal: false, vertical: true)
                }
            }
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if kind == "table" {
            table(rows)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(rows) { row in
                    let part = row.part
                    let heading = part.value("reading").text("role") == "heading"
                    Text(heading ? part.text("text").readingHeading : part.text("text"))
                        .font(.callout.weight(heading ? .semibold : .regular))
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func table(_ rows: [ReadingLine]) -> some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 20, verticalSpacing: 8) {
                ForEach(rows) { row in
                    let cells = row.part.value("reading").value("cells").array
                    GridRow {
                        ForEach(cells.indices, id: \.self) { i in
                            Text(cells[i].string ?? "")
                                .fontWeight(row.id == rows.first?.id ? .semibold : .regular)
                        }
                        if !row.part.text("correction").isEmpty {
                            Image(systemName: "pencil").accessibilityLabel("Your correction")
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .font(.callout)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func fetch() async {
        guard library.loadedSubjectID == subjectID, let reading = TutorReading(item) else { failed = true; return }
        let path = "/api/v1/subjects/" + subjectID.uuidString.lowercased() + "/materials/open"
        let scope = CloudJSON.object(["items": .array([reading.json]),
                                      "sourceIDs": item.value("sourceIDs"), "intent": .string("tutor")])
        do {
            let response = try await library.client.json(path, method: "POST", body: scope, timeout: 18)
            try Task.checkCancellation()
            guard library.loadedSubjectID == subjectID, reading.item(in: library.subjectMaterials) != nil,
                  let delivery = response.value("items").array.first,
                  delivery.value("item").cloudID == item.cloudID,
                  delivery.value("item").text("version") == reading.version else { failed = true; return }
            let parts = delivery.value("parts").array
            let all = kind == "figure" ? ReadingLine.group(parts, focus: nil) : parts.map { ReadingLine(part: $0) }
            let selected = reference.value("parts").array
            let resolved = selected.compactMap { target in
                all.first { row in
                    row.part.text("sourceID") == target.text("sourceID") &&
                    row.part.text("segmentID") == target.text("segmentID") && row.part.text("visibility") == "open"
                }
            }
            guard !resolved.isEmpty, resolved.count == selected.count,
                  kind != "table" || resolved.allSatisfy({ !$0.part.value("reading").value("cells").array.isEmpty }) else {
                failed = true
                return
            }
            if kind == "update" {
                let changes = resolved.filter { $0.part.value("correctionFrom") != .null }
                guard changes.count == 1, let change = changes.first?.part else { failed = true; return }
                let note = change.value("correctionFrom")
                guard !change.text("correction").isEmpty, change.text("text") == change.text("correction"),
                      note.text("sourceID") != change.text("sourceID"),
                      resolved.contains(where: { $0.part.text("sourceID") == note.text("sourceID") &&
                          $0.part.text("segmentID") == note.text("segmentID") }) else { failed = true; return }
                if change.value("reading").text("role") == "row" {
                    let table = resolved.filter { $0.part.text("sourceID") == change.text("sourceID") }
                    let width = change.value("reading").value("cells").array.count
                    guard width >= 2, table.first?.part.value("reading").text("role") == "table",
                          table.allSatisfy({ $0.part.value("reading").value("cells").array.count == width }) else {
                        failed = true
                        return
                    }
                }
            }
            lines = resolved
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

extension String {
    var readingHeading: String {
        trimmed.replacingOccurrences(of: #"^#{1,6}\s+"#, with: "", options: .regularExpression)
    }
}
