import Foundation
import SwiftUI

@MainActor
struct TutorBoardView: View {
    let board: TutorBoard
    @Binding var work: TutorBoardWork
    let editable: Bool
    let sharing: Bool
    let onFrame: (CGImage) -> Void
    var showInstructions: Bool = true
    var allowsComparison = false
    var figure: TutorPhoneFigure?
    var diagramPaper: Binding<TutorDiagramPaper?>?
    var onInteractionChange: (Bool) -> Void = { _ in }
    var onSurfaceVisibility: ((Bool) -> Void)? = nil

    var body: some View {
        TutorBoardWorkspace(board: board.presenting(work), work: $work, editable: editable, sharing: sharing,
                            onFrame: onFrame, showInstructions: showInstructions,
                            allowsComparison: allowsComparison, figure: figure, diagramPaper: diagramPaper,
                            onInteractionChange: onInteractionChange, onSurfaceVisibility: onSurfaceVisibility)
            .id(board.id)
        if let program = board.sketch?.scene?.program, !program.isSingleChoice, editable {
            TutorCanvasControls(program: program, work: $work).id(board.id + "-controls")
        }
    }
}

enum TutorBoardAction {
    case activity(TutorActivity.State, replacing: TutorActivity.State)
    case editingWorkspace(Bool)
    case select(Int)
    case coefficient(Int, Int)
    case chooseSource(Int?)
    case toggleLink(TutorBoard.Edge)
    case edit(TutorBoardEditor.Target)
    case move(Int, delta: TutorBoardWork.Position, finished: Bool)
    case trace(sample: Int, finished: Bool)
    case draw(TutorBoardWork.Position, finished: Bool)
    case cancelGesture
}

// Keep a short local history of completed manipulations on this board.
// Drawing has its own undo stack. Neither kind of undo changes the saved
// attempt, the tutor's pointer or any hints already disclosed.
private struct TutorBoardEdits {
    private var values: [TutorBoardWork] = []
    private var index = 0

    var canUndo: Bool { index > 0 }
    var canRedo: Bool { index + 1 < values.count }

    mutating func record(from before: TutorBoardWork, to after: TutorBoardWork) {
        if values.isEmpty || values[index] != before {
            values = [before]
        } else {
            values.removeSubrange((index + 1)..<values.count)
        }
        values.append(after)
        if values.count > 25 { values.removeFirst() }
        index = values.count - 1
    }

    mutating func restore(_ current: TutorBoardWork, redo: Bool) -> TutorBoardWork? {
        let next = redo ? index + 1 : index - 1
        guard values.indices.contains(next), values[index] == current else { return nil }
        index = next
        return values[next]
    }

    mutating func invalidateIfReplaced(by current: TutorBoardWork) {
        if !values.isEmpty, values[index] != current { self = Self() }
    }
}

extension TutorBoardWork {
    nonisolated var withoutInk: Self {
        var copy = self
        copy.strokes = []
        return copy
    }
}

