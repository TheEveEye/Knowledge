import SwiftUI

nonisolated enum StudyTool: String, Hashable, Decodable, CaseIterable {
    case tutor, practice, recall
    var name: String { rawValue.capitalized }
    var icon: String {
        switch self {
        case .tutor: "graduationcap.fill"
        case .practice: "pencil.and.outline"
        case .recall: "brain.head.profile"
        }
    }
}

nonisolated enum StudyRoute: Hashable {
    case choose(StudyTool)
    case conceptMap(UUID?)
    case sessions
    case tool(StudyTool, PracticeScope, objective: String? = nil, gap: String? = nil)
    case session(StudyTool, UUID, UUID, voice: Bool = false, history: Bool = false)

    var subjectID: UUID? {
        switch self {
        case .choose, .sessions: nil
        case .conceptMap(let id): id
        case let .tool(_, scope, _, _): scope.subjectID
        case let .session(_, subjectID, _, _, _): subjectID
        }
    }
}

nonisolated struct StudyActivity: Decodable, Sendable {
    struct Session: Decodable, Sendable, Identifiable {
        let id, subjectID: UUID
        let title, updatedAt: String
        let tool: StudyTool
        let finished: Bool
        let voice: Bool?
        let status: String?
        var route: StudyRoute {
            .session(tool, subjectID, id, voice: voice == true && !finished, history: finished)
        }
    }
    struct Suggestion: Decodable, Sendable, Identifiable {
        let subjectID: UUID
        let tool: StudyTool
        let title, reason: String
        let sessionID, previousID, conceptID: UUID?
        let previousTool: StudyTool?
        let objectiveID, objectiveVersion, criterionID, revisitAt: String?
        let reading: TutorReading?

        var resumesLesson: Bool { tool == .tutor && sessionID != nil }

        var id: String {
            [subjectID.uuidString, tool.rawValue, reason, sessionID?.uuidString ?? "", objectiveID ?? "", objectiveVersion ?? "",
             criterionID ?? "", previousID?.uuidString ?? "", revisitAt ?? ""].joined(separator: ".")
        }
        var target: PracticeTarget? {
            guard tool == .practice, sessionID == nil, let objectiveID, let objectiveVersion else { return nil }
            return PracticeTarget(scope: .init(subjectID: subjectID, conceptID: conceptID),
                                  objectiveID: objectiveID, objectiveVersion: objectiveVersion,
                                  previousID: previousTool == .practice ? previousID : nil, criterionID: criterionID, revisitAt: revisitAt)
        }
        var previous: StudyRoute? {
            guard let previousID, let previousTool else { return nil }
            return .session(previousTool, subjectID, previousID, history: true)
        }
        var why: String {
            switch reason {
            case "planned": "You asked to try this skill again after a day. This will be a new example."
            case "difficulty": "This step has been difficult on more than one problem. Tutor can help you work through it."
            case "help": "You used help on this step last time. Try it on your own with a different example."
            case "later": "It’s been at least a day since you used this skill independently."
            case "retry": "There’s one step left to check from your earlier work."
            case "apply": "You worked on this in Tutor. Try applying it in a different situation."
            case "reasoning": "Two different Recall questions pointed to the same reasoning step."
            default: "Your work is saved. You can pick up where you left off."
            }
        }
    }
    let suggestions: [Suggestion]
    let sessions: [Session]
}

extension CloudLibraryStore {
    func activity(for subject: UUID? = nil) async throws -> StudyActivity {
        guard supportsPractice else {
            let recent = study?.sessions.compactMap { item -> StudyActivity.Session? in
                guard let id = UUID(uuidString: item.id), subject == nil || subject == item.subjectID else { return nil }
                return .init(id: id, subjectID: item.subjectID, title: item.topicName ?? "Recall", updatedAt: "",
                             tool: .recall, finished: false, voice: item.voice, status: nil)
            }
            return StudyActivity(suggestions: [], sessions: recent ?? [])
        }
        let query = subject.map { "?subjectID=" + $0.uuidString.lowercased() } ?? ""
        return try await client.decoded(StudyActivity.self, path: "/api/v1/study/activity" + query)
    }
}

