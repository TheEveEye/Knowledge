import SwiftUI

struct CloudAuthenticationRootView: View {
    @Environment(KnowledgeAccountStore.self) private var account
    @Environment(\.scenePhase) private var phase
    @State private var library: CloudLibraryStore?
    @State private var cacheError: String?
    var body: some View {
        Group {
            if account.isRestoring { ProgressView("Signing in to Knowledge…") }
            else if let user = account.user {
                if let library, library.client.userID == user.id {
                    CloudOnlineLibraryView().environment(library).id(user.id)
                } else if let cacheError {
                    ContentUnavailableView { Label("Library unavailable", systemImage: "exclamationmark.triangle") }
                    description: { Text(cacheError) }
                    actions: { Button("Try again") { openLibrary(user.id) } }
                } else { ProgressView("Opening library…") }
            } else if account.needsSessionValidation {
                ReconnectView(
                    message: account.message ?? "Connect to restore your Knowledge session.",
                    isConnecting: account.isBusy,
                    retry: { Task { await account.refresh() } },
                    switchAccount: { Task { await account.signOut() } }
                )
            } else { KnowledgeWelcomeView() }
        }
        .task { await account.restore() }
        .onChange(of: account.user?.id, initial: true) { _, id in
            library?.close(); library = nil; cacheError = nil
            if let id { openLibrary(id) }
        }
        .onChange(of: phase) { _, phase in
            if phase == .background { library?.suspend() }
            if phase == .active { library?.start(); Task { await account.refresh() } }
        }
    }
    private func openLibrary(_ id: UUID) {
        do { let store = try CloudLibraryStore(account: account, userID: id); library = store; cacheError = nil; store.start() }
        catch { cacheError = error.localizedDescription }
    }
}
struct CloudOnlineLibraryView: View {
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        ZStack {
            if library.hasLoaded { CloudLibraryView().allowsHitTesting(library.ready).accessibilityHidden(!library.ready) }
            CloudConnectionOverlay()
        }
    }
}
struct CloudConnectionOverlay: View {
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        Group {
            switch library.state {
            case .ready: EmptyView()
            case .loading: ProgressView("Loading library…").frame(maxWidth: .infinity, maxHeight: .infinity).background(.background)
            case .unavailable(let message):
                ReconnectView(message: message, isConnecting: library.isConnecting) {
                    library.start()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity).background(.background)
            case .closed: Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity).background(.background)
            }
        }
    }
}
extension View {
    func cloudConnectionGate() -> some View { modifier(CloudConnectionGate()) }
}
private struct CloudConnectionGate: ViewModifier {
    @Environment(CloudLibraryStore.self) private var library
    func body(content: Content) -> some View { content.allowsHitTesting(library.ready).accessibilityHidden(!library.ready).overlay { CloudConnectionOverlay() } }
}
struct LibraryEmptyAction: View {
    let title: LocalizedStringKey
    let systemImage: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .frame(minWidth: 152, minHeight: 24)
                // The mint fill stays bright in both appearances.
                .foregroundStyle(Color.primary)
                .environment(\.colorScheme, .light)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
    }
}

struct EmptySubjectLibrary: View {
    let create: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Build your knowledge", systemImage: "books.vertical")
        } description: {
            Text("Start with a prepared course or create a subject for your own notes.")
        } actions: {
            LibraryEmptyAction(title: "Create a subject", systemImage: "plus", action: create)
        }
    }
}

struct CloudLibraryView: View {
    @Environment(CloudLibraryStore.self) private var library
    @State private var newSubject = false
    @State private var account = false
    @State private var search = ""
    @State private var chatExpanded = false
    private enum Selection: Hashable { case subject(UUID), importJob(UUID, subjectID: UUID), study(StudyRoute) }
    @State private var selection: Selection?
    @State private var compactStudy: StudyRoute?
    @State private var compactColumn = NavigationSplitViewColumn.sidebar
    @State private var columns = NavigationSplitViewVisibility.automatic

    private var selectedSubjectID: UUID? {
        switch selection {
        case .subject(let id), .importJob(_, let id): id
        case .study(let route): route.subjectID
        case nil: nil
        }
    }

    private func openStudy(_ route: StudyRoute) {
        if horizontalSizeClass == .compact {
            compactStudy = route
            return
        }
        selection = .study(route)
        compactColumn = .detail
    }

    private func closeStudy() {
        if compactStudy != nil {
            compactStudy = nil
            return
        }
        selection = nil
        compactColumn = .sidebar
    }

    private func studyRoot(_ route: StudyRoute) -> some View {
        StudyDestinationView(route: route, close: closeStudy)
            .navigationDestination(for: StudyRoute.self) { target in
                StudyDestinationView(route: target)
            }
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.layoutDirection) private var layoutDirection
    var body: some View {
        @Bindable var library = library
        Group {
            if UIDevice.current.userInterfaceIdiom == .pad {
                PadLibraryView(newSubject: $newSubject, account: $account)
            } else {
                sidebarLibrary
            }
        }
        .task(id: library.study?.nextChangeAt) {
            guard let next = library.study?.nextChangeAt.flatMap(CloudDates.date) else { return }
            do {
                try await Task.sleep(for: .seconds(max(2, next.timeIntervalSinceNow + 1)))
                library.scheduleRefresh()
            } catch { }
        }
        .modifier(ImportChatHost())
        .modifier(ReadingTutorHost())
        .sheet(isPresented: $account) { KnowledgeAccountView() }
        .sheet(isPresented: $newSubject) { NewSubjectView().cloudConnectionGate() }
        .errorAlert("Knowledge", message: $library.message)
    }

    private var emptyLibrary: Bool { library.subjects.isEmpty && library.allDrafts.isEmpty }

