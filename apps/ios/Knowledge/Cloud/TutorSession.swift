import Foundation

nonisolated struct TutorSession: Decodable, Sendable, Identifiable {
    // Keep the passage out of the session's inline value, which is also
    // passed through the active voice and notebook views.
    final class GoalSource: Decodable, Sendable {
        let id: String
        let version: String
        let sourceID: String
        let segmentID: String
        let page: Int?
        let text: String
        let equation: Bool?
    }

    struct Settings: Decodable, Sendable {
        let mode: String
        let voiceVersion: TutorVoiceVersion?
        var teacherVersion: String?
        var teachingPolicy: TutorVoiceVersion? {
            TutorVoiceVersion.teachingPolicy(teacherVersion, fallback: voiceVersion)
        }
        let question: String
        let sourceIDs: [UUID]
        let reading: TutorReading?
        let gapCriterionID: String?
        let feedback: String
        let practice: String
        let scope: String
    }

    struct Message: Decodable, Sendable, Identifiable {
        let role: String
        let text: String
        let action: String
        let phraseID: UUID?
        let phraseRevision: Int?
        var acknowledgments: [String]?
        let version: Int
        let citations: [EvidenceReference]
        let supplemental: Bool
        var id: String { "\(version)-\(role)" }
        var isLive: Bool { action == "live" }

        // A spoken version of a prepared prompt can differ in punctuation
        // or spacing. Preserve signs, numbers and internal marks.
        fileprivate var comparableText: String {
            var line = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            while let last = line.last, ".!。！？?".contains(last) { line.removeLast() }
            return line
        }
    }

    struct VoiceRecap: Decodable, Sendable {
        struct Exchange: Decodable, Sendable {
            let questionVersion: Int
            let replyVersion: Int
        }
        struct Previous: Decodable, Sendable {
            let sessionID: String
            let questionVersion: Int
            let replyVersion: Int
            let question: String
            let reply: String
        }
        let previous: [Previous]?
        let exchanges: [Exchange]
        let reflection: String?

        func excerpts(in history: [Message]) -> [(question: String, reply: String)] {
            // Version numbers restart at every goal. An earlier exchange
            // is verified on its own record and never indexes this history.
            let prior = (previous ?? []).filter {
                !$0.sessionID.isEmpty && $0.questionVersion > 0 && $0.replyVersion > $0.questionVersion &&
                !$0.question.isEmpty && !$0.reply.isEmpty
            }.map { (question: $0.question, reply: $0.reply) }
            let current: [(question: String, reply: String)] = exchanges.suffix(2).compactMap { pair in
                guard let index = history.firstIndex(where: { $0.version == pair.replyVersion && $0.role == "student" }),
                      index > 0, history[index].isLive else { return nil }
                let question = history[index - 1]
                guard question.isLive, question.role == "tutor", question.version == pair.questionVersion else { return nil }
                return (question.text, history[index].text)
            }
            return Array((prior + current).suffix(2))
        }
    }

    struct LiveProgress: Decodable, Sendable {
        struct Issue: Decodable, Sendable {
            let sessionID: UUID
            let reason: String
            let count: Int

            var message: String? {
                switch reason {
                case "allowance": "The ChatGPT allowance was unavailable. Retry after it resets or choose another account."
                case "rateLimit": "ChatGPT limited requests. Try again later."
                case "connection": "The ChatGPT connection was unavailable."
                case "timeout": "The assessment timed out."
                case "interrupted": "The assessment was interrupted."
                case "unavailable": "The assessment service was unavailable."
                case "invalidResponse": "Tutor couldn’t verify the assessment."
                case "configuration": "The assessment request needs a server update."
                case "declined": "The model declined to assess the answer."
                case "contextChanged": "The transcript changed after the answer."
                case "sourceChanged": "The lesson material has changed."
                case "unknown": "The cause couldn’t be determined."
                default: nil
                }
            }
        }

        struct Retry: Decodable, Sendable, Equatable {
            let count: Int
            let token: String
        }

        let pending: Int
        let unresolved: Int
        let issues: [Issue]?
        let retry: Retry?
        let lastVersion: Int?
        let attention: String?
        let correctableVersion: Int?
    }

    struct LivePlan: Decodable, Sendable {
        let focus: String
        let transition: String?
        var synthesis: String? = nil
        var application: String? = nil
        var practice: String? = nil
        var afterHelp: Bool? = nil
        var record: String? = nil

        var option: String? { transition ?? synthesis ?? application }
    }

    struct LiveCoverage: Decodable, Sendable {
        let streamID: UUID
        let promptVersion: Int
        let answerVersion: Int?
        let followUp: Bool?
        let text: String
    }

    struct LiveQuestion: Decodable, Sendable, Equatable {
        let version: Int
        let text: String
        let sameCase: Bool
    }

    struct NotebookPage: Decodable, Sendable {
        let version: Int
        let setup: String?
        let reference: String?
        let figure: TutorBoard?
    }

    struct LiveRepair: Decodable, Sendable, Equatable {
        let version: Int
        let transitionID: String?
        let streamID: UUID
        let promptVersion: Int
        let boardID: String
        let reason: String
        let speak: Bool
        let learnerCheck: String?
        let bridge: String?
        let current: String?
    }

    struct SessionArc: Decodable, Sendable {
        struct Goal: Decodable, Identifiable, Sendable {
            struct Evidence: Decodable, Sendable {
                let kind: String
            }
            let sessionID: UUID
            let topic: String
            let objective: String
            let kind: String
            let detail: String?
            let evidence: [Evidence]?
            let total: Int?
            let singleTask: Bool?
            var id: UUID { sessionID }
        }
        struct Highlight: Decodable, Sendable {
            let topic: String
            let detail: String
            let kind: String
        }

        let phase: String
        let outcome: String
        let preview: String?
        let summary: String?
        let highlights: [Highlight]?
        let goals: [Goal]?
        let nextTopic: String?
        let next: String?
        let closeVersion: Int?
        let invitingQuestions: Bool?
        let closingCue: String?
    }

    struct Suggestion: Decodable, Sendable {
        let skill: String
        let reason: String
        let question: String?
    }

    struct Recognition: Decodable, Identifiable, Sendable {
        let current: Bool?
        let version: Int
        let criterionIDs: [String]
        let caseKind: String
        let summary: String
        let evidence: String
        let earlierQuote: String?
        let assisted: Bool
        let assistedCriterionIDs: [String]
        let originalApplications: [String]?
        let support: [String]?
        let supportByCriterion: [String: [String]]?
        let kind: String
        let nextStep: String
        let alternative: String
        var revisit: Bool { kind == "revisit" }
        var id: Int { version }
    }

    struct NextGoal: Decodable, Equatable, Sendable {
        struct Delivery: Decodable, Sendable, Equatable {
            let streamID: UUID
            let phraseID: UUID
            let revision: Int
            let version: Int
            let endMs: Int
        }
        let transitionID: String?
        let delivery: Delivery?
        let objectiveID: String
        let objectiveVersion: String
        let topic: String
        let question: String
        let guidedPrompt: String?
        let bridge: String?
        let spokenVersion: Int?
        let requiresBoard: Bool?
        let withinGoal: Bool?
        let automatic: Bool?
    }

    struct GuidedTopic: Decodable, Sendable {
        let title: String
        let earlier: [EarlierGoal]

        struct EarlierGoal: Decodable, Sendable, Identifiable {
            let sessionID: UUID
            let objectiveTitle: String
            let pending: Int
            let demonstrated: Int
            let assisted: Int
            let developing: Int?
            let revisit: Int
            var id: UUID { sessionID }
        }
    }

    struct NextPractice: Decodable, Sendable {
        let criterionID: String
        let suggestion: String?
        let sessionID: UUID?
        let conceptID: UUID?
        let objectiveID: String?
        let objectiveVersion: String?
    }

    struct Application: Decodable, Identifiable, Sendable {
        let targetSessionID: UUID
        let topic: String
        let recognition: Recognition
        var id: String { "\(targetSessionID)-\(recognition.version)" }
    }

    struct PartialObservation: Decodable, Identifiable, Sendable {
        let current: Bool?
        let version: Int
        let criterionID: String
        let covered: String
        let open: String
        let assisted: Bool
        let summary: String?
        let evidence: [String]
        var id: String { "\(version)-\(criterionID)" }
    }

    struct Observation: Decodable, Sendable {
        let version: Int
        let hasSample: Bool?
        let criterionID: String
        let result: String
        let reason: String
        let evidence: String
        let alternative: String
        let assisted: Bool
        let support: [String]?
        let caseKind: String
    }

    struct Progress: Decodable, Identifiable, Sendable {
        let criterionID: String
        let meaning: String
        let independent: Bool
        let transfer: Bool
        let supported: Bool
        let latest: Observation?
        var id: String { criterionID }

        static func label(result: String, assisted: Bool, caseKind: String? = nil) -> String {
            if result == "met" {
                if assisted { return "Demonstrated with help" }
                return caseKind == "transfer" ? "Applied independently in a new case" : "Demonstrated independently"
            }
            return switch result {
            case "partial": "Partly demonstrated"
            case "missing": "Not addressed in this answer"
            case "contradicted": "Worth revisiting"
            default: "More evidence needed"
            }
        }

        var earlierSuccess: String? {
            if transfer && (latest?.caseKind != "transfer" || latest?.result != "met" || latest?.assisted == true) {
                return "Earlier in this session you applied this independently in a new case."
            }
            if independent && (latest?.result != "met" || latest?.assisted == true) {
                return "You demonstrated this independently earlier in this session."
            }
            if supported && latest?.result != "met" { return "You demonstrated this earlier with help." }
            return nil
        }
    }

    let id: UUID
    let subjectID: UUID
    var version: Int
    let finished: Bool
    let outdated: Bool
    let settings: Settings
    let readingItems: [TutorReading]?
    let goalSource: GoalSource?
    let objective: CloudLearningObjective
    let board: TutorBoard
    var work: TutorBoardWork
    var draft: String
    let caseKind: String
    let canRestore: Bool
    var canCorrectVoice: Bool?
    let correctableVoiceVersion: Int?
    var canUndoCorrection: Bool?
    let awaitingProblem: Bool?
    let wrapped: Bool?
    let nextGoal: NextGoal?
    let guidedTopic: GuidedTopic?
    let sessionArc: SessionArc?
    let naturalVoice: Bool?
    let liveChannelID: Int?
    let liveProgress: LiveProgress?
    let liveCoverage: LiveCoverage?
    let liveQuestion: LiveQuestion?
    let notebookPage: NotebookPage?
    let liveQuestionRetired: Bool?
    let liveGoal: NextGoal?
    let liveTaskPending: Bool?
    let liveFocus: String?
    var graphInk: CloudJSON?
    let pendingTransitionID: String?
    let canResolveTransition: Bool?
    let liveAdviser: Bool?
    let liveIllustrations: Bool?
    let reuseOpeningPlan: Bool?
    let liveBrief: String?
    let livePlan: LivePlan?
    let liveSignoff: String?
    let liveAdjustment: String?
    let liveRepair: LiveRepair?
    let nextPractice: NextPractice?
    let voiceRecap: VoiceRecap?
    let applications: [Application]?
    let partialObservations: [PartialObservation]?
    let instructionActive: Bool?
    let canShowStep: Bool?
    let canTryExample: Bool?
    let acceptsConstruction: Bool?
    let sharedConstruction: Int?
    let checksGrouping: Bool?
    let presentedGrouping: Int?
    let checkedPoints: [TutorBoardWork.Position]?
    let constructionQuestion: String?
    let constructionNeedsReasoning: Bool?
    let detour: String?
    let detourReason: String?
    let suggestion: Suggestion?
    let history: [Message]
    let progress: [Progress]
    let proficiency: TutorProficiency?
    let difficulties: [TutorProficiency.Difficulty]?
    let gaps: [TutorStartCatalog.Gap]
    let diagnostics: TutorDiagnosticStatus?
    var audioReview: TutorAudioReviewSummary?
    private let recognitions: [Recognition]?

    // Board requests and corrections belong to the prepared lesson step.
    // A saved transcript must never change that identity.
    var current: Message? { history.last { $0.role == "tutor" && !$0.isLive } }

    var exerciseRetired: Bool {
        liveQuestionRetired == true || sessionArc?.invitingQuestions == true || sessionArc?.phase == "closing"
    }

    var liveQuestionPhraseID: UUID? {
        guard let liveQuestion else { return nil }
        return history.last { $0.role == "tutor" && $0.version == liveQuestion.version }?.phraseID
    }

    var dialogue: [Message] { dialogue(keepingOriginals: false) }

    /// Keep dialogue chronological. Collapse only adjacent copies from the
    /// two paths, never repetitions that the same speaker actually made.
    func dialogue(keepingOriginals: Bool) -> [Message] {
        guard history.contains(where: \.isLive) else { return history }
        var lines: [Message] = []
        var index = history.startIndex
        while index < history.endIndex {
            let first = history[index]
            index += 1
            guard index < history.endIndex, first.role == history[index].role,
                  first.isLive != history[index].isLive else {
                lines.append(first)
                continue
            }
            let live = first.isLive ? first : history[index]
            var prepared = first.isLive ? history[index] : first
            let same = prepared.comparableText == live.comparableText
            // Live can rephrase the opening or add a follow-up to a tool
            // result. A prepared line should not appear as a second question.
            let spokenPrompt = !first.isLive && first.role == "tutor" &&
                (first.action == "start" || live.text.hasPrefix(first.text + " "))
            guard same || (spokenPrompt && !keepingOriginals) else {
                lines.append(first)
                continue
            }
            // Keep the source links on an identical question and the editable
            // identity on an answer. Each event participates in one pair.
            if same, live.role == "tutor", let reactions = live.acknowledgments, !reactions.isEmpty {
                prepared.acknowledgments = reactions
            }
            let keepLive = !same || (live.role == "student" && live.version == liveProgress?.correctableVersion)
            lines.append(keepLive ? live : prepared)
            index += 1
        }
        return lines
    }

    var liveConversationAdvanced: Bool {
        guard let last = history.last, last.isLive else { return false }
        guard let current else { return true }
        // Only the initial reading of the current prompt can leave the
        // on-screen question in place.
        return last.role != "tutor" || history.dropLast().last?.id != current.id ||
            last.comparableText != current.comparableText
    }
    var restricted: Bool { !settings.sourceIDs.isEmpty }
    var supportsTopicOverview: Bool {
        liveIllustrations == true && settings.mode == "topic" && settings.voiceVersion?.uses022Teaching == true &&
            guidedTopic != nil && settings.scope != "required" && !restricted
    }
    var editable: Bool { !finished && !outdated }

    var skillHistory: TutorProficiency? {
        guard !outdated, awaitingProblem != true, let proficiency,
              proficiency.objectiveID == objective.id, proficiency.objectiveVersion == objective.version,
              let criteria = proficiency.criteria, criteria.contains(where: { $0.latest != nil }) else { return nil }
        return proficiency
    }

    func comparison(for criterion: String, version: Int) -> String? {
        guard let skill = skillHistory?.criteria?.first(where: { $0.criterionID == criterion }),
              skill.best?.sessionID == id, skill.best?.version == version else { return nil }
        return skill.comparison
    }

    static func supportLabel(_ kinds: [String]?) -> String {
        "With " + supportDescription(kinds)
    }

    static func supportDescription(_ kinds: [String]?) -> String {
        let names = (kinds ?? []).compactMap { kind -> String? in
            switch kind {
            case "hint": "a hint"
            case "notes": "your notes"
            case "explanation": "an explanation"
            case "practice": "prerequisite practice"
            case "step": "a worked step"
            case "comparison": "a comparison row"
            case "slope": "the slope shown"
            case "clue": "a clue from Tutor"
            default: nil
            }
        }
        return names.isEmpty ? "help" : names.formatted(.list(type: .and))
    }

    /// Keep a demonstrated part visible without labeling the entire skill
    /// as learned. Older evidence stays available for inspection or removal.
    var reviewParts: (current: [PartialObservation], earlier: [PartialObservation]) {
        var seen = Set<String>(), current: [PartialObservation] = [], earlier: [PartialObservation] = []
        let observations = partialObservations ?? []
        for part in observations {
            let superseded = part.current.map { !$0 } ?? (recognitions?.contains { $0.criterionIDs.contains(part.criterionID) } == true ||
                progress.contains { $0.criterionID == part.criterionID && $0.latest?.result == "met" })
            // Older observations had no summary. Present a shared open
            // point once, preferring the learner's reasoning to a label.
            let strongerExample = part.summary?.isEmpty != false && part.covered == "name" &&
                observations.contains { $0.current != false && $0.criterionID == part.criterionID && $0.open == part.open && $0.covered != "name" }
            let key = part.summary?.isEmpty == false ? "shown/" + part.covered : "open/" + part.open
            if !superseded && !strongerExample && seen.insert(part.criterionID + "/" + key).inserted {
                current.append(part)
            } else {
                earlier.append(part)
            }
        }
        return (current, earlier)
    }

    // The server reconciles a claim once, including corrections on linked
    // exercises. For a previous server, fall back to the last known version
    // of each skill. Never promote part of an older combined sentence.
    var reviewNotes: (shown: [Recognition], open: [Recognition], earlier: [Recognition]) {
        var seen = Set<String>(), shown: [Recognition] = [], open: [Recognition] = [], earlier: [Recognition] = []
        for note in (recognitions ?? []).reversed() {
            let current = note.current ?? note.criterionIDs.allSatisfy { id in
                !seen.contains(id) && !progress.contains { item in
                    item.criterionID == id && (item.latest?.version ?? 0) > note.version && item.latest?.result != "unclear"
                }
            }
            seen.formUnion(note.criterionIDs)
            if !current { earlier.append(note) }
            else if note.revisit { open.append(note) }
            else { shown.append(note) }
        }
        return (shown, open, earlier)
    }

    var practiceSuggestion: String? {
        // An unassessed voice lesson can carry a private marking criterion
        // as a routing fallback. Never put that in the follow-up chooser.
        if finished, voiceRecap != nil { return nil }
        if finished, let next = sessionArc?.next, !next.isEmpty { return next }
        if let nextPractice { return nextPractice.suggestion }
        if let note = reviewNotes.open.first { return note.nextStep }
        if let note = reviewNotes.shown.first { return note.nextStep }
        if let item = progress.first(where: { $0.latest != nil && !$0.independent }) { return item.meaning }
        if let item = progress.first(where: { $0.latest == nil }) { return item.meaning }
        return nil
    }
}

