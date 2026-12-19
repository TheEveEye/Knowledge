import Foundation

struct CloudConceptIndex {
    struct Row: Identifiable {
        let concept: CloudEntity
        let path: String
        let searchText: String
        var id: UUID { concept.id }
    }

    let concepts: [CloudEntity]
    let hierarchy: TopicLibraryIndex
    let rows: [Row]

    init(entries: [CloudEntity]) {
        let concepts = entries.filter { $0.kind == "concept" && !$0.isRetired }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        let topics = entries.filter { $0.kind == "topic" && !$0.isRetired }.map {
            TopicRecord(id: $0.id, parentTopicID: UUID(uuidString: $0.text("parentID")), name: $0.title, sortOrder: $0.fields["sortOrder"]?.int ?? 0)
        }.sorted { $0.sortOrder < $1.sortOrder }
        let placements = entries.filter { $0.kind == "placement" && !$0.isRetired }.compactMap { entry -> ConceptPlacementRecord? in
            guard let id = UUID(uuidString: entry.text("conceptID")) else { return nil }
            return ConceptPlacementRecord(conceptID: id, topicID: UUID(uuidString: entry.text("topicID")), reason: entry.fields["reason"]?.string)
        }
        let hierarchy = TopicLibraryIndex(conceptIDs: concepts.map(\.id), topics: topics, placements: placements)
        self.concepts = concepts
        self.hierarchy = hierarchy
        rows = concepts.map { concept in
            let path = hierarchy.path(for: concept.id)
            let aliases = concept.fields["aliases"]?.array.compactMap(\.string).joined(separator: " ") ?? ""
            return Row(concept: concept, path: path, searchText: "\(concept.title) \(aliases) \(path)")
        }
    }
}

/// Server-confirmed data for navigation. Files, history and Recall question banks load separately.
nonisolated struct CloudSubjectSnapshot: Decodable, Sendable {
    let subject: CloudSubject
    let entries: [CloudEntity]
    let sources: [CloudJSON]
    let drafts: [CloudJSON]
    let jobs: [CloudJSON]
    let decisions: [CloudJSON]
    let recall: CloudJSON
}

extension CloudClient {
    func subjectSnapshot(_ subject: CloudSubject, reviewingImportID: String? = nil, confirmed: CloudSubjectSnapshot? = nil) async throws -> CloudSubjectSnapshot {
        var parameters: [String] = []
        if let reviewingImportID {
            guard let id = UUID(uuidString: reviewingImportID) else { throw KnowledgeAccountError.invalidResponse }
            parameters.append("importID=" + id.uuidString.lowercased())
        }
        if let confirmed, confirmed.subject.id == subject.id { parameters.append("knownRevisionID=" + confirmed.subject.revisionID.uuidString.lowercased()) }
        let query = parameters.isEmpty ? "" : "?" + parameters.joined(separator: "&")
        let value = try await decoded(CloudSubjectSnapshotResponse.self, path: "/api/v1/subjects/" + subject.id.uuidString.lowercased() + "/snapshot" + query)
        guard value.subject.id == subject.id else { throw KnowledgeAccountError.invalidResponse }
        let entries: [CloudEntity]
        if let returned = value.entries { entries = returned }
        else if let confirmed, confirmed.subject.id == value.subject.id, confirmed.subject.revisionID == value.subject.revisionID { entries = confirmed.entries }
        else { throw KnowledgeAccountError.invalidResponse }
        return .init(subject: value.subject, entries: entries, sources: value.sources, drafts: value.drafts, jobs: value.jobs, decisions: value.decisions, recall: value.recall)
    }
}

/// Entries may be omitted only after the server confirms the caller's revision.
private nonisolated struct CloudSubjectSnapshotResponse: Decodable, Sendable {
    let subject: CloudSubject
    let entries: [CloudEntity]?
    let sources: [CloudJSON]
    let drafts: [CloudJSON]
    let jobs: [CloudJSON]
    let decisions: [CloudJSON]
    let recall: CloudJSON
}

nonisolated struct CloudDailyStudy: Decodable, Sendable {
    struct Count: Decodable, Sendable {
        let subjectID: UUID
        let due, new, availableDue, availableNew: Int
    }
    struct Session: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let subjectID: UUID
        let topicID: UUID?
        let topicName: String?
        let voice: Bool
        let remaining: Int
    }
    let subjects: [Count]
    let sessions: [Session]
    let nextChangeAt: String?
}

nonisolated struct CloudLibraryBootstrap: Decodable, Sendable {
    let study: CloudDailyStudy?
    let subjects: [CloudSubject]
    let drafts: [CloudJSON]
    let preferences: CloudJSON
    let configuration: CloudJSON
}
