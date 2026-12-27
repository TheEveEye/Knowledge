import SwiftUI

struct TutorTopicChoices {
    let index: CloudConceptIndex
    let focus: TutorStartDraft.Focus
    let select: (TutorStartDraft.Focus) -> Void

    // The hierarchy already stores direct members in library order. Look up
    // visible rows by ID instead of filtering the entire subject per folder.
    func concepts(_ ids: [UUID]) -> some View {
        ForEach(ids, id: \.self) { id in
            TutorTopicOption(item: .concept(id), choices: self, showPath: false)
                .id(id)
        }
    }
}

/// Keep manually opened folders when the selected recommendation changes.
struct TutorTopicExpansion {
    private var manual: Set<UUID> = []
    private var automatic: Set<UUID> = []

    func contains(_ id: UUID) -> Bool { manual.contains(id) || automatic.contains(id) }

    mutating func setExpanded(_ open: Bool, for id: UUID, in hierarchy: TopicLibraryIndex) {
        if open {
            manual.formUnion(Self.path(to: id, in: hierarchy))
        } else {
            manual.remove(id)
            automatic.remove(id)
        }
    }

    mutating func reveal(_ focus: TutorStartDraft.Focus, in hierarchy: TopicLibraryIndex) {
        if let id = focus.conceptID, hierarchy.unsortedIDs.contains(id) {
            automatic = []
            return
        }
        let topic = focus.conceptID.flatMap { hierarchy.placements[$0]?.topicID } ?? focus.topicID
        automatic = Self.path(to: topic, in: hierarchy)
    }

    private static func path(to topic: UUID?, in hierarchy: TopicLibraryIndex) -> Set<UUID> {
        var result: Set<UUID> = []
        var cursor = topic
        while let id = cursor, result.insert(id).inserted {
            cursor = hierarchy.topics.first { $0.id == id }?.parentTopicID
        }
        return result
    }
}

struct TutorTopicBranch: View {
    let node: TopicLibraryNode
    let choices: TutorTopicChoices
    @Binding var expansion: TutorTopicExpansion
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize

    private var expanded: Binding<Bool> {
        Binding {
            expansion.contains(node.id)
        } set: { open in
            expansion.setExpanded(open, for: node.id, in: choices.index.hierarchy)
        }
    }

