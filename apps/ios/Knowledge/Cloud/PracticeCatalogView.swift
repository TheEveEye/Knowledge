import SwiftUI

struct PracticeCatalogView: View {
    let scope: PracticeScope
    @Environment(CloudLibraryStore.self) private var library
    @State private var catalog: PracticeCatalog?
    @State private var lesson: StudyActivity.Session?
    @State private var opened: StudyRoute?
    @State private var creating: String?
    @State private var preparation = PracticePreparation()
    @State private var failedGoal: String?
    @State private var goalError: String?
    @State private var variant: PracticeCatalog.Goal?
    @State private var afterOptions: StudyRoute?
    @State private var error: String?
    @State private var loading = false
    @State private var preparing = false
    @State private var settings = false
    @State private var importing = false
    @State private var openedImport: UUID?
    @State private var visible = false

    private var base: String { "/api/v1/subjects/" + scope.subjectID.uuidString.lowercased() }
    private var topics: [TopicRecord] {
        let hierarchy = library.conceptIndex.hierarchy
        if let id = scope.topicID { return hierarchy.topics.filter { $0.parentTopicID == id } }
        return hierarchy.roots.filter { $0.conceptCount > 0 }.map(\.topic)
    }
    private var title: String {
        if let id = scope.topicID, let topic = library.conceptIndex.hierarchy.topics.first(where: { $0.id == id }) {
            return topic.name
        }
        if let id = scope.conceptID, let concept = library.conceptIndex.byID[id] { return concept.concept.title }
        return library.activeSubject?.name ?? ""
    }

    // Imported sources can contribute the same task more than once.
    // Keep the first ranked match and distinguish other concepts by name.
    private struct Choice: Identifiable {
        let goal: PracticeCatalog.Goal
        let concept: String?
        var id: String { goal.id }
    }

    private func choices(_ goals: [PracticeCatalog.Goal]) -> [Choice] {
        let grouped = Dictionary(grouping: goals, by: \.title)
        var seen = Set<[String]>()
        return goals.compactMap { goal in
            let names = grouped[goal.title]
            let concept = names?.contains(where: { $0.conceptID != goal.conceptID }) == true
                ? library.conceptIndex.byID[goal.conceptID]?.concept.title : nil
            guard seen.insert([goal.title, goal.dimension, concept ?? ""]).inserted else { return nil }
            return Choice(goal: goal, concept: concept)
        }
    }

