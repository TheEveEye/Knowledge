import SwiftUI

/// The same 600 × 400 drawing sits underneath the learner's ink on the
/// page and in the control-free frame sent to Live. Axes start at top left.
nonisolated struct TutorSketch: Codable, Equatable, Sendable {
    struct Point: Codable, Equatable, Sendable {
        let x, y: Double
        var position: CGPoint { CGPoint(x: x, y: y) }
        var inBounds: Bool { (0...600).contains(x) && (0...400).contains(y) }
        func distance(to p: Self) -> Double { hypot(p.x - x, p.y - y) }
        func bearing(to p: Self) -> Double { atan2(p.y - y, p.x - x) }
    }

    struct Mark: Codable, Equatable, Sendable {
        enum Kind: String, Codable, Sendable {
            case line, bar, arrow, measure, angle, point, circle, dashed, text
        }

        let kind: Kind
        let a, b, c: Point
        let label: String
        let at: Point

        var valid: Bool {
            guard a.inBounds, b.inBounds, c.inBounds, at.inBounds, label.utf16.count <= 40,
                  label.trimmingCharacters(in: .whitespacesAndNewlines) == label,
                  !label.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }),
                  !label.contains(where: { "<>\\".contains($0) }),
                  !label.localizedCaseInsensitiveContains("http://"), !label.localizedCaseInsensitiveContains("https://"),
                  label.isEmpty || ((15...585).contains(at.x) && (15...385).contains(at.y)) else { return false }
            let length = a.distance(to: b)
            switch kind {
            case .text: return !label.isEmpty
            case .point: return true
            case .circle: return length >= 6 && length <= min(a.x, 600 - a.x, a.y, 400 - a.y)
            case .angle:
                let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
                return length >= 24 && a.distance(to: c) >= 24 && abs(area) >= 0.001
            case .arrow: return length >= 22
            default: return length >= 6
            }
        }

        /// Describe the drawn marks without deducing any unlabelled quantity.
        var description: String {
            let name: String
            switch kind {
            case .arrow:
                let vertical = b.y < a.y ? "up" : "down"
                let horizontal = b.x < a.x ? "left" : "right"
                name = "arrow " + (a.x == b.x ? vertical : a.y == b.y ? horizontal : vertical + " and " + horizontal)
            case .bar: name = (a.x == b.x ? "vertical" : a.y == b.y ? "horizontal" : "sloping") + " bar"
            case .dashed: name = "dashed line"
            case .measure: name = "distance"
            case .text: return label
            default: name = kind.rawValue
            }
            return label.isEmpty ? name : "\(name) \(label)"
        }
    }

    let marks: [Mark]

    // Both adding a guide and returning to the drawing it came from
    // preserve every coordinate of the original marks.
    func sharesBase(with other: Self) -> Bool {
        !marks.isEmpty && !other.marks.isEmpty &&
            (marks.starts(with: other.marks) || other.marks.starts(with: marks))
    }

    var summary: String {
        // Avoid listing every unlabelled guide and endpoint alongside the
        // geometry they annotate. Keep them if they are the diagram itself.
        let content = marks.filter { !$0.label.isEmpty || ($0.kind != .dashed && $0.kind != .point) }
        return (content.isEmpty ? marks : content).map(\.description).joined(separator: ", ")
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        marks = try values.decode([Mark].self, forKey: .marks)
        guard (1...32).contains(marks.count), marks.contains(where: { $0.kind != .text }), marks.allSatisfy(\.valid) else {
            throw DecodingError.dataCorruptedError(forKey: .marks, in: values, debugDescription: "Invalid notebook drawing")
        }
    }
}

