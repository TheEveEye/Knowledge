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
    let layout: CloudConceptLayout

    @concurrent static func build(revisionID: UUID, concepts: [CloudEntity], entries: [CloudEntity],
                                  placements: [UUID: ConceptPlacementRecord]) async throws -> Self {
        let byID = Dictionary(uniqueKeysWithValues: concepts.map { ($0.id, $0) })
        var facts: [UUID: [CloudEntity]] = [:]
        var branches: [UUID: [Branch]] = [:]
        let topics = placements.compactMapValues { $0.topicID?.uuidString.lowercased() }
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
        let layout = try CloudConceptLayout(concepts: concepts, branches: branches, topics: topics)
        return Self(revisionID: revisionID, concepts: byID, facts: facts, branches: branches, layout: layout)
    }
}

nonisolated struct CloudLearningObjective: Decodable, Identifiable, Sendable {
    struct ReadingScope: Decodable, Sendable {
        let count: Int
        let files: Int
        let pages: [Int]
        let excerpt: Bool?
        let showPassage: Bool?
    }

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
    let reading: ReadingScope?
    let demonstrationForms: [String]
    let conceptID: UUID
    let conceptIDs: [UUID]
    let prerequisiteConceptIDs: [UUID]
    let criteria: [Criterion]

    private struct DisplayKey: Hashable, Sendable {
        let owner: UUID
        let dimension: String
        let title: String
        let criteria: [String]
        let prerequisites: Set<UUID>

        init(_ objective: CloudLearningObjective, distinguishPrerequisites: Bool) {
            owner = objective.conceptID
            dimension = Self.normalize(objective.dimension)
            title = Self.normalize(objective.title)
            criteria = objective.criteria.map { Self.normalize($0.meaning) }.sorted()
            prerequisites = distinguishPrerequisites ? Set(objective.prerequisiteConceptIDs) : []
        }

        // Keep case and mathematical notation, including primes and minus signs.
        private static func normalize(_ text: String) -> String {
            text.replacing("‘", with: "'").replacing("’", with: "'")
                .replacing("“", with: "\"").replacing("”", with: "\"")
                .normalizedWhitespace
        }
    }

    /// Call after filtering for the current sources and concept. Keep the
    /// selected proof intact, otherwise prefer the first server-ranked goal.
    static func displayChoices(_ objectives: [Self], selectedID: String? = nil, distinguishPrerequisites: Bool = false) -> [Self] {
        guard objectives.count > 1 else { return objectives }
        var choices: [Self] = []
        var positions: [DisplayKey: Int] = [:]
        for objective in objectives {
            let key = DisplayKey(objective, distinguishPrerequisites: distinguishPrerequisites)
            if let position = positions[key] {
                if objective.id == selectedID { choices[position] = objective }
            } else {
                positions[key] = choices.count
                choices.append(objective)
            }
        }
        return choices
    }
}

/// Index the server's approved objectives while decoding off the main actor.
/// A shared objective is visible from every participating concept.
nonisolated struct CloudObjectiveIndex: Decodable, Sendable {
    let subjectID: UUID
    let revisionID: UUID
    let sourceObjectives: [CloudLearningObjective]
    private let sourceByConcept: [UUID: [CloudLearningObjective]]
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
        sourceObjectives = response.objectives
        pendingConceptIDs = response.pendingConceptIDs
        issueConceptIDs = response.issueConceptIDs
        var grouped: [UUID: [CloudLearningObjective]] = [:]
        for objective in response.objectives {
            try Task.checkCancellation()
            for id in Set(objective.conceptIDs).union([objective.conceptID]) {
                grouped[id, default: []].append(objective)
            }
        }
        // Equivalent goals can participate in different sets of concepts.
        sourceByConcept = grouped
        byConcept = try grouped.mapValues { goals in
            try Task.checkCancellation()
            return CloudLearningObjective.displayChoices(goals, distinguishPrerequisites: true)
        }
    }

    func goals(for conceptID: UUID, activity: TutorMapActivity?) -> [CloudLearningObjective] {
        let visible = byConcept[conceptID] ?? []
        guard let activity else { return visible }
        // Equivalent goals can use different proofs. Keep each practiced version inspectable.
        var first: [CloudLearningObjective] = [], other: [CloudLearningObjective] = []
        for objective in sourceByConcept[conceptID] ?? [] {
            guard let goal = activity.goal(objective) else { continue }
            if goal.evidence.contains(.independent) || goal.unassistedDiscussion { first.append(objective) }
            else { other.append(objective) }
        }
        let visited = first + other
        guard !visited.isEmpty else { return visible }
        let practiced = Set(visited.map(\.id))
        let choices = CloudLearningObjective.displayChoices(visited + visible, distinguishPrerequisites: true)
        return visited + choices.filter { !practiced.contains($0.id) }
    }
}
