import PencilKit
import SwiftUI

/// Live ink stays with this lesson in memory, separate from the structured
/// board edits that can be saved or submitted as an answer.
@MainActor
final class TutorNotebook {
    static let enabled = UIDevice.current.userInterfaceIdiom == .pad
    private var pages = [String: TutorInkPage]()

    static func workspaceWidth(height: CGFloat, hasGraph: Bool) -> CGFloat {
        // Reserve room for the tool strip and, on graphs, the title and
        // coordinate controls. Short windows can still scroll a usable page.
        let controls: CGFloat = hasGraph ? 190 : 76
        let size = TutorInkPage.Sheet.wide.size(hasGraph: hasGraph)
        return max(830, min(size.width + 32, (height - controls) * size.width / size.height + 32))
    }

    func hasPage(_ key: String) -> Bool { pages[key] != nil }

    func page(for exercise: String) -> TutorInkPage {
        if let page = pages[exercise] { return page }
        let page = TutorInkPage()
        pages[exercise] = page
        return page
    }
}

@MainActor @Observable
final class TutorInkPage {
    enum Tool: Hashable { case pen, eraser, hand }
    nonisolated enum WritingHand: String, Sendable {
        case right, left
        static let preferenceKey = "knowledge.tutor.notebook.writingHand"
    }

    nonisolated enum Sheet: Equatable, Sendable {
        case wide, compact
        case fitted(CGSize)

        static let maximumHeight: CGFloat = 1280

        func size(hasGraph: Bool) -> CGSize {
            // The longest edge stays within 1,600 pixels at capture scale.
            switch self {
            case .fitted(let size): size
            case .wide: CGSize(width: 1280, height: hasGraph ? 476 : 568)
            case .compact: CGSize(width: 600, height: hasGraph ? 876 : 800)
            }
        }
    }

    var tool = Tool.pen
    #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
    @ObservationIgnored weak var rehearsalCanvas: PKCanvasView?

    // Replay the same delegate transaction as a completed Pencil stroke.
    // The canvas and its coordinator must both still own this paper.
    func rehearse(_ drawing: PKDrawing, tool: Tool) -> Bool {
        guard let canvas = rehearsalCanvas, canvas.window != nil,
              let handler = canvas.delegate as? TutorNotebookInk.Coordinator,
              handler.parent.page === self, !handler.drawing, canvas.drawing == ink else { return false }
        self.tool = tool
        handler.canvasViewDidBeginUsingTool(canvas)
        canvas.drawing = drawing
        handler.canvasViewDidEndUsingTool(canvas)
        return ink == drawing
    }
    #endif
    private(set) var ink = PKDrawing() {
        didSet { markedSketch = nil }
    }
    // Invalidated by undo, redo, clear, erasure, a new stroke or a
    // different drawing. Never interpret old ink on a replacement sketch.
    @ObservationIgnored private(set) var markedSketch: TutorSketch?
    @ObservationIgnored private var strokeSketch: TutorSketch?
    private(set) var sheet = Sheet.wide
    private var extendedHeight: CGFloat = 0
    private(set) var writingHand: WritingHand = UserDefaults.standard.string(forKey: WritingHand.preferenceKey)
        .flatMap(WritingHand.init(rawValue:)) ?? .right
    private(set) var sketchHidden = false
    private(set) var diagram: TutorNotebookDiagram?
    @ObservationIgnored private var earlierDiagrams = [TutorNotebookDiagram]()
    private var beforeStroke: PKDrawing?
    private var past = [PKDrawing]()
    private var future = [PKDrawing]()
    var canUndo: Bool { !past.isEmpty }
    var canRedo: Bool { !future.isEmpty }
    var writing: Bool { beforeStroke != nil }
    // Keep the last complete drawing until the active stroke is finished.
    // A touch alone must not trigger a repeat frame or a new edit.
    var completedInk: PKDrawing { beforeStroke ?? ink }