struct StudyDestinationView: View {
    let route: StudyRoute
    var close: (() -> Void)?
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        Group {
            if let id = route.subjectID, library.activeSubjectID != id || library.loadedSubjectID != id {
                if library.subjects.contains(where: { $0.id == id }) {
                    ProgressView("Opening subject…")
                } else {
                    ContentUnavailableView("Subject unavailable", systemImage: "book.closed")
                }
            } else {
                destination
            }
        }
        .onAppear {
            if let id = route.subjectID, library.activeSubjectID != id || library.loadedSubjectID != id {
                library.select(id)
            }
        }
    }

    @ViewBuilder private var destination: some View {
        switch route {
        case .choose(let tool): StudySubjectPicker(tool: tool)
        case .conceptMap(nil): StudySubjectPicker(tool: nil)
        case .conceptMap(let id?): CloudConceptMapView(subjectID: id)
        case .sessions: StudySessions()
        case let .tool(tool, scope, objective, gap):
            switch tool {
            case .practice: PracticeCatalogView(scope: scope)
            case .tutor:
                if let objective, let gap {
                    TutorStartView(subjectID: scope.subjectID, gapID: .init(objectiveID: objective, criterionID: gap), sourceIDs: [])
                } else {
                    TutorStartView(subjectID: scope.subjectID, topicID: scope.topicID, conceptID: scope.conceptID, objectiveID: objective)
                }
            case .recall: CloudRecallView(subjectID: scope.subjectID, topicID: scope.topicID)
            }
        case let .session(tool, subjectID, id, voice, history):
            switch tool {
            case .practice: PracticeSessionScreen(sessionID: id, close: close)
            case .tutor: TutorSessionView(subjectID: subjectID, sessionID: id, startVoice: false)
            case .recall:
                if voice { CloudRecallVoiceScreen(sessionID: id.uuidString.lowercased(), startImmediately: false) }
                else { CloudRecallSessionScreen(sessionID: id.uuidString.lowercased(), isHistory: history) }
            }
        }
    }
}

private struct StudySubjectPicker: View {
    let tool: StudyTool?
    @Environment(CloudLibraryStore.self) private var library
    @State private var recent: [UUID: String] = [:]
    var body: some View {
        List {
            Section("Choose a subject") {
                ForEach(library.subjects.sorted { (recent[$0.id] ?? "") > (recent[$1.id] ?? "") }) { subject in
                    let destination = tool.map { StudyRoute.tool($0, .init(subjectID: subject.id)) } ?? .conceptMap(subject.id)
                    NavigationLink(value: destination) {
                        LabeledContent {
                            if tool == .recall {
                                if let session = library.study?.sessions.first(where: { $0.subjectID == subject.id }) {
                                    Text("\(session.remaining) left")
                                } else if let count = library.study?.subjects.first(where: { $0.subjectID == subject.id }), count.due > 0 {
                                    Text("\(count.due) due")
                                }
                            }
                        } label: { Label(subject.name, systemImage: "book.closed") }
                    }
                }
            }
        }
        .navigationTitle(tool?.name ?? "Concept map")
        .task {
            if let data = try? await library.activity() {
                recent = Dictionary(data.sessions.map { ($0.subjectID, $0.updatedAt) }, uniquingKeysWith: max)
            }
        }
    }
}

private struct StudySessions: View {
    @Environment(CloudLibraryStore.self) private var library
    @State private var activity: StudyActivity?
    @State private var error: String?

    var body: some View {
        List {
            if let sessions = activity?.sessions {
                rows(sessions.filter { !$0.finished }, "Unfinished")
                rows(sessions.filter(\.finished), "Recent")
            }
            if let error {
                Section {
                    InlineErrorMessage(message: error)
                    Button("Try again") { Task { await refresh() } }
                }
            }
        }
        .overlay {
            if activity == nil && error == nil { ProgressView("Opening sessions…") }
            if activity?.sessions.isEmpty == true && error == nil {
                ContentUnavailableView("No sessions yet", systemImage: "clock.arrow.circlepath")
            }
        }
        .navigationTitle("Sessions")
        .task(id: library.studyActivityEpoch) { await refresh() }
        .refreshable { await refresh() }
    }

    @ViewBuilder private func rows(_ sessions: [StudyActivity.Session], _ title: String) -> some View {
        if !sessions.isEmpty {
            Section(title) {
                ForEach(sessions) { session in
                    let name = library.subjects.first(where: { $0.id == session.subjectID })?.name
                    let date = CloudDates.date(session.updatedAt).map { updated in
                        Calendar.current.isDateInToday(updated)
                            ? updated.formatted(date: .omitted, time: .shortened)
                            : updated.formatted(.dateTime.month(.abbreviated).day())
                    }
                    let status = switch session.status {
                    case "pending": "Awaiting check"
                    case "skipped": "Skipped"
                    case "explained": "Worked with Tutor"
                    default: String?.none
                    }
                    NavigationLink(value: session.route) {
                        StudyLabel(session.title, [name, session.tool.name, status ?? date].compactMap { $0 }.joined(separator: " · "),
                                   icon: session.tool.icon)
                    }
                }
            }
        }
    }

    private func refresh() async {
        do {
            let current = try await library.activity()
            try Task.checkCancellation()
            activity = current
            error = nil
        } catch is CancellationError {
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

struct StudyLabel: View {
    let heading: String
    let detail: String
    let icon: String

    init(_ heading: String, _ detail: String, icon: String) {
        self.heading = heading
        self.detail = detail
        self.icon = icon
    }

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 4) {
                Text(heading).font(.headline).foregroundStyle(Color(uiColor: .label))
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
            }
        } icon: {
            Image(systemName: icon).font(.title2).symbolRenderingMode(.hierarchical).foregroundStyle(.tint)
        }
        .padding(.vertical, 5)
    }
}
