import Charts
import SwiftUI

/// Revisit a checked answer without sending changes back to the session.
struct FunctionReview: View {
    let graph: StudyPlot
    let workspace: PracticeWorkspace
    let draft: PracticeDraft
    let index: Int?
    @Environment(\.dismiss) private var dismiss
    @State private var copy: PracticeDraft = []
    @State private var mode: FunctionInteraction?
    @State private var coefficients: [Int: Double] = [:]
    @FocusState private var focus: Int?

    var body: some View {
        NavigationStack {
            List {
                Picker("Explore", selection: $mode) {
                    Text("Try a copy").tag(FunctionInteraction?.none)
                    Text("Trace").tag(Optional(FunctionInteraction.trace))
                    Text("Tangent").tag(Optional(FunctionInteraction.tangent))
                    if graph.curves.first?.family == .polynomial {
                        Text("Coefficients").tag(Optional(FunctionInteraction.coefficient))
                    }
                    if graph.y.min <= 0, graph.y.max >= 0 {
                        Text("Area").tag(Optional(FunctionInteraction.area))
                    }
                }
                if let mode {
                    let plot = StudyPlot(x: graph.x, y: graph.y, curves: reviewCurves, mode: mode,
                                         coefficient: nil, anchors: mode == .coefficient || !coefficients.isEmpty ? [] : graph.anchors)
                    StudyFunctionGraph(graph: plot, field: nil, answer: .constant([]), editable: false)
                        .id(mode)
                    if mode == .coefficient {
                        ForEach(graph.curves[0].coefficients.indices.reversed(), id: \.self) { i in
                            let base = graph.curves[0].coefficients[i]
                            let radius = max(5, abs(base) * 2, abs(originalCurves[0].coefficients[i]) * 2)
                            let label = ["Constant", "x", "x²", "x³", "x⁴", "x⁵", "x⁶"][i]
                            VStack(alignment: .leading) {
                                Text("\(label)   \(StudyFunction.number(reviewCurves[0].coefficients[i]))")
                                    .monospacedDigit()
                                Slider(value: Binding(get: { reviewCurves[0].coefficients[i] },
                                                      set: { coefficients[i] = $0 }),
                                       in: -radius...radius, step: radius / 50) { Text(label) }
                            }
                        }
                        Button("Reset coefficients") { coefficients.removeAll() }.disabled(coefficients.isEmpty)
                    }
                } else if let index, !copy.isEmpty {
                    let field = workspace.fields[index]
                    StudyFunctionGraph(graph: graph, field: field, answer: $copy[0], editable: true)
                    let controls = PracticeWorkspace(scenario: nil, prompt: workspace.prompt,
                                                     figure: workspace.figure, fields: [field])
                    PracticeInputs(workspace: controls, draft: $copy, editing: $focus, editable: true)
                    Button("Reset to saved answer") { copy = [draft[index]] }
                        .disabled(copy[0] == draft[index])
                } else {
                    StudyFunctionGraph(graph: graph, field: nil, answer: .constant([]), editable: false)
                }
            }
            .navigationTitle("Explore graph")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .onAppear { if let index, copy.isEmpty { copy = [draft[index]] } }
        }
    }

    private var originalCurves: [StudyFunction] {
        var result = graph.curves.map { StudyFunction(family: $0.family, coefficients: $0.coefficients, tangentAt: nil) }
        if graph.mode == .coefficient, let i = graph.coefficient, let v = copy.first?.first.flatMap(Double.init) {
            result[0].coefficients[i] = v
        }
        return result
    }

    private var reviewCurves: [StudyFunction] {
        var result = originalCurves
        for (i, value) in coefficients { result[0].coefficients[i] = value }
        return result
    }
}

/// Function exploration is local. Only a declared point or coefficient
/// changes an answer, through the same binding as the precision controls.
struct StudyFunctionGraph: View {
    let graph: StudyPlot
    let field: PracticeWorkspace.Field?
    @Binding var answer: [String]
    let editable: Bool
    @State private var cursor: Double?
    @State private var lower: Double?
    @Environment(\.dynamicTypeSize) private var size

    private var domain: ClosedRange<Double> { graph.x.min...graph.x.max }
    private var range: ClosedRange<Double> { graph.y.min...graph.y.max }
    private var exploring: Bool { [.trace, .tangent, .area].contains(graph.mode) }
    private var placing: Bool { editable && field?.kind == .point }
    private var x: Double { cursor ?? graph.x.min + (graph.x.max - graph.x.min) / 2 }
    private var start: Double { lower ?? domain.lowerBound }
    private func tick(_ value: Double) -> Double {
        let step = (graph.x.max - graph.x.min) / 200
        return min(graph.x.max, max(graph.x.min, graph.x.min + ((value - graph.x.min) / step).rounded() * step))
    }
    private var position: (x: Double, y: Double)? {
        guard field?.kind == .point, answer.count == 2, let a = Double(answer[0]), let b = Double(answer[1]) else { return nil }
        return (a, b)
    }

