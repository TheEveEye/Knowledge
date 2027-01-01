import Foundation

// The plot overlay stores points as fractions of the axes. Keep raw
// supporting ink local. Match the Pi's sampling rules for primary plots:
// never bridge strokes or pick one of several different crossings.
extension TutorBoardWork {
    nonisolated func inkReadings(on board: TutorBoard) -> CloudJSON? {
        guard board.kind == "graph", let axes = board.axes, (1...8).contains(strokes.count) else { return nil }
        let marks = strokes.flatMap { $0 }
        guard marks.count >= 5, let left = marks.map(\.x).min(), let right = marks.map(\.x).max(),
              right - left >= 0.1, let low = marks.max(by: { $0.y < $1.y }),
              let high = marks.min(by: { $0.y < $1.y }) else { return nil }
        let dx = axes.xMax - axes.xMin, dy = axes.yMax - axes.yMin
        guard dx > 0, dy > 0 else { return nil }
        func x(_ u: Double) -> Double { axes.xMin + dx * u }
        func y(_ v: Double) -> Double { axes.yMax - dy * v }
        func rounded(_ number: Double) -> Double {
            guard number.isFinite, abs(number) > 1e-10 else { return 0 }
            let factor = pow(10, 3 - floor(log10(abs(number))))
            return (number * factor).rounded() / factor
        }
        func point(_ px: Double, _ py: Double) -> CloudJSON {
            .array([.number(min(axes.xMax, max(axes.xMin, rounded(px)))),
                    .number(min(axes.yMax, max(axes.yMin, rounded(py))))])
        }
        func sample(_ input: Double) -> CloudJSON? {
            let u = (input - axes.xMin) / dx
            var hits = [Double]()
            for stroke in strokes {
                for (a, b) in zip(stroke, stroke.dropFirst()) where u >= min(a.x,b.x) && u <= max(a.x,b.x) {
                    if a.x == b.x { hits.append(contentsOf: [a.y,b.y]) }
                    else { hits.append(a.y + (b.y - a.y) * (u - a.x) / (b.x - a.x)) }
                }
            }
            guard let bottom = hits.max(), let top = hits.min(), bottom - top <= 0.025 else { return nil }
            return point(input, y(hits.reduce(0,+) / Double(hits.count)))
        }
        var result: [String: CloudJSON] = [:]
        var samples = [(Double, CloudJSON)]()
        if board.drawing?.extend == true, board.drawing?.track == nil, board.edges.count == 1,
           let edge = board.edges.first, points.indices.contains(edge.from), points.indices.contains(edge.to),
           axes.yMin <= 0, axes.yMax >= 0 {
            let a = points[edge.from], b = points[edge.to]
            if a.y != b.y && a.x != b.x {
                let zero = a.x - a.y * (b.x - a.x) / (b.y - a.y)
                for divisor in [4.0,6,8,12] {
                    let d = dx / divisor
                    guard let l = sample(zero - d), let r = sample(zero + d) else { continue }
                    result["visibleLineZero"] = .number(zero)
                    result["equalOffsets"] = .array([l, r])
                    samples = [(zero - d,l),(zero + d,r)]
                    break
                }
            }
        }
        for i in 0...6 {
            let input = x(left + (right - left) * Double(i) / 6)
            if let value = sample(input), !samples.contains(where: { rounded($0.0) == rounded(input) }) {
                samples.append((input,value))
            }
        }
        guard samples.count >= 3 else { return nil }
        result["inkLow"] = point(x(low.x), y(low.y))
        result["inkHigh"] = point(x(high.x), y(high.y))
        result["approximateXY"] = .array(samples.sorted { $0.0 < $1.0 }.map { $0.1 })
        return .object(result)
    }
}

extension TutorBoard.Progression {
    // Keep this cue independent of untrusted board and learner text.
    nonisolated var liveGuidance: String {
        let current = "Step \(index) of \(count). "
        guard index < count else {
            return current + "Last line. Connect their result to the original task once resolved."
        }
        return current + "Leave the next operation to them unless already resolved. To advance, say “Let me add the next step” alone and await display confirmation."
    }
}

