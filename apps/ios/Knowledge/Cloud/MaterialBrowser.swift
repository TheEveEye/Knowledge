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
    var sourceName: String?
    @Environment(\.dynamicTypeSize) private var size

    private func excerpt(_ match: CloudJSON) -> AttributedString {
        var text = AttributedString(match.text("excerpt"))
        if let range = text.range(of: match.text("term")) {
            text[range].inlinePresentationIntent = .stronglyEmphasized
        }
        return text
    }

    var body: some View {
        Label {
            VStack(alignment: .leading) {
                let title = item.text("title")
                Text(title)
                    .font(showPreview || item["match"] != nil ? .headline : .body)
                    .foregroundStyle(Color.primary)
                    .lineLimit(size.isAccessibilitySize || showPreview ? nil : 3)
                let preview = item.text("preview")
                if let match = item["match"] {
                    if match.value("corrected").flag {
                        Label("Your correction", systemImage: "pencil").font(.footnote.weight(.medium))
                    }
                    Text(excerpt(match)).font(.callout).foregroundStyle(Color.primary)
                } else if showPreview && !preview.isEmpty && !preview.hasPrefix(title) && !title.hasPrefix(preview) {
                    Text(preview).font(.callout).foregroundStyle(Color.primary)
                }
                Text([sourceName ?? "", materialKind(item.text("role")), item.text("title").hasPrefix(item.text("author") + ":") ? "" : item.text("author"),
                      item.text("origin") == "generated" ? "Knowledge" : item.text("collection"), item.materialLocation]
                    .filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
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
    var sourceNames: [String: String] = [:]

    var body: some View {
        ForEach(items, id: \.cloudID) { item in
            let source = sourceNames[item.guideSource]
            if intent == "lesson" {
                ReadingTutorLink(item: item, showTitle: true, sourceName: source)
            } else {
                NavigationLink {
                    MaterialDetail(items: [item], topicID: topicID, conceptID: conceptID, intent: intent)
                } label: { MaterialLabel(item: item, sourceName: source) }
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
                    } label: { Label("Study guide (\(items.count))", systemImage: "books.vertical") }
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
        guard words.count == 2, ["page", "p.", "p"].contains(words[0]), let number = Int(words[1]), number > 0 else { return nil }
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

    private func ranked(_ items: [CloudJSON]) -> some View {
        let names = Dictionary(library.sources.map { ($0.cloudID, $0.readingName) }, uniquingKeysWith: { first, _ in first })
        let matches = items.filter { !$0.value("partialMatch").flag }
        let partial = items.filter { $0.value("partialMatch").flag }
        return Group {
            if !matches.isEmpty {
                Section("Materials") {
                    MaterialRows(items: matches, topicID: topicID, intent: intent, sourceNames: names)
                }
            }
            if !partial.isEmpty {
                Section("Some words match") {
                    MaterialRows(items: partial, topicID: topicID, intent: intent, sourceNames: names)
                }
            }
        }
    }

    var body: some View {
        MaterialMatches(query: query, showEmpty: showEmpty, filter: filter) { rows, searching in
            if searching {
                ranked(rows)
            } else {
                MaterialGuideResults(items: rows, intent: intent, topicID: topicID, browsing: browsing)
            }
        }
    }
}

/// Search the approved library, then apply the active surface's exact scope.
struct MaterialMatches<Content: View>: View {
    let query: String
    let showEmpty: Bool
    let filter: (CloudJSON) -> Bool
    @ViewBuilder let results: ([CloudJSON], Bool) -> Content
    @Environment(CloudLibraryStore.self) private var library
    @State private var found: (MaterialQuery, [CloudJSON])?
    @State private var failure: String?

    var body: some View {
        let request = MaterialQuery(subject: library.loadedSubjectID, revision: library.displayedRevisionID, query: query)
        let page = request.page
        let searching = page == nil && !query.isEmpty
        let ordered = searching ? (found?.0 == request ? found?.1 ?? [] : []) : library.subjectMaterials
        let rows = ordered.filter { item in filter(item) && (page.map { item.materialPages.contains($0) } ?? true) }
        Group {
            if !rows.isEmpty {
                results(rows, searching)
            } else if let failure {
                InlineErrorMessage(message: failure)
            } else if searching && found?.0 != request && !library.subjectMaterials.isEmpty {
                Label("Searching materials…", systemImage: "magnifyingglass")
                    .foregroundStyle(.secondary)
            } else if showEmpty && query.isEmpty {
                ContentUnavailableView("No matching materials", systemImage: "books.vertical",
                                       description: Text("Try a different filter or source."))
            } else if showEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .task(id: request) {
            failure = nil
            guard searching, found?.0 != request, let id = request.subject, !library.subjectMaterials.isEmpty else { return }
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
                found = (request, result.value("items").array)
            } catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
    }
}

struct MaterialBrowser: View {
    var intent = "study"
    private let initialSource: String
    var topicID: UUID?
    var topicIDs: Set<String> = []
    @Environment(CloudLibraryStore.self) private var library
    @State private var query = ""
    @State private var kind = ""
    @State private var topic = ""
    @State private var origin = ""
    @State private var source: String

    init(initialSource: String = "", intent: String = "study", topicID: UUID? = nil, topicIDs: Set<String> = []) {
        self.initialSource = initialSource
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

    private var selectedSource: CloudJSON? {
        guard !source.isEmpty else { return nil }
        return library.sources.first { $0.cloudID == source && !$0.value("archived").flag }
    }

    private var title: String {
        if intent == "study" { return selectedSource?.text("title") ?? "Browse materials" }
        return intent == "lesson" ? "Learn with Tutor" : intent.capitalized
    }

    var body: some View {
        List {
            if unfiltered && intent == "study", selectedSource != nil {
                SourceStudyGuide(sourceID: source, items: library.subjectMaterials.filter(includes))
            } else {
                MaterialSearchResults(query: query.trimmed, browsing: unfiltered && source.isEmpty,
                                      filter: includes, intent: intent, topicID: topicID)
            }
        }
        .modifier(ImportReadingWidth())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "Search text or “Page 3”")
        .modifier(ReadingTutorHost())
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
                    if initialSource.isEmpty {
                        Picker("Source", selection: $source) {
                            Text("All sources").tag("")
                            ForEach(library.sources.filter { !$0.value("archived").flag }, id: \.cloudID) { Text($0.readingName).tag($0.cloudID) }
                        }
                    }
                    Picker("Origin", selection: $origin) {
                        Text("All origins").tag("")
                        ForEach(Set(library.subjectMaterials.map { $0.text("origin") }).sorted(), id: \.self) {
                            Text($0 == "generated" ? "Knowledge" : $0.capitalized).tag($0)
                        }
                    }
                    Button("Reset filters") { kind = ""; topic = ""; origin = ""; source = initialSource }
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
