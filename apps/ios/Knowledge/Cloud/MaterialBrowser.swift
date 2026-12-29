import SwiftUI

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
    var showPreview = false
    @Environment(\.dynamicTypeSize) private var size
    @Environment(CloudLibraryStore.self) private var library

    private var context: String {
        let links = item.value("links").array.filter {
            ["uses", "continues", "compares", "related"].contains($0.text("relation"))
        }
        let ids = Set(links.map { $0.text("targetID") })
        guard !ids.isEmpty else { return "" }
        let targets = library.subjectMaterials.filter { ids.contains($0.cloudID) && $0.value("canDiscuss").flag }
        let names = links.compactMap { link -> String? in
            guard let target = targets.first(where: { $0.cloudID == link.text("targetID") }) else { return nil }
            let relation = link.text("relation")
            if relation == "uses" || relation == "continues" { return "With " + target.text("title") }
            guard TutorReading(target) != nil else { return nil }
            if link.text("origin") == "inferred" && !Set(target.materialSources).isSubset(of: item.materialSources) { return nil }
            return (relation == "compares" ? "Compare with " : "Related to ") + target.text("title")
        }
        return names.prefix(2).joined(separator: " · ")
    }

    var body: some View {
        Label {
            VStack(alignment: .leading) {
                let title = item.text("title")
                Text(title)
                    .font(showPreview ? .headline : .body)
                    .foregroundStyle(.primary)
                    .lineLimit(size.isAccessibilitySize || showPreview ? nil : 3)
                let preview = item.text("preview")
                if showPreview && !preview.isEmpty && !preview.hasPrefix(title) && !title.hasPrefix(preview) {
                    Text(preview).font(.callout).lineLimit(size.isAccessibilitySize ? nil : 3)
                }
                Text([materialKind(item.text("role")), item.text("title").hasPrefix(item.text("author") + ":") ? "" : item.text("author"),
                      item.text("origin") == "generated" ? "Knowledge" : item.text("collection"), item.materialLocation]
                    .filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
                if showPreview {
                    let names = context
                    if !names.isEmpty {
                        Text(names).font(.subheadline).foregroundStyle(.secondary).lineLimit(size.isAccessibilitySize ? nil : 2)
                    }
                }
                if let issue = item.value("issue").string {
                    Text(issue).font(.footnote).foregroundStyle(.secondary)
                }
            }
        } icon: { Image(systemName: showPreview ? StudyTool.tutor.icon : item.materialIcon) }
    }
}

struct MaterialRows: View {
    let items: [CloudJSON]
    var topicID: UUID?
    var conceptID: UUID?
    var intent = "study"

    var body: some View {
        ForEach(items.groupedMaterials, id: \.cloudID) { item in
            if intent == "lesson" {
                ReadingTutorLink(item: item, showTitle: true)
            } else {
                NavigationLink {
                    MaterialDetail(items: [item], topicID: topicID, conceptID: conceptID, intent: intent)
                } label: { MaterialLabel(item: item) }
            }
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
                    } label: { Label("Study guide (\(items.groupedMaterials.count))", systemImage: "books.vertical") }
                } else if conceptID == nil {
                    MaterialGuideRows(items: items)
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

    var page: Int? {
        let words = query.lowercased().split(separator: " ")
        guard words.count == 2, (words[0] == "page" || words[0] == "p."), let number = Int(words[1]), number > 0 else { return nil }
        return number
    }
}

struct MaterialSearchResults: View {
    var query: String
    var showEmpty = true
    var browsing = false
    var filter: (CloudJSON) -> Bool = { _ in true }
    var intent = "study"
    var topicID: UUID?
    @Environment(CloudLibraryStore.self) private var library
    @State private var found: (MaterialQuery, Set<String>)?
    @State private var failure: String?

    var body: some View {
        let request = MaterialQuery(subject: library.loadedSubjectID, revision: library.displayedRevisionID, query: query)
        let page = request.page
        let rows = library.subjectMaterials.filter { item in
            guard filter(item) else { return false }
            if let page { return item.materialPages.contains(page) }
            return query.isEmpty || found?.0 == request && found?.1.contains(item.cloudID) == true
        }
        Group {
            if !rows.isEmpty {
                MaterialGuideResults(items: rows, intent: intent, topicID: topicID, browsing: browsing)
            } else if let failure {
                InlineErrorMessage(message: failure)
            } else if page == nil && !query.isEmpty && found?.0 != request && !library.subjectMaterials.isEmpty {
                ProgressView("Searching materials…")
            } else if showEmpty && query.isEmpty {
                ContentUnavailableView("No matching materials", systemImage: "books.vertical",
                                       description: Text("Try a different filter or source."))
            } else if showEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .task(id: request) {
            failure = nil
            guard page == nil, !query.isEmpty, found?.0 != request, let id = request.subject, !library.subjectMaterials.isEmpty else { return }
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
        (intent != "lesson" || item.value("lesson").flag) &&
        (intent != "practice" || item.value("task") != .null) && (intent != "tutor" || item.value("canDiscuss").flag)
    }

    private var unfiltered: Bool {
        (intent == "study" || intent == "lesson") && query.trimmed.isEmpty && kind.isEmpty && topic.isEmpty &&
        topicID == nil && topicIDs.isEmpty && origin.isEmpty
    }

    var body: some View {
        List {
            if unfiltered && intent == "study" && !source.isEmpty,
               let original = library.sources.first(where: { $0.cloudID == source && !$0.value("archived").flag }) {
                SourceStudyGuide(sourceID: source, items: library.subjectMaterials.filter(includes), sourceName: original.text("title"))
            } else {
                MaterialSearchResults(query: query.trimmed, browsing: unfiltered && source.isEmpty,
                                      filter: includes, intent: intent, topicID: topicID)
            }
        }
        .modifier(ImportReadingWidth())
        .navigationTitle(intent == "study" ? "Browse materials" : intent == "lesson" ? "Learn with Tutor" : intent.capitalized)
        .searchable(text: $query, prompt: "Search text or “Page 3”")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Filter", systemImage: "line.3.horizontal.decrease") {
                    Picker("Kind", selection: $kind) {
                        Text("All kinds").tag("")
                        ForEach(Set(library.subjectMaterials.map { $0.text("role") }).sorted(), id: \.self) { Text(materialKind($0)).tag($0) }
                    }
                    if topicID == nil && !library.conceptIndex.hierarchy.topics.isEmpty {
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
        let lessons = items.contains { $0.value("lesson").flag }
        let discuss = items.contains { $0.value("canDiscuss").flag }
        let practice = items.contains { $0.value("task") != .null }
        if discuss || practice {
            Section("Study") {
                if discuss {
                    NavigationLink { MaterialBrowser(intent: lessons ? "lesson" : "tutor", topicID: topicID, topicIDs: topicIDs) } label: {
                        Label(lessons ? "Learn with Tutor" : "Ask Tutor", systemImage: StudyTool.tutor.icon)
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
