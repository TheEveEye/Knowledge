import Foundation
import SwiftUI

/// A read-only summary for one version of a learning objective. Counts at
/// this level refer to skills, while a skill's counts refer to distinct cases.
/// A skill can have evidence in more than one category.
nonisolated struct TutorProficiency: Decodable, Sendable {
    let objectiveID: String
    let objectiveVersion: String
    let dimension: String
    let total: Int
    let independent: Int
    let supported: Int
    let discussed: Int
    let discussedIndependently: Int
    let discussedWithHelp: Int
    let developing: Int?
    let discussedTransfer: Int
    let discussedRetention: Int
    let consistent: Int
    let transferred: Int
    let retained: Int
    let revisit: Int
    let lastObservedAt: String?
    let next: String
    let nextCriterionID: String?
    let criteria: [Criterion]?

    struct Criterion: Decodable, Sendable, Identifiable {
        struct Part: Decodable, Sendable {
            let covered: String
            let summary: String
            let assisted: Bool
        }
        let parts: [Part]?
        let criterionID: String
        let independent: Int
        let discussedIndependently: Int
        let discussedTransfer: Bool
        let discussedRetention: Bool
        let transfer: Bool
        let retention: Bool
        let latest: Link?
        let best: Link?
        let earlier: Link?
        var id: String { criterionID }

        // The server chooses an earlier *different* task for comparison
        // with best. Latest may be from another attempt altogether.
        var comparison: String? {
            guard let before = earlier, let after = best, before.hasSample, after.hasSample,
                  let start = before.date, let end = after.date, start < end,
                  after.independent, before.assisted, ["met", "understood"].contains(before.result) else { return nil }
            let support = TutorSession.supportDescription(before.support)
            let whatChanged = after.origin == "conversation" ?
                "You later showed this in conversation without help." : "You then worked independently on a different example."
            return "An earlier attempt included \(support). " + whatChanged
        }

        func links(including difficulty: Difficulty?) -> [Link] {
            var seen = Set<String>()
            return [latest, best, earlier, difficulty?.observation, difficulty?.counterexample]
                .compactMap { $0 }
                .filter { seen.insert($0.id).inserted }
                .sorted { ($0.observedAt ?? "") > ($1.observedAt ?? "") }
        }

        var checkedProgress: String? {
            guard independent > 1 || transfer || retention else { return nil }
            if retention && transfer { return "You used this in a new setting. Two independent answers were at least a day apart." }
            if retention { return "You worked independently on a different case at least a day later." }
            if transfer { return "You applied this independently in a new situation." }
            return "You worked independently on \(independent) different cases."
        }

        var conversationProgress: String? {
            if discussedRetention && discussedTransfer {
                return "In conversation you applied this in a new setting without help. You also showed it again at least a day after an earlier success."
            }
            if discussedRetention { return "At least a day later you showed this again in conversation without help." }
            if discussedTransfer { return "In conversation you applied this in a new situation without help." }
            if discussedIndependently > 1 {
                return "In conversation you showed this independently on \(discussedIndependently) different cases."
            }
            return nil
        }
    }

    struct Link: Decodable, Sendable, Identifiable {
        let sessionID: UUID
        let version: Int
        let observedAt: String?
        let result: String
        let origin: String
        let originalApplication: Bool?
        let assisted: Bool
        let support: [String]?
        let hasSample: Bool
        var id: String { "\(sessionID)-\(version)" }
        var date: Date? { observedAt.flatMap(CloudDates.date) }
        var independent: Bool {
            !assisted && ((origin != "conversation" && result == "met") || (origin == "conversation" && result == "understood"))
        }

        var label: String {
            if origin == "conversation" {
                if result == "developing" { return assisted ? "Partly shown with help" : "Partly shown in conversation" }
                if result == "revisit" { return "Question from the discussion" }
                if originalApplication == true && independent { return "Applied independently" }
                return assisted ? "Shown in conversation with help" : "Shown in conversation without help"
            }
            // A task marked as transfer may already have been attempted.
            // Only the history for this skill establishes fresh transfer.
            return TutorSession.Progress.label(result: result, assisted: assisted)
        }
    }

    /// The possible explanation belongs to a particular attempt. It can
    /// change or disappear after a correction or independent success.
    struct Difficulty: Decodable, Sendable {
        let criterionID: String
        let status: String
        let reason: String
        let alternative: String
        let check: String
        let support: [String]
        let observation: Link
        let counterexample: Link?
    }

    // Checks and discussion may cover the same skill. Never add their
    // totals or turn conversational evidence into a submitted check.
    private var demonstrated: String? {
        if total > 0 && independent == total {
            if retained == total { return "Shown independently again after a delay" }
            if transferred == total { return "Applied independently in a new case" }
            if consistent == total { return "Shown independently in different cases" }
            return "Shown independently"
        }
        if total > 0 && discussedIndependently == total {
            if discussedRetention == total { return "Shown again without help in a later discussion" }
            if discussedTransfer == total { return "Applied to a new case in conversation without help" }
            return "Shown in conversation without help"
        }
        if independent > 0 { return "\(independent) of \(total) skills shown independently" }
        if discussedIndependently > 0 {
            return "\(discussedIndependently) of \(total) skills shown in conversation without help"
        }
        if supported > 0 {
            return supported == total ? "Shown with help" : "\(supported) of \(total) skills shown with help"
        }
        if discussedWithHelp > 0 {
            return discussedWithHelp == total ? "Shown in conversation with help" :
                "\(discussedWithHelp) of \(total) skills shown in conversation with help"
        }
        return nil
    }

    var summary: String {
        if let demonstrated {
            if revisit > 0 {
                return demonstrated + (total == 1 ? " · Worth checking again" : " · \(revisit) to revisit")
            }
            if let developing, developing > 0 {
                let focus = developing == 1 ? "1 skill partly shown" : "\(developing) skills partly shown"
                if discussedIndependently == total || independent == total {
                    return "Previously shown without help · " + focus + " on the latest attempt"
                }
                return demonstrated + " · " + focus
            }
            return demonstrated
        }
        if revisit > 0 { return "Worth checking again" }
        if let developing, developing > 0 {
            return total == 1 ? "Partly shown in conversation" : "\(developing) of \(total) skills partly shown"
        }
        return lastObservedAt == nil ? "Not yet checked" : "More evidence needed"
    }
}

