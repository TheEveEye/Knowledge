import PencilKit
import SwiftUI

/// The caller checks sharing, the displayed sketch revision and stroke
/// freshness. Describe only what the last complete stroke encloses.
@MainActor
enum TutorNotebookInkFocus {
    static func describe(page: TutorInkPage) -> String? {
        guard !page.writing, !page.sketchHidden, page.tool == .pen,
              let diagram = page.diagram, let stroke = page.completedInk.strokes.last,
              let loop = loop(stroke, in: diagram, page: page.size(hasGraph: false)) else { return nil }

        if let scene = diagram.sketch.scene { return describe(scene, in: loop) }
        let marks = diagram.sketch.marks
        let bounds = loop.boundingBoxOfPath
        var result: String?
        for mark in marks {
            let label = mark.label
            let name: String
            switch mark.kind {
            case .measure: name = "distance"
            case .dashed: name = "dashed line"
            default: name = mark.kind.rawValue
            }

            let subject: String
            let box = label.isEmpty ? nil : labelBox(mark)
            guard label.isEmpty || box != nil else { return nil } // wrapped label
            if let box, loop.contains(CGPoint(x: box.midX, y: box.midY)) {
                // Require a margin around the type. Exclude both tiny loops
                // over letters and broad sweeps that also contain a mark.
                guard !encloses(mark, in: loop),
                      bounds.width <= max(110, box.width * 2.5), bounds.height <= 115,
                      bounds.contains(box.insetBy(dx: -3, dy: -3)),
                      loop.contains(CGPoint(x: box.minX, y: box.midY)),
                      loop.contains(CGPoint(x: box.maxX, y: box.midY)),
                      loop.contains(CGPoint(x: box.midX, y: box.minY)),
                      loop.contains(CGPoint(x: box.midX, y: box.maxY)) else { return nil }
                subject = mark.kind == .text ? "“\(label)”" : "the “\(label)” \(name) label"
            } else if encloses(mark, in: loop) {
                let headOnly = mark.kind == .arrow && !loop.contains(mark.a.position)
                if headOnly || mark.kind == .point || mark.kind == .angle {
                    guard max(bounds.width, bounds.height) <= 110 else { return nil }
                }
                subject = "the “\(label)” \(headOnly ? "arrowhead" : name)"
            } else {
                continue
            }

            // Even a precise location is ambiguous to Live if the drawing
            // repeats that label. Pass through only short, plain label text.
            guard result == nil, !label.isEmpty, label.utf16.count <= 32,
                  label.unicodeScalars.allSatisfy({ safeCharacters.contains($0) }),
                  marks.filter({ $0.label.caseInsensitiveCompare(label) == .orderedSame }).count == 1
            else { return nil }
            result = "Latest stroke surrounds \(subject)."
        }
        return result
    }

    // Use the same resolved coordinates as the renderer. Avoid guessing
    // when the learner circles several items or only part of a word.
    private static func describe(_ scene: TutorCanvasScene, in loop: CGPath) -> String? {
        let bounds = loop.boundingBoxOfPath
        var hits = [String]()
        for label in scene.labels {
            let rect = label.rect
            guard loop.contains(CGPoint(x: rect.midX, y: rect.midY)) else { continue }
            guard bounds.contains(rect), bounds.width <= max(110, rect.width * 2.5), bounds.height <= 120,
                  loop.contains(CGPoint(x: rect.minX, y: rect.midY)), loop.contains(CGPoint(x: rect.maxX, y: rect.midY)),
                  loop.contains(CGPoint(x: rect.midX, y: rect.minY)), loop.contains(CGPoint(x: rect.midX, y: rect.maxY))
            else { return nil }
            hits.append(label.text)
        }
        for item in scene.shapes where [.point, .arrow, .ray].contains(item.kind) {
            let point = item.point(item.kind == .point ? 0 : 1)
            guard loop.contains(point) else { continue }
            let labels = scene.labels.filter { $0.id == item.id }
            guard max(bounds.width, bounds.height) <= 110, labels.count == 1,
                  (0..<8).allSatisfy({ i in
                      let t = Double(i) * .pi / 4
                      return loop.contains(CGPoint(x: point.x + 8*cos(t), y: point.y + 8*sin(t)))
                  }) else { return nil }
            hits.append(labels[0].text)
        }
        guard hits.count == 1, let hit = hits.first, !hit.isEmpty, hit.utf16.count <= 32,
              hit.unicodeScalars.allSatisfy({ safeCharacters.contains($0) }),
              scene.labels.filter({ $0.text.caseInsensitiveCompare(hit) == .orderedSame }).count == 1
        else { return nil }
        return "Latest stroke surrounds the item labeled “\(hit)”."
    }

