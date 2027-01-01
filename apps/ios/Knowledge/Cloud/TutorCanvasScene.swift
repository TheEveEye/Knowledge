import ImageIO
import SwiftUI

/// The device receives only the visible, resolved revision. Model instructions,
/// hidden objects, learner ink and the editable document never enter this layer.
nonisolated struct TutorCanvasScene: Codable, Hashable, Sendable {
    enum Ink: String, Codable, Sendable {
        case primary, blue, teal, orange, red, green, brown

        var color: Color {
            switch self {
            case .primary: .primary
            case .blue: .blue
            case .teal: .teal
            case .orange: .orange
            case .red: .red
            case .green: .green
            case .brown: .brown
            }
        }
    }

    struct Shape: Codable, Hashable, Sendable {
        enum Kind: String, Codable, Sendable {
            case path, polygon, curve, ellipse, box, line, bar, arrow, ray, dashed, measure, point, angle, reference
        }
        let id: String
        let kind: Kind
        let xy: [Double]
        let ink: Ink
        let fill: Bool

        var valid: Bool {
            guard (2...128).contains(xy.count), xy.count.isMultiple(of: 2), !id.isEmpty,
                  xy.enumerated().allSatisfy({ (0...($0.offset.isMultiple(of: 2) ? 600.0 : 400.0)).contains($0.element) })
            else { return false }
            switch kind {
            case .point: return xy.count == 2
            case .curve: return xy.count == 8
            case .angle: return xy.count == 6
            case .path: return xy.count >= 4
            case .polygon: return xy.count >= 6
            case .ellipse, .box, .reference: return xy.count == 4 && xy[0] < xy[2] && xy[1] < xy[3]
            default: return xy.count == 4
            }
        }

        func point(_ i: Int) -> CGPoint { CGPoint(x: xy[2*i], y: xy[2*i+1]) }
    }

    struct Label: Codable, Hashable, Sendable {
        let id: String
        let lines: [String]
        let size, x, y, width, height: Double
        let ink: Ink
        var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
        var text: String { lines.joined(separator: " ") }
        var valid: Bool {
            (16...26).contains(size) && (1...6).contains(lines.count) && text.utf16.count <= 100 &&
                !text.isEmpty && !rect.isEmpty && TutorCanvasScene.page.contains(rect) &&
                CGFloat(lines.count) * size <= height
        }
    }

    struct Emphasis: Codable, Hashable, Sendable {
        enum Style: String, Codable, Sendable { case circle, underline, highlight }
        let id: String
        let style: Style
        let x, y, width, height: Double
        var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
    }

    static let page = CGRect(x: 0, y: 0, width: 600, height: 400)
    let id: String
    let revision: Int
    var shapes: [Shape]
    var labels: [Label]
    var emphasis: [Emphasis]
    let program: TutorCanvasProgram?
    // Derived presentation state never replaces the authored defaults on the wire.
    private(set) var displayed: [Int]?
    enum CodingKeys: String, CodingKey {
        case id, revision, shapes, labels, emphasis, program, help
    }

    func presenting(_ input: [Int]?) -> Self {
        guard let program, displayed == nil else { return self }
        let state = input.flatMap { program.accepts($0) ? $0 : nil } ?? program.initial
        let active = program.layers.filter { $0.matches(state) }
        let shown = Set(active.flatMap(\.ids))
        let hidden = Set(program.layers.flatMap(\.ids)).subtracting(shown)
        var page = self
        page.displayed = state
        page.shapes.removeAll { hidden.contains($0.id) }
        page.labels.removeAll { hidden.contains($0.id) }
        let invisibleGroups = Set(program.layers.map(\.target)).subtracting(active.map(\.target))
        page.emphasis.removeAll { hidden.contains($0.id) || invisibleGroups.contains($0.id) }
        return page
    }
    let help: String
    var needsImage: Bool { shapes.contains { $0.kind == .reference } }

    var valid: Bool {
        !id.isEmpty && revision > 0 && shapes.count <= 128 && labels.count <= 54 && emphasis.count <= 6 &&
        (program?.valid(in: self) ?? true) && (!shapes.isEmpty || !labels.isEmpty || program?.comparison != nil) &&
        shapes.allSatisfy(\.valid) && labels.allSatisfy(\.valid) &&
        shapes.filter({ $0.kind == .reference }).count <= 1 &&
        emphasis.allSatisfy { $0.width >= 0 && $0.height >= 0 && Self.page.contains($0.rect) }
    }

    var summary: String {
        func position(_ point: CGPoint) -> String {
            "(\(Int(point.x)),\(Int(point.y)))"
        }
        func target(_ id: String) -> String {
            let path = id.split(separator: ".")
            guard path.count == 3, let row = Int(path[1]), let column = Int(path[2]) else { return id }
            let position = row == 0 ? "header" : "row \(row)"
            return "\(path[0]) \(position), column \(column+1)"
        }
        var result = ["Page revision \(revision), 600 × 400 from upper left, positions only"]
        if needsImage { result.append("Course figure") }
        var seen = Set<String>()
        for shape in shapes where seen.insert(shape.id).inserted {
            let at = shape.point(0)
            let name = "\(shape.id) \(shape.ink.rawValue) \(shape.kind.rawValue)"
            if shape.kind == .angle {
                result.append("\(name) vertex \(position(at)) between \(position(shape.point(1))) and \(position(shape.point(2)))")
                continue
            }
            let last = shape.point(shape.xy.count / 2 - 1)
            let end = at == last ? "" : " to \(position(last))"
            result.append("\(name) \(position(at))\(end)")
        }
        for label in labels {
            // Text and equations can stand alone. Only attached labels
            // already have a shape or grid cell locating them on the page.
            if seen.contains(label.id) || label.id.contains(".") {
                result.append("\(target(label.id)) \(label.text)")
            } else {
                let center = CGPoint(x: label.rect.midX, y: label.rect.midY)
                result.append("\(label.id) \(label.ink.rawValue) text \(position(center)) \(label.text)")
            }
        }
        for mark in emphasis { result.append("\(mark.style.rawValue) \(target(mark.id))") }
        return result.joined(separator: " · ")
    }

    static func image(_ data: Data?) -> CGImage? {
        guard let data, data.count <= 6_000_000,
              let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) == 1,
              let type = CGImageSourceGetType(source), type as String == "public.jpeg" else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1600
        ] as CFDictionary)
    }
}