nonisolated enum TutorAction: String, Sendable {
    case ask, answer, check, voice, hint, explain, showStep, next, detour, stay
    case restore, finish, save, challenge, preferences, later, advanceGoal
    case resume = "return"

    var switchesActivity: Bool {
        switch self {
        case .showStep, .next, .detour, .resume, .restore, .finish, .advanceGoal: true
        default: false
        }
    }

    var submitsText: Bool { self == .ask || self == .answer || self == .check }
}

extension TutorBoardWork {
    nonisolated func fits(_ board: TutorBoard) -> Bool {
        if let program = board.sketch?.scene?.program {
            guard let canvas, program.accepts(canvas) else { return false }
        } else if canvas != nil { return false }
        if board.sketch != nil {
            guard board.kind == "diagram", board.edges.isEmpty, board.pointer == nil, selected.isEmpty,
                  board.axes == nil, board.points.isEmpty, board.rows.isEmpty, board.columns.isEmpty else { return false }
        }
        if let step = board.progression {
            guard ["equation", "steps"].contains(board.kind), (1...6).contains(step.count),
                  (1...step.count).contains(step.index), board.items.count == step.index,
                  let ui = board.ui, ui.fields.count == 1, ui.fields.first?.kind == .text,
                  ui.groups.isEmpty, ui.pieces.isEmpty, let activity, activity.fits(ui) else { return false }
        } else if board.kind == "activity" {
            guard let ui = board.ui, let activity, activity.fits(ui) else { return false }
        } else if activity != nil || board.ui != nil { return false }
        if let reaction = board.reaction {
            guard board.kind == "table", reaction.formulas.count == board.columns.count,
                  reaction.coefficients(cells) != nil, reaction.coefficients(board.rows) != nil else { return false }
        }
        if let drawing = board.drawing {
            guard board.kind == "graph", let axes = board.axes, axes.xMin < axes.xMax, axes.yMin < axes.yMax,
                  drawing.motion.count == board.points.count, drawing.series.count <= 6,
                  drawing.annotations.count <= 6, points.count == board.points.count else { return false }
            if let track = drawing.track {
                guard points.indices.contains(track.index), board.points[track.index].movable,
                      track.accepts(points[track.index], on: axes),
                      track.kind != .secant || (track.index == 1 && points.count == 2 &&
                        !board.points[0].movable && track.samples.contains(points[0])) else { return false }
            }
            for (i, p) in points.enumerated() {
                let motion = board.motion(i)
                guard (axes.xMin...axes.xMax).contains(p.x), (axes.yMin...axes.yMax).contains(p.y),
                      motion.changesX || p.x == board.points[i].x,
                      motion.changesY || drawing.track?.index == i || p.y == board.points[i].y else { return false }
            }
        }
        if board.connectsIdeas {
            guard let links, selected.isEmpty, (2...6).contains(board.items.count), board.edges.isEmpty,
                  links.count <= Self.maxLinks, Set(links).count == links.count,
                  links.allSatisfy({ $0.fits(board) }) else { return false }
        } else if links != nil { return false }
        return points.count == board.points.count && cells.count == board.rows.count &&
        cells.allSatisfy { $0.count == board.columns.count } &&
        selected.allSatisfy { board.items.indices.contains($0) } &&
        strokes.count <= Self.maxStrokes && strokes.allSatisfy { $0.count <= Self.maxSamples }
    }

