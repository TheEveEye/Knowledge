import SwiftUI

struct TutorStartOptions<Goals: View, Preparation: View>: View {
    @Binding var draft: TutorStartDraft
    @Binding var diagnostics: Bool
    @Binding var audioReview: Bool
    let recordingNotice: String
    @ViewBuilder let goals: () -> Goals
    @ViewBuilder let preparation: () -> Preparation
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var library = library
        NavigationStack {
            Form {
                Section {
                    goals()
                    if !draft.fromMaterial {
                        NavigationLink {
                            TutorStartSources(
                                sources: library.sources.filter { $0.text("status") == "ready" && !$0.value("archived").flag },
                                selection: draft.sourceIDs
                            ) { ids in
                                if draft.sourceIDs != ids {
                                    draft.sourceIDs = ids
                                    draft.gapID = nil
                                }
                            }
                        } label: {
                            LabeledContent("Sources", value: draft.restricted ? "\(draft.sourceIDs.count) selected · Text only" : "Supplement as needed")
                        }
                    }
                    NavigationLink {
                        Form {
                            TutorTeachingPreferences(scope: $draft.scope, practice: $draft.practice, feedback: $draft.feedback)
                        }
                        .navigationTitle("Teaching style")
                        .navigationBarTitleDisplayMode(.inline)
                    } label: {
                        let defaults = TutorTeachingDefaults(preferences: library.preferences, subjectID: library.activeSubjectID)
                        let chosen = TutorTeachingSettings(scope: draft.scope, practice: draft.practice, feedback: draft.feedback)
                        LabeledContent("Teaching style", value: defaults.label(for: chosen))
                    }
                } footer: {
                    if draft.mode == .topic, !draft.restricted,
                       library.tutorVoiceVersion.usesCoursePlanning,
                       library.entries.contains(where: { $0.text("courseID") == "ap-psychology" }) {
                        if library.tutorVoiceVersion.usesLiveAdviser {
                            Text("During voice lessons, Astra can use live captions through your ChatGPT connection to suggest follow-up questions privately to Tutor.")
                        }
                        Text("With ChatGPT connected, Knowledge saves written assessment notes with your lessons to plan future topics. With recording off, Astra assesses the saved conversation.")
                    }
                }
                if !draft.restricted {
                    Section {
                        let options = TutorVoiceOptions(preferences: library.preferences)
                        NavigationLink {
                            TutorVoiceDefaults(options: options)
                        } label: {
                            LabeledContent("Tutor voice", value: options.summary)
                        }
                        if !TutorNotebook.enabled {
                            Toggle("Automatically share board video", isOn: $library.automaticallyShareTutorBoards)
                                .accessibilityHint("During voice sessions, send Tutor the visible graph or sketchpad only.")
                        }
                        if library.apiEnabled {
                            Toggle(isOn: $audioReview) {
                                Text("Record for audio review")
                                Text(recordingNotice)
                            }
                        }
                    }
                }
                preparation()
                Section {
                    NavigationLink {
                        TutorDeveloperSettings(restricted: draft.restricted, diagnostics: $diagnostics)
                    } label: {
                        LabeledContent("Developer settings", value: diagnostics ? "Diagnostics on" : "Diagnostics off")
                    }
                }
            }
            .navigationTitle("Session options")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Options are live bindings. Closing doesn't commit or discard a draft.
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close session options", systemImage: "xmark") { dismiss() }
                        .labelStyle(.iconOnly)
                }
            }
        }
        .presentationSizing(.form)
    }
}

private struct TutorDeveloperSettings: View {
    let restricted: Bool
    @Binding var diagnostics: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var models = false

    var body: some View {
        @Bindable var library = library
        Form {
            if !restricted {
                Section {
                    Picker("Tutor version", selection: $library.tutorVoiceVersion) {
                        ForEach(TutorVoiceVersion.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                } footer: {
                    if library.tutorVoiceVersion.usesLiveAdviser {
                        Text("For AP Psychology topics, Astra 6.3 Low advises Tutor through the selected ChatGPT connection. Voice continues if advice is unavailable.")
                    } else if library.tutorVoiceVersion.usesCoursePlanning {
                        Text("For AP Psychology topics, Astra 6.3 uses written lesson observations through your ChatGPT connection to plan future lessons.")
                    }
                }
            }
            TutorDiagnosticsOptIn(enabled: $diagnostics)
            Section("AI connection") {
                if !restricted {
                    LabeledContent("Voice", value: library.apiEnabled ? "GPT Live 1.2 · Server API allowance" : "Server API allowance unavailable")
                }
                LabeledContent("Teaching model", value: library.aiSelectionSummary(library.selection(for: "chat").forTutor.json))
                LabeledContent("Preparation model", value: library.aiSelectionSummary(library.selection(for: "preparation").forTutor.json))
                Button("Connection settings") { models = true }
            }
        }
        .navigationTitle("Developer settings")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $models) { CloudChatGPTAccountView() }
    }
}

private struct TutorTeachingDefaults {
    let subject: TutorTeachingSettings?
    let account: TutorTeachingSettings

