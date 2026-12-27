import PencilKit
import SwiftUI

/// Live ink stays with this lesson in memory, separate from the structured
/// board edits that can be saved or submitted as an answer.
@MainActor
final class TutorNotebook {
    static let enabled = UIDevice.current.userInterfaceIdiom == .pad
    private var pages = [String: TutorInkPage]()

    func page(for exercise: String) -> TutorInkPage {
        if let page = pages[exercise] { return page }
        let page = TutorInkPage()
        pages[exercise] = page
        return page
    }
}

@MainActor @Observable
final class TutorInkPage {
    enum Tool: Equatable { case pen, eraser, hand }
    var tool = Tool.pen
    private(set) var ink = PKDrawing()
    private var past = [PKDrawing]()
    private var future = [PKDrawing]()
    var canUndo: Bool { !past.isEmpty }
    var canRedo: Bool { !future.isEmpty }

    func accept(_ drawing: PKDrawing) {
        guard ink != drawing else { return }
        past.append(ink)
        if past.count > 32 { past.removeFirst() }
        future.removeAll()
        ink = drawing
    }

    func undo() {
        guard let old = past.popLast() else { return }
        future.append(ink)
        ink = old
    }

    func redo() {
        guard let next = future.popLast() else { return }
        past.append(ink)
        ink = next
    }

    func clear() {
        accept(PKDrawing())
        tool = .pen
    }
}

/// The immutable identifier goes back with each asynchronous render. The
/// controller rechecks visibility, consent and call ownership on submission.
struct TutorNotebookSurface {
    let page: TutorInkPage
    let editable: Bool
    let canShare: Bool
    let sharing: Bool
    let changeSharing: () -> Void
    let visibility: (Bool) -> Void
    let interaction: (Bool) -> Void
    let submit: (CGImage) -> Void
}

extension EnvironmentValues {
    @Entry var tutorNotebook: TutorNotebookSurface? = nil
}

struct TutorNotebookView: View {
    let surface: TutorNotebookSurface
    var graph: TutorBoardGraph?
    @Environment(\.scenePhase) private var phase
    @Environment(\.preferredPencilDoubleTapAction) private var doubleTap
    @Environment(\.locale) private var locale
    @State private var visible = false
    @State private var nextFrame = ContinuousClock.now
    private var page: TutorInkPage { surface.page }

    var body: some View {
        let drawing = page.ink
        let size = TutorNotebookFrame.size(hasGraph: graph != nil)
        let snapshot = surface.sharing && visible && phase == .active
            ? TutorNotebookFrame(ink: drawing, graph: graph, locale: locale) : nil
        VStack(spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack { tools; Spacer(); sharing }
                VStack { tools; sharing }
            }
            .buttonStyle(.borderless)
            GeometryReader { area in
                ZStack(alignment: .topLeading) {
                    TutorNotebookPaper(graph: graph)
                    TutorNotebookInk(page: page, size: size, interaction: surface.interaction)
                        .allowsHitTesting(surface.editable && page.tool != .hand)
                }
                .frame(width: size.width, height: size.height)
                .environment(\.layoutDirection, .leftToRight)
                .clipped()
                .scaleEffect(area.size.width / size.width, anchor: .topLeading)
                .frame(width: area.size.width, height: area.size.height, alignment: .topLeading)
            }
            .aspectRatio(size, contentMode: .fit)
            .overlay { Rectangle().strokeBorder(.quaternary, lineWidth: 0.5).allowsHitTesting(false) }
            .onScrollVisibilityChange(threshold: 0.3) { shown in
                visible = shown
                surface.visibility(shown)
            }
            .onPencilDoubleTap { _ in
                if doubleTap == .switchEraser || doubleTap == .switchPrevious {
                    page.tool = page.tool == .eraser ? .pen : .eraser
                }
            }
        }
        .onDisappear {
            visible = false
            surface.visibility(false)
        }
        .task(id: snapshot) {
            guard let snapshot else { nextFrame = .now; return }
            if ContinuousClock.now < nextFrame {
                do { try await Task.sleep(until: nextFrame, clock: .continuous) }
                catch { return }
            }
            guard !Task.isCancelled, let image = snapshot.render() else { return }
            nextFrame = .now.advanced(by: .milliseconds(334))
            surface.submit(image)
        }
    }

    private var tools: some View {
        HStack(spacing: 2) {
            tool(.pen, "Pen", "pencil.tip")
            tool(.eraser, "Eraser", "eraser")
            if graph?.hasMovablePoints == true { tool(.hand, "Move points", "hand.point.up.left") }
            Button(action: page.undo) {
                Label("Undo stroke", systemImage: "arrow.uturn.backward").frame(minWidth: 44, minHeight: 44)
            }.disabled(!page.canUndo)
            Button(action: page.redo) {
                Label("Redo stroke", systemImage: "arrow.uturn.forward").frame(minWidth: 44, minHeight: 44)
            }.disabled(!page.canRedo)
            Button(action: page.clear) {
                Label("Clear handwriting", systemImage: "trash").frame(minWidth: 44, minHeight: 44)
            }
            .disabled(page.ink.strokes.isEmpty)
            .accessibilityHint("Removes the handwriting on this page. You can undo this.")
        }
        .labelStyle(.iconOnly)
        .fixedSize(horizontal: true, vertical: false)
        .disabled(!surface.editable)
    }

    private func tool(_ tool: TutorInkPage.Tool, _ name: LocalizedStringKey, _ symbol: String) -> some View {
        Button { page.tool = tool } label: {
            Label(name, systemImage: symbol).frame(minWidth: 44, minHeight: 44)
        }
        .tint(page.tool == tool ? Color.accentColor : Color.primary)
        .accessibilityAddTraits(page.tool == tool ? .isSelected : [])
    }

    private var sharing: some View {
        Button(action: surface.changeSharing) {
            Label(surface.sharing ? "Stop sharing notebook" : "Share notebook",
                  systemImage: surface.sharing ? "stop.circle.fill" : "rectangle.on.rectangle")
                .frame(minHeight: 44)
        }
        .accessibilityHint(surface.sharing ? "Stops sending the page to Tutor." : "Shares only the notebook page with Tutor during the call.")
        .disabled(!surface.sharing && !surface.canShare)
    }
}