    private var sidebarLibrary: some View {
        NavigationSplitView(columnVisibility: $columns, preferredCompactColumn: $compactColumn) {
            List(selection: $selection) {
                if !library.subjects.isEmpty {
                    CloudDailyStudyView(open: openStudy)
                    Section("Subjects") {
                        ForEach(library.subjects) { subject in
                            NavigationLink(value: Selection.subject(subject.id)) {
                                Label(subject.name, systemImage: "book.closed")
                            }
                        }
                    }
                }
                if !library.allDrafts.isEmpty {
                    Section("Draft imports") {
                        ForEach(library.allDrafts, id: \.cloudID) { draft in
                            if let id = UUID(uuidString: draft.text("id")), let subjectID = UUID(uuidString: draft.text("subjectID")) {
                                NavigationLink(value: Selection.importJob(id, subjectID: subjectID)) { CloudImportLabel(draft: draft) }
                                    .cloudDraftDiscard(draft) {
                                        if case .importJob(let selectedID, _) = selection, selectedID == id { selection = .subject(subjectID) }
                                    }
                            }
                        }
                    }
                }
            }
            .accessibilityHidden(emptyLibrary)
            .overlay {
                if emptyLibrary {
                    EmptySubjectLibrary { newSubject = true }
                }
            }
            .navigationTitle("Knowledge")
            // Push from the library on a phone so each Back pops just one
            // topic or session without changing the split view's selection.
            .navigationDestination(item: $compactStudy, destination: studyRoot)
            .refreshable { await library.refreshLibrary() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Account", systemImage: "person.crop.circle") { account = true } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Sessions", systemImage: "clock.arrow.circlepath") { openStudy(.sessions) }
                }
                if !emptyLibrary {
                    ToolbarItem(placement: .primaryAction) { Button("New subject", systemImage: "plus") { newSubject = true } }
                }
            }
        } detail: {
            Group {
                switch selection {
                case .subject(let id):
                    CloudSubjectView(subjectID: id, search: $search)
                case .study(let route):
                    NavigationStack { studyRoot(route) }
                case .importJob(let id, let subjectID):
                    if library.activeSubjectID == subjectID { NavigationStack { CloudImportReviewView(importID: id.uuidString.lowercased()) } }
                    else { ProgressView("Loading your draft…").frame(maxWidth: .infinity, maxHeight: .infinity) }
                case nil: NavigationStack { ContentUnavailableView("Choose a subject", systemImage: "books.vertical") }
                }
            }
            .id(selection)
            .environment(\.tutorSidebar, $columns)
        }
        .allowsHitTesting(!chatExpanded)
        .accessibilityHidden(chatExpanded)
        .overlayPreferenceValue(SubjectChatBoundsKey.self) { placement in
            // Transparent glass controls can still win accessibility hit tests
            // over the destination's bottom actions. Remove them when pushed.
            if let placement, placement.isSubjectRoot, case .subject = selection, let subject = library.activeSubject {
                GeometryReader { geometry in
                    let column = geometry[placement.bounds]
                    let overlayWidth = horizontalSizeClass == .compact ? geometry.size.width : column.width
                    let overlayMidX = layoutDirection == .rightToLeft ? overlayWidth / 2 : geometry.size.width - overlayWidth / 2
                    let departure = layoutDirection == .rightToLeft ? geometry.size.width - column.maxX : column.minX
                    let departureProgress = horizontalSizeClass == .compact ? min(1, max(0, departure) / max(1, column.width * 0.25)) : 0
                    let visibility = 1 - departureProgress
                    CloudSubjectChatOverlay(subjectID: subject.id, isExpanded: $chatExpanded,
                                            search: library.conceptIndex.rows.isEmpty && library.sources.isEmpty &&
                                                library.conceptIndex.hierarchy.topics.isEmpty && search.isEmpty ? nil : $search)
                        .id(subject.id)
                        .opacity(visibility)
                        .blur(radius: reduceMotion ? 0 : 6 * (1 - visibility))
                        .scaleEffect(reduceMotion ? 1 : 0.96 + 0.04 * visibility, anchor: .bottom)
                        .allowsHitTesting(departureProgress == 0)
                        .accessibilityHidden(departureProgress > 0)
                        .frame(width: overlayWidth, height: geometry.size.height)
                        .position(x: overlayMidX, y: geometry.size.height / 2)
                }.transition(.identity)
            }
        }
        .onChange(of: selection) {
            chatExpanded = false; search = ""
            if case .importJob = selection {
                if library.activeSubjectID != selectedSubjectID { library.select(selectedSubjectID, loadSnapshot: false) }
            } else { library.select(selectedSubjectID) }
        }
        .onChange(of: compactStudy) {
            if compactStudy == nil, selection == nil, library.activeSubjectID != nil { library.select(nil) }
        }
        .onChange(of: library.activeSubjectID) { _, id in
            guard compactStudy == nil else { return }
            if case .study = selection { return }
            if selectedSubjectID != id { selection = id.map { .subject($0) } }
        }
    }
}

extension CloudLibraryStore {
    func refreshLibrary() async {
        do {
            try await refresh(forceSubject: false)
            studyChanged()
        }
        catch is CancellationError { }
        catch { message = error.localizedDescription }
    }
}
private enum SubjectDetail: Hashable {
    case concept(UUID), topic(UUID), source(String), guide(String), chat
}

private extension EnvironmentValues {
    // The phone pushes the same detail from its local navigation stack.
    @Entry var subjectInspector: Binding<SubjectDetail?>?
}

struct CloudSubjectView: View {
    private enum Destination: Hashable {
        case map(UUID?), draft(String), jobs
    }

    let subjectID: UUID
    @Binding var search: String
    var libraryPath: Binding<NavigationPath>? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var importing = false
    @State private var settings = false
    @State private var history = false
    @State private var path = NavigationPath()
    @State private var expandedTopics: Set<UUID> = []
    @State private var showingRoot = true
    @State private var studyActivity: StudyActivity?
    @State private var inspector: SubjectDetail?
    @State private var chatDraft = ""
    @FocusState private var searchFocused: Bool
    @ScaledMetric(relativeTo: .body) private var searchHeight: CGFloat = 44

