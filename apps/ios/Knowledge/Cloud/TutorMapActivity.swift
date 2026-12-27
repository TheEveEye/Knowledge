import SwiftUI

/// Private, optional context for a map. The graph itself remains identical
/// for everyone. Only a criterion can display an observed result.
nonisolated struct TutorMapActivity: Decodable, Sendable {
    let subjectID: UUID
    let revisionID: UUID
    private let counts: [UUID: Int]
    private let evidence: [UUID: Set<Filter>]
    let demonstrated: Set<UUID>
    let conversational: Set<UUID>
    private let byGoal: [String: Goal]

    // Filters can overlap. A learner might demonstrate one skill unaided
    // and still benefit from support on another in the same concept.
    enum Filter: String, CaseIterable, Sendable {
        case all = "All concepts"
        case visited = "Study sessions"
        case independent = "Independent work"
        case supported = "With help"
        case discussed = "Shown in conversation"
        case transfer = "Applied in a new case"
        case retained = "Shown again after a delay"
        case revisit = "Worth checking again"
    }

    struct Goal: Decodable, Sendable {
        let objectiveID: String
        let objectiveVersion: String
        let conceptID: UUID?
        let conceptIDs: [UUID]
        let sessionCount: Int
        let tool: StudyTool?
        let sessionID: UUID
        let finished: Bool
        let observations: [Observation]
        let proficiency: TutorProficiency?

        var state: TutorProficiency? {
            guard proficiency?.objectiveID == objectiveID, proficiency?.objectiveVersion == objectiveVersion else { return nil }
            return proficiency
        }

        var unassistedDiscussion: Bool {
            if let state { return state.discussedIndependently > 0 }
            return observations.contains { $0.result == "understood" && !$0.assisted }
        }

        var evidence: Set<Filter> {
            var result: Set<Filter> = []
            if let state {
                if state.independent > 0 { result.insert(.independent) }
                if state.supported > 0 { result.insert(.supported) }
                if state.discussed > 0 { result.insert(.discussed) }
                if state.transferred > 0 { result.insert(.transfer) }
                if state.retained > 0 { result.insert(.retained) }
                if state.revisit > 0 { result.insert(.revisit) }
            } else {
                // Older servers only sent the last observation per criterion.
                for item in observations {
                    if item.result == "understood" { result.insert(.discussed) }
                    guard item.result == "met" else { continue }
                    if item.assisted { result.insert(.supported) }
                    else { result.insert(.independent) }
                }
            }
            return result
        }
    }

    struct Example: Decodable, Sendable {
        let sessionID: UUID
        let version: Int
        let origin: String?
    }

    struct Observation: Decodable, Sendable {
        let criterionID: String
        let sessionID: UUID
        let origin: String?
        let version: Int
        let result: String
        let assisted: Bool
        let hasSample: Bool
        let independentCases: Int?
        let transfer: Bool?
        let retention: Bool?
        let revisit: Bool?
        let priorIndependent: Example?
        let discussedIndependently: Int?
        let discussedWithHelp: Int?
        let discussedTransfer: Bool?
        let discussedRetention: Bool?
        let support: [String]?

        var title: String {
            switch result {
            case "developing": return assisted ? "Partly shown with help" : "Partly shown in conversation"
            case "understood": return assisted ? "Discussed with help" : "Shown in conversation"
            case "revisit": return "Worth checking again"
            default: return TutorSession.Progress.label(result: result, assisted: assisted)
            }
        }

        var history: String? {
            if retention == true { return "Shown independently again at least a day later" }
            if transfer == true { return "Applied independently in a new case" }
            if (independentCases ?? 0) > 1 { return "Shown independently in different cases" }
            if (independentCases ?? 0) > 0 && (result != "met" || assisted) {
                return "Shown independently earlier"
            }
            if discussedRetention == true { return "Shown again in conversation at least a day later" }
            if discussedTransfer == true { return "Applied in conversation in a new case" }
            if (discussedIndependently ?? 0) > 0 && (result != "understood" || assisted) {
                return "Earlier discussion without help"
            }
            if (discussedWithHelp ?? 0) > 0 && (result != "understood" || !assisted) {
                return "Earlier discussion with help"
            }
            return nil
        }
    }

    private enum CodingKeys: CodingKey { case subjectID, revisionID, goals }

    init(from decoder: Decoder) throws {
        let value = try decoder.container(keyedBy: CodingKeys.self)
        subjectID = try value.decode(UUID.self, forKey: .subjectID)
        revisionID = try value.decode(UUID.self, forKey: .revisionID)
        var index: [String: Goal] = [:]
        var totals: [UUID: Int] = [:]
        var evidence: [UUID: Set<Filter>] = [:]
        var discussed = Set<UUID>()
        for goal in try value.decode([Goal].self, forKey: .goals) {
            try Task.checkCancellation()
            guard goal.sessionCount > 0, index[goal.objectiveID] == nil else { continue }
            index[goal.objectiveID] = goal
            // A shared objective can appear in several lists, but its results
            // don't establish proficiency in all of its supporting concepts.
            guard let owner = goal.conceptID ?? (goal.conceptIDs.count == 1 ? goal.conceptIDs.first : nil) else { continue }
            totals[owner, default: 0] += goal.sessionCount
            evidence[owner, default: []].formUnion(goal.evidence)
            if goal.unassistedDiscussion { discussed.insert(owner) }
        }
        byGoal = index
        counts = totals
        self.evidence = evidence
        demonstrated = Set(evidence.compactMap { $0.value.contains(.independent) ? $0.key : nil })
        conversational = discussed.subtracting(demonstrated)
    }

    func goal(_ objective: CloudLearningObjective) -> Goal? {
        guard let item = byGoal[objective.id], item.objectiveVersion == objective.version,
              item.conceptID == nil || item.conceptID == objective.conceptID else { return nil }
        return item
    }

    func includes(_ id: UUID, in filter: Filter) -> Bool {
        switch filter {
        case .all: true
        case .visited: counts[id] != nil
        default: evidence[id]?.contains(filter) == true
        }
    }

    func label(for id: UUID, matching filter: Filter = .all) -> String? {
        guard let total = counts[id] else { return nil }
        let marks = filter == .all ? evidence[id] ?? [] : Set([filter])
        if marks.contains(.retained) { return "Skill shown independently after a delay" }
        if marks.contains(.transfer) { return "Skill applied independently in a new case" }
        if marks.contains(.independent) { return "Skill shown independently" }
        if marks.contains(.discussed), conversational.contains(id) { return "Shown in conversation without help" }
        if marks.contains(.supported) { return "Skill shown with help" }
        if marks.contains(.revisit) { return "Skill worth checking again" }
        if marks.contains(.discussed) { return "Shown in conversation" }
        return total == 1 ? "1 study session" : "\(total) study sessions"
    }

    func hasResults(for filter: Filter) -> Bool {
        switch filter {
        case .all: true
        case .visited: !counts.isEmpty
        default: evidence.values.contains { $0.contains(filter) }
        }
    }
}

