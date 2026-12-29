import SwiftUI

extension CloudJSON {
    var readingName: String {
        let title = text("title")
        guard let pages = PDFReadingPages(value("readingPages")) else { return title }
        return title + " · " + pages.label
    }

    var materialPages: [Int] {
        Set(value("pages").array.map(\.int).filter { $0 > 0 }).sorted()
    }

    var materialLocation: String {
        ReviewReading.pageLabel(materialPages)
    }

    var guideSource: String { materialSources.first ?? "" }
}

extension Array where Element == CloudJSON {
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
    /// near the start of the newest usable source. An exercise near the
    /// end of a long course is rarely a good first lesson.
    var suggestedReading: CloudJSON? {
        let eligible = filter {
            TutorReading($0) != nil && $0.text("issue").isEmpty && $0.value("reference").text("kind") != "original"
        }
        guard let source = eligible.last?.guideSource else { return nil }
        let local = eligible.filter { $0.guideSource == source }
        let choices = local.prefix(local.count > 12 ? 4 : local.count)
        return choices.first { $0.value("task") != .null }
            ?? choices.first { ["question", "assignment"].contains($0.text("role")) }
            ?? choices.first { $0.text("role") == "example" }
            ?? choices.first { ["reading", "account"].contains($0.text("role")) }
            ?? choices.first
    }
}

struct SourceLessons: View {
    let items: [CloudJSON]
    let suggestion: CloudJSON?
    var sourceName: String = ""

    var body: some View {
        let skills = TutorSkill.choices(items)
        if suggestion != nil || !skills.isEmpty {
            Section {
                if let suggestion {
                    ReadingTutorLink(item: suggestion, suggested: true)
                        .accessibilityHint("Opens Tutor setup for this selection.")
                }
                if !skills.isEmpty {
                    NavigationLink {
                        SourceSkills(skills: skills, sourceName: sourceName)
                    } label: {
                        StudyLabel("Check a skill · \(skills.count)", "Tutor can use a different example.", icon: "scope")
                    }
                }
            } header: {
                Text(sourceName.isEmpty ? "Learn with Tutor" : "Learn with Tutor · " + sourceName)
                    .textCase(nil)
            }
        }
    }
}

private struct SourceSkills: View {
    let skills: [TutorSkill]
    let sourceName: String
    @State private var search = ""

    var body: some View {
        let visible = search.trimmed.isEmpty ? skills : skills.filter { $0.title.localizedStandardContains(search.trimmed) }
        List(visible) { skill in TutorSkillLink(skill: skill) }
            .overlay {
                if visible.isEmpty { ContentUnavailableView.search(text: search) }
            }
            .modifier(ImportReadingWidth())
            .navigationTitle("Check a skill")
            .navigationSubtitle(sourceName)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "Search skills")
            .modifier(ReadingTutorHost())
    }
}

struct MaterialSkills: View {
    let items: [CloudJSON]

    var body: some View {
        let skills = TutorSkill.choices(items)
        if !skills.isEmpty {
            Section("Check a skill with Tutor") {
                ForEach(skills) { skill in TutorSkillLink(skill: skill) }
            }
        }
    }
}

/// The same source and starting point are available immediately after Save
/// and when returning through the browser. Include references to this source
/// in the list, but only suggest a lesson based on this source itself.
struct SourceStudyGuide: View {
    @Environment(CloudLibraryStore.self) private var library
    let sourceID: String
    let items: [CloudJSON]
    var sourceName = ""

    var suggestLesson = true

    var body: some View {
        let local = items.filter { $0.guideSource == sourceID }
        let source = library.sources.first { $0.cloudID == sourceID }
        let pages = source.flatMap { PDFReadingPages($0.value("readingPages")) }
        let suggestion = suggestLesson ? local.suggestedReading : nil
        if suggestLesson {
            SourceLessons(items: local, suggestion: suggestion, sourceName: pages?.label ?? sourceName)
        }
        if !local.isEmpty {
            Section {
                MaterialGuideRows(items: local)
            } header: {
                let title = sourceName.isEmpty || suggestLesson ? "Study guide" : sourceName
                Text(suggestion == nil && pages != nil ? title + " · " + (pages?.label ?? "") : title).textCase(nil)
                if suggestLesson && suggestion == nil && local.contains(where: { !$0.text("issue").isEmpty }) {
                    Text("Open a section to check the flagged details against the original or discuss them with Tutor.")
                        .textCase(nil).font(.subheadline)
                }
            }
        }
        let linked = items.filter { $0.guideSource != sourceID }
        if !linked.isEmpty {
            let names = Dictionary(library.sources.map { ($0.cloudID, $0.readingName) },
                                   uniquingKeysWith: { first, _ in first })
            Section("Other readings that use this file") {
                MaterialRows(items: linked, sourceNames: names)
            }
        }
        Section {
            NavigationLink {
                CloudSourcePassagesView(sourceID: sourceID)
            } label: { Label("View original source", systemImage: "doc.text") }
            if let source, let pages, !pages.whole, source.text("status") == "ready", !source.value("archived").flag {
                NavigationLink {
                    MorePDFPages(source: source, current: pages)
                } label: { Label("Study more pages", systemImage: "doc.badge.plus") }
            }
        }
    }
}

/// Keep each source in reading order. A heading can recur later in the
/// document, so combine adjacent sections only and anchor them by item ID.
private struct ReadingSection: Identifiable {
    let id: String
    let heading: String
    var items: [CloudJSON]

