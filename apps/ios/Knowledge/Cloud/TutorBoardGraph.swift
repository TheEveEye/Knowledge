import Foundation
import SwiftUI

/// Keep Live's description of a visible slope consistent with the precision
/// and approximation sign on screen. Locations remain full precision.
nonisolated enum TutorGraphNumber {
    static func label(_ value: Double, locale: Locale) -> String {
        if value == 0 { return "0" }
        if abs(value) < 0.001 || abs(value) >= 100_000 {
            return value.formatted(.number.locale(locale).notation(.scientific).precision(.significantDigits(1...5)))
        }
        return value.formatted(.number.locale(locale).grouping(.never).precision(.fractionLength(0...6)))
    }

    static func slope(_ edge: TutorBoard.Edge, in positions: [TutorBoardWork.Position], locale: Locale) -> String {
        guard positions.indices.contains(edge.from), positions.indices.contains(edge.to) else { return "unavailable" }
        let run = positions[edge.to].x - positions[edge.from].x
        let rise = positions[edge.to].y - positions[edge.from].y
        if run == 0 { return rise == 0 ? "undefined (same point)" : "undefined (vertical)" }
        let value = rise / run
        guard value.isFinite else { return "out of range" }
        let result = label(value, locale: locale)
        let scale = abs(value)
        if scale == 0 { return result }
        let step = scale < 0.001 || scale >= 100_000 ? pow(10.0, floor(log10(scale)) - 4.0) : 0.000001
        guard step.isFinite, step > 0 else { return "≈" + result }
        let rounded = (value / step).rounded() * step
        return abs(rounded - value) > 4 * value.ulp ? "≈" + result : result
    }
}

struct TutorBoardGraph: View {
    let board: TutorBoard
    let axes: TutorBoard.Axes
    let positions: [TutorBoardWork.Position]
    let strokes: [[TutorBoardWork.Position]]
    let editable: Bool
    let drawing: Bool
    let send: (TutorBoardAction) -> Void
    var onSurfaceVisibility: ((Bool) -> Void)? = nil
    var plotOnly = false
    @GestureState private var dragging = false
    @State private var slidingSample: Int?
    @ScaledMetric(relativeTo: .caption) private var margin: CGFloat = 38
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale
    @Environment(\.tutorNotebook) private var notebook

    private var indices: Range<Int> { 0..<min(board.points.count, positions.count) }
    private var coincident: Bool { board.coincidentSecant(in: positions) }
    private var edges: [TutorBoard.Edge] {
        coincident ? [] : board.edges.filter { indices.contains($0.from) && indices.contains($0.to) }
    }

    var hasMovablePoints: Bool {
        indices.contains { board.motion($0) != .fixed }
    }

    // Copying a mounted graph carries its scaled margins into the paper.
    // Rebuild it so ink, ticks and drag targets use the same local metrics
    // as the full-page rendering, regardless of the app's text size.
    var notebookPlot: Self {
        Self(board: board, axes: axes, positions: positions, strokes: strokes,
             editable: editable, drawing: drawing, send: send, plotOnly: true)
    }

    var body: some View {
        if plotOnly { plot } else { workspace }
    }

