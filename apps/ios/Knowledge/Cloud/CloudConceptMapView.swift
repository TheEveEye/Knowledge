import SwiftUI

struct CloudConceptMapLabel: View {
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let status = library.currentJob(kind: "prepareObjectives")?.text("status")
        let title = status.map { "Learning objectives · " + $0 } ?? "Learning objectives"
        Label {
            VStack(alignment: .leading, spacing: 4) {
                Text("Concept map").font(.headline)
                ActionProgressLabel(title: title, isBusy: status == "running")
                    .controlSize(.small).font(.subheadline).foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
        } icon: {
            Image(systemName: "point.3.connected.trianglepath.dotted").font(.title2).foregroundStyle(.teal)
        }
    }
}

struct CloudConceptMapView: View {
    let subjectID: UUID
    private let returnSessionID: UUID?
    @Environment(\.dismiss) private var dismiss
    @Environment(CloudLibraryStore.self) private var library
    @State private var graph: CloudConceptGraph?
    @State private var objectives: CloudObjectiveIndex?
    @State private var objectiveError: String?
    @State private var retry = 0
    @State private var loading = false
    @State private var selectedID: UUID?
    @State private var focusRequest = 0
    @State private var history: [UUID] = []
    @State private var browsing = false
    @State private var showingDetails = false
    @State private var afterDetails: TutorMapDestination?
    @State private var settings = false
    @State private var objectiveSettings = false
    @State private var showActivity: Bool
    @State private var activity: (request: ActivityRequest, value: TutorMapActivity)?
    @State private var activityError: String?
    @State private var loadingActivity = false
    @State private var tutorDestination: TutorMapDestination?

    init(subjectID: UUID, initialConceptID: UUID? = nil, returnSessionID: UUID? = nil) {
        self.subjectID = subjectID
        self.returnSessionID = returnSessionID
        _selectedID = State(initialValue: initialConceptID)
        _showActivity = State(initialValue: returnSessionID != nil)
    }

    private struct ActivityRequest: Equatable {
        let revisionID: UUID
        let tutorChange: Int
        let objectiveChange: Int
    }

    private var activityRequest: ActivityRequest? {
        guard showActivity, library.ready, library.isForeground, let revisionID else { return nil }
        return ActivityRequest(revisionID: revisionID, tutorChange: library.tutorInvalidationID(for: subjectID),
                               objectiveChange: library.objectiveInvalidationID(for: subjectID))
    }

    private var currentActivity: TutorMapActivity? {
        // A challenge or a rechecked proof can change evidence without
        // changing the subject revision. Never keep displaying the old ring.
        guard let activity, activity.request == activityRequest, activity.value.subjectID == subjectID else { return nil }
        return activity.value
    }

    private struct ObjectiveRequest: Equatable {
        let revisionID: UUID?
        let invalidation: Int
        let finishedJobs: [String]
        let retry: Int
    }

    private var revisionID: UUID? {
        guard library.activeSubjectID == subjectID, library.loadedSubjectID == subjectID else { return nil }
        return library.displayedRevisionID
    }

    private var request: ObjectiveRequest {
        let finished = library.jobs.filter {
            $0.text("kind") == "prepareObjectives" && !["running", "queued"].contains($0.text("status"))
        }
        return .init(revisionID: library.ready ? revisionID : nil,
                     invalidation: library.objectiveInvalidationID(for: subjectID),
                     finishedJobs: finished.map(\.cloudID), retry: retry)
    }

    private var currentObjectives: CloudObjectiveIndex? {
        objectives?.revisionID == revisionID ? objectives : nil
    }

    private var currentGraph: CloudConceptGraph? {
        graph?.revisionID == revisionID ? graph : nil
    }

    private var focus: CloudEntity? {
        selectedID.flatMap { currentGraph?.concepts[$0] }
    }

