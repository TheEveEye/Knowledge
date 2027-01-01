import SwiftUI

/// Endpoints on the edge need the same proportional inset at every
/// magnification, including the crop of any handwriting over them.
struct TutorInsetSketch: View {
    let sketch: TutorSketch
    var display: ((Bool) -> Void)?

    var body: some View {
        let size = TutorSketch.Plane.paddedSize
        GeometryReader { area in
            TutorSketchView(sketch: sketch)
                .tutorFigureVisibility(display)
                .padding(TutorSketch.Plane.bleed * area.size.width / size.width)
        }
        .aspectRatio(size, contentMode: .fit)
    }
}

/// A supporting illustration has its own local ink. Its coordinates are
/// normalized to this fixed sheet, including the space below the figure.
/// The live renderer uses exactly the same sheet without any controls.
struct TutorFigurePaper: View {
    let sketch: TutorSketch
    let strokes: [[TutorBoardWork.Position]]
    var drawing = false
    var send: (TutorBoardAction) -> Void = { _ in }
    var display: ((Bool) -> Void)?

    static let size = CGSize(width: TutorSketch.Plane.paddedSize.width,
                             height: TutorSketch.Plane.paddedSize.height + 192)
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        GeometryReader { area in
            let scale = area.size.width / Self.size.width
            ZStack(alignment: .topLeading) {
                Canvas { context, _ in
                    var dots = Path()
                    for y in stride(from: 438, to: Self.size.height, by: 32) {
                        for x in stride(from: 24, to: Self.size.width, by: 32) {
                            dots.addEllipse(in: CGRect(x: x * scale, y: y * scale,
                                                       width: 3 * scale, height: 3 * scale))
                        }
                    }
                    context.fill(dots, with: .color(.secondary.opacity(contrast == .increased ? 0.65 : 0.42)))
                }
                .accessibilityHidden(true)
                TutorInsetSketch(sketch: sketch, display: display)
                TutorBoardInk(strokes: strokes, drawing: drawing, outline: true, send: send,
                              ink: .purple, lineWidth: 4.5 * scale)
                    // A touch cannot span two transforms. Discard its preview
                    // and let a new gesture start in the resized sheet.
                    .id(area.size)
                    .onChange(of: area.size) { if drawing { send(.cancelGesture) } }
            }
        }
        .aspectRatio(Self.size, contentMode: .fit)
        .environment(\.layoutDirection, .leftToRight)
        .background(.background)
    }
}

struct TutorFigureScrollTarget: Hashable { let boardID: String }

// The scroll view normally extends under the floating call toolbar.
// Clip to its safe bounds for the whole call so presenting a diagram does
// not recreate the scroll view or emit a second visibility callback.
struct TutorCallViewport: ViewModifier {
    let aboveControls: Bool

    func body(content: Content) -> some View {
        if aboveControls { content.clipped() }
        else { content }
    }
}

/// The phone can present a drawing without adopting notebook semantics.
/// The question and these actions are deliberately outside the video tree.
struct TutorPhoneFigure {
    let sketch: TutorSketch
    var question: TutorDisplayedPrompt?
    var readQuestion: (() -> Void)?
    var inspect: (() -> Void)?
}

struct TutorFigureWorkspace<Controls: View>: View {
    let board: TutorBoard
    let figure: TutorPhoneFigure
    let strokes: [[TutorBoardWork.Position]]
    let drawing: Bool
    let send: (TutorBoardAction) -> Void
    let display: ((Bool) -> Void)?
    let onSizeChange: (CGSize) -> Void
    let selector: TutorCanvasControls?
    @ViewBuilder let controls: () -> Controls

    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var viewport: CGSize = .zero

    // Resizable windows do not always change size class. Make sure a
    // second column still leaves room for the four drawing controls.
    private var compact: Bool {
        viewport.width >= 480 && (vertical == .compact || viewport.height < 440)
    }

    private var shortColumn: Bool {
        !compact && viewport.height > 0 && viewport.height < 400
    }

    private var sideTools: Bool {
        shortColumn && viewport.height < 274 && viewport.width >= 320 && !drawing
    }

    private var paperWidth: CGFloat {
        // A software keyboard can leave just the height of the drawing.
        // Keep its tools and the diagram in view. The notes can scroll.
        if sideTools { return min(viewport.width - 112, max(210, (viewport.height - 40) * 1.5)) }
        if shortColumn { return max(228, (viewport.height - 88) * 1.5) }
        guard compact else { return TutorFigurePaper.size.width }
        return min(viewport.width - 244, 392, max(220, viewport.height * 1.46))
    }