struct TutorProficiencySummary: View {
    let proficiency: TutorProficiency

    var body: some View {
        if proficiency.lastObservedAt != nil {
            Text(proficiency.summary)
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
    }
}

/// Keep the session recap about the work in this session. A learner can
/// separately inspect earlier examples of exactly the same skill.
struct TutorSkillHistory: View {
    let lesson: TutorSession
    let proficiency: TutorProficiency

    var body: some View {
        List {
            ForEach(proficiency.criteria ?? []) { skill in
                if let target = lesson.objective.criteria.first(where: { $0.id == skill.criterionID }),
                   skill.latest != nil || lesson.finished {
                    let difficulty = lesson.difficulties?.first {
                        $0.criterionID == skill.criterionID && ["investigate", "supported"].contains($0.status)
                    }
                    Section {
                        VStack(alignment: .leading) {
                            Text(target.meaning).font(.headline)
                            if skill.latest == nil {
                                Text("Not yet checked").foregroundStyle(.secondary)
                            }
                            ForEach((skill.parts ?? []).filter { !$0.summary.isEmpty }, id: \.covered) { part in
                                Text(part.summary)
                                if part.assisted && skill.latest?.assisted != true {
                                    Text("With help").font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                            if let comparison = skill.comparison { Text(comparison) }
                            if let checked = skill.checkedProgress {
                                Text(checked).font(.subheadline).foregroundStyle(.secondary)
                            }
                            if let discussed = skill.conversationProgress {
                                Text(discussed).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                        if let difficulty { openQuestion(difficulty) }
                        ForEach(skill.links(including: difficulty)) { item in
                            if item.hasSample {
                                NavigationLink {
                                    if item.origin == "practice" {
                                        PracticeSessionScreen(sessionID: item.sessionID)
                                    } else {
                                        TutorExampleView(sessionID: item.sessionID, version: item.version)
                                    }
                                } label: {
                                    attempt(item)
                                }
                            } else {
                                attempt(item)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Skill history")
        .navigationSubtitle(proficiency.dimension.capitalized)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func attempt(_ item: TutorProficiency.Link) -> some View {
        VStack(alignment: .leading) {
            if item.origin == "practice" { Label("Practice", systemImage: StudyTool.practice.icon).font(.subheadline) }
            Text(item.label)
            if item.assisted, let support = item.support, !support.isEmpty {
                Text(TutorSession.supportLabel(support)).font(.subheadline).foregroundStyle(.secondary)
            }
            if let date = item.date {
                Text(date.formatted(date: .abbreviated, time: .shortened))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func openQuestion(_ item: TutorProficiency.Difficulty) -> some View {
        DisclosureGroup("What to check") {
            if !item.reason.isEmpty {
                Text(item.reason)
            }
            if !item.alternative.isEmpty && item.alternative != item.reason {
                VStack(alignment: .leading) {
                    Text("Another possibility").font(.subheadline).foregroundStyle(.secondary)
                    Text(item.alternative)
                }
            }
            if item.status == "supported" {
                Label(TutorSession.supportLabel(item.support), systemImage: "lifepreserver")
            }
            if !item.check.isEmpty { Text(item.check) }
        }
    }
}
