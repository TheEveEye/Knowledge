import Foundation

nonisolated struct RecallPrecisionNote: Sendable, Identifiable {
    let id: String
    let text: String
}

nonisolated enum RecallInputKind: String, Decodable, Sendable { case text, choice, number, slider, ordering, matching }

nonisolated struct RecallOption: Decodable, Sendable, Equatable, Identifiable {
    let id: String
    let text: String
}

/// Answer keys stay in saved question data, never in the learner's answer controls.
nonisolated struct RecallInput: Decodable, Sendable, Equatable {
    var kind: RecallInputKind
    var options: [RecallOption]
    var correctOptionID: String?
    var unit: String?
    var minimum: Double?
    var maximum: Double?
    var step: Double?
    var expectedValue: Double?
    var tolerance: Double?
    var correctOrder: [String]
    var matches: [RecallMatch]
    enum CodingKeys: String, CodingKey {
        case kind, options, correctOptionID, unit, minimum, maximum, step, expectedValue, tolerance, correctOrder, matches
    }
    private init() {
        kind = .text
        options = []
        correctOrder = []
        matches = []
    }
    init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        kind = try values.decode(RecallInputKind.self, forKey: .kind)
        options = try values.decodeIfPresent([RecallOption].self, forKey: .options) ?? []
        correctOptionID = try values.decodeIfPresent(String.self, forKey: .correctOptionID)
        unit = try values.decodeIfPresent(String.self, forKey: .unit)
        minimum = try values.decodeIfPresent(Double.self, forKey: .minimum)
        maximum = try values.decodeIfPresent(Double.self, forKey: .maximum)
        step = try values.decodeIfPresent(Double.self, forKey: .step)
        expectedValue = try values.decodeIfPresent(Double.self, forKey: .expectedValue)
        tolerance = try values.decodeIfPresent(Double.self, forKey: .tolerance)
        correctOrder = try values.decodeIfPresent([String].self, forKey: .correctOrder) ?? []
        matches = try values.decodeIfPresent([RecallMatch].self, forKey: .matches) ?? []
    }
    static let text = Self()
    var isRecognition: Bool { [.choice, .slider, .ordering, .matching].contains(kind) }
    var isValid: Bool {
        guard Set(options.map(\.id)).count == options.count else { return false }
        guard kind == .slider else { return true }
        guard let minimum, let maximum, let step else { return false }
        return minimum < maximum && step > 0 && step.isFinite && ((maximum - minimum) / step).isFinite
    }
}
nonisolated struct RecallMatch: Decodable, Sendable, Equatable { let leftID: String; let rightID: String; var criterionID: String? }

nonisolated struct RecallQuestionBinding: Sendable {
    let materialID: String
    let label: String
    let criterionIDs: [String]
    /// Independent preparation review checked collective coverage of this complete saved claim.
    /// Missing on old banks; absence must never be treated as proof of coverage.
    var completeCoverage: Bool? = nil
}

extension RecallQuestion {
    var hasCompleteCoverage: Bool {
        guard let bindings, !bindings.isEmpty else { return false }
        let ids = Set(criteria.map(\.id))
        return bindings.allSatisfy { $0.completeCoverage == true && !$0.criterionIDs.isEmpty }
            && bindings.flatMap(\.criterionIDs).count == ids.count
    }
    var sourceEvidence: [EvidenceReference] {
        var result = material.evidence
        for reference in supportingMaterials?.flatMap(\.evidence) ?? [] where !result.contains(reference) { result.append(reference) }
        return result
    }
}

extension RecallEpisode {

    var nextInput: RecallInput { turns.isEmpty ? question.input : (lastAssessment?.followUpInput ?? .text) }
}

nonisolated struct RecallResponse: Sendable, Equatable {
    var optionID: String? = nil
    var number: Double? = nil
    var order: [String]? = nil
    var pairs: [RecallMatch]? = nil
    func rendered(for input: RecallInput) -> String? {
        guard input.isValid else { return nil }
        let labels = Dictionary(uniqueKeysWithValues: input.options.map { ($0.id, $0.text) })
        switch input.kind {
        case .text: return nil
        case .choice: return optionID.flatMap { labels[$0] }
        case .number, .slider:
            guard let number, number.isFinite else { return nil }
            if input.kind == .slider, let min = input.minimum, let max = input.maximum, !(min...max).contains(number) { return nil }
            return number.formatted(.number.precision(.fractionLength(0...8))) + " " + (input.unit ?? "")
        case .ordering:
            guard let order, order.count == input.options.count, Set(order) == Set(input.options.map(\.id)) else { return nil }
            return order.compactMap { labels[$0] }.joined(separator: " → ")
        case .matching:
            guard let pairs, pairs.count == input.matches.count, Set(pairs.map(\.leftID)) == Set(input.matches.map(\.leftID)),
                  Set(pairs.map(\.rightID)).count == pairs.count,
                  Set(pairs.map(\.rightID)) == Set(input.matches.map(\.rightID)) else { return nil }
            return pairs.map { "\(labels[$0.leftID] ?? "") → \(labels[$0.rightID] ?? "")" }.joined(separator: "; ")
        }
    }
}
