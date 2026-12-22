import SwiftUI

enum TutorMapMark {
    case checked, conversation

    // Keep at least four distinct dashes around even the smallest node.
    // The full ring is reserved for a deliberate, independent check.
    func stroke(radius: CGFloat) -> StrokeStyle {
        let width: CGFloat = radius < 6 ? 1.5 : 2
        if self == .checked { return StrokeStyle(lineWidth: width) }
        let half = CGFloat.pi * radius
        let dash = half / max(4, (half / 4).rounded())
        return StrokeStyle(lineWidth: width, dash: [dash, dash])
    }
}

/// All nodes share one coordinate space, including when a concept is selected.
/// Gestures move the viewport without rebuilding the network or reading scores.
struct CloudConceptDiagram: View {
    let layout: CloudConceptLayout
    let colors: [Color?]
    let demonstrated: Set<UUID>
    let conversational: Set<UUID>
    let prerequisites: Set<UUID>
    let selectedID: UUID?
    let focusRequest: Int
    let select: (UUID?) -> Void
    let browse: () -> Void

    private typealias Movement = SimultaneousGesture<MagnifyGesture, DragGesture>
    @State private var camera: Camera?
    @GestureState private var movement: Movement.Value? = nil
    @ScaledMetric(relativeTo: .caption) private var captionSize: CGFloat = 12

