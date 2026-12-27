import SwiftUI

struct TutorStartView: View {
    let subjectID: UUID
    private var followUp: (id: UUID, goal: String, sources: Set<UUID>, next: String?)?
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var searching = false
    @State private var search = ""
    @State private var recommendationTap = 0
    @State private var draft: TutorStartDraft
    @State private var initializedTeaching = false
    @State private var launch = TutorStartController()
    @State private var sheet: Sheet?
    private typealias Action = TutorStartController.Action

    private enum Sheet: String, Identifiable {
        case focus, gaps, options, account
        var id: String { rawValue }
    }

    init(subjectID: UUID, topicID: UUID? = nil, conceptID: UUID? = nil, objectiveID: String? = nil) {
        self.subjectID = subjectID
        self.draft = TutorStartDraft(focus: .init(topicID: topicID, conceptID: conceptID), objectiveID: objectiveID)
    }

    init(subjectID: UUID, gap: TutorStartCatalog.Gap, sourceIDs: [UUID]) {
        self.init(subjectID: subjectID, gapID: gap.id, sourceIDs: sourceIDs)
    }

    init(subjectID: UUID, gapID: TutorStartCatalog.Gap.ID, sourceIDs: [UUID]) {
        self.subjectID = subjectID
        self.draft = TutorStartDraft(focus: .init(), objectiveID: gapID.objectiveID, mode: .gaps,
                                     gapID: gapID, sourceIDs: Set(sourceIDs))
    }

    /// A guided review can point back to an earlier exercise. Keep the
    /// original sources and send the same exercise that the review named.
    init(continuing lesson: TutorSession) {
        subjectID = lesson.subjectID
        let settings = lesson.settings
        _initializedTeaching = State(initialValue: true)
        let practice = lesson.nextPractice
        let target = practice?.objectiveID ?? lesson.objective.id
        draft = TutorStartDraft(focus: .init(conceptID: practice?.conceptID ?? lesson.objective.conceptID), objectiveID: target,
                                sourceIDs: Set(settings.sourceIDs), scope: settings.scope, practice: settings.practice,
                                feedback: settings.feedback)
        if let practice {
            followUp = (practice.sessionID ?? lesson.id, target, Set(settings.sourceIDs), lesson.practiceSuggestion)
        }
    }

    private var followsPrevious: Bool {
        guard let followUp else { return false }
        return draft.mode == .topic && draft.objectiveID == followUp.goal && draft.sourceIDs == followUp.sources
    }

    private var guidedTopic: Bool { draft.mode == .topic && !followsPrevious }
    private var startDraft: TutorStartDraft {
        guidedTopic ? draft.guided(in: library.conceptIndex.hierarchy) : draft
    }

    private var available: Bool { TutorStartController.available(library, subjectID: subjectID) }
    private var request: TutorStartController.Request {
        launch.request(library, subjectID: subjectID, filter: startDraft.filter)
    }
    private var currentChoices: TutorStartController.SubjectChoices? { launch.recommendations(for: request) }
    private var catalog: TutorStartCatalog? { launch.catalog(for: request) }

    private func submit(_ kind: Action) {
        launch.submit(kind, in: library, subjectID: subjectID, start: startDraft,
                      continuing: followsPrevious ? followUp?.id : nil)
    }

    private var recentSessions: [TutorStartCatalog.Session] {
        if draft.mode == .topic, let currentChoices { return currentChoices.sessions }
        return catalog?.sessions ?? []
    }

    private var filtering: Bool { draft.mode == .topic && (searching || !search.isEmpty) }
    private var voiceAvailable: Bool { library.apiEnabled && !draft.restricted }
    private var launchFocus: String {
        if draft.mode == .problem { return "Your problem" }
        if let startingConcept, let focusTitle { return "\(focusTitle), starting with \(startingConcept)" }
        return focusTitle ?? "Whole subject"
    }

    private var startingConcept: String? {
        guard guidedTopic, let id = draft.focus.conceptID, startDraft.focus.topicID != nil else { return nil }
        return library.conceptIndex.byID[id]?.concept.title
    }

    private var focusTitle: String? {
        if let id = startDraft.focus.topicID {
            return library.conceptIndex.hierarchy.topics.first { $0.id == id }?.name ?? "Choose a topic"
        }
        if let id = draft.focus.conceptID { return library.conceptIndex.byID[id]?.concept.title ?? "Choose a concept" }
        return nil
    }

