import Foundation

/// Built only while exploring a saved subject. Objective preparation never
/// changes these relationships or adds inferred prerequisites to the library.
nonisolated struct CloudConceptGraph: Sendable {
    struct Branch: Identifiable, Sendable {
        let connection: CloudEntity
        let neighbor: CloudEntity
        let incoming: Bool

        var id: UUID { connection.id }
        var inferred: Bool { connection.fields["isInferred"]?.flag ?? false }
        var relation: String {
            let kind = connection.text("kind")
            return ConnectionKind(rawValue: kind)?.label ?? kind
        }

        func statement(about focus: CloudEntity) -> String {
            let (from, to) = incoming ? (neighbor, focus) : (focus, neighbor)
            return "\(from.title) \(relation) \(to.title)"
        }
    }

    let revisionID: UUID
    let concepts: [UUID: CloudEntity]
    let facts: [UUID: [CloudEntity]]
    let branches: [UUID: [Branch]]
    let startingConcept: CloudEntity?

    @concurrent static func build(revisionID: UUID, concepts: [CloudEntity], entries: [CloudEntity]) async throws -> Self {
        let byID = Dictionary(uniqueKeysWithValues: concepts.map { ($0.id, $0) })
        var facts: [UUID: [CloudEntity]] = [:]
        var branches: [UUID: [Branch]] = [:]
        for entry in entries where !entry.isRetired {
            try Task.checkCancellation()
            switch entry.kind {
            case "fact":
                guard let id = UUID(uuidString: entry.text("conceptID")), byID[id] != nil else { continue }
                facts[id, default: []].append(entry)
            case "connection":
                guard let source = UUID(uuidString: entry.text("fromConceptID")), let from = byID[source],
                      let target = UUID(uuidString: entry.text("toConceptID")), let to = byID[target],
                      source != target else { continue }
                branches[source, default: []].append(.init(connection: entry, neighbor: to, incoming: false))
                branches[target, default: []].append(.init(connection: entry, neighbor: from, incoming: true))
            default: continue
            }
        }
        // A connected starting point makes the map useful even when many
        // concepts have no links yet. The library supplies alphabetical order.
        let start = concepts.max { (branches[$0.id]?.count ?? 0) < (branches[$1.id]?.count ?? 0) }
        return Self(revisionID: revisionID, concepts: byID, facts: facts, branches: branches, startingConcept: start)
    }
}

nonisolated struct CloudLearningObjective: Decodable, Identifiable, Sendable {
    struct Criterion: Decodable, Identifiable, Sendable {
        let id: String
        let meaning: String
        let evidence: [EvidenceReference]
    }

    let id: String
    let version: String
    let title: String
    let dimension: String
    let teachingIntent: String
    let demonstrationForms: [String]
    let conceptID: UUID
    let conceptIDs: [UUID]
    let prerequisiteConceptIDs: [UUID]
    let criteria: [Criterion]
}

/// Index the server's approved objectives while decoding off the main actor.
/// A shared objective is visible from every participating concept.
nonisolated struct CloudObjectiveIndex: Decodable, Sendable {
    let subjectID: UUID
    let revisionID: UUID
    let byConcept: [UUID: [CloudLearningObjective]]
    let pendingConceptIDs: Set<UUID>
    let issueConceptIDs: Set<UUID>

    private struct Response: Decodable, Sendable {
        let subjectID: UUID
        let revisionID: UUID
        let objectives: [CloudLearningObjective]
        let pendingConceptIDs: Set<UUID>
        let issueConceptIDs: Set<UUID>
    }

    init(from decoder: any Decoder) throws {
        let response = try Response(from: decoder)
        subjectID = response.subjectID
        revisionID = response.revisionID
        pendingConceptIDs = response.pendingConceptIDs
        issueConceptIDs = response.issueConceptIDs
        var grouped: [UUID: [CloudLearningObjective]] = [:]
        for objective in response.objectives {
            try Task.checkCancellation()
            for id in Set(objective.conceptIDs).union([objective.conceptID]) {
                grouped[id, default: []].append(objective)
            }
        }
        byConcept = grouped
    }
}