private struct TutorBoardWorkspace: View {
    let board: TutorBoard
    @Binding var work: TutorBoardWork
    let editable: Bool
    let sharing: Bool
    let onFrame: (CGImage) -> Void
    let showInstructions: Bool
    let allowsComparison: Bool
    let figure: TutorPhoneFigure?
    let diagramPaper: Binding<TutorDiagramPaper?>?
    let onInteractionChange: (Bool) -> Void
    let onSurfaceVisibility: ((Bool) -> Void)?

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.tutorNotebook) private var notebook
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.legibilityWeight) private var legibilityWeight
    @Environment(\.layoutDirection) private var direction
    @Environment(\.locale) private var locale
    @Environment(\.fontResolutionContext) private var fontContext
    @Environment(\.displayScale) private var displayScale
    @State private var math: TutorBoardMath?
    @State private var editing: TutorBoardEditor.Target?
    @State private var originalWorkspace: TutorBoardWork?
    @State private var sourceIndex: Int?
    @State private var showGiven = false
    @State private var drawingMode: Bool?
    @State private var clearing = false
    @State private var stroke: [TutorBoardWork.Position] = []
    @State private var undoneStrokes: [[TutorBoardWork.Position]] = []
    @State private var redoBase: [[TutorBoardWork.Position]] = []
    @State private var edits = TutorBoardEdits()
    @State private var moving: (index: Int, position: TutorBoardWork.Position)?
    @State private var paperSize = CGSize.zero
    @State private var diagramSize = CGSize.zero
    @State private var nextFrame = ContinuousClock.now
    @State private var reportedInteraction = false

    private var drawing: Bool { notebook == nil && editable && (drawingMode ?? (board.kind == "canvas")) }

    private var selector: TutorCanvasControls? {
        guard editable, let program = board.sketch?.scene?.program, program.isSingleChoice else { return nil }
        return TutorCanvasControls(program: program, work: $work)
    }

    private var hasInlineTools: Bool {
        drawing || (notebook == nil && board.kind == "canvas") || edits.canUndo || edits.canRedo
    }

    // Keep motion local. The binding gets one change per completed action, even while sharing video.
    private var preview: TutorBoardWork {
        var result = work
        if let moving, result.points.indices.contains(moving.index) {
            result.points[moving.index] = moving.position
        }
        if !stroke.isEmpty { result.strokes.append(stroke) }
        return result
    }

    var body: some View {
        // Only a saved example offers comparison. A temporarily disabled
        // live board must still show and share the learner's actual work.
        let compare = allowsComparison && !editable && !sharing && work.changed(on: board)
        let visibleWork = compare && showGiven ? TutorBoardWork(board: board) : preview
        let showPaper = board.kind != "prompt" || drawing || sharing || !visibleWork.strokes.isEmpty || !editable
        let fields = showPaper ? board.formulaFields(work: visibleWork, showInstructions: showInstructions) : []
        let request = fields.isEmpty ? nil : TutorBoardMath.Request(fields: fields, font: Font.body.resolve(in: fontContext), scale: displayScale)
        let ready = request == math?.request
        let marked = drawing || !work.strokes.isEmpty ? diagramPaper?.wrappedValue : nil
        let frame = sharing && ready && scenePhase == .active && paperSize.width > 0 && paperSize.height > 0
            ? TutorBoardFrame(board: board, work: figure == nil && diagramPaper == nil ? visibleWork : work,
                              figure: figure?.sketch, diagramPaper: marked,
                              editable: editable, drawing: drawing, size: paperSize,
                              includesInstructions: showInstructions, colorScheme: colorScheme,
                              typeSize: typeSize, legibilityWeight: legibilityWeight, direction: direction, locale: locale, math: math)
            : nil
        VStack(alignment: .leading) {
            if compare {
                if typeSize.isAccessibilitySize { comparison.pickerStyle(.menu) }
                else { comparison.pickerStyle(.segmented) }
            }
            if let figure {
                TutorFigureWorkspace(board: board, figure: figure,
                                     strokes: visibleWork.strokes, drawing: drawing, send: interact,
                                     display: onSurfaceVisibility, onSizeChange: { paperSize = $0 },
                                     selector: selector) {
                    if editable && notebook == nil {
                        if drawing {
                            tools.tint(.primary)
                                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                        } else {
                            Button(action: toggleDrawing) {
                                Label("Annotate", systemImage: "pencil.and.scribble")
                                    .labelStyle(.iconOnly)
                                    .frame(minWidth: 44, minHeight: 44)
                            }
                            .buttonStyle(.borderless)
                            .foregroundStyle(.primary)
                            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                            .disabled(reportedInteraction)
                        }
                    }
                }
            } else if showPaper {
                TutorBoardPaper(board: board, work: visibleWork, editable: editable,
                                showInstructions: showInstructions, drawing: drawing, sourceIndex: sourceIndex,
                                send: interact, onSurfaceVisibility: onSurfaceVisibility,
                                diagramPaper: marked, measureDiagram: diagramPaper == nil ? nil : { diagramSize = $0 }) {
                    selector
                    if diagramPaper != nil && hasInlineTools {
                        tools.tint(.primary).disabled(!editable)
                    }
                }
                    .environment(\.boardMath, math ?? request.map { TutorBoardMath(request: $0, images: [:]) })
                    .onGeometryChange(for: CGSize.self) { $0.size } action: { paperSize = $0 }
                    // Report the inner width to the frame renderer. A flow
                    // marked in landscape still needs portrait tap targets.
                    .frame(maxWidth: diagramPaper == nil ? nil : 400)
                    .frame(maxWidth: diagramPaper == nil ? nil : .infinity)
            }
            if figure == nil && diagramPaper == nil && editable && hasInlineTools &&
                (board.kind != "prompt" || drawing || !work.strokes.isEmpty) {
                if showPaper { Divider() }
                tools
            }
        }
        .toolbar {
            if editable && notebook == nil && figure == nil && board.kind != "canvas" &&
                (board.kind != "prompt" || drawing || !work.strokes.isEmpty) {
                ToolbarItem(placement: .bottomBar) {
                    Button(action: toggleDrawing) {
                        if drawing {
                            Label("Done drawing", systemImage: "checkmark")
                        } else {
                            Label("Annotate", systemImage: "pencil.and.scribble")
                        }
                    }
                    .labelStyle(.iconOnly)
                    .disabled(reportedInteraction)
                }
            }
        }
        .sheet(item: $editing, onDismiss: updateInteraction) { target in
            if editable, target.available(on: board, work: work) {
                TutorBoardEditor(board: board, work: Binding(get: { work }, set: commit), target: target)
                    .presentationDetents([.medium, .large])
                    .presentationSizing(.form)
            }
        }
        #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
        .onReceive(RehearsalInk.phone) { event in
            guard figure != nil, event.id == board.id, editable, !reportedInteraction else { return }
            switch event.command.action {
            case "ink":
                guard let paths = event.command.strokes, (1...32).contains(paths.count),
                      paths.allSatisfy({ path in
                          (2...128).contains(path.count) && path.allSatisfy { p in
                              p.count == 2 && p.allSatisfy { (0...1000).contains($0) }
                          }
                      }) else { return }
                if !drawing { toggleDrawing() }
                for path in paths {
                    for (i,p) in path.enumerated() {
                        let point = TutorBoardWork.Position(x: Double(p[0])/1000, y: Double(p[1])/1000)
                        interact(.draw(point, finished: i == path.count - 1))
                    }
                }
            case "undo": if drawing { undoStroke() }
            case "redo": if drawing { redoStroke() }
            default: break
            }
        }
        #endif
        .onChange(of: clearing) { updateInteraction() }
        .onChange(of: work.withoutInk) { _, value in
            if originalWorkspace == nil { edits.invalidateIfReplaced(by: value) }
        }
        .onChange(of: work.strokes) { _, strokes in
            if strokes != redoBase { undoneStrokes.removeAll() }
        }
        .onChange(of: editable) {
            if !editable {
                editing = nil
                finishWorkspaceEdit()
                sourceIndex = nil
                clearing = false
                resetGesture()
                updateInteraction()
            }
        }
        .onDisappear {
            finishWorkspaceEdit()
            sourceIndex = nil
            resetGesture()
            updateInteraction()
        }
        .task(id: request) {
            guard let request else { math = nil; return }
            guard request != math?.request, let page = await TutorBoardMath.prepare(request, reusing: math),
                  !Task.isCancelled else { return }
            math = page
        }
        // A replacement task waits for the same deadline. Continuous input therefore sends
        // periodic previews and a final frame. Disabling sharing cancels any pending render.
        .task(id: frame) {
            guard let frame else {
                nextFrame = .now
                return
            }
            if ContinuousClock.now < nextFrame {
                do { try await Task.sleep(until: nextFrame, clock: .continuous) }
                catch { return }
            }
            guard !Task.isCancelled, frame.size == paperSize,
                  (figure == nil && diagramPaper == nil) || frame.work == work,
                  let image = frame.render() else { return }
            nextFrame = .now.advanced(by: .milliseconds(334))
            onFrame(image)
        }
    }

    private var comparison: some View {
        Picker("Board comparison", selection: $showGiven) {
            Text("As given").tag(true)
            Text("Your work").tag(false)
        }
    }

    private func toggleDrawing() {
        finishWorkspaceEdit()
        resetGesture()
        // Keep the controls reachable during an undo/redo cycle, including
        // the interval after undoing the last stroke. A clear page can
        // adapt to a new text size again after Done.
        if !drawing, let diagramPaper, work.strokes.isEmpty, undoneStrokes.isEmpty,
           diagramSize.width > 0, diagramSize.height > 0 {
            diagramPaper.wrappedValue = TutorDiagramPaper(size: diagramSize, typeSize: typeSize,
                                                         weight: legibilityWeight, direction: direction)
        }
        drawingMode = !drawing
        updateInteraction()
    }

    private func commit(_ updated: TutorBoardWork) {
        guard editable, updated != work else { return }
        if originalWorkspace == nil { edits.record(from: work.withoutInk, to: updated.withoutInk) }
        work = updated
    }

    // One drag or text edit should take one Undo. The lesson holds new
    // voice turns until editing ends, just as it does for a graph gesture.
    private func finishWorkspaceEdit() {
        guard let originalWorkspace else { return }
        self.originalWorkspace = nil
        let current = work.withoutInk
        if current != originalWorkspace, current.fits(board) {
            edits.record(from: originalWorkspace, to: current)
        }
    }

    private func restore(redo: Bool) {
        guard editable, !reportedInteraction, var updated = edits.restore(work.withoutInk, redo: redo) else { return }
        updated.strokes = work.strokes
        work = updated
    }

    // Only the endpoints of a gesture leave this view. In particular a voice
    // reply must not replace a task between touch-down and the binding commit.
    private func updateInteraction() {
        let active = moving != nil || !stroke.isEmpty || editing != nil || originalWorkspace != nil || sourceIndex != nil || clearing
        guard active != reportedInteraction else { return }
        reportedInteraction = active
        onInteractionChange(active)
    }

    @ViewBuilder private var tools: some View {
        if drawing && work.strokes.count >= TutorBoardWork.maxStrokes {
            Text("Drawing full. Undo a stroke or clear the drawing to continue.")
                .font(.callout)
        }
        drawingTools
    }

    private func undoStroke() {
        guard let last = work.strokes.last else { return }
        if work.strokes != redoBase { undoneStrokes.removeAll() }
        undoneStrokes.append(last)
        work.strokes.removeLast()
        redoBase = work.strokes
    }

    private func redoStroke() {
        guard work.strokes == redoBase, work.strokes.count < TutorBoardWork.maxStrokes,
              let restored = undoneStrokes.popLast() else { return }
        work.strokes.append(restored)
        redoBase = work.strokes
    }

    private var drawingTools: some View {
        HStack {
            if drawing {
                Button(action: undoStroke) {
                    Label("Undo last stroke", systemImage: "arrow.uturn.backward")
                        .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                }
                .disabled(work.strokes.isEmpty || !stroke.isEmpty)
                Button(action: redoStroke) {
                    Label("Redo stroke", systemImage: "arrow.uturn.forward")
                        .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                }
                .disabled(undoneStrokes.isEmpty || !stroke.isEmpty || work.strokes.count >= TutorBoardWork.maxStrokes)
                Button {
                    clearing = true
                    updateInteraction()
                } label: {
                    Label("Clear drawing", systemImage: "eraser")
                        .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                }
                .disabled(work.strokes.isEmpty || !stroke.isEmpty)
                .confirmationDialog("Clear all strokes?", isPresented: $clearing, titleVisibility: .visible) {
                    Button("Clear drawing", role: .destructive) {
                        undoneStrokes.removeAll()
                        work.strokes.removeAll()
                    }
                    Button("Cancel", role: .cancel) {}
                }
                if board.kind == "canvas" || figure != nil {
                    Spacer()
                    Button(action: toggleDrawing) {
                        Text("Done").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel("Done drawing")
                    .disabled(reportedInteraction)
                }
            } else {
                if notebook == nil && board.kind == "canvas" {
                    Button(action: toggleDrawing) {
                        Label("Draw", systemImage: "pencil.and.scribble")
                            .frame(minWidth: 44, minHeight: 44)
                    }
                }
                if edits.canUndo || edits.canRedo {
                    Spacer(minLength: 0)
                    Button { restore(redo: false) } label: {
                        Label("Undo board edit", systemImage: "arrow.uturn.backward")
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                    .disabled(!edits.canUndo || reportedInteraction)
                    Button { restore(redo: true) } label: {
                        Label("Redo board edit", systemImage: "arrow.uturn.forward")
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                    .disabled(!edits.canRedo || reportedInteraction)
                }
            }
        }
        .buttonStyle(.borderless)
    }

    private func interact(_ action: TutorBoardAction) {
        guard editable else { return }
        defer { updateInteraction() }
        switch action {
        case .editingWorkspace(let active):
            if active {
                if originalWorkspace == nil { originalWorkspace = work.withoutInk }
            } else {
                finishWorkspaceEdit()
            }
        case .activity(let next, let previous):
            guard !drawing, let ui = board.ui, work.activity == previous, next.fits(ui) else { return }
            var updated = work
            updated.activity = next
            commit(updated)
        case .coefficient(let index, let value):
            guard !drawing, let reaction = board.reaction, (1...reaction.limit).contains(value),
                  reaction.formulas.indices.contains(index), reaction.coefficients(work.cells) != nil else { return }
            var updated = work
            updated.cells[0][index] = String(value)
            commit(updated)
        case .select(let index):
            guard !drawing, !board.connectsIdeas, board.items.indices.contains(index) else { return }
            var updated = work
            if let existing = updated.selected.firstIndex(of: index) {
                updated.selected.remove(at: existing)
            } else {
                updated.selected.append(index)
            }
            commit(updated)
        case .chooseSource(let index):
            guard !drawing, board.connectsIdeas else { return }
            sourceIndex = index
        case .toggleLink(let edge):
            guard !drawing, board.connectsIdeas, edge.fits(board), var links = work.links else { return }
            if let existing = links.firstIndex(of: edge) {
                links.remove(at: existing)
            } else if links.count < TutorBoardWork.maxLinks {
                links.append(edge)
            }
            var updated = work
            updated.links = links
            commit(updated)
            sourceIndex = nil
        case .edit(let target):
            if !drawing, target.available(on: board, work: work) { editing = target }
        case .trace(let sample, let finished):
            guard !drawing, let track = board.drawing?.track, track.samples.indices.contains(sample),
                  work.points.indices.contains(track.index) else { return }
            move(track.index, to: track.samples[sample], finished: finished)
        case .move(let index, let delta, let finished):
            guard !drawing, let axes = board.axes, board.points.indices.contains(index),
                  board.points[index].movable, work.points.indices.contains(index) else { return }
            if let track = board.drawing?.track, track.index == index,
               let sampled = track.nearest(to: work.points[index].x + delta.x) {
                move(index, to: sampled, finished: finished)
            } else {
                let motion = board.motion(index)
                let point = axes.moved(work.points[index], by: .init(x: motion.changesX ? delta.x : 0,
                                                                    y: motion.changesY ? delta.y : 0))
                move(index, to: point, finished: finished)
            }
        case .draw(let point, let finished):
            guard drawing, work.strokes.count < TutorBoardWork.maxStrokes else { return }
            TutorBoardWork.append(point, to: &stroke)
            if finished {
                undoneStrokes.removeAll()
                work.strokes.append(stroke)
                stroke = []
            }
        case .cancelGesture:
            resetGesture()
        }
    }

    private func move(_ index: Int, to point: TutorBoardWork.Position, finished: Bool) {
        if finished {
            moving = nil
            var updated = work
            updated.points[index] = point
            commit(updated)
        } else {
            moving = (index, point)
        }
    }

    private func resetGesture() {
        moving = nil
        stroke = []
    }
}

/// Render only the board's value snapshot. Sheets, the keyboard, voice controls and
/// everything else on the screen are outside this view tree.
private struct TutorBoardFrame: Equatable {
    let board: TutorBoard
    let work: TutorBoardWork
    let figure: TutorSketch?
    let diagramPaper: TutorDiagramPaper?
    let editable: Bool
    let drawing: Bool
    let size: CGSize
    let includesInstructions: Bool
    let colorScheme: ColorScheme
    let typeSize: DynamicTypeSize
    let legibilityWeight: LegibilityWeight?
    let direction: LayoutDirection
    let locale: Locale
    let math: TutorBoardMath?

    @MainActor @ViewBuilder private var content: some View {
        if let figure {
            TutorFigurePaper(sketch: figure, strokes: work.strokes)
        } else {
            TutorBoardPaper(board: board, work: work, editable: editable,
                            showInstructions: includesInstructions, drawing: drawing, send: { _ in },
                            diagramPaper: diagramPaper) { EmptyView() }
        }
    }

    @MainActor func render() -> CGImage? {
        // The text flow sizes itself without the on-screen drawing controls.
        let flow = board.kind == "diagram" && board.sketch == nil
        let paper = content
            .frame(width: size.width, height: flow ? nil : size.height, alignment: .topLeading)
            .background(Color(uiColor: .systemBackground))
            .environment(\.colorScheme, colorScheme)
            .environment(\.dynamicTypeSize, typeSize)
            .environment(\.legibilityWeight, legibilityWeight)
            .environment(\.layoutDirection, direction)
            .environment(\.locale, locale)
            .environment(\.boardMath, math)
            .environment(\.renderingBoardVideo, true)
        let renderer = ImageRenderer(content: paper)
        renderer.scale = min(3, 1280 / max(size.width, size.height))
        renderer.isOpaque = true
        return renderer.cgImage
    }
}

nonisolated struct TutorDiagramAnnotation: PreferenceKey {
    static let defaultValue: String? = nil
    static func reduce(value: inout String?, nextValue: () -> String?) {
        value = value ?? nextValue()
    }
}

private struct TutorBoardPaper<Tools: View>: View {
    let board: TutorBoard
    let work: TutorBoardWork
    let editable: Bool
    let showInstructions: Bool
    let drawing: Bool
    var sourceIndex: Int? = nil
    let send: (TutorBoardAction) -> Void
    var onSurfaceVisibility: ((Bool) -> Void)? = nil
    var diagramPaper: TutorDiagramPaper?
    var measureDiagram: ((CGSize) -> Void)?
    @ViewBuilder var diagramTools: () -> Tools
    @State private var decisionShown = false
    @State private var decisionVisible = false
    @State private var linesVisible = false

    var body: some View {
        VStack(alignment: .leading) {
            // A labeled plot already identifies its content. Keep authored
            // titles, but leave room for the coordinate controls on phones.
            let genericGraph = board.kind == "graph" && board.title == "Graph" && board.drawing?.series.isEmpty == false
            let genericReaction = board.reaction != nil && board.title == "Balance the equation"
            let genericActivity = board.kind == "activity" && board.title == "Activity"
            let repeatedQuestion = (board.progression != nil || !showInstructions) && board.title == board.instructions
            if !genericGraph && !genericReaction && !genericActivity && !repeatedQuestion && (board.kind != "prompt" || showInstructions) {
                TutorBoardText(board.title).font(.headline).accessibilityAddTraits(.isHeader)
                    .accessibilityValue(!drawing && !work.strokes.isEmpty
                                        ? (work.strokes.count == 1 ? "1 stroke" : "\(work.strokes.count) strokes") : "")
            }
            if board.progression == nil, showInstructions, !board.instructions.isEmpty, board.instructions != board.title {
                TutorBoardText(board.instructions)
            }
            if let step = board.progression, let label = board.decisionLabel, let answer = work.activity?.fields.first {
                // Keep the ink coordinate space stable when the answer wraps.
                // Confirm a new step only once its decision is in view. After
                // that the learner can scroll back to annotate earlier lines.
                VStack(alignment: .leading) {
                    surface
                        .onScrollVisibilityChange(threshold: 0.1) { linesVisible = $0 }
                    Divider()
                    TutorBoardDecision(board: board, step: step, label: label, value: answer,
                                       showInstructions: showInstructions, editable: editable && !drawing, send: send)
                        .onScrollVisibilityChange(threshold: 0.1) { visible in
                            decisionVisible = visible
                            if visible { decisionShown = true }
                        }
                }
                .onChange(of: decisionVisible || (decisionShown && linesVisible)) { _, visible in
                    onSurfaceVisibility?(visible)
                }
            } else if board.kind == "diagram" {
                // Keep the selector next to the figure, outside the ink surface.
                VStack(alignment: .leading) {
                    diagramTools()
                    surface.tutorFigureVisibility(onSurfaceVisibility, scrollable: board.sketch == nil)
                }
                .id(TutorFigureScrollTarget(boardID: board.id))
                .preference(key: TutorDiagramAnnotation.self, value: drawing && measureDiagram != nil ? board.id : nil)
            } else if board.kind == "table", board.reaction == nil {
                // A table confirms its header and first row together.
                surface
            } else if let onSurfaceVisibility, board.kind != "graph" {
                surface.tutorFigureVisibility(onSurfaceVisibility, scrollable: true)
            } else {
                surface
            }
        }
        .multilineTextAlignment(.leading)
    }

    @ViewBuilder private var surface: some View {
        if board.kind == "graph", let axes = board.axes {
            TutorBoardGraph(board: board, axes: axes, positions: work.points, strokes: work.strokes,
                            editable: editable, drawing: drawing, send: send, onSurfaceVisibility: onSurfaceVisibility)
        } else if board.kind == "canvas" || board.kind == "prompt" {
            drawingSurface
                .frame(maxWidth: 575)
                .frame(maxWidth: .infinity)
        } else if let diagramPaper {
            diagramPaper.fit(drawingSurface)
        } else if let measureDiagram {
            drawingSurface
                .onGeometryChange(for: CGSize.self) { $0.size } action: { measureDiagram($0) }
        } else {
            drawingSurface
        }
    }

    private var drawingSurface: some View {
        content
            .frame(maxWidth: .infinity, minHeight: 100)
            .allowsHitTesting(editable && !drawing)
            .overlay {
                TutorBoardInk(strokes: work.strokes, drawing: drawing,
                              outline: board.kind != "canvas" && board.kind != "prompt", send: send)
            }
    }

    @ViewBuilder private var content: some View {
        switch board.kind {
        case "activity":
            if let ui = board.ui, let state = work.activity, state.fits(ui) {
                TutorActivityView(ui: ui, state: state, editable: editable, send: send)
            }
        case "table":
            if let reaction = board.reaction, let values = reaction.coefficients(work.cells) {
                TutorReactionBoard(reaction: reaction, values: values, editable: editable,
                                   pointed: board.pointsTo("row", 0), send: send)
            } else {
                TutorBoardTable(board: board, cells: work.cells, editable: editable, send: send, visibility: onSurfaceVisibility)
                    .id(board.id)
            }
        case "diagram", "connections":
            TutorBoardDiagram(board: board, selected: work.selected, links: work.links, sourceIndex: sourceIndex,
                              editable: editable || diagramPaper != nil, send: send)
        case "canvas", "prompt":
            Color.clear.aspectRatio(1.25, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .background(Color(uiColor: .secondarySystemBackground))
                .overlay {
                    Canvas { context, size in
                        var dots = Path()
                        for x in stride(from: 10, to: size.width, by: 20) {
                            for y in stride(from: 10, to: size.height, by: 20) {
                                dots.addEllipse(in: CGRect(x: x, y: y, width: 1.8, height: 1.8))
                            }
                        }
                        context.fill(dots, with: .color(Color(uiColor: .separator)))
                    }
                }
                .accessibilityHidden(true)
        default:
            TutorBoardItems(board: board, selected: work.selected, editable: editable, send: send)
        }
    }
}

struct TutorBoardInk: View {
    let strokes: [[TutorBoardWork.Position]]
    let drawing: Bool
    let outline: Bool
    let send: (TutorBoardAction) -> Void
    var ink: Color = .primary
    var lineWidth: CGFloat = 2.8
    @GestureState private var active = false

    var body: some View {
        Canvas { context, size in
            for stroke in strokes {
                let points = stroke.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
                guard let first = points.first else { continue }
                if points.count == 1 {
                    let diameter = max(3, lineWidth)
                    let dot = CGRect(x: first.x - diameter / 2, y: first.y - diameter / 2,
                                     width: diameter, height: diameter)
                    context.fill(Path(ellipseIn: dot), with: .color(ink))
                } else {
                    var path = Path()
                    path.addLines(points)
                    context.stroke(path, with: .color(ink),
                                   style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
                }
            }
        }
        .overlay {
            if drawing && outline {
                Rectangle()
                    .strokeBorder(.secondary, style: StrokeStyle(dash: [5, 4]))
                    .allowsHitTesting(false)
            }
            if drawing, strokes.count < TutorBoardWork.maxStrokes || active {
                GeometryReader { proxy in
                    Color.clear.contentShape(.rect).highPriorityGesture(
                        DragGesture(minimumDistance: 0)
                            .updating($active) { _, flag, _ in flag = true }
                            .onChanged { draw($0.location, in: proxy.size, finished: false) }
                            .onEnded { draw($0.location, in: proxy.size, finished: true) }
                    )
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Drawing")
        .accessibilityValue(strokes.count == 1 ? "1 stroke" : "\(strokes.count) strokes")
        .accessibilityDirectTouch(drawing)
        // After drawing ends the visible ink is decoration. Its accessible
        // surface must no longer cover the selectable lines and controls.
        .accessibilityHidden(!drawing)
        .allowsHitTesting(drawing)
        .onChange(of: active) { if !active { send(.cancelGesture) } }
    }

    private func draw(_ location: CGPoint, in size: CGSize, finished: Bool) {
        guard size.width > 0, size.height > 0 else { return }
        // Subpixel precision even on large displays, without storing long decimal tails for every sample.
        func unit(_ value: CGFloat) -> Double {
            (Double(min(1, max(0, value))) * 100_000).rounded() / 100_000
        }
        let point = TutorBoardWork.Position(x: unit(location.x / size.width), y: unit(location.y / size.height))
        send(.draw(point, finished: finished))
    }
}
