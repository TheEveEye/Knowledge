import PencilKit
import SwiftUI

/// References to the lesson controller's in-memory pages. Looking back
/// never changes the active lesson, the displayed diagram or Live's input.
@MainActor @Observable
final class TutorNotebookHistory {
    struct Entry: Identifiable {
        let id: String
        var title: String
        let page: TutorInkPage
        let graph: TutorBoard?
        let work: TutorBoardWork?

        @MainActor func frame(locale: Locale) -> TutorNotebookFrame {
            let plot = graph.flatMap { board in
                board.axes.map {
                    TutorBoardGraph(board: board, axes: $0, positions: work?.points ?? [],
                                    strokes: work?.strokes ?? [], editable: false, drawing: false, send: { _ in })
                }
            }
            return TutorNotebookFrame(ink: page.completedInk, graph: plot, locale: locale,
                                      diagram: page.sketchHidden ? nil : page.diagram,
                                      size: page.size(hasGraph: plot != nil))
        }
    }

    private(set) var entries: [Entry] = []

    func completeSetup(id: String, question: String) {
        guard let index = entries.firstIndex(where: { $0.id == id }) else { return }
        entries[index].title = question
    }

    func remember(id: String, page: TutorInkPage, lesson: TutorSession, graph: TutorBoard, work: TutorBoardWork) {
        let index = entries.firstIndex { $0.id == id }
        let setup = lesson.notebookPage?.setup ?? lesson.notebookPage?.reference
        let title = index.map { entries[$0].title } ?? setup ?? lesson.liveQuestion?.text ?? lesson.board.instructions
        let plot = graph.kind == "graph"
        let entry = Entry(id: id, title: title, page: page, graph: plot ? graph : nil, work: plot ? work : nil)
        if let index { entries[index] = entry }
        else { entries.append(entry) }
    }
}

struct TutorNotebookHistoryView: View {
    let entries: [TutorNotebookHistory.Entry]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    ForEach(entries.reversed()) { entry in
                        TutorBoardText(entry.title).accessibilityAddTraits(.isHeader)
                        NotebookPreview(entry: entry)
                    }
                }
                .padding()
            }
            .navigationTitle("Notebook pages")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
    }
}

private struct NotebookPreview: View {
    let entry: TutorNotebookHistory.Entry
    @State private var image: CGImage?
    @Environment(\.locale) private var locale

    var body: some View {
        let frame = entry.frame(locale: locale)
        Group {
            if let image {
                Image(decorative: image, scale: 1)
                    .resizable()
                    .scaledToFit()
                    .overlay { Rectangle().strokeBorder(.separator) }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Notebook page")
                    .accessibilityValue(Text(verbatim: description))
            } else {
                Color.clear.aspectRatio(frame.size, contentMode: .fit)
            }
        }
        .task(id: frame) { image = frame.render() }
        .onDisappear { image = nil }
    }

    private var description: String {
        let strokes = entry.page.completedInk.strokes.count
        let diagram = entry.page.sketchHidden ? nil : entry.page.diagram?.sketch.summary
        return [diagram ?? entry.graph?.title, strokes == 1 ? "1 stroke" : "\(strokes) strokes"]
            .compactMap { $0 }.joined(separator: ". ")
    }
}
