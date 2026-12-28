import SwiftUI

private extension Array where Element == CloudJSON {
    var groupedMaterials: [CloudJSON] {
        let visible = Set(map(\.cloudID))
        return filter { !($0.value("collectionIDs").array.contains { visible.contains($0.string ?? "") }) }
    }
}

func materialKind(_ value: String) -> String {
    switch value {
    case "account": "Source account"
    case "work": "Learner work"
    case "context": "Supporting material"
    case "original": "Original source"
    case "example": "Worked example"
    default: value.capitalized
    }
}

extension CloudJSON {
    var materialSources: [String] { value("sourceIDs").array.compactMap(\.string) }
    var materialTopics: Set<String> { Set(value("links").array.filter { $0.text("relation") == "topic" }.map { $0.text("targetID") }) }
    func illustrates(_ id: UUID) -> Bool {
        value("links").array.contains { $0.text("relation") == "illustrates" && UUID(uuidString: $0.text("targetID")) == id }
    }

    var materialIcon: String {
        switch text("role") {
        case "table": "tablecells"
        case "figure", "original": "photo"
        case "question", "assignment": "pencil.and.outline"
        case "account": "quote.bubble"
        case "example": "list.number"
        case "reference", "context": "bookmark"
        default: "doc.text"
        }
    }
}

struct MaterialLabel: View {
    let item: CloudJSON
    var body: some View {
        Label {
            VStack(alignment: .leading) {
                Text(item.text("title")).foregroundStyle(.primary).lineLimit(3)
                Text([materialKind(item.text("role")), item.text("title").hasPrefix(item.text("author") + ":") ? "" : item.text("author"),
                      item.text("origin") == "generated" ? "Knowledge" : item.text("collection")]
                    .filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
                if let issue = item.value("issue").string {
                    Text(issue).font(.footnote).foregroundStyle(.secondary)
                }
            }
        } icon: { Image(systemName: item.materialIcon) }
    }
}

struct MaterialRows: View {
    let items: [CloudJSON]
    var topicID: UUID?
    var conceptID: UUID?
    var intent = "study"

    var body: some View {
        ForEach(items.groupedMaterials, id: \.cloudID) { item in
            NavigationLink {
                MaterialDetail(items: [item], topicID: topicID, conceptID: conceptID, intent: intent)
            } label: { MaterialLabel(item: item) }
        }
    }
}

struct LinkedMaterials: View {
    var conceptID: UUID?
    var sourceID: String?
    var collapsed = false
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let items = library.subjectMaterials.filter { m in
            if let conceptID { return m.illustrates(conceptID) }
            if let sourceID { return m.materialSources.contains(sourceID) }
            return false
        }
        if !items.isEmpty {
            Section("Materials") {
                if collapsed {
                    NavigationLink {
                        MaterialBrowser(initialSource: sourceID ?? "")
                    } label: { Label("From this source (\(items.groupedMaterials.count))", systemImage: "books.vertical") }
                } else {
                    MaterialRows(items: items, conceptID: conceptID)
                }
            }
        }
    }
}

private struct MaterialQuery: Equatable {
    let subject: UUID?
    let revision: UUID?
    let query: String
}

struct MaterialSearchResults: View {
    var query: String
    var showEmpty = true
    var filter: (CloudJSON) -> Bool = { _ in true }
    var intent = "study"
    var topicID: UUID?
    @Environment(CloudLibraryStore.self) private var library
    @State private var found: (MaterialQuery, Set<String>)?
    @State private var failure: String?

    var body: some View {
        let request = MaterialQuery(subject: library.loadedSubjectID, revision: library.displayedRevisionID, query: query)
        let rows = library.subjectMaterials.filter { filter($0) && (query.isEmpty || found?.0 == request && found?.1.contains($0.cloudID) == true) }
        Group {
            if !rows.isEmpty {
                Section("Materials") { MaterialRows(items: rows, topicID: topicID, intent: intent) }
            } else if let failure {
                InlineErrorMessage(message: failure)
            } else if !query.isEmpty && found?.0 != request && !library.subjectMaterials.isEmpty {
                ProgressView("Searching materials…")
            } else if showEmpty && (query.isEmpty || found?.0 == request || library.subjectMaterials.isEmpty) {
                ContentUnavailableView.search(text: query)
            }
        }
        .task(id: request) {
            failure = nil
            guard !query.isEmpty, let id = request.subject, !library.subjectMaterials.isEmpty else { return }
            do {
                try await Task.sleep(for: .milliseconds(200))
                var components = URLComponents()
                components.queryItems = [URLQueryItem(name: "search", value: query)]
                let result = try await library.client.json("/api/v1/subjects/\(id.uuidString)/materials?" + (components.percentEncodedQuery ?? ""))
                try Task.checkCancellation()
                guard UUID(uuidString: result.text("revisionID")) == request.revision else {
                    try await library.refresh()
                    return
                }
                found = (request, Set(result.value("items").array.map(\.cloudID)))
            } catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
    }
}

struct MaterialBrowser: View {
    var intent = "study"
    var topicID: UUID?
    var topicIDs: Set<String> = []
    @Environment(CloudLibraryStore.self) private var library
    @State private var query = ""
    @State private var kind = ""
    @State private var topic = ""
    @State private var origin = ""
    @State private var source: String

    init(initialSource: String = "", intent: String = "study", topicID: UUID? = nil, topicIDs: Set<String> = []) {
        _source = State(initialValue: initialSource)
        self.intent = intent
        self.topicID = topicID
        self.topicIDs = topicIDs
    }