    // Keep the coordinate system and figure placement once there's ink or
    // history. A taller window can still offer unused paper below the work.
    var canReflow: Bool { !writing && !canUndo && !canRedo && ink.strokes.isEmpty }

    func fit(_ sheet: Sheet, writingHand: WritingHand, hasGraph: Bool) {
        guard !writing else { return }
        guard canReflow else {
            // Preserve the original coordinate system while fitting extra
            // paper below the work. Neither rotation nor moving the question
            // may crop a previous drawing that Undo can still bring back.
            let original = self.sheet.size(hasGraph: hasGraph)
            let proposed = sheet.size(hasGraph: hasGraph)
            let edge = max(original.height, min(Sheet.maximumHeight, (proposed.height * original.width / proposed.width).rounded(.down)))
            if edge < extendedHeight {
                func fits(_ drawing: PKDrawing) -> Bool {
                    drawing.strokes.isEmpty || drawing.bounds.maxY <= edge
                }
                guard (diagram?.frame.maxY ?? 0) <= edge,
                      earlierDiagrams.allSatisfy({ $0.frame.maxY <= edge }),
                      fits(ink), past.allSatisfy(fits), future.allSatisfy(fits) else { return }
            }
            extendedHeight = edge
            return
        }
        guard self.sheet != sheet || self.writingHand != writingHand || extendedHeight != 0 else { return }
        extendedHeight = 0
        self.sheet = sheet
        self.writingHand = writingHand
        if let diagram { self.diagram = TutorNotebookDiagram(diagram.sketch, page: self) }
    }

    func size(hasGraph: Bool) -> CGSize {
        let base = sheet.size(hasGraph: hasGraph)
        return CGSize(width: base.width, height: max(base.height, extendedHeight))
    }

    var plotFrame: CGRect {
        // Move the entire plot, including its drag targets. The axes and ink
        // always keep their original orientation, even in a right-to-left UI.
        if sheet == .compact { return CGRect(x: 20, y: 10, width: 560, height: 520) }
        let x = writingHand == .right ? 10 : size(hasGraph: true).width - 506
        return CGRect(x: x, y: 10, width: 496, height: 456)
    }

    func install(_ sketch: TutorSketch?) {
        guard diagram?.sketch != sketch else { return }
        markedSketch = nil
        strokeSketch = nil
        // Showing the exercise can remove a drawing without removing its
        // ink. Returning via Earlier visuals must put it under the same
        // marks, even after clearing or undoing. Keep this local to the page.
        if let diagram, canUndo || canRedo || !ink.strokes.isEmpty {
            earlierDiagrams.removeAll { $0.sketch.sharesBase(with: diagram.sketch) }
            earlierDiagrams.append(diagram)
            if earlierDiagrams.count > 6 { earlierDiagrams.removeFirst() }
        }
        diagram = sketch.map { drawing in
            let previous = earlierDiagrams.last { drawing.sharesBase(with: $0.sketch) } ?? diagram
            return TutorNotebookDiagram(drawing, page: self, previous: previous)
        }
        sketchHidden = false
    }

    func toggleDiagram() {
        markedSketch = nil
        sketchHidden.toggle()
    }

    func beginStroke(sharing: Bool) {
        guard !writing else { return }
        markedSketch = nil
        strokeSketch = sharing && !sketchHidden ? diagram?.sketch : nil
        beforeStroke = ink
    }

    func forgetMark() {
        strokeSketch = nil
        markedSketch = nil
    }

    func endStroke() {
        guard let original = beforeStroke else { return }
        beforeStroke = nil
        defer { strokeSketch = nil }
        guard ink != original else { return }
        remember(original)
        if tool == .pen, !sketchHidden, strokeSketch == diagram?.sketch,
           ink.strokes.count == original.strokes.count + 1 {
            markedSketch = strokeSketch
        }
    }

    func accept(_ drawing: PKDrawing) {
        guard ink != drawing else { return }
        if !writing { remember(ink) }
        ink = drawing
    }

    private func remember(_ drawing: PKDrawing) {
        past.append(drawing)
        if past.count > 32 { past.removeFirst() }
        future.removeAll()
    }

