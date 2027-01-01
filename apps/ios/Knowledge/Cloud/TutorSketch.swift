import SwiftUI

/// The same 600 × 400 drawing sits underneath the learner's ink on the
/// page and in the control-free frame sent to Live. Axes start at top left.
nonisolated struct TutorSketch: Codable, Hashable, Sendable {
    /// Keep the authored coordinates independent of the window, the
    /// notebook sheet and any writing space around a phone illustration.
    struct Plane {
        static let size = CGSize(width: 600, height: 400)
        static let bleed: CGFloat = 12
        static let paddedSize = CGSize(width: size.width + 2 * bleed, height: size.height + 2 * bleed)
        let scale: CGFloat
        let origin: CGPoint

        init(in frame: CGRect) {
            scale = min(frame.width / Self.size.width, frame.height / Self.size.height)
            origin = CGPoint(x: frame.midX - Self.size.width * scale / 2,
                             y: frame.midY - Self.size.height * scale / 2)
        }

        func drawingPoint(_ p: CGPoint) -> CGPoint {
            CGPoint(x: (p.x - origin.x) / scale, y: (p.y - origin.y) / scale)
        }
    }

    struct Point: Codable, Hashable, Sendable {
        let x, y: Double
        var position: CGPoint { CGPoint(x: x, y: y) }
        var inBounds: Bool { (0...600).contains(x) && (0...400).contains(y) }
        func distance(to p: Self) -> Double { hypot(p.x - x, p.y - y) }
        func bearing(to p: Self) -> Double { atan2(p.y - y, p.x - x) }
    }

    struct Mark: Codable, Hashable, Sendable {
        enum Kind: String, Codable, Sendable {
            case line, bar, arrow, measure, angle, point, circle, dashed, text
        }

        let kind: Kind
        let a, b, c: Point
        let label: String
        let at: Point

        // Drawing and notebook focus must agree even at the edge of the
        // paper, where a centred label would be clipped.
        static let labelSize: CGFloat = 24
        func labelFrame(_ size: CGSize) -> CGRect {
            CGRect(x: min(590 - size.width, max(10, at.x - size.width / 2)),
                   y: min(390 - size.height, max(10, at.y - size.height / 2)),
                   width: size.width, height: size.height)
        }

        var angle: (sweep: Double, radius: Double, square: Bool) {
            let turn = a.bearing(to: c) - a.bearing(to: b)
            let sweep = atan2(sin(turn), cos(turn))
            let radius = min(0.6 * min(a.distance(to: b), a.distance(to: c)), max(36, min(70, 36 / abs(sweep))))
            let square = abs(abs(sweep) - .pi / 2) < 0.001
            return (sweep, square ? radius * 0.68 : radius, square)
        }

        var arrowHead: Double { min(19, a.distance(to: b) * 0.45) }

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
    let baseID: String?
    private(set) var scene: TutorCanvasScene?
    func presenting(_ input: [Int]?) -> Self {
        var copy = self
        copy.scene = scene?.presenting(input)
        return copy
    }
    let referenceImage: Data?
    // Decoded once for all display sizes, video, and page thumbnails.
    let raster: CGImage?
    enum CodingKeys: CodingKey { case marks, baseID, scene, referenceImage }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.marks == rhs.marks && lhs.baseID == rhs.baseID && lhs.scene == rhs.scene && lhs.referenceImage == rhs.referenceImage
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(marks)
        hasher.combine(scene)
    }

    // Both adding a guide and returning to the drawing it came from
    // preserve every coordinate of the original marks.
    func sharesBase(with other: Self) -> Bool {
        if let id = scene?.id ?? baseID, id == (other.scene?.id ?? other.baseID) { return true }
        return !marks.isEmpty && !other.marks.isEmpty &&
            (marks.starts(with: other.marks) || other.marks.starts(with: marks))
    }

    var summary: String {
        if let scene { return scene.summary }
        // Avoid listing every unlabelled guide and endpoint alongside the
        // geometry they annotate. Keep them if they are the diagram itself.
        let content = marks.filter { !$0.label.isEmpty || ($0.kind != .dashed && $0.kind != .point) }
        return (content.isEmpty ? marks : content).map(\.description).joined(separator: ", ")
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        marks = try values.decode([Mark].self, forKey: .marks)
        baseID = try values.decodeIfPresent(String.self, forKey: .baseID)
        scene = try values.decodeIfPresent(TutorCanvasScene.self, forKey: .scene)
        referenceImage = try values.decodeIfPresent(Data.self, forKey: .referenceImage)
        raster = TutorCanvasScene.image(referenceImage)
        let valid = if let scene {
            marks.isEmpty && scene.valid && scene.needsImage == (raster != nil) && scene.needsImage == (referenceImage != nil)
        } else {
            referenceImage == nil && (1...32).contains(marks.count) && marks.contains(where: { $0.kind != .text }) && marks.allSatisfy(\.valid)
        }
        guard valid else {
            throw DecodingError.dataCorruptedError(forKey: .marks, in: values, debugDescription: "Invalid notebook drawing")
        }
    }
}

