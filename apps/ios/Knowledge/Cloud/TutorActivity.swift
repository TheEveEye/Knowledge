import Foundation

/// The service describes controls and fixed inventory. Only instance IDs,
/// links and input values make the return trip as learner work.
nonisolated struct TutorActivity: Codable, Equatable, Sendable {
    struct Piece: Codable, Equatable, Sendable {
        let label: String
        let count: Int
    }

    struct Group: Codable, Equatable, Sendable {
        let label: String
        let capacity: Int
    }

    struct Field: Codable, Equatable, Sendable {
        enum Kind: String, Codable, Sendable { case choice, number, text }
        let kind: Kind
        let label: String
        let options: [String]
        let min: Int
        let max: Int

        func accepts(_ value: String) -> Bool {
            guard !value.isEmpty else { return true }
            switch kind {
            case .choice: return options.contains(value)
            case .number:
                guard let number = Int(value), String(number) == value else { return false }
                return number >= min && number <= max
            case .text: return value.unicodeScalars.count <= TutorBoardWork.maxCellLength && !value.contains("\0")
            }
        }
    }

    enum Layout: String, Codable, Sendable { case list, cluster, sequence }
    enum Links: String, Codable, Sendable { case none, directed, undirected }
    let layout: Layout
    let links: Links
    let groups: [Group]
    let pieces: [Piece]
    let fields: [Field]
    let workspace: PracticeWorkspace?

    /// Inventory index is stable even when two instances look identical.
    var inventory: [String] {
        pieces.flatMap { Array(repeating: $0.label, count: Swift.max(0, Swift.min(24, $0.count))) }
    }

    var empty: State {
        State(groups: groups.map { _ in [] }, links: [], fields: fields.map { _ in "" },
              answers: workspace?.fields.map { _ in [] })
    }

    func copyNumber(_ id: Int) -> Int? {
        let names = inventory
        guard links != .none, names.indices.contains(id), names.count(where: { $0 == names[id] }) > 1 else { return nil }
        // Literal labels such as “A #1” reserve that name in the link menu.
        var number = 0
        for label in names[...id] where label == names[id] {
            repeat { number += 1 } while names.contains("\(label) #\(number)")
        }
        return number
    }

    func name(_ id: Int) -> String {
        inventory[id] + (copyNumber(id).map { " #\($0)" } ?? "")
    }

    struct State: Codable, Equatable, Sendable {
        var groups: [[Int]]
        var links: [TutorBoard.Edge]
        var fields: [String]
        var answers: PracticeDraft?

        var wire: CloudJSON {
            var value: [String: CloudJSON] = [
                "groups": .array(groups.map { .array($0.map { .number($0) }) }),
                "links": .array(links.map { .object(["from": .number($0.from), "to": .number($0.to)]) }),
                "fields": .array(fields.map(CloudJSON.string))
            ]
            if let answers { value["answers"] = .array(answers.map { .array($0.map(CloudJSON.string)) }) }
            return .object(value)
        }

        func fits(_ ui: TutorActivity) -> Bool {
            if let workspace = ui.workspace {
                guard ui.layout == .list, ui.links == .none, ui.groups.isEmpty, ui.pieces.isEmpty, ui.fields.isEmpty,
                      groups.isEmpty, links.isEmpty, fields.isEmpty, let answers else { return false }
                return workspace.fits(answers)
            }
            guard answers == nil else { return false }
            guard ui.pieces.count <= 12, ui.groups.count <= 8, ui.fields.count <= 4,
                  ui.groups.isEmpty == ui.pieces.isEmpty, !ui.groups.isEmpty || !ui.fields.isEmpty,
                  ui.pieces.allSatisfy({ (1...24).contains($0.count) }),
                  ui.groups.allSatisfy({ (1...24).contains($0.capacity) }),
                  groups.count == ui.groups.count, fields.count == ui.fields.count,
                  links.count <= 32, ui.links != .none || links.isEmpty,
                  Set(links).count == links.count, ui.inventory.count <= 24 else { return false }
            let indices = ui.inventory.indices
            var seen = Set<Int>()
            for (i, group) in groups.enumerated() {
                guard group.count <= ui.groups[i].capacity else { return false }
                for id in group where !indices.contains(id) || !seen.insert(id).inserted { return false }
            }
            for link in links {
                guard link.from != link.to, groups.contains(where: { $0.contains(link.from) && $0.contains(link.to) }),
                      ui.links != .undirected || !links.contains(link.reversed) else { return false }
            }
            return fields.indices.allSatisfy { i in
                let f = ui.fields[i]
                return (f.kind != .number || f.min >= -999 && f.max <= 999 && f.min < f.max) &&
                    (f.kind != .choice || (2...6).contains(f.options.count)) && f.accepts(fields[i])
            }
        }

        func remaining(in ui: TutorActivity) -> [Int] {
            let taken = Set(groups.joined())
            return ui.inventory.indices.filter { !taken.contains($0) }
        }

        /// A cluster has no insertion order. Show the hub of a star in
        /// the middle. Other arrangements can use a perimeter to keep
        /// edges from passing through an unrelated central symbol.
        func clusterOrder(_ members: [Int]) -> (ids: [Int], hasHub: Bool) {
            let ids = members.sorted()
            guard ids.count >= 3 else { return (ids, false) }
            var adjacent = [Int: Set<Int>]()
            for link in links where ids.contains(link.from) && ids.contains(link.to) {
                adjacent[link.from, default: []].insert(link.to)
                adjacent[link.to, default: []].insert(link.from)
            }
            let sorted = ids.sorted { a, b in
                let left = adjacent[a]?.count ?? 0, right = adjacent[b]?.count ?? 0
                return left == right ? a < b : left > right
            }
            guard let center = sorted.first else { return (ids, false) }
            let degree = adjacent[center]?.count ?? 0
            // Until the learner draws a link, no relationship is implied.
            if degree < 2 { return (ids, false) }
            let outer = ids.filter { $0 != center }
            if outer.contains(where: { id in adjacent[id]?.contains(where: { $0 != center }) == true }) {
                // Follow known neighbors around rings and chains. No
                // extra links or changes to the learner's state.
                var unused = Set(ids)
                var ordered = [Int]()
                while let id = ordered.last.flatMap({ adjacent[$0]?.intersection(unused).min() }) ??
                    unused.min(by: { a, b in
                        let da = adjacent[a]?.count ?? 0, db = adjacent[b]?.count ?? 0
                        return da == db ? a < b : da < db
                    }) {
                    ordered.append(id)
                    unused.remove(id)
                }
                return (ordered, false)
            }
            return ([center] + outer, true)
        }

        mutating func move(_ id: Int, to destination: Int?) {
            for i in groups.indices { groups[i].removeAll { $0 == id } }
            links.removeAll { $0.from == id || $0.to == id }
            if let destination { groups[destination].append(id) }
        }

        /// A copy is atomic. It consumes only unused instances of the
        /// same types and rebinds internal links to their new endpoints.
        func duplicating(_ source: Int, in ui: TutorActivity) -> Self? {
            let members = groups[source]
            guard !members.isEmpty, let target = groups.indices.first(where: {
                groups[$0].isEmpty && ui.groups[$0].capacity >= members.count
            }) else { return nil }
            let names = ui.inventory
            var available = remaining(in: ui)
            var next = self
            var copies: [Int: Int] = [:]
            for id in members {
                guard let i = available.firstIndex(where: { names[$0] == names[id] }) else { return nil }
                let copy = available.remove(at: i)
                copies[id] = copy
                next.groups[target].append(copy)
            }
            for link in links {
                if let from = copies[link.from], let to = copies[link.to] {
                    next.links.append(.init(from: from, to: to))
                }
            }
            return next.fits(ui) ? next : nil
        }

        func summary(_ ui: TutorActivity, since prior: Self?) -> String {
            guard fits(ui), prior != self else { return "" }
            if let workspace = ui.workspace, let answers {
                var lines: [String] = []
                if prior == nil, let data = try? JSONEncoder().encode(workspace) {
                    lines.append(String(decoding: data, as: UTF8.self))
                }
                for (i, field) in workspace.fields.enumerated() where answers[i] != prior?.answers?[i] {
                    lines.append(field.label + ": " + field.describe(answers[i], figure: workspace.figure))
                }
                return lines.joined(separator: "\n")
            }
            let names = ui.inventory
            var lines: [String] = []
            if !ui.groups.isEmpty {
                if prior == nil {
                    lines.append("\(ui.layout.rawValue), links \(ui.links.rawValue).")
                }
                for (i, ids) in groups.enumerated() {
                    let members = ids.map(ui.name).joined(separator: ui.layout == .sequence ? " → " : ", ")
                    let counts = ui.pieces.compactMap { p -> String? in
                        let count = ids.count { names[$0] == p.label }
                        return count > 0 ? "\(p.label) × \(count)" : nil
                    }
                    let detail = ui.layout == .cluster && !ids.isEmpty && ui.links != .none
                        ? " [\(counts.joined(separator: ", "))]" : ""
                    let capacity = prior == nil ? " (capacity \(ui.groups[i].capacity))" : ""
                    lines.append(ui.groups[i].label + capacity + ": " + (members.isEmpty ? "empty" : members + detail))
                }
                let available = remaining(in: ui)
                let counts = ui.pieces.map { p in "\(p.label) × \(available.count { names[$0] == p.label })" }
                lines.append("Remaining: " + counts.joined(separator: ", "))
                if ui.links != .none {
                    let edges = links.map { ui.name($0.from) + (ui.links == .directed ? " → " : " ↔ ") + ui.name($0.to) }
                    lines.append("Links: " + (edges.isEmpty ? "none" : edges.joined(separator: ", ")))
                }
            }
            for (i, field) in ui.fields.enumerated() {
                let options = prior != nil ? "" : field.kind == .number ? "\(field.min)…\(field.max)" : field.options.joined(separator: " / ")
                lines.append(field.label + (options.isEmpty ? "" : " (\(options))") + ": " + (fields[i].isEmpty ? "unanswered" : fields[i]))
            }
            return lines.joined(separator: "\n")
        }
    }
}
