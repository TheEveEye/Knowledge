import Foundation

nonisolated struct PracticeScope: Hashable, Sendable {
    let subjectID: UUID
    var topicID: UUID?
    var conceptID: UUID?

    var fields: [String: CloudJSON] {
        var result: [String: CloudJSON] = [:]
        if let topicID { result["topicID"] = .string(topicID.uuidString.lowercased()) }
        if let conceptID { result["conceptID"] = .string(conceptID.uuidString.lowercased()) }
        return result
    }
}

nonisolated struct PracticeTarget: Sendable {
    let scope: PracticeScope
    let objectiveID: String
    let objectiveVersion: String
    var lessonID: UUID?
    var previousID: UUID?
    var criterionID: String?
    var revisitAt: String?

    var fields: [String: CloudJSON] {
        var result = scope.fields
        result["objectiveID"] = .string(objectiveID)
        result["objectiveVersion"] = .string(objectiveVersion)
        if let lessonID { result["lessonID"] = .string(lessonID.uuidString.lowercased()) }
        if let previousID { result["previousID"] = .string(previousID.uuidString.lowercased()) }
        if let criterionID { result["criterionID"] = .string(criterionID) }
        if let revisitAt { result["revisitAt"] = .string(revisitAt) }
        return result
    }
}

nonisolated enum PracticeFormat: String, CaseIterable, Identifiable {
    case automatic, compare, graph, function, passage, model, table, order, write
    var id: Self { self }

    var title: String {
        switch self {
        case .automatic: "Let Tutor choose"
        case .compare: "Compare choices"
        case .graph: "Graph"
        case .function: "Function graph"
        case .passage: "Passage and evidence"
        case .model: "Interactive model"
        case .table: "Data table"
        case .order: "Arrange in order"
        case .write: "Written response"
        }
    }

    var icon: String {
        switch self {
        case .automatic: "graduationcap"
        case .compare: "rectangle.split.2x1"
        case .graph: "chart.xyaxis.line"
        case .function: "function"
        case .passage: "text.quote"
        case .model: "cube"
        case .table: "tablecells"
        case .order: "list.number"
        case .write: "pencil"
        }
    }
}

nonisolated struct PracticeCatalog: Decodable, Sendable {
    struct Goal: Decodable, Identifiable, Sendable {
        let objectiveID, objectiveVersion, title, dimension: String
        let conceptID: UUID
        var id: String { objectiveID }
        func target(in scope: PracticeScope) -> PracticeTarget {
            PracticeTarget(scope: scope, objectiveID: objectiveID, objectiveVersion: objectiveVersion)
        }
    }
    struct Resume: Decodable, Sendable {
        let id: UUID
        let title, status: String
    }
    let goals: [Goal]
    let pendingConceptIDs: [UUID]
    let resume: Resume?
}

typealias PracticeDraft = [[String]]

