import Foundation

nonisolated struct CloudSubject: Decodable, Identifiable, Sendable, Hashable {
    let id: UUID
    let name: String
    let version: Int
    let revisionID: UUID
    let createdAt: String
}
nonisolated struct CloudEntity: Decodable, Identifiable, Sendable {
    let id: UUID
    let subjectID: UUID
    let kind: String
    let fields: [String: CloudJSON]
    let protectedFields: [String]
    let isRetired: Bool
    var title: String { fields["name"]?.string ?? fields["statement"]?.string ?? fields["explanation"]?.string ?? "Entry" }
    func text(_ key: String) -> String { fields[key]?.string ?? "" }
}
nonisolated struct CloudPage<T: Decodable & Sendable>: Decodable, Sendable {
    let items: [T]
    let nextCursor: String?
}
nonisolated struct CloudSelection: Decodable, Sendable, Equatable {
    static let defaultImportModel = "gpt-6.1-terra"
    static func modelName(_ id: String) -> String {
        switch id {
        case "gpt-6.1-terra": "GPT-6.1 Terra"
        case "gpt-6-luna": "GPT-6 Luna"
        default: id
        }
    }

    var funding = "chatgpt"
    var connectionID: UUID?
    var model = "gpt-6-luna"
    var reasoning = "automatic"
    var json: CloudJSON { .object(["funding": .string(funding), "connectionID": connectionID.map { .string($0.uuidString.lowercased()) } ?? .null, "model": .string(model), "reasoning": .string(reasoning)]) }
}
nonisolated struct CloudFailure: LocalizedError, Sendable {
    let code: String
    let message: String
    var errorDescription: String? { message }
}
nonisolated enum CloudDates {
    static func date(_ value: String) -> Date? {
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: value) { return date }
        formatter.formatOptions = [.withInternetDateTime]; return formatter.date(from: value)
    }
}
nonisolated extension CloudJSON {
    var evidenceReferences: [EvidenceReference] {
        array.compactMap { item in
            guard let id = UUID(uuidString: item.text("sourceID")) else { return nil }
            return EvidenceReference(sourceID: id, segmentID: item.text("segmentID"), quote: item.text("quote"))
        }
    }
}

nonisolated enum CloudSuggestion {
    static func decode(_ value: CloudJSON) -> ConceptResolutionSuggestion? {
        guard let basis = ConceptResolutionBasis(rawValue: value.text("basis")) else { return nil }
        return .init(suggestedName: value.value("suggestedName").string, classification: value.value("classification").string, basis: basis,
            rationale: value.text("rationale"), evidence: value.value("evidence").evidenceReferences,
            model: value.text("model"), status: .init(rawValue: value.text("status")) ?? .pending, previousName: value.value("previousName").string, changedLibraryName: value.value("changedLibraryName").flag)
    }
}
nonisolated enum CloudCoding {
    @concurrent static func decode<T: Decodable & Sendable>(_ type: T.Type, data: Data) async throws -> T { try JSONDecoder().decode(type, from: data) }
}