    var body: some View {
        let key = request
        let activityKey = activityRequest
        Group {
            if library.conceptIndex.concepts.isEmpty {
                ContentUnavailableView("No saved concepts", systemImage: "point.3.connected.trianglepath.dotted")
            } else if let graph = currentGraph {
                map(graph)
                    .id(graph.revisionID)
            } else {
                ActionProgressLabel(title: "Opening concept map…", isBusy: true)
            }
        }
        .navigationTitle("Concept map")
        .navigationBarTitleDisplayMode(.inline)
        .navigationSubtitle(library.activeSubject?.name ?? "")
        .toolbar {
            if !history.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Previous concept", systemImage: "arrow.uturn.backward") {
                        selectedID = history.popLast()
                        focusRequest += 1
                    }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Find a concept", systemImage: "magnifyingglass") { browsing = true }
                    .disabled(currentGraph == nil)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu("Map options", systemImage: "ellipsis") {
                    Toggle(isOn: $showActivity) {
                        ActionProgressLabel(title: "Show study activity", systemImage: "graduationcap",
                                            isBusy: loadingActivity, busyTitle: "Loading activity…")
                    }
                    Button("Model settings", systemImage: "slider.horizontal.3") { settings = true }
                    NavigationLink { CloudJobsView() } label: { Label("Background work", systemImage: "arrow.triangle.2.circlepath") }
                }
            }
        }
        .sheet(isPresented: $browsing) {
            CloudMapBrowser(selectedID: focus?.id, objectives: currentObjectives, activity: currentActivity) { id in
                browsing = false
                select(id)
            }
        }
        .sheet(isPresented: $showingDetails, onDismiss: {
            guard let target = afterDetails else { return }
            afterDetails = nil
            openTutor(target)
        }) {
            if let graph = currentGraph, let focus {
                details(focus, graph: graph)
            }
        }
        .sheet(isPresented: $settings) { CloudChatGPTAccountView() }
        .navigationDestination(item: $tutorDestination) { target in
            switch target {
            case .session(let id):
                TutorSessionView(subjectID: subjectID, sessionID: id, startVoice: false)
            case .independent(let id):
                PracticeSessionScreen(sessionID: id)
            case .practice(let concept, let objective):
                TutorStartView(subjectID: subjectID, conceptID: concept, objectiveID: objective)
            case .work(let session, let version):
                TutorExampleView(sessionID: session, version: version)
            }
        }
        .task(id: revisionID) {
            guard let revisionID, graph?.revisionID != revisionID else { return }
            guard let updated = try? await CloudConceptGraph.build(revisionID: revisionID,
                concepts: library.conceptIndex.concepts, entries: library.entries,
                placements: library.conceptIndex.hierarchy.placements),
                !Task.isCancelled, self.revisionID == revisionID else { return }
            history.removeAll { updated.concepts[$0] == nil }
            if let selectedID, updated.concepts[selectedID] == nil {
                self.selectedID = nil
                showingDetails = false
            }
            graph = updated
        }
        .task(id: key) { await loadObjectives(key) }
        .task(id: activityKey) { await loadActivity(activityKey) }
        .alert("Couldn’t load study activity", isPresented: Binding(
            get: { activityError != nil }, set: { if !$0 { activityError = nil } }
        )) {
            Button("Retry") { showActivity = true }
            Button("Cancel", role: .cancel) {}
        } message: { Text(activityError ?? "") }
    }

    private func map(_ graph: CloudConceptGraph) -> some View {
        // Use the same live Recall estimate as the library. A session count or
        // an objective observation is separate evidence and cannot set a score.
        let colors = graph.layout.ids.map { id in
            library.displayProficiency(id).value.map { RecallProficiencyColor.color(for: $0) }
        }
        // A saved connection is not a teaching requirement. Highlight only
        // the prerequisites explicitly declared by this concept's own goals.
        let prerequisites = prerequisites(for: focus?.id, in: graph)
        return VStack(spacing: 8) {
            CloudConceptDiagram(layout: graph.layout, colors: colors, demonstrated: currentActivity?.demonstrated ?? [],
                                conversational: currentActivity?.conversational ?? [],
                                prerequisites: prerequisites, selectedID: focus?.id,
                                focusRequest: focusRequest, select: select, browse: { browsing = true })
            if let focus {
                Button { showingDetails = true } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(focus.title).font(.headline).foregroundStyle(.primary)
                            Text(library.displayProficiency(focus.id).accessibilityValue)
                                .font(.subheadline).foregroundStyle(.secondary)
                            if let label = currentActivity?.label(for: focus.id) {
                                Label(label, systemImage: "graduationcap").font(.caption).foregroundStyle(.secondary)
                            }
                            if !prerequisites.isEmpty {
                                Label(prerequisites.count == 1 ? "1 goal prerequisite" : "\(prerequisites.count) goal prerequisites",
                                      systemImage: "key.fill")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        Label("Details", systemImage: "info.circle")
                            .foregroundStyle(Color.accentColor)
                    }
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 44)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Show details, connections, and learning objectives")
                .padding(.horizontal)
            } else {
                CloudConceptLegend(layout: graph.layout, showsEvidence: currentActivity?.demonstrated.isEmpty == false,
                                   showsDiscussion: currentActivity?.conversational.isEmpty == false)
            }
        }
    }

    private func prerequisites(for id: UUID?, in graph: CloudConceptGraph) -> Set<UUID> {
        guard let id, let index = currentObjectives else { return [] }
        var result = Set<UUID>()
        for goal in index.sourceObjectives where goal.conceptID == id {
            for other in goal.prerequisiteConceptIDs where other != id && graph.concepts[other] != nil {
                result.insert(other)
            }
        }
        return result
    }

    private func details(_ focus: CloudEntity, graph: CloudConceptGraph) -> some View {
        NavigationStack {
            CloudConceptFocus(concept: focus, graph: graph, select: { select($0) }) { evidence in
                LinkedMaterials(conceptID: focus.id)
                CloudObjectiveSection(concept: focus, graph: graph, index: currentObjectives, activity: currentActivity,
                                      error: objectiveError, loading: loading, reload: { retry += 1 },
                                      settings: { objectiveSettings = true }, select: { select($0) }, open: { destination in
                    afterDetails = destination
                    showingDetails = false
                }, evidence: evidence)
            }
            .navigationTitle(focus.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { showingDetails = false }
                }
            }
            .sheet(isPresented: $objectiveSettings) { CloudChatGPTAccountView() }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .cloudConnectionGate()
    }

    private func openTutor(_ destination: TutorMapDestination) {
        if case .session(let id) = destination, id == returnSessionID {
            dismiss()
        } else {
            tutorDestination = destination
        }
    }

    private func loadActivity(_ key: ActivityRequest?) async {
        guard let key else {
            activity = nil
            loadingActivity = false
            return
        }
        loadingActivity = true
        defer { if !Task.isCancelled, activityRequest == key { loadingActivity = false } }
        do {
            let result = try await library.client.decoded(TutorMapActivity.self,
                path: "/api/v1/subjects/\(subjectID.uuidString.lowercased())/tutor/activity")
            try Task.checkCancellation()
            guard activityRequest == key else { return }
            guard result.subjectID == subjectID else { throw KnowledgeAccountError.invalidResponse }
            guard result.revisionID == key.revisionID else {
                library.scheduleRefresh()
                throw CloudFailure(code: "VERSION_CONFLICT", message: "The subject changed. Reload the map.")
            }
            activity = (key, result)
        } catch is CancellationError {}
        catch {
            guard !Task.isCancelled, activityRequest == key else { return }
            activityError = error.localizedDescription
            showActivity = false
        }
    }

    private func select(_ id: UUID?) {
        if let id, currentGraph?.concepts[id] == nil { return }
        if let focus, focus.id != id { history.append(focus.id) }
        showingDetails = false
        selectedID = id
        focusRequest += 1
    }

    private func loadObjectives(_ key: ObjectiveRequest) async {
        guard let revision = key.revisionID else { return }
        loading = true
        defer { if !Task.isCancelled, request == key { loading = false } }
        do {
            // A checkpoint and its job transition can arrive together.
            if currentObjectives != nil, objectiveError == nil { try await Task.sleep(for: .milliseconds(250)) }
            let index = try await library.client.decoded(CloudObjectiveIndex.self,
                path: "/api/v1/subjects/\(subjectID.uuidString.lowercased())/objectives")
            try Task.checkCancellation()
            guard request == key else { return }
            guard index.subjectID == subjectID else { throw KnowledgeAccountError.invalidResponse }
            try library.checkObjectiveRevision(index.revisionID, expected: revision)
            objectives = index
            objectiveError = nil
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, request == key else { return }
            objectiveError = error.localizedDescription
        }
    }
}