    var body: some View {
        let count = node.conceptCount
        let proficiency = library.displayProficiency(node.id, topic: true)
        let target = TutorStartDraft.Focus(topicID: node.id)
        let selected = choices.focus == target
        let currentTopic = choices.focus.topicID == node.id
        let choosingStart = currentTopic && !selected
        DisclosureGroup(isExpanded: expanded) {
            if count > 0 {
                Button {
                    choices.select(target)
                } label: {
                    Label {
                        Text(selected ? "Topic selected" : choosingStart ? "Let Tutor choose" : "Study this topic")
                            .foregroundStyle(Color.primary)
                            .multilineTextAlignment(.leading)
                    } icon: {
                        Image(systemName: selected ? "checkmark" : "graduationcap")
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .labelStyle(.titleAndIcon)
                .accessibilityLabel(choosingStart
                                    ? "Let Tutor choose where to start in \(node.topic.name)"
                                    : "Study \(node.topic.name)")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
            ForEach(node.children) { child in
                TutorTopicBranch(node: child, choices: choices, expansion: $expansion)
            }
            choices.concepts(node.conceptIDs)
            if count == 0 { Text("No concepts yet").foregroundStyle(.secondary) }
        } label: {
            let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
            layout {
                Label { Text(node.topic.name).foregroundStyle(Color.primary) } icon: { Image(systemName: "folder") }
                if !typeSize.isAccessibilitySize { Spacer(minLength: 4) }
                HStack {
                    ProficiencyRowLabel(proficiency: proficiency)
                    Text(count.formatted()).foregroundStyle(.secondary).monospacedDigit()
                    if currentTopic && !expansion.contains(node.id) {
                        Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true)
                    }
                }
                .fixedSize(horizontal: true, vertical: false)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(count == 1 ? "\(node.topic.name), 1 concept" : "\(node.topic.name), \(count) concepts")
        }
        .listRowBackground(ProficiencyRowBackground(value: proficiency.value))
        .accessibilityValue(proficiency.accessibilityValue)
        .accessibilityAddTraits(currentTopic ? .isSelected : [])
    }
}

private enum TutorTopicItem: Identifiable {
    case concept(UUID)
    case topic(TopicRecord, parent: String?)

    var id: UUID {
        switch self {
        case .concept(let id): id
        case .topic(let topic, _): topic.id
        }
    }
}

private struct TutorTopicOption: View {
    let item: TutorTopicItem
    let choices: TutorTopicChoices
    let showPath: Bool
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        switch item {
        case .concept(let id):
            if let row = choices.index.byID[id] {
                let selected = choices.focus.conceptID == id
                let startsHere = selected && choices.focus.topicID != nil
                let detail: String? = startsHere ? (showPath ? "\(row.path) · Starting point" : "Starting point")
                    : (showPath || selected ? row.path : nil)
                option(title: row.concept.title, path: detail, target: .init(conceptID: id))
            }
        case .topic(let topic, let parent):
            option(title: topic.name, path: parent, target: .init(topicID: topic.id))
        }
    }

    private func option(title: String, path: String?, target: TutorStartDraft.Focus) -> some View {
        let topic = target.topicID != nil
        let selected = topic ? choices.focus == target : choices.focus.conceptID == item.id
        let proficiency = library.displayProficiency(item.id, topic: topic)
        return Button {
            choices.select(target)
        } label: {
            HStack {
                if topic { Image(systemName: "folder").foregroundStyle(.tint).accessibilityHidden(true) }
                VStack(alignment: .leading) {
                    Text(title).foregroundStyle(Color.primary)
                    if let path, !path.isEmpty { Text(path).font(.subheadline).foregroundStyle(Color.secondary) }
                }
                Spacer()
                ProficiencyRowLabel(proficiency: proficiency)
                if selected { Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true) }
            }
            .contentShape(.rect)
        }
        .listRowBackground(ProficiencyRowBackground(value: proficiency.value))
        .accessibilityLabel(topic ? "\(title), topic" : title)
        .accessibilityValue([path, proficiency.accessibilityValue].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct TutorTopicResults: View {
    let query: String
    let choices: TutorTopicChoices

    var body: some View {
        // The subject already owns an indexed snapshot. Derive rows
        // from it without feeding a second state change into this List.
        let matches = results()
        Section {
            if matches.isEmpty { ContentUnavailableView.search(text: query) }
            ForEach(matches) { item in
                TutorTopicOption(item: item, choices: choices, showPath: true)
            }
        }
    }

    private func results() -> [TutorTopicItem] {
        let concepts = choices.index.matching(query)
        let direct = concepts.prefix { row in
            let name = row.concept.title
            return name.localizedStandardRange(of: query) == name.startIndex..<name.endIndex
        }
        var exact: [TutorTopicItem] = []
        var partial: [TutorTopicItem] = []
        func visit(_ nodes: [TopicLibraryNode], parent: String?) {
            for node in nodes {
                let name = node.topic.name
                if let range = name.localizedStandardRange(of: query), node.conceptCount > 0 {
                    let hit = TutorTopicItem.topic(node.topic, parent: parent)
                    if range == name.startIndex..<name.endIndex { exact.append(hit) }
                    else { partial.append(hit) }
                }
                if !node.children.isEmpty {
                    visit(node.children, parent: parent.map { $0 + " › " + name } ?? name)
                }
            }
        }
        visit(choices.index.hierarchy.roots, parent: nil)

        // Keep exact concept titles above even a matching parent folder,
        // preserving the subject index's title, prefix and alias ranking.
        var results = direct.map { TutorTopicItem.concept($0.id) }
        results.append(contentsOf: exact)
        results.append(contentsOf: partial)
        results.append(contentsOf: concepts.dropFirst(direct.count).map { TutorTopicItem.concept($0.id) })
        return results
    }
}
