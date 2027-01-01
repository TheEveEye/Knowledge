#if DEBUG && targetEnvironment(simulator)
import SwiftUI

/// Run compiled examples through the same decoder, board and work binding as a lesson.
struct TutorCanvasRehearsal: View {
    struct Example: Decodable {
        let board: TutorBoard
        var work: TutorBoardWork
    }
    @State private var examples: [Example]
    @State private var index: Int

    init(_ data: String) {
        let decoded = try? JSONDecoder().decode([Example].self, from: Data(data.utf8))
        let items = decoded?.filter { $0.work.fits($0.board) } ?? []
        _examples = State(initialValue: items)
        let requested = Int(ProcessInfo.processInfo.environment["CANVAS_INDEX"] ?? "") ?? 0
        _index = State(initialValue: items.indices.contains(requested) ? requested : 0)
    }

    var body: some View {
        NavigationStack {
            if examples.indices.contains(index) {
                let item = examples[index]
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Picker("Drawing", selection: $index) {
                            ForEach(examples.indices, id: \.self) { i in
                                Text("Example \(i+1)").tag(i)
                            }
                        }.pickerStyle(.segmented)
                        TutorBoardView(board: item.board, work: $examples[index].work,
                                       editable: true, sharing: false, onFrame: { _ in })
                        if let program = item.board.sketch?.scene?.program, let state = item.work.canvas {
                            Text("Tutor view").font(.headline)
                            Text(verbatim: program.summary(state)).foregroundStyle(.secondary)
                        }
                    }.frame(maxWidth: 680).padding()
                }
                .navigationTitle("Canvas rehearsal")
                .navigationBarTitleDisplayMode(.inline)
            } else {
                Text("Invalid canvas examples")
            }
        }
    }
}
#endif
