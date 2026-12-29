import SwiftUI

enum TutorPanel: String, Identifiable {
    case reading = "Reading"
    case conversation = "Conversation"
    case progress = "Goal and progress"
    case preferences = "Session settings"
    case diagnostics = "Diagnostics"
    case audioReview = "Audio review"
    var id: String { rawValue }
}

struct TutorPanelView: View {
    let panel: TutorPanel
    let model: TutorSessionController
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var scope: String
    @State private var practice: String
    @State private var feedback: String
    @State private var voiceOptions: TutorVoiceOptions

    init(panel: TutorPanel, model: TutorSessionController) {
        self.panel = panel
        self.model = model
        let settings = model.lesson.settings
        self.scope = settings.scope
        self.practice = settings.practice
        self.feedback = settings.feedback
        self.voiceOptions = model.voiceOptions
    }

    var body: some View {
        if panel == .diagnostics {
            TutorDiagnosticsView(model: model)
        } else if panel == .audioReview {
            TutorAudioReviewView(model: model)
        } else {
            NavigationStack {
                content
                    .navigationTitle(panel.rawValue)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        if panel == .preferences {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Cancel") { dismiss() }
                                    .disabled(model.action == .preferences)
                            }
                            ToolbarItem(placement: .confirmationAction) {
                                Button {
                                    if !teachingModified {
                                        model.applyVoiceOptions(voiceOptions)
                                        dismiss()
                                        return
                                    }
                                    let settings = TutorTeachingSettings(scope: scope, practice: practice, feedback: feedback)
                                    model.submit(.preferences, extra: ["preferences": settings.json])
                                } label: {
                                    ActionProgressLabel(title: "Apply", isBusy: model.action == .preferences, busyTitle: "Applying…")
                                }
                                .disabled(!model.canAct || (teachingModified ? model.tooLong : voiceOptions == model.voiceOptions))
                            }
                        } else {
                            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                        }
                    }
                    .onChange(of: model.action) { old, new in
                        if panel == .preferences, old == .preferences, new == nil, model.error == nil {
                            model.applyVoiceOptions(voiceOptions)
                            dismiss()
                        }
                    }
            }
            .interactiveDismissDisabled((panel == .preferences && model.action == .preferences) ||
                                        (panel == .reading && model.action == .save))
        }
    }

    private var teachingModified: Bool {
        let settings = model.lesson.settings
        return scope != settings.scope || practice != settings.practice || feedback != settings.feedback
    }

    @ViewBuilder private var content: some View {
        if panel == .reading {
            TutorLessonReadings(model: model)
        } else if panel == .conversation {
            TutorConversation(model: model)
        } else if panel == .progress {
            List {
                if let error = model.error { InlineErrorMessage(message: error) }
                TutorProgressContent(model: model)
            }
        } else {
            Form {
                Section {
                    TutorTeachingPreferences(scope: $scope, practice: $practice, feedback: $feedback)
                }
                .disabled(model.action == .preferences)
                Section {
                    if !model.lesson.restricted {
                        NavigationLink {
                            TutorVoiceSettings(options: $voiceOptions, inCall: model.voice.active || model.voice.connecting)
                        } label: {
                            LabeledContent("Tutor voice", value: voiceOptions.summary)
                        }
                        .disabled(model.action == .preferences)
                    }
                    if let reading = model.lesson.settings.reading {
                        LabeledContent("Reading", value: reading.item(in: library.subjectMaterials)?.text("title") ?? model.lesson.objective.title)
                    } else {
                        LabeledContent("Sources", value: model.lesson.restricted ? "Selected notes only" : "Supplement as needed")
                    }
                }
                Section {
                    NavigationLink("Developer settings") {
                        Form {
                            if !model.lesson.restricted { LabeledContent("Voice", value: "GPT Live 1.2") }
                            if let version = model.lesson.settings.teachingPolicy {
                                LabeledContent("Tutor version", value: version.title)
                            }
                            LabeledContent("Teaching model", value: "GPT-6.1 Terra · Medium")
                        }
                        .navigationTitle("Developer settings")
                    }
                }
                if let error = model.error { InlineErrorMessage(message: error) }
            }
        }
    }
}