    private var expansionKey: String { "knowledge.expandedTopics." + library.client.userID.uuidString.lowercased() + "." + subjectID.uuidString.lowercased() }
    private var subjectName: String { library.subjects.first(where: { $0.id == subjectID })?.name ?? "" }
    private var isLoaded: Bool { library.activeSubjectID == subjectID && library.loadedSubjectID == subjectID }
    private var usesInspector: Bool { libraryPath != nil }
    private var inspectingMaterial: Bool {
        switch inspector {
        case .source, .guide: true
        default: false
        }
    }
    private var drafts: [CloudJSON] { library.drafts.filter { $0.text("status") != "saved" } }
    private var sources: [CloudJSON] { library.sources.filter { !$0.value("archived").flag } }
    private var pausedLesson: StudyActivity.Suggestion? {
        guard let item = studyActivity?.suggestions.first, item.subjectID == subjectID, item.resumesLesson,
              library.laterToday[item.id].map({ !Calendar.current.isDateInToday($0) }) ?? true else { return nil }
        return item
    }
    private var isEmpty: Bool {
        isLoaded && library.conceptIndex.rows.isEmpty && library.conceptIndex.hierarchy.topics.isEmpty
            && drafts.isEmpty && library.sources.isEmpty && library.subjectMaterials.isEmpty && search.isEmpty
    }

    var body: some View {
        Group {
            if usesInspector {
                content
                    .libraryInspector(selection: inspector, isPresented: inspectorPresented) { inspectorContent }
                    .onChange(of: inspector) { searchFocused = false }
                    .onChange(of: libraryPath?.wrappedValue.count) { inspector = nil }
            } else {
                NavigationStack(path: $path) {
                    content
                        .navigationDestination(for: StudyRoute.self) { StudyDestinationView(route: $0) }
                }
                .anchorPreference(key: SubjectChatBoundsKey.self, value: .bounds) {
                    isLoaded ? SubjectChatPlacement(bounds: $0, isSubjectRoot: showingRoot && path.isEmpty) : nil
                }
            }
        }
        .onAppear {
            expandedTopics = Set((UserDefaults.standard.string(forKey: expansionKey) ?? "").split(separator: ",").compactMap { UUID(uuidString: String($0)) })
        }
        .onChange(of: expandedTopics) { _, ids in UserDefaults.standard.set(ids.map { $0.uuidString.lowercased() }.sorted().joined(separator: ","), forKey: expansionKey) }
    }

    private func push<Value: Hashable>(_ value: Value) {
        inspector = nil
        if let libraryPath { libraryPath.wrappedValue.append(value) }
        else { path.append(value) }
    }

    private func openImport(_ id: UUID) {
        guard library.activeSubjectID == subjectID else { return }
        push(Destination.draft(id.uuidString.lowercased()))
    }

    private var content: some View {
        Group {
            if usesInspector {
                if isLoaded && !isEmpty {
                    subjectList
                        .searchable(text: $search, placement: .toolbar, prompt: "Search subject")
                        .searchFocused($searchFocused)
                } else {
                    subjectList
                }
            } else {
                subjectList
                    .contentMargins(.bottom, max(56, searchHeight) + 12, for: .scrollContent)
                    .ignoresSafeArea(.keyboard, edges: search.isEmpty ? .bottom : [])
            }
        }
        .navigationTitle(subjectName)
        .navigationBarTitleDisplayMode(.large)
        .onAppear { showingRoot = true }
        .onDisappear { showingRoot = false }
        .toolbar { subjectToolbar }
        .newImportSheet(isPresented: $importing, subjectID: subjectID, openDraft: openImport)
        .sheet(isPresented: $history) { NavigationStack { CloudHistoryView(subjectID: subjectID) } }
        .sheet(isPresented: $settings) {
            SubjectSettingsView(subjectID: subjectID, name: subjectName)
                .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationSizing(.form)
        }
        .navigationDestination(for: Destination.self) { destination in
            switch destination {
            case .map(let initialConceptID):
                CloudConceptMapView(subjectID: subjectID, initialConceptID: initialConceptID)
            case .draft(let id): CloudImportReviewView(importID: id)
            case .jobs: CloudJobsView()
            }
        }
        .navigationDestination(for: SubjectDetail.self) { detail in detailContent(detail) }
    }

