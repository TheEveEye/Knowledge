import SwiftUI

struct CloudRecallView: View {
    let subjectID: UUID
    var topicID: UUID? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var sessions: [CloudJSON]?
    @State private var dashboard = CloudJSON.null
    @State private var sessionID: String?
    @State private var voiceSessionID: String?
    @State private var error: String?
    @State private var questions = false
    @State private var category: RecallOverviewCategory?
    @State private var account = false
    @State private var sessionToFinish: CloudJSON?
    private enum Destination: Hashable { case history, preparation, sourceIssues, troubleshooting }
    private var active: CloudJSON? { sessions?.first { !$0.value("finished").flag && $0.value("state").value("topicID").string == topicID?.uuidString.lowercased() } }
    private var overview: RecallOverview {
        let value = dashboard.value("overview")
        var result = RecallOverview()
        result.prepared = value.value("prepared").int; result.assessed = value.value("assessed").int
        result.due = value.value("due").int; result.new = value.value("new").int; result.issues = value.value("issues").int
        result.materialPending = value.value("materialPending").int; result.materialBlocked = value.value("materialBlocked").int
        result.contextMaterials = value.value("contextMaterials").int; result.duplicateMaterials = value.value("duplicateMaterials").int
        result.nextDueAt = CloudDates.date(value.text("nextDueAt"))
        return result
    }
    private var preparationJob: CloudJSON? { library.currentJob(kind: "prepareRecall") }
    private var scopeName: String {
        if let topicID { return library.conceptIndex.hierarchy.topics.first { $0.id == topicID }?.name ?? dashboard.value("overview").text("scopeName") }
        return library.activeSubject?.name ?? dashboard.value("overview").text("scopeName")
    }
    private var isPreparing: Bool { preparationJob.map { ["queued", "running"].contains($0.text("status")) } ?? false }
    private var needsQuestionBankUpdate: Bool { dashboard.value("overview").value("materialUpgrade").int > 0 }
    private var preparationTitle: String {
        if isPreparing { return "Preparing questions…" }
        if preparationJob != nil || overview.materialBlocked > 0 { return "Review preparation" }
        return needsQuestionBankUpdate ? "Update question bank" : "Prepare remaining material"
    }
    var body: some View {
        List {
            RecallOverviewCards(overview: overview) { category = $0 }.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
            Section {
                if let error {
                    InlineLoadFailure(message: error, retry: load)
                } else if sessions == nil {
                    ActionProgressLabel(title: "Checking for a session…", isBusy: true)
                } else if let active {
                    Button("Resume session", systemImage: "play.fill") {
                        if active.value("state").text("mode") == "voice" { voiceSessionID = active.text("id") }
                        else { sessionID = active.text("id") }
                    }
                    .font(.headline)
                    Button("Finish session", systemImage: "checkmark.circle") { sessionToFinish = active }
                } else {
                    CloudActionButton("Start Recall", key: "recall-start-" + subjectID.uuidString, systemImage: "brain.head.profile") {
                        try await start(voice: false)
                    }.font(.headline).disabled(overview.due + overview.new == 0)
                    CloudActionButton("Start voice recall", key: "recall-voice-start-" + subjectID.uuidString, systemImage: "waveform") {
                        try await start(voice: true)
                    }.disabled(overview.due + overview.new == 0)
                }
            }.tint(.primary)
            Section {
                NavigationLink(value: Destination.history) { Label("Session history", systemImage: "clock.arrow.circlepath") }
                    .disabled(sessions == nil)
                Button { questions = true } label: {
                    HStack {
                        Label("Questions and sources", systemImage: "list.bullet.rectangle")
                        if overview.issues > 0 || overview.materialBlocked > 0 {
                            Spacer()
                            Image(systemName: "exclamationmark.circle")
                                .foregroundStyle(.secondary)
                                .accessibilityLabel("Questions needing attention")
                        }
                    }
                }
                if overview.prepared > 0,
                   preparationJob != nil || overview.materialPending > 0 || overview.materialBlocked > 0 || needsQuestionBankUpdate {
                    NavigationLink(value: Destination.preparation) {
                        ActionProgressLabel(title: preparationTitle, systemImage: "sparkles", isBusy: isPreparing)
                    }
                }
            }.tint(.primary)
            if overview.prepared == 0 { preparation(detailed: false) }
        }
        .navigationTitle("Recall")
        .navigationSubtitle(scopeName)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu("Recall options", systemImage: "ellipsis") {
                    NavigationLink(value: Destination.preparation) { Label("Question preparation", systemImage: "sparkles") }
                    Button("Model settings", systemImage: "slider.horizontal.3") { account = true }
                    NavigationLink(value: Destination.troubleshooting) { Label("Troubleshooting", systemImage: "wrench.and.screwdriver") }
                }
            }
        }
        .navigationDestination(for: Destination.self) { destination in
            switch destination {
            case .history: CloudRecallHistoryView(sessions: (sessions ?? []).filter {
                topicID == nil || $0.value("state").value("topicID").string == topicID?.uuidString.lowercased()
            }).navigationTitle("Session history").navigationSubtitle(scopeName)
            case .preparation: List { preparation(detailed: true) }.navigationTitle("Question preparation")
            case .sourceIssues: CloudRecallSourceIssuesView(subjectID: subjectID, topicID: topicID)
            case .troubleshooting: CloudJobsView().navigationTitle("Troubleshooting")
            }
        }
        .navigationDestination(isPresented: Binding(get: { sessionID != nil }, set: { if !$0 { sessionID = nil } })) { if let sessionID { CloudRecallSessionScreen(sessionID: sessionID) } }
        .navigationDestination(isPresented: Binding(get: { voiceSessionID != nil }, set: { if !$0 { voiceSessionID = nil } })) { if let voiceSessionID { CloudRecallVoiceScreen(sessionID: voiceSessionID) } }
        .sheet(isPresented: $questions) { CloudRecallQuestionLibrary(subjectID: subjectID, topicID: topicID) }
        .sheet(item: $category) { category in CloudRecallQuestionLibrary(subjectID: subjectID, topicID: topicID, category: category) }
        .sheet(isPresented: $account) { CloudChatGPTAccountView() }
        .modifier(FinishSessionConfirmation(selection: $sessionToFinish) { session in
            library.perform("finish-session-" + session.text("id")) {
                _ = try await library.mutate("/api/v1/recall/sessions/" + session.text("id") + "/finish", fields: ["expectedVersion": session.value("version")])
                try await refresh()
            }
        })
        .task(id: library.invalidationID(for: subjectID)) { await load() }
        .refreshable {
            do { try await library.refresh(); await load() }
            catch is CancellationError {}
            catch { self.error = error.localizedDescription }
        }
    }

    private func load() async {
        do { try await refresh() }
        catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }
    @ViewBuilder private func preparation(detailed: Bool) -> some View {
        Section {
            if overview.materialBlocked > 0 {
                NavigationLink(value: Destination.sourceIssues) {
                    LabeledContent {
                        Text(overview.materialBlocked.formatted()).foregroundStyle(.secondary)
                    } label: {
                        Label("Review source issues", systemImage: "exclamationmark.triangle")
                    }
                }
            }
            if let preparationJob { CloudJobRow(job: preparationJob) }
            else {
                if detailed {
                    if overview.materialPending > 0 {
                        Text(overview.materialPending == 1 ? "1 saved learning target waiting for questions" : "\(overview.materialPending) saved learning targets waiting for questions")
                            .foregroundStyle(.secondary)
                    }
                    if overview.contextMaterials + overview.duplicateMaterials > 0 {
                        let context = overview.contextMaterials == 1 ? "1 context-only item" : "\(overview.contextMaterials) context-only items"
                        let connections = overview.duplicateMaterials == 1 ? "1 equivalent connection" : "\(overview.duplicateMaterials) equivalent connections"
                        Text(context + " · " + connections).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                CloudActionButton(needsQuestionBankUpdate ? "Update question bank" : overview.prepared == 0 ? "Prepare Recall" : "Prepare remaining material", key: "recall-prepare-" + subjectID.uuidString, systemImage: "sparkles") {
                    _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/prepare", fields: ["selection": library.selection(for: "preparation").json])
                }
            }
        } header: {
            if !detailed { Text("Question preparation") }
        }
    }
    private func start(voice: Bool) async throws {
        var fields: [String: CloudJSON] = ["selection": library.selection(for: "assessment").json,
                                           "topicID": topicID.map { .string($0.uuidString.lowercased()) } ?? .null]
        if voice { fields["mode"] = .string("voice") }
        let result = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/sessions", fields: fields)
        let session = result.value("session")
        guard !session.value("finished").flag else { library.message = "No items are available to study right now."; return }
        if voice { voiceSessionID = session.text("id") }
        else { sessionID = session.text("id") }
    }
    private func refresh() async throws {
        let prefix = "/api/v1/subjects/" + subjectID.uuidString.lowercased()
        if dashboard == .null, topicID == nil { dashboard = library.recall }
        async let dashboardRequest = library.client.json(prefix + "/recall" + (topicID.map { "?topicID=" + $0.uuidString.lowercased() } ?? ""))
        async let sessionRequest = library.client.pages(CloudJSON.self, path: prefix + "/recall/sessions")
        let values = try await (dashboardRequest, sessionRequest)
        try Task.checkCancellation()
        dashboard = values.0
        sessions = values.1.sorted { $0.text("updatedAt") > $1.text("updatedAt") }
        error = nil
    }
}

private struct CloudRecallHistoryView: View {
    let sessions: [CloudJSON]
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.calendar) private var calendar
    private var finished: [CloudJSON] { sessions.filter { $0.value("finished").flag } }
    private var days: [Date] { Array(Set(finished.compactMap { CloudDates.date($0.text("updatedAt")).map(calendar.startOfDay(for:)) })).sorted(by: >) }
    var body: some View {
        List {
            if sessions.isEmpty { ContentUnavailableView("No sessions yet", systemImage: "clock") }
            let open = sessions.filter { !$0.value("finished").flag }
            if !open.isEmpty { Section("In progress") { ForEach(open, id: \.cloudID) { session in row(session, history: false) } } }
            ForEach(days, id: \.self) { day in
                Section(calendar.isDateInToday(day) ? "Today" : calendar.isDateInYesterday(day) ? "Yesterday" : day.formatted(date: .abbreviated, time: .omitted)) {
                    ForEach(finished.filter { CloudDates.date($0.text("updatedAt")).map { calendar.isDate($0, inSameDayAs: day) } ?? false }, id: \.cloudID) { session in row(session, history: true) }
                }
            }
        }
    }
    private func row(_ session: CloudJSON, history: Bool) -> some View {
        let state = session.value("state")
        let voice = state.text("mode") == "voice"
        let topic = UUID(uuidString: state.text("topicID")).flatMap { id in
            library.conceptIndex.hierarchy.topics.first { $0.id == id }?.name
        }
        return NavigationLink {
            if voice && !history { CloudRecallVoiceScreen(sessionID: session.text("id"), startImmediately: false) }
            else { CloudRecallSessionScreen(sessionID: session.text("id"), isHistory: history) }
        } label: {
            Label {
                LabeledContent {
                    if let date = CloudDates.date(session.text("updatedAt")) {
                        Text(history ? date.formatted(date: .omitted, time: .shortened) : date.formatted(date: .abbreviated, time: .shortened))
                            .font(.subheadline.monospacedDigit())
                    }
                } label: {
                    Text(voice ? "Voice Recall" : "Text Recall")
                    if let topic { Text(topic) }
                }
            } icon: {
                Image(systemName: voice ? "waveform" : "text.bubble")
            }
        }
    }
}