    var body: some View {
        let key = request
        VStack(spacing: 0) {
            if draft.mode == .topic {
                topics
            } else {
                GeometryReader { area in
                    ScrollView {
                        VStack(spacing: 16) {
                            if draft.mode == .gaps {
                                Text(focusTitle ?? library.activeSubject?.name ?? "Whole subject")
                                    .font(.title2.bold())
                                    .accessibilityAddTraits(.isHeader)
                            }
                            sessionSetup
                        }
                        .multilineTextAlignment(.center)
                        .padding()
                        .frame(maxWidth: 560)
                        .frame(maxWidth: .infinity, minHeight: area.size.height)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                }
            }
        }
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.25), value: filtering)
        .safeAreaBar(edge: .bottom, spacing: 0) {
            if !searching { launchBar }
        }
        .scrollEdgeEffectStyle(.soft, for: .vertical)
        .disabled(launch.action != nil || !available)
        .navigationTitle("Tutor")
        .navigationSubtitle(draft.mode == .topic ? focusTitle ?? library.activeSubject?.name ?? "" : library.activeSubject?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !recentSessions.isEmpty {
                ToolbarItem(placement: .primaryAction) {
                    NavigationLink {
                        history(recentSessions)
                    } label: {
                        Label("Recent sessions", systemImage: "clock.arrow.circlepath")
                    }
                    .disabled(launch.action != nil || !available)
                }
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Session options", systemImage: "slider.horizontal.3") { sheet = .options }
                    .disabled(launch.action != nil || !available)
            }
            if notebookLaunch {
                if draft.mode == .topic, !library.conceptIndex.hierarchy.roots.isEmpty {
                    ToolbarItem(placement: .primaryAction) {
                        Button { submit(.randomVoice) } label: {
                            if launch.action == .randomVoice {
                                ProgressView().controlSize(.small)
                            } else {
                                Image(systemName: "shuffle")
                            }
                        }
                        .accessibilityLabel(launch.action == .randomVoice ? "Starting Tutor" : randomVoiceLabel)
                        .accessibilityValue(library.activeSubject?.name ?? "")
                        .help(randomVoiceLabel)
                        .disabled(launch.action != nil || !available)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    primaryStart(.voice)
                        .disabled(launch.action != nil || !available)
                }
            }
        }
        .sheet(item: $sheet) { page in sheetContent(page) }
        .navigationDestination(item: $launch.destination) { target in
            TutorSessionView(subjectID: subjectID, sessionID: target.sessionID, startVoice: target.startVoice,
                             opening: launch.opening, voicePreparation: target.startVoice ? launch.voicePreparation : nil)
        }
        .task(id: key) {
            if available && !initializedTeaching {
                let defaults = TutorTeachingSettings.preferred(in: library.preferences, subjectID: subjectID)
                draft.scope = defaults.scope
                draft.practice = defaults.practice
                draft.feedback = defaults.feedback
                initializedTeaching = true
            }
            await launch.load(key, in: library)
        }
        .onChange(of: sheet) { _, _ in searching = false }
        .onChange(of: draft.mode) { _, _ in
            search = ""
            searching = false
        }
        .onChange(of: launch.destination) { _, next in
            if next == nil { launch.returned() }
        }
        .onChange(of: draft) { _, _ in launch.selectionChanged() }
        .onChange(of: available) { _, available in if !available { launch.cancel() } }
        .onDisappear { launch.cancel() }
    }