    func undo() {
        guard !writing, let old = past.popLast() else { return }
        future.append(ink)
        ink = old
    }

    func redo() {
        guard !writing, let next = future.popLast() else { return }
        past.append(ink)
        ink = next
    }

    func clear() {
        guard !writing else { return }
        accept(PKDrawing())
        tool = .pen
    }
}

/// Place a new sketch under the learner's ink, on the emptiest part of
/// the sheet. Freeze that choice so writing on the sketch never moves it.
struct TutorNotebookDiagram: Equatable {
    let sketch: TutorSketch
    let frame: CGRect

    init(_ sketch: TutorSketch, page: TutorInkPage, previous: TutorNotebookDiagram? = nil) {
        self.sketch = sketch
        // A guide added to the drawing is a layer on the existing marks.
        // Moving it to an empty corner would detach the learner's ink.
        if let previous, sketch.sharesBase(with: previous.sketch) {
            frame = previous.frame
            return
        }
        let size = page.size(hasGraph: false)
        let left = CGRect(x: 24, y: 24, width: 552, height: 368)
        let right = left.offsetBy(dx: size.width - left.width - 2 * left.minX, dy: 0)
        let sides = page.writingHand == .right ? [left, right] : [right, left]
        // Prefer the side opposite the writing hand when equally clear.
        // Never put a new guide over existing work if a free corner exists.
        let options = sides.prefix(page.sheet == .compact ? 1 : 2).flatMap { top in
            [top, top.offsetBy(dx: 0, dy: size.height - 2 * top.minY - top.height)]
        }
        let strokes = page.ink.strokes.map { $0.renderBounds.insetBy(dx: -8, dy: -8) }
        func overlap(_ area: CGRect) -> CGFloat {
            strokes.reduce(0) { sum, bounds in
                let part = bounds.intersection(area)
                return sum + part.width * part.height
            }
        }
        frame = options.min { overlap($0) < overlap($1) } ?? left
    }
}

/// The immutable identifier goes back with each asynchronous render. The
/// controller rechecks visibility, consent and call ownership on submission.
struct TutorNotebookSurface {
    let page: TutorInkPage
    let editable: Bool
    let canShare: Bool
    let sharing: Bool
    let changeSharing: (_ includeNewPages: Bool) -> Void
    let visibility: (Bool) -> Void
    let interaction: (Bool) -> Void
    let submit: (CGImage) -> Void
    var sketchVisibility: ((Bool) -> Void)? = nil
    var settled: ((Int, CGImage) -> Void)? = nil
    var display: ((Bool) -> Void)? = nil
    // Printed text is local UI, outside the ink/graph coordinate system.
    // Moving it never shifts strokes within the shared frame.
    let question: TutorNotebookQuestion?
    @Binding var questionOnPage: Bool
    let questionInConversation: Bool
    let availableHeight: CGFloat
}

extension EnvironmentValues {
    @Entry var tutorNotebook: TutorNotebookSurface? = nil
}

struct TutorNotebookView: View {
    let surface: TutorNotebookSurface
    var graph: TutorBoardGraph?
    var sketch: TutorSketch?
    var inspectFigure: (() -> Void)?
    @Environment(\.scenePhase) private var phase
    @Environment(\.preferredPencilDoubleTapAction) private var doubleTap
    @Environment(\.locale) private var locale
    @AppStorage(TutorInkPage.WritingHand.preferenceKey) private var writingHand = TutorInkPage.WritingHand.right
    @State private var visible = false
    @State private var editedWhileSharing = false
    @State private var choosingShare = false
    @State private var marginHeight: CGFloat = 76
    @State private var nextFrame = ContinuousClock.now
    private var page: TutorInkPage { surface.page }
    private var canMove: Bool { graph?.hasMovablePoints == true }

