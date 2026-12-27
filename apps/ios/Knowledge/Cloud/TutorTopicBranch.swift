import SwiftUI

struct TutorTopicChoices {
    let index: CloudConceptIndex
    let focus: TutorStartDraft.Focus
    let select: (TutorStartDraft.Focus) -> Void

    func option(title: String, path: String? = nil, target: TutorStartDraft.Focus) -> some View {
        let topic = target.topicID != nil
        let selected = target.conceptID.map { focus.conceptID == $0 } ?? (focus == target)
        return Button {
            select(target)
        } label: {
            HStack {
                if topic { Image(systemName: "folder").foregroundStyle(Color.secondary).accessibilityHidden(true) }
                VStack(alignment: .leading) {
                    Text(title).foregroundStyle(Color.primary)
                    if let path, !path.isEmpty {
                        Text(path).font(.subheadline).foregroundStyle(Color.primary.opacity(0.68))
                    }
                }
                Spacer(minLength: 4)
                TutorTopicIndicator(selected: selected)
            }
            .multilineTextAlignment(.leading)
            .contentShape(.rect)
        }
        .accessibilityLabel(topic ? "\(title), topic" : title)
        .accessibilityValue(path ?? "")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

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
    var depth = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var name: String { node.topic.name }
    private var whole: TutorStartDraft.Focus { .init(topicID: node.id) }
    private var open: Bool { expansion.contains(node.id) }
    private var selected: Bool { choices.focus == whole }
    private var choosingStart: Bool { !selected && choices.focus.topicID == node.id }
    private var markTopic: Bool { selected || (choosingStart && !open) }
    private var countLabel: String { node.conceptCount == 1 ? "1 concept" : "\(node.conceptCount) concepts" }
    private var browseValue: String {
        guard choosingStart, let id = choices.focus.conceptID, let concept = choices.index.byID[id] else { return countLabel }
        return "\(countLabel), starting with \(concept.concept.title)"
    }

    var body: some View {
        let inset = CGFloat(min(depth, 4)) * (typeSize >= .xxLarge ? 10 : 20)
        HStack(spacing: 8) {
            if node.conceptCount > 0 {
                Button { choices.select(whole) } label: { title }
                    .accessibilityLabel(choosingStart ? "Let Tutor choose where to start in \(name)" : "Select \(name)")
                    .accessibilityValue(countLabel)
                    .accessibilityAddTraits(selected ? .isSelected : [])
            }
            Button {
                withAnimation(reduceMotion ? nil : .default) {
                    expansion.setExpanded(!open, for: node.id, in: choices.index.hierarchy)
                }
            } label: {
                HStack {
                    if node.conceptCount == 0 { title }
                    TutorTopicIndicator(selected: markTopic, count: node.conceptCount)
                        .font(typeSize.isAccessibilitySize ? .caption : .body)
                    Image(systemName: open ? "chevron.down" : "chevron.forward")
                        .font(.footnote.weight(.semibold))
                        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                }
                .foregroundStyle(Color.primary.opacity(0.68))
                .frame(minWidth: 44, minHeight: 44, maxHeight: .infinity, alignment: .trailing)
                .contentShape(.rect)
            }
            .accessibilityLabel(open ? "Collapse \(name)" : "Expand \(name)")
            .accessibilityValue(browseValue)
            .accessibilityHint("Browse without changing your selection.")
        }
        .buttonStyle(.plain)
        .padding(.leading, inset)
        .listRowInsets(.vertical, 4)
        if open {
            ForEach(node.children) { child in
                TutorTopicBranch(node: child, choices: choices, expansion: $expansion, depth: depth + 1)
            }
            choices.concepts(node.conceptIDs).padding(.leading, inset + 32)
            if node.conceptCount == 0 {
                Text("No concepts yet").foregroundStyle(.secondary).padding(.leading, inset + 32)
            }
        }
    }

    private var title: some View {
        HStack(spacing: 10) {
            Image(systemName: "folder")
                .foregroundStyle(Color.secondary)
                .font(.body)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .frame(minWidth: 22)
            VStack(alignment: .leading) {
                Text(name).foregroundStyle(Color.primary)
                if choosingStart {
                    Text("\(Image(systemName: "arrow.uturn.backward")) Let Tutor choose")
                        .font(.subheadline)
                        .foregroundStyle(Color.primary.opacity(0.68))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(.rect)
    }
}

/// Keep the same space for the count and checkmark, even for long counts.
private struct TutorTopicIndicator: View {
    let selected: Bool
    var count: Int?

    var body: some View {
        ZStack {
            if let count {
                Text(count.formatted())
                    .monospacedDigit()
                    .foregroundStyle(Color.primary.opacity(0.68))
                    .opacity(selected ? 0 : 1)
            }
            Image(systemName: "checkmark")
                .fontWeight(.semibold)
                .foregroundStyle(.tint)
                .opacity(selected ? 1 : 0)
        }
        .fixedSize()
        .accessibilityHidden(true)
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

    var body: some View {
        switch item {
        case .concept(let id):
            if let row = choices.index.byID[id] {
                let selected = choices.focus.conceptID == id
                let startsHere = selected && choices.focus.topicID != nil
                let detail: String? = startsHere ? (showPath ? "\(row.path) · Starting point" : "Starting point")
                    : (showPath || selected ? row.path : nil)
                choices.option(title: row.concept.title, path: detail, target: .init(conceptID: id))
            }
        case .topic(let topic, let parent):
            choices.option(title: topic.name, path: parent, target: .init(topicID: topic.id))
        }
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
