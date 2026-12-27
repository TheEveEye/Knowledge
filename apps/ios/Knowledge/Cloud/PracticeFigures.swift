import Charts
import SwiftUI

struct PracticeFigureView: View {
    let figure: PracticeWorkspace.Figure
    let field: PracticeWorkspace.Field?
    @Binding var point: [String]
    var editable: Bool

    var body: some View {
        switch figure.kind {
        case .graph:
            if let x = figure.x, let y = figure.y, let points = figure.points {
                PracticeChart(x: x, y: y, points: points, style: figure.style ?? "points",
                              field: field, point: $point, editable: editable)
            }
        case .table:
            if let columns = figure.columns, let rows = figure.rows {
                PracticeTable(columns: columns, rows: rows, selection: field?.kind == .select ? $point : nil, editable: editable)
            }
        case .model:
            if let groups = figure.groups {
                PracticeModel(groups: groups, title: "Reference model")
                ForEach(groups.indices, id: \.self) { i in
                    LabeledContent(groups[i].label, value: groups[i].count.formatted())
                }
            }
        }
    }
}

private struct PracticeChart: View {
    let x, y: PracticeWorkspace.Axis
    let points: [PracticeWorkspace.Point]
    let style: String
    let field: PracticeWorkspace.Field?
    @Binding var point: [String]
    let editable: Bool
    @State private var inspected: Int?
    @State private var showsData = false
    @State private var plotWidth: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var size

    private var selected: Int? { field?.kind == .select ? point.first.flatMap(Int.init) : inspected }

    private var coordinate: (Double, Double)? {
        guard point.count == 2, let x = Double(point[0]), let y = Double(point[1]) else { return nil }
        return (x, y)
    }