    var body: some View {
        List {
            if !library.supportsPractice {
                ContentUnavailableView("Practice isn’t available on this server", systemImage: "server.rack")
            } else if library.conceptIndex.concepts.isEmpty {
                Section {
                    Button("Import notes", systemImage: "square.and.arrow.down") { importing = true }
                }
            } else {
                if !TutorStartController.configured(library.selection(for: "chat").forTutor, in: library) {
                    Section {
                        Button("Choose an AI account", systemImage: "person.crop.circle") { settings = true }
                    }
                }
                if let catalog {
                    let available = choices(catalog.goals)
                    if let resume = catalog.resume {
                        Section("Continue") {
                            Button { opened = .session(.practice, scope.subjectID, resume.id) } label: {
                                StudyLabel(resume.title, resume.status == "pending" ? "Awaiting check" : "Saved draft",
                                           icon: "play.circle.fill")
                            }.buttonStyle(.plain)
                        }
                    }
                    if let first = available.first {
                        Section("Suggested") { goalRow(first) }
                    }
                    if let lesson, scope.topicID == nil, scope.conceptID == nil {
                        Section("Last lesson") {
                            NavigationLink {
                                TutorSessionView(subjectID: scope.subjectID, sessionID: lesson.id, startVoice: false)
                            } label: {
                                StudyLabel(lesson.title, "Tutor", icon: StudyTool.tutor.icon)
                            }
                        }
                    }
                    if scope.conceptID == nil && !topics.isEmpty {
                        Section("Topics") {
                            ForEach(topics) { topic in
                                NavigationLink {
                                    PracticeCatalogView(scope: .init(subjectID: scope.subjectID, topicID: topic.id))
                                } label: { Label(topic.name, systemImage: "folder") }
                            }
                        }
                    }
                    if available.count > 1 {
                        Section("More practice") {
                            ForEach(available.dropFirst()) { goalRow($0) }
                        }
                    }
                    if catalog.goals.isEmpty {
                        Section {
                            if !catalog.pendingConceptIDs.isEmpty {
                                let job = library.currentJob(kind: "prepareObjectives")
                                let running = ["running", "queued"].contains(job?.text("status") ?? "")
                                Button { prepare(catalog.pendingConceptIDs) } label: {
                                    if running || preparing { PracticeProgress("Preparing learning goals…") }
                                    else { Label("Prepare learning goals", systemImage: "book") }
                                }
                                .disabled(preparing || running)
                            } else {
                                Text("No verified tasks are available here yet.").foregroundStyle(.secondary)
                            }
                            tutor
                        }
                    }
                }
                if let error {
                    Section {
                        InlineErrorMessage(message: error)
                        if catalog == nil {
                            Button { Task { await load() } } label: {
                                if loading { PracticeProgress("Opening Practice…") }
                                else { Label("Try again", systemImage: "arrow.clockwise") }
                            }.disabled(loading)
                        } else { tutor }
                    }
                }
            }
        }
        .overlay {
            if loading && catalog == nil && error == nil { ProgressView("Opening Practice…") }
        }
        .navigationTitle("Practice")
        .navigationSubtitle(title)
        .navigationDestination(item: $opened) { route in StudyDestinationView(route: route) }
        .sheet(isPresented: $settings) { CloudChatGPTAccountView() }
        .newImportSheet(isPresented: $importing, subjectID: scope.subjectID) { openedImport = $0 }
        .navigationDestination(item: $openedImport) { id in
            CloudImportReviewView(importID: id.uuidString.lowercased())
        }
        .sheet(item: $variant, onDismiss: {
            if let afterOptions { opened = afterOptions; self.afterOptions = nil }
        }) { goal in
            NavigationStack {
                PracticeVariantView(preparation: preparation, continueWithTutor: {
                    afterOptions = .tool(.tutor, scope, objective: goal.objectiveID)
                }) { format, note in
                    let id = try await preparation.create(goal.target(in: scope), in: library, format: format, preference: note)
                    afterOptions = .session(.practice, scope.subjectID, id)
                }
            }
            .presentationDetents([.medium, .large])
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .task(id: library.objectiveInvalidationID(for: scope.subjectID)) { await load() }
        .refreshable { await load() }
    }

    private var tutor: some View {
        NavigationLink {
            TutorStartView(subjectID: scope.subjectID, topicID: scope.topicID, conceptID: scope.conceptID)
        } label: { Label("Continue with Tutor", systemImage: StudyTool.tutor.icon) }
    }

    @ViewBuilder private func goalRow(_ choice: Choice) -> some View {
        let goal = choice.goal
        let detail = choice.concept ?? "1 task"
        HStack(spacing: 8) {
            Button {
                guard creating == nil else { return }
                guard TutorStartController.configured(library.selection(for: "chat").forTutor, in: library) else {
                    settings = true
                    return
                }
                creating = goal.id
                failedGoal = nil
                goalError = nil
                error = nil
                Task {
                    defer { creating = nil }
                    do {
                        let id = try await preparation.create(goal.target(in: scope), in: library)
                        if visible { opened = .session(.practice, scope.subjectID, id) }
                    } catch is CancellationError {
                    } catch {
                        failedGoal = goal.id
                        goalError = error.localizedDescription
                    }
                }
            } label: {
                Group {
                    if creating == goal.id {
                        PracticeProgress(preparation.status)
                    } else {
                        StudyLabel(goal.title, goal.dimension.capitalized + " · " + detail, icon: StudyTool.practice.icon)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            Button {
                if TutorStartController.configured(library.selection(for: "chat").forTutor, in: library) {
                    failedGoal = nil
                    variant = goal
                } else { settings = true }
            } label: {
                Image(systemName: "slider.horizontal.3").frame(width: 44, height: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Choose a format for \(goal.title)" + (choice.concept.map { ", " + $0 } ?? ""))
        }
        .disabled(creating != nil)
        if failedGoal == goal.id, let goalError {
            InlineErrorMessage(message: goalError)
            NavigationLink {
                TutorStartView(subjectID: scope.subjectID, topicID: scope.topicID, conceptID: scope.conceptID,
                               objectiveID: goal.objectiveID)
            } label: { Label("Continue with Tutor", systemImage: StudyTool.tutor.icon) }
        }
    }

    private func load() async {
        guard library.supportsPractice, library.activeSubjectID == scope.subjectID else { return }
        loading = true
        defer { loading = false }
        do {
            let result = try await library.client.decoded(PracticeCatalog.self, path: base + "/practice/catalog",
                                                          method: "POST", body: .object(scope.fields))
            try Task.checkCancellation()
            catalog = result
            error = nil
            if scope.topicID == nil && scope.conceptID == nil {
                lesson = try? await library.activity(for: scope.subjectID).sessions.first { $0.tool == .tutor }
            }
        } catch is CancellationError {
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func prepare(_ ids: [UUID]) {
        preparing = true
        Task {
            defer { preparing = false }
            do {
                _ = try await library.mutate(base + "/objectives/prepare", fields: [
                    "selection": library.selection(for: "preparation").forTutor.json,
                    "topicID": scope.topicID.map { .string($0.uuidString.lowercased()) } ?? .null,
                    "conceptIDs": .array(ids.map { .string($0.uuidString.lowercased()) }),
                ])
                library.scheduleRefresh()
            } catch { self.error = error.localizedDescription }
        }
    }
}