private struct CloudConceptLegend: View {
    let layout: CloudConceptLayout
    let showsEvidence: Bool
    let showsDiscussion: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var ringSize: CGFloat = 12

    var body: some View {
        let concepts = layout.ids.count == 1 ? "1 concept" : "\(layout.ids.count) concepts"
        let links = layout.links.count == 1 ? "1 connection" : "\(layout.links.count) connections"
        VStack(spacing: 6) {
            Text("\(concepts) · \(links)").font(.subheadline)
            let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(spacing: 16))
            row {
                HStack(spacing: 5) {
                    Text("Recall")
                    Text("0%")
                    Capsule()
                        .fill(.linearGradient(colors: (0...20).map { RecallProficiencyColor.color(for: Double($0) / 20) },
                                              startPoint: .leading, endPoint: .trailing))
                        .frame(maxWidth: 86, maxHeight: 7)
                        .accessibilityHidden(true)
                    Text("100%")
                }
                Label("Unassessed", systemImage: "circle")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            if showsEvidence || showsDiscussion {
                row {
                    if showsEvidence { legendItem(.checked) }
                    if showsDiscussion { legendItem(.conversation) }
                }
                .font(.caption)
            }
        }
        .padding(.horizontal)
        .accessibilityElement(children: .combine)
    }