    var body: some View {
        let live = display != nil
        let layout = compact || sideTools
            ? AnyLayout(HStackLayout(alignment: .top, spacing: sideTools ? 12 : 16))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
        layout {
            VStack(alignment: .leading, spacing: 6) {
                if !shortColumn, let question = figure.question, let read = figure.readQuestion {
                    prompt(question, read: read)
                        .padding(.top, compact ? 8 : 0)
                }
                toolbar
                selector
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            TutorFigurePaper(sketch: figure.sketch, strokes: strokes, drawing: drawing, send: send, display: display)
                .environment(\.tutorFigureDescription, board.instructions)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { onSizeChange($0) }
                .frame(maxWidth: paperWidth)
                .frame(width: sideTools ? paperWidth : nil)
                .frame(maxWidth: shortColumn && !sideTools ? .infinity : nil)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: compact ? 760 : 624)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGSize.self) { proxy in
            let height = proxy.bounds(of: .scrollView)?.height ?? 0
            // A retry or warning can take the first few lines above the
            // drawing. Measure from the content origin, so scrolling never
            // changes the scale. Longer notices can still scroll away.
            let top = live ? max(0, -(proxy.bounds(of: .named("sessionContent"))?.minY ?? 0)) : 0
            return CGSize(width: proxy.size.width, height: height - min(top, max(0, height - 220)))
        } action: { value in
            if value.width > 0, value.height > 0 { viewport = value }
        }
        .id(TutorFigureScrollTarget(boardID: board.id))
    }

    @ViewBuilder private func prompt(_ question: TutorDisplayedPrompt, read: @escaping () -> Void) -> some View {
        let open = questionButton(question, read: read)
        if typeSize.isAccessibilitySize {
            open
        } else {
            ViewThatFits(in: .vertical) {
                question
                Button(action: read) {
                    HStack {
                        TutorBoardText(preview(question.text))
                            .lineLimit(compact ? 2 : 4)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                    }
                    .frame(minHeight: 44)
                }
                .accessibilityLabel("Show full question")
                .accessibilityValue(FormulaSpeech.readable(question.text))
                open
            }
            .frame(maxHeight: compact ? min(112, max(44, viewport.height - 60)) : 108, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(.primary)
            .buttonStyle(.borderless)
        }
    }

    // When the setup does not fit, keep the full last instruction in
    // reach, including any units. Do not cut through math delimiters.
    private func preview(_ text: String) -> String {
        guard !TutorBoardText.math(text) else { return text }
        var result = text
        text.enumerateSubstrings(in: text.startIndex..., options: [.bySentences, .reverse]) { sentence, range, _, stop in
            if let sentence, range.lowerBound != text.startIndex { result = "… " + sentence }
            stop = true
        }
        return result
    }

    private func questionButton(_ question: TutorDisplayedPrompt, read: @escaping () -> Void) -> some View {
        Button(action: read) {
            ViewThatFits(in: .horizontal) {
                Label("Question", systemImage: "doc.text").fixedSize()
                Image(systemName: "doc.text")
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
            .frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("Show full question")
        .accessibilityValue(FormulaSpeech.readable(question.text))
        .foregroundStyle(.primary)
        .buttonStyle(.borderless)
    }

    @ViewBuilder private var toolbar: some View {
        if drawing {
            controls()
        } else {
            let arrangement = sideTools ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout())
            arrangement {
                if shortColumn, let question = figure.question, let read = figure.readQuestion {
                    questionButton(question, read: read)
                } else if !sideTools {
                    title
                }
                if !sideTools { Spacer(minLength: 0) }
                HStack {
                    if let inspect = figure.inspect {
                        Button(action: inspect) {
                            Label("Enlarge diagram", systemImage: "plus.magnifyingglass")
                                .labelStyle(.iconOnly)
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(.primary)
                        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    }
                    controls()
                }
            }
        }
    }

    private var title: some View {
        // The enlarged view includes the full authored title.
        TutorBoardText(typeSize.isAccessibilitySize || board.title.count > 40 ? "Diagram" : board.title)
            .font(.headline)
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityLabel(FormulaSpeech.readable(board.title))
            .accessibilityAddTraits(.isHeader)
            .frame(minHeight: 44, alignment: .leading)
    }
}

extension View {
    func tutorFigureVisibility(_ changed: ((Bool) -> Void)?, scrollable: Bool = false) -> some View {
        // The scroll view's bounds in drawing coordinates exclude the
        // toolbar and account for a scaled-down iPad page in a split window.
        onGeometryChange(for: Bool.self) { proxy in
            guard let viewport = proxy.bounds(of: .scrollView) else { return false }
            let bounds = CGRect(origin: .zero, size: proxy.size)
            let visible = bounds.intersection(viewport)
            // Text flows can span several screens at accessibility sizes.
            let height = scrollable ? min(bounds.height, viewport.height) : bounds.height
            return !bounds.isEmpty && !visible.isEmpty &&
                visible.width >= 0.96 * bounds.width && visible.height >= 0.94 * height
        } action: { changed?($0) }
        .onDisappear { changed?(false) }
    }
}