/// Reused by the live sheet, detail view, history and the control-free
/// sharing frame. All positions are in page space, even after a resize.
extension TutorSketchView {
    func paint(_ scene: TutorCanvasScene, image: CGImage?, in context: inout GraphicsContext) {
        if let program = scene.program, let chart = program.comparison {
            paintComparison(chart, values: scene.displayed ?? program.initial, in: &context)
        }
        for shape in scene.shapes where shape.kind == .reference {
            guard let image else { continue }
            let a = shape.point(0), b = shape.point(1)
            let scale = min((b.x-a.x)/CGFloat(image.width), (b.y-a.y)/CGFloat(image.height))
            let w = CGFloat(image.width)*scale, h = CGFloat(image.height)*scale
            let rect = CGRect(x: (a.x+b.x-w)/2, y: (a.y+b.y-h)/2, width: w, height: h)
            context.draw(Image(decorative: image, scale: 1), in: rect)
        }
        for shape in scene.shapes where shape.kind != .reference {
            paintShape(shape, in: &context)
        }
        for label in scene.labels {
            let rect = label.rect
            let spacing = rect.height / CGFloat(label.lines.count)
            // Stroke colors such as teal are too pale for small type on
            // paper. Keep the requested hue while adapting to the page.
            let ink = label.ink.color.mix(with: .primary, by: 0.4)
            if scene.needsImage {
                context.fill(Path(roundedRect: rect, cornerRadius: 4), with: .style(.background))
            }
            for (i, line) in label.lines.enumerated() {
                let font = Font.system(size: label.size, weight: .medium)
                var text = context.resolve(Text(verbatim: line).font(font))
                text.shading = .color(ink)
                let measure = text.measure(in: CGSize(width: 2000, height: 100))
                let scale = min(1, (rect.width-2) / max(1, measure.width), spacing / max(1, measure.height))
                var part = context
                part.translateBy(x: rect.midX, y: rect.minY + (CGFloat(i) + 0.5)*spacing)
                part.scaleBy(x: scale, y: scale)
                part.draw(text, at: .zero, anchor: .center)
            }
        }
        for focus in scene.emphasis {
            let rect = focus.rect.insetBy(dx: -8, dy: -8).intersection(TutorCanvasScene.page)
            let path: Path
            switch focus.style {
            case .underline:
                path = Path { p in
                    p.move(to: CGPoint(x: rect.minX, y: rect.maxY))
                    p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
                }
            case .circle:
                path = Path(ellipseIn: rect)
            case .highlight:
                path = Path(roundedRect: rect, cornerRadius: 7)
                context.fill(path, with: .color(.yellow.opacity(0.18)))
            }
            context.stroke(path, with: .color(.orange), style: StrokeStyle(lineWidth: 4, lineCap: .round))
        }
    }

