import SwiftUI

struct CloudDailyStudyView: View {
    var subjectID: UUID?
    let open: (StudyRoute) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var size
    @State private var summary: StudyActivity?
    @State private var why: StudyActivity.Suggestion?
    @State private var generating: StudyActivity.Suggestion?
    @State private var preparation = PracticePreparation()
    @State private var failure: String?
    @State private var showing = true

    private var suggestion: StudyActivity.Suggestion? {
        if let generating { return generating }
        guard let item = summary?.suggestions.first,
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
            let layout = size >= .xxLarge ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                ForEach([StudyTool.tutor, .practice], id: \.self) { tool in
                    Button { start(tool) } label: {
                        Label {
                            Text(tool.name).font(.headline).foregroundStyle(Color(uiColor: .label))
                        } icon: {
                            Image(systemName: tool.icon).foregroundStyle(.tint).font(.title3)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.glass)
                    .controlSize(.large)
                }
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .listSectionMargins(.bottom, 0)
        Section {
            Button { start(.recall) } label: {
                HStack {
                    Label {
                        Text("Recall").foregroundStyle(Color(uiColor: .label))
                    } icon: {
                        Image(systemName: StudyTool.recall.icon).foregroundStyle(.tint)
                    }
                    Spacer()
                    if due > 0 { Text("\(due) due").foregroundStyle(.secondary) }
                    Image(systemName: "chevron.forward").font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary).accessibilityHidden(true)
                }
                .frame(minHeight: 32)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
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
        .task(id: library.isForeground && library.supportsPractice ? library.studyActivityEpoch : nil) {
            guard library.isForeground && library.supportsPractice else { return }
            if summary != nil { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            do {
                let fresh = try await library.activity(for: subjectID)
                try Task.checkCancellation()
                summary = fresh
            } catch { if !Task.isCancelled { summary = nil } }
        }
    }

    private func heading(_ item: StudyActivity.Suggestion) -> String {
        if item.sessionID != nil { return item.tool == .practice ? "Continue practice" : "Continue " + item.tool.name }
        return item.tool == .practice ? "Practice " + item.title : "Work on " + item.title
    }

    private func detail(_ item: StudyActivity.Suggestion) -> String {
        let subject = library.subjects.first { $0.id == item.subjectID }?.name ?? ""
        let extra = item.sessionID != nil ? item.title : item.tool == .practice ? "1 case" : "Tutor"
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