nonisolated struct PracticeWorkspace: Codable, Equatable, Sendable {
    struct Axis: Codable, Hashable, Sendable {
        let label: String
        let min, max: Double
    }
    struct Point: Codable, Hashable, Sendable {
        let x, y: Double
        let label: String
    }
    struct ModelGroup: Codable, Equatable, Sendable {
        let label: String
        let tokens: [String]
        let count: Int
    }
    struct Figure: Codable, Equatable, Sendable {
        enum Kind: String, Codable { case graph, table, model }
        let kind: Kind
        let x, y: Axis?
        let style: String?
        let curves: [StudyFunction]?
        let interaction: FunctionInteraction?
        let coefficient: Int?
        let points: [Point]?
        let columns: [String]?
        let rows: [[String]]?
        let groups: [ModelGroup]?

        var observations: [String] {
            switch kind {
            case .graph:
                guard let x, let y, let points else { return [] }
                return points.map { point in
                    let a = point.x.formatted(.number.precision(.fractionLength(0...8)))
                    let b = point.y.formatted(.number.precision(.fractionLength(0...8)))
                    return [point.label, x.label + " " + a, y.label + " " + b]
                        .filter { !$0.isEmpty }.joined(separator: " · ")
                }
            case .table:
                guard let columns, let rows else { return [] }
                return rows.map { row in zip(columns, row).map { $0 + " " + $1 }.joined(separator: " · ") }
            case .model: return []
            }
        }
    }
    struct Excerpt: Codable, Equatable, Sendable {
        let label, quote: String
    }
    struct Field: Codable, Equatable, Sendable {
        enum Kind: String, Codable { case choice, select, number, count, scale, text, order, passage, point }
        let kind: Kind
        let label: String
        let unit: String?
        let min, max, step, xStep, yStep: Double?
        let options, items, tokens: [String]?
        let passage: String?
        let excerpts: [Excerpt]?

        func ready(_ values: [String]) -> Bool {
            guard let first = values.first else { return false }
            switch kind {
            case .number:
                guard first.count <= 30, first.allSatisfy({ "0123456789.+-".contains($0) }),
                      let number = Double(first), number.isFinite else { return false }
                return abs(number) <= 1e9
            case .order: return values.count == items?.count
            case .point: return values.count == 2
            case .text: return !first.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            default: return !first.isEmpty
            }
        }

        func describe(_ values: [String], figure: Figure? = nil) -> String {
            guard let first = values.first, !first.isEmpty else { return "—" }
            switch kind {
            case .choice:
                guard let i = Int(first), let options, options.indices.contains(i) else { return "—" }
                return options[i]
            case .select:
                guard let i = Int(first), let rows = figure?.observations, rows.indices.contains(i) else { return "—" }
                return rows[i]
            case .passage:
                guard let i = Int(first), let excerpts, excerpts.indices.contains(i) else { return "—" }
                return "“\(excerpts[i].quote)”"
            case .order:
                guard let items else { return "—" }
                return values.compactMap { Int($0) }.filter { items.indices.contains($0) }
                    .map { items[$0] }.joined(separator: " → ")
            case .point: return "(" + values.joined(separator: ", ") + ")"
            case .number, .scale:
                // Preserve digits, including trailing zeros and significant
                // figures, exactly as they were submitted.
                let amount = first.replacingOccurrences(of: ".", with: Locale.current.decimalSeparator ?? ".")
                if let unit, !unit.isEmpty { return amount + " " + unit }
                return amount
            default: return first
            }
        }
    }
    let scenario: String?
    let prompt: String
    let figure: Figure?
    let fields: [Field]

    var checkTitle: String {
        if fields.contains(where: { $0.kind == .passage }) { return "Compare readings" }
        if figure != nil || fields.contains(where: { [.count, .number, .order, .scale].contains($0.kind) }) { return "Check work" }
        return "Check answer"
    }

    func ready(_ draft: PracticeDraft) -> Bool {
        fits(draft) && zip(fields, draft).allSatisfy { $0.ready($1) }
    }

    // Both a recovered local edit and a remote board must fit a bounded
    // control before SwiftUI uses its indices, counts or slider domains.
    func fits(_ draft: PracticeDraft) -> Bool {
        guard (1...5).contains(fields.count), draft.count == fields.count else { return false }
        if let figure {
            switch figure.kind {
            case .graph:
                guard let x = figure.x, let y = figure.y,
                      [x, y].allSatisfy({ $0.min >= -1e9 && $0.max <= 1e9 && $0.max - $0.min >= 1e-7 }),
                      let points = figure.points, points.count <= 16,
                      figure.style == "function" ? validFunctions(figure) : !points.isEmpty,
                      points.allSatisfy({ (x.min...x.max).contains($0.x) && (y.min...y.max).contains($0.y) })
                else { return false }
            case .table:
                guard let columns = figure.columns, (2...4).contains(columns.count),
                      let rows = figure.rows, (1...8).contains(rows.count),
                      rows.allSatisfy({ $0.count == columns.count }) else { return false }
            case .model:
                guard let groups = figure.groups, (1...4).contains(groups.count),
                      groups.allSatisfy({ (1...12).contains($0.count) && (1...6).contains($0.tokens.count) })
                else { return false }
            }
        }
        for (f, values) in zip(fields, draft) {
            guard values.count <= 7, values.allSatisfy({ $0.utf16.count <= 4000 && !$0.contains("\0") }) else { return false }
            if f.kind != .order && f.kind != .point && values.count > 1 { return false }
            switch f.kind {
            case .select:
                let count = figure?.points?.count ?? figure?.rows?.count ?? 0
                guard (2...16).contains(count) else { return false }
                if let first = values.first, !(0..<count).contains(Int(first) ?? -1) { return false }
            case .choice, .passage:
                let count = f.kind == .choice ? f.options?.count : f.excerpts?.count
                guard let count, (2...8).contains(count) else { return false }
                if let first = values.first, !(0..<count).contains(Int(first) ?? -1) { return false }
            case .number:
                if let first = values.first, first.utf16.count > 80 { return false }
            case .order:
                guard let items = f.items, (2...7).contains(items.count), values.isEmpty ||
                        (values.count == items.count && Set(values) == Set(items.indices.map(String.init))) else { return false }
            case .count:
                guard let max = f.max, (1...24).contains(max), max.rounded() == max, (f.tokens?.count ?? 0) <= 6 else { return false }
                if let first = values.first, !(0...Int(max)).contains(Int(first) ?? -1) { return false }
            case .scale:
                guard Self.fitsGrid(f.min, f.max, f.step, values.first) else { return false }
            case .point:
                guard values.isEmpty || values.count == 2, figure?.kind == .graph,
                      Self.fitsGrid(figure?.x?.min, figure?.x?.max, f.xStep, values.first),
                      Self.fitsGrid(figure?.y?.min, figure?.y?.max, f.yStep, values.last) else { return false }
            case .text: break
            }
        }
        return true
    }

    private static func fitsGrid(_ min: Double?, _ max: Double?, _ step: Double?, _ value: String?) -> Bool {
        guard let min, let max, let step, step >= 0.000001, min < max else { return false }
        let steps = (max - min) / step
        guard (1...1000).contains(steps.rounded()), abs(steps.rounded() - steps) < 1e-6 else { return false }
        guard let value else { return true }
        guard let number = Double(value), (min...max).contains(number) else { return false }
        let tick = (number - min) / step
        return abs(tick.rounded() - tick) < 1e-6
    }
}