    var body: some View {
        let size = page.size(hasGraph: graph != nil)
        let ready = page.diagram?.sketch == sketch
        let diagram = ready && !page.sketchHidden ? page.diagram : nil
        let sharedInk = surface.sharing && visible && phase == .active && ready ? page.completedInk : nil
        let snapshot = sharedInk.map {
            TutorNotebookFrame(page: page, ink: $0, graph: graph, locale: locale)
        }
        VStack(spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack { tools; Spacer(); sharing.fixedSize() }
                VStack(spacing: 0) { tools; sharing }
            }
            .buttonStyle(.borderless)
            VStack(spacing: 0) {
                GeometryReader { area in
                    ZStack(alignment: .topLeading) {
                        TutorNotebookPaper(graph: graph, plotFrame: page.plotFrame, diagram: diagram, size: size, display: surface.display)
                        // Resizing PencilKit's view as the question wraps can
                        // leave tiles blank even when the strokes are intact.
                        // Keep its backing steady. Limit drawing coordinates,
                        // hit testing and sharing to the actual page.
                        TutorNotebookInk(page: page, size: size, sharing: sharedInk != nil, interaction: surface.interaction)
                            .frame(width: size.width, height: TutorInkPage.Sheet.maximumHeight)
                            .frame(width: size.width, height: size.height, alignment: .topLeading)
                            .clipped()
                            .contentShape(.rect)
                            .allowsHitTesting(surface.editable && (!canMove || page.tool != .hand))
                    }
                    .frame(width: size.width, height: size.height)
                    .environment(\.layoutDirection, .leftToRight)
                    .clipped()
                    .scaleEffect(area.size.width / size.width, anchor: .topLeading)
                    .frame(width: area.size.width, height: area.size.height, alignment: .topLeading)
                }
                .aspectRatio(size, contentMode: .fit)
                .frame(maxWidth: page.sheet == .compact ? size.width : .infinity)
                // Sharing applies to the whole page. Separately measure the
                // actual diagram or plot before telling Live it was displayed.
                .onScrollVisibilityChange(threshold: 0.01) { shown in
                    visible = shown
                    surface.visibility(shown)
                }
                .onPencilDoubleTap { _ in
                    if doubleTap == .switchEraser || doubleTap == .switchPrevious {
                        page.tool = page.tool == .eraser ? .pen : .eraser
                    }
                }
                // Print the prompt in the lower margin. It can grow with
                // Dynamic Type without covering a single Pencil stroke.
                if !surface.questionInConversation, let question = surface.question {
                    question
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                        .background { TutorNotebookDots(pageWidth: size.width) }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { marginHeight = $0 }
                        .id("notebookQuestion")
                }
            }
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: TutorInkPage.Sheet.self) { proxy in
            let width = proxy.size.width
            guard width >= 640 else { return .compact }
            let margin = surface.questionOnPage && surface.question != nil ? marginHeight : 0
            let controls: CGFloat = graph == nil ? 80 : 198
            let usable = surface.availableHeight - controls - margin
            // A whole graph needs a 476-point sheet. For a longer prompt,
            // fit that sheet to the remaining space before allowing scrolling.
            let scaleWidth = min(1280, max(1024, (width * 476 / max(1, usable)).rounded(.up)))
            let height = max(476, min(TutorInkPage.Sheet.maximumHeight, (usable * scaleWidth / width).rounded(.down)))
            return .fitted(CGSize(width: scaleWidth, height: height))
        } action: { page.fit($0, writingHand: writingHand, hasGraph: graph != nil) }
        .onChange(of: writingHand, initial: true) { _, hand in
            if page.canReflow { page.fit(page.sheet, writingHand: hand, hasGraph: graph != nil) }
        }
        .onChange(of: sketch, initial: true) { _, value in
            page.install(value)
            if !canMove && page.tool == .hand { page.tool = .pen }
        }
        .onChange(of: sharedInk) { old, new in
            // Turning sharing on or off is not a new edit.
            editedWhileSharing = old != nil && new != nil
            if new == nil { page.forgetMark() }
        }
        .onDisappear {
            visible = false
            editedWhileSharing = false
            page.forgetMark()
            surface.visibility(false)
        }
        .task(id: snapshot) {
            guard let snapshot else { return }
            let quiet = ContinuousClock.now.advanced(by: .milliseconds(700))
            if ContinuousClock.now < nextFrame {
                do { try await Task.sleep(until: nextFrame, clock: .continuous) }
                catch { return }
            }
            guard !Task.isCancelled, visible, snapshot.matches(page), let image = snapshot.render() else { return }
            nextFrame = .now.advanced(by: .milliseconds(334))
            surface.submit(image)
            guard let settled = surface.settled else { return }
            do { try await Task.sleep(until: quiet, clock: .continuous) }
            catch { return }
            guard !Task.isCancelled, editedWhileSharing, visible, !page.writing,
                  snapshot.matches(page) else { return }
            editedWhileSharing = false
            settled(snapshot.ink.strokes.count, image)
        }
    }

    private var tools: some View {
        @Bindable var page = page
        return HStack(spacing: 2) {
            Picker("Drawing tool", selection: $page.tool) {
                Label("Pen", systemImage: "pencil.tip").tag(TutorInkPage.Tool.pen)
                Label("Eraser", systemImage: "eraser").tag(TutorInkPage.Tool.eraser)
                if canMove {
                    Label("Move points", systemImage: "hand.point.up.left").tag(TutorInkPage.Tool.hand)
                }
            }
            .pickerStyle(.segmented)
            .controlSize(.large)
            .frame(width: canMove ? 144 : 96)
            actions
            inspect
        }
        .labelStyle(.iconOnly)
        .disabled(!surface.editable)
    }

    private var actions: some View {
        HStack(spacing: 2) {
            Button(action: page.undo) {
                Label("Undo stroke", systemImage: "arrow.uturn.backward").frame(minWidth: 44, minHeight: 44)
            }.disabled(!page.canUndo)
            Button(action: page.redo) {
                Label("Redo stroke", systemImage: "arrow.uturn.forward").frame(minWidth: 44, minHeight: 44)
            }.disabled(!page.canRedo)
            if sketch != nil {
                Button {
                    page.toggleDiagram()
                    surface.sketchVisibility?(!page.sketchHidden)
                } label: {
                    Label(page.sketchHidden ? "Show diagram" : "Hide diagram",
                          systemImage: page.sketchHidden ? "eye" : "eye.slash")
                        .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityHint("Your handwriting stays in place.")
            }
            Menu {
                if surface.question != nil {
                    Toggle("Question on page", systemImage: "doc.text", isOn: surface.$questionOnPage)
                        .accessibilityHint("When off, the question moves to the conversation.")
                }
                Section(page.canReflow ? "Writing hand" : "Writing hand for new pages") {
                    Picker("Writing hand", selection: $writingHand) {
                        Text("Right-handed").tag(TutorInkPage.WritingHand.right)
                        Text("Left-handed").tag(TutorInkPage.WritingHand.left)
                    }
                    .pickerStyle(.inline)
                }
                Button("Clear handwriting", systemImage: "trash", role: .destructive, action: page.clear)
                    .disabled(page.ink.strokes.isEmpty)
                    .accessibilityHint("Removes the handwriting on this page. You can undo this.")
            } label: {
                Label("Notebook options", systemImage: "slider.horizontal.3")
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(.rect)
            }
            .accessibilityValue(writingHand == .right ? "Right-handed" : "Left-handed")
        }
        // Keep the icon targets separate at accessibility text sizes.
        // Text in the sharing button and graph controls still scales fully.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .tint(.primary)
        .fixedSize(horizontal: true, vertical: false)
        .allowsHitTesting(!page.writing)
    }

    @ViewBuilder private var inspect: some View {
        if let inspectFigure, let sketch {
            Button(action: inspectFigure) {
                Label("Enlarge diagram", systemImage: "plus.magnifyingglass")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .tint(.primary)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .disabled(page.writing || page.sketchHidden || sketch != page.diagram?.sketch)
        }
    }

    private var sharing: some View {
        Button {
            if surface.sharing { surface.changeSharing(false) }
            else { choosingShare = true }
        } label: {
            Label {
                Text(surface.sharing ? "Stop sharing" : "Share full page").foregroundStyle(Color.primary)
            } icon: {
                Image(systemName: surface.sharing ? "stop.circle.fill" : "rectangle.on.rectangle")
            }
            .frame(minHeight: 44)
        }
        .accessibilityLabel(surface.sharing ? "Stop sharing notebook" : "Share notebook")
        .accessibilityHint(surface.sharing ? "Stops sending the page to Tutor." : "Choose which pages to share during this call.")
        .disabled(!surface.sharing && !surface.canShare)
        .confirmationDialog("Share with Tutor", isPresented: $choosingShare, titleVisibility: .visible) {
            Button("This page only") { surface.changeSharing(false) }
            Button("This page and new pages") { surface.changeSharing(true) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Tutor receives full pages, including offscreen ink, during this call only. Earlier pages won’t be sent again. Audio review is a separate choice.")
        }
    }
}

private struct TutorNotebookDots: View {
    let pageWidth: CGFloat
    var plot: CGRect = .null
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let scale = size.width / pageWidth
            guard scale > 0 else { return }
            context.scaleBy(x: scale, y: scale)
            var dots = Path()
            for y in stride(from: 12.0, to: size.height / scale, by: 24) {
                for x in stride(from: 12.0, to: pageWidth, by: 24) {
                    guard !plot.contains(CGPoint(x: x, y: y)) else { continue }
                    dots.addEllipse(in: CGRect(x: x, y: y, width: 2.3, height: 2.3))
                }
            }
            context.fill(dots, with: .color(.secondary.opacity(contrast == .increased ? 0.6 : 0.4)))
        }
        .accessibilityHidden(true)
    }
}

