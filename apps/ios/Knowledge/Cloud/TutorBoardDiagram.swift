import SwiftUI

/// A supporting flow can change from columns to rows at another text
/// size. Once it has handwriting, fit the marked layout as a single unit
/// instead of putting the same stroke on a different node. The question,
/// instructions and tools continue to use the current text size.
struct TutorDiagramPaper: Equatable {
    let size: CGSize
    let typeSize: DynamicTypeSize
    let weight: LegibilityWeight?
    let direction: LayoutDirection

    func fit(_ content: some View) -> some View {
        GeometryReader { area in
            content
                .environment(\.dynamicTypeSize, typeSize)
                .environment(\.legibilityWeight, weight)
                .environment(\.layoutDirection, direction)
                .frame(width: size.width, height: size.height)
                .scaleEffect(area.size.width / size.width, anchor: .topLeading)
                .frame(width: area.size.width, height: area.size.height, alignment: .topLeading)
        }
        .aspectRatio(size, contentMode: .fit)
        .frame(maxWidth: size.width)
        .frame(maxWidth: .infinity)
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// Keep the tutor's original item indices for selection, even when two inputs
/// belong on the same row. The sharing renderer uses this same layout.
struct TutorBoardDiagram: View {
    let board: TutorBoard
    let selected: [Int]
    let links: [TutorBoard.Edge]?
    let sourceIndex: Int?
    let editable: Bool
    let send: (TutorBoardAction) -> Void

    @ScaledMetric(relativeTo: .subheadline) private var minimumColumn: CGFloat = 128
    @ScaledMetric(relativeTo: .subheadline) private var labelGap: CGFloat = 10
    @Environment(\.layoutDirection) private var direction
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        if let sketch = board.sketch {
            TutorSketchView(sketch: sketch)
                .frame(maxWidth: 600)
                .fixedSize(horizontal: false, vertical: true)
        } else {
            flowDiagram
        }
    }

    @ViewBuilder private var flowDiagram: some View {
        let edges = board.connectsIdeas ? (links ?? []).filter { $0.fits(board) } : board.visibleEdges
        // Keep the nodes and handwriting anchored while the learner changes
        // arrows. Grouping by topology is only suitable for a fixed diagram.
        let rows = board.connectsIdeas ? board.items.indices.map { [$0] } : layers(edges)
        let columns = rows.map(\.count).max() ?? 1
        if columns > 1 {
            let width = CGFloat(columns) * minimumColumn + CGFloat(columns - 1) * 12
            ViewThatFits(in: .horizontal) {
                flow(rows, edges: edges, parallel: true)
                    .frame(minWidth: width, idealWidth: width, maxWidth: .infinity)
                flow(rows.flatMap { $0 }.map { [$0] }, edges: edges, parallel: false)
            }
        } else {
            flow(rows, edges: edges, parallel: false)
        }
    }

    /// Peel off one layer of independent inputs at a time. Cycles and links
    /// that skip a layer need the side lanes to avoid crossing other labels.
    private func layers(_ edges: [TutorBoard.Edge]) -> [[Int]] {
        var remaining = Array(board.items.indices)
        let linear = remaining.map { [$0] }
        // A shared bend can hide the link between a branch and a merge.
        for edge in edges where edges.contains(where: { $0.from == edge.from && $0.to != edge.to }) {
            if edges.contains(where: { $0.to == edge.to && $0.from != edge.from }) { return linear }
        }
        var rows: [[Int]] = []
        while !remaining.isEmpty {
            let row = remaining.filter { item in
                !edges.contains { $0.to == item && remaining.contains($0.from) }
            }
            guard !row.isEmpty else { return linear }
            rows.append(row)
            remaining.removeAll { row.contains($0) }
        }
        for pair in zip(rows, rows.dropFirst()) {
            if edges.contains(where: { pair.0.contains($0.from) && !pair.1.contains($0.to) }) {
                return linear
            }
        }
        return rows
    }

    private func flow(_ rows: [[Int]], edges: [TutorBoard.Edge], parallel: Bool) -> some View {
        let sideLinks = parallel ? [] : edges.filter { edge in
            guard let from = rows.firstIndex(of: [edge.from]), let to = rows.firstIndex(of: [edge.to]) else { return false }
            return to != from + 1
        }
        let leading = sideLinks.filter { !board.connectsIdeas || $0.from < $0.to }
        let trailing = sideLinks.filter { board.connectsIdeas && $0.from > $0.to }
        return VStack(spacing: (board.connectsIdeas ? 16 : 28) + 2 * labelGap) {
            ForEach(rows.indices, id: \.self) { row in
                HStack(spacing: 12) {
                    ForEach(rows[row], id: \.self) { index in
                        node(index, edges: edges)
                            .anchorPreference(key: TutorBoardNodeBounds.self, value: .bounds) { [index: $0] }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, parallel && rows[row].count == 1 ? 18 : 0)
            }
        }
        .padding(.leading, board.connectsIdeas ? 38 : (sideLinks.isEmpty ? 0 : CGFloat(sideLinks.count) * 5 + 10))
        .padding(.trailing, board.connectsIdeas ? 38 : 0)
        .overlayPreferenceValue(TutorBoardNodeBounds.self) { anchors in
            GeometryReader { proxy in
                let boxes = anchors.mapValues { proxy[$0] }
                // Route bent arrows through the whitespace between complete
                // rows, even when one caption wraps onto several more lines.
                let rowBoxes = rows.map { row in
                    row.compactMap { boxes[$0] }.reduce(CGRect.null) { $0.union($1) }
                }
                Canvas { context, _ in
                    for edge in edges {
                        guard let start = boxes[edge.from], let end = boxes[edge.to] else { continue }
                        let active = board.connectsIdeas || selected.contains(edge.from) || selected.contains(edge.to)
                        let forward = !board.connectsIdeas || edge.from < edge.to
                        let lanes = forward ? leading : trailing
                        let lane = lanes.firstIndex(of: edge)
                        let sourceBottom = rowBoxes.first { $0.contains(start) }?.maxY ?? start.maxY
                        let targetTop = rowBoxes.first { $0.contains(end) }?.minY ?? end.minY
                        let path = lane.map { sideArrow(start, end, lane: $0, count: lanes.count, leading: forward) }
                            ?? arrow(start, end, middle: (sourceBottom + targetTop) / 2)
                        let color: Color = contrast == .increased ? .primary : (active ? .accentColor : .secondary)
                        context.stroke(path, with: .color(color),
                                       style: StrokeStyle(lineWidth: active ? 2.5 : 1.6, lineCap: .round, lineJoin: .round))
                    }
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    private func node(_ index: Int, edges: [TutorBoard.Edge]) -> some View {
        let item = board.items[index]
        let marked = selected.contains(index)
        let pointed = board.pointsTo("item", index)
        let outputs = edges.filter { $0.from == index }.map { board.items[$0.to].label }
        // A supplied flow can repeat its only outgoing edge verbatim in
        // both the instructions and the node. Keep every other detail.
        let repeatsEdge = !board.connectsIdeas && outputs.count == 1 &&
            item.detail == "\(item.label) → \(outputs[0])." && board.instructions.contains(item.detail)
        let cue = pointed ? "Tutor points here. " : ""
        let contents = VStack {
            HStack(alignment: .center) {
                TutorBoardText(item.label).font(.headline).foregroundStyle(Color.primary)
                TutorBoardIndicators(marked: marked, pointed: pointed)
            }
            if !item.detail.isEmpty && !repeatsEdge {
                TutorBoardText(item.detail).font(.subheadline).foregroundStyle(Color.primary)
            }
        }
        .lineLimit(nil)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44)
        return Group {
            if editable && board.connectsIdeas {
                Button { send(.chooseSource(index)) } label: { contents }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.roundedRectangle)
                    .accessibilityHint("Choose where an arrow from this idea goes, or remove one")
                    .confirmationDialog("From \(item.label)", isPresented: Binding(
                        get: { sourceIndex == index },
                        set: { if !$0 && sourceIndex == index { send(.chooseSource(nil)) } }
                    ), titleVisibility: .visible) {
                        ForEach(board.items.indices, id: \.self) { other in
                            if index != other {
                                let edge = TutorBoard.Edge(from: index, to: other)
                                let linked = edges.contains(edge)
                                let label = board.items[other].label
                                Button(linked ? "Remove link to \(label)" : "To \(label)") {
                                    send(.toggleLink(edge))
                                }
                                .disabled(!linked && edges.count >= TutorBoardWork.maxLinks)
                            }
                        }
                        Button("Cancel", role: .cancel) {}
                    }
            } else if editable {
                Button { send(.select(index)) } label: { contents }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.roundedRectangle)
                    .accessibilityHint(marked ? "Removes the highlight" : "Highlights this part of the diagram")
            } else {
                contents.accessibilityElement(children: .combine)
            }
        }
        .accessibilityAddTraits(marked ? .isSelected : [])
        .accessibilityValue(cue + (outputs.isEmpty ? "" : "Leads to " + outputs.joined(separator: ", ")))
    }

    private func arrow(_ start: CGRect, _ end: CGRect, middle midY: CGFloat) -> Path {
        // Spread the arrowheads when several inputs converge on one concept.
        let origin = CGPoint(x: start.midX, y: start.maxY + labelGap)
        let dx = (start.midX - end.midX) / 2
        let tip = CGPoint(x: end.midX + min(end.width / 3, max(-end.width / 3, dx)), y: end.minY - labelGap)
        var path = Path()
        path.move(to: origin)
        // Keep the last few points vertical so the shaft stays clear of the
        // arrowhead even on a wide board with a narrow gap between rows.
        let radius = min(5, abs(origin.x - tip.x) / 2)
        if radius > 0 {
            let turn = origin.x < tip.x ? radius : -radius
            path.addLine(to: CGPoint(x: origin.x, y: midY - radius))
            path.addQuadCurve(to: CGPoint(x: origin.x + turn, y: midY), control: CGPoint(x: origin.x, y: midY))
            path.addLine(to: CGPoint(x: tip.x - turn, y: midY))
            path.addQuadCurve(to: CGPoint(x: tip.x, y: midY + radius), control: CGPoint(x: tip.x, y: midY))
        }
        path.addLine(to: tip)
        path.move(to: CGPoint(x: tip.x - 4, y: tip.y - 5))
        path.addLine(to: tip)
        path.addLine(to: CGPoint(x: tip.x + 4, y: tip.y - 5))
        return path
    }

    private func sideArrow(_ start: CGRect, _ end: CGRect, lane: Int, count: Int, leading: Bool) -> Path {
        let left = (direction == .leftToRight) == leading
        let sign: CGFloat = left ? 1 : -1
        let side = left ? start.minX : start.maxX
        let gap: CGFloat = board.connectsIdeas ? min(7, 24 / CGFloat(max(1, count - 1))) : 5
        let x = side - sign * (12 + CGFloat(lane) * gap)
        let tip = CGPoint(x: side - sign * 3, y: end.midY - 6)
        var path = Path()
        path.move(to: CGPoint(x: side, y: start.midY + 6))
        path.addLine(to: CGPoint(x: x, y: start.midY + 6))
        path.addLine(to: CGPoint(x: x, y: tip.y))
        path.addLine(to: tip)
        path.move(to: CGPoint(x: tip.x - sign * 5, y: tip.y - 4))
        path.addLine(to: tip)
        path.addLine(to: CGPoint(x: tip.x - sign * 5, y: tip.y + 4))
        return path
    }
}

private nonisolated struct TutorBoardNodeBounds: PreferenceKey {
    static var defaultValue: [Int: Anchor<CGRect>] { [:] }
    static func reduce(value: inout [Int: Anchor<CGRect>], nextValue: () -> [Int: Anchor<CGRect>]) {
        value.merge(nextValue(), uniquingKeysWith: { _, latest in latest })
    }
}