    private var selectionText: String? {
        if let coordinate {
            return "\(x.label) \(formatted(coordinate.0)) · \(y.label) \(formatted(coordinate.1))"
        }
        guard let selected, points.indices.contains(selected) else { return nil }
        let p = points[selected]
        return [p.label, "\(x.label) \(formatted(p.x))", "\(y.label) \(formatted(p.y))"]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // A numeric x axis can have uneven gaps. Keep the bars centered on
    // their x values and leave room for a full bar at either endpoint.
    private var barWidth: CGFloat {
        guard style == "bars", plotWidth > 0, x.max > x.min else { return 8 }
        let span = x.max - x.min
        let gap = zip(points, points.dropFirst()).map { $1.x - $0.x }.min() ?? span
        let maximum: CGFloat = 44
        let spacing = (plotWidth - maximum - 4) * CGFloat(gap / span)
        return min(maximum, max(1, spacing * 0.7))
    }

    private var graphDescription: String {
        let axes = "\(x.label) \(formatted(x.min)) to \(formatted(x.max)), \(y.label) \(formatted(y.min)) to \(formatted(y.max))"
        return [axes, selectionText].compactMap { $0 }.joined(separator: ". ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            let namedCount = points.filter { !$0.label.isEmpty }.count
            let width = barWidth
            let inset: CGFloat = style == "bars" ? max(8, width / 2 + 2) : 8
            Chart {
                ForEach(points.indices, id: \.self) { i in
                    let p = points[i]
                    if style == "line" {
                        LineMark(x: .value(x.label, p.x), y: .value(y.label, p.y))
                            .foregroundStyle(Color.accentColor)
                    }
                    if style == "bars" {
                        BarMark(x: .value(x.label, p.x), y: .value(y.label, p.y), width: .fixed(width))
                            .foregroundStyle(i == selected ? Color(uiColor: .label) : Color.accentColor)
                            .annotation(position: .top, overflowResolution: .init(x: .fit, y: .fit)) {
                                HStack(spacing: 3) {
                                    if !size.isAccessibilitySize && width >= 32 && !p.label.isEmpty && p.label.count <= 4 {
                                        Text(p.label)
                                    }
                                    if i == selected { Image(systemName: "checkmark").bold() }
                                }
                                .font(.caption).foregroundStyle(Color(uiColor: .label))
                            }
                    } else {
                        PointMark(x: .value(x.label, p.x), y: .value(y.label, p.y))
                            .symbolSize(i == selected ? 120 : 70)
                            .foregroundStyle(Color.accentColor)
                            .annotation(position: .top, overflowResolution: .init(x: .fit, y: .fit)) {
                                if !size.isAccessibilitySize && !p.label.isEmpty &&
                                    ((namedCount <= 4 && p.label.count <= 9) || selected == i) {
                                    Text(p.label).font(.caption).foregroundStyle(Color(uiColor: .label))
                                }
                            }
                    }
                }
                if let coordinate {
                    RuleMark(x: .value(x.label, coordinate.0))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4])).foregroundStyle(.secondary)
                    RuleMark(y: .value(y.label, coordinate.1))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4])).foregroundStyle(.secondary)
                    PointMark(x: .value(x.label, coordinate.0), y: .value(y.label, coordinate.1))
                        .symbol(.diamond).symbolSize(135)
                        .foregroundStyle(Color(uiColor: .label))
                        .accessibilityLabel(field?.label ?? "Your point")
                }
            }
            .chartXScale(domain: x.min...x.max, range: .plotDimension(startPadding: inset, endPadding: inset))
            .chartYScale(domain: y.min...y.max, range: .plotDimension(startPadding: 6, endPadding: 22))
            .chartXAxisLabel(x.label, position: .bottom, alignment: .center)
            .chartYAxisLabel(y.label, position: .top, alignment: .leading)
            .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 5)) }
            .chartXAxis {
                if style == "bars" {
                    AxisMarks(values: points.map(\.x))
                } else {
                    AxisMarks(values: .automatic(desiredCount: size.isAccessibilitySize ? 3 : 6))
                }
            }
            .chartPlotStyle { plot in
                if style == "bars" {
                    plot.onGeometryChange(for: CGFloat.self) { $0.size.width } action: { plotWidth = $0 }
                } else { plot }
            }
            .chartOverlay { proxy in
                GeometryReader { geo in
                    // A tap changes the selected point. Vertical swipes still
                    // belong to the list. Both axes also have stepper controls.
                    Color.clear.contentShape(.rect).onTapGesture { location in
                        guard let frame = proxy.plotFrame else { return }
                        let bounds = geo[frame]
                        guard bounds.insetBy(dx: -8, dy: -8).contains(location) else { return }
                        let position = CGPoint(x: location.x - bounds.minX, y: location.y - bounds.minY)
                        if let field, editable, let dx = field.xStep, let dy = field.yStep,
                           let a: Double = proxy.value(atX: position.x), let b: Double = proxy.value(atY: position.y) {
                            point = [snapped(a, axis: x, step: dx), snapped(b, axis: y, step: dy)]
                        } else {
                            let nearest = points.indices.min { i, j in
                                distance(points[i], to: position, proxy: proxy) < distance(points[j], to: position, proxy: proxy)
                            }
                            if field?.kind == .select {
                                if editable, let nearest { point = [String(nearest)] }
                            } else { inspected = nearest }
                        }
                    }
                    .accessibilityHidden(true)
                }
            }
            .frame(height: size.isAccessibilitySize ? 260 : 195)
            // A line and its dots describe the same series. Offer its range
            // and selection once, with exact, labelled values under Data.
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Graph")
            .accessibilityValue(graphDescription)
            .accessibilityAddTraits(.isButton)
            .accessibilityHint(showsData ? "Hide data" : "Show data")
            .accessibilityAction { showsData.toggle() }

            if let selectionText {
                Text(selectionText)
                    .font(.subheadline).monospacedDigit()
                    .lineLimit(nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
            DisclosureGroup(isExpanded: $showsData) {
                let named = namedCount > 0
                PracticeTable(columns: (named ? ["Label"] : []) + [x.label, y.label],
                              rows: points.map { (named ? [$0.label] : []) + [formatted($0.x), formatted($0.y)] },
                              selection: field?.kind == .select ? $point : nil, editable: editable)
                    .fixedSize(horizontal: false, vertical: true)
            } label: {
                Text("Data")
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
            }
            .font(.subheadline)
        }
    }

    private func formatted(_ amount: Double) -> String {
        amount.formatted(.number.precision(.fractionLength(0...8)))
    }

    private func distance(_ p: PracticeWorkspace.Point, to location: CGPoint, proxy: ChartProxy) -> CGFloat {
        guard let a = proxy.position(forX: p.x), let b = proxy.position(forY: p.y) else { return .infinity }
        return style == "bars" ? abs(a - location.x) : hypot(a - location.x, b - location.y)
    }

    private func snapped(_ n: Double, axis: PracticeWorkspace.Axis, step: Double) -> String {
        let clamped = min(max(axis.min, n), axis.max)
        return practiceDecimal(axis.min + ((clamped - axis.min) / step).rounded() * step)
    }
}