    private func includes(_ item: CloudJSON) -> Bool {
        (kind.isEmpty || item.text("role") == kind) && (origin.isEmpty || item.text("origin") == origin) &&
        (source.isEmpty || item.materialSources.contains(source)) &&
        (topic.isEmpty || (topic == "none" ? item.materialTopics.isEmpty : item.materialTopics.contains(topic))) &&
        (topicIDs.isEmpty || !topicIDs.isDisjoint(with: item.materialTopics)) &&
        (intent != "practice" || item.value("task") != .null) && (intent != "tutor" || item.value("canDiscuss").flag)
    }

    var body: some View {
        List {
            MaterialSearchResults(query: query.trimmed, filter: includes, intent: intent, topicID: topicID)
        }
        .navigationTitle(intent == "study" ? "Browse materials" : intent.capitalized)
        .searchable(text: $query, prompt: "Search materials")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Filter", systemImage: "line.3.horizontal.decrease") {
                    Picker("Kind", selection: $kind) {
                        Text("All kinds").tag("")
                        ForEach(Set(library.subjectMaterials.map { $0.text("role") }).sorted(), id: \.self) { Text(materialKind($0)).tag($0) }
                    }
                    if topicID == nil {
                        Picker("Topic", selection: $topic) {
                            Text("All topics").tag("")
                            Text("Unassigned").tag("none")
                            ForEach(library.conceptIndex.hierarchy.topics) { Text($0.name).tag($0.id.uuidString.lowercased()) }
                        }
                    }
                    Picker("Source", selection: $source) {
                        Text("All sources").tag("")
                        ForEach(library.sources.filter { !$0.value("archived").flag }, id: \.cloudID) { Text($0.text("title")).tag($0.cloudID) }
                    }
                    Picker("Origin", selection: $origin) {
                        Text("All origins").tag("")
                        ForEach(Set(library.subjectMaterials.map { $0.text("origin") }).sorted(), id: \.self) {
                            Text($0 == "generated" ? "Knowledge" : $0.capitalized).tag($0)
                        }
                    }
                    Button("Reset filters") { kind = ""; topic = ""; origin = ""; source = "" }
                }
            }
        }
    }
}

struct MaterialStudyLinks: View {
    let items: [CloudJSON]
    var topicID: UUID?
    var topicIDs: Set<String> = []

    var body: some View {
        let discuss = items.contains { $0.value("canDiscuss").flag }
        let practice = items.contains { $0.value("task") != .null }
        if discuss || practice {
            Section("Study") {
                if discuss {
                    NavigationLink { MaterialBrowser(intent: "tutor", topicID: topicID, topicIDs: topicIDs) } label: {
                        Label("Tutor", systemImage: StudyTool.tutor.icon)
                    }
                }
                if practice {
                    NavigationLink { MaterialBrowser(intent: "practice", topicID: topicID, topicIDs: topicIDs) } label: {
                        Label("Practice", systemImage: StudyTool.practice.icon)
                    }
                }
            }
        }
    }
}

struct MaterialTopicView: View {
    let topicID: UUID
    @Environment(CloudLibraryStore.self) private var library

    private func branch(_ nodes: [TopicLibraryNode]) -> TopicLibraryNode? {
        for node in nodes {
            if node.id == topicID { return node }
            if let child = branch(node.children) { return child }
        }
        return nil
    }
    private func identifiers(_ node: TopicLibraryNode) -> Set<String> {
        Set([node.id.uuidString.lowercased()] + node.children.flatMap { identifiers($0) })
    }

    var body: some View {
        if let node = branch(library.conceptIndex.hierarchy.roots), let subject = library.loadedSubjectID {
            let ids = identifiers(node)
            let items = library.subjectMaterials.filter { !ids.isDisjoint(with: $0.materialTopics) }
            let skills = Dictionary(grouping: items.flatMap { $0.value("objectives").array }, by: \.cloudID)
                .compactMap { $0.value.first }.sorted { $0.text("title") < $1.text("title") }
            List {
                if node.conceptCount > 0 {
                    Section("Study") {
                        ForEach(StudyTool.allCases, id: \.self) { tool in
                            NavigationLink {
                                StudyDestinationView(route: .tool(tool, .init(subjectID: subject, topicID: topicID)))
                            } label: { Label(tool.name, systemImage: tool.icon) }
                        }
                    }
                } else { MaterialStudyLinks(items: items, topicID: topicID, topicIDs: ids) }
                if !skills.isEmpty {
                    Section("Skills") { ForEach(skills, id: \.cloudID) { Text($0.text("title")) } }
                }
                if !node.children.isEmpty {
                    Section("Topics") {
                        ForEach(node.children) { child in
                            NavigationLink { MaterialTopicView(topicID: child.id) } label: { Label(child.topic.name, systemImage: "folder") }
                        }
                    }
                }
                if !node.conceptIDs.isEmpty {
                    Section("Concepts") {
                        ForEach(node.conceptIDs.compactMap { library.conceptIndex.byID[$0] }) { row in
                            NavigationLink { CloudEntryView(entity: row.concept) } label: { Text(row.concept.title) }
                        }
                    }
                }
                if !items.isEmpty { Section("Materials") { MaterialRows(items: items, topicID: topicID) } }
            }
            .navigationTitle(node.topic.name)
        } else { ContentUnavailableView("Topic unavailable", systemImage: "folder") }
    }
}