struct TutorConversation: View {
    let model: TutorSessionController
    @Environment(\.dismiss) private var dismiss
    @State private var correction: TutorSession.Message?
    @State private var evidence: EvidencePresentation?

    var body: some View {
        let dialogue = model.lesson.dialogue(keepingOriginals: true)
        ScrollViewReader { reader in
            List(dialogue) { message in
                VStack(alignment: .leading) {
                    Text(message.role == "tutor" ? "Tutor" : message.isLive ? "You · Live" : message.action == "voice" ? "You · Transcript" : "You")
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    if message.role == "tutor" {
                        TutorBoardText(message.text).textSelection(.enabled)
                    } else {
                        Text(verbatim: message.text).textSelection(.enabled)
                    }
                    if let reactions = message.acknowledgments, !reactions.isEmpty {
                        Text("You · \(reactions.joined(separator: " · "))")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    if message.supplemental {
                        Label(message.action == "next" ? "Supplementary example" : "Supplementary explanation", systemImage: "book")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    if model.canRevise(message) {
                        Button(message.isLive ? "Correct answer" : "Correct transcript", systemImage: "pencil") { correction = message }
                            .buttonStyle(.borderless)
                    }
                    if model.lesson.settings.reading == nil, !message.citations.isEmpty {
                        Button {
                            if message.version == model.lesson.current?.version { model.revealSupport() }
                            evidence = EvidencePresentation(references: message.citations)
                        } label: {
                            Label("View notes", systemImage: "text.quote")
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityHint(message.version == model.lesson.current?.version && model.editable
                                           ? "Opening these passages counts as help on this problem." : "")
                    }
                }
            }
            .listStyle(.plain)
            .onAppear {
                if let id = dialogue.last?.id { reader.scrollTo(id, anchor: .bottom) }
            }
        }
        .overlay {
            if dialogue.isEmpty {
                ContentUnavailableView("No messages yet", systemImage: "text.bubble")
            }
        }
        .sheet(item: $evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
        .confirmationDialog(correction?.isLive == true ? "Correct this answer?" : "Return to this question?", isPresented: Binding(
            get: { correction != nil }, set: { if !$0 { correction = nil } }
        ), titleVisibility: .visible, presenting: correction) { message in
            Button(message.isLive ? "Edit answer" : "Edit transcript") {
                guard model.canRevise(message) else { return }
                model.revise(message)
                dismiss()
            }
            Button("Cancel", role: .cancel) {}
        } message: { message in
            if model.lesson.settings.reading != nil {
                Text("Edit what Tutor heard, then send it again.")
            } else if message.isLive {
                Text("Tutor will reopen this answer as a draft and withdraw any assessment based on it.")
            } else {
                Text("Tutor will withdraw the reply and any progress it recorded. You can edit what it heard before sending again.")
            }
        }
    }
}

/// A checked source behind one assessed goal. The lesson may have used
/// separate practice examples, so don't imply the tutor quoted this line.
private struct TutorGoalSource: View {
    let source: TutorSession.GoalSource
    let subjectID: UUID
    let finalGoal: Bool
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        if library.loadedSubjectID == subjectID,
           let item = library.subjectMaterials.first(where: {
               $0.cloudID == source.id && $0.text("version") == source.version
           }),
           let file = library.sources.first(where: { $0.cloudID == source.sourceID }) {
            Section(finalGoal ? "Source for the final goal" : "Source for this goal") {
                VStack(alignment: .leading, spacing: 8) {
                    let name = file.text("title")
                    Text(source.page.map { name + " · Page \($0)" } ?? name)
                        .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    if source.equation == true {
                        TutorBoardText(source.text, equation: true).textSelection(.enabled)
                    } else {
                        Text(verbatim: source.text).textSelection(.enabled)
                    }
                }
                NavigationLink {
                    MaterialDetail(items: [item], segmentID: source.segmentID)
                } label: {
                    Label("Read in context", systemImage: "book")
                }
            }
        }
    }
}

struct TutorProgressContent: View {
    let model: TutorSessionController
    var reviewingEarlierGoal = false
    var voiceReview: TutorSessionRecap?

    private var lesson: TutorSession { model.lesson }
    private var assessed: [TutorSession.Progress] { lesson.progress.filter { $0.latest != nil } }
    private var reviewedGoals: [TutorSession.SessionArc.Goal] {
        guard lesson.finished, !reviewingEarlierGoal, !lesson.outdated else { return [] }
        return lesson.sessionArc?.goals ?? []
    }
    // A guided session can cover several objectives. Only its final review
    // shows the shared recap. An earlier link stays about that step alone.
    private var recap: String? {
        guard lesson.finished, !reviewingEarlierGoal, !lesson.outdated, lesson.awaitingProblem != true,
              let summary = lesson.sessionArc?.summary, !summary.isEmpty else { return nil }
        return summary
    }

    private var goal: String {
        if recap != nil, let outcome = lesson.sessionArc?.outcome, !outcome.isEmpty { return outcome }
        return lesson.objective.title
    }

    private var goalHeading: LocalizedStringKey {
        if recap != nil, goal == lesson.guidedTopic?.title { return "Session summary" }
        if recap != nil { return "Session goal" }
        guard let topic = lesson.guidedTopic else { return "Session goal" }
        if reviewingEarlierGoal || (lesson.finished && topic.earlier.isEmpty) { return "Goal" }
        return lesson.finished ? "Final goal" : "Current goal"
    }

    // The recap can combine feedback from the last exercise and an earlier
    // goal. Avoid printing the same paragraph again above its evidence.
    private func inRecap(_ reason: String) -> Bool {
        if !reviewedGoals.isEmpty { return reviewedGoals.contains { $0.detail == reason && !reason.isEmpty } }
        guard let recap, !reason.isEmpty else { return false }
        return recap.components(separatedBy: "\n\n").contains {
            $0 == reason || $0.hasSuffix(" · " + reason)
        }
    }

    var body: some View {
        let notes = lesson.reviewNotes
        let parts = lesson.reviewParts
        let highlights = recap != nil ? lesson.sessionArc?.highlights ?? [] : []
        let featured = notes.shown.first { reviewedGoals.isEmpty && highlights.isEmpty && $0.summary == recap }
        if lesson.awaitingProblem != true {
            if !reviewedGoals.isEmpty {
                Section("Session summary") {
                    ForEach(reviewedGoals) { step in
                        if step.id == lesson.id {
                            TutorGoalSummary(step: step)
                        } else {
                            NavigationLink {
                                TutorSessionView(subjectID: lesson.subjectID, sessionID: step.sessionID,
                                                 startVoice: false, reviewingEarlierGoal: true)
                            } label: { TutorGoalSummary(step: step) }
                        }
                    }
                }
            } else {
                Section(goalHeading) {
                    if highlights.isEmpty || goal != lesson.guidedTopic?.title {
                        Text(goal).font(.headline).accessibilityAddTraits(.isHeader)
                    }
                    if !highlights.isEmpty {
                        ForEach(highlights, id: \.detail) { item in
                            VStack(alignment: .leading) {
                                Text(item.topic).font(.headline)
                                Text(item.detail).textSelection(.enabled)
                                if item.kind == "assisted" {
                                    Label("With help", systemImage: "lifepreserver")
                                        .font(.footnote).foregroundStyle(.secondary)
                                } else if item.kind == "revisit" {
                                    Label("Worth revisiting", systemImage: "arrow.triangle.2.circlepath")
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    } else if let featured {
                        TutorConversationNote(model: model, note: featured)
                    } else if let recap, recap != goal {
                        Text(recap).textSelection(.enabled)
                    }
                    if lesson.editable, let detour = lesson.detour {
                        VStack(alignment: .leading) {
                            Text(detour)
                            if let reason = lesson.detourReason, !reason.isEmpty && reason != detour {
                                Text(reason).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                    if recap == nil { skillHistory }
                }
            }
            if !lesson.settings.question.isEmpty && lesson.settings.question != goal {
                Section("Your question") { Text(lesson.settings.question).textSelection(.enabled) }
            }
            if lesson.finished, !lesson.outdated, let source = lesson.goalSource {
                TutorGoalSource(source: source, subjectID: lesson.subjectID,
                                finalGoal: !reviewingEarlierGoal && lesson.guidedTopic?.earlier.isEmpty == false)
            }
            TutorAssessmentStatus(model: model, earlierGoal: reviewingEarlierGoal)
        }
        if let voiceReview { voiceReview }
        let hasEvidence = !assessed.isEmpty || !notes.shown.isEmpty || !notes.open.isEmpty ||
            !parts.current.isEmpty || lesson.applications?.isEmpty == false
        if recap != nil || !reviewedGoals.isEmpty {
            nextPractice(hasEvidence: hasEvidence)
            if reviewedGoals.isEmpty && lesson.guidedTopic?.earlier.isEmpty == false && lesson.objective.title != goal {
                Section("Final goal") {
                    Text(lesson.objective.title).font(.headline)
                    skillHistory
                }
            } else if lesson.skillHistory != nil {
                Section { skillHistory }
            }
        }
        let remaining = notes.shown.filter { $0.version != featured?.version }
        if !remaining.isEmpty {
            Section("In conversation") {
                ForEach(remaining) { note in
                    TutorConversationNote(model: model, note: note, summarized: inRecap(note.summary))
                }
            }
        }
        if !parts.current.isEmpty {
            Section("Partly shown") {
                ForEach(parts.current) { part in
                    TutorPartialNote(model: model, part: part, summarized: inRecap(part.summary ?? ""))
                }
            }
        }
        if let links = lesson.applications, !links.isEmpty {
            Section("Connections you made") {
                ForEach(links) { link in
                    VStack(alignment: .leading) {
                        Text(link.topic).font(.headline)
                        TutorConversationNote(model: model, note: link.recognition,
                                              targetSessionID: link.targetSessionID)
                    }
                }
            }
        }
        if !notes.open.isEmpty {
            Section("Open questions") {
                ForEach(notes.open) { note in
                    TutorConversationNote(model: model, note: note, summarized: inRecap(note.summary))
                }
            }
        }
        if !assessed.isEmpty {
            Section(lesson.guidedTopic == nil ? "Checks this session" : "Checks for this goal") {
                ForEach(assessed) { item in
                    if let observation = item.latest {
                        assessment(item, observation: observation)
                    }
                }
            }
        }
        if reviewedGoals.isEmpty { earlierGoals }
        if recap == nil && reviewedGoals.isEmpty { nextPractice(hasEvidence: hasEvidence) }
        if !notes.earlier.isEmpty || !parts.earlier.isEmpty {
            Section {
                DisclosureGroup("Earlier observations") {
                    ForEach(notes.earlier) { note in
                        TutorConversationNote(model: model, note: note)
                    }
                    ForEach(parts.earlier) { part in
                        TutorPartialNote(model: model, part: part)
                    }
                }
            }
        }
    }

    @ViewBuilder private var skillHistory: some View {
        if let history = lesson.skillHistory {
            NavigationLink {
                TutorSkillHistory(lesson: lesson, proficiency: history)
            } label: {
                VStack(alignment: .leading) {
                    Text("Skill history across sessions")
                    TutorProficiencySummary(proficiency: history)
                }
            }
        }
    }

    @ViewBuilder private var earlierGoals: some View {
        if !reviewingEarlierGoal, let topic = lesson.guidedTopic, !topic.earlier.isEmpty {
            Section("Earlier in this session") {
                ForEach(topic.earlier) { goal in
                    TutorEarlierGoalLink(subjectID: lesson.subjectID, goal: goal,
                        unresolved: lesson.liveProgress?.issues?.filter { $0.sessionID == goal.sessionID }
                            .reduce(0) { $0 + $1.count } ?? 0)
                }
            }
        }
    }

    @ViewBuilder private func nextPractice(hasEvidence: Bool) -> some View {
        if !reviewingEarlierGoal && lesson.finished && !lesson.outdated && lesson.awaitingProblem != true &&
            (lesson.liveProgress?.pending ?? 0) == 0 && model.earlierPending == 0 {
            Section {
                if hasEvidence || recap != nil || !reviewedGoals.isEmpty,
                   let suggestion = lesson.practiceSuggestion, !suggestion.isEmpty, !inRecap(suggestion) {
                    Text(suggestion)
                }
                PracticeHandoff(target: lesson.practiceTarget)
                    .disabled(model.action != nil || model.retryingAssessments)
                NavigationLink {
                    TutorStartView(continuing: lesson)
                } label: {
                    Label("Continue with Tutor", systemImage: StudyTool.tutor.icon)
                }
                .disabled(model.action != nil || model.retryingAssessments)
            } header: {
                if let topic = lesson.sessionArc?.nextTopic, !topic.isEmpty {
                    Text("Next practice · \(topic)")
                } else {
                    Text("Next practice")
                }
            }
        }
    }

    private func assessment(_ item: TutorSession.Progress, observation: TutorSession.Observation) -> some View {
        let symbol = observation.result != "met" ? "circle.dotted" : observation.assisted ? "lifepreserver" : "checkmark.circle"
        let summarized = inRecap(observation.reason)
        return VStack(alignment: .leading) {
            Label(TutorSession.Progress.label(result: observation.result, assisted: observation.assisted,
                                              caseKind: observation.caseKind), systemImage: symbol)
                .font(.subheadline.weight(.semibold))
            Text(observation.reason.isEmpty || summarized ? item.meaning : observation.reason)
            if let comparison = lesson.comparison(for: item.criterionID, version: observation.version) {
                Text(comparison).font(.callout)
            } else if let earlier = item.earlierSuccess {
                Text(earlier).font(.callout)
            }
            DisclosureGroup("Review latest evidence") {
                VStack(alignment: .leading, spacing: 8) {
                    if !observation.reason.isEmpty && item.meaning != observation.reason {
                        Text(summarized ? observation.reason : item.meaning).foregroundStyle(.secondary)
                    }
                    if !observation.evidence.isEmpty { Text(observation.evidence).textSelection(.enabled) }
                    if !observation.alternative.isEmpty && observation.alternative != observation.reason {
                        Text("Another possibility").font(.subheadline).foregroundStyle(.secondary)
                        Text(observation.alternative)
                    }
                    if observation.assisted {
                        Label(TutorSession.supportLabel(observation.support), systemImage: "lifepreserver")
                            .foregroundStyle(.secondary)
                    }
                    if observation.hasSample == true {
                        TutorWorkLink(sessionID: lesson.id, version: observation.version)
                    }
                    if model.editable || model.lesson.finished {
                        TutorExcludeObservation(model: model, version: observation.version,
                                                criterionID: observation.criterionID, explanation: observation.reason)
                            .id(observation.version)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 8)
            }
            .font(.callout)
            .frame(minHeight: 44)
        }
    }
}

private struct TutorAssessmentStatus: View {
    let model: TutorSessionController
    let earlierGoal: Bool
    @State private var confirmation: Confirmation?

    private struct Confirmation {
        let retry: TutorSession.LiveProgress.Retry
        let connection: UUID
        let account: String
    }

    var body: some View {
        let lesson = model.lesson
        let review = lesson.liveProgress
        let pending = (review?.pending ?? 0) + (earlierGoal ? 0 : model.earlierPending)
        let issues = review?.issues?.filter { !earlierGoal || $0.sessionID == lesson.id }
        let unresolved = issues?.reduce(0) { $0 + $1.count } ?? review?.unresolved ?? 0
        if pending > 0 || unresolved > 0 {
            Section(earlierGoal ? "Spoken answers" : "Spoken answers this session") {
                if pending > 0 {
                    Label(pending == 1 ? "1 answer pending review" : "\(pending) answers pending review",
                          systemImage: "clock")
                }
                if unresolved > 0 {
                    VStack(alignment: .leading) {
                        Text(unresolved == 1 ? "1 answer saved without an assessment" :
                             "\(unresolved) answers saved without an assessment")
                        ForEach(Array(Set(issues?.compactMap(\.message) ?? [])).sorted(), id: \.self) {
                            Text($0).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if !earlierGoal, lesson.finished, !lesson.outdated, pending == 0,
                       let retry = review?.retry, retry.count > 0 {
                        retryButton(retry)
                    }
                }
            }
        }
    }

    @ViewBuilder private func retryButton(_ retry: TutorSession.LiveProgress.Retry) -> some View {
        if let connection = model.assessmentConnection {
            Button {
                confirmation = Confirmation(retry: retry, connection: connection.id, account: connection.account)
            } label: {
                ActionProgressLabel(title: retry.count == 1 ? "Retry assessment" : "Retry \(retry.count) assessments",
                                    isBusy: model.retryingAssessments, busyTitle: "Requesting review…")
            }
            .disabled(!model.canCorrect)
            .alert("Retry with ChatGPT?", isPresented: Binding(
                get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }
            ), presenting: confirmation) { request in
                Button("Cancel", role: .cancel) {}
                Button("Retry") { model.retryAssessments(request.retry, connection: request.connection) }
            } message: { request in
                Text(request.retry.count == 1 ?
                     "Sending this saved answer and its lesson context uses the ChatGPT allowance for \(request.account)." :
                     "Sending \(request.retry.count) saved answers and their lesson context uses the ChatGPT allowance for \(request.account).")
            }
        } else {
            Text("Select a ChatGPT connection in Account to retry.").foregroundStyle(.secondary)
        }
    }
}

private func goalStatus(demonstrated: Int, assisted: Int, developing: Int, revisit: Int,
                        pending: Int = 0, unresolved: Int) -> String {
    var counts: [String] = []
    if demonstrated > 0 {
        counts.append(demonstrated == 1 ? "1 skill shown" : "\(demonstrated) skills shown")
    }
    if assisted > 0 { counts.append(assisted == 1 ? "1 skill shown with help" : "\(assisted) skills shown with help") }
    if revisit > 0 { counts.append("\(revisit) to revisit") }
    if developing > 0 { counts.append(developing == 1 ? "1 skill partly shown" : "\(developing) skills partly shown") }
    if pending > 0 { counts.append("\(pending) pending review") }
    if unresolved > 0 { counts.append("\(unresolved) unassessed") }
    return counts.isEmpty ? "No assessment recorded" : counts.joined(separator: " · ")
}

private struct TutorEarlierGoalLink: View {
    let subjectID: UUID
    let goal: TutorSession.GuidedTopic.EarlierGoal
    let unresolved: Int

    private var summary: String {
        goalStatus(demonstrated: goal.demonstrated, assisted: goal.assisted, developing: goal.developing ?? 0,
                   revisit: goal.revisit, pending: goal.pending, unresolved: unresolved)
    }

    var body: some View {
        NavigationLink {
            TutorSessionView(subjectID: subjectID, sessionID: goal.sessionID, startVoice: false,
                             reviewingEarlierGoal: true)
        } label: {
            VStack(alignment: .leading) {
                Text(goal.objectiveTitle).foregroundStyle(.primary)
                Text(summary).font(.subheadline).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

private struct TutorGoalSummary: View {
    let step: TutorSession.SessionArc.Goal

    private var status: String {
        if let evidence = step.evidence, !evidence.isEmpty, let total = step.total {
            let shown = evidence.count { $0.kind == "demonstrated" }
            let assisted = evidence.count { $0.kind == "assisted" }
            let developing = evidence.count { $0.kind == "developing" }
            let revisit = evidence.count { $0.kind == "revisit" }
            let unresolved = max(0, total - shown - assisted - developing - revisit)
            if unresolved > 0 || Set(evidence.map(\.kind)).count > 1 {
                return goalStatus(demonstrated: shown, assisted: assisted, developing: developing,
                                  revisit: revisit, unresolved: unresolved)
            }
        }
        return switch step.kind {
        case "demonstrated": step.singleTask == true ? "Shown on one task" : "Skill shown"
        case "assisted": "Shown with help"
        case "developing": "Partly shown"
        case "revisit": "Worth revisiting"
        case "skipped": "Skipped"
        case "pending": "Review pending"
        case "unassessed": "No assessment recorded"
        case "unavailable": "Goal changed"
        default: "No conclusion yet"
        }
    }

    var body: some View {
        VStack(alignment: .leading) {
            Text(step.topic).font(.headline)
            if let detail = step.detail, !detail.isEmpty {
                Text(detail)
            } else if step.objective != step.topic {
                Text(step.objective)
            }
            Text(status).font(.subheadline).foregroundStyle(.secondary)
        }
        .foregroundStyle(.primary)
        .accessibilityElement(children: .combine)
    }
}

// A row-wide navigation link also intercepts taps on the disclosure header.
private struct TutorWorkLink: View {
    let sessionID: UUID
    let version: Int
    @State private var reviewing = false

    var body: some View {
        Button { reviewing = true } label: {
            Label("View your work", systemImage: "doc.text.magnifyingglass").frame(minHeight: 44)
        }
        .buttonStyle(.borderless)
        .tint(.primary)
        .sheet(isPresented: $reviewing) {
            NavigationStack {
                TutorExampleView(sessionID: sessionID, version: version)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { reviewing = false }
                        }
                    }
            }
        }
    }
}

private struct TutorPartialNote: View {
    let model: TutorSessionController
    let part: TutorSession.PartialObservation
    var summarized = false

    var body: some View {
        let summary = part.summary.flatMap { $0.isEmpty ? nil : $0 }
        let words = part.evidence.joined(separator: " · ")
        VStack(alignment: .leading) {
            if let summary, !summarized {
                Text(summary).textSelection(.enabled)
            } else if summary == nil {
                // Older sessions only retained the evidence itself. The
                // full rubric would imply the learner showed every part.
                Text("“\(words.count > 120 ? String(words.prefix(117)) + "…" : words)”").textSelection(.enabled)
            }
            LabeledContent("Still to check", value: part.open.capitalized)
                .font(.subheadline)
            if part.assisted {
                Label("With help", systemImage: "lifepreserver").font(.footnote).foregroundStyle(.secondary)
            }
            DisclosureGroup {
                if summary != nil || words.count > 120 {
                    Text(words).font(.callout).textSelection(.enabled)
                }
                TutorWorkLink(sessionID: model.lesson.id, version: part.version)
                TutorExcludeObservation(model: model, version: part.version, criterionID: part.criterionID,
                                        explanation: summary ?? words,
                                        conversation: true, part: true)
            } label: {
                Text("Review this answer")
                    .accessibilityLabel("Review answer about \(part.open)")
                    .frame(minHeight: 44)
            }
        }
    }
}

private struct TutorConversationNote: View {
    let model: TutorSessionController
    let note: TutorSession.Recognition
    var summarized = false
    var targetSessionID: UUID?

    private var mixedHelp: Bool {
        note.assisted && note.criterionIDs.contains { !note.assistedCriterionIDs.contains($0) }
    }

    var body: some View {
        VStack(alignment: .leading) {
            if !summarized { Text(note.summary).textSelection(.enabled) }
            if targetSessionID == nil, note.criterionIDs.count == 1, let id = note.criterionIDs.first,
               let comparison = model.lesson.comparison(for: id, version: note.version) {
                Text(comparison).font(.callout)
            }
            if note.kind == "developing" {
                Text(note.assisted ? "Partly shown with help" : "Partly shown in conversation")
                    .font(.footnote).foregroundStyle(.secondary)
            } else if note.originalApplications?.isEmpty == false {
                Text(mixedHelp ? "Your own application, with help on other steps" : "Your own application")
                    .font(.footnote).foregroundStyle(.secondary)
            } else if mixedHelp {
                Label("Help on some steps", systemImage: "lifepreserver").font(.footnote).foregroundStyle(.secondary)
            } else if note.assisted {
                Label(TutorSession.supportLabel(note.support), systemImage: "lifepreserver").font(.footnote).foregroundStyle(.secondary)
            } else if model.lesson.finished && note.kind == "understood" {
                Text("Shown in conversation")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            } else if note.caseKind == "transfer" && !note.revisit {
                Label("Discussed a new case", systemImage: "arrow.triangle.branch").font(.footnote).foregroundStyle(.secondary)
            }
            DisclosureGroup {
                if summarized { Text(note.summary).textSelection(.enabled) }
                if let earlier = note.earlierQuote {
                    Text(earlier).font(.callout).textSelection(.enabled)
                }
                if !note.evidence.isEmpty { Text(note.evidence).font(.callout).textSelection(.enabled) }
                if mixedHelp {
                    ForEach(model.lesson.objective.criteria) { skill in
                        if note.criterionIDs.contains(skill.id) {
                            let assisted = note.assistedCriterionIDs.contains(skill.id)
                            VStack(alignment: .leading) {
                                Text(skill.meaning).font(.callout)
                                Text(assisted ? TutorSession.supportLabel(note.supportByCriterion?[skill.id]) : "Shown in conversation")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                if !note.alternative.isEmpty && note.alternative != note.summary {
                    Text("Another possibility").font(.subheadline).foregroundStyle(.secondary)
                    Text(note.alternative).font(.callout)
                }
                TutorWorkLink(sessionID: model.lesson.id, version: note.version)
                if model.editable || model.lesson.finished, let criterionID = note.criterionIDs.first {
                    TutorExcludeObservation(model: model, version: note.version, criterionID: criterionID,
                                            explanation: note.summary, conversation: true, targetSessionID: targetSessionID)
                }
            } label: {
                Text("Review discussion").frame(minHeight: 44)
            }
        }
    }
}

private struct TutorExcludeObservation: View {
    let model: TutorSessionController
    let version: Int
    let criterionID: String
    let explanation: String
    var conversation = false
    var targetSessionID: UUID?
    var part = false
    @State private var confirming = false
    @State private var removing = false

    var body: some View {
        let title = conversation ? "Remove note" : "Exclude this check"
        Button { confirming = true } label: {
            ActionProgressLabel(title: title, isBusy: removing && model.action == .challenge,
                                busyTitle: conversation ? "Removing…" : "Excluding…")
                .font(.subheadline)
                .frame(minHeight: 44)
        }
        .buttonStyle(.borderless)
        .tint(.primary)
        .disabled(!model.canCorrect || model.tooLong)
        .confirmationDialog(conversation ? "Remove this note from the session?" : "Exclude this check from your progress?",
                            isPresented: $confirming, titleVisibility: .visible) {
            Button(title, role: .destructive) {
                guard model.canCorrect, !model.tooLong else { return }
                removing = true
                var challenge: [String: CloudJSON] = ["version": .number(version), "criterionID": .string(criterionID)]
                if let targetSessionID { challenge["targetSessionID"] = .string(targetSessionID.uuidString.lowercased()) }
                if part { challenge["part"] = .bool(true) }
                model.submit(.challenge, extra: ["challenge": .object(challenge)])
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(explanation)
        }
        .onChange(of: model.action) { _, next in if next != .challenge { removing = false } }
    }
}