    private var subjectList: some View {
        List {
            if isLoaded && !isEmpty { subjectRows }
        }
        .environment(\.subjectInspector, usesInspector ? $inspector : nil)
        .modifier(StudyActivityLoader(subjectID: subjectID, summary: $studyActivity))
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground))
        .scrollDismissesKeyboard(.interactively)
        .accessibilityHidden(!isLoaded || isEmpty)
        .overlay {
            if !isLoaded {
                ProgressView("Loading subject…")
            } else if isEmpty {
                ContentUnavailableView {
                    Label("Add your first notes", systemImage: "doc.badge.plus")
                } description: {
                    Text("Add a PDF, a photo or a few lines of text to get started.")
                } actions: {
                    LibraryEmptyAction(title: "Add material", systemImage: "plus") { importing = true }
                        .accessibilityIdentifier("subject.import")
                }
            }
        }
    }

    @ToolbarContentBuilder private var subjectToolbar: some ToolbarContent {
        if usesInspector && isLoaded && !isEmpty {
            ToolbarItem(placement: .primaryAction) {
                Button("Ask about this subject", systemImage: "bubble.left") {
                    inspector = inspector == .chat ? nil : .chat
                }
                .accessibilityAddTraits(inspector == .chat ? .isSelected : [])
            }
        }
        if !isEmpty {
            ToolbarItem(placement: .primaryAction) {
                Button("Add material", systemImage: "plus") {
                    inspector = nil
                    importing = true
                }
                .disabled(!isLoaded)
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu("Subject", systemImage: "ellipsis") {
                let topics = library.conceptIndex.hierarchy.topics
                if !topics.isEmpty {
                    if topics.contains(where: { !expandedTopics.contains($0.id) }) {
                        Button("Expand all", systemImage: "rectangle.expand.vertical") { expandedTopics = Set(topics.map(\.id)) }
                    }
                    if !expandedTopics.isEmpty {
                        Button("Collapse all", systemImage: "rectangle.compress.vertical") { expandedTopics = [] }
                    }
                    Divider()
                }
                Button("History", systemImage: "clock.arrow.circlepath") { history = true }
                Button("Background work", systemImage: "arrow.triangle.2.circlepath") { push(Destination.jobs) }
                Button("Subject settings", systemImage: "gearshape") { settings = true }
            }
            .disabled(!isLoaded)
        }
    }

    private var inspectorPresented: Binding<Bool> {
        Binding(get: { inspector != nil }, set: { if !$0 { inspector = nil } })
    }

    @ViewBuilder private var inspectorContent: some View {
        if let inspector {
            NavigationStack {
                detailContent(inspector)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(inspector == .chat ? "Close chat" : "Close details", systemImage: "xmark") {
                                self.inspector = nil
                            }
                        }
                    }
            }
            // A different selection needs its own source loader and navigation history.
            .id(inspector)
        }
    }

    @ViewBuilder private func detailContent(_ detail: SubjectDetail) -> some View {
        switch detail {
        case .concept(let id):
            if let row = library.conceptIndex.byID[id] {
                if usesInspector {
                    CloudEntryView(entity: row.concept, openFromInspector: { action in openFromInspector(action) })
                } else {
                    CloudEntryView(entity: row.concept)
                }
            } else {
                ContentUnavailableView("Concept unavailable", systemImage: "book.closed")
            }
        case .source(let id):
            CloudSourcePassagesView(sourceID: id)
        case .guide(let id):
            if sources.contains(where: { $0.cloudID == id }) {
                MaterialBrowser(initialSource: id, intent: "study")
            } else {
                ContentUnavailableView("Guide unavailable", systemImage: "book.closed")
            }
        case .topic(let id):
            MaterialTopicView(topicID: id)
        case .chat:
            CloudSubjectChatOverlay(subjectID: subjectID, isExpanded: inspectorPresented, inlineDraft: $chatDraft)
                .navigationTitle("Subject chat")
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func openFromInspector(_ action: CloudEntryView.InspectorAction) {
        switch action {
        case .study(let route): push(route)
        case .map(let id): push(Destination.map(id))
        }
    }

    @ViewBuilder private var subjectRows: some View {
        let index = library.conceptIndex
        let hierarchy = index.hierarchy
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let concepts = index.concepts
        let topics = hierarchy.topics
        let items = library.subjectMaterials
        let groups = Dictionary(grouping: items, by: \.guideSource)
        let guides = query.isEmpty && concepts.isEmpty ? sources.filter { groups[$0.cloudID] != nil } : []
        let bySource = guides.count > 1
        let matchingSources = sources.filter { source in
            if bySource && groups[source.cloudID] != nil { return false }
            return query.isEmpty || source.readingName.localizedStandardContains(query)
        }
        if query.isEmpty && (!concepts.isEmpty || !items.isEmpty) {
            let paused = pausedLesson
            if let paused, let sessionID = paused.sessionID {
                Section {
                    Button { push(StudyRoute.session(.tutor, subjectID, sessionID)) } label: {
                        StudyLabel(paused.reading == nil ? "Resume lesson" : "Resume lesson · Ungraded",
                                   paused.title, icon: "play.circle.fill")
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .swipeActions(allowsFullSwipe: false) {
                        Button("Later", systemImage: "clock") { library.hideStudySuggestion(paused.id) }
                    }
                }
            }
            let prepared = library.entries.filter { !$0.isRetired && $0.kind == "topic" && !$0.text("courseID").isEmpty }
            if !prepared.isEmpty {
                Section("Learn with Tutor") {
                    ForEach(prepared) { topic in
                        Button {
                            push(StudyRoute.tool(.tutor, .init(subjectID: subjectID, topicID: topic.id)))
                        } label: {
                            StudyLabel("Tutor", topic.title, icon: StudyTool.tutor.icon)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            let suggestion = items.suggestedReading
            if !inspectingMaterial, let sourceID = suggestion?.guideSource ?? items.last?.guideSource {
                let name = sources.first { $0.cloudID == sourceID }?.readingName ?? ""
                let start = suggestion.flatMap { TutorReading($0) == paused?.reading ? nil : $0 }
                SourceLessons(items: groups[sourceID] ?? [], suggestion: start, sourceName: name)
            }
            if !items.isEmpty {
                let singleGuide = guides.count == 1
                if singleGuide {
                    Section("Study guide") { MaterialGuideRows(items: items) }
                } else if bySource {
                    StudyGuideLinks(sources: guides, groups: groups) { source, label in
                        SubjectDetailLink(detail: .guide(source.cloudID)) { label }
                            .swipeActions(allowsFullSwipe: false) {
                                if library.supportsMaterials && source.text("status") == "ready" {
                                    SourceArchiveButton(source: source)
                                }
                            }
                    }
                    let known = Set(guides.map(\.cloudID))
                    let others = items.filter { !known.contains($0.guideSource) }
                    if !others.isEmpty {
                        Section("Materials") { MaterialGuideRows(items: others) }
                    }
                } else if concepts.isEmpty {
                    MaterialGuideResults(items: items, intent: "study", topicID: nil, browsing: true)
                }
                Section {
                    NavigationLink { MaterialBrowser() } label: {
                        Label(singleGuide ? "Search and filter" : "Browse materials", systemImage: singleGuide ? "magnifyingglass" : "books.vertical")
                    }
                    if concepts.isEmpty && items.contains(where: { $0.value("task") != .null }) {
                        NavigationLink { MaterialBrowser(intent: "practice") } label: {
                            Label("Practice", systemImage: StudyTool.practice.icon)
                        }
                    }
                    if concepts.isEmpty && !inspectingMaterial && suggestion == nil && items.contains(where: { $0.value("canDiscuss").flag }) {
                        NavigationLink { MaterialBrowser(intent: "tutor") } label: {
                            Label("Ask Tutor", systemImage: StudyTool.tutor.icon)
                        }
                    }
                }
            }
            if !concepts.isEmpty {
                CloudDailyStudyView(subjectID: subjectID, subjectActivity: studyActivity) { push($0) }
            }
        }
        if !drafts.isEmpty && query.isEmpty {
            Section("Draft imports") {
                ForEach(drafts, id: \.cloudID) { draft in
                    NavigationLink(value: Destination.draft(draft.text("id"))) {
                        CloudImportLabel(draft: draft)
                    }
                    .cloudDraftDiscard(draft)
                }
            }
        }
        if !query.isEmpty {
            let matches = index.matching(query) { _ in true } related: { $0.concept.text("explanation").localizedStandardContains(query) }
            let matchingTopics = topics.filter { $0.name.localizedStandardContains(query) }
            if !matchingTopics.isEmpty {
                Section("Topics") {
                    ForEach(matchingTopics) { topic in
                        NavigationLink(value: SubjectDetail.topic(topic.id)) { Label(topic.name, systemImage: "folder") }
                    }
                }
            }
            if !matches.isEmpty {
                Section("Concepts") {
                    ForEach(matches) { row in CloudConceptRow(concept: row.concept, path: row.path) }
                }
            }
            MaterialSearchResults(query: query, showEmpty: matchingTopics.isEmpty && matches.isEmpty && matchingSources.isEmpty)
        } else {
            if !hierarchy.roots.isEmpty {
                Section("Topics") {
                    ForEach(hierarchy.roots) { node in
                        CloudTopicBranch(node: node, expandedIDs: $expandedTopics, openTopic: { push(SubjectDetail.topic($0)) }) { tool, topic in
                            push(StudyRoute.tool(tool, .init(subjectID: subjectID, topicID: topic.id)))
                        }
                    }
                }
            }
            if !hierarchy.unsortedIDs.isEmpty {
                Section("Unsorted · \(hierarchy.unsortedIDs.count)") {
                    ForEach(hierarchy.unsortedIDs.compactMap { index.byID[$0] }) { row in CloudConceptRow(concept: row.concept) }
                }
            }
        }
        if !matchingSources.isEmpty {
            Section("Sources") {
                ForEach(matchingSources, id: \.cloudID) { source in
                    SubjectDetailLink(detail: .source(source.text("id"))) {
                        Label(source.readingName, systemImage: "doc.text")
                    }
                    .swipeActions(allowsFullSwipe: false) {
                        if library.supportsMaterials && source.text("status") == "ready" {
                            SourceArchiveButton(source: source)
                        }
                    }
                }
            }
        }
        let archived = library.sources.filter { $0.value("archived").flag }
        if query.isEmpty && !archived.isEmpty {
            Section {
                DisclosureGroup("Archived sources") {
                    ForEach(archived, id: \.cloudID) { source in
                        HStack {
                            Text(source.readingName)
                            Spacer()
                            SourceArchiveButton(source: source)
                        }
                    }
                }
            }
        }
    }
}
private struct SourceArchiveButton: View {
    let source: CloudJSON
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let restore = source.value("archived").flag
        let key = "archive-" + source.cloudID
        Button {
            guard let id = library.loadedSubjectID, let version = library.displayedSubjectVersion else { return }
            library.perform(key) {
                _ = try await library.mutate("/api/v1/subjects/\(id.uuidString)/sources/\(source.cloudID)", method: "PATCH",
                                             fields: ["expectedVersion": .number(version), "archived": .bool(!restore)])
                try await library.refresh()
            }
        } label: {
            ActionProgressLabel(title: restore ? "Restore" : "Archive", systemImage: restore ? "arrow.uturn.backward" : "archivebox",
                                isBusy: library.busyActions.contains(key))
        }
        .disabled(library.busyActions.contains(key))
    }
}

private struct SubjectDetailLink<Content: View>: View {
    let detail: SubjectDetail
    @ViewBuilder let label: () -> Content
    @Environment(\.subjectInspector) private var inspector
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        if let inspector {
            let selected = inspector.wrappedValue == detail
            Button { inspector.wrappedValue = detail } label: {
                label()
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .listRowBackground(selected ? Color.accentColor.opacity(0.15) : nil)
            .accessibilityAddTraits(selected ? .isSelected : [])
        } else if case .concept(let id) = detail {
            NavigationLink(value: detail, label: label)
                .listRowBackground(ProficiencyRowBackground(value: library.displayProficiency(id).value))
        } else {
            NavigationLink(value: detail, label: label)
        }
    }
}

struct CloudConceptLabel: View {
    let concept: CloudEntity
    var path: String? = nil
    @Environment(CloudLibraryStore.self) private var library
    private var placement: CloudEntity? { library.entries.first { $0.kind == "placement" && !$0.isRetired && $0.text("conceptID").lowercased() == concept.id.uuidString.lowercased() } }
    var body: some View {
        ConceptRowContent(name: concept.title, explanation: concept.text("explanation"), isLocked: placement?.fields["isLocked"]?.flag ?? false,
            path: path, reason: placement?.fields["topicID"] == .null ? placement?.fields["reason"]?.string : nil,
            proficiency: library.displayProficiency(concept.id))
    }
}
struct CloudConceptRow: View {
    let concept: CloudEntity
    var path: String? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var moving = false
    private var placement: CloudEntity? { library.entries.first { $0.kind == "placement" && !$0.isRetired && $0.text("conceptID").lowercased() == concept.id.uuidString.lowercased() } }
    var body: some View {
        SubjectDetailLink(detail: .concept(concept.id)) { CloudConceptLabel(concept: concept, path: path) }
            .accessibilityValue(library.displayProficiency(concept.id).accessibilityValue)
            .contextMenu {
                Button("Move to topic", systemImage: "folder") { moving = true }
                if let placement, let version = library.displayedSubjectVersion {
                    let locked = placement.fields["isLocked"]?.flag ?? false
                    Button(locked ? "Unlock placement" : "Lock placement", systemImage: locked ? "lock.open" : "lock") {
                        library.perform("lock-" + concept.id.uuidString) {
                            _ = try await library.mutate("/api/v1/subjects/\(concept.subjectID.uuidString.lowercased())/placements/\(concept.id.uuidString.lowercased())", method: "PUT", fields: ["expectedVersion": .number(version), "topicID": placement.fields["topicID"] ?? .null, "locked": .bool(!locked)])
                        }
                    }
                }
            }
            .swipeActions(edge: .leading) { Button("Move", systemImage: "folder") { moving = true }.tint(.blue) }
            .sheet(isPresented: $moving) { CloudMoveConceptTopicView(concept: concept) }
    }
}
struct CloudMoveConceptTopicView: View {
    let concept: CloudEntity
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var version = 0
    var body: some View {
        let topics = library.conceptIndex.hierarchy.topics
        NavigationStack {
            List {
                Section { Text(concept.title).font(.headline) }
                if version != library.displayedSubjectVersion {
                    Section("Current saved placement") {
                        let placement = library.entries.first { $0.kind == "placement" && !$0.isRetired && $0.text("conceptID").lowercased() == concept.id.uuidString.lowercased() }
                        Text(TopicTree.path(for: placement.flatMap { UUID(uuidString: $0.text("topicID")) }, topics: topics))
                        Button("Review latest placement") { version = library.displayedSubjectVersion ?? version }
                    }
                }
                Section("Choose a topic") {
                    choice("Unsorted", id: nil)
                    ForEach(topics.sorted { TopicTree.path(for: $0.id, topics: topics).localizedStandardCompare(TopicTree.path(for: $1.id, topics: topics)) == .orderedAscending }) { topic in
                        choice(TopicTree.path(for: topic.id, topics: topics), id: topic.id)
                    }
                }
            }
            .navigationTitle("Move concept")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .onAppear { version = library.displayedSubjectVersion ?? 0 }
        }.cloudConnectionGate()
    }
    private func choice(_ name: String, id: UUID?) -> some View {
        CloudActionButton(name, key: "move-" + concept.id.uuidString + "-" + (id?.uuidString ?? "unsorted")) {
            _ = try await library.mutate("/api/v1/subjects/\(concept.subjectID.uuidString.lowercased())/placements/\(concept.id.uuidString.lowercased())", method: "PUT", fields: ["expectedVersion": .number(version), "topicID": id.map { .string($0.uuidString.lowercased()) } ?? .null, "locked": .bool(true)])
            dismiss()
        }.disabled(version != library.displayedSubjectVersion || library.busyActions.contains { $0.hasPrefix("move-" + concept.id.uuidString + "-") })
    }
}
struct CloudTopicBranch: View {
    let node: TopicLibraryNode
    @Binding var expandedIDs: Set<UUID>
    let openTopic: (UUID) -> Void
    let study: (StudyTool, TopicRecord) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.subjectInspector) private var inspector
    @State private var renaming = false
    @State private var name = ""
    @State private var version = 0
    @State private var renameError: String?
    private var actions: some View {
        ForEach(StudyTool.allCases, id: \.self) { tool in
            Button(tool.name, systemImage: tool.icon) { study(tool, node.topic) }
        }
    }
    var body: some View {
        DisclosureGroup(isExpanded: Binding(get: { expandedIDs.contains(node.id) }, set: { if $0 { expandedIDs.insert(node.id) } else { expandedIDs.remove(node.id) } })) {
            if node.conceptCount > 0 {
                Menu("Study this topic", systemImage: "book") { actions }
                    .frame(minHeight: 44)
            }
            ForEach(node.children) { child in
                CloudTopicBranch(node: child, expandedIDs: $expandedIDs, openTopic: openTopic, study: study)
            }
            ForEach(node.conceptIDs.compactMap { library.conceptIndex.byID[$0] }) { row in CloudConceptRow(concept: row.concept) }
            if node.children.isEmpty && node.conceptCount == 0 {
                Button("Open topic") { openTopic(node.id) }
            }
        } label: {
            Button { openTopic(node.id) } label: {
                HStack {
                    Label(node.topic.name, systemImage: "folder").foregroundStyle(.primary)
                    Spacer()
                    if node.conceptCount > 0 {
                        ProficiencyRowLabel(proficiency: library.displayProficiency(node.id, topic: true))
                        Text(node.conceptCount.formatted()).foregroundStyle(.secondary).monospacedDigit()
                    }
                }.contentShape(.rect)
            }
                .buttonStyle(.plain)
                .accessibilityLabel(node.conceptCount == 1 ? "\(node.topic.name), 1 concept" : "\(node.topic.name), \(node.conceptCount) concepts")
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    if node.conceptCount > 0 { actions }
                }
                .contextMenu {
                    if node.conceptCount > 0 { actions }
                    Button("Rename topic", systemImage: "pencil") { name = node.topic.name; version = library.displayedSubjectVersion ?? 0; renameError = nil; renaming = true }
                }
        }
        .listRowBackground(inspector == nil ? ProficiencyRowBackground(value: library.displayProficiency(node.id, topic: true).value) : nil)
        .accessibilityValue(library.displayProficiency(node.id, topic: true).accessibilityValue)
        .alert("Rename topic", isPresented: $renaming) {
            TextField("Topic name", text: $name)
            Button("Cancel", role: .cancel) { }
            Button(version == library.displayedSubjectVersion ? "Save" : "Save using latest version") {
                guard let subjectID = library.activeSubjectID else { return }
                let input = name, expectedVersion = library.displayedSubjectVersion ?? version
                library.perform("rename-topic-" + node.id.uuidString, reportError: { renameError = $0; renaming = true }) {
                    _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/entries/\(node.id.uuidString.lowercased())", method: "PATCH", fields: ["expectedVersion": .number(expectedVersion), "fields": .object(["name": .string(input)])])
                }
            }
        } message: {
            if let renameError { Text(renameError) }
            if version != library.displayedSubjectVersion { Text("Current saved name: " + (library.entries.first { $0.id == node.id }?.title ?? node.topic.name)) }
        }
    }
}
struct CloudEntryView: View {
    enum InspectorAction {
        case study(StudyRoute), map(UUID)
    }

    let entity: CloudEntity
    var openFromInspector: ((InspectorAction) -> Void)? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var study = CloudStudyLoader()
    @State private var edit: CloudEntryDraft?
    @State private var evidence: EvidencePresentation?
    private var saved: CloudEntity { library.entries.first { $0.id == entity.id } ?? entity }
    private var field: String { saved.kind == "fact" ? "statement" : "explanation" }
    var body: some View {
        let studyRequest = study.request(for: saved, in: library)
        List {
            if saved.kind == "concept" {
                ConceptSummarySection(explanation: saved.text("explanation"), aliases: saved.displayAliases,
                                      hasEvidence: !saved.evidencePresentation.references.isEmpty) { evidence = saved.evidencePresentation }
                if !saved.isRetired && openFromInspector == nil {
                    Section {
                        NavigationLink {
                            TutorStartView(subjectID: saved.subjectID, conceptID: saved.id)
                        } label: { Label("Tutor", systemImage: "graduationcap") }
                        if library.supportsPractice {
                            NavigationLink {
                                PracticeCatalogView(scope: .init(subjectID: saved.subjectID, conceptID: saved.id))
                            } label: { Label("Practice this concept", systemImage: StudyTool.practice.icon) }
                        }
                        NavigationLink {
                            CloudConceptMapView(subjectID: saved.subjectID, initialConceptID: saved.id)
                        } label: {
                            Label("Concept map and objectives", systemImage: "point.3.connected.trianglepath.dotted")
                        }
                    }
                }
                CloudConceptFacts(concept: saved, evidence: $evidence)
                LinkedMaterials(conceptID: saved.id)
                if let studyRequest { CloudStudyResources(loader: study, request: studyRequest, evidence: $evidence) }
                CloudConceptTopicSection(concept: saved)
                CloudConceptRecallSection(concept: saved)
                CloudSavedInterpretationsSection(concept: saved, evidence: $evidence)
                let connections = library.entries.filter { $0.kind == "connection" && !$0.isRetired && [$0.text("fromConceptID").lowercased(), $0.text("toConceptID").lowercased()].contains(saved.id.uuidString.lowercased()) }
                if !connections.isEmpty {
                    Section("Connections") {
                        ForEach(connections) { connection in
                            let from = library.entries.first { $0.id.uuidString.lowercased() == connection.text("fromConceptID").lowercased() }
                            let to = library.entries.first { $0.id.uuidString.lowercased() == connection.text("toConceptID").lowercased() }
                            let other = from?.id == saved.id ? to : from
                            SavedConnectionRow(heading: {
                                if let other {
                                    NavigationLink { CloudEntryView(entity: other, openFromInspector: openFromInspector) } label: {
                                        Text((from?.title ?? "Unavailable concept") + " " + (ConnectionKind(rawValue: connection.text("kind"))?.label ?? connection.text("kind")) + " " + (to?.title ?? "Unavailable concept")).font(.headline)
                                    }
                                }
                            }, explanation: connection.text("explanation"), isInferred: connection.fields["isInferred"]?.flag ?? false,
                                isUserEdited: !connection.protectedFields.isEmpty, reviewNote: connection.fields["reviewNote"]?.string,
                                hasEvidence: !connection.evidencePresentation.references.isEmpty) { evidence = connection.evidencePresentation }
                                .contextMenu { NavigationLink("Edit connection") { CloudEntryView(entity: connection) } }
                        }
                    }
                }
            } else {
                Section {
                    ChatMathText(source: saved.text(field), literal: true).textSelection(.enabled)
                    if !saved.text("qualifications").isEmpty {
                        ChatMathText(source: saved.text("qualifications"), literal: true).textSelection(.enabled)
                    }
                    if !saved.evidencePresentation.references.isEmpty {
                        MaterialSourceButton(title: "View source") { evidence = saved.evidencePresentation }
                    }
                }
            }
            if !saved.text("reviewNote").isEmpty { Section("Review note") { Text(saved.text("reviewNote")) } }
            if let original = saved.fields["original"], original != .null { Section("Original wording") { Text(original.text("statement").isEmpty ? original.text("explanation") : original.text("statement")) } }
        }
        .navigationTitle(saved.kind == "concept" ? saved.title : saved.kind.capitalized)
        // The list exists before any study rows do. An empty Group cannot start their request.
        .task(id: studyRequest) { await study.load(studyRequest, in: library) }
        .task(id: library.invalidationID(for: saved.subjectID)) {
            guard saved.kind == "concept", !saved.isRetired else { return }
            do { try await library.loadRecallMaterials(for: saved.subjectID, force: true) }
            catch is CancellationError {}
            catch { library.message = error.localizedDescription }
        }
        .sheet(item: $evidence) { EvidenceView(presentation: $0.withContext).cloudConnectionGate() }
        .task { await library.refreshForNavigation() }
        .toolbar {
            if let openFromInspector, saved.kind == "concept", !saved.isRetired {
                Menu("Study", systemImage: "book") {
                    let scope = PracticeScope(subjectID: saved.subjectID, conceptID: saved.id)
                    Button("Tutor", systemImage: StudyTool.tutor.icon) { openFromInspector(.study(.tool(.tutor, scope))) }
                    if library.supportsPractice {
                        Button("Practice this concept", systemImage: StudyTool.practice.icon) { openFromInspector(.study(.tool(.practice, scope))) }
                    }
                    Button("Concept map and objectives", systemImage: "point.3.connected.trianglepath.dotted") {
                        openFromInspector(.map(saved.id))
                    }
                }
            }
            Button("Edit") {
                guard let version = library.displayedSubjectVersion,
                      library.loadedSubjectID == entity.subjectID,
                      let entry = library.entries.first(where: { $0.id == entity.id }) else { return }
                edit = CloudEntryDraft(entry: entry, version: version)
            }
        }
        .sheet(item: $edit) { draft in
            CloudEntryEditor(draft: draft).cloudConnectionGate()
        }
    }
}

private struct CloudEntryDraft: Identifiable {
    private(set) var entry: CloudEntity
    private(set) var version: Int
    var name: String
    var aliases: String
    var text: String
    var id: UUID { entry.id }
    var field: String { entry.kind == "fact" ? "statement" : "explanation" }

    init(entry: CloudEntity, version: Int) {
        self.entry = entry
        self.version = version
        name = entry.text("name")
        aliases = Self.aliasText(entry)
        text = entry.text(entry.kind == "fact" ? "statement" : "explanation")
    }

    static func aliasText(_ entry: CloudEntity) -> String {
        (entry.fields["aliases"]?.array ?? []).compactMap(\.string).joined(separator: "\n")
    }

    var changes: [String: CloudJSON] {
        var result: [String: CloudJSON] = [:]
        if text != entry.text(field) { result[field] = .string(text) }
        if entry.kind == "concept" {
            if name != entry.text("name") { result["name"] = .string(name) }
            if aliases != Self.aliasText(entry) {
                result["aliases"] = .array(aliases.split(separator: "\n").map { .string(String($0).trimmed) }.filter { $0 != .string("") })
            }
        }
        return result
    }

    mutating func review(_ latest: CloudEntity, version: Int) {
        if text == entry.text(field) { text = latest.text(field) }
        if name == entry.text("name") { name = latest.text("name") }
        if aliases == Self.aliasText(entry) { aliases = Self.aliasText(latest) }
        entry = latest
        self.version = version
    }
}

private struct CloudEntryEditor: View {
    @State var draft: CloudEntryDraft
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDiscard = false

    private var latest: CloudEntity? {
        guard library.loadedSubjectID == draft.entry.subjectID else { return nil }
        return library.entries.first { $0.id == draft.id }
    }
    private var saving: Bool { library.busyActions.contains("editEntry") }
    private var canSave: Bool {
        latest != nil && library.displayedSubjectVersion == draft.version && !draft.changes.isEmpty
            && (draft.entry.kind != "concept" || !draft.name.trimmed.isEmpty)
    }

    var body: some View {
        NavigationStack {
            Form {
                if let latest, let version = library.displayedSubjectVersion {
                    if draft.version != version {
                        Section("Current saved wording") {
                            if latest.kind == "concept" {
                                LabeledContent("Name", value: latest.text("name"))
                                LabeledContent("Aliases", value: CloudEntryDraft.aliasText(latest))
                            }
                            Text(latest.text(draft.field))
                            Button("Review latest version", systemImage: "arrow.clockwise") {
                                draft.review(latest, version: version)
                            }
                            .foregroundStyle(Color(uiColor: .label))
                        }
                    }
                } else {
                    InlineErrorMessage(message: "This entry is no longer available.")
                }
                if draft.entry.kind == "concept" {
                    Section("Name") { TextField("Name", text: $draft.name).accessibilityLabel("Name") }
                    Section("Aliases") { TextEditor(text: $draft.aliases).frame(minHeight: 80).accessibilityLabel("Aliases") }
                }
                Section(draft.field.capitalized) {
                    TextEditor(text: $draft.text).frame(minHeight: 180).accessibilityLabel(draft.field.capitalized)
                }
            }
            .disabled(saving)
            .navigationTitle("Edit \(draft.entry.kind)")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        if draft.changes.isEmpty { dismiss() } else { confirmDiscard = true }
                    }
                    .disabled(saving)
                    .alert("Discard changes?", isPresented: $confirmDiscard) {
                        Button("Discard changes", role: .destructive) { dismiss() }
                        Button("Keep editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    CloudActionButton("Save", key: "editEntry", toolbarProgress: true) {
                        guard canSave else { return }
                        _ = try await library.mutate("/api/v1/subjects/\(draft.entry.subjectID.uuidString.lowercased())/entries/\(draft.id.uuidString.lowercased())",
                                                     method: "PATCH", fields: ["expectedVersion": .number(draft.version), "fields": .object(draft.changes)])
                        dismiss()
                    }
                    .disabled(!canSave)
                }
            }
        }
        .interactiveDismissDisabled(saving || !draft.changes.isEmpty)
    }
}
struct CloudActionButton: View {
    let title: String
    let key: String
    var role: ButtonRole? = nil
    var systemImage: String? = nil
    var toolbarProgress = false
    let action: @MainActor @Sendable () async throws -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var failure: String?
    init(_ title: String, key: String, role: ButtonRole? = nil, systemImage: String? = nil, toolbarProgress: Bool = false, action: @escaping @MainActor @Sendable () async throws -> Void) { self.title = title; self.key = key; self.role = role; self.systemImage = systemImage; self.toolbarProgress = toolbarProgress; self.action = action }
    var body: some View {
        Button(role: role) { library.perform(key, reportError: { failure = $0 }) { try await action() } } label: {
            ActionProgressLabel(
                title: title,
                systemImage: systemImage,
                isBusy: library.busyActions.contains(key),
                style: toolbarProgress ? .toolbar : .inline
            )
        }.accessibilityLabel(title).disabled(library.busyActions.contains(key))
            .errorAlert("Knowledge", message: $failure)
    }
}