extension EnvironmentValues {
    @Entry var tutorFigureDescription: String = ""
}

struct TutorSketchView: View {
    let sketch: TutorSketch
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.tutorFigureDescription) private var description

    private var accessibleDescription: String {
        let title = description.isEmpty ? sketch.summary : description
        guard let scene = sketch.scene, let program = scene.program else { return title }
        return title + ". " + program.summary(scene.displayed ?? program.initial)
    }

    var body: some View {
        // The centre of an endpoint may be exactly on the page boundary.
        // Give the Canvas room for its stroke without moving the coordinate
        // system under existing ink.
        GeometryReader { area in
            let plane = TutorSketch.Plane(in: CGRect(origin: .zero, size: area.size))
            let bleed = TutorSketch.Plane.bleed * plane.scale
            Canvas { context, _ in
                guard plane.scale > 0 else { return }
                context.translateBy(x: plane.origin.x + bleed, y: plane.origin.y + bleed)
                context.scaleBy(x: plane.scale, y: plane.scale)
                if let scene = sketch.scene { paint(scene.presenting(nil), image: sketch.raster, in: &context) }
                for mark in sketch.marks { draw(mark, in: &context) }
                for mark in sketch.marks where !mark.label.isEmpty { label(mark, in: &context) }
            }
            .padding(-bleed)
            if let scene = sketch.scene, let program = scene.program {
                let active = program.layers.filter { $0.trace && $0.matches(scene.displayed ?? program.initial) }
                let traces = Set(active.flatMap(\.ids))
                ForEach(scene.shapes.filter { traces.contains($0.id) }, id: \.id) { shape in
                    TutorCanvasTrace(shape: shape)
                }
            }
        }
        .aspectRatio(TutorSketch.Plane.size, contentMode: .fit)
        .environment(\.layoutDirection, .leftToRight)
        .contentShape(.accessibility, .rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Diagram")
        .accessibilityValue(Text(verbatim: FormulaSpeech.readable(accessibleDescription)))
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
            let head = mark.arrowHead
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
            let (sweep, radius, square) = mark.angle
            style.lineWidth = 2.5
            if square {
                let side = sweep < 0 ? -radius : radius
                path.addLines([offset(a, along: radius), offset(a, along: radius, normal: side), offset(a, normal: side)])
            } else {
                path.addRelativeArc(center: a, radius: radius, startAngle: .radians(direction), delta: .radians(sweep))
            }
        }
        context.stroke(path, with: .color(color), style: style)
    }

    private func label(_ mark: TutorSketch.Mark, in context: inout GraphicsContext) {
        // Labels are part of the drawing. Keep them anchored under the ink
        // as the page scales. The board's descriptive text scales separately.
        let text = context.resolve(Text(verbatim: mark.label).font(.system(size: TutorSketch.Mark.labelSize, weight: .medium)))
        let size = text.measure(in: CGSize(width: 580, height: 380))
        let rect = mark.labelFrame(size)
        // Break a dimension line behind its text while keeping the end ticks.
        context.fill(Path(rect.insetBy(dx: -4, dy: -1)), with: .style(.background))
        context.draw(text, in: rect)
    }
}
