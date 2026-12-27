import SwiftUI
import Charts

struct RecallOverviewCards: View {
    let overview: RecallOverview
    let onSelect: (RecallOverviewCategory) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var displayedCounts: Counts
    @State private var isVisible = false

    private struct Counts: Equatable {
        let due: Int
        let new: Int
        let assessed: Int

        init(_ overview: RecallOverview) {
            due = overview.due; new = overview.new; assessed = overview.assessed
        }
    }

    init(overview: RecallOverview, onSelect: @escaping (RecallOverviewCategory) -> Void) {
        self.overview = overview
        self.onSelect = onSelect
        _displayedCounts = State(initialValue: Counts(overview))
    }

    var body: some View {
        let layout = dynamicTypeSize >= .xxxLarge
            ? AnyLayout(VStackLayout(spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        VStack(alignment: .leading, spacing: 12) {
            layout {
                statistic("Due", value: displayedCounts.due, detail: "for review", category: .due)
                statistic("New", value: displayedCounts.new, detail: "targets", category: .new)
                statistic("Assessed", value: displayedCounts.assessed, detail: "of \(overview.prepared) prepared", category: .assessed)
            }
            .fixedSize(horizontal: false, vertical: true)
            if overview.due == 0, let due = overview.nextDueAt {
                HStack(spacing: 4) {
                    Text("Next review in")
                    Text(due, style: .relative)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
            }
        }
        .onAppear {
            isVisible = true
            displayedCounts = Counts(overview)
        }
        .onDisappear { isVisible = false }
        .onChange(of: Counts(overview)) { _, counts in
            // Keep the previous visible values while a session covers the dashboard,
            // then animate to the latest counts when the user returns.
            if isVisible { displayedCounts = counts }
        }
    }

    private func statistic(_ title: String, value: Int, detail: String, category: RecallOverviewCategory) -> some View {
        Button { onSelect(category) } label: {
            StatisticCard(title: title, value: value, detail: detail)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows matching learning targets")
    }
}

struct RecallSessionContent: View {
    let controller: CloudRecallController
    var isHistory = false
    var backToPractice: (() -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var showsSource = false
    @State private var challenge: Challenge?
    @State private var reconsiderationScope: RecallReconsiderationScope = .initial
    @State private var reason = ""
    @State private var revealingSource = false
    @State private var editingAnswer = false
    @State private var finishSelection: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var answerFocused: Bool
    private enum Challenge: String, Identifiable {
        case assessment, question
        var id: String { rawValue }
    }

    private var sessionList: some View {
        List {
            if isHistory { summary }
            else if let episode = controller.state.episode {
                questionSections(episode)
                    .disabled(!controller.isPresentingPreloadedQuestion && ((controller.isRequesting && episode.phase == "answer")
                        || (controller.canRetryRequest && !controller.isRequesting && !episode.phase.hasPrefix("awaiting"))))
            }
            else { summary }
            if !isHistory, let error = controller.error {
                Section {
                    InlineErrorMessage(message: error)
                    if controller.hasStaleInput {
                        Button { controller.reloadSession() } label: { ActionProgressLabel(title: "Discard draft and reload", isBusy: controller.isRequesting) }.disabled(controller.isRequesting)
                    }
                    if controller.usageLimited { Link("Manage ChatGPT usage", destination: ChatGPTAccountLinks.usage) }
                    if controller.canRetryRequest && controller.state.episode?.phase != "awaiting" && controller.state.episode?.phase != "awaitingExplanation" {
                        Button { controller.retry() } label: {
                            ActionProgressLabel(
                                title: controller.retryLabel, systemImage: "arrow.clockwise",
                                isBusy: controller.isRequesting,
                                busyTitle: controller.requestLabel
                            )
                        }.disabled(controller.isRequesting)
                    }
                }.disabled(revealingSource || editingAnswer)
            }
            if !isHistory, controller.state.episode == nil, controller.state.lastReviewEventID != nil {
                Section {
                    Button { controller.undoLastReview() } label: {
                        ActionProgressLabel(
                            title: "Undo last result", systemImage: "arrow.uturn.backward",
                            isBusy: controller.isRequesting && controller.requestAction == "/undo",
                            busyTitle: controller.requestLabel
                        )
                    }.disabled(controller.isRequesting || controller.canRetryRequest)
                }
            }
        }
        .environment(\.editMode, .constant(
            controller.state.episode?.phase == "answer" && controller.state.episode?.nextInput.kind == .ordering
                ? .active : .inactive))
        .scrollDismissesKeyboard(.interactively)
        .listSectionSpacing(16)
        .contentMargins(.top, 6, for: .scrollContent)
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { reader in
                sessionList
                    .id(controller.state.episode?.targetID)
                    .onChange(of: controller.state.episode?.phase) { _, phase in
                        if phase == "feedback" { reader.scrollTo("recall-result") }
                        if phase == "answer", controller.state.episode?.turns.isEmpty == false {
                            reader.scrollTo("recall-follow-up")
                        }
                    }
            }
            if !isHistory, let episode = controller.state.episode {
                sessionActions(episode)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
            }
        }
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea(.container, edges: .bottom))
        .toolbar {
            if !isHistory, controller.state.episode != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu("Session", systemImage: "ellipsis") {
                        Button("Leave session", systemImage: "pause") { controller.interrupt(message: "Assessment paused. Retry when you resume."); dismiss() }
                        Button("Skip question", systemImage: "forward.end") { answerFocused = false; controller.skip() }
                            .disabled(controller.isRequesting || controller.canRetryRequest)
                        Button("Question has a problem", systemImage: "flag") { reason = ""; challenge = .question }
                            .disabled(controller.isRequesting || controller.canRetryRequest)
                        if controller.state.lastReviewEventID != nil {
                            Button("Undo last result", systemImage: "arrow.uturn.backward") { controller.undoLastReview() }
                                .disabled(controller.isRequesting || controller.canRetryRequest)
                        }
                        Divider()
                        Button("Finish session", systemImage: "checkmark.circle") {
                            answerFocused = false
                            finishSelection = controller.sessionID
                        }.disabled(controller.isRequesting || controller.canRetryRequest)
                    }.disabled(revealingSource || editingAnswer)
                }
            }
        }
        .modifier(FinishSessionConfirmation(selection: $finishSelection) { _ in controller.finishSession() })
        .sheet(isPresented: $showsSource) {
            if let episode = controller.state.episode {
                EvidenceView(presentation: .init(references: episode.question.sourceEvidence))
            }
        }
        .sheet(item: $challenge) { item in
            NavigationStack {
                Form {
                    Section {
                        if item == .assessment {
                            Picker("Reconsider", selection: $reconsiderationScope) {
                                ForEach(RecallReconsiderationScope.allCases, id: \.self) { Text($0.label).tag($0) }
                            }
                        }
                        TextField(item == .assessment ? "What should the tutor reconsider?" : "What's wrong with this question?", text: $reason, axis: .vertical)
                            .lineLimit(3...8)
                            .accessibilityLabel("Reason")
                        if reason.trimmed.unicodeScalars.count > 2000 {
                            InlineErrorMessage(message: "Shorten the reason to 2,000 characters.")
                        }
                    } footer: {
                        Text(item == .assessment ? "Initial answer rechecks independent recall. Whole conversation includes follow-ups, but only evidence from your first answer counts toward independent recall. Earlier dispute reasons are kept for the selected scope." : "This question will be excluded from practice until you restore it. No failure is recorded.")
                    }
                }
                .navigationTitle(item == .assessment ? "Disagree with assessment" : "Report question")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { challenge = nil } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(item == .assessment ? "Reconsider" : "Report") {
                            answerFocused = false
                            if item == .assessment { controller.disagree(reason: reason, scope: reconsiderationScope) }
                            else { controller.skip(problem: reason.trimmed) }
                            challenge = nil
                        }.disabled(reason.trimmed.isEmpty || reason.trimmed.unicodeScalars.count > 2000)
                    }
                }
            }
            .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.medium, .large])
        }
        .onDisappear {
            if !isHistory { controller.interrupt(message: "Assessment paused. Your answer was kept; retry when you resume.") }
        }
    }

    private var actionLayout: AnyLayout {
        typeSize >= .xxxLarge ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
    }

    @ViewBuilder private func sessionActions(_ episode: RecallEpisode) -> some View {
        switch episode.phase {
        case "answer":
            actionLayout {
                RecallActionButton(title: "I don't know") { answerFocused = false; controller.dontKnow() }
                    .buttonStyle(.bordered).tint(.primary)
                RecallActionButton(title: "Submit", systemImage: "arrow.up", isBusy: controller.isRequesting, busyTitle: controller.requestLabel) {
                    answerFocused = false
                    controller.submit()
                }
                .primaryAction()
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(episode.draft.trimmed.isEmpty)
            }
            .disabled(controller.hasStaleInput || controller.isRequesting || controller.canRetryRequest)
        case "feedback":
            let last = controller.state.targetPosition.map { $0.current == $0.total } == true
            RecallActionButton(
                title: last ? "Complete session" : "Continue", systemImage: last ? "checkmark" : "arrow.right",
                isBusy: controller.isRequesting && ["/advance", "/unknown", "/finish"].contains(controller.requestAction),
                busyTitle: controller.requestLabel
            ) { controller.next() }
            .primaryAction()
            .disabled(revealingSource || editingAnswer || controller.isRequesting || controller.canRetryRequest)
        default:
            if episode.phase == "awaitingExplanation" { explanationActions }
            else { gradingActions }
        }
    }

    @ViewBuilder private func questionSections(_ episode: RecallEpisode) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 16) {
                if let position = controller.state.targetPosition {
                    HStack(spacing: 12) {
                        Text("\(position.current) of \(position.total)")
                            .font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(.secondary)
                        HStack(spacing: 4) {
                            ForEach(0..<position.total, id: \.self) { index in
                                Capsule().fill(index < position.current ? Color.accentColor : Color.secondary.opacity(0.2))
                                    .frame(height: 5)
                            }
                        }.accessibilityHidden(true)
                    }
                    .accessibilityElement(children: .combine)
                }
                RecallText(source: episode.question.prompt)
                    .font(.title2.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
            }
            .listRowInsets(EdgeInsets(top: 12, leading: 8, bottom: 12, trailing: 8))
            .listRowBackground(Color.clear)
        } footer: {
            if !episode.question.hasCompleteCoverage {
                Text("This saved question predates coverage verification. You can finish this session, but it won't change your review schedule. Update the question bank afterward; your history is kept.")
            }
        }
        ForEach(episode.turns) { turn in
            Section(turn.kind == .initial ? "Your answer" : "Follow-up") {
                if turn.kind != .initial { RecallText(source: turn.prompt).font(.headline) }
                Text(turn.answer).textSelection(.enabled)
            }
        }
        if episode.phase == "answer" {
            Section {
                if !episode.turns.isEmpty {
                    RecallText(source: episode.nextPrompt).font(.headline).id("recall-follow-up")
                }
                if episode.nextInput.kind == .text {
                    TextField("Type your answer…", text: Binding(get: { controller.state.episode?.draft ?? "" }, set: controller.setDraft), axis: .vertical)
                        .lineLimit(4...9).autocorrectionDisabled()
                        .focused($answerFocused).accessibilityLabel("Recall answer")
                } else {
                    RecallAnswerInputView(input: episode.nextInput, response: episode.response,
                        seed: episode.targetID.uuidString + String(episode.turns.count), update: controller.setResponse)
                        .id(episode.targetID.uuidString + String(episode.turns.count))
                }
            } header: {
                if !episode.turns.isEmpty { Text("Follow-up") }
                else if episode.nextInput.kind != .text { Text("Your answer") }
            }
        }
        // Earlier feedback can contain the very answer a follow-up asks for.
        // Show the cumulative judgment only after the exchange ends.
        if episode.phase == "feedback" {
            feedbackSections(episode)
        }
    }

    private var explanationActions: some View {
        actionLayout {
            if controller.isRequesting || controller.canRetryRequest {
                RecallActionButton(
                    title: "Retry explanation",
                    isBusy: controller.isRequesting, busyTitle: "Preparing…"
                ) { controller.retry() }
                .buttonStyle(.borderedProminent)
                .accessibilityLabel(controller.isRequesting ? "Preparing an explanation" : "Retry explanation")
            }
            RecallActionButton(title: controller.isRequesting ? "Stop" : "Back to feedback") { controller.stopExplanation() }
            .buttonStyle(.bordered)
        }
    }

    private var gradingActions: some View {
        actionLayout {
            RecallActionButton(title: "Edit answer", isBusy: editingAnswer, busyTitle: "Opening…") {
                editingAnswer = true
                Task {
                    defer { editingAnswer = false }
                    if await controller.stopGradingAndEditAnswerConfirmed() {
                        answerFocused = controller.state.episode?.nextInput.kind == .text
                    }
                }
            }
            .buttonStyle(.bordered).tint(.primary)
            .disabled(!controller.canEditPendingAnswer)
            RecallActionButton(
                title: controller.retryLabel,
                isBusy: controller.isRequesting,
                busyTitle: controller.requestLabel
            ) { controller.retry() }
            .primaryAction()
            .disabled(editingAnswer)
        }
    }

    @ViewBuilder private func feedbackSections(_ episode: RecallEpisode) -> some View {
        let assessment = episode.feedbackAssessment
        let credits = episode.disputed || episode.initialSourceRevealed ? [] : episode.initialAssessment?.additionalRecall ?? []
        let showReference = assessment?.usesAnswerKey == true || assessment?.outcome == .correct || assessment?.feedback.isEmpty != false
        let hasBreakdown = episode.question.criteria.count > 1
        let hasComment = assessment?.usesAnswerKey == false && assessment?.feedback.isEmpty == false && assessment?.feedback != episode.question.expectedAnswer
        Section {
            RecallGrade(
                outcome: assessment?.outcome,
                message: showReference ? episode.question.expectedAnswer : assessment?.feedback ?? "",
                credits: credits
            )
            .id("recall-result")
            if hasBreakdown || hasComment {
                DisclosureGroup("Answer details") {
                    if hasBreakdown { assessmentCriteria(episode, assessment: assessment) }
                    if showReference, hasComment, let assessment {
                        RecallText(source: assessment.feedback).foregroundStyle(.secondary)
                    } else if !showReference, !episode.question.criteria.contains(where: { hasBreakdown && $0.point == episode.question.expectedAnswer }) {
                        RecallText(source: episode.question.expectedAnswer)
                    }
                }
                .id(episode.turns.last?.id)
            }
            if let concern = assessment?.sourceConcern {
                Label("Question or source concern", systemImage: "exclamationmark.bubble")
                Text(concern)
            }
            if assessment?.ambiguousCriterionIDs?.isEmpty == false {
                Text("Unclear parts won't receive a recall grade until their meaning is resolved. Other clearly demonstrated learning targets can still count.").foregroundStyle(.secondary)
            } else if episode.disputed || assessment?.outcome == .uncertain {
                Text("This assessment won't count as a recall failure or change your review schedule.").foregroundStyle(.secondary)
            } else if episode.initialAssessment?.outcome != .correct && episode.lastAssessment?.outcome == .correct {
                Text("You reached the answer after follow-up. The initial recall and supported result are recorded separately.").foregroundStyle(.secondary)
            }
            if let retractions = assessment?.creditRetractions {
                ForEach(retractions, id: \.criterionID) { Text($0.reason).font(.footnote).foregroundStyle(.secondary) }
            }
            if episode.question.input.isRecognition {
                Text("This answer uses provided choices or a scale, so it earns less credit than independent recall.").font(.caption).foregroundStyle(.secondary)
            }
            if let bindings = episode.question.bindings, bindings.count > 1 {
                Text("Learning targets").font(.headline)
                ForEach(bindings, id: \.materialID) { binding in
                    Label(binding.label, systemImage: binding.criterionIDs.allSatisfy { assessment?.metCriterionIDs.contains($0) == true } ? "checkmark.circle" : "circle")
                }
            }
            if let explanation = episode.explanation { RecallText(source: explanation) }
        }
        if let notes = episode.question.precisionNotes, !notes.isEmpty {
            Section {
                ForEach(notes) { Text($0.text).foregroundStyle(.secondary) }
            } header: {
                Text("For precision")
            } footer: {
                Text("These notes add precision; you don't need to repeat them for credit.")
            }
        }
        if episode.canAdjustReviewEffort {
            Section("Effort (optional)") {
                RecallEffortButtons(selection: episode.effort, select: controller.setEffort, layout: actionLayout)
            }
        }
        Section {
            Button("Explain more", systemImage: "text.bubble") { controller.explainMore() }
            Button {
                answerFocused = false; revealingSource = true
                Task { defer { revealingSource = false }; if await controller.revealSourceConfirmed() { showsSource = true } }
            } label: {
                ActionProgressLabel(title: "View source", systemImage: "doc.text.magnifyingglass", isBusy: revealingSource)
            }
            Button("Disagree with assessment", systemImage: "hand.raised") { reason = ""; reconsiderationScope = episode.turns.count > 1 ? .conversation : .initial; challenge = .assessment }
        }
        .tint(.primary)
        .disabled(revealingSource || editingAnswer || controller.isRequesting)
    }

    @ViewBuilder private func assessmentCriteria(_ episode: RecallEpisode, assessment: RecallAssessment?) -> some View {
        ForEach(episode.question.criteria) { criterion in
            let met = assessment?.metCriterionIDs.contains(criterion.id) == true
            let partial = assessment?.partialCriterionIDs?.contains(criterion.id) == true
            Label { RecallText(source: criterion.point) } icon: {
                Image(systemName: met ? "checkmark.circle.fill" : partial ? "circle.lefthalf.filled" : "circle")
                    .foregroundStyle(met ? Color.green : partial ? Color.orange : Color.secondary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityValue(met ? "Recalled" : partial ? "Partly recalled" : "Missing")
        }
    }

    @ViewBuilder private var summary: some View {
        Section {
            Label("Session complete", systemImage: "checkmark.circle.fill").font(.title2.weight(.semibold))
            sessionDistribution
            LabeledContent("Questions completed", value: controller.state.completed.formatted())
            LabeledContent("Independent recall", value: controller.state.independent.formatted())
            if let additional = controller.state.additionalRecalled, additional > 0 {
                LabeledContent("Additional facts recalled", value: additional.formatted())
            }
            if controller.state.supported > 0 {
                LabeledContent("With help or on a revisit", value: controller.state.supported.formatted())
            }
            LabeledContent("Need another review", value: controller.state.needsPractice.formatted())
            if controller.state.skipped > 0 {
                LabeledContent("Skipped or unassessed", value: controller.state.skipped.formatted())
            }
        }
        if let backToPractice {
            Section {
                Button("Back to Practice", systemImage: "arrow.uturn.backward", action: backToPractice)
            }
        } else if let id = controller.linkedPracticeID {
            Section {
                NavigationLink {
                    PracticeSessionScreen(sessionID: id)
                } label: {
                    Label("View practice", systemImage: StudyTool.practice.icon)
                }
                if !isHistory { Button("Done") { dismiss() } }
            }
        } else if !isHistory {
            PracticeAfterRecall(sessionID: controller.sessionID) { Button("Done") { dismiss() } }
        }
    }

    @ViewBuilder private var sessionDistribution: some View {
        let segments: [(title: String, count: Int, color: Color)] = [
            ("Independent recall", controller.state.independent, .accentColor),
            ("With help or on a revisit", controller.state.supported, RecallProficiencyColor.color(for: 0.5)),
            ("Need another review", controller.state.needsPractice, RecallProficiencyColor.color(for: 0)),
            ("Skipped or unassessed", controller.state.skipped, .gray)
        ]
        let visible = segments.filter { $0.count > 0 }
        if !visible.isEmpty {
            Chart {
                ForEach(visible, id: \.title) { segment in
                    BarMark(x: .value("Questions", segment.count), y: .value("Session", "Results"), stacking: .standard)
                        .foregroundStyle(by: .value("Outcome", segment.title))
                        .accessibilityLabel(segment.title)
                        .accessibilityValue(segment.count == 1 ? "1 question" : "\(segment.count) questions")
                }
            }
            .chartForegroundStyleScale(domain: visible.map(\.title), range: visible.map(\.color))
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .chartLegend(position: .bottom, alignment: .leading)
            .chartLegend(typeSize.isAccessibilitySize ? .hidden : .visible)
            .chartPlotStyle { plot in plot.frame(height: 24).clipShape(Capsule()) }
            .padding(.vertical, 8)
        }
    }
}

private struct RecallGrade: View {
    let outcome: RecallOutcome?
    let message: String
    let credits: [RecallAdditionalCredit]
    @State private var showsCredits = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let outcome {
                let layout = typeSize >= .xxxLarge
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                    : AnyLayout(HStackLayout(spacing: 8))
                layout {
                    Label {
                        Text(outcome.label).font(.headline)
                    } icon: {
                        switch outcome {
                        case .correct: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                        case .partial: Image(systemName: "circle.lefthalf.filled").foregroundStyle(.orange)
                        case .incorrect: Image(systemName: "arrow.counterclockwise.circle.fill").foregroundStyle(.orange)
                        case .uncertain: Image(systemName: "questionmark.circle.fill").foregroundStyle(.secondary)
                        }
                    }
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !credits.isEmpty { creditButton }
                }
                // Keep the tap height stable when verification finishes.
                .frame(minHeight: 44)
            }
            RecallText(source: message).padding(.bottom, 4)
            if showsCredits, !credits.isEmpty {
                Divider().padding(.vertical, 8)
                Text("Also recalled").font(.headline).accessibilityAddTraits(.isHeader)
                ForEach(credits) { credit in
                    Label {
                        Text(credit.label)
                    } icon: {
                        Image(systemName: "checkmark.circle").foregroundStyle(.green)
                    }
                    .padding(.top, 8)
                }
            }
        }
    }

    private var creditButton: some View {
        Button { showsCredits.toggle() } label: {
            HStack(spacing: 5) {
                Text(credits.count == 1 ? "1 extra fact" : "\(credits.count) extra facts")
                Image(systemName: showsCredits ? "chevron.up" : "chevron.down")
                    .imageScale(.small).foregroundStyle(.secondary).accessibilityHidden(true)
            }
            .font(.subheadline.weight(.medium))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(showsCredits ? "Expanded" : "Collapsed")
    }
}