struct TutorSketchView: View {
    let sketch: TutorSketch
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 600, size.height / 400)
            guard scale > 0 else { return }
            context.translateBy(x: (size.width - 600 * scale) / 2, y: (size.height - 400 * scale) / 2)
            context.scaleBy(x: scale, y: scale)
            for mark in sketch.marks { draw(mark, in: &context) }
            for mark in sketch.marks where !mark.label.isEmpty { label(mark, in: &context) }
        }
        .aspectRatio(1.5, contentMode: .fit)
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Diagram")
        .accessibilityValue(Text(verbatim: sketch.summary))
        .accessibilityAddTraits(.isImage)
        .allowsHitTesting(false)
    }

    private func draw(_ mark: TutorSketch.Mark, in context: inout GraphicsContext) {
        let a = mark.a.position
        let b = mark.b.position
        let direction = mark.a.bearing(to: mark.b)
        let length = mark.a.distance(to: mark.b)
        // The perpendicular uses the very same endpoints as the shaft.
        func offset(_ p: CGPoint, along: Double = 0, normal: Double = 0) -> CGPoint {
            CGPoint(x: p.x + along * cos(direction) - normal * sin(direction),
                    y: p.y + along * sin(direction) + normal * cos(direction))
        }
        func disk(_ radius: Double) -> Path {
            Path(ellipseIn: CGRect(x: a.x - radius, y: a.y - radius, width: radius * 2, height: radius * 2))
        }
        var path = Path()
        var style = StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round)
        var color = Color.primary
        switch mark.kind {
        case .text: return
        case .point:
            context.fill(disk(11), with: .style(.background))
            context.fill(disk(8), with: .color(.primary))
            return
        case .line, .bar, .dashed:
            path.addLines([a, b])
            if mark.kind == .bar { style.lineWidth = 11 }
            if mark.kind == .dashed {
                style.lineWidth = 2.25
                style.dash = [8, 7]
                if contrast != .increased { color = .primary.opacity(0.74) }
            }
        case .circle:
            path = disk(length)
        case .arrow:
            let head = min(19, length * 0.45)
            let base = offset(b, along: -head)
            style.lineWidth = 4
            color = .blue
            path.addLines([a, base])
            var tip = Path()
            tip.addLines([b, offset(base, normal: head * 0.47), offset(base, normal: -head * 0.47)])
            tip.closeSubpath()
            // A vector can lie on its own bar. Separate it even in greyscale.
            context.stroke(path, with: .style(.background), lineWidth: 8)
            context.stroke(tip, with: .style(.background), style: StrokeStyle(lineWidth: 4, lineJoin: .round))
            context.fill(tip, with: .color(color))
        case .measure:
            style.lineWidth = 2.25
            path.addLines([a, b])
            for endpoint in [a, b] {
                path.move(to: offset(endpoint, normal: -8))
                path.addLine(to: offset(endpoint, normal: 8))
            }
        case .angle:
            let turn = mark.a.bearing(to: mark.c) - direction
            let sweep = atan2(sin(turn), cos(turn))
            // Keep the arc legible where the rays nearly coincide.
            let radius = min(0.6 * min(length, mark.a.distance(to: mark.c)), max(36, min(70, 36 / abs(sweep))))
            style.lineWidth = 2.5
            if abs(abs(sweep) - .pi / 2) < 0.001 {
                let edge = radius * 0.68
                let side = sweep < 0 ? -edge : edge
                path.addLines([offset(a, along: edge), offset(a, along: edge, normal: side), offset(a, normal: side)])
            } else {
                path.addRelativeArc(center: a, radius: radius, startAngle: .radians(direction), delta: .radians(sweep))
            }
        }
        context.stroke(path, with: .color(color), style: style)
    }

    private func label(_ mark: TutorSketch.Mark, in context: inout GraphicsContext) {
        // Labels are part of the drawing. Keep them anchored under the ink
        // as the page scales. The board's descriptive text scales separately.
        let text = context.resolve(Text(verbatim: mark.label).font(.system(size: 24, weight: .medium)))
        let size = text.measure(in: CGSize(width: 580, height: 380))
        let rect = CGRect(x: min(590 - size.width, max(10, mark.at.x - size.width / 2)),
                          y: min(390 - size.height, max(10, mark.at.y - size.height / 2)),
                          width: size.width, height: size.height)
        // Break a dimension line behind its text while keeping the end ticks.
        context.fill(Path(rect.insetBy(dx: -4, dy: -1)), with: .style(.background))
        context.draw(text, in: rect)
    }
}