nonisolated struct PracticeSession: Decodable, Identifiable, Sendable {
    enum Status: String, Decodable { case working, pending, checked, explained, skipped }
    struct Hint: Decodable, Sendable {
        let message, question: String
        let solved: Bool
        let explanation: Bool?
        let draft: PracticeDraft
        let attempt: Int
    }
    struct Check: Decodable, Sendable {
        struct Finding: Decodable, Sendable {
            let result, reason: String
            let quote: String?
        }
        let message, feedback: String
        let findings: [Finding]
        var correct: Bool { findings.allSatisfy { $0.result == "met" } }
        var unresolved: Bool { findings.contains { $0.result == "unclear" } }
    }
    struct Response: Decodable, Sendable {
        let draft: PracticeDraft
        let checks: [Check]
        let helped: [Int]
        let submittedAt: String?
    }
    struct Comparison: Decodable, Sendable {
        let id: UUID
        let origin, text: String
        let fields: [String]?
    }
    struct TutorGap: Decodable, Sendable {
        let criterionID: String
        let sourceIDs: [UUID]
    }
    struct Revisit: Decodable, Sendable {
        let at: String
    }
    struct Source: Decodable, Sendable {
        let sourceID, quote: String
    }
    let id, subjectID: UUID
    let topicID, conceptID, recallID: UUID?
    let objectiveID, objectiveVersion: String
    var version: Int
    var status: Status
    let workspace: PracticeWorkspace
    var draft: PracticeDraft
    let hints: [Hint]
    let responses: [Response]
    let comparison: Comparison?
    let tutorGap: TutorGap?
    let revisit: Revisit?
    let review, recallFinished, stale: Bool
    let sources: [Source]
    let criteria: [String]

    var check: Check? { responses.last?.checks.last }
    var editable: Bool { status == .working && !stale }
    var canRevise: Bool {
        status == .checked && responses.count < 3 && !stale && recallID == nil && !hints.contains(where: \.solved)
    }
    var canExplain: Bool { status == .checked && !stale && hints.count < 12 }
    var retryTitle: String {
        guard let check else { return "Try again" }
        if check.unresolved { return "Clarify" }
        let misses = check.findings.indices.filter { check.findings[$0].result != "met" }
        if misses.count == 1, let index = misses.first, workspace.fields.indices.contains(index),
           workspace.fields[index].kind == .text, workspace.fields.count > 1 { return "Explain your reasoning" }
        return "Try again"
    }
    var canQuestion: Bool { status == .checked && !stale && (responses.last?.checks.count ?? 0) < 3 }
    var next: PracticeTarget {
        PracticeTarget(scope: .init(subjectID: subjectID, topicID: topicID, conceptID: conceptID),
                       objectiveID: objectiveID, objectiveVersion: objectiveVersion, previousID: id)
    }
}