func practiceDecimal(_ value: Double) -> String {
    // Decimal on the wire, localized formatting for display.
    var result = String(format: "%.8f", locale: Locale(identifier: "en_US_POSIX"), value)
    while result.hasSuffix("0") { result.removeLast() }
    if result.hasSuffix(".") { result.removeLast() }
    return result == "-0" ? "0" : result
}

private struct PracticeTable: View {
    let columns: [String]
    let rows: [[String]]
    var selection: Binding<[String]>?
    var editable = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let stack = typeSize.isAccessibilitySize || columns.count > 3 || columns.contains(where: { $0.count > 18 }) ||
            rows.contains(where: { $0.contains(where: { $0.count > 22 }) })
        if let selection {
            VStack(alignment: .leading, spacing: 4) {
                if !stack {
                    row(columns).font(.subheadline.weight(.semibold))
                        .padding(.leading, 32)
                }
                ForEach(rows.indices, id: \.self) { i in
                    let chosen = selection.wrappedValue.first == String(i)
                    if i != 0 { Divider() }
                    let contents = HStack(spacing: 8) {
                        Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(chosen ? Color.accentColor : Color.secondary)
                            .frame(width: 24)
                        if stack {
                            VStack(alignment: .leading, spacing: 4) {
                                ForEach(columns.indices, id: \.self) { j in
                                    LabeledContent(columns[j], value: rows[i][j])
                                }
                            }
                        } else { row(rows[i]) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(zip(columns, rows[i]).map { $0 + ", " + $1 }.joined(separator: ". "))
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                    if editable {
                        Button { selection.wrappedValue = [String(i)] } label: { contents }
                            .buttonStyle(.plain)
                    } else { contents }
                }
            }
        } else if stack {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(rows.indices, id: \.self) { i in
                    if i != 0 { Divider() }
                    ForEach(columns.indices, id: \.self) { j in
                        LabeledContent(columns[j], value: rows[i][j])
                    }
                }
            }
        } else {
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 10) {
                GridRow {
                    ForEach(columns.indices, id: \.self) { i in
                        Text(columns[i]).font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                ForEach(rows.indices, id: \.self) { i in
                    Divider().gridCellUnsizedAxes(.horizontal)
                    GridRow {
                        ForEach(columns.indices, id: \.self) { j in
                            Text(rows[i][j]).monospacedDigit()
                                .accessibilityLabel("\(columns[j]), \(rows[i][j])")
                        }
                    }
                }
            }
        }
    }
}

private extension PracticeTable {
    func row(_ values: [String]) -> some View {
        HStack(spacing: 6) {
            ForEach(values.indices, id: \.self) { i in
                Text(values[i]).monospacedDigit().frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

struct PracticeModel: View {
    let groups: [PracticeWorkspace.ModelGroup]
    let title: String
    var referenceTokens: [String] = []
    @ScaledMetric(relativeTo: .caption) private var diameter: CGFloat = 22
    @State private var availableWidth: CGFloat = 0

    private var extent: CGFloat { min(34, diameter) }
    private var names: [String] {
        // The same token has the same color on both sides of the task,
        // even if the answer lists a different subset or order of groups.
        (referenceTokens + groups.flatMap(\.tokens)).reduce(into: []) {
            if !$0.contains($1) { $0.append($1) }
        }
    }

    var body: some View {
        let visible = groups.flatMap { group in Array(repeating: group.tokens, count: group.count) }
        let maxWidth = min(3, groups.map(\.tokens.count).max() ?? 1)
        let labels = names
        let rowHeight = 2 * extent + 4
        let spacing: CGFloat = 8
        let width = extent * CGFloat(maxWidth) + 4
        // Reserve the space required for the compressed inventory once.
        // Tapping a stepper must not move that control under the finger.
        let compactCount = max(1, Int((availableWidth + spacing) / (max(86, width + 40) + spacing)))
        let rows = max(2, (groups.count + compactCount - 1) / compactCount)
        let fullCount = max(1, Int((availableWidth + spacing) / (width + spacing)))
        let expanded = !visible.isEmpty && visible.count <= min(12, fullCount * rows)
        let columns = Array(repeating: GridItem(.flexible(), spacing: spacing), count: expanded ? fullCount : compactCount)
        LazyVGrid(columns: columns, spacing: spacing) {
            if expanded {
                ForEach(visible.indices, id: \.self) { i in
                    cluster(visible[i], labels: labels).frame(height: rowHeight)
                }
            } else {
                ForEach(groups.indices, id: \.self) { i in
                    HStack(spacing: 4) {
                        cluster(groups[i].tokens, labels: labels)
                        Text("×\(groups[i].count)").font(.subheadline.monospacedDigit())
                            .lineLimit(1).minimumScaleFactor(0.7)
                    }.frame(height: rowHeight)
                }
            }
        }
        .frame(height: (rowHeight + spacing) * CGFloat(rows) - spacing)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { availableWidth = $0 }
        .padding(.vertical, 5)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue(groups.map { "\($0.count) \($0.label)" }.joined(separator: ", "))
    }

    @ViewBuilder private func cluster(_ tokens: [String], labels: [String]) -> some View {
        if tokens.count == 3 {
            ZStack {
                atom(tokens[1], labels: labels).offset(y: -extent * 0.32)
                atom(tokens[0], labels: labels).offset(x: -extent * 0.76, y: extent * 0.32)
                atom(tokens[2], labels: labels).offset(x: extent * 0.76, y: extent * 0.32)
            }
            // Offsets do not participate in stack layout. Reserve the full
            // cluster before placing a count beside it, including at zero.
            .frame(width: extent * 2.52, height: extent * 1.64)
        } else {
            VStack(spacing: 0) {
                HStack(spacing: -1) {
                    ForEach(0..<min(3, tokens.count), id: \.self) { i in atom(tokens[i], labels: labels) }
                }
                if tokens.count > 3 {
                    HStack(spacing: -1) {
                        ForEach(3..<tokens.count, id: \.self) { i in atom(tokens[i], labels: labels) }
                    }
                }
            }
        }
    }

    private func atom(_ name: String, labels: [String]) -> some View {
        let palette: [Color] = [.blue, .orange, .purple, .green, .pink, .indigo]
        let color = palette[(labels.firstIndex(of: name) ?? 0) % palette.count]
        return Text(name)
            .font(.system(.caption2, design: .rounded, weight: .semibold))
            .foregroundStyle(.primary)
            .lineLimit(1).minimumScaleFactor(0.55)
            .frame(width: extent, height: extent)
            .background(color.opacity(0.17), in: Circle())
            .overlay(Circle().stroke(color.opacity(0.82)))
    }
}
