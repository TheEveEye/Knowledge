import Foundation

nonisolated enum TutorVoiceVersion: String, CaseIterable, Codable, Sendable {
    case v062 = "0.6.2"
    case v061 = "0.6.1"
    case v060 = "0.6.0"
    case v053 = "0.5.3"
    case v052 = "0.5.2"
    case v051 = "0.5.1"
    case v050 = "0.5.0"
    case v042 = "0.4.2"
    case v041 = "0.4.1"
    case v040 = "0.4.0"
    case v023 = "0.2.3"
    case v030 = "0.3.0"
    case v022 = "0.2.2"
    case v021 = "0.2.1"
    case v020 = "0.2.0"
    case c21, baseline, experimental, c30

    // The teacher can change independently of the voice and handoff protocol.
    var advisesOnHandoff: Bool { self == .v062 || self == .v061 || self == .v060 || self == .v053 }
    var usesLiveAdviser: Bool { advisesOnHandoff || self == .v052 }
    var usesCoursePlanning: Bool { usesLiveAdviser || self == .v051 || self == .v050 }
    var uses022Teaching: Bool { usesCoursePlanning || self == .v042 || self == .v041 || self == .v040 || self == .v022 || self == .v023 || self == .v030 }

    static func teachingPolicy(_ revision: String?, fallback: Self?) -> Self? {
        revision.flatMap(Self.init(rawValue:)) ?? fallback
    }

    // A previous server may support the same protocol but not this
    // teaching revision. Never substitute for an explicit comparison.
    func negotiated(with supported: [String]?, explicit: Bool) -> Self? {
        if supported?.contains(rawValue) ?? !usesLiveTeacher { return self }
        if !explicit, self == .v023, supported?.contains(Self.v022.rawValue) == true { return .v022 }
        return nil
    }

    var usesLiveTeacher: Bool {
        switch self {
        case .v062, .v061, .v060, .v053, .v052, .v051, .v050, .v042, .v041, .v040, .v030, .v023, .v022, .v021, .v020: true
        case .c21, .baseline, .experimental, .c30: false
        }
    }

    var title: String {
        switch self {
        case .v062, .v061, .v060, .v053, .v052, .v051, .v050, .v042, .v041, .v040, .v030, .v023, .v022, .v021, .v020: "Tutor \(rawValue)"
        case .c21: "C21 (baseline)"
        case .baseline: "Legacy baseline"
        case .experimental: "Experimental"
        case .c30: "C30"
        }
    }
}

nonisolated extension CloudSelection {
    // Tutor has its own model policy. Preserve the selected account and
    // funding source without changing Recall, imports or subject chat.
    var forTutor: Self {
        var selection = self
        selection.model = "gpt-6.1-terra"
        selection.reasoning = "medium"
        return selection
    }
}

/// Only pedagogical choices are reusable. A prior lesson cannot opt the
/// next one into diagnostics, video, microphone access or a source filter.
nonisolated struct TutorTeachingSettings: Equatable, Sendable {
    let scope: String
    let practice: String
    let feedback: String

    static let standard = Self(scope: "further", practice: "adaptive", feedback: "direct")
}

nonisolated extension TutorTeachingSettings {
    init?(stored: CloudJSON) {
        let scope = stored.text("scope"), practice = stored.text("practice"), feedback = stored.text("feedback")
        guard ["required", "further", "explore"].contains(scope),
              ["consolidate", "adaptive", "stretch"].contains(practice),
              ["direct", "perspective", "supportive"].contains(feedback) else { return nil }
        self.init(scope: scope, practice: practice, feedback: feedback)
    }

    static func preferred(in preferences: CloudJSON, subjectID: UUID) -> Self {
        let saved = preferences.value("values").value("tutorTeaching")
        return Self(stored: saved.value("subjects").value(subjectID.uuidString.lowercased())) ??
            Self(stored: saved.value("account")) ?? .standard
    }

    var json: CloudJSON {
        .object(["scope": .string(scope), "practice": .string(practice), "feedback": .string(feedback)])
    }
}

/// This pins one reading in a saved-reading lesson. Never
/// substitute the newest version or a topic when a selection goes stale.
nonisolated struct TutorReading: Decodable, Equatable, Sendable {
    let id: UUID
    let version: String

    init?(_ item: CloudJSON) {
        guard item.value("lesson").flag, let id = UUID(uuidString: item.cloudID),
              let version = item["version"]?.string, !version.isEmpty else { return nil }
        self.id = id
        self.version = version
    }

    var json: CloudJSON {
        .object(["id": .string(id.uuidString.lowercased()), "version": .string(version)])
    }

    func item(in materials: [CloudJSON]) -> CloudJSON? {
        materials.first { TutorReading($0) == self }
    }
}

