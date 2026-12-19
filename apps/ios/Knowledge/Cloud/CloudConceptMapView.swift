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
    var initialConceptID: UUID?
    @Environment(CloudLibraryStore.self) private var library
    @State private var graph: CloudConceptGraph?
    @State private var objectives: CloudObjectiveIndex?
    @State private var objectiveError: String?
    @State private var retry = 0
    @State private var loading = false
    @State private var selectedID: UUID?
    @State private var history: [UUID] = []
    @State private var browsing = false
    @State private var settings = false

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

    private var focus: CloudEntity? {
        guard let graph, graph.revisionID == revisionID else { return nil }
        return (selectedID ?? initialConceptID).flatMap { graph.concepts[$0] } ?? graph.startingConcept
    }

    var body: some View {
        let key = request
        Group {
            if let graph, let focus {
                CloudConceptFocus(concept: focus, graph: graph, chooseConcept: { browsing = true }, select: select) { evidence in
                    CloudObjectiveSection(concept: focus, graph: graph, index: currentObjectives,
                                          error: objectiveError, loading: loading,
                                          reload: { retry += 1 }, settings: { settings = true }, select: select, evidence: evidence)
                }
                .id(focus.id)
            } else if library.conceptIndex.concepts.isEmpty {
                ContentUnavailableView("No saved concepts", systemImage: "point.3.connected.trianglepath.dotted")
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
                    Button("Previous concept", systemImage: "arrow.uturn.backward") { selectedID = history.popLast() }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Find a concept", systemImage: "magnifyingglass") { browsing = true }
                    .disabled(focus == nil)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu("Map options", systemImage: "ellipsis") {
                    Button("Model settings", systemImage: "slider.horizontal.3") { settings = true }
                    NavigationLink { CloudJobsView() } label: { Label("Background work", systemImage: "arrow.triangle.2.circlepath") }
                }
            }
        }
        .sheet(isPresented: $browsing) {
            CloudMapBrowser(selectedID: focus?.id, objectives: currentObjectives) { id in
                browsing = false
                select(id)
            }
        }
        .sheet(isPresented: $settings) { CloudChatGPTAccountView() }
        .task(id: revisionID) {
            guard let revisionID, graph?.revisionID != revisionID else { return }
            guard let updated = try? await CloudConceptGraph.build(revisionID: revisionID,
                concepts: library.conceptIndex.concepts, entries: library.entries),
                !Task.isCancelled, self.revisionID == revisionID else { return }
            history.removeAll { updated.concepts[$0] == nil }
            graph = updated
        }
        .task(id: key) { await loadObjectives(key) }
    }

    private func select(_ id: UUID) {
        guard let focus, focus.id != id, graph?.concepts[id] != nil else { return }
        history.append(focus.id)
        selectedID = id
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
            guard index.revisionID == revision else {
                library.scheduleRefresh()
                throw CloudFailure(code: "VERSION_CONFLICT", message: "The subject changed. Reload its learning objectives.")
            }
            objectives = index
            objectiveError = nil
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, request == key else { return }
            objectiveError = error.localizedDescription
        }
    }
}

private struct CloudConceptFocus<Objectives: View>: View {
    let concept: CloudEntity
    let graph: CloudConceptGraph
    let chooseConcept: () -> Void
    let select: (UUID) -> Void
    @ViewBuilder let objectives: (Binding<EvidencePresentation?>) -> Objectives
    @State private var evidence: EvidencePresentation?

    var body: some View {
        let branches = graph.branches[concept.id] ?? []
        let facts = graph.facts[concept.id] ?? []
        List {
            Section {
                CloudConceptDiagram(concept: concept, branches: branches, chooseConcept: chooseConcept, focus: select)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            Section {
                DisclosureGroup("Concept summary") {
                    Text(concept.text("explanation")).textSelection(.enabled)
                    if !concept.evidencePresentation.references.isEmpty {
                        Button("View source") { evidence = concept.evidencePresentation }
                    }
                }
                if !branches.isEmpty {
                    DisclosureGroup("Connections · \(branches.count)") {
                        ForEach(branches) { branch in
                            connection(branch)
                        }
                    }
                }
                if !facts.isEmpty {
                    DisclosureGroup("Facts · \(facts.count)") {
                        ForEach(facts) { fact in
                            SavedFactRow(kind: fact.text("kind"), statement: fact.text("statement"),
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
    let select: (UUID) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let rows = library.conceptIndex.rows
        let matches = query.isEmpty ? rows : rows.filter { row in
            row.searchText.localizedCaseInsensitiveContains(query) ||
                objectives?.byConcept[row.id]?.contains { $0.title.localizedCaseInsensitiveContains(query) } == true
        }
        NavigationStack {
            List(matches) { row in
                let goals = objectives?.byConcept[row.id] ?? []
                Button { select(row.id) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(row.concept.title).font(.headline)
                            if row.id == selectedID {
                                Spacer()
                                Image(systemName: "checkmark").accessibilityHidden(true)
                            }
                        }
                        Text(row.path).font(.subheadline).foregroundStyle(.secondary)
                        if !query.isEmpty, let goal = goals.first(where: { $0.title.localizedCaseInsensitiveContains(query) }) {
                            Label(goal.title, systemImage: "target").font(.callout)
                        } else if !goals.isEmpty {
                            Text(goals.count == 1 ? "1 objective" : "\(goals.count) objectives")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if objectives?.issueConceptIDs.contains(row.id) == true {
                            Label("Objective needs review", systemImage: "exclamationmark.triangle").font(.caption)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(row.id == selectedID ? .isSelected : [])
            }
            .navigationTitle("Concepts")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "Concept, topic, or objective")
            .overlay { if matches.isEmpty { ContentUnavailableView.search(text: search) } }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .cloudConnectionGate()
    }
}