/// A new representation needs enough context to refer to its contents even
/// with video off. Subsequent edits compare with what was actually sent.
nonisolated struct TutorLiveBoard {
    let id: String
    let points: [TutorBoardWork.Position]
    let cells: [[String]]
    let selected: [Int]
    let links: [TutorBoard.Edge]?
    let activity: TutorActivity.State?
    let canvas: [Int]?
    let strokeCount: Int
    private let pointer: TutorBoard.Pointer?
    private let instructionActive: Bool
    private let currentTask: String?
    private let progression: TutorBoard.Progression?

    init(board: TutorBoard, work: TutorBoardWork, instructionActive: Bool = true, currentTask: String? = nil) {
        id = board.id
        self.instructionActive = instructionActive
        self.currentTask = currentTask
        points = work.points
        cells = work.cells
        selected = work.selected
        links = work.links
        activity = work.activity
        canvas = work.canvas
        strokeCount = work.strokes.count
        pointer = board.pointer
        progression = board.progression
    }

    func summary(board: TutorBoard, since last: Self?) -> String {
        let prior = last?.id == id && last?.progression == progression ? last : nil
        var lines: [String] = []
        func pointValue(_ p: TutorBoardWork.Position) -> String { "(\(p.x), \(p.y))" }
        func itemName(_ index: Int) -> String {
            guard board.items.indices.contains(index) else { return "item \(index + 1)" }
            let kind = switch board.kind {
            case "passage": "line"
            case "equation", "steps": progression == nil ? "step" : "line"
            case "diagram", "connections": "idea"
            default: "item"
            }
            return "\(kind) \(index + 1) “\(board.items[index].label)”"
        }
        if let program = board.sketch?.scene?.program, let canvas, canvas != prior?.canvas {
            lines.append("Drawing controls · " + program.summary(canvas))
        }
        if prior == nil {
            lines.append("\(board.kind) · \(board.title)")
            if progression == nil {
                // On reconnect or retransmission the saved board can
                // predate several spoken variations. Live already knows
                // its own questions, so a change alone emits no edit.
                if instructionActive { lines.append(currentTask ?? board.instructions) }
                if let sketch = board.sketch?.presenting(canvas) {
                    lines.append("Tutor drawing · \(sketch.summary)")
                } else {
                    for (index, item) in board.items.enumerated() {
                        lines.append("\(index + 1). \(item.label) \(item.detail)")
                    }
                }
            }
            if !board.columns.isEmpty { lines.append(board.columns.joined(separator: " | ")) }
            if let axes = board.axes {
                lines.append("x \(axes.xMin)…\(axes.xMax), y \(axes.yMin)…\(axes.yMax), step \(axes.step)")
                // Only report labels that actually exist. Unknown quantities
                // stay for the learner to calculate.
                if let drawing = board.drawing {
                    for series in drawing.series { lines.append(series.label) }
                    for a in drawing.annotations { lines.append("\(a.text) at (\(a.x), \(a.y))") }
                    if drawing.extend { lines.append("Connected pairs extend as full lines.") }
                }
            }
            if !board.visibleEdges.isEmpty && board.drawing?.track?.kind != .secant {
                let graph = board.kind == "graph"
                lines.append((graph ? "Segments " : "Links ") + board.visibleEdges.map { edge in
                    graph ? "\(board.points[edge.from].label)–\(board.points[edge.to].label)" :
                        "\(edge.from + 1)→\(edge.to + 1)"
                }.joined(separator: ", "))
            }
        }
        if !instructionActive && prior?.instructionActive != false {
            lines.append("The original board question is no longer active. Follow the newest lesson response.")
        } else if instructionActive && prior?.instructionActive == false && progression == nil {
            lines.append(currentTask ?? board.instructions)
        }
        if pointer != prior?.pointer {
            if let pointer {
                let target: String
                switch pointer.kind {
                case "item": target = itemName(pointer.index)
                case "point" where board.points.indices.contains(pointer.index):
                    target = "point " + board.points[pointer.index].label
                default: target = "row \(pointer.index + 1)"
                }
                lines.append("Tutor points to \(target). This is a tutor cue.")
            } else {
                lines.append("Tutor pointer cleared.")
            }
        }
        for (index, p) in points.enumerated() where board.points.indices.contains(index) {
            let point = board.points[index]
            if let prior, prior.points.indices.contains(index) {
                guard prior.points[index] != p else { continue }
                lines.append("Moved \(point.label) from \(pointValue(prior.points[index])) to \(pointValue(p)).")
            } else {
                let original = TutorBoardWork.Position(x: point.x, y: point.y)
                let initial = original == p ? "" : " · originally \(pointValue(original))"
                let motion = board.drawing?.track?.index == index ? "along curve" : board.motion(index).rawValue
                lines.append("\(point.label) = \(pointValue(p)) motion \(motion)\(initial)")
            }
        }
        if let track = board.drawing?.track, points.indices.contains(track.index), points != prior?.points {
            let p = points[track.index]
            if track.kind == .secant {
                let h = p.x - points[0].x
                let distance = TutorGraphNumber.label(h, locale: .current)
                lines.append(h == 0 ? "h = 0. A and B coincide. No secant or slope is shown."
                             : "h = \(distance). A stays fixed. B moves along the curve. The line through them is a secant.")
            } else {
                lines.append("The x slider moves the point along the curve. The displayed y is computed.")
            }
        }
        if board.displaysSlopes && !board.coincidentSecant(in: points) && points != prior?.points {
            for edge in board.visibleEdges {
                if let prior, prior.points.indices.contains(edge.from), prior.points.indices.contains(edge.to),
                   prior.points[edge.from] == points[edge.from], prior.points[edge.to] == points[edge.to] { continue }
                let slope = TutorGraphNumber.slope(edge, in: points, locale: .current)
                let name = "\(board.points[edge.from].label)–\(board.points[edge.to].label)"
                if let prior, !board.coincidentSecant(in: prior.points) {
                    let before = TutorGraphNumber.slope(edge, in: prior.points, locale: .current)
                    lines.append("\(name) displayed slope: \(before) → \(slope).")
                } else {
                    lines.append("\(name) displayed slope: \(slope).")
                }
            }
        }
        if progression == nil, let ui = board.ui, let activity, activity != prior?.activity {
            lines.append(activity.summary(ui, since: prior?.activity))
        }
        if let reaction = board.reaction, let values = reaction.coefficients(cells), cells != prior?.cells {
            let totals = reaction.totals(values)
            let counts = totals.map { "\($0.symbol) \($0.left) vs \($0.right)" }.joined(separator: ", ")
            lines.append("Coefficient steppers · " + reaction.equation(values, typeset: false))
            lines.append("Displayed atom counts, reactants vs products · " + counts)
            if totals.allSatisfy({ $0.left == $0.right }) {
                lines.append(reaction.inLowestTerms(values) ? "Counts match in lowest terms." : "Counts match. A common factor remains.")
            }
        }
        for (index, row) in cells.enumerated() {
            if let prior, prior.cells.indices.contains(index), prior.cells[index].count == row.count {
                for column in row.indices where board.columns.indices.contains(column) && row[column] != prior.cells[index][column] {
                    let old = prior.cells[index][column]
                    lines.append("Row \(index + 1) · \(board.columns[column]) changed from “\(old)” to “\(row[column])”.")
                }
            } else {
                lines.append("Row \(index + 1) · " + row.map { $0.isEmpty ? "(blank)" : $0 }.joined(separator: " | "))
            }
        }
        if board.connectsIdeas, let links, links != prior?.links {
            let earlier = prior?.links ?? []
            if prior == nil { lines.append("Learner builds arrows. Tap the starting idea and choose a destination.") }
            for edge in earlier where !links.contains(edge) && edge.fits(board) {
                lines.append("Removed \(itemName(edge.from)) → \(itemName(edge.to)).")
            }
            for edge in links where !earlier.contains(edge) && edge.fits(board) {
                lines.append("Learner linked \(itemName(edge.from)) → \(itemName(edge.to)).")
            }
            if links.isEmpty { lines.append("No arrows.") }
        } else if board.sketch == nil && !board.connectsIdeas && !board.items.isEmpty && selected != prior?.selected {
            // A new tap can point to just one line while the learner keeps
            // earlier highlights. Do not present every line as a new choice.
            if let prior {
                for index in prior.selected where !selected.contains(index) {
                    lines.append("Learner removed highlight from \(itemName(index)).")
                }
                for index in selected where !prior.selected.contains(index) && board.items.indices.contains(index) {
                    let detail = board.items[index].detail
                    lines.append("Learner highlighted \(itemName(index))" + (detail.isEmpty ? "." : " · \(detail)"))
                }
            }
            let marks = selected.map { String($0 + 1) }.joined(separator: ", ")
            lines.append(selected.isEmpty ? "No learner highlights." : "Current learner highlights: \(marks).")
        }
        if strokeCount != prior?.strokeCount, strokeCount > 0 || (prior?.strokeCount ?? 0) > 0 {
            lines.append(strokeCount > 0
                ? "Ink strokes \(strokeCount). The count says nothing about the shape. Discard old measurements. Wait quietly for a fresh frame or coordinates."
                : "Ink cleared. Ignore old drawings and measurements.")
        }
        if let progression, !lines.isEmpty || activity != prior?.activity || instructionActive != prior?.instructionActive {
            // Repeat the current line on edits so the learner's entry stays
            // in context. The earlier lines were sent when this board appeared.
            for (index, item) in board.items.enumerated() where prior == nil || index + 1 == progression.index {
                let detail = item.detail.isEmpty ? "" : " · \(item.detail.debugDescription)"
                lines.append("Shown line \(index + 1) · \(item.label.debugDescription)\(detail)")
            }
            if instructionActive {
                lines.append("Current decision \(progression.index) of \(progression.count) · \(board.instructions.debugDescription)")
            }
            if let label = board.ui?.fields.first?.label, let entry = activity?.fields.first {
                let value = entry.isEmpty ? "blank" : entry.debugDescription
                lines.append("Learner entry for \(label.debugDescription) · \(value)")
            }
        }
        return lines.joined(separator: "\n")
    }
}
