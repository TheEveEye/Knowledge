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
        NavigationSplitView(columnVisibility: $columns, preferredCompactColumn: $compactColumn) {
            List(selection: $selection) {
                if !library.subjects.isEmpty {
                    CloudDailyStudyView(open: openStudy)
                }
                Section("Subjects") {
                    if library.subjects.isEmpty {
                        Button("Create a subject", systemImage: "plus") { newSubject = true }
                    }
                    ForEach(library.subjects) { subject in
                        NavigationLink(value: Selection.subject(subject.id)) {
                            Label(subject.name, systemImage: "book.closed")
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
            .navigationTitle("Knowledge")
            // Push from the library on a phone so each Back pops just one
            // topic or session without changing the split view's selection.
            .navigationDestination(item: $compactStudy, destination: studyRoot)
            .refreshable {
                do {
                    try await library.refresh(forceSubject: false)
                    library.studyChanged()
                }
                catch is CancellationError { }
                catch { library.message = error.localizedDescription }
            }
            .task(id: library.study?.nextChangeAt) {
                guard let next = library.study?.nextChangeAt.flatMap(CloudDates.date) else { return }
                do {
                    try await Task.sleep(for: .seconds(max(2, next.timeIntervalSinceNow + 1)))
                    library.scheduleRefresh()
                } catch { }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Account", systemImage: "person.crop.circle") { account = true } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Sessions", systemImage: "clock.arrow.circlepath") { openStudy(.sessions) }
                }
                ToolbarItem(placement: .primaryAction) { Button("New subject", systemImage: "plus") { newSubject = true } }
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
        .modifier(ImportChatHost())
        .sheet(isPresented: $account) { KnowledgeAccountView() }
        .sheet(isPresented: $newSubject) { NewSubjectView().cloudConnectionGate() }
        .errorAlert("Knowledge", message: $library.message)
    }
}
private enum SubjectDetail: Hashable {
    case concept(UUID), topic(UUID), source(String), jobs
}

struct CloudSubjectView: View {
    private struct ImportDestination: Hashable {
        let id: String
    }
    private struct MapDestination: Hashable {
        let subjectID: UUID
    }

    let subjectID: UUID
    @Binding var search: String
    @Environment(CloudLibraryStore.self) private var library
    @State private var importing = false
    @State private var settings = false
    @State private var history = false
    @State private var path = NavigationPath()
    @State private var expandedTopics: Set<UUID> = []
    @State private var showingRoot = true
    @ScaledMetric(relativeTo: .body) private var searchHeight: CGFloat = 44
    private var expansionKey: String { "knowledge.expandedTopics." + library.client.userID.uuidString.lowercased() + "." + subjectID.uuidString.lowercased() }
    var body: some View {
        // Keep the detail stack in place if the first snapshot arrives mid-push.
        let subjectName = library.subjects.first(where: { $0.id == subjectID })?.name ?? ""
        let isLoaded = library.activeSubjectID == subjectID && library.loadedSubjectID == subjectID
        NavigationStack(path: $path) {
            List {
                if isLoaded { subjectRows }
            }
            .scrollContentBackground(.hidden)
            .background(Color(uiColor: .systemGroupedBackground))
            .overlay {
                if !isLoaded { ProgressView("Loading subject…") }
            }
            .contentMargins(.bottom, max(56, searchHeight) + 12, for: .scrollContent)
            .scrollDismissesKeyboard(.interactively)
            .ignoresSafeArea(.keyboard, edges: search.isEmpty ? .bottom : [])
            .navigationTitle(subjectName)
            .onAppear { showingRoot = true }
            .onDisappear { showingRoot = false }
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu("Subject", systemImage: "ellipsis") {
                        let topics = library.conceptIndex.hierarchy.topics
                        Button("Expand all", systemImage: "rectangle.expand.vertical") { expandedTopics = Set(topics.map(\.id)) }.disabled(topics.isEmpty)
                        Button("Collapse all", systemImage: "rectangle.compress.vertical") { expandedTopics = [] }.disabled(topics.isEmpty)
                        Divider()
                        Button("History", systemImage: "clock.arrow.circlepath") { history = true }
                        NavigationLink(value: SubjectDetail.jobs) { Label("Background work", systemImage: "arrow.triangle.2.circlepath") }
                        Button("Subject settings", systemImage: "gearshape") { settings = true }
                    }
                    .disabled(!isLoaded)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Import notes", systemImage: "square.and.arrow.down") { importing = true }
                        .labelStyle(.iconOnly)
                        .disabled(!isLoaded)
                }
            }
            .sheet(isPresented: $importing) { NewImportView(subjectID: subjectID) }
            .sheet(isPresented: $history) { NavigationStack { CloudHistoryView(subjectID: subjectID) } }
            .sheet(isPresented: $settings) { SubjectSettingsView(subjectID: subjectID, name: subjectName).presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationSizing(.form) }
            .navigationDestination(for: MapDestination.self) { destination in
                CloudConceptMapView(subjectID: destination.subjectID)
            }
            .navigationDestination(for: ImportDestination.self) { destination in
                CloudImportReviewView(importID: destination.id)
            }
            .navigationDestination(for: SubjectDetail.self) { destination in
                switch destination {
                case .concept(let id):
                    if let row = library.conceptIndex.byID[id] { CloudEntryView(entity: row.concept) }
                    else { ContentUnavailableView("Concept unavailable", systemImage: "book.closed") }
                case .source(let id): CloudSourcePassagesView(sourceID: id)
                case .topic(let id): MaterialTopicView(topicID: id)
                case .jobs: CloudJobsView()
                }
            }
            .navigationDestination(for: StudyRoute.self) { destination in
                StudyDestinationView(route: destination)
            }
        }
        .onAppear {
            expandedTopics = Set((UserDefaults.standard.string(forKey: expansionKey) ?? "").split(separator: ",").compactMap { UUID(uuidString: String($0)) })
        }
        .onChange(of: expandedTopics) { _, ids in UserDefaults.standard.set(ids.map { $0.uuidString.lowercased() }.sorted().joined(separator: ","), forKey: expansionKey) }
        .anchorPreference(key: SubjectChatBoundsKey.self, value: .bounds) {
            isLoaded ? SubjectChatPlacement(bounds: $0, isSubjectRoot: showingRoot && path.isEmpty) : nil
        }
    }

    @ViewBuilder private var subjectRows: some View {
        let index = library.conceptIndex
        let concepts = index.concepts
        let hierarchy = index.hierarchy
        let topics = hierarchy.topics
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let items = library.subjectMaterials
        let sources = library.sources.filter { !$0.value("archived").flag && (query.isEmpty || $0.text("title").localizedStandardContains(query)) }
        if query.isEmpty && (!concepts.isEmpty || !items.isEmpty) {
            if !concepts.isEmpty {
                CloudDailyStudyView(subjectID: subjectID) { path.append($0) }
            } else {
                MaterialStudyLinks(items: items)
            }
            Section("Materials") {
                if !items.isEmpty {
                    NavigationLink { MaterialBrowser() } label: { Label("Browse materials", systemImage: "books.vertical") }
                }
                if !concepts.isEmpty {
                    NavigationLink(value: MapDestination(subjectID: subjectID)) { CloudConceptMapLabel() }
                }
            }
        }
        let drafts = library.drafts.filter { $0.text("status") != "saved" }
        if !drafts.isEmpty && query.isEmpty {
            Section("Draft imports") {
                ForEach(drafts, id: \.cloudID) { draft in
                    NavigationLink(value: ImportDestination(id: draft.text("id"))) {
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
            MaterialSearchResults(query: query, showEmpty: matchingTopics.isEmpty && matches.isEmpty && sources.isEmpty)
        } else {
            if !hierarchy.roots.isEmpty {
                Section("Topics") {
                    ForEach(hierarchy.roots) { node in
                        CloudTopicBranch(node: node, expandedIDs: $expandedTopics, openTopic: { path.append(SubjectDetail.topic($0)) }) { tool, topic in
                            path.append(StudyRoute.tool(tool, .init(subjectID: subjectID, topicID: topic.id)))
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
        if concepts.isEmpty && topics.isEmpty && items.isEmpty && query.isEmpty && library.sources.isEmpty {
            Section {
                ContentUnavailableView("Add your first notes", systemImage: "doc.badge.plus")
                Button("Import notes", systemImage: "square.and.arrow.down") { importing = true }
            }
        }
        if !sources.isEmpty {
            Section("Sources") {
                ForEach(sources, id: \.cloudID) { source in
                    NavigationLink(value: SubjectDetail.source(source.text("id"))) { Label(source.text("title"), systemImage: "doc.text") }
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
                            Text(source.text("title"))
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
        NavigationLink(value: SubjectDetail.concept(concept.id)) { CloudConceptLabel(concept: concept, path: path) }
            .listRowBackground(ProficiencyRowBackground(value: library.displayProficiency(concept.id).value))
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
        .listRowBackground(ProficiencyRowBackground(value: library.displayProficiency(node.id, topic: true).value))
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
    let entity: CloudEntity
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
                if !saved.isRetired {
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
                                    NavigationLink { CloudEntryView(entity: other) } label: {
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