    init(preferences: CloudJSON, subjectID: UUID?) {
        let stored = preferences.value("values").value("tutorTeaching")
        subject = subjectID.flatMap { TutorTeachingSettings(stored: stored.value("subjects").value($0.uuidString.lowercased())) }
        account = TutorTeachingSettings(stored: stored.value("account")) ?? .standard
    }

    func label(for selection: TutorTeachingSettings) -> String {
        if subject == selection { return "Subject default" }
        if subject == nil && account == selection { return "Account default" }
        return "Just this session"
    }
}

struct TutorTeachingPreferences: View {
    @Binding var scope: String
    @Binding var practice: String
    @Binding var feedback: String
    @Environment(CloudLibraryStore.self) private var library
    @State private var saving = false
    @State private var error: String?
    @State private var saved: TutorTeachingSettings?

    private enum SaveTarget { case account, subject, inherit }
    private var selection: TutorTeachingSettings {
        .init(scope: scope, practice: practice, feedback: feedback)
    }

    var body: some View {
        Picker("Scope", selection: $scope) {
            Text("Required material").tag("required")
            Text("Go a little further").tag("further")
            Text("Explore").tag("explore")
        }
        Picker("Practice", selection: $practice) {
            Text("Consolidate").tag("consolidate")
            Text("Adaptive").tag("adaptive")
            Text("Stretch").tag("stretch")
        }
        Picker("Feedback", selection: $feedback) {
            Text("Direct").tag("direct")
            Text("Occasional perspective").tag("perspective")
            Text("Supportive").tag("supportive")
        }
        if let subject = library.activeSubject {
            let key = subject.id.uuidString.lowercased()
            let defaults = TutorTeachingDefaults(preferences: library.preferences, subjectID: subject.id)
            Menu {
                Button("Save for \(subject.name)") { save(.subject, key: key) }
                    .disabled(defaults.subject == selection)
                Button("Save as account default") { save(.account, key: key) }
                    .disabled(defaults.account == selection)
                if defaults.subject != nil {
                    Button("Use account default for \(subject.name)") { save(.inherit, key: key) }
                }
            } label: {
                LabeledContent {
                    ActionProgressLabel(title: saved == selection ? "Saved" : defaults.label(for: selection),
                                        isBusy: saving, busyTitle: "Saving…")
                        .foregroundStyle(Color.secondary)
                } label: {
                    Text("Teaching defaults").foregroundStyle(Color.primary)
                }
            }
            .disabled(saving)
            .onChange(of: selection) { _, value in
                if saved != value { saved = nil }
                error = nil
            }
            if let error { InlineErrorMessage(message: error) }
        }
    }

    private func save(_ target: SaveTarget, key: String) {
        guard !saving, library.activeSubjectID?.uuidString.lowercased() == key else { return }
        var values = library.preferences.value("values").object
        var defaults = values["tutorTeaching"]?.object ?? [:]
        var subjects = defaults["subjects"]?.object ?? [:]
        let version = library.preferences.value("version")
        let chosen = selection
        switch target {
        case .account: defaults["account"] = chosen.json
        case .subject: subjects[key] = chosen.json
        case .inherit: subjects.removeValue(forKey: key)
        }
        defaults["subjects"] = .object(subjects)
        values["tutorTeaching"] = .object(defaults)
        error = nil
        saving = true
        Task {
            defer { saving = false }
            do {
                try await library.savePreferences(values, expectedVersion: version)
                guard library.activeSubjectID?.uuidString.lowercased() == key, selection == chosen else { return }
                if target == .inherit {
                    let inherited = TutorTeachingSettings(stored: defaults["account"] ?? .null) ?? .standard
                    scope = inherited.scope
                    practice = inherited.practice
                    feedback = inherited.feedback
                }
                saved = selection
            } catch is CancellationError {}
            catch { self.error = error.localizedDescription }
        }
    }
}

struct TutorStartChoice: View {
    let title: String
    var detail: String?
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                VStack(alignment: .leading) {
                    Text(title).foregroundStyle(Color.primary)
                    if let detail, !detail.isEmpty { Text(detail).font(.subheadline).foregroundStyle(Color.secondary) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true) }
            }
            .contentShape(.rect)
        }
        .multilineTextAlignment(.leading)
        .accessibilityLabel(title)
        .accessibilityValue(detail ?? "")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct TutorStartPreparation: View {
    let count: Int
    let funding: String?
    let jobID: UUID?
    let submitting: Bool
    let blocked: Bool
    let conflict: Bool
    let prepare: () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var models = false
    @State private var jobs = false

    var body: some View {
        let job = jobID.flatMap { id in library.jobs.first { UUID(uuidString: $0.cloudID) == id } }
        let pending = submitting || (jobID != nil && job == nil)
        if let job, ["running", "queued", "paused", "blocked"].contains(job.text("status")) {
            CloudJobRow(job: job)
        } else if let funding {
            Button(action: prepare) {
                VStack(alignment: .leading) {
                    ActionProgressLabel(title: count == 1 ? "Prepare objectives" : "Prepare objectives for \(count) concepts",
                                        systemImage: "sparkles", isBusy: pending, busyTitle: "Preparing objectives…")
                        .foregroundStyle(Color.primary)
                    Text(funding).font(.footnote).foregroundStyle(Color.secondary)
                }
            }
            .disabled(pending || blocked)
            if conflict {
                Button("Review background work", systemImage: "arrow.triangle.2.circlepath") { jobs = true }
                    .sheet(isPresented: $jobs) {
                        NavigationStack {
                            CloudJobsView()
                                .toolbar {
                                    ToolbarItem(placement: .confirmationAction) { Button("Done") { jobs = false } }
                                }
                        }
                    }
            }
        } else {
            Button("Choose an AI connection for objectives", systemImage: "slider.horizontal.3") { models = true }
                .sheet(isPresented: $models) { CloudChatGPTAccountView() }
        }
    }
}