    private func legendItem(_ mark: TutorMapMark) -> some View {
        Label {
            Text(mark == .checked ? "Checked without help" : "In conversation without help")
        } icon: {
            Circle()
                .stroke(Color.accentColor, style: mark.stroke(radius: ringSize / 2))
                .frame(width: ringSize, height: ringSize)
        }
    }
}

private struct CloudConceptFocus<Objectives: View>: View {
    let concept: CloudEntity
    let graph: CloudConceptGraph
    let select: (UUID) -> Void
    @ViewBuilder let objectives: (Binding<EvidencePresentation?>) -> Objectives
    @State private var evidence: EvidencePresentation?

    var body: some View {
        let branches = graph.branches[concept.id] ?? []
        let facts = graph.facts[concept.id] ?? []
        List {
            Section {
                DisclosureGroup("Concept summary") {
                    Text(concept.text("explanation")).textSelection(.enabled)
                    if !concept.evidencePresentation.references.isEmpty {
                        Button("View source") { evidence = concept.evidencePresentation }
                    }
                }
                if !branches.isEmpty {
                    DisclosureGroup("Saved connections · \(branches.count)") {
                        ForEach(branches) { branch in
                            connection(branch)
                        }
                    }
                }
                if !facts.isEmpty {
                    DisclosureGroup("Facts · \(facts.count)") {
                        ForEach(facts) { fact in
                            SavedFactRow(kind: fact.text("kind"), origin: fact.text("origin"),
                                         backgroundNote: fact.fields["background"]?.text("text"), statement: fact.text("statement"),
                                         qualifications: fact.text("qualifications"), isUserEdited: !fact.protectedFields.isEmpty,
                                         reviewNote: fact.fields["reviewNote"]?.string) { evidence = fact.evidencePresentation }
                        }
                    }
                }
            }
            objectives($evidence)
        }
        .listStyle(.insetGrouped)
        .sheet(item: $evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
    }

    private func connection(_ branch: CloudConceptGraph.Branch) -> some View {
        let entry = branch.connection
        return SavedConnectionRow(heading: {
            Button { select(branch.neighbor.id) } label: {
                Text(branch.statement(about: concept)).font(.headline).multilineTextAlignment(.leading)
            }
            .accessibilityHint("Show \(branch.neighbor.title) in the map")
        }, explanation: entry.text("explanation"), isInferred: branch.inferred,
           isUserEdited: !entry.protectedFields.isEmpty, reviewNote: entry.fields["reviewNote"]?.string) {
            evidence = entry.evidencePresentation
        }
        .buttonStyle(.borderless)
    }
}

private struct CloudMapBrowser: View {
    let selectedID: UUID?
    let objectives: CloudObjectiveIndex?
    let activity: TutorMapActivity?
    let select: (UUID) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var filter = TutorMapActivity.Filter.all

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let results = library.conceptIndex.matching(query, include: { row in
            activity?.includes(row.id, in: filter) ?? true
        }, related: { row in
            objectives?.byConcept[row.id]?.contains { $0.title.localizedStandardContains(query) } == true
        })
        let matches = ordered(results, query: query)
        NavigationStack {
            List(matches) { row in
                let goals = objectives?.goals(for: row.id, activity: activity) ?? []
                let proficiency = library.displayProficiency(row.id)
                Button { select(row.id) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(row.concept.title).font(.headline)
                            Spacer(minLength: 4)
                            ProficiencyRowLabel(proficiency: proficiency)
                            if row.id == selectedID {
                                Image(systemName: "checkmark").accessibilityHidden(true)
                            }
                        }
                        Text(row.path).font(.subheadline).foregroundStyle(.secondary)
                        if let evidence = activity?.label(for: row.id, matching: filter) {
                            Label(evidence, systemImage: "graduationcap").font(.caption).foregroundStyle(.secondary)
                        }
                        if !query.isEmpty, let goal = goals.first(where: { $0.title.localizedStandardContains(query) }) {
                            Label(goal.title, systemImage: "target").font(.callout)
                        } else if !goals.isEmpty {
                            Text(goals.count == 1 ? "1 objective" : "\(goals.count) objectives")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if objectives?.issueConceptIDs.contains(row.id) == true {
                            Label(goals.isEmpty ? "Material needs review" : "Other material needs review",
                                  systemImage: "exclamationmark.triangle").font(.caption)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .listRowBackground(ProficiencyRowBackground(value: proficiency.value))
                .accessibilityValue(proficiency.accessibilityValue)
                .accessibilityAddTraits(row.id == selectedID ? .isSelected : [])
            }
            .navigationTitle("Concepts")
            .navigationBarTitleDisplayMode(.inline)
            .navigationSubtitle(activity == nil || filter == .all ? "" : filter.rawValue)
            .searchable(text: $search, prompt: "Concept, topic, or objective")
            .overlay {
                if matches.isEmpty {
                    if filter != .all && query.isEmpty {
                        ContentUnavailableView("No matching study activity", systemImage: "graduationcap")
                    } else { ContentUnavailableView.search(text: search) }
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                if let activity, activity.hasResults(for: .visited) || filter != .all {
                    ToolbarItem(placement: .primaryAction) {
                        Menu("Filter concepts", systemImage: "line.3.horizontal.decrease.circle") {
                            Picker("Study activity", selection: $filter) {
                                ForEach(TutorMapActivity.Filter.allCases.filter { $0 == filter || activity.hasResults(for: $0) }, id: \.self) { choice in
                                    Text(choice.rawValue).tag(choice)
                                }
                            }
                        }
                        .accessibilityValue(filter.rawValue)
                    }
                }
            }
        }
        .cloudConnectionGate()
    }

    private func ordered(_ rows: [CloudConceptIndex.Row], query: String) -> [CloudConceptIndex.Row] {
        guard query.isEmpty, filter == .all, let activity else { return rows }
        let shown = activity.demonstrated.union(activity.conversational)
        guard !shown.isEmpty else { return rows }
        return rows.filter { shown.contains($0.id) } + rows.filter { !shown.contains($0.id) }
    }
}
