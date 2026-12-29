import SwiftUI

extension CloudJSON {
    var materialPages: [Int] {
        Set(value("pages").array.map(\.int).filter { $0 > 0 }).sorted()
    }

    var materialLocation: String {
        let pages = materialPages
        guard let first = pages.first, let last = pages.last else { return "" }
        if first == last { return "Page \(first)" }
        if last - first == pages.count - 1 { return "Pages \(first)–\(last)" }
        return "Pages " + pages.map { String($0) }.joined(separator: ", ")
    }

    var guideSource: String { materialSources.first ?? "" }
}

extension Array where Element == CloudJSON {
    var groupedMaterials: [CloudJSON] {
        let visible = Set(map(\.cloudID))
        return filter { !($0.value("collectionIDs").array.contains { visible.contains($0.string ?? "") }) }
    }

    var guidePreview: String {
        var seen = Set<String>()
        var names: [String] = []
        for item in self {
            let name = item.text("collection")
            if !name.isEmpty && seen.insert(name).inserted { names.append(name) }
            if names.count == 3 { break }
        }
        if names.isEmpty { names = prefix(2).map { $0.text("title") } }
        return names.joined(separator: " · ")
    }

    /// The catalog orders sources by creation and items by position. Stay
    /// with the newest usable source, then prefer an intact task or example.
    var suggestedReading: CloudJSON? {
        let eligible = groupedMaterials.filter {
            TutorReading($0) != nil && $0.text("issue").isEmpty
        }
        guard let source = eligible.last?.guideSource else { return nil }
        let choices = eligible.filter { $0.guideSource == source }
        return choices.first { $0.value("task") != .null }
            ?? choices.first { ["question", "assignment"].contains($0.text("role")) }
            ?? choices.first { $0.text("role") == "example" }
            ?? choices.first { ["reading", "account"].contains($0.text("role")) }
            ?? choices.first
    }
}

struct SuggestedReading: View {
    let item: CloudJSON
    var sourceName: String = ""

    var body: some View {
        Section {
            ReadingTutorLink(item: item, showTitle: true, showPreview: true)
                .accessibilityHint("Opens Tutor setup for this selection.")
        } header: {
            Text(sourceName.isEmpty ? "Learn with Tutor" : "Learn with Tutor · " + sourceName)
                .textCase(nil)
        }
    }
}

/// The same source and starting point are available immediately after Save
/// and when returning through the browser. Include references to this source
/// in the list, but only suggest a lesson based on this source itself.
struct SourceStudyGuide: View {
    let sourceID: String
    let items: [CloudJSON]
    var sourceName = ""

    var body: some View {
        let local = items.filter { $0.guideSource == sourceID }
        let first = local.suggestedReading
        if let first {
            SuggestedReading(item: first, sourceName: sourceName)
        }
        Section {
            NavigationLink {
                CloudSourcePassagesView(sourceID: sourceID)
            } label: { Label("Read source", systemImage: "doc.text") }
            if let pair = comparison(in: local) {
                NavigationLink {
                    MaterialDetail(items: [pair.0, pair.1])
                } label: {
                    Label {
                        VStack(alignment: .leading) {
                            Text("Compare")
                            Text(pair.0.text("title") + " · " + pair.1.text("title"))
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "rectangle.split.2x1") }
                }
            }
        }
        if !items.isEmpty {
            Section {
                MaterialGuideRows(items: items)
            } header: {
                Text(sourceName.isEmpty || first != nil ? "Study guide" : sourceName)
                    .textCase(nil)
            }
        }
    }

    private func comparison(in materials: [CloudJSON]) -> (CloudJSON, CloudJSON)? {
        let safe = materials.filter { $0.value("canDiscuss").flag && $0.text("issue").isEmpty }
        let byID = Dictionary(grouping: safe, by: \.cloudID)
        for item in safe {
            for link in item.value("links").array where link.text("relation") == "compares" {
                if let other = byID[link.text("targetID")]?.first, other.cloudID != item.cloudID {
                    return (item, other)
                }
            }
        }
        return nil
    }
}

/// Keep each source in reading order. A heading can recur later in the
/// document, so combine adjacent sections only and anchor them by item ID.
private struct ReadingSection: Identifiable {
    let id: String
    let heading: String
    var items: [CloudJSON]

    static func sections(_ items: [CloudJSON]) -> [ReadingSection] {
        var result: [ReadingSection] = []
        for item in items {
            let collection = item.text("collection")
            let heading = collection.isEmpty ? item.materialLocation : collection
            if let last = result.indices.last, result[last].heading == heading, result[last].items.count < 12 {
                result[last].items.append(item)
            } else {
                result.append(.init(id: item.cloudID, heading: heading, items: [item]))
            }
        }
        return result
    }
}

struct MaterialGuideRows: View {
    let items: [CloudJSON]
    var intent = "study"
    var topicID: UUID?

    var body: some View {
        let visible = items.groupedMaterials
        if visible.count <= 12 {
            MaterialRows(items: visible, topicID: topicID, intent: intent)
        } else {
            ForEach(ReadingSection.sections(visible)) { section in
                if section.items.count == 1 {
                    MaterialRows(items: section.items, topicID: topicID, intent: intent)
                } else {
                    DisclosureGroup {
                        MaterialRows(items: section.items, topicID: topicID, intent: intent)
                    } label: {
                        VStack(alignment: .leading) {
                            let titles = section.items.map { $0.text("title") }
                            let name = section.heading.isEmpty ? (titles.first ?? "") : section.heading
                            Text("\(name) · \(titles.count)").foregroundStyle(.primary)
                            let preview = titles.filter { $0 != name }.prefix(2).joined(separator: " · ")
                            if !preview.isEmpty {
                                Text(preview).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                }
            }
        }
    }
}

struct MaterialGuideResults: View {
    let items: [CloudJSON]
    let intent: String
    let topicID: UUID?
    let browsing: Bool
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let groups = Dictionary(grouping: items, by: \.guideSource)
        let sources = library.sources.filter { groups[$0.cloudID] != nil }
            .sorted { $0.text("createdAt") > $1.text("createdAt") }
        if browsing && intent == "study", sources.count == 1, let source = sources.first {
            SourceStudyGuide(sourceID: source.cloudID, items: groups[source.cloudID] ?? [], sourceName: source.text("title"))
        } else if browsing && sources.count > 1 {
            Section("By source") {
                ForEach(sources, id: \.cloudID) { source in
                    let rows = groups[source.cloudID] ?? []
                    NavigationLink {
                        MaterialBrowser(initialSource: source.cloudID, intent: intent)
                    } label: {
                        Label {
                            VStack(alignment: .leading) {
                                Text(source.text("title"))
                                Text(rows.guidePreview)
                                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                            }
                        } icon: { Image(systemName: "doc.text") }
                    }
                }
            }
        } else {
            ForEach(sources, id: \.cloudID) { source in
                Section {
                    MaterialGuideRows(items: groups[source.cloudID] ?? [], intent: intent, topicID: topicID)
                } header: { Text(source.text("title")).textCase(nil) }
            }
        }
        // Some authored resources have no primary document.
        let known = Set(sources.map(\.cloudID))
        let others = items.filter { !known.contains($0.guideSource) }
        if !others.isEmpty {
            Section("Materials") { MaterialGuideRows(items: others, intent: intent, topicID: topicID) }
        }
    }
}
