import SwiftUI

/// One activity request for the entire subject. Keep it attached to the
/// list, even when there are no concepts or visible suggestions yet.
struct StudyActivityLoader: ViewModifier {
    let subjectID: UUID?
    @Binding var summary: StudyActivity?
    @Environment(CloudLibraryStore.self) private var library

    private struct Request: Equatable {
        let subject: UUID?
        let epoch: Int
    }

    func body(content: Content) -> some View {
        let loaded = subjectID == nil || subjectID == library.loadedSubjectID
        let request = loaded && library.isForeground && library.supportsPractice
            ? Request(subject: subjectID, epoch: library.studyActivityEpoch) : nil
        content.task(id: request) {
            guard let request else { return }
            do {
                if summary != nil { try await Task.sleep(for: .milliseconds(300)) }
                let fresh = try await library.activity(for: request.subject)
                try Task.checkCancellation()
                summary = fresh
            } catch { if !Task.isCancelled { summary = nil } }
        }
    }
}

struct CloudDailyStudyView: View {
    var subjectID: UUID?
    var subjectActivity: StudyActivity?
    let open: (StudyRoute) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var size
    @State private var libraryActivity: StudyActivity?
    @State private var why: StudyActivity.Suggestion?
    @State private var generating: StudyActivity.Suggestion?
    @State private var preparation = PracticePreparation()
    @State private var failure: String?
    @State private var showing = true

    private var summary: StudyActivity? { subjectID == nil ? libraryActivity : subjectActivity }

    private var suggestion: StudyActivity.Suggestion? {
        if let generating { return generating }
        guard let item = summary?.suggestions.first,
              subjectID == nil || (item.subjectID == subjectID && !item.resumesLesson),
              library.subjects.contains(where: { $0.id == item.subjectID }),
              library.laterToday[item.id].map({ !Calendar.current.isDateInToday($0) }) ?? true else { return nil }
        return item
    }

    private var due: Int {
        library.study?.subjects.filter { subjectID == nil || $0.subjectID == subjectID }
            .reduce(0) { $0 + $1.due } ?? 0
    }

    private func start(_ tool: StudyTool) {
        if let subject = subjectID ?? (library.subjects.count == 1 ? library.subjects.first?.id : nil) {
            open(.tool(tool, .init(subjectID: subject)))
        } else {
            open(.choose(tool))
        }
    }

