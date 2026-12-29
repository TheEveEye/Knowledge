import SwiftUI
import UniformTypeIdentifiers

/// A drawing and the labels printed on it occupy one row. Retain the
/// source order of longer captions, corrections and marked passages.
struct ReadingLine: Identifiable {
    struct DiagramLabel {
        let segmentID: String
        let text: String

        // A centered dot would turn independent labels like r, θ, mg into
        // an apparent product. Keep this transcription separate from math.
        static func summary(_ labels: [Self]) -> Text {
            let list = labels.map(\.text).joined(separator: ", ")
            return Text("Diagram labels  \(list)")
        }
    }

    let part: CloudJSON
    var labels: [DiagramLabel] = []
    var tableRows: [ReadingLine] = []
    var id: String { Self.key(part) }

    private static func key(_ part: CloudJSON) -> String {
        part.text("sourceID") + "/" + part.text("segmentID")
    }

    static func group(_ parts: [CloudJSON], focus: String?) -> [ReadingLine] {
        var lines: [ReadingLine] = []
        var figures: [String: Int] = [:]
        for part in parts {
            let reading = part.value("reading")
            let parent = part.text("sourceID") + "/" + reading.text("parentID")
            let text = part.text("text").trimmed
            let printed = reading.text("role") == "body" && text.count <= 18 &&
                text.split(whereSeparator: \.isWhitespace).count <= 3
            if (part.value("label").flag || printed), let index = figures[parent],
               part.text("visibility") == "open", part.text("segmentID") != focus,
               part.text("correction").isEmpty, part.text("concern").isEmpty, reading.text("uncertainty").isEmpty,
               !text.isEmpty, text != "[figure]" {
                lines[index].labels.append(DiagramLabel(segmentID: part.text("segmentID"), text: text))
            } else {
                if reading.text("role") == "figure", part.text("visibility") == "open" {
                    figures[key(part)] = lines.count
                }
                lines.append(ReadingLine(part: part))
            }
        }
        return lines
    }

    // Keep a header and its rows in one grid. A marked line, a selected
    // quote or an irregular row still needs its own context and controls.
    static func blocks(_ parts: [CloudJSON], focus: String?) -> [ReadingLine] {
        var blocks: [ReadingLine] = []
        for line in group(parts, focus: focus) {
            let p = line.part, row = p.value("reading")
            if let last = blocks.indices.last, row.text("role") == "row",
               blocks[last].id == p.text("sourceID") + "/" + row.text("parentID"),
               blocks[last].part.value("reading").text("role") == "table",
               blocks[last].part.text("visibility") == "open", p.text("visibility") == "open",
               !row.value("cells").array.isEmpty,
               row.value("cells").array.count == blocks[last].part.value("reading").value("cells").array.count,
               p.text("segmentID") != focus, p.text("contextAuthor").isEmpty,
               p.text("concern").isEmpty, row.text("uncertainty").isEmpty, !p.value("excerpt").flag {
                blocks[last].tableRows.append(line)
            } else {
                blocks.append(line)
            }
        }
        return blocks
    }
}

extension ReadingTable {
    init(rows: [ReadingLine]) {
        let data = rows.map { $0.part.value("reading").value("cells").array.map { $0.string ?? "" } }
        let corrections = rows.indices.filter { !rows[$0].part.text("correction").isEmpty }
        self.init(headings: data.first ?? [], rows: Array(data.dropFirst()), correctedLines: Set(corrections))
    }
}

/// Show only a server-approved region. Opening the complete original is
/// a separate, explicit action because a page may contain solutions.
struct MaterialDiagram: View {
    let item: CloudJSON
    let part: CloudJSON
    let labels: [ReadingLine.DiagramLabel]
    var maxHeight: CGFloat = 300
    var offerOriginal = true
    @Environment(CloudLibraryStore.self) private var library
    @State private var state: Display = .loading
    @State private var attempt = 0
    @State private var enlarged = false

    private enum Display {
        case loading
        case image(CGImage, partial: Bool, clipped: Set<String>)
        case unavailable
        case failed
    }

    private var name: String {
        let page = part.value("page").int
        return page > 0 ? "Diagram on page \(page)" : "Diagram"
    }