/// The link identifies the selection the student saw. It doesn't make that
/// selection available to Tutor or constrain the lesson to one file.
nonisolated struct TutorSkill: Equatable, Identifiable, Sendable {
    let id: String
    let version: String
    let title: String
    let sectionID: String
    let sectionVersion: String

    static func choices(_ items: [CloudJSON]) -> [Self] {
        var seen = Set<String>()
        var choices: [Self] = []
        for item in items where item.value("editable").flag && item.value("canDiscuss").flag {
            for goal in item.value("objectives").array where seen.insert(goal.cloudID).inserted {
                choices.append(Self(id: goal.cloudID, version: goal.text("version"), title: goal.text("title"),
                                    sectionID: item.cloudID, sectionVersion: item.text("version")))
            }
        }
        return choices
    }

    func item(in materials: [CloudJSON]) -> CloudJSON? {
        guard let item = materials.first(where: { $0.cloudID == sectionID }),
              Self.choices([item]).contains(self) else { return nil }
        return item
    }

    var json: CloudJSON {
        .object(["id": .string(sectionID), "version": .string(sectionVersion), "objectiveVersion": .string(version)])
    }
}

nonisolated struct TutorStartCatalog: Decodable, Sendable {
    struct ReadingPreview: Decodable, Sendable {
        let readingVersion: String
        let scope: CloudLearningObjective.ReadingScope
        let items: [CloudJSON]
    }

    struct Session: Decodable, Identifiable, Sendable {
        let id: UUID
        let title: String
        let finished: Bool
        let updatedAt: String
        let restricted: Bool
        let voiceVersion: TutorVoiceVersion?
        let hasAudioReview: Bool?
        let reading: TutorReading?

        var detail: String {
            var parts = [finished ? "Recap" : "Resume"]
            if hasAudioReview == true { parts.append("Audio review") }
            if let date = CloudDates.date(updatedAt) { parts.append(date.formatted(.dateTime.month().day().hour().minute())) }
            if restricted { parts.append("Selected sources") }
            if let voiceVersion { parts.append(voiceVersion.title) }
            return parts.joined(separator: " · ")
        }
    }

    struct Gap: Decodable, Identifiable, Sendable {
        struct Example: Decodable, Identifiable, Sendable {
            let sessionID: UUID
            let version: Int
            let reason: String
            let origin: String?
            var id: String { "\(sessionID)-\(version)" }
        }
        struct ID: Hashable, Sendable {
            let objectiveID: String
            let criterionID: String
        }

        let objectiveID: String
        let criterionID: String
        let title: String
        let skill: String
        let reason: String
        let episodes: Int
        let evidenceID: String?
        let examples: [Example]?
        var id: ID { ID(objectiveID: objectiveID, criterionID: criterionID) }
        var detail: String { "\(title) · \(episodes) different problems" }
    }

    let revisionID: UUID
    let objectives: [CloudLearningObjective]
    let pendingConceptIDs: [UUID]
    let missingSources: Bool?
    let voiceVersions: [String]?
    let temporaryAudioReview: Bool?
    let diagnosticAudioReview: Bool?
    let readingPreview: ReadingPreview?
    let sessions: [Session]
    let gaps: [Gap]
    // Omitted by servers that predate cross-session evidence.
    let proficiency: [TutorProficiency]?

    var recordingNotice: String {
        if diagnosticAudioReview == true {
            return "Both voices go to OpenAI for review. Knowledge keeps the recording encrypted on the server for diagnostics until you delete it."
        }
        if temporaryAudioReview == true {
            return "Both voices go to OpenAI for review. Knowledge keeps the audio in memory only until review ends. No playback or retry."
        }
        return "Both voices go to OpenAI for review."
    }

    struct Practice: Sendable {
        let label: String
        let reason: String
    }

    func state(for objective: CloudLearningObjective) -> TutorProficiency? {
        proficiency?.first { $0.objectiveID == objective.id && $0.objectiveVersion == objective.version }
    }

    /// Invitations describe a useful next opportunity. A single unresolved
    /// answer is different from the recurring obstacle required for Gaps.
    func practice(for objective: CloudLearningObjective) -> Practice? {
        let state = self.state(for: objective)
        if let gap = gaps.first(where: {
            $0.objectiveID == objective.id && $0.episodes >= 2 &&
            (state == nil || state?.nextCriterionID == $0.criterionID)
        }) {
            return Practice(label: "Revisit", reason: "This step came up in \(gap.episodes) different problems.")
        }
        guard let state, state.lastObservedAt != nil else { return nil }
        switch state.next {
        case "resolve":
            return Practice(label: "Follow-up", reason: "Revisit a step that’s still open.")
        case "independent":
            // Counts describe the entire goal. Do not attribute help with
            // another step to the one Tutor has picked for this check.
            let reason = state.total > 0 && state.supported == state.total
                ? "Try again without the earlier help." : "Try this on your own."
            return Practice(label: "On your own", reason: reason)
        case "transfer":
            return Practice(label: "New case", reason: "Apply the idea in a different situation.")
        case "retention":
            return Practice(label: "After a break", reason: "Check what you remember after a break.")
        case "extend":
            return Practice(label: "More practice", reason: "Try a different example.")
        default:
            return nil
        }
    }

    func detail(for objective: CloudLearningObjective) -> String {
        let dimension = objective.dimension.capitalized
        guard let reason = practice(for: objective)?.reason else { return dimension }
        return "\(dimension) · \(reason)"
    }
}