    /// Encode exact positions without a JSON round trip for every ink sample.
    @concurrent nonisolated func wireValue() async -> CloudJSON {
        func position(_ p: Position) -> CloudJSON { .object(["x": .number(p.x), "y": .number(p.y)]) }
        var fields: [String: CloudJSON] = [
            "points": .array(points.map(position)),
            "selected": .array(selected.map { .number($0) }),
            "cells": .array(cells.map { .array($0.map(CloudJSON.string)) }),
            "strokes": .array(strokes.map { .array($0.map(position)) })
        ]
        if let links {
            fields["links"] = .array(links.map { .object(["from": .number($0.from), "to": .number($0.to)]) })
        }
        if let canvas { fields["canvas"] = .array(canvas.map { .number($0) }) }
        if let activity { fields["activity"] = activity.wire }
        return .object(fields)
    }

    nonisolated func changed(on board: TutorBoard) -> Bool {
        if canvas != board.sketch?.scene?.program?.initial { return true }
        if !selected.isEmpty || links?.isEmpty == false || points != TutorBoardWork(board: board).points ||
            activity != board.ui?.empty { return true }
        return !cells.elementsEqual(board.rows) { row, original in
            row.elementsEqual(original) { cell, initial in
                cell == initial || cell.trimmingCharacters(in: .whitespacesAndNewlines) ==
                    initial.trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
    }
}