private struct RecallEffortButtons: View {
    let selection: RecallEffort?
    let select: (RecallEffort?) -> Void
    let layout: AnyLayout

    var body: some View {
        layout {
            ForEach([RecallEffort.veryDifficult, .easy], id: \.self) { effort in
                effortButton(effort)
            }
        }
    }

    @ViewBuilder private func effortButton(_ effort: RecallEffort) -> some View {
        let selected = selection == effort
        let label = effort == .easy ? "Very easy" : "Difficult"
        let button = Button { select(selected ? nil : effort) } label: {
            HStack(spacing: 6) {
                if selected { Image(systemName: "checkmark") }
                Text(label)
            }
            .font(.subheadline.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 32)
        }
        .tint(selected ? Color.accentColor : Color.primary)
        .controlSize(.regular)
        .buttonBorderShape(.capsule)
        .accessibilityLabel(label)
        .accessibilityHint(selected ? "Tap again to clear your choice." : "Helps plan your next review. Optional.")
        .accessibilityAddTraits(selected ? .isSelected : [])

        if selected { button.buttonStyle(.borderedProminent).foregroundStyle(.black) }
        else { button.buttonStyle(.bordered) }
    }
}

struct RecallText: View {
    let source: String
    var body: some View {
        ChatMathText(source: source)
            .environment(\.openURL, OpenURLAction { _ in .discarded })
    }
}