    static func sections(_ items: [CloudJSON], chapters: Bool = false) -> [ReadingSection] {
        var result: [ReadingSection] = []
        for item in items {
            let collection = item.text("collection")
            let path = collection.components(separatedBy: " › ")
            let heading = chapters && path.count > 1 ? path[0] : collection.isEmpty ? item.materialLocation : collection
            // A long module still has one place in the outline. Only use
            // arbitrary batches for text with no headings or page numbers.
            if let last = result.indices.last, result[last].heading == heading,
               result[last].items.first?.guideSource == item.guideSource,
               chapters || !heading.isEmpty || result[last].items.count < 12 {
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
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let visible = items
        if visible.count <= 12 {
            MaterialRows(items: visible, topicID: topicID, intent: intent)
        } else {
            let chapters = ReadingSection.sections(visible, chapters: true)
            if chapters.count > 1 && visible.contains(where: { $0.text("collection").contains(" › ") }) {
                ForEach(chapters) { chapter in
                    if chapter.items.count == 1 {
                        MaterialRows(items: chapter.items, topicID: topicID, intent: intent)
                    } else {
                        DisclosureGroup {
                            modules(chapter.items, prefix: chapter.heading + " › ")
                        } label: {
                            outline(chapter.heading, items: chapter.items)
                        }
                    }
                }
            } else {
                modules(visible)
            }
        }
    }

    private func modules(_ rows: [CloudJSON], prefix: String = "") -> some View {
        ForEach(ReadingSection.sections(rows)) { section in
            if section.items.count == 1 {
                MaterialRows(items: section.items, topicID: topicID, intent: intent)
            } else {
                DisclosureGroup {
                    MaterialRows(items: section.items, topicID: topicID, intent: intent)
                } label: {
                    let title = section.heading
                    outline(title.hasPrefix(prefix) ? String(title.dropFirst(prefix.count)) : title, items: section.items)
                }
            }
        }
    }

    private func outline(_ title: String, items: [CloudJSON]) -> some View {
        let titles = items.map { $0.text("title") }
        let name = title.isEmpty ? (titles.first ?? "") : title
        let examples = titles.filter { $0 != name }.prefix(2).joined(separator: " · ")
        let location = ReviewReading.pageLabel(Set(items.flatMap(\.materialPages)).sorted())
        let detail = ["\(items.count) sections", location == name ? "" : location].filter { !$0.isEmpty }
        return VStack(alignment: .leading, spacing: 4) {
            Text(name).font(.headline)
            if !examples.isEmpty {
                Text(examples).font(.subheadline)
                    .lineLimit(size.isAccessibilitySize ? nil : 2)
            }
            Text(detail.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
        }
        .padding(.vertical, 2)
    }
}

/// Only group readings from identical originals. Every row still opens
/// a distinct source ID, with its own approvals and corrections.
struct StudyGuideLinks<Link: View>: View {
    let sources: [CloudJSON]
    let groups: [String: [CloudJSON]]
    @ViewBuilder let link: (CloudJSON, StudyGuideLabel) -> Link

    private struct Original: Hashable {
        let name: String
        let key: String

        init(_ source: CloudJSON) {
            name = source.text("title")
            let digest = source.text("digest")
            key = digest.isEmpty ? source.cloudID : source.text("kind") + "/" + digest
        }
    }

    var body: some View {
        let ordered = sources.sorted { $0.text("createdAt") > $1.text("createdAt") }
        let readings = Dictionary(grouping: ordered, by: Original.init)
        let singles = ordered.filter { readings[Original($0)]?.count == 1 }
        let multiple = ordered.filter { source in
            let batch = readings[Original(source)] ?? []
            return batch.count > 1 && batch.first?.cloudID == source.cloudID
        }
        ForEach(multiple, id: \.cloudID) { original in
            Section {
                let batch = readings[Original(original)] ?? []
                let counts = Dictionary(grouping: batch, by: \.readingName)
                ForEach(batch, id: \.cloudID) { source in
                    let pages = PDFReadingPages(source.value("readingPages"))
                    let title = pages?.label ?? (source.text("kind") == "pdf" ? "Full PDF" : "Full reading")
                    let repeated = (counts[source.readingName]?.count ?? 1) > 1
                    let date = CloudDates.date(source.text("createdAt"))
                    link(source, StudyGuideLabel(title: title, detail: repeated ? date?.formatted(date: .abbreviated, time: .shortened) : nil,
                                                 items: groups[source.cloudID] ?? []))
                }
            } header: { Text(original.text("title")).textCase(nil) }
        }
        if !singles.isEmpty {
            Section("By source") {
                ForEach(singles, id: \.cloudID) { source in
                    link(source, StudyGuideLabel(title: source.text("title"),
                                                 detail: PDFReadingPages(source.value("readingPages"))?.label,
                                                 items: groups[source.cloudID] ?? []))
                }
            }
        }
    }
}

struct StudyGuideLabel: View {
    let title: String
    let detail: String?
    let items: [CloudJSON]

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
                Text(items.guidePreview)
                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
        } icon: { Image(systemName: "doc.text") }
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
            SourceStudyGuide(sourceID: source.cloudID, items: groups[source.cloudID] ?? [],
                             sourceName: source.text("title"), suggestLesson: false)
        } else if browsing && sources.count > 1 {
            StudyGuideLinks(sources: sources, groups: groups) { source, label in
                NavigationLink {
                    MaterialBrowser(initialSource: source.cloudID, intent: intent)
                } label: { label }
            }
        } else {
            ForEach(sources, id: \.cloudID) { source in
                Section {
                    MaterialGuideRows(items: groups[source.cloudID] ?? [], intent: intent, topicID: topicID)
                } header: { Text(source.readingName).textCase(nil) }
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
