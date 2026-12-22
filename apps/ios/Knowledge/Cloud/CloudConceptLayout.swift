import CoreGraphics
import Foundation

/// A stable coordinate space for a single subject revision. Build it on the
/// graph's background task, independently of zoom, selection and study data.
nonisolated struct CloudConceptLayout: Sendable {
    struct Link: Sendable {
        let from: Int
        let to: Int
        let inferred: Bool
    }

    let ids: [UUID]
    let titles: [String]
    let index: [UUID: Int]
    let neighbors: [[Int]]
    let links: [Link]
    let points: [CGPoint]
    let bounds: CGRect

    init(concepts: [CloudEntity], branches: [UUID: [CloudConceptGraph.Branch]], topics: [UUID: String]) throws {
        // The most connected concepts get first choice of space and labels.
        // A stable sort preserves the library's alphabetical tie breaker.
        let ordered = concepts.sorted { (branches[$0.id]?.count ?? 0) > (branches[$1.id]?.count ?? 0) }
        let ids = ordered.map(\.id)
        let index = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0) })
        var neighbors = [[Int]](repeating: [], count: ids.count)
        var links: [Link] = []
        for (i, id) in ids.enumerated() {
            try Task.checkCancellation()
            for branch in branches[id] ?? [] where !branch.incoming {
                guard let j = index[branch.neighbor.id] else { continue }
                links.append(Link(from: i, to: j, inferred: branch.inferred))
                neighbors[i].append(j)
                neighbors[j].append(i)
            }
        }
        // Multiple statements between two concepts share one physical spring.
        // Keep the directed statements themselves intact for drawing and detail.
        neighbors = neighbors.map { Set($0).sorted() }
        self.ids = ids
        self.titles = ordered.map(\.title)
        self.index = index
        self.neighbors = neighbors
        self.links = links
        (points, bounds) = try Self.place(neighbors, topics: ids.map { topics[$0] })
    }

    private struct Component: Sendable {
        let members: [Int]
        let frame: CGRect
    }

    private static func place(_ neighbors: [[Int]], topics: [String?]) throws -> ([CGPoint], CGRect) {
        var points = [CGPoint](repeating: .zero, count: neighbors.count)
        var shifts = points
        var seen = [Bool](repeating: false, count: neighbors.count)
        var components: [Component] = []
        var isolated: [String: [Int]] = [:]
        for start in neighbors.indices where !seen[start] {
            try Task.checkCancellation()
            if neighbors[start].isEmpty {
                isolated[topics[start] ?? "", default: []].append(start)
                continue
            }
            var group = [start]
            seen[start] = true
            var cursor = 0
            while cursor < group.count {
                let i = group[cursor]
                for j in neighbors[i] where !seen[j] {
                    seen[j] = true
                    group.append(j)
                }
                // Seed a compact spiral in breadth-first order. No random
                // jitter, so returning from a session keeps landmarks in place.
                let radius = sqrt(CGFloat(cursor)) * 0.89
                let angle = radius * 4 + CGFloat(start) * 2.4
                points[i] = CGPoint(x: radius * cos(angle), y: radius * sin(angle))
                cursor += 1
            }
            if group.count > 1 {
                try relax(group, neighbors: neighbors, points: &points, shifts: &shifts)
            }
            var frame = CGRect.null
            for i in group {
                frame = frame.union(CGRect(x: points[i].x - 1, y: points[i].y - 1, width: 2, height: 2))
            }
            components.append(Component(members: group, frame: frame))
        }

        // Keep isolated concepts from a common topic near each other without
        // inventing relationships. Bound the group width on large subjects.
        for key in isolated.keys.sorted() {
            let members = isolated[key] ?? []
            for start in stride(from: 0, to: members.count, by: 24) {
                let group = Array(members[start..<min(start + 24, members.count)])
                var frame = CGRect.null
                for (n, i) in group.enumerated() {
                    let r = sqrt(CGFloat(n)) * 1.05
                    let angle = CGFloat(n) * 2.4 + CGFloat(group[0])
                    points[i] = CGPoint(x: r * cos(angle), y: r * sin(angle))
                    frame = frame.union(CGRect(x: points[i].x - 1, y: points[i].y - 1, width: 2, height: 2))
                }
                components.append(Component(members: group, frame: frame))
            }
        }

        // Place each component on the lowest stretch of free columns. A
        // single tall network no longer leaves a whole row of empty space.
        let area = components.reduce(CGFloat.zero) { $0 + $1.frame.width * $1.frame.height }
        let width = max(sqrt(area * 0.66), components.map(\.frame.width).max() ?? 0)
        let lanes = max(1, Int(ceil(width)))
        var floor = [CGFloat](repeating: 0, count: lanes)
        var bounds = CGRect.null
        for component in components.sorted(by: { $0.frame.height > $1.frame.height }) {
            try Task.checkCancellation()
            let frame = component.frame
            let span = max(1, Int(ceil(frame.width)))
            var column = 0, level = CGFloat.infinity
            for x in 0...(lanes - span) {
                let y = floor[x..<(x + span)].max() ?? 0
                if y < level { column = x; level = y }
                if level == 0 { break }
            }
            let origin = CGPoint(x: CGFloat(column) + (CGFloat(span) - frame.width) / 2, y: level)
            for x in column..<(column + span) { floor[x] = level + frame.height }
            for i in component.members {
                points[i].x += origin.x - frame.minX
                points[i].y += origin.y - frame.minY
            }
            bounds = bounds.union(CGRect(origin: origin, size: frame.size))
        }
        return (points, bounds)
    }

    private struct Cell: Hashable, Sendable {
        let x: Int
        let y: Int
    }

    /// Short-range repulsion uses a spatial grid rather than comparing every
    /// pair in the subject. Attraction only follows actual saved relationships.
    private static func relax(_ group: [Int], neighbors: [[Int]], points: inout [CGPoint],
                              shifts: inout [CGPoint]) throws {
        let reach: CGFloat = 3
        let steps = min(72, 18 + group.count)
        var grid: [Cell: [Int]] = [:]
        for step in 0..<steps {
            try Task.checkCancellation()
            grid.removeAll(keepingCapacity: true)
            for i in group {
                let p = points[i]
                let x = Int(floor(p.x / reach)), y = Int(floor(p.y / reach))
                shifts[i] = .zero
                for dx in -1...1 {
                    for dy in -1...1 {
                        guard let nearby = grid[Cell(x: x + dx, y: y + dy)] else { continue }
                        for j in nearby {
                            let vx = p.x - points[j].x, vy = p.y - points[j].y
                            let distance = hypot(vx, vy)
                            guard distance < reach else { continue }
                            let weight = 1 - distance / reach
                            let push = 0.65 * weight * weight / max(distance, 0.001)
                            shifts[i].x += vx * push
                            shifts[i].y += vy * push
                            shifts[j].x -= vx * push
                            shifts[j].y -= vy * push
                        }
                    }
                }
                grid[Cell(x: x, y: y), default: []].append(i)
                for j in neighbors[i] {
                    let vx = p.x - points[j].x, vy = p.y - points[j].y
                    let distance = hypot(vx, vy)
                    let pull = 0.32 * (distance - 1.5) / max(distance, 0.001)
                        / sqrt(CGFloat(neighbors[i].count))
                    shifts[i].x -= vx * pull
                    shifts[i].y -= vy * pull
                }
            }
            let limit = 0.55 * CGFloat(steps - step) / CGFloat(steps)
            for i in group {
                let shift = shifts[i]
                let factor = min(1, limit / max(0.001, hypot(shift.x, shift.y)))
                points[i].x += shift.x * factor
                points[i].y += shift.y * factor
            }
        }
    }
}
