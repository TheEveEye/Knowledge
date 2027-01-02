import Foundation

struct CloudConceptIndex {
    struct Row: Identifiable {
        let concept: CloudEntity
        let path: String
        let searchText: String
        var id: UUID { concept.id }
    }

    let concepts: [CloudEntity]
    let preparedTopics: [CloudEntity]
    let hierarchy: TopicLibraryIndex
    let rows: [Row]
    let byID: [UUID: Row]

    /// Keep a direct title match above an incidental mention in an alias,
    /// topic path or learning objective. Preserve library order within a tier.
    func matching(_ query: String, include: (Row) -> Bool = { _ in true },
                  related: (Row) -> Bool = { _ in false }) -> [Row] {
        guard !query.isEmpty else { return rows.filter(include) }
        var exact: [Row] = [], prefix: [Row] = [], title: [Row] = [], other: [Row] = []
        for row in rows where include(row) {
            let name = row.concept.title
            if let range = name.localizedStandardRange(of: query) {
                if range.lowerBound != name.startIndex { title.append(row) }
                else if range.upperBound == name.endIndex { exact.append(row) }
                else { prefix.append(row) }
            } else if row.searchText.localizedStandardContains(query) || related(row) {
                other.append(row)
            }
        }
        return exact + prefix + title + other
    }

    init(entries: [CloudEntity]) {
        let concepts = entries.filter { $0.kind == "concept" && !$0.isRetired }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        // The snapshot is ordered by UUID. Tutor shortcuts follow the authored unit order.
        let topicEntries = entries.filter { $0.kind == "topic" && !$0.isRetired }
            .sorted { ($0.fields["sortOrder"]?.int ?? 0) < ($1.fields["sortOrder"]?.int ?? 0) }
        preparedTopics = topicEntries.filter { !$0.text("courseID").isEmpty }
        let topics = topicEntries.map {
            TopicRecord(id: $0.id, parentTopicID: UUID(uuidString: $0.text("parentID")), name: $0.title, sortOrder: $0.fields["sortOrder"]?.int ?? 0)
        }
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
        byID = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
}

/// Server-confirmed data for navigation. Files, history and Recall question banks load separately.
nonisolated struct CloudSubjectSnapshot: Sendable {
    let subject: CloudSubject
    let materials: [CloudJSON]
    let entries: [CloudEntity]
    let sources: [CloudJSON]
    let drafts: [CloudJSON]
    var jobs: [CloudJSON]
    let decisions: [CloudJSON]
    let recall: CloudJSON
}

extension CloudClient {
    func subjectSnapshot(_ subject: CloudSubject, reviewingImportID: String?, confirmed: CloudSubjectSnapshot?,
                         confirmedDraft: CloudJSON?) async throws -> CloudSubjectSnapshot {
        var parameters: [String] = []
        var knownDraft: CloudJSON?
        if let reviewingImportID {
            guard let id = UUID(uuidString: reviewingImportID) else { throw KnowledgeAccountError.invalidResponse }
            parameters.append("importID=" + id.uuidString.lowercased())
            // Only confirmed, complete server payloads qualify. The editor can be
            // newer than the last read or still contain local, unsent changes.
            if let row = confirmedDraft, UUID(uuidString: row.text("subjectID")) == subject.id,
               UUID(uuidString: row.text("id")) == id, row.text("status") != "saved",
               row.value("version").int > 0, row.value("draft") != .null {
                parameters.append("knownDraftVersion=" + String(row.value("version").int))
                knownDraft = row
            }
        }
        if let confirmed, confirmed.subject.id == subject.id { parameters.append("knownRevisionID=" + confirmed.subject.revisionID.uuidString.lowercased()) }
        let query = parameters.isEmpty ? "" : "?" + parameters.joined(separator: "&")
        let value = try await decoded(CloudSubjectSnapshotResponse.self, path: "/api/v1/subjects/" + subject.id.uuidString.lowercased() + "/snapshot" + query)
        guard value.subject.id == subject.id else { throw KnowledgeAccountError.invalidResponse }
        let entries: [CloudEntity]
        if let returned = value.entries { entries = returned }
        else if let confirmed, confirmed.subject.id == value.subject.id, confirmed.subject.revisionID == value.subject.revisionID { entries = confirmed.entries }
        else { throw KnowledgeAccountError.invalidResponse }
        var drafts = value.drafts
        if let knownDraft, let index = drafts.firstIndex(where: { $0.cloudID == knownDraft.cloudID }),
           drafts[index].text("status") != "saved", drafts[index].value("draft") == .null {
            drafts[index] = drafts[index].restoringDraft(from: knownDraft)
            guard drafts[index].value("draft") != .null else { throw KnowledgeAccountError.invalidResponse }
        }
        return .init(subject: value.subject, materials: value.materials ?? [], entries: entries, sources: value.sources, drafts: drafts, jobs: value.jobs, decisions: value.decisions, recall: value.recall)
    }
}

extension CloudJSON {
    /// Retry can change provider selection at the same draft version. Preserve
    /// the new response's metadata and restore only the unchanged payload.
    func restoringDraft(from confirmed: CloudJSON) -> CloudJSON {
        guard text("id") == confirmed.text("id"), text("subjectID") == confirmed.text("subjectID"),
              text("sourceID") == confirmed.text("sourceID"), text("status") == confirmed.text("status"),
              text("status") != "saved", value("version") == confirmed.value("version"),
              value("draft") == .null, confirmed.value("draft") != .null else { return self }
        var fields = object
        fields["draft"] = confirmed.value("draft")
        return .object(fields)
    }
}

/// Entries and an open draft can each be omitted at a confirmed version.
private nonisolated struct CloudSubjectSnapshotResponse: Decodable, Sendable {
    let subject: CloudSubject
    let materials: [CloudJSON]?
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
        let due: Int
    }
    struct Session: Decodable, Sendable {
        let id: String
        let subjectID: UUID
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