struct TutorStartFocusPicker: View {
    let index: CloudConceptIndex
    let focus: TutorStartDraft.Focus
    let choose: (TutorStartDraft.Focus) -> Void
    @State private var search = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            TutorStartFocusRows(index: index, focus: focus, search: search, select: {
                choose($0)
                dismiss()
            })
        }
        .navigationTitle("Topic or concept")
        .searchable(text: $search, prompt: "Topic or concept")
    }
}

struct TutorStartFocusRows: View {
    let index: CloudConceptIndex
    let focus: TutorStartDraft.Focus
    let search: String
    var recommendationTap = 0
    var scrollToConcept: ((UUID) -> Void)?
    let select: (TutorStartDraft.Focus) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var expansion = TutorTopicExpansion()
    @State private var revealed: Selection?
    @State private var scrollRequest: Selection?

    private struct Selection: Equatable {
        let focus: TutorStartDraft.Focus
        let recommendationTap: Int
    }

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let choices = TutorTopicChoices(index: index, focus: focus) { next in
            // A tap on a topic in the tree selects it without changing its disclosure.
            if query.isEmpty, next.topicID != nil {
                revealed = Selection(focus: next, recommendationTap: recommendationTap)
            }
            select(next)
        }
        let selection = Selection(focus: focus, recommendationTap: recommendationTap)
        if query.isEmpty {
            Section {
                choices.option(title: "Whole subject", target: .init())
                ForEach(index.hierarchy.roots) { node in
                    TutorTopicBranch(node: node, choices: choices, expansion: $expansion)
                }
            }
            .onChange(of: selection, initial: true) { previous, current in
                reveal(current, scroll: previous.recommendationTap != current.recommendationTap)
            }
            .onChange(of: scrollRequest) { _, request in
                guard request == selection, let id = focus.conceptID, let scrollToConcept else { return }
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) {
                    scrollToConcept(id)
                }
            }
            let unsorted = index.hierarchy.unsortedIDs
            if !unsorted.isEmpty {
                Section("Unsorted · \(unsorted.count)") { choices.concepts(unsorted) }
            }
        } else {
            TutorTopicResults(query: query, choices: choices)
        }
    }

    private func reveal(_ selection: Selection, scroll: Bool) {
        guard revealed != selection else { return }
        revealed = selection
        // Let the list register newly disclosed rows before scrolling, even
        // if Reduce Motion makes the expansion complete immediately.
        withAnimation(scroll && !reduceMotion ? .smooth(duration: 0.22) : nil) {
            expansion.reveal(selection.focus, in: index.hierarchy)
        } completion: {
            if scroll, revealed == selection { scrollRequest = selection }
        }
    }
}

struct TutorStartSources: View {
    let sources: [CloudJSON]
    let save: (Set<UUID>) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<UUID>
    @State private var restricted: Bool

    init(sources: [CloudJSON], selection: Set<UUID>, save: @escaping (Set<UUID>) -> Void) {
        self.sources = sources
        self.save = save
        self.selected = selection
        self.restricted = !selection.isEmpty
    }

    var body: some View {
        let available = Set(sources.compactMap { UUID(uuidString: $0.cloudID) })
        let matching = selected.intersection(available)
        List {
            Picker("Sources", selection: $restricted) {
                Text("Supplement as needed").tag(false)
                Text("Selected sources only · Text").tag(true)
            }
            .pickerStyle(.inline)
            if restricted {
                Section("Select up to \(TutorStartDraft.sourceLimit) sources") {
                    if sources.isEmpty { Text("No sources are ready for this subject.").foregroundStyle(.secondary) }
                    if selected != matching {
                        InlineErrorMessage(message: "Some selected sources are no longer available. Review your selection.")
                    }
                    ForEach(sources, id: \.cloudID) { source in
                        if let id = UUID(uuidString: source.cloudID) {
                            let checked = selected.contains(id)
                            TutorStartChoice(title: source.text("title"), selected: checked) {
                                if checked { selected.remove(id) } else { selected.insert(id) }
                            }
                            .disabled(!checked && matching.count >= TutorStartDraft.sourceLimit)
                        }
                    }
                }
            }
        }
        .navigationTitle("Sources")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") {
                    save(restricted ? matching : [])
                    dismiss()
                }
                .disabled(restricted && matching.isEmpty)
            }
        }
    }
}