    private func history(_ sessions: [TutorStartCatalog.Session]) -> some View {
        List(sessions) { session in
            NavigationLink {
                TutorSessionView(subjectID: subjectID, sessionID: session.id, startVoice: false)
            } label: {
                Label {
                    VStack(alignment: .leading) {
                        Text(session.title)
                        Text(session.detail).font(.subheadline).foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: session.finished ? "checkmark.circle" : "play.circle")
                }
            }
        }
        .navigationTitle("Recent sessions")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var topics: some View {
        ScrollViewReader { proxy in
            List {
                Section {
                    VStack(spacing: 0) {
                        if !filtering {
                            recommendations.padding(.bottom, 10)
                        }
                        TutorStartSearchBar(text: $search, editing: $searching)
                            .padding(.horizontal, 8)
                        if !searching, let catalog, !startDraft.canStart(catalog), launch.catalogError == nil {
                            lessonAvailability(catalog)
                                .padding(.horizontal)
                                .padding(.bottom, 8)
                        }
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                }
                .listSectionMargins(.all, 0)
                if let catalogError = launch.catalogError, sheet == nil {
                    catalogFailure(catalogError)
                }
                TutorStartFocusRows(index: library.conceptIndex, focus: startDraft.focus, search: search,
                                    recommendationTap: recommendationTap, scrollToConcept: {
                    proxy.scrollTo($0, anchor: .center)
                }) {
                    selectTopic($0)
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
        }
    }

    @ViewBuilder private var recommendations: some View {
        if let currentChoices, !currentChoices.items.isEmpty {
            TutorStartRecommendations(choices: currentChoices.items, selected: draft.focus.conceptID,
                                      active: !filtering && sheet == nil && launch.action == nil && launch.destination == nil) { item in
                selectTopic(.init(conceptID: item.id), objectiveID: item.objectiveID)
            }
        }
    }

    private func selectTopic(_ focus: TutorStartDraft.Focus, objectiveID: String? = nil) {
        guard available, launch.action == nil, sheet == nil, launch.destination == nil else { return }
        searching = false
        draft.chooseFocus(focus)
        draft.objectiveID = objectiveID
        if objectiveID != nil { recommendationTap += 1 }
    }

    @ViewBuilder private func catalogFailure(_ message: String) -> some View {
        InlineErrorMessage(message: message)
        Button { launch.refresh() } label: {
            ActionProgressLabel(title: "Retry", systemImage: "arrow.clockwise",
                                isBusy: launch.loading, busyTitle: "Reloading…")
        }
        .disabled(launch.loading)
    }

    @ViewBuilder private var sessionSetup: some View {
        if draft.restricted {
            let count = draft.sourceIDs.count
            Button(count == 1 ? "1 source · Text only" : "\(count) sources · Text only", systemImage: "lock.doc") {
                sheet = .options
            }
        }
        if let catalogError = launch.catalogError {
            catalogFailure(catalogError)
        } else if let catalog {
            newSession(catalog)
        } else {
            ActionProgressLabel(title: "Loading lesson…", isBusy: true)
        }
        if draft.mode == .gaps {
            Button("Change topic") { sheet = .focus }
        }
        if let error = launch.actionError, error.kind != .prepare { InlineErrorMessage(message: error.message) }
    }

    // Older imports may have no prepared lesson for a manually chosen topic.
    // Keep generation and its funding choice in Session options.
    @ViewBuilder private func lessonAvailability(_ catalog: TutorStartCatalog) -> some View {
        if !catalog.objectives.isEmpty {
            Button("Choose an available goal") { sheet = .options }
        } else if draft.restricted {
            Text("No lesson matches these sources.").foregroundStyle(.secondary)
            Button("Change sources") { sheet = .options }
        } else if catalog.missingSources == true {
            Text("Import a source or wait for the current import to finish.").foregroundStyle(.secondary)
        } else if !catalog.pendingConceptIDs.isEmpty {
            let jobID = launch.job(for: startDraft.filter)
            let preparing = jobID != nil && library.jobs.contains {
                UUID(uuidString: $0.cloudID) == jobID && ["queued", "running"].contains($0.text("status"))
            }
            ViewThatFits(in: .horizontal) {
                HStack { setupStatus(preparing) }
                VStack { setupStatus(preparing) }
            }
            .font(.subheadline)
        } else {
            Text(startDraft.focus == .init() ? "No verified goals yet. Check the imported material."
                 : "No verified goal here. Choose another topic.").foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private func setupStatus(_ preparing: Bool) -> some View {
        Text(preparing ? "Preparing lesson…" : "Lesson not ready").foregroundStyle(.secondary)
        Button("Session options") { sheet = .options }
    }

    @ViewBuilder private func newSession(_ catalog: TutorStartCatalog) -> some View {
        if catalog.objectives.isEmpty && catalog.gaps.isEmpty {
            lessonAvailability(catalog)
        } else if draft.mode == .gaps {
            if catalog.gaps.isEmpty {
                Text(draft.gapID == nil ? "No recurring difficulties recorded here." : "That suggestion is no longer available.")
                    .foregroundStyle(.secondary)
                Button("Describe what’s difficult") { draft.mode = .problem }
                    .frame(minHeight: 44)
            } else {
                let gap = draft.gap(in: catalog)
                if let gap {
                    Text(gap.skill).font(.title3)
                    Text(gap.reason).foregroundStyle(.secondary)
                    if let examples = gap.examples, !examples.isEmpty {
                        TutorGapExamples(examples: examples)
                    }
                }
                if gap == nil || catalog.gaps.count > 1 {
                    Button("Choose a skill") { sheet = .gaps }
                }
            }
        } else if draft.mode == .problem {
            Text("Work through a problem")
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
            Text(voiceAvailable
                 ? "Tell Tutor where you’re stuck. In voice mode, you can also share a photo or use the camera."
                 : "Start with text to describe where you’re stuck.")
                .foregroundStyle(.secondary)
        }
    }

    private var notebookLaunch: Bool {
        guard TutorNotebook.enabled, voiceAvailable, let catalog, launch.catalogError == nil,
              startDraft.canStart(catalog) else { return false }
        return TutorStartController.configured(library.selection(for: "chat"), in: library)
    }

    private var randomVoiceLabel: String {
        launch.audioReview ? "Record voice with a random topic" : "Start voice with a random topic"
    }

    @ViewBuilder private var launchBar: some View {
        VStack(spacing: 8) {
            if draft.mode == .topic, let actionError = launch.actionError, actionError.kind != .prepare {
                InlineErrorMessage(message: actionError.message)
            }
            if !notebookLaunch, let catalog, launch.catalogError == nil, startDraft.canStart(catalog) {
                startButtons
            } else if draft.mode == .topic, catalog == nil, launch.catalogError == nil {
                ActionProgressLabel(title: "Loading lesson…", isBusy: true)
                    .frame(minHeight: 52)
            }
        }
        .frame(maxWidth: 560)
        .padding(.horizontal)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var startButtons: some View {
        if !TutorStartController.configured(library.selection(for: "chat"), in: library) {
            Button("Choose an AI connection for Tutor", systemImage: "slider.horizontal.3") {
                sheet = .account
            }
        } else {
            HStack(spacing: 12) {
                primaryStart(voiceAvailable ? .voice : .text)
                if voiceAvailable {
                    if draft.mode == .topic, !library.conceptIndex.hierarchy.roots.isEmpty {
                        alternateStart(.randomVoice, symbol: "shuffle", label: randomVoiceLabel)
                            .accessibilityValue(library.activeSubject?.name ?? "")
                    }
                    alternateStart(.text, symbol: "keyboard", label: "Start with text")
                        .accessibilityValue(launchFocus)
                }
            }
            .controlSize(.large)
        }
    }

    private func alternateStart(_ kind: Action, symbol: String, label: String) -> some View {
        Button { submit(kind) } label: {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(Color.primary)
                .frame(minWidth: 26, minHeight: 26)
                .opacity(launch.action == kind ? 0 : 1)
                .overlay {
                    if launch.action == kind { ProgressView().controlSize(.small) }
                }
        }
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .accessibilityLabel(launch.action == kind ? "Starting Tutor" : label)
        .help(label)
    }

    private func primaryStart(_ kind: Action) -> some View {
        let title = kind == .voice ? (launch.audioReview ? "Start and record" : "Start with voice") : "Start with text"
        return Button { submit(kind) } label: {
            HStack(spacing: 8) {
                Image(systemName: kind == .voice ? "waveform" : "keyboard")
                    .opacity(launch.action == kind ? 0 : 1)
                    .frame(minWidth: 24)
                    .overlay {
                        if launch.action == kind { ProgressView().controlSize(.small).tint(.black) }
                    }
                    .accessibilityHidden(true)
                ZStack {
                    Text(title).opacity(launch.action == kind ? 0 : 1)
                    Text("Starting…").opacity(launch.action == kind ? 1 : 0)
                }
                .lineLimit(2)
                .minimumScaleFactor(0.85)
            }
            .foregroundStyle(Color.black)
            .frame(maxWidth: TutorNotebook.enabled ? nil : .infinity, minHeight: 26)
        }
        .buttonStyle(.borderedProminent)
        .accessibilityLabel(launch.action == kind ? "Starting Tutor" : title)
        .accessibilityValue(launchFocus)
    }

    private func preparationControl(_ catalog: TutorStartCatalog) -> some View {
        let selection = library.selection(for: "preparation").forTutor
        // The global jobs list can include unrelated scopes in the same subject.
        let jobID = launch.job(for: startDraft.filter)
        return TutorStartPreparation(
            count: catalog.pendingConceptIDs.count,
            funding: TutorStartController.configured(selection, in: library) ? library.aiSelectionSummary(selection.json, includeModel: false) : nil,
            jobID: jobID,
            submitting: launch.action == .prepare,
            blocked: !available,
            conflict: launch.conflictingJob == startDraft.filter
        ) {
            submit(.prepare)
        }
    }

    @ViewBuilder private func sheetContent(_ page: Sheet) -> some View {
        switch page {
        case .options:
            TutorStartOptions(draft: $draft, diagnostics: $launch.diagnostics, audioReview: $launch.audioReview,
                              temporaryAudioReview: catalog?.temporaryAudioReview == true) {
                if draft.mode == .topic, let catalog, !catalog.objectives.isEmpty { launchGoal(catalog) }
            } preparation: {
                if let error = launch.catalogError {
                    Section("Lesson setup") { catalogFailure(error) }
                } else if let catalog, draft.mode != .gaps || catalog.objectives.isEmpty {
                    if !draft.restricted, !catalog.pendingConceptIDs.isEmpty {
                        Section("Lesson setup") {
                            preparationControl(catalog)
                            if let actionError = launch.actionError, actionError.kind == .prepare {
                                InlineErrorMessage(message: actionError.message)
                            }
                        }
                    }
                }
            }
            .disabled(launch.action != nil)
            .interactiveDismissDisabled(launch.action != nil)
        case .account:
            CloudChatGPTAccountView()
        case .focus:
            chooser {
                TutorStartFocusPicker(index: library.conceptIndex, focus: draft.focus) {
                    draft.chooseFocus($0)
                }
            }
        case .gaps:
            chooser {
                List {
                    if let catalog {
                        ForEach(catalog.gaps) { gap in
                            TutorStartChoice(title: gap.skill, detail: gap.detail,
                                             selected: draft.gap(in: catalog)?.id == gap.id) {
                                draft.gapID = gap.id
                                sheet = nil
                            }
                        }
                    }
                }
                .navigationTitle("Work on gaps")
            }
        }
    }

    private func chooser<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            content()
                .navigationBarTitleDisplayMode(.inline)
                .disabled(launch.action != nil || !available)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { sheet = nil }.disabled(launch.action != nil)
                    }
                }
        }
        .interactiveDismissDisabled(launch.action != nil)
    }

    @ViewBuilder private func launchGoal(_ catalog: TutorStartCatalog) -> some View {
        let current = catalog.objectives.first { $0.id == draft.objectiveID }
        let missing = draft.objectiveID != nil && current == nil
        let continuing = followsPrevious && !missing
        let label = guidedTopic ? "Starting goal" : "Learning goal"
        Group {
            if catalog.objectives.count == 1, let goal = catalog.objectives.first {
                LabeledContent(label, value: continuing ? followUp?.next ?? goal.title : goal.title)
                if !continuing, let reason = catalog.practice(for: goal)?.reason {
                    Text(reason).font(.subheadline).foregroundStyle(.secondary)
                }
                if missing {
                    InlineErrorMessage(message: "Your previous goal is no longer available.")
                    Button("Use this goal") { draft.objectiveID = goal.id }
                }
            } else {
                NavigationLink {
                    TutorStartGoalChoices(catalog: catalog, starting: guidedTopic, selected: $draft.objectiveID)
                } label: {
                    let title = continuing ? followUp?.next ?? current?.title : current?.title
                    LabeledContent(label, value: title ?? (missing ? "Choose another goal" : "Let Tutor choose"))
                }
            }
        }
    }
}

private struct TutorStartGoalChoices: View {
    let catalog: TutorStartCatalog
    let starting: Bool
    @Binding var selected: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            TutorStartChoice(title: "Let Tutor choose", selected: selected == nil) {
                selected = nil
                dismiss()
            }
            ForEach(CloudLearningObjective.displayChoices(catalog.objectives, selectedID: selected)) { objective in
                TutorStartChoice(title: objective.title, detail: catalog.detail(for: objective), selected: selected == objective.id) {
                    selected = objective.id
                    dismiss()
                }
            }
        }
        .navigationTitle(starting ? "Starting goal" : "Learning goal")
        .navigationBarTitleDisplayMode(.inline)
    }
}