    private var workspace: some View {
        VStack {
            if let drawing = board.drawing {
                ForEach(drawing.series.indices, id: \.self) { i in
                    let series = drawing.series[i]
                    HStack {
                        Canvas { context, size in
                            var key = Path()
                            key.move(to: .init(x: 0, y: size.height / 2))
                            key.addLine(to: .init(x: size.width, y: size.height / 2))
                            stroke(key, series: series, index: i, in: &context)
                        }
                        .frame(width: 26, height: 12)
                        .accessibilityHidden(true)
                        TutorBoardText(series.label).font(.callout.monospacedDigit())
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if typeSize.isAccessibilitySize || [axes.xMin, axes.xMax, axes.yMin, axes.yMax].contains(where: { number($0).count > 7 }) {
                Text(axisRanges)
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(Color.secondary)
                    .accessibilityHidden(true)
            }
            if let notebook {
                TutorNotebookView(surface: notebook, graph: self)
            } else {
                interactivePlot
            }

            controls
        }
    }

    private var plot: some View {
        Canvas { context, size in
            drawPlot(in: &context, size: size)
        }
        .overlay {
            GeometryReader { proxy in
                let rect = bounds(proxy.size)
                ForEach(indices, id: \.self) { index in
                    if editable && !drawing && board.motion(index) != .fixed {
                        Button { send(.edit(.point(index))) } label: {
                            Color.clear.frame(width: 44, height: 44).contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                        .highPriorityGesture(drag(index, in: rect))
                        .position(location(positions[index], in: rect))
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Graph")
        .accessibilityValue(axisDescription)
        // Strokes are anchored to the mathematical plot. Resizing, moving
        // labels or opening a saved graph never stretches them over controls.
        .overlay {
            GeometryReader { proxy in
                let rect = bounds(proxy.size)
                TutorBoardInk(strokes: strokes, drawing: drawing, outline: true, send: send)
                    .frame(width: rect.width, height: rect.height)
                    .position(x: rect.midX, y: rect.midY)
            }
            .allowsHitTesting(drawing)
        }
        .coordinateSpace(.named(board.id))
        .environment(\.layoutDirection, .leftToRight)
        .onChange(of: dragging) { if !dragging { send(.cancelGesture) } }
    }

    private var interactivePlot: some View {
        plot
            // Leave room for both the slider and the exact coordinates.
            .aspectRatio(board.drawing?.track == nil ? 1 : 1.42, contentMode: .fit)
            .frame(maxHeight: 420)
            // Seeing a legend or coordinate control is not seeing the plot.
            .onScrollVisibilityChange(threshold: 0.25) { onSurfaceVisibility?($0) }
    }

    @ViewBuilder private var controls: some View {
        if let track = board.drawing?.track, indices.contains(track.index), track.samples.count > 1 {
            traceControl(track)
        }
        ViewThatFits(in: .horizontal) {
            HStack { pointControls }
            VStack { pointControls }
        }
        if let annotations = board.drawing?.annotations, !annotations.isEmpty {
            ForEach(annotations.indices, id: \.self) { i in
                let a = annotations[i]
                LabeledContent(a.text, value: "(\(number(a.x)), \(number(a.y)))")
                    .font(.callout.monospacedDigit())
            }
        }
        if board.displaysSlopes && !edges.isEmpty {
            Divider()
            ForEach(Array(edges.enumerated()), id: \.offset) { _, edge in
                let from = board.points[edge.from].label
                let to = board.points[edge.to].label
                let value = TutorGraphNumber.slope(edge, in: positions, locale: locale)
                LabeledContent("\(from) → \(to)", value: "Slope \(value)")
                    .monospacedDigit()
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("From \(from) to \(to), slope \(value)")
            }
        }
    }

    private var axisRanges: String {
        "x \(number(axes.xMin)) to \(number(axes.xMax)), y \(number(axes.yMin)) to \(number(axes.yMax)), step \(number(axes.step))"
    }

    private var axisDescription: String {
        var text = axisRanges
        if coincident { text += ". A and B coincide. There is no secant." }
        else if board.drawing?.track?.kind == .secant {
            text += ". Horizontal change h is \(number(positions[1].x - positions[0].x))"
        }
        if !edges.isEmpty {
            text += (board.drawing?.extend == true ? ". Lines through " : ". Segments ") +
                edges.map { "\(board.points[$0.from].label) to \(board.points[$0.to].label)" }.joined(separator: ", ")
        }
        return text
    }

    @ViewBuilder
    private func traceControl(_ track: TutorBoard.Plot.Track) -> some View {
        let current = positions[track.index]
        let sample = track.samples.firstIndex(of: current) ?? 0
        let name = track.kind == .secant ? "h" : "x"
        let value = number(track.kind == .secant ? current.x - positions[0].x : current.x)
        let label = coincident ? "\(name) = 0 · No secant" : "\(name) = \(value)"
        Text(label).font(.body.monospacedDigit())
            .accessibilityHidden(editable && !drawing)
        if editable && !drawing {
            Slider(value: Binding(get: { Double(sample) }, set: { position in
                let i = Int(position.rounded())
                guard track.samples.indices.contains(i) else { return }
                let dragging = slidingSample != nil
                if dragging { slidingSample = i }
                send(.trace(sample: i, finished: !dragging))
            }), in: 0...Double(track.samples.count - 1), step: 1) { editing in
                if editing {
                    slidingSample = sample
                    send(.trace(sample: sample, finished: false))
                } else if let last = slidingSample {
                    slidingSample = nil
                    send(.trace(sample: last, finished: true))
                }
            }
            .environment(\.layoutDirection, .leftToRight)
            .accessibilityLabel(track.kind == .secant ? "h, horizontal change from A to B" : "Input x")
            .accessibilityValue(coincident ? "Zero, no secant" : value)
            .accessibilityHint("Moves the point along the curve.")
            .onDisappear { slidingSample = nil }
        }
    }

    private var pointControls: some View {
        ForEach(indices, id: \.self) { index in
            let point = board.points[index]
            let motion = board.motion(index)
            let track = board.drawing?.track
            let samples = track?.index == index ? track?.samples : nil
            let minimumX = samples?.first?.x ?? axes.xMin
            let maximumX = samples?.last?.x ?? axes.xMax
            let x = number(positions[index].x)
            let y = number(positions[index].y)
            let separator = locale.decimalSeparator == "," ? " | " : ", "
            let coordinates = "\(point.label) (\(x)\(separator)\(y))"
            let pointed = board.pointsTo("point", index)
            let cue = pointed ? "Tutor points here. " : ""
            let original = positions[index].x != point.x || positions[index].y != point.y
                ? "Originally x \(number(point.x)), y \(number(point.y))" : ""
            let label = HStack {
                if pointed { Image(systemName: "hand.point.right.fill").foregroundStyle(Color.primary) }
                Text(coordinates).foregroundStyle(Color.primary)
                if editable && !drawing && motion != .fixed {
                    Image(systemName: motion == .vertical ? "arrow.up.and.down" :
                        motion == .horizontal ? "arrow.left.and.right" : "pencil").foregroundStyle(.tint)
                }
            }
            .monospacedDigit()
            .lineLimit(nil)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(.rect)
            if editable && !drawing && motion != .fixed {
                Button { send(.edit(.point(index))) } label: {
                    label
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("\(cue)Edit \(point.label), x \(x), y \(y)")
                .accessibilityHint(board.drawing?.track?.index == index ? "Change x to move along the curve" :
                    motion == .vertical ? "Change y only" : motion == .horizontal ? "Change x only" : "Change coordinates")
                .accessibilityValue(original)
                .accessibilityActions {
                    if motion.changesX && positions[index].x < maximumX { Button("Move right") { nudge(index, dx: axes.step) } }
                    if motion.changesX && positions[index].x > minimumX { Button("Move left") { nudge(index, dx: -axes.step) } }
                    if motion.changesY && positions[index].y < axes.yMax { Button("Move up") { nudge(index, dy: axes.step) } }
                    if motion.changesY && positions[index].y > axes.yMin { Button("Move down") { nudge(index, dy: -axes.step) } }
                }
            } else {
                label.accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(cue)\(point.label), x \(x), y \(y)")
                    .accessibilityValue(original)
            }
        }
    }

    private func number(_ value: Double) -> String {
        TutorGraphNumber.label(value, locale: locale)
    }

    private func nudge(_ index: Int, dx: Double = 0, dy: Double = 0) {
        send(.move(index, delta: .init(x: dx, y: dy), finished: true))
    }

    private func bounds(_ size: CGSize) -> CGRect {
        let digits = max(number(axes.yMin).count, number(axes.yMax).count)
        let left = min(size.width * 0.34, max(44, (CGFloat(digits) + 1) * margin / 5))
        let top = min(size.height * 0.16, max(24, margin * 0.65))
        let right = min(size.width * 0.16, max(30, margin * 0.7))
        let bottom = min(size.height * 0.22, margin)
        let area = CGRect(x: left, y: top, width: max(1, size.width - left - right),
                          height: max(1, size.height - bottom - top))
        // Equal coordinate units should look equal. If the axes have very
        // different ranges, keep the full plotting area usable for dragging.
        let dx = axes.xMax - axes.xMin, dy = axes.yMax - axes.yMin
        let unit = min(area.width / dx, area.height / dy)
        let width = dx * unit, height = dy * unit
        guard width >= area.width * 0.5, height >= area.height * 0.5 else { return area }
        return CGRect(x: area.midX - width / 2, y: area.midY - height / 2, width: width, height: height)
    }

    private func location(_ point: TutorBoardWork.Position, in rect: CGRect) -> CGPoint {
        CGPoint(x: rect.minX + rect.width * (point.x - axes.xMin) / (axes.xMax - axes.xMin),
                y: rect.maxY - rect.height * (point.y - axes.yMin) / (axes.yMax - axes.yMin))
    }

    private func drag(_ index: Int, in rect: CGRect) -> some Gesture {
        // Translation in a stable coordinate space keeps an off-centre touch from moving the point on contact.
        func delta(_ drag: DragGesture.Value) -> TutorBoardWork.Position {
            let dx = drag.translation.width
            let dy = drag.translation.height
            return .init(x: abs(dx) < 2 ? 0 : dx / rect.width * (axes.xMax - axes.xMin),
                         y: abs(dy) < 2 ? 0 : -dy / rect.height * (axes.yMax - axes.yMin))
        }
        return DragGesture(minimumDistance: 1, coordinateSpace: .named(board.id))
            .updating($dragging) { _, active, _ in active = true }
            .onChanged { send(.move(index, delta: delta($0), finished: false)) }
            .onEnded { send(.move(index, delta: delta($0), finished: true)) }
    }

    // Keep dense grids bounded even when the allowed drag step is much smaller than a pixel.
    private func ticks(_ lower: Double, _ upper: Double, length: CGFloat) -> [Double] {
        let count = min(24, max(1, Int(length / 14)))
        if board.drawing?.track != nil {
            let raw = (upper - lower) / Double(min(10, count))
            let base = pow(10.0, floor(log10(raw)))
            let spacing = ([1.0, 2, 5, 10].first { $0 * base >= raw } ?? 10) * base
            let first = ceil(lower / spacing)
            return (0...count).map { (first + Double($0)) * spacing }.filter { $0 >= lower && $0 <= upper }
        }
        let spacing = max(1, ceil((upper - lower) / (axes.step * Double(count)))) * axes.step
        return (0..<count).map { index in
            let offset = Double(index) * spacing
            let tick = lower + offset
            return index > 0 && abs(tick) <= 2 * max(lower.ulp, offset.ulp) ? 0 : tick
        }.filter { $0 < upper } + [upper]
    }

    private func stroke(_ line: Path, series: TutorBoard.Plot.Series, index: Int, in context: inout GraphicsContext) {
        let earlier = board.drawing?.series.prefix(index).filter { $0.tangent == series.tangent }.count ?? 0
        let colors: [Color] = series.tangent ? [.indigo, .pink, .brown] : [.primary, .purple, .blue]
        let color = colors[earlier % colors.count]
        let dash: [CGFloat] = series.tangent ? [7, 4] : earlier > 0 ? [2, 3] : []
        context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: 2.3, lineCap: .round, lineJoin: .round, dash: dash))
    }

    private func drawFunctions(in context: inout GraphicsContext, rect: CGRect) -> [(CGPoint, CGPoint)] {
        guard let drawing = board.drawing else { return [] }
        var segments: [(CGPoint, CGPoint)] = []
        var layer = context
        layer.clip(to: Path(rect))
        for (i, series) in drawing.series.enumerated() {
            var path = Path()
            for samples in series.paths {
                var previous: CGPoint?
                for p in samples {
                    guard p.count == 2, p[0].isFinite, p[1].isFinite else { previous = nil; continue }
                    let point = location(.init(x: p[0], y: p[1]), in: rect)
                    if let previous {
                        path.addLine(to: point)
                        segments.append((previous, point))
                    } else { path.move(to: point) }
                    previous = point
                }
            }
            stroke(path, series: series, index: i, in: &layer)
        }
        return segments
    }

    private func endpoints(_ a: CGPoint, _ b: CGPoint, rect: CGRect) -> (CGPoint, CGPoint) {
        let dx = b.x - a.x, dy = b.y - a.y
        guard board.drawing?.extend == true, dx != 0 || dy != 0 else { return (a, b) }
        var low = -CGFloat.infinity, high = CGFloat.infinity
        for (value, delta, minValue, maxValue) in [(a.x, dx, rect.minX, rect.maxX), (a.y, dy, rect.minY, rect.maxY)] where delta != 0 {
            let first = (minValue - value) / delta, last = (maxValue - value) / delta
            low = max(low, min(first, last))
            high = min(high, max(first, last))
        }
        return (CGPoint(x: a.x + dx * low, y: a.y + dy * low), CGPoint(x: a.x + dx * high, y: a.y + dy * high))
    }

    private func drawPlot(in context: inout GraphicsContext, size: CGSize) {
        let rect = bounds(size)
        var grid = Path()
        var zero = Path()
        let xs = ticks(axes.xMin, axes.xMax, length: rect.width)
        let ys = ticks(axes.yMin, axes.yMax, length: rect.height)
        for value in xs {
            let x = location(.init(x: value, y: 0), in: rect).x
            grid.move(to: CGPoint(x: x, y: rect.minY))
            grid.addLine(to: CGPoint(x: x, y: rect.maxY))
        }
        for value in ys {
            let y = location(.init(x: 0, y: value), in: rect).y
            grid.move(to: CGPoint(x: rect.minX, y: y))
            grid.addLine(to: CGPoint(x: rect.maxX, y: y))
        }
        context.stroke(grid, with: .color(Color(uiColor: .separator)), lineWidth: 0.8)
        drawNumbers(xs, ys, in: &context, plot: rect, size: size)
        let origin = location(.init(x: 0, y: 0), in: rect)
        let x = min(rect.maxX, max(rect.minX, origin.x))
        let y = min(rect.maxY, max(rect.minY, origin.y))
        if axes.xMin <= 0 && axes.xMax >= 0 {
            zero.move(to: CGPoint(x: x, y: rect.minY))
            zero.addLine(to: CGPoint(x: x, y: rect.maxY))
        }
        if axes.yMin <= 0 && axes.yMax >= 0 {
            zero.move(to: CGPoint(x: rect.minX, y: y))
            zero.addLine(to: CGPoint(x: rect.maxX, y: y))
        }
        context.stroke(zero, with: .color(.secondary), lineWidth: 1.4)
        let offsetX = min((size.width - rect.maxX) / 2, max(16, margin * 0.35))
        let offsetY = min(rect.minY / 2, max(14, margin * 0.34))
        context.draw(Text("x").font(.caption.bold()), at: CGPoint(x: rect.maxX + offsetX, y: y))
        context.draw(Text("y").font(.caption.bold()), at: CGPoint(x: x, y: rect.minY - offsetY))

        let curves = drawFunctions(in: &context, rect: rect)
        func coversCurve(_ box: CGRect) -> Bool {
            curves.contains { a, b in
                max(a.x, b.x) >= box.minX && min(a.x, b.x) <= box.maxX &&
                max(a.y, b.y) >= box.minY && min(a.y, b.y) <= box.maxY && segment(a, b, crosses: box)
            }
        }
        let centers = indices.map { location(positions[$0], in: rect) }
        let segments = edges.map { endpoints(centers[$0.from], centers[$0.to], rect: rect) }
        var lines = Path()
        for (a, b) in segments {
            lines.move(to: a)
            lines.addLine(to: b)
        }
        context.stroke(lines, with: .color(.accentColor), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
        let paper = Color(uiColor: .systemBackground)
        var occupied = centers.map { CGRect(x: $0.x - 10, y: $0.y - 10, width: 20, height: 20) }
        if board.drawing?.track?.kind == .secant, centers.count == 2, !coincident {
            let a = centers[0], b = centers[1]
            if abs(a.x - b.x) > 10, abs(a.y - b.y) > 10 {
                var change = Path()
                change.move(to: a)
                change.addLine(to: CGPoint(x: b.x, y: a.y))
                change.addLine(to: b)
                context.stroke(change, with: .color(.secondary), style: StrokeStyle(lineWidth: 1.3, dash: [4, 3]))
                let caption = context.resolve(Text("h").font(.caption.italic()))
                let size = caption.measure(in: rect.size)
                let label = CGRect(x: (a.x + b.x - size.width) / 2,
                                   y: b.y < a.y ? a.y + 3 : a.y - size.height - 3,
                                   width: size.width, height: size.height)
                if rect.contains(label), !coversCurve(label),
                   !occupied.contains(where: { $0.intersects(label.insetBy(dx: -3, dy: -2)) }) {
                    occupied.append(label)
                    context.fill(Path(label.insetBy(dx: -2, dy: -1)), with: .color(paper))
                    context.draw(caption, in: label)
                }
            }
        }
        for index in indices {
            if coincident && index == 0 { continue }
            let point = board.points[index]
            let center = centers[index]
            let radius: CGFloat = point.movable ? 8 : 5
            let dot = Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius,
                                             width: radius * 2, height: radius * 2))
            context.fill(dot, with: .color(point.movable ? paper : .primary))
            context.stroke(dot, with: .color(point.movable ? .accentColor : .primary), lineWidth: 3)
            if board.pointsTo("point", index) {
                let focus = CGRect(x: center.x - 13, y: center.y - 13, width: 26, height: 26)
                context.stroke(Path(ellipseIn: focus), with: .color(.primary),
                               style: StrokeStyle(lineWidth: 2, dash: [4, 3]))
            }
            let label = context.resolve(Text(coincident ? "A = B" : point.label).font(.caption.bold()))
            let size = label.measure(in: rect.size)
            let left = min(rect.maxX - size.width, max(rect.minX, center.x - size.width / 2))
            let top = min(rect.maxY - size.height, max(rect.minY, center.y - size.height / 2))
            let candidates = [
                CGPoint(x: left, y: center.y - size.height - 14),
                CGPoint(x: left, y: center.y + 14),
                CGPoint(x: center.x + 14, y: top),
                CGPoint(x: center.x - size.width - 14, y: top),
                // Allow for the marker's exclusion rectangle and the
                // label's padding even when approaching it diagonally.
                CGPoint(x: center.x - size.width - 14, y: center.y - size.height - 14),
                CGPoint(x: center.x + 14, y: center.y - size.height - 14),
                CGPoint(x: center.x + 14, y: center.y + 14),
                CGPoint(x: center.x - size.width - 14, y: center.y + 14)
            ]
            // Keep the contact between a curve and a line legible.
            let available = candidates.map { CGRect(origin: $0, size: size) }.filter { box in
                rect.contains(box) && !occupied.contains { $0.intersects(box.insetBy(dx: -3, dy: -2)) }
            }
            let clear = available.filter { box in
                !coversCurve(box.insetBy(dx: -4, dy: -2)) && !segments.contains { ends in
                    segment(ends.0, ends.1, crosses: box.insetBy(dx: -4, dy: -2))
                }
            }
            // A dense plot still has a separate accessible control per point.
            guard let box = clear.first(where: { box in
                !(box.minX - 2 ... box.maxX + 2).contains(x) && !(box.minY - 2 ... box.maxY + 2).contains(y)
            }) ?? clear.first ?? available.first else { continue }
            occupied.append(box)
            context.fill(Path(box.insetBy(dx: -3, dy: -1)), with: .color(paper))
            context.draw(label, in: box)
        }
        for annotation in board.drawing?.annotations ?? [] {
            let center = location(.init(x: annotation.x, y: annotation.y), in: rect)
            let label = context.resolve(Text(annotation.text).font(.caption))
            let extent = label.measure(in: rect.size)
            if !occupied.contains(where: { $0.contains(center) }) {
                context.fill(Path(ellipseIn: CGRect(x: center.x - 3, y: center.y - 3, width: 6, height: 6)),
                             with: .color(.primary))
            }
            guard extent.width <= rect.width * 0.55 else { continue }
            let options = [center.y - extent.height - 14, center.y + 14, center.y - extent.height / 2].flatMap { y in
                [center.x - extent.width / 2, center.x + 14, center.x - extent.width - 14].map { x in
                    CGRect(origin: CGPoint(x: x, y: y), size: extent)
                }
            }
            guard let box = options.first(where: { box in
                let area = box.insetBy(dx: -4, dy: -2)
                return rect.contains(area) && !area.contains(center) && !coversCurve(area) &&
                    !segments.contains { segment($0.0, $0.1, crosses: area) } &&
                    !occupied.contains(where: { $0.intersects(area) })
            }) else { continue }
            occupied.append(box)
            context.fill(Path(box.insetBy(dx: -3, dy: -1)), with: .color(paper))
            context.draw(label, in: box)
        }
    }

    private func segment(_ a: CGPoint, _ b: CGPoint, crosses box: CGRect) -> Bool {
        var start: CGFloat = 0, end: CGFloat = 1
        for (origin, delta, low, high) in [(a.x, b.x - a.x, box.minX, box.maxX), (a.y, b.y - a.y, box.minY, box.maxY)] {
            if delta == 0 {
                if origin < low || origin > high { return false }
            } else {
                let first = (low - origin) / delta, last = (high - origin) / delta
                start = max(start, min(first, last))
                end = min(end, max(first, last))
                if start > end { return false }
            }
        }
        return true
    }

    // Choose one spacing per axis from the widest localized number. Starting
    // at zero keeps the two halves aligned even when minus signs take space.
    private func drawNumbers(_ xs: [Double], _ ys: [Double], in context: inout GraphicsContext, plot: CGRect, size: CGSize) {
        let viewport = CGRect(origin: .zero, size: size)
        var taken: [CGRect] = []
        for horizontal in [false, true] {
            let values = horizontal ? xs : ys
            guard values.count >= 2 else { continue }
            let labels = values.map { value in
                let label = context.resolve(Text(number(value)).font(.caption.monospacedDigit()))
                let extent = label.measure(in: CGSize(width: 2_000, height: 2_000))
                let anchor = location(.init(x: value, y: value), in: plot)
                let x = horizontal ? max(0, min(size.width - extent.width, anchor.x - extent.width / 2)) : plot.minX - extent.width - 6
                let y = horizontal ? plot.maxY + max(8, extent.height / 2 + 3) : anchor.y - extent.height / 2
                return (label, CGRect(x: x, y: y, width: extent.width, height: extent.height))
            }
            let maxExtent = labels.map { horizontal ? $0.1.width : $0.1.height }.max() ?? 0
            let distance = horizontal ? abs(labels[1].1.midX - labels[0].1.midX) : abs(labels[1].1.midY - labels[0].1.midY)
            let spacing = [1, 2, 5, 10, 20].first { distance * CGFloat($0) >= maxExtent + (horizontal ? 8 : 4) } ?? values.count
            let center = values.firstIndex { abs($0) < axes.step * 1e-8 } ?? 0
            let ticks = values.indices.filter { ($0 - center).isMultiple(of: spacing) }
            for index in ticks + [0, values.count - 1] {
                let (label, box) = labels[index]
                guard viewport.contains(box), !taken.contains(where: { $0.intersects(box.insetBy(dx: -6, dy: -2)) }) else { continue }
                context.draw(label, in: box)
                taken.append(box)
            }
        }
    }
}