    var body: some View {
        if let item = suggestion {
            Section("Today") {
                HStack {
                    Button { follow(item) } label: {
                        Group {
                            if generating?.id == item.id {
                                PracticeProgress(preparation.status)
                            } else {
                                StudyLabel(heading(item), detail(item), icon: item.sessionID != nil ? "play.circle.fill" : item.tool.icon)
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    if item.sessionID != nil {
                        Menu {
                            Button("Later", systemImage: "clock") { library.hideStudySuggestion(item.id) }
                            if subjectID == nil {
                                Button("Sessions", systemImage: "clock.arrow.circlepath") { open(.sessions) }
                            }
                        } label: {
                            Label("Session options", systemImage: "ellipsis.circle")
                                .labelStyle(.iconOnly)
                                .frame(width: 44, height: 44)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.borderless)
                    } else {
                        Button { why = item } label: {
                            Image(systemName: "info.circle").font(.title3).frame(width: 44, height: 44)
                        }
                        .accessibilityLabel("Why this?")
                        .buttonStyle(.borderless)
                    }
                }
                .disabled(generating != nil)
                if let failure { InlineErrorMessage(message: failure) }
            }
        }
        Section {
            Group {
                if subjectID == nil {
                    studyGrid.modifier(StudyActivityLoader(subjectID: nil, summary: $libraryActivity))
                } else {
                    studyGrid
                }
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .sheet(item: $why) { item in
                NavigationStack {
                    List {
                        Section(item.title) {
                            Text(item.why)
                            if let previous = item.previous {
                                Button(item.previousTool == .practice ? "View practice" : "View lesson",
                                       systemImage: "clock.arrow.circlepath") {
                                    why = nil
                                    open(previous)
                                }.foregroundStyle(Color(uiColor: .label))
                            }
                        }
                        Section {
                            Button(item.tool == .practice ? "Try a new case" : "Open Tutor", systemImage: item.tool.icon) {
                                why = nil
                                follow(item)
                            }
                            Button("Later", systemImage: "clock") {
                                library.hideStudySuggestion(item.id)
                                why = nil
                            }
                        }
                        .foregroundStyle(Color(uiColor: .label))
                    }
                    .navigationTitle("Why this?")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { why = nil } }
                    }
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
        }
        .listSectionMargins(.top, 12)
        .onAppear { showing = true }
        .onDisappear { showing = false }
    }

    private var studyGrid: some View {
        let count = due
        let status = subjectID.flatMap { _ in library.currentJob(kind: "prepareObjectives")?.text("status") }
        let column = GridItem(.flexible(), spacing: 12, alignment: .top)
        return LazyVGrid(columns: Array(repeating: column, count: size.isAccessibilitySize ? 1 : 2), spacing: 12) {
            studyCard("Tutor", icon: StudyTool.tutor.icon, color: .teal) { start(.tutor) }
            studyCard("Recall", icon: StudyTool.recall.icon, color: .orange, due: count) { start(.recall) }
            studyCard("Practice", icon: StudyTool.practice.icon, color: .blue) { start(.practice) }
            studyCard("Concept map", icon: "point.3.connected.trianglepath.dotted", color: .purple,
                      busy: status == "running") {
                let subject = subjectID ?? (library.subjects.count == 1 ? library.subjects.first?.id : nil)
                open(.conceptMap(subject))
            }
            .accessibilityValue(status.map { "Learning objectives · " + $0 } ?? "")
        }
    }

    private func studyCard(_ title: LocalizedStringKey, icon: String, color: Color, due: Int = 0,
                           busy: Bool = false, action: @escaping () -> Void) -> some View {
        let shape = ConcentricRectangle(corners: .concentric(minimum: .fixed(24)))
        return Button(action: action) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Image(systemName: icon)
                        .font(.system(size: 30, weight: .semibold))
                        .foregroundStyle(color)
                        .frame(height: 36)
                        .accessibilityHidden(true)
                    Spacer(minLength: 0)
                    if busy { ProgressView() }
                    if due > 0 {
                        Text("\(due) due").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                Text(title)
                    .font(.headline)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, minHeight: 84, alignment: .leading)
            .padding(16)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: shape)
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(title))
        .accessibilityValue(due > 0 ? Text("\(due) due") : Text(""))
    }

    private func heading(_ item: StudyActivity.Suggestion) -> String {
        if item.sessionID != nil { return item.tool == .practice ? "Continue practice" : "Continue " + item.tool.name }
        return item.title
    }

    private func detail(_ item: StudyActivity.Suggestion) -> String {
        let subject = library.subjects.first { $0.id == item.subjectID }?.name ?? ""
        let extra = item.sessionID != nil ? item.title : item.tool.name
        return subject + " · " + extra
    }

    private func follow(_ item: StudyActivity.Suggestion) {
        failure = nil
        if let id = item.sessionID {
            let voice = summary?.sessions.first(where: { $0.id == id })?.voice == true
            open(.session(item.tool, item.subjectID, id, voice: voice))
        } else if let target = item.target {
            guard generating == nil else { return }
            generating = item
            Task {
                defer { generating = nil }
                do {
                    let id = try await preparation.create(target, in: library)
                    if showing { open(.session(.practice, item.subjectID, id)) }
                } catch is CancellationError {
                } catch { failure = error.localizedDescription }
            }
        } else {
            open(.tool(item.tool, .init(subjectID: item.subjectID, conceptID: item.conceptID), objective: item.objectiveID,
                       gap: item.reason == "difficulty" ? item.criterionID : nil))
        }
    }
}