enum TutorMapDestination: Hashable {
    case session(UUID)
    case independent(UUID)
    case practice(concept: UUID, objective: String)
    case work(session: UUID, version: Int)
}

struct TutorMapObservation: View {
    let observation: TutorMapActivity.Observation
    let open: (TutorMapDestination) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let history = observation.history {
                Label(history, systemImage: (observation.independentCases ?? 0) > 0 ? "checkmark.circle" : "text.bubble")
            }
            Text(observation.title)
                .foregroundStyle(.secondary)
            if observation.assisted, let support = observation.support, !support.isEmpty {
                Label(TutorSession.supportLabel(support), systemImage: "lifepreserver")
                    .foregroundStyle(.secondary)
            }
            if observation.hasSample {
                Button {
                    open(observation.origin == "practice" ? .independent(observation.sessionID) :
                         .work(session: observation.sessionID, version: observation.version))
                } label: {
                    Label("View work", systemImage: "doc.text.magnifyingglass").frame(minHeight: 44)
                }
            }
            if let earlier = observation.priorIndependent,
               earlier.sessionID != observation.sessionID || earlier.version != observation.version {
                Button {
                    open(earlier.origin == "practice" ? .independent(earlier.sessionID) :
                         .work(session: earlier.sessionID, version: earlier.version))
                } label: {
                    Label("View earlier independent work", systemImage: "clock.arrow.circlepath").frame(minHeight: 44)
                }
            }
            if observation.revisit == true || !observation.hasSample {
                Button {
                    open(observation.origin == "practice" ? .independent(observation.sessionID) : .session(observation.sessionID))
                } label: {
                    Label("Review in session", systemImage: "text.bubble").frame(minHeight: 44)
                }
            }
        }
        .font(.callout)
    }
}