// Publish only an installed drawing. The page can choose its position
// after measuring the learner's ink, including the bottom of a long page.
nonisolated struct TutorInstalledDrawing: PreferenceKey {
    static let defaultValue: TutorSketch? = nil
    static func reduce(value: inout TutorSketch?, nextValue: () -> TutorSketch?) {
        value = value ?? nextValue()
    }
}

/// Same geometry for the live page and its control-free video representation.
private struct TutorNotebookPaper: View {
    let graph: TutorBoardGraph?
    let plotFrame: CGRect
    let diagram: TutorNotebookDiagram?
    let size: CGSize
    var display: ((Bool) -> Void)? = nil

    var body: some View {
        let plot = graph == nil ? CGRect.null : plotFrame
        ZStack(alignment: .topLeading) {
            TutorNotebookDots(pageWidth: size.width, plot: plot)
            if let graph {
                // The plot is scaled with the paper. Keep its ticks readable
                // and use the exact same metrics for the shared rendering.
                graph.notebookPlot.frame(width: plotFrame.width, height: plotFrame.height)
                    .dynamicTypeSize(.accessibility1)
                    .tutorFigureVisibility(display)
                    .position(x: plotFrame.midX, y: plotFrame.midY)
            } else if let diagram {
                TutorSketchView(sketch: diagram.sketch)
                    .frame(width: diagram.frame.width, height: diagram.frame.height)
                    .dynamicTypeSize(.large)
                    .tutorFigureVisibility(display)
                    // Updated marks can occupy exactly the same bounds.
                    // Remeasure only the drawing, leaving PencilKit and
                    // the explicit whole-page share undisturbed.
                    .id(diagram.sketch)
                    .preference(key: TutorInstalledDrawing.self, value: display == nil ? nil : diagram.sketch)
                    .position(x: diagram.frame.midX, y: diagram.frame.midY)
            }
        }
        .frame(width: size.width, height: size.height)
        .background(.background)
    }
}

