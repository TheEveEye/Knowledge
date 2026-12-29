import PencilKit
import SwiftUI

/// A read-only view of the current figure. No new board, drawing session,
/// capture, or display confirmation is created by magnification.
struct TutorFigureDetail: Identifiable, View {
    enum Ink {
        case phone([[TutorBoardWork.Position]])
        case page(UIImage?)

        static func page(_ drawing: PKDrawing, frame: CGRect) -> Self {
            // Crop the displayed diagram once. Panning and pinching should
            // never rasterize the notebook again or show a different page.
            guard !drawing.strokes.isEmpty, !frame.isEmpty else { return .page(nil) }
            let inset = TutorSketch.Plane.bleed * TutorSketch.Plane(in: frame).scale
            let crop = frame.insetBy(dx: -inset, dy: -inset)
            return .page(drawing.image(from: crop, scale: min(4, 2048 / crop.width)))
        }
    }

    let id = UUID()
    let board: TutorBoard
    let sketch: TutorSketch
    let ink: Ink

    var body: some View {
        DiagramDetail(title: board.title) {
            picture
        } details: {
            if !board.instructions.isEmpty, board.title != board.instructions {
                TutorBoardText(board.instructions)
            }
            let labels = sketch.scene?.labels.map(\.text) ?? sketch.marks.map(\.label).filter { !$0.isEmpty }
            if !labels.isEmpty {
                Text("Labels").font(.headline).accessibilityAddTraits(.isHeader)
                ForEach(labels.indices, id: \.self) { i in
                    Text(verbatim: labels[i])
                }
            }
        }
    }

    @ViewBuilder private var picture: some View {
        if case .phone(let strokes) = ink, !strokes.isEmpty {
            TutorFigurePaper(sketch: sketch, strokes: strokes)
        } else {
            TutorInsetSketch(sketch: sketch)
                .overlay {
                    if case .page(let image?) = ink {
                        Image(uiImage: image)
                            .resizable()
                            .accessibilityHidden(true)
                    }
                }
        }
    }
}

/// Magnifies only the supplied view. The caller must explicitly open
/// the original before providing a full page.
struct DiagramDetail<Picture: View, Details: View>: View {
    let title: String
    var original = false
    @ViewBuilder let picture: () -> Picture
    @ViewBuilder let details: () -> Details
    @Environment(\.dismiss) private var dismiss
    @State private var zoom: CGFloat = 1
    @GestureState private var magnification: CGFloat = 1

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    TutorBoardText(title)
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    ScrollView(.horizontal) {
                        picture()
                            .containerRelativeFrame(.horizontal) { width, _ in
                                width * min(4, max(1, zoom * magnification))
                            }
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .simultaneousGesture(
                        MagnifyGesture()
                            .updating($magnification) { value, state, _ in state = value.magnification }
                            .onEnded { zoom = min(4, max(1, zoom * $0.magnification)) }
                    )
                    details()
                }
                .textSelection(.enabled)
                .frame(maxWidth: 850, alignment: .leading)
                .padding()
            }
            .background(.background)
            .navigationTitle(original ? "Original" : "Diagram")
            .navigationBarTitleDisplayMode(.inline)
            .accessibilityAction(.escape) { dismiss() }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .keyboardShortcut("w")
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Zoom out", systemImage: "minus.magnifyingglass") { zoom = max(1, zoom / 1.5) }
                        .disabled(zoom <= 1)
                        .keyboardShortcut("-")
                    Button(original ? "Fit page" : "Fit diagram", systemImage: "arrow.down.right.and.arrow.up.left") { zoom = 1 }
                        .disabled(zoom == 1)
                        .keyboardShortcut("0")
                    Button("Zoom in", systemImage: "plus.magnifyingglass") { zoom = min(4, zoom * 1.5) }
                        .disabled(zoom >= 4)
                        .keyboardShortcut("+")
                }
            }
        }
        .presentationSizing(.page)
    }

}