    private var canRequest: Bool {
        !part.value("context").flag && part.text("visibility") == "open" &&
            part.text("role") == "figure" && part.text("correction").isEmpty &&
            item.value("editable").flag && !["assignment", "question"].contains(item.text("role"))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            switch state {
            case .loading:
                ProgressView("Opening diagram…")
            case .image(let image, let partial, let clipped):
                Button {
                    enlarged = true
                } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        picture(image)
                            .frame(maxWidth: .infinity, maxHeight: maxHeight)
                        Label("Enlarge diagram", systemImage: "plus.magnifyingglass")
                            .font(.subheadline)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .sheet(isPresented: $enlarged) {
                    DiagramDetail(title: name) {
                        picture(image)
                    } details: {
                        scopeNotice
                        if partial {
                            partialWarning(clipped)
                            original
                        }
                        diagramLabels
                    }
                }
                scopeNotice
                if partial {
                    partialWarning(clipped)
                    original
                }
            case .unavailable:
                Label(name, systemImage: "photo")
                Text("Open the original to see the drawing. It may include answers.")
                    .font(.footnote).foregroundStyle(.secondary)
                original
            case .failed:
                Text("Couldn’t load the diagram.")
                Button("Try again", systemImage: "arrow.clockwise") { attempt += 1 }
                    .buttonStyle(.borderless)
            }
            diagramLabels
        }
        .task(id: attempt) {
            guard canRequest, let subject = library.loadedSubjectID else { state = .unavailable; return }
            state = .loading
            let path = "/api/v1/subjects/" + subject.uuidString.lowercased() + "/materials/figure"
            let request = ["id": item.value("id"), "version": item.value("version"),
                           "sourceID": part.value("sourceID"), "segmentID": part.value("segmentID")]
            do {
                let value = try await library.client.json(path, method: "POST", body: .object(request), timeout: 18)
                try Task.checkCancellation()
                let image = await Self.decode(value.text("jpeg"))
                try Task.checkCancellation()
                guard library.loadedSubjectID == subject else { state = .unavailable; return }
                if let image {
                    let clipped = Set(value.value("clippedLabels").array.compactMap(\.string))
                    state = .image(image, partial: value.value("partial").flag, clipped: clipped)
                }
                else { state = .unavailable }
            } catch {
                if !Task.isCancelled { state = .failed }
            }
        }
    }

    @ViewBuilder private var scopeNotice: some View {
        if part.value("textOnly").flag {
            Label("Tutor has the text only. You can use this drawing for comparison.", systemImage: "text.page")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func picture(_ image: CGImage) -> some View {
        Image(image, scale: 1, label: Text(name))
            .resizable()
            .scaledToFit()
    }

    @ViewBuilder private var original: some View {
        let page = part.value("page").int
        if offerOriginal, page > 0, let id = UUID(uuidString: part.text("sourceID")),
           let source = library.sources.first(where: { $0.cloudID == part.text("sourceID") }),
           ["pdf", "images"].contains(source.text("kind")) {
            CloudSourceRegion(sourceID: id, page: page, isPhoto: source.text("kind") == "images",
                              segment: SourceSegment(part), fullPageOnly: true)
                .font(.subheadline)
        }
    }

    private func partialWarning(_ ids: Set<String>) -> some View {
        let edge = labels.filter { ids.contains($0.segmentID) }.map(\.text)
        let message = edge.isEmpty || edge.count > 4
            ? "Partial diagram. Check the edges and labels in the original."
            : "Partial diagram. The crop may cut off " + edge.map { "“\($0)”" }.joined(separator: ", ") + "."
        return Label(message, systemImage: "viewfinder")
            .font(.footnote).foregroundStyle(.secondary)
    }

    @ViewBuilder private var diagramLabels: some View {
        if labels.count > 6 {
            DisclosureGroup("Diagram labels (\(labels.count))") {
                Text(verbatim: labels.map(\.text).joined(separator: "\n"))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else if !labels.isEmpty {
            ReadingLine.DiagramLabel.summary(labels)
                .accessibilityLabel("Diagram labels, " + labels.map(\.text).joined(separator: ", "))
                .textSelection(.enabled)
        }
    }

    @concurrent nonisolated private static func decode(_ jpeg: String) async -> CGImage? {
        guard !jpeg.isEmpty, jpeg.utf8.count <= 2_796_204, let data = Data(base64Encoded: jpeg),
              data.count <= 2 * 1024 * 1024, !Task.isCancelled else { return nil }
        return photoThumbnail(data, allowing: [.jpeg], maxPixelSize: 1280)
    }
}