struct TutorNotebookFrame: Equatable {
    let size: CGSize
    let plotFrame: CGRect
    let diagram: TutorNotebookDiagram?
    let ink: PKDrawing
    let board: TutorBoard?
    let points: [TutorBoardWork.Position]
    let strokes: [[TutorBoardWork.Position]]
    let locale: Locale

    init(page: TutorInkPage, ink: PKDrawing, graph: TutorBoardGraph?, locale: Locale) {
        self.ink = ink
        diagram = page.sketchHidden ? nil : page.diagram
        size = page.size(hasGraph: graph != nil)
        plotFrame = graph == nil ? .null : page.plotFrame
        board = graph?.board
        points = graph?.positions ?? []
        strokes = graph?.strokes ?? []
        self.locale = locale
    }

    // A guide, a visibility toggle and a resize can all retain the same
    // paper ID. Recheck the page after waiting for the frame deadline.
    func matches(_ page: TutorInkPage) -> Bool {
        size == page.size(hasGraph: board != nil) &&
            diagram == (page.sketchHidden ? nil : page.diagram) && ink == page.completedInk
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
            let inkImage = ink.image(from: CGRect(origin: .zero, size: size), scale: 1.25)
            let paper = TutorNotebookPaper(graph: graph, plotFrame: plotFrame, diagram: diagram, size: size)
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
    let sharing: Bool
    let interaction: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PKCanvasView {
        let canvas = PKCanvasView()
        canvas.isOpaque = false
        canvas.backgroundColor = .clear
        canvas.isScrollEnabled = false
        canvas.contentInsetAdjustmentBehavior = .never
        canvas.contentSize = size
        canvas.drawing = page.ink
        canvas.delegate = context.coordinator
        canvas.isAccessibilityElement = true
        canvas.accessibilityLabel = "Notebook ink"
        return canvas
    }

    func updateUIView(_ canvas: PKCanvasView, context: Context) {
        let handler = context.coordinator
        handler.parent = self
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        if TutorRehearsalEvents.interactive { page.rehearsalCanvas = canvas }
        #endif
        let policy: PKCanvasViewDrawingPolicy = UIPencilInteraction.prefersPencilOnlyDrawing ? .pencilOnly : .anyInput
        if canvas.drawingPolicy != policy { canvas.drawingPolicy = policy }
        if canvas.contentSize != size { canvas.contentSize = size }
        if handler.tool != page.tool {
            handler.tool = page.tool
            if page.tool == .eraser { canvas.tool = PKEraserTool(.vector) }
            else { canvas.tool = PKInkingTool(.pen, color: .systemPurple, width: 3.5) }
        }
        // A final stroke can land in PencilKit before its delegate fires.
        // Only push external edits (undo, redo, clear) back into the canvas.
        if !handler.drawing && handler.applied != page.ink {
            handler.applied = page.ink
            canvas.drawing = page.ink
        }
        let count = page.ink.strokes.count
        canvas.accessibilityValue = count == 1 ? "1 stroke" : "\(count) strokes"
    }

    static func dismantleUIView(_ canvas: PKCanvasView, coordinator: Coordinator) {
        canvas.delegate = nil
        if coordinator.drawing { coordinator.canvasViewDidEndUsingTool(canvas) }
    }

    final class Coordinator: NSObject, PKCanvasViewDelegate {
        var parent: TutorNotebookInk
        var tool: TutorInkPage.Tool?
        var drawing = false
        var applied: PKDrawing
        init(_ parent: TutorNotebookInk) {
            self.parent = parent
            self.applied = parent.page.ink
        }
        func canvasViewDidBeginUsingTool(_ canvas: PKCanvasView) {
            drawing = true
            parent.page.beginStroke(sharing: parent.sharing)
            parent.interaction(true)
        }
        func canvasViewDidEndUsingTool(_ canvas: PKCanvasView) {
            guard drawing else { return }
            drawing = false
            canvasViewDrawingDidChange(canvas)
            parent.page.endStroke()
            parent.interaction(false)
        }
        func canvasViewDrawingDidChange(_ canvas: PKCanvasView) {
            applied = canvas.drawing
            parent.page.accept(applied)
        }
    }
}