    private var handle: (x: Double, y: Double)? {
        if placing { return position }
        guard graph.mode == .trace || graph.mode == .tangent else { return nil }
        let y = curves[0].at(x).y
        return range.contains(y) ? (x, y) : nil
    }

    private var curves: [StudyFunction] {
        var result = graph.curves
        if let index = graph.coefficient, graph.mode == .coefficient, let value = answer.first.flatMap(Double.init) {
            result[0].coefficients[index] = value
        }
        return result
    }

    private func color(_ i: Int) -> Color {
        switch i {
        case 0: .accentColor
        case 1: .indigo
        default: .orange
        }
    }

    private func n(_ value: Double) -> String { StudyFunction.number(value) }

    private var readout: String? {
        if let p = position {
            return [field?.label, "(\(n(p.x)), \(n(p.y)))"].compactMap { $0 }.joined(separator: " ")
        }
        guard exploring else { return nil }
        if graph.mode == .area { return "\(n(min(start, x))) ≤ x ≤ \(n(max(start, x)))" }
        let values = curves.map { n($0.at(x).y) }.joined(separator: ", ")
        let slope = graph.mode == .tangent ? " · Slope \(n(curves[0].at(x).slope))" : ""
        return "x = \(n(x)) · y = \(values)" + slope
    }