/// A catalog request only searches the subject. Starting a lesson requires
/// a separate, explicit action with the selected model and teaching settings.
struct TutorStartDraft: Equatable {
    enum Mode: String { case topic, problem, gaps }

    struct Focus: Equatable {
        var topicID: UUID?
        var conceptID: UUID?
    }

    struct Filter: Equatable {
        let focus: Focus
        let objectiveID: String?
        let sourceIDs: Set<UUID>
        var reading: TutorReading?

        var fields: [String: CloudJSON] {
            var fields: [String: CloudJSON] = [
                "topicID": focus.topicID.map { .string($0.uuidString.lowercased()) } ?? .null,
                "conceptID": focus.conceptID.map { .string($0.uuidString.lowercased()) } ?? .null,
                "objectiveID": objectiveID.map(CloudJSON.string) ?? .null,
                "sourceIDs": .array(sourceIDs.map { $0.uuidString.lowercased() }.sorted().map(CloudJSON.string))
            ]
            if let reading { fields["reading"] = reading.json }
            return fields
        }
    }

    static let sourceLimit = 12
    var focus: Focus
    var objectiveID: String?
    var reading: TutorReading?
    var skill: TutorSkill?
    var fromMaterial: Bool { reading != nil || skill != nil }
    var mode: Mode = .topic
    var gapID: TutorStartCatalog.Gap.ID?
    var sourceIDs: Set<UUID> = []
    var scope = TutorTeachingSettings.standard.scope
    var practice = TutorTeachingSettings.standard.practice
    var feedback = TutorTeachingSettings.standard.feedback

    var restricted: Bool { !sourceIDs.isEmpty }
    // Keep the tap as the starting concept. Resolve its containing topic
    // from the current revision so moving a concept cannot leave a stale
    // folder selected, or change the focus of a separate gap review.
    func guided(in hierarchy: TopicLibraryIndex) -> Self {
        guard mode == .topic, focus.topicID == nil, let concept = focus.conceptID,
              let parent = hierarchy.placements[concept]?.topicID,
              !hierarchy.unsortedIDs.contains(concept) else { return self }
        var start = self
        start.focus.topicID = parent
        return start
    }

    var filter: Filter {
        // A student entering Problem brings the task into the session. A
        // previously selected topic must not constrain the opening exchange.
        if let reading { return .init(focus: .init(), objectiveID: nil, sourceIDs: [], reading: reading) }
        if mode == .problem { return .init(focus: .init(), objectiveID: nil, sourceIDs: sourceIDs) }
        return .init(focus: focus, objectiveID: mode == .gaps ? gapID?.objectiveID : objectiveID, sourceIDs: sourceIDs)
    }

    mutating func chooseFocus(_ next: Focus) {
        guard focus != next else { return }
        focus = next
        objectiveID = nil
        gapID = nil
    }

    func gap(in catalog: TutorStartCatalog) -> TutorStartCatalog.Gap? {
        guard let gapID else { return catalog.gaps.first }
        return catalog.gaps.first { $0.id == gapID }
    }

    func canStart(_ catalog: TutorStartCatalog) -> Bool {
        if let skill {
            return mode == .topic && reading == nil && focus == .init() && !restricted && gapID == nil &&
                objectiveID == skill.id && catalog.objectives.contains { $0.id == skill.id && $0.version == skill.version }
        }
        if let reading {
            guard let preview = catalog.readingPreview, let first = preview.items.first?.value("item"),
                  first.cloudID == reading.id.uuidString.lowercased(), first.text("version") == reading.version else { return false }
            return mode == .topic && focus == .init() && objectiveID == nil && gapID == nil && !restricted
        }
        if mode == .gaps { return gap(in: catalog) != nil }
        guard let id = filter.objectiveID else { return !catalog.objectives.isEmpty }
        return catalog.objectives.contains { $0.id == id }
    }

    func sessionFields(catalog: TutorStartCatalog, selection: CloudSelection) -> [String: CloudJSON]? {
        guard canStart(catalog) else { return nil }
        var fields = filter.fields
        if reading != nil, let preview = catalog.readingPreview { fields["readingVersion"] = .string(preview.readingVersion) }
        if let skill { fields["skill"] = skill.json }
        if mode == .gaps {
            guard let gap = gap(in: catalog) else { return nil }
            fields["objectiveID"] = .string(gap.objectiveID)
            fields["gapCriterionID"] = .string(gap.criterionID)
        } else {
            fields["gapCriterionID"] = .null
        }
        fields["question"] = .string("")
        fields["mode"] = .string(mode.rawValue)
        fields["scope"] = .string(scope)
        fields["practice"] = .string(practice)
        fields["feedback"] = .string(feedback)
        fields["selection"] = selection.json
        return fields
    }
}