    private func paintShape(_ shape: TutorCanvasScene.Shape, in context: inout GraphicsContext) {
        let a = shape.point(0)
        let ink = shape.ink.color
        if shape.kind == .point {
            context.fill(Path(ellipseIn: CGRect(x: a.x-6, y: a.y-6, width: 12, height: 12)), with: .color(ink))
            return
        }
        let b = shape.point(1)
        var path = Path()
        var style = StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round)
        switch shape.kind {
        case .reference, .point: return
        case .ellipse, .box:
            let rect = CGRect(x: a.x, y: a.y, width: b.x-a.x, height: b.y-a.y)
            path = shape.kind == .ellipse ? Path(ellipseIn: rect) : Path(rect)
            style.lineWidth = 2
        case .path, .polygon:
            path.addLines((0..<(shape.xy.count / 2)).map(shape.point))
            if shape.kind == .polygon { path.closeSubpath() }
        case .curve:
            path.move(to: a)
            path.addCurve(to: shape.point(3), control1: b, control2: shape.point(2))
        case .angle:
            let c = shape.point(2)
            let start = atan2(b.y-a.y, b.x-a.x), turn = atan2(c.y-a.y, c.x-a.x)-start
            let sweep = atan2(sin(turn), cos(turn))
            let radius = min(46, 0.56 * min(hypot(b.x-a.x,b.y-a.y), hypot(c.x-a.x,c.y-a.y)))
            path.addRelativeArc(center: a, radius: radius, startAngle: .radians(start), delta: .radians(sweep))
        case .line, .bar, .dashed, .arrow, .ray, .measure:
            let length = max(0.01, hypot(b.x-a.x,b.y-a.y))
            let dx = (b.x-a.x)/length, dy = (b.y-a.y)/length
            func shift(_ p: CGPoint, _ along: CGFloat, _ lateral: CGFloat) -> CGPoint {
                CGPoint(x: p.x+along*dx-lateral*dy, y: p.y+along*dy+lateral*dx)
            }
            if shape.kind == .dashed { style.dash = [8,6] }
            if shape.kind == .bar { style.lineWidth = 10 }
            if shape.kind == .measure {
                for p in [a,b] { path.addLines([shift(p,0,-8),shift(p,0,8)]) }
            }
            if shape.kind == .arrow || shape.kind == .ray {
                let n = min(17, length * 0.4)
                var tip = Path()
                tip.addLines([b, shift(b,-n,n*0.43),shift(b,-n,-n*0.43)])
                tip.closeSubpath()
                context.fill(tip, with: .color(ink))
                path.addLines([a,shift(b,-n/2,0)])
                style.lineWidth = 4
            } else {
                path.addLines([a,b])
            }
        }
        if shape.fill { context.fill(path, with: .color(ink.opacity(0.16))) }
        context.stroke(path, with: .color(ink), style: style)
    }
}