    var body: some View {
        let series = curves
        VStack(alignment: .leading, spacing: 10) {
            ForEach(series.indices, id: \.self) { i in
                HStack(spacing: 8) {
                    if series.count > 1 {
                        Image(systemName: "line.diagonal").foregroundStyle(color(i)).accessibilityHidden(true)
                    }
                    Text("y = " + series[i].formula).font(.body.monospacedDigit())
                        .fixedSize(horizontal: false, vertical: true)
                    if let t = series[i].tangentAt {
                        Text("Tangent at \(n(t))").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            let chart = Chart {
                if range.contains(0) { RuleMark(y: .value("y", 0.0)).foregroundStyle(Color(uiColor: .tertiaryLabel)) }
                if domain.contains(0) { RuleMark(x: .value("x", 0.0)).foregroundStyle(Color(uiColor: .tertiaryLabel)) }
                ForEach(series.indices, id: \.self) { i in
                    plot(series[i], index: i)
                }
                markers
            }
            .chartXScale(domain: domain, range: .plotDimension(startPadding: 9, endPadding: 9))
            .chartYScale(domain: range, range: .plotDimension(startPadding: 9, endPadding: 14))
            .chartXAxisLabel(graph.x.label, position: .bottom, alignment: .center)
            .chartYAxisLabel(graph.y.label, position: .top, alignment: .leading)
            .chartXAxis {
                AxisMarks(values: .automatic(desiredCount: size.isAccessibilitySize ? 3 : 6)) {
                    AxisGridLine()
                    AxisValueLabel(centered: false, anchor: .top)
                }
            }
            .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 5)) }
            .chartPlotStyle { plot in plot.clipped() }
            .chartOverlay { proxy in
                GeometryReader { geo in
                    if exploring || placing, let frame = proxy.plotFrame {
                        interaction(proxy, bounds: geo[frame])
                    }
                }
            }
            .frame(height: size.isAccessibilitySize ? 265 : 210)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Function graph")
            .accessibilityValue(description)
            if placing || exploring {
                chart
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint(placing ? "Place point at center" : graph.mode == .area ? "Center second bound" : "Center trace")
                    .accessibilityAction {
                        select((graph.x.min + graph.x.max) / 2, (graph.y.min + graph.y.max) / 2)
                    }
            } else {
                chart.accessibilityAddTraits(.isImage)
            }

            if let readout {
                Text(readout).font(.subheadline.monospacedDigit())
                    .fixedSize(horizontal: false, vertical: true)
            }
            if exploring {
                if graph.mode == .tangent {
                    let v = series[0].at(x)
                    let intercept = v.y - x * v.slope
                    if intercept.isFinite {
                        let tangent = StudyFunction(family: .polynomial, coefficients: [intercept, v.slope], tangentAt: nil)
                        Text("Tangent   y = " + tangent.formula).font(.subheadline.monospacedDigit())
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if graph.mode == .area {
                    Text("First bound   \(n(start))").font(.subheadline.monospacedDigit())
                    Slider(value: Binding(get: { start }, set: { lower = tick($0) }), in: domain) { Text("First bound") }
                        .accessibilityValue(n(start))
                        .boardVideoRepresentation { BoardVideoScale(value: start, range: domain) }
                    Text("Second bound   \(n(x))").font(.subheadline.monospacedDigit())
                }
                Slider(value: Binding(get: { x }, set: { cursor = tick($0) }), in: domain) {
                    Text(graph.mode == .area ? "Second bound" : "Trace x")
                }
                .accessibilityValue(n(x))
                .boardVideoRepresentation { BoardVideoScale(value: x, range: domain) }
            }
        }
    }

    private var description: String {
        let axes = "\(graph.x.label) \(n(graph.x.min)) to \(n(graph.x.max)), \(graph.y.label) \(n(graph.y.min)) to \(n(graph.y.max))"
        let anchors = graph.anchors.map { "\($0.label) (\(n($0.x)), \(n($0.y)))" }
        return ([axes] + anchors + [readout].compactMap { $0 }).joined(separator: ". ")
    }

    private func interaction(_ proxy: ChartProxy, bounds: CGRect) -> some View {
        func update(_ location: CGPoint) {
            let px = min(bounds.width, max(0, location.x - bounds.minX))
            let py = min(bounds.height, max(0, location.y - bounds.minY))
            guard let a: Double = proxy.value(atX: px), let b: Double = proxy.value(atY: py) else { return }
            select(a, b)
        }
        return ZStack(alignment: .topLeading) {
            Color.clear.contentShape(.rect).onTapGesture { location in
                if bounds.insetBy(dx: -8, dy: -8).contains(location) { update(location) }
            }
            // Reserve continuous dragging for the handle, leaving the rest
            // of the plot free to scroll inside a lesson or practice list.
            if let p = handle, let px = proxy.position(forX: p.x), let py = proxy.position(forY: p.y) {
                Color.clear.frame(width: 44, height: 44).contentShape(.circle)
                    .highPriorityGesture(DragGesture(minimumDistance: 1, coordinateSpace: .named("studyPlot"))
                        .onChanged { update($0.location) }
                        .onEnded { update($0.location) })
                    .position(x: bounds.minX + px, y: bounds.minY + py)
            }
        }
        .coordinateSpace(name: "studyPlot")
        .accessibilityHidden(true)
    }

    private func select(_ a: Double, _ b: Double) {
        if exploring { cursor = tick(a); return }
        guard editable, field?.kind == .point, let dx = field?.xStep, let dy = field?.yStep, b.isFinite else { return }
        func snapped(_ value: Double, _ axis: PracticeWorkspace.Axis, _ step: Double) -> String {
            let v = axis.min + ((value - axis.min) / step).rounded() * step
            return practiceDecimal(min(axis.max, max(axis.min, v)))
        }
        answer = [snapped(a, graph.x, dx), snapped(b, graph.y, dy)]
    }

    @ChartContentBuilder
    private func plot(_ curve: StudyFunction, index: Int) -> some ChartContent {
        let branches = curve.intervals(in: domain)
        ForEach(branches.indices, id: \.self) { branch in
            let interval = branches[branch]
            if graph.mode == .area && index == 0 {
                let left = max(interval.lowerBound, min(start, x))
                let right = min(interval.upperBound, max(start, x))
                if left < right {
                    AreaPlot(x: "x", y: "y", domain: left...right) { curve.at($0).y }
                        .foregroundStyle(Color.accentColor.opacity(0.22))
                }
            }
            LinePlot(x: "x", y: "y", domain: interval) { curve.at($0).y }
                .foregroundStyle(color(index))
                .lineStyle(StrokeStyle(lineWidth: 2.5, dash: index == 0 ? [] : index == 1 ? [7, 3] : [2, 3]))
        }
        if let t = curve.tangentAt {
            let v = curve.at(t)
            line(t, v.y, v.slope)
        }
        if graph.mode == .trace || graph.mode == .tangent {
            let v = curve.at(x)
            if range.contains(v.y) {
                if graph.mode == .tangent && index == 0 { line(x, v.y, v.slope) }
                PointMark(x: .value("x", x), y: .value("y", v.y)).foregroundStyle(color(index)).symbolSize(86)
            }
        }
    }

    @ChartContentBuilder
    private func line(_ a: Double, _ b: Double, _ slope: Double) -> some ChartContent {
        if slope.isFinite && b.isFinite {
            LinePlot(x: "x", y: "y", domain: domain) { b + ($0 - a) * slope }
                .foregroundStyle(Color.primary)
                .lineStyle(StrokeStyle(lineWidth: 1.8, dash: [6, 3]))
        }
    }

    @ChartContentBuilder private var markers: some ChartContent {
        ForEach(graph.anchors.indices, id: \.self) { i in
            let p = graph.anchors[i]
            PointMark(x: .value("x", p.x), y: .value("y", p.y))
                .symbolSize(74).foregroundStyle(Color.primary)
                .annotation(position: .top, overflowResolution: .init(x: .fit, y: .fit)) {
                    Text(p.label).font(.caption.bold())
                }
        }
        if let p = position {
            if graph.mode == .construct, let anchor = graph.anchors.first {
                if p.x != anchor.x {
                    line(anchor.x, anchor.y, (p.y - anchor.y) / (p.x - anchor.x))
                } else if p.y != anchor.y {
                    RuleMark(x: .value("x", p.x))
                        .lineStyle(StrokeStyle(lineWidth: 1.8, dash: [6, 3]))
                }
            }
            PointMark(x: .value("x", p.x), y: .value("y", p.y))
                .symbol(.diamond).symbolSize(138).foregroundStyle(Color.primary)
        }
    }
}