    private var selected: Int? { selectedID.flatMap { layout.index[$0] } }

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let base = Camera(bounds: layout.bounds, size: size, center: camera?.center, scale: camera?.scale)
            let live = base.applying(movement)
            let points = layout.points.map { live.project($0) }
            let radius = min(10, max(2.6, live.scale * 0.31))
            ZStack(alignment: .topLeading) {
                Canvas { context, _ in
                    draw(&context, points: points, radius: radius, size: size)
                }
                .contentShape(.rect)
                .onTapGesture { location in
                    var nearest: Int?
                    var distance: CGFloat = 22
                    for (i, point) in points.enumerated() {
                        let d = hypot(location.x - point.x, location.y - point.y)
                        if d < distance {
                            nearest = i
                            distance = d
                        }
                    }
                    if let nearest { select(layout.ids[nearest]) }
                }
                ForEach(labels(points: points, radius: radius, size: size)) { label in
                    Button { select(layout.ids[label.id]) } label: {
                        HStack(spacing: 3) {
                            if prerequisites.contains(layout.ids[label.id]) {
                                Image(systemName: "key.fill")
                            }
                            Text(layout.titles[label.id])
                        }
                        .font(.caption.weight(label.id == selected ? .bold : .regular))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .frame(width: label.frame.width, height: label.frame.height)
                        .background(.background.opacity(0.94))
                    }
                    .buttonStyle(.plain)
                    .position(x: label.frame.midX, y: label.frame.midY)
                }
            }
            .clipped()
            .simultaneousGesture(
                MagnifyGesture().simultaneously(with: DragGesture())
                    .updating($movement) { value, state, _ in state = value }
                    .onEnded { camera = base.applying($0) }
            )
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Concept map")
            .accessibilityValue(mapDescription)
            .accessibilityHint("Browse the list to select a concept and explore its connections.")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { browse() }
            .onChange(of: focusRequest, initial: true) { _, _ in
                if let selected {
                    camera = Camera(bounds: layout.bounds, size: size, center: layout.points[selected],
                                    scale: max(62, base.scale, base.fit * 1.25))
                } else {
                    camera = nil
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .bottomBar) {
                    Button("Zoom out", systemImage: "minus.magnifyingglass") { camera = base.moved(zoom: 0.67) }
                        .disabled(base.scale <= base.fit)
                    Button("Zoom in", systemImage: "plus.magnifyingglass") { camera = base.moved(zoom: 1.5) }
                        .disabled(base.scale >= base.maximum)
                }
                ToolbarSpacer(.flexible, placement: .bottomBar)
                ToolbarItem(placement: .bottomBar) {
                    Button("Show all", systemImage: "viewfinder") {
                        camera = nil
                        select(nil)
                    }
                    .labelStyle(.titleAndIcon)
                }
            }
        }
    }

    private var mapDescription: String {
        func concepts(_ count: Int) -> String { count == 1 ? "1 concept" : "\(count) concepts" }
        let connections = layout.links.count == 1 ? "1 connection" : "\(layout.links.count) connections"
        var summary = "\(concepts(layout.ids.count)), \(connections)"
        if !demonstrated.isEmpty { summary += ", independent checks in \(concepts(demonstrated.count))" }
        if !conversational.isEmpty { summary += ", unassisted discussion in \(concepts(conversational.count))" }
        if !prerequisites.isEmpty {
            let count = prerequisites.count == 1 ? "1 prerequisite" : "\(prerequisites.count) prerequisites"
            summary += ", \(count) for the selected concept’s goals"
        }
        return summary
    }

    private struct Camera {
        let bounds: CGRect
        let size: CGSize
        let center: CGPoint
        let scale: CGFloat
        let fit: CGFloat
        let maximum: CGFloat

        init(bounds: CGRect, size: CGSize, center: CGPoint?, scale: CGFloat?) {
            self.bounds = bounds
            self.size = size
            let fit = max(0.01, min((size.width - 16) / bounds.width, (size.height - 16) / bounds.height))
            self.fit = fit
            maximum = max(fit * 2, 180)
            self.scale = min(maximum, max(fit, scale ?? fit))
            if let center, self.scale > fit {
                self.center = CGPoint(x: min(bounds.maxX, max(bounds.minX, center.x)),
                                      y: min(bounds.maxY, max(bounds.minY, center.y)))
            } else {
                self.center = CGPoint(x: bounds.midX, y: bounds.midY)
            }
        }

        func applying(_ movement: Movement.Value?) -> Camera {
            guard let movement else { return self }
            if let pinch = movement.first {
                return moved(zoom: pinch.magnification, anchor: pinch.startAnchor)
            }
            return moved(by: movement.second?.translation ?? .zero)
        }

        func moved(by drag: CGSize = .zero, zoom: CGFloat = 1, anchor: UnitPoint = .center) -> Camera {
            let next = min(maximum, max(fit, scale * zoom))
            let delta = 1 / scale - 1 / next
            let x = center.x - drag.width / next + (anchor.x - 0.5) * size.width * delta
            let y = center.y - drag.height / next + (anchor.y - 0.5) * size.height * delta
            return Camera(bounds: bounds, size: size, center: CGPoint(x: x, y: y), scale: next)
        }

        func project(_ point: CGPoint) -> CGPoint {
            CGPoint(x: (point.x - center.x) * scale + size.width * 0.5,
                    y: (point.y - center.y) * scale + size.height * 0.5)
        }
    }

    private func draw(_ context: inout GraphicsContext, points: [CGPoint], radius: CGFloat, size: CGSize) {
        let selected = self.selected
        let screen = CGRect(origin: .zero, size: size).insetBy(dx: -20, dy: -20)
        var saved = Path(), inferred = Path(), highlighted = Path(), predicted = Path()
        for link in layout.links {
            let start = points[link.from], end = points[link.to]
            guard max(start.x, end.x) >= screen.minX, min(start.x, end.x) <= screen.maxX,
                  max(start.y, end.y) >= screen.minY, min(start.y, end.y) <= screen.maxY else { continue }
            let active = link.from == selected || link.to == selected
            if active {
                if link.inferred {
                    arrow(&predicted, start, end, radius)
                } else {
                    arrow(&highlighted, start, end, radius)
                }
            } else if link.inferred {
                inferred.move(to: start)
                inferred.addLine(to: end)
            } else {
                saved.move(to: start)
                saved.addLine(to: end)
            }
        }
        let line = Color.primary.opacity(selected == nil ? 0.23 : 0.14)
        context.stroke(saved, with: .color(line), lineWidth: 1)
        context.stroke(inferred, with: .color(line), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        context.stroke(highlighted, with: .color(.primary), lineWidth: 1.5)
        context.stroke(predicted, with: .color(.primary), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
        let background = Color(uiColor: .systemBackground)
        let near = selected.map { Set(layout.neighbors[$0] + [$0]) }
        for (i, point) in points.enumerated() where screen.contains(point) {
            let rect = CGRect(x: point.x - radius, y: point.y - radius, width: radius * 2, height: radius * 2)
            let dot = Path(ellipseIn: rect)
            context.opacity = 1
            context.fill(dot, with: .color(background))
            context.opacity = near?.contains(i) == false && !prerequisites.contains(layout.ids[i]) ? 0.4 : 1
            if let color = colors[i] { context.fill(dot, with: .color(color)) }
            context.stroke(dot, with: .color(.primary.opacity(colors[i] == nil ? 0.55 : 0.25)),
                           lineWidth: colors[i] == nil ? 1.2 : 0.6)
            let id = layout.ids[i]
            if demonstrated.contains(id) || conversational.contains(id) {
                let mark: TutorMapMark = demonstrated.contains(id) ? .checked : .conversation
                context.stroke(Path(ellipseIn: rect.insetBy(dx: -2.5, dy: -2.5)), with: .color(.accentColor),
                               style: mark.stroke(radius: radius + 2.5))
            }
            if selected == i {
                context.stroke(Path(ellipseIn: rect.insetBy(dx: -5.5, dy: -5.5)), with: .color(.primary), lineWidth: 2)
            }
        }
    }

    private func arrow(_ path: inout Path, _ start: CGPoint, _ end: CGPoint, _ radius: CGFloat) {
        path.move(to: start)
        path.addLine(to: end)
        let length = hypot(end.x - start.x, end.y - start.y)
        guard length > 2 * radius + 16 else { return }
        let x = (end.x - start.x) / length, y = (end.y - start.y) / length
        let tip = CGPoint(x: end.x - (radius + 6) * x, y: end.y - (radius + 6) * y)
        path.move(to: CGPoint(x: tip.x - 6 * x + 3 * y, y: tip.y - 6 * y - 3 * x))
        path.addLine(to: tip)
        path.addLine(to: CGPoint(x: tip.x - 6 * x - 3 * y, y: tip.y - 6 * y + 3 * x))
    }

    private struct Caption: Identifiable {
        let id: Int
        let frame: CGRect
    }

    /// Only mount labels that fit, prioritizing the focus and its neighbors.
    /// At overview scale the dots and edges always win over an extra caption.
    private func labels(points: [CGPoint], radius: CGFloat, size: CGSize) -> [Caption] {
        let visible = CGRect(origin: .zero, size: size)
        let selected = self.selected
        let required = prerequisites.compactMap { layout.index[$0] }.sorted()
        let first = selected.map { focus in
            [focus] + required + layout.neighbors[focus].filter { !prerequisites.contains(layout.ids[$0]) }
        } ?? []
        let preferred = Set(first)
        let onScreen = points.indices.filter { visible.contains(points[$0]) }
        let local = first.filter { visible.contains(points[$0]) }
        let order: [Int]
        let marksVisible = !demonstrated.isEmpty || !conversational.isEmpty
        if selected == nil, marksVisible {
            let marked = { (i: Int) in demonstrated.contains(layout.ids[i]) || conversational.contains(layout.ids[i]) }
            order = onScreen.filter(marked) + onScreen.filter { !marked($0) }
        } else {
            order = local.count > 1 ? local : local + onScreen.filter { !preferred.contains($0) }
        }
        let font = UIFont.systemFont(ofSize: captionSize)
        let height = ceil(font.lineHeight) + 4
        // Restrict collision checks to nearby rows, even at whole-subject scale.
        let rowHeight = height + 2 * radius
        let rows = Dictionary(grouping: onScreen) { Int(points[$0].y / rowHeight) }
        var result: [Caption] = []
        for i in order.prefix(90) {
            let measured = (layout.titles[i] as NSString).size(withAttributes: [.font: font])
            let keyWidth = prerequisites.contains(layout.ids[i]) ? ceil(captionSize * 1.5) + 3 : 0
            let width = min(size.width * 0.55, ceil(measured.width * (selected == i ? 1.12 : 1)) + 8 + keyWidth)
            let p = points[i]
            let gap = radius + (selected == i ? 8 : marksVisible ? 5 : 3)
            let x = max(0, min(p.x - width / 2, size.width - width))
            var origins = [
                CGPoint(x: x, y: p.y + gap), CGPoint(x: x, y: p.y - gap - height),
                CGPoint(x: p.x + gap, y: p.y - height / 2), CGPoint(x: p.x - gap - width, y: p.y - height / 2)
            ]
            // A long title can collide at its far end even when one side
            // of a marked point is clear. Keep the point under its label.
            if selected == i || demonstrated.contains(layout.ids[i]) || conversational.contains(layout.ids[i]) {
                for shift in [-0.36, 0.36] {
                    let shifted = max(0, min(x + width * shift, size.width - width))
                    guard shifted <= p.x && p.x <= shifted + width else { continue }
                    origins.append(CGPoint(x: shifted, y: p.y + gap))
                    origins.append(CGPoint(x: shifted, y: p.y - gap - height))
                }
            }
            for origin in origins {
                let frame = CGRect(origin: origin, size: CGSize(width: width, height: height))
                guard visible.contains(frame), !result.contains(where: { $0.frame.intersects(frame) }) else { continue }
                let margin = radius + (marksVisible ? 4 : 0)
                let exclusion = frame.insetBy(dx: -margin, dy: -margin)
                let bands = Int(exclusion.minY / rowHeight)...Int(exclusion.maxY / rowHeight)
                guard !bands.contains(where: { row in
                    rows[row]?.contains(where: { exclusion.contains(points[$0]) }) == true
                }) else { continue }
                result.append(Caption(id: i, frame: frame))
                break
            }
            if result.count == 28 { break }
        }
        return result
    }
}
