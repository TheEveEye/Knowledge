import Foundation

nonisolated enum FactKind: String, CaseIterable, Sendable { case definition, claim, theory, example }
nonisolated enum ConnectionKind: String, CaseIterable, Sendable {
    case isA, partOf, contributesTo, regulates, influences, contrastsWith, associatedWith
    var label: String {
        switch self {
        case .isA: "is a"
        case .partOf: "is part of"
        case .contributesTo: "contributes to"
        case .regulates: "regulates"
        case .influences: "influences"
        case .contrastsWith: "contrasts with"
        case .associatedWith: "is associated with"
        }
    }
}
nonisolated enum CoverageDisposition: String, Sendable { case extracted, excluded, uncertain }

nonisolated struct SourceSegment: Sendable, Equatable, Identifiable {
    let id: String
    let page: Int?
    let section: String?
    let text: String
    let reading: CloudJSON

    init(_ value: CloudJSON) {
        id = value.text("id")
        page = value.value("page") == .null ? nil : value.value("page").int
        section = value.value("section").string
        text = value.text("text")
        reading = value.value("reading")
    }

    var isTranscription: Bool { reading.text("method") == "vision" }
    var uncertainty: String { reading.text("uncertainty") }
}

nonisolated struct EvidenceReference: Decodable, Sendable, Equatable {
    let sourceID: UUID
    let segmentID: String
    let quote: String
}

nonisolated struct CoverageDecision: Sendable, Equatable {
    let segmentID: String
    let disposition: CoverageDisposition
    let reason: String
}

nonisolated struct ConceptWording: Sendable, Equatable {
    var name: String
    var aliases: [String]
    var explanation: String
}
nonisolated struct DraftConcept: Sendable, Identifiable {
    let id: UUID
    var name: String
    var aliases: [String]
    var explanation: String
    var evidence: [EvidenceReference]
    var original: ConceptWording
    var reviewReason: String?
    var selected: Bool
    var mergeTargetID: UUID? = nil
    var mergeReason: String? = nil
    var acceptMerge: Bool = false
    var mergeDecisionLocked = false
    var resolutionSuggestion: ConceptResolutionSuggestion? = nil
    var isUserEdited: Bool { original != ConceptWording(name: name, aliases: aliases, explanation: explanation) }
}
nonisolated struct FactWording: Sendable, Equatable {
    let statement: String
    let kind: FactKind
    let qualifications: String
}
nonisolated struct DraftFact: Sendable, Identifiable {
    let id: UUID
    var conceptID: UUID
    var statement: String
    var kind: FactKind
    var qualifications: String
    var evidence: [EvidenceReference]
    let original: FactWording
    var reviewReason: String?
    var selected: Bool
    var isUserEdited: Bool { original != FactWording(statement: statement, kind: kind, qualifications: qualifications) }
}
nonisolated struct ConnectionWording: Sendable, Equatable {
    let kind: ConnectionKind
    let explanation: String
}
nonisolated struct DraftConnection: Sendable, Identifiable {
    let id: UUID
    var fromConceptID: UUID
    var toConceptID: UUID
    var kind: ConnectionKind
    var explanation: String
    var supportingFactIDs: [UUID]
    var evidence: [EvidenceReference]
    let original: ConnectionWording
    let isInferred: Bool
    var reviewReason: String?
    var selected: Bool
    var isUserEdited: Bool { original != ConnectionWording(kind: kind, explanation: explanation) }
}

nonisolated struct ImportDraft: Sendable {
    let sourceID: UUID
    var concepts: [DraftConcept]
    var facts: [DraftFact]
    var connections: [DraftConnection]
    var coverage: [CoverageDecision]
    var processingNotes: [String] = []
    /// User acknowledgements preserve the model's coverage decision and original reason.
    var reviewedPassageIDs: [String] = []

    var includedCounts: ImportMaterialCounts {
        ImportMaterialCounts(concepts: concepts.count(where: \.selected), facts: facts.count(where: \.selected),
                             connections: connections.count(where: \.selected))
    }

    var passagesNeedingReview: [CoverageDecision] {
        let reviewed = Set(reviewedPassageIDs)
        return coverage.filter { $0.disposition == .uncertain && !reviewed.contains($0.segmentID) }
    }
}

nonisolated extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var normalizedName: String { trimmed.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX")) }
    var normalizedWhitespace: String { split(whereSeparator: \.isWhitespace).joined(separator: " ") }
}
