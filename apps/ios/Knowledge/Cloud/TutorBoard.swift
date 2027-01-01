import Foundation

/// The tutor's prompt stays immutable while the learner works on it.
nonisolated struct TutorBoard: Codable, Equatable, Sendable, Identifiable {
    let id: String
    let kind: String
    let title: String
    private(set) var instructions: String

    func displaying(_ question: String?) -> Self {
        guard let question, !question.isEmpty else { return self }
        var copy = self
        copy.instructions = question
        return copy
    }
    let items: [Item]
    let columns: [String]
    let rows: [[String]]
    let points: [Point]
    let edges: [Edge]
    let axes: Axes?
    // Both fields are absent on the first version of persisted boards.
    // A tutor cue belongs to the prompt, never to the learner's selection.
    private(set) var showSlopes: Bool? = nil
    private(set) var pointer: Pointer? = nil
    // Absent on older boards. Only validated, server-sampled geometry is
    // rendered. No function parser or executable content on the device.
    private(set) var drawing: Plot? = nil
    // A scaled drawing can accompany a diagram. Its text items describe
    // the figure for older clients and never imply a sequence of steps.
    private(set) var sketch: TutorSketch? = nil

    func presenting(_ work: TutorBoardWork) -> Self {
        var copy = self
        copy.sketch = sketch?.presenting(work.canvas)
        return copy
    }
    // A one-row table can carry a server-verified atom inventory. Learner
    // work contains only the coefficients, never editable formulas.
    private(set) var reaction: Reaction? = nil
    private(set) var ui: TutorActivity? = nil
    // Items contain only the lines already shown. The current decision
    // uses instructions, with its one answer stored in work.activity.
    private(set) var progression: Progression? = nil
    // Text sessions can retain drafts from earlier lines. These are never
    // inserted into the current answer or sent as a new board action.
    private(set) var stepResponses: [String: String]? = nil

    nonisolated struct Progression: Codable, Equatable, Sendable {
        let index: Int
        let count: Int
    }

    nonisolated struct Reaction: Codable, Equatable, Sendable {
        struct Element: Codable, Equatable, Sendable {
            let symbol: String
            let counts: [Int]
        }
        let formulas: [String]
        let split: Int
        let atoms: [Element]
        let limit: Int

        func coefficients(_ cells: [[String]]) -> [Int]? {
            guard (2...5).contains(formulas.count), (1..<formulas.count).contains(split),
                  (1...6).contains(atoms.count), limit == 12, cells.count == 1,
                  let row = cells.first, row.count == formulas.count,
                  atoms.allSatisfy({ $0.counts.count == formulas.count && $0.counts.allSatisfy { (0...99).contains($0) } })
            else { return nil }
            let values = row.compactMap(Int.init)
            guard values.count == formulas.count, values.allSatisfy({ (1...limit).contains($0) }) else { return nil }
            return values
        }

        func totals(_ values: [Int]) -> [(symbol: String, left: Int, right: Int)] {
            atoms.map { atom in
                let n = zip(values, atom.counts).map(*)
                return (atom.symbol, n.prefix(split).reduce(0, +), n.dropFirst(split).reduce(0, +))
            }
        }

        func inLowestTerms(_ values: [Int]) -> Bool {
            !(2...limit).contains { divisor in values.allSatisfy { $0.isMultiple(of: divisor) } }
        }

        func formulaTeX(_ formula: String) -> String {
            let plain = formula.precomposedStringWithCompatibilityMapping
            let subscripted = plain.replacingOccurrences(of: #"\d+"#, with: "_{$0}", options: .regularExpression)
            return "\\(\\mathrm{" + subscripted + "}\\)"
        }

        func equation(_ values: [Int], typeset: Bool) -> String {
            let terms = zip(values, formulas).map { count, formula in
                (count == 1 ? "" : String(count)) + (typeset ? formulaTeX(formula) : formula)
            }
            return terms.prefix(split).joined(separator: " + ") + " → " + terms.dropFirst(split).joined(separator: " + ")
        }
    }

    nonisolated struct Plot: Codable, Equatable, Sendable {
        nonisolated struct Series: Codable, Equatable, Sendable {
            let label: String
            let tangent: Bool
            let paths: [[[Double]]]
        }
        nonisolated struct Annotation: Codable, Equatable, Sendable {
            let x: Double
            let y: Double
            let text: String
        }
        let series: [Series]
        let annotations: [Annotation]
        let motion: [Motion]
        let extend: Bool
        let track: Track?

        nonisolated struct Track: Codable, Equatable, Sendable {
            enum Kind: String, Codable, Sendable { case input, secant }
            let kind: Kind
            let index: Int
            let samples: [TutorBoardWork.Position]

            func nearest(to x: Double) -> TutorBoardWork.Position? {
                guard x.isFinite else { return nil }
                return samples.min { abs($0.x - x) < abs($1.x - x) }
            }

            func accepts(_ point: TutorBoardWork.Position, on axes: Axes) -> Bool {
                guard (2...401).contains(samples.count), samples.contains(point) else { return false }
                return samples.indices.allSatisfy { i in
                    (axes.xMin...axes.xMax).contains(samples[i].x) &&
                        (axes.yMin...axes.yMax).contains(samples[i].y) &&
                        (i == 0 || samples[i - 1].x < samples[i].x)
                }
            }
        }
    }

    nonisolated enum Motion: String, Codable, Sendable {
        case fixed, vertical, horizontal, free
        var changesX: Bool { self == .free || self == .horizontal }
        var changesY: Bool { self == .free || self == .vertical }
    }

    func motion(_ index: Int) -> Motion {
        guard points.indices.contains(index), points[index].movable else { return .fixed }
        guard let drawing, drawing.motion.indices.contains(index) else { return .free }
        if drawing.track?.index == index { return .horizontal }
        return drawing.motion[index]
    }

    nonisolated struct Pointer: Codable, Equatable, Sendable {
        let kind: String
        let index: Int
    }

    var displaysSlopes: Bool { kind == "graph" && !edges.isEmpty && showSlopes != false }
    var connectsIdeas: Bool { kind == "connections" }

    func coincidentSecant(in positions: [TutorBoardWork.Position]) -> Bool {
        drawing?.track?.kind == .secant && positions.count == 2 && positions[0] == positions[1]
    }

    var visibleEdges: [Edge] {
        if sketch != nil { return [] }
        if kind == "diagram" && edges.isEmpty {
            return items.indices.dropFirst().map { .init(from: $0 - 1, to: $0) }
        }
        let count = kind == "graph" ? points.count : items.count
        return edges.filter { (0..<count).contains($0.from) && (0..<count).contains($0.to) && $0.from != $0.to }
    }

    func pointsTo(_ kind: String, _ index: Int) -> Bool {
        pointer?.kind == kind && pointer?.index == index
    }

    nonisolated struct Item: Codable, Equatable, Sendable {
        let label: String
        let detail: String
    }

    nonisolated struct Point: Codable, Equatable, Sendable {
        let label: String
        let x: Double
        let y: Double
        let movable: Bool
    }

    nonisolated struct Edge: Codable, Hashable, Sendable {
        let from: Int
        let to: Int
        var reversed: Self { .init(from: to, to: from) }

        func fits(_ board: TutorBoard) -> Bool {
            from != to && board.items.indices.contains(from) && board.items.indices.contains(to)
        }
    }

    nonisolated struct Axes: Codable, Equatable, Sendable {
        let xMin: Double
        let xMax: Double
        let yMin: Double
        let yMax: Double
        let step: Double

        func moved(_ point: TutorBoardWork.Position, by delta: TutorBoardWork.Position) -> TutorBoardWork.Position {
            func snap(_ value: Double, lower: Double, upper: Double) -> Double {
                if value >= upper { return upper }
                let offset = ((value - lower) / step).rounded() * step
                if offset <= 0 { return lower }
                let snapped = lower + offset
                // A step of 0.1 should land on a typed 0.3, not just beside it.
                // Otherwise two visually aligned points can produce a huge finite slope.
                let decimal = (snapped * 1e10).rounded() / 1e10
                let roundoff = max(abs(lower), offset).ulp * 2
                let normalized = abs(decimal - snapped) <= roundoff ? decimal : snapped
                return min(upper, max(lower, normalized))
            }
            return .init(
                x: delta.x == 0 ? point.x : snap(point.x + delta.x, lower: xMin, upper: xMax),
                y: delta.y == 0 ? point.y : snap(point.y + delta.y, lower: yMin, upper: yMax)
            )
        }
    }
}

nonisolated struct TutorBoardWork: Codable, Equatable, Sendable {
    /// Graph positions use axis units. Ink uses fractions of the drawing area from the top left.
    nonisolated struct Position: Codable, Equatable, Sendable {
        let x: Double
        let y: Double
    }

    var points: [Position]
    var cells: [[String]]
    var selected: [Int]
    var strokes: [[Position]]
    // Only a construction task has learner-authored arrows. A supplied
    // diagram keeps its original links even when every item is highlighted.
    var links: [TutorBoard.Edge]?
    var canvas: [Int]?
    var activity: TutorActivity.State?

    static let maxStrokes = 80
    static let maxSamples = 200
    static let maxCellLength = 120
    static let maxLinks = 12

    init(board: TutorBoard) {
        points = board.points.map { Position(x: $0.x, y: $0.y) }
        cells = board.rows
        selected = []
        strokes = []
        links = board.connectsIdeas ? [] : nil
        canvas = board.sketch?.scene?.program?.initial
        activity = board.ui?.empty
    }

    /// Once the stroke fills up, drop the least pronounced bend. Keeping both ends
    /// and sharp corners preserves the shape even during a long uninterrupted line.
    static func append(_ sample: Position, to stroke: inout [Position]) {
        guard stroke.last != sample else { return }
        if stroke.count >= maxSamples {
            var leastArea = Double.infinity
            var remove = 1
            for index in 1..<(stroke.count - 1) {
                let a = stroke[index - 1], b = stroke[index], c = stroke[index + 1]
                let area = abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
                if area < leastArea {
                    leastArea = area
                    remove = index
                }
            }
            stroke.remove(at: remove)
        }
        stroke.append(sample)
    }
}