    private static let safeCharacters = CharacterSet.alphanumerics
        .union(CharacterSet(charactersIn: " .°%′″+-−±=×·÷/⁄^√∠∥⊥→"))

    // Mirror TutorSketchView's fixed drawing type and inset. A label next
    // to the page edge can be displaced from its requested anchor.
    private static func labelBox(_ mark: TutorSketch.Mark) -> CGRect? {
        let font = UIFont.systemFont(ofSize: TutorSketch.Mark.labelSize, weight: .medium)
        let size = (mark.label as NSString).size(withAttributes: [.font: font])
        guard size.width <= 580 else { return nil }
        return mark.labelFrame(size)
    }

    private static func encloses(_ mark: TutorSketch.Mark, in loop: CGPath) -> Bool {
        let a = mark.a.position
        let b = mark.b.position
        let length = mark.a.distance(to: mark.b)
        switch mark.kind {
        case .text:
            return false
        case .angle:
            // A vertex alone often means a pivot. Test the actual mark
            // drawn by TutorSketchView, including the square for 90°.
            let start = mark.a.bearing(to: mark.b)
            let (sweep, radius, square) = mark.angle
            return (0...2).allSatisfy { i in
                let t = start + sweep * Double(i) / 2
                let r = square && i == 1 ? radius * sqrt(2) : radius
                return loop.contains(CGPoint(x: a.x + r * cos(t), y: a.y + r * sin(t)))
            }
        case .point, .circle:
            let radius = mark.kind == .point ? 8 : length
            return loop.contains(a) && (0..<8).allSatisfy { i in
                let t = Double(i) * .pi / 4
                return loop.contains(CGPoint(x: a.x + radius * cos(t), y: a.y + radius * sin(t)))
            }
        case .arrow:
            // Require the complete triangular head, not just a nearby tip.
            let fraction = mark.arrowHead / length
            let x = (b.x - a.x) * fraction, y = (b.y - a.y) * fraction
            return loop.contains(b)
                && loop.contains(CGPoint(x: b.x - x + y * 0.47, y: b.y - y - x * 0.47))
                && loop.contains(CGPoint(x: b.x - x - y * 0.47, y: b.y - y + x * 0.47))
        case .line, .bar, .dashed, .measure:
            return loop.contains(a) && loop.contains(b)
                && loop.contains(CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2))
        }
    }

    private static func loop(_ stroke: PKStroke, in diagram: TutorNotebookDiagram, page: CGSize) -> CGPath? {
        let path = stroke.path
        guard stroke.mask == nil, (8...1_024).contains(path.count) else { return nil }
        let plane = TutorSketch.Plane(in: diagram.frame)
        guard plane.scale > 0 else { return nil }
        let transform = stroke.transform
        let sheet = CGRect(origin: .zero, size: page)
        let steps = min(128, max(32, path.count))
        var points = [CGPoint]()
        for index in 0...steps {
            let t = CGFloat(index * (path.count - 1)) / CGFloat(steps)
            let p = path.interpolatedLocation(at: t).applying(transform)
            guard sheet.contains(p) else { return nil }
            points.append(plane.drawingPoint(p))
        }

        let outline = CGMutablePath()
        outline.addLines(between: points)
        outline.closeSubpath()
        let box = outline.boundingBoxOfPath
        let minor = min(box.width, box.height)
        let major = max(box.width, box.height)
        let first = points[0], last = points[steps]
        guard minor >= 24, major <= 300, major <= minor * 4,
              hypot(first.x - last.x, first.y - last.y) <= minor * 0.28 else { return nil }

        // A single, roughly oval turn. Reject open strokes, backtracking,
        // figure eights and repeated laps even when the bounds look round.
        var signed: CGFloat = 0, total: CGFloat = 0, length: CGFloat = 0
        for (i, p) in points.enumerated() {
            let q = points[i == steps ? 0 : i + 1]
            let cross = (p.x - box.midX) * (q.y - box.midY) - (p.y - box.midY) * (q.x - box.midX)
            signed += cross
            total += abs(cross)
            length += hypot(q.x - p.x, q.y - p.y)
        }
        let area = abs(signed) / 2
        guard (0.50...0.90).contains(area / (box.width * box.height)),
              abs(signed) >= 0.9 * total, 4 * .pi * area >= 0.45 * length * length else { return nil }
        return outline
    }
}