/// Same geometry for the live page and its control-free video representation.
private struct TutorNotebookPaper: View {
    let graph: TutorBoardGraph?
    var body: some View {
        let size = TutorNotebookFrame.size(hasGraph: graph != nil)
        ZStack(alignment: .trailing) {
            Canvas { context, size in
                var dots = Path()
                for y in stride(from: 12.0, to: size.height, by: 24) {
                    for x in stride(from: 12.0, to: size.width, by: 24) {
                        dots.addEllipse(in: CGRect(x: x, y: y, width: 1.8, height: 1.8))
                    }
                }
                context.fill(dots, with: .color(.secondary.opacity(0.26)))
            }
            if let graph {
                graph.notebookPlot.frame(width: 472, height: 456)
                    .dynamicTypeSize(.large)
                    .padding(.trailing, 10)
            }
        }
        .frame(width: size.width, height: size.height)
    }
}

struct TutorNotebookFrame: Equatable {
    // Keep room for the point controls below a plot. Without a plot the
    // whole page can be used for working through the problem.
    static func size(hasGraph: Bool) -> CGSize {
        CGSize(width: 1024, height: hasGraph ? 476 : 944)
    }
    let ink: PKDrawing
    let board: TutorBoard?
    let points: [TutorBoardWork.Position]
    let strokes: [[TutorBoardWork.Position]]
    let locale: Locale

    init(ink: PKDrawing, graph: TutorBoardGraph?, locale: Locale) {
        self.ink = ink
        board = graph?.board
        points = graph?.positions ?? []
        strokes = graph?.strokes ?? []
        self.locale = locale
    }

    /// Render vector ink from the drawing itself. No window, UIKit view,
    /// camera, controls, captions, or off-page lesson data enter this frame.
    func render() -> CGImage? {
        let graph = board.flatMap { board in
            board.axes.map { axes in
                TutorBoardGraph(board: board, axes: axes, positions: points, strokes: strokes,
                                editable: false, drawing: false, send: { _ in })
            }
        }
        var image: CGImage?
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
            let size = Self.size(hasGraph: graph != nil)
            let inkImage = ink.image(from: CGRect(origin: .zero, size: size), scale: 1.25)
            let paper = TutorNotebookPaper(graph: graph)
                .background(Color.white)
                .overlay { Image(uiImage: inkImage).resizable() }
                .environment(\.colorScheme, .light)
                .environment(\.layoutDirection, .leftToRight)
                .environment(\.locale, locale)
                .environment(\.renderingBoardVideo, true)
            let renderer = ImageRenderer(content: paper)
            renderer.scale = 1.25
            renderer.isOpaque = true
            image = renderer.cgImage
        }
        return image
    }
}

private struct TutorNotebookInk: UIViewRepresentable {
    let page: TutorInkPage
    let size: CGSize
    let interaction: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PKCanvasView {
        let canvas = PKCanvasView()
        canvas.isOpaque = false
        canvas.backgroundColor = .clear
        canvas.isScrollEnabled = false
        canvas.contentInsetAdjustmentBehavior = .never
        canvas.contentSize = size
        #if targetEnvironment(simulator)
        canvas.drawingPolicy = .anyInput
        #else
        canvas.drawingPolicy = .pencilOnly
        #endif
        canvas.drawing = page.ink
        canvas.delegate = context.coordinator
        canvas.isAccessibilityElement = true
        canvas.accessibilityLabel = "Notebook ink"
        return canvas
    }

    func updateUIView(_ canvas: PKCanvasView, context: Context) {
        let handler = context.coordinator
        handler.parent = self
        if handler.tool != page.tool {
            handler.tool = page.tool
            if page.tool == .eraser { canvas.tool = PKEraserTool(.vector) }
            else { canvas.tool = PKInkingTool(.pen, color: .black, width: 3.5) }
        }
        if !handler.drawing && canvas.drawing != page.ink { canvas.drawing = page.ink }
        let count = page.ink.strokes.count
        canvas.accessibilityValue = count == 1 ? "1 stroke" : "\(count) strokes"
    }

    static func dismantleUIView(_ canvas: PKCanvasView, coordinator: Coordinator) {
        canvas.delegate = nil
        if coordinator.drawing { coordinator.parent.interaction(false) }
    }

    final class Coordinator: NSObject, PKCanvasViewDelegate {
        var parent: TutorNotebookInk
        var tool: TutorInkPage.Tool?
        var drawing = false
        init(_ parent: TutorNotebookInk) { self.parent = parent }
        func canvasViewDidBeginUsingTool(_ canvas: PKCanvasView) {
            drawing = true
            parent.interaction(true)
        }
        func canvasViewDidEndUsingTool(_ canvas: PKCanvasView) {
            drawing = false
            parent.interaction(false)
        }
        func canvasViewDrawingDidChange(_ canvas: PKCanvasView) {
            parent.page.accept(canvas.drawing)
        }
    }
}
