import SwiftUI

/// The saved summary holds locators only. Fetch exactly the Tutor
/// projection of this edition before showing any of its content.
struct TutorReadingReference: View {
    let item: CloudJSON
    let model: TutorSessionController
    let notebook: Bool
    let offerOriginal: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var expanded = true
    @State private var lines: [ReadingLine]?
    @State private var failed = false

    private var reference: CloudJSON { item.value("reference") }
    private var kind: String {
        if reference != .null { return reference.text("kind") }
        return model.lesson.objective.reading?.showPassage == true ? "passage" : "comparison"
    }
    private var title: String {
        if kind == "comparison" { return "Compare the accounts" }
        let first = reference.value("parts").array.first?.text("sourceID") ?? item.value("sourceIDs").array.first?.string
        let name = library.sources.first { $0.cloudID == first }?.text("title") ?? "Reading"
        if kind == "update" { return "Linked update · " + name }
        let pages = Set((lines ?? []).map { $0.part.value("page").int }.filter { $0 > 0 })
        if pages.count == 1, let page = pages.first { return name + " · Page \(page)" }
        return name
    }

    var body: some View {
        if kind == "original" {
            fallback("Check the drawing in the original. It may also show answers.")
        } else if failed {
            fallback("Open the reading to check the supporting details.")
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
        Label(explanation, systemImage: "book").font(.subheadline)
    }

    @ViewBuilder private func evidence(_ rows: [ReadingLine]) -> some View {
        if kind == "figure", let line = rows.first {
            MaterialDiagram(item: item, part: line.part, labels: line.labels, maxHeight: notebook ? 172 : 280,
                            offerOriginal: offerOriginal)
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
                    ReadingTable(rows: rows.filter { $0.part.text("sourceID") == change.text("sourceID") })
                } else {
                    Text(change.text("text")).font(.callout).fixedSize(horizontal: false, vertical: true)
                }
            }
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if kind == "table" {
            ReadingTable(rows: rows)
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

    private func fetch() async {
        let lesson = model.lesson
        guard library.loadedSubjectID == lesson.subjectID, TutorReading(item) == lesson.settings.reading else {
            failed = true
            return
        }
        do {
            let response = try await library.client.json(lesson.readingsPath, timeout: 18)
            try Task.checkCancellation()
            guard let readings = lesson.readings(response, in: library), let first = readings.first else { failed = true; return }
            if kind == "comparison" {
                lines = comparison(readings)
                failed = lines == nil
                return
            }
            let parts = first.entry.value("parts").array
            if kind == "passage" {
                guard !first.entry.value("excerpt").flag, !parts.isEmpty,
                      parts.allSatisfy({ $0.text("visibility") == "open" && $0.text("correction").isEmpty &&
                          $0.text("concern").isEmpty && !$0.value("excerpt").flag && !$0.value("context").flag }) else {
                    failed = true
                    return
                }
                lines = parts.map { ReadingLine(part: $0) }
                return
            }
            let all = kind == "figure" ? ReadingLine.group(parts, focus: nil) : parts.map { ReadingLine(part: $0) }
            let selected = reference.value("parts").array
            let resolved = selected.compactMap { target in
                all.first { row in
                    row.part.text("sourceID") == target.text("sourceID") &&
                    row.part.text("segmentID") == target.text("segmentID") && row.part.text("visibility") == "open"
                }
            }
            guard !resolved.isEmpty, resolved.count == selected.count, !resolved.contains(where: {
                $0.part.value("excerpt").flag || $0.part.value("textOnly").flag
            }),
                  kind != "table" || resolved.allSatisfy({ !$0.part.value("reading").value("cells").array.isEmpty }) else {
                failed = true
                return
            }
            if kind == "setup", resolved.contains(where: {
                lesson.board.instructions.contains($0.part.text("text").trimmed)
            }) {
                // A short variant of this question already includes its givens.
                expanded = false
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

    // Keep both short accounts next to the question. Longer documents
    // and passages needing interpretation stay in the full reader.
    private func comparison(_ readings: [TutorSectionReading]) -> [ReadingLine]? {
        guard let first = readings.first,
              let second = readings.first(where: { $0.entry.text("relation") == "compares" && $0.item.text("role") == "account" })
        else { return nil }
        let pair = [first, second]
        guard pair.allSatisfy({ !$0.entry.value("excerpt").flag && $0.item.text("issue").isEmpty }) else { return nil }
        let parts = pair.flatMap { $0.entry.value("parts").array }
        let rows = parts.map { ReadingLine(part: $0) }
        guard !rows.isEmpty, rows.count <= 10, Set(rows.map(\.id)).count == rows.count,
              parts.reduce(0, { $0 + $1.text("text").count }) <= 720,
              parts.allSatisfy({ $0.text("visibility") == "open" && $0.text("correction").isEmpty &&
                  $0.text("concern").isEmpty && !$0.value("context").flag &&
                  ["heading", "body", ""].contains($0.value("reading").text("role")) }) else { return nil }
        return rows
    }
}

extension String {
    var readingHeading: String {
        trimmed.replacingOccurrences(of: #"^#{1,6}\s+"#, with: "", options: .regularExpression)
    }
}
