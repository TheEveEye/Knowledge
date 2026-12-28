import SwiftUI

struct MaterialReviewSelection: Identifiable {
    let item: CloudJSON
    let version: Int
    var id: String { item.cloudID }
}

struct MaterialReviewSection: View {
    let items: [CloudJSON]
    let query: String
    let select: (CloudJSON) -> Void

    @State private var expanded = Set<String>()

    private struct Group: Identifiable {
        let id: String
        let title: String
        var rows: [CloudJSON]
    }

    private func groups(_ matches: [CloudJSON]) -> [Group] {
        var result: [Group] = []
        for m in matches {
            let page = m.value("parts").array.first?.value("page").int ?? 0
            let name = m.text("collection")
            let title = page > 0 ? "Page \(page)" : name.isEmpty ? "Notes" : name
            if let last = result.indices.last, result[last].title == title, result[last].rows.count < 24 {
                result[last].rows.append(m)
            } else {
                result.append(Group(id: m.cloudID, title: title, rows: [m]))
            }
        }
        return result
    }

    static func matches(_ m: CloudJSON, query: String) -> Bool {
        query.trimmed.isEmpty || [m.text("title"), m.text("author"), m.text("collection")].contains { $0.localizedStandardContains(query) } ||
            m.value("parts").array.contains { $0.text("text").localizedStandardContains(query) || $0.text("correction").localizedStandardContains(query) }
    }

    var body: some View {
        let matches = items.filter { Self.matches($0, query: query) }
        let included = matches.filter { $0.value("selected").flag }
        let issues = included.filter { $0.value("issue").string != nil }
        let clear = included.filter { $0.value("issue").string == nil }
        let excluded = matches.filter { !$0.value("selected").flag }
        if !matches.isEmpty {
            Section("Materials · \(included.count) of \(matches.count) included") {
                if !issues.isEmpty {
                    DisclosureGroup("Check against the original (\(issues.count))") {
                        if issues.count > 8 && query.trimmed.isEmpty {
                            ForEach(groups(issues)) { group in
                                DisclosureGroup("\(group.title) (\(group.rows.count))") { rows(group.rows) }
                            }
                        } else { rows(issues) }
                    }
                }
                let sections = groups(clear)
                ForEach(sections) { group in
                    if matches.count <= 5 || group.rows.count == 1 || !query.trimmed.isEmpty {
                        rows(group.rows)
                    } else {
                        DisclosureGroup(isExpanded: Binding(get: { expanded.contains(group.id) }, set: {
                            if $0 { expanded.insert(group.id) } else { expanded.remove(group.id) }
                        })) {
                            rows(group.rows)
                        } label: {
                            VStack(alignment: .leading) {
                                LabeledContent(group.title, value: "\(group.rows.count)")
                                Text(group.rows.prefix(2).map { $0.text("title") }.joined(separator: " · "))
                                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                }
                if !excluded.isEmpty {
                    DisclosureGroup("Excluded (\(excluded.count))") {
                        if excluded.count > 8 && query.trimmed.isEmpty {
                            ForEach(groups(excluded)) { group in
                                DisclosureGroup("\(group.title) (\(group.rows.count))") { rows(group.rows) }
                            }
                        } else { rows(excluded) }
                    }
                }
            }
        }
    }

    private func rows(_ entries: [CloudJSON]) -> some View {
        ForEach(entries, id: \.cloudID) { m in
            Button { select(m) } label: {
                HStack {
                    MaterialLabel(item: m)
                    Spacer()
                    Image(systemName: m.value("selected").flag ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(m.value("selected").flag ? Color.accentColor : Color.secondary)
                        .accessibilityLabel(m.value("selected").flag ? "Included" : "Excluded")
                }
                .contentShape(.rect)
            }.buttonStyle(.plain)
        }
    }
}

struct MaterialEditor: View {
    let item: CloudJSON
    let parts: [CloudJSON]
    let editor: CloudImportEditor?
    let candidates: [CloudJSON]
    let done: () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var version: Int
    @State private var title: String
    @State private var author: String
    @State private var role: String
    @State private var included: Bool
    @State private var links: [CloudJSON]
    @State private var confirmed = false
    @State private var join = ""
    @State private var split = ""
    @State private var corrections: [String: String] = [:]
    @State private var labelChoices: [String: Bool] = [:]
    @State private var saving = false
    @State private var error: String?
    @State private var linkQuery = ""
    @State private var relation = "related"
    @State private var conceptRelation = "illustrates"
    @State private var claimRelation = "supports"
    @State private var skills: [CloudJSON] = []

    init(item: CloudJSON, parts: [CloudJSON], version: Int, editor: CloudImportEditor? = nil,
         candidates: [CloudJSON] = [], done: @escaping () -> Void) {
        self.item = item
        self.parts = parts
        self.editor = editor
        self.candidates = candidates
        self.done = done
        _version = State(initialValue: version)
        _title = State(initialValue: item.text("title"))
        _author = State(initialValue: item.text("author"))
        _role = State(initialValue: item.text("role"))
        _included = State(initialValue: item.value("selected").flag)
        _links = State(initialValue: item.value("links").array)
    }

    private var topics: [TopicRecord] {
        guard let editor, let row = library.drafts.first(where: { $0.cloudID == editor.importID }) else {
            return library.conceptIndex.hierarchy.topics
        }
        return ImportReviewSource(saved: row.value("draft"), entries: library.entries).topics.values.sorted { $0.name < $1.name }
    }

    private var proposed: [CloudJSON] {
        guard let editor, let row = library.drafts.first(where: { $0.cloudID == editor.importID }) else { return [] }
        return row.value("draft").value("entries").array.filter { $0.value("selected").flag }.map { $0.value("record") }
    }

    private func candidate(_ id: String, _ text: String, near: Bool = false) -> Bool {
        if !linkQuery.trimmed.isEmpty { return text.localizedStandardContains(linkQuery.trimmed) }
        return near || links.contains { $0.text("targetID") == id }
    }

    @ViewBuilder private func diagramLabels(for part: CloudJSON) -> some View {
        if library.supportsRegroup, editor != nil, included, part.value("reading").text("role") == "figure" {
            let options = candidates.filter { candidate in
                candidate.cloudID == item.cloudID ||
                    (!candidate.value("selected").flag && candidate.value("protectedFields").array.isEmpty)
            }.flatMap { candidate in
                candidate.value("parts").array.filter {
                    $0.text("sourceID") == part.text("sourceID") &&
                    $0.value("reading").text("parentID") == part.text("segmentID") &&
                    ($0.value("labelOption").flag || candidate.cloudID == item.cloudID && $0.value("label").flag)
                }
            }
            if !options.isEmpty {
                DisclosureGroup("Use as diagram labels (\(options.count))") {
                    ForEach(options, id: \.self) { label in
                        let id = label.text("segmentID")
                        let shown = parts.contains(label) && label.value("label").flag
                        Toggle(label.text("text"), isOn: Binding(get: { labelChoices[id] ?? shown }, set: {
                            labelChoices[id] = $0 == shown ? nil : $0
                        }))
                    }
                }
            }
        }
    }

    private var connections: some View {
        let ideas = proposed.filter { $0.text("kind") == "concept" && candidate($0.cloudID, $0.value("fields").text("name")) }
        let concepts = library.conceptIndex.concepts.filter { candidate($0.id.uuidString.lowercased(), $0.title) }
        let claims = library.entries.filter { !$0.isRetired && $0.kind == "fact" && candidate($0.id.uuidString.lowercased(), $0.title) }
        let newClaims = proposed.filter { $0.text("kind") == "fact" && candidate($0.cloudID, $0.value("fields").text("statement")) }
        let chosenTopics = topics.filter { candidate($0.id.uuidString.lowercased(), $0.name, near: topics.count <= 5) }
        let known = Set(candidates.map(\.cloudID))
        let others = (candidates + library.subjectMaterials.filter { !known.contains($0.cloudID) && $0.value("editable").flag })
            .filter { $0.cloudID != item.cloudID && ($0.value("selected").flag || $0.value("editable").flag) &&
                $0.text("role") != "notice" && candidate($0.cloudID, $0.text("title"),
                near: !item.text("collection").isEmpty && $0.text("collection") == item.text("collection") &&
                    abs($0.value("order").int - item.value("order").int) < 4) }
        let objectives = skills.filter { candidate($0.cloudID, $0.text("title")) }
        return List {
            if !chosenTopics.isEmpty {
                Section("Topics") {
                    ForEach(chosenTopics) { t in linkToggle(t.name, "topic", t.id.uuidString.lowercased()) }
                }
            }
            if !concepts.isEmpty || !ideas.isEmpty {
                Section("Concepts") {
                    Picker("Relationship", selection: $conceptRelation) {
                        Text("Illustrates").tag("illustrates")
                        Text("Requires").tag("requires")
                    }
                    ForEach(concepts) { c in linkToggle(c.title, conceptRelation, c.id.uuidString.lowercased()) }
                    ForEach(ideas, id: \.cloudID) { c in linkToggle(c.value("fields").text("name"), conceptRelation, c.cloudID) }
                }
            }
            if !claims.isEmpty || !newClaims.isEmpty {
                Section("Claims") {
                    Picker("Relationship", selection: $claimRelation) {
                        Text("Supports").tag("supports")
                        Text("Disputes").tag("disputes")
                    }
                    ForEach(claims) { c in linkToggle(c.title, claimRelation, c.id.uuidString.lowercased()) }
                    ForEach(newClaims, id: \.cloudID) { c in linkToggle(c.value("fields").text("statement"), claimRelation, c.cloudID) }
                }
            }
            if ["question", "assignment"].contains(role), !objectives.isEmpty {
                Section("Skills assessed") {
                    ForEach(objectives, id: \.self) { skill in linkToggle(skill.text("title"), "assesses", skill.cloudID, skill.text("version")) }
                }
            }
            if !others.isEmpty {
                Section("Materials") {
                    Picker("Relationship", selection: $relation) {
                        Text("Related").tag("related")
                        Text("Uses as context").tag("uses")
                        Text("Continues").tag("continues")
                        Text("Compares").tag("compares")
                        Text("Possible match").tag("possibleMatch")
                    }
                    ForEach(others, id: \.cloudID) { m in linkToggle(m.text("title"), relation, m.cloudID) }
                }
            }
        }
        .navigationTitle("Links")
        .searchable(text: $linkQuery, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a topic, concept, claim or material")
        .overlay {
            if ideas.isEmpty && concepts.isEmpty && claims.isEmpty && newClaims.isEmpty && chosenTopics.isEmpty &&
               others.isEmpty && objectives.isEmpty {
                if linkQuery.trimmed.isEmpty {
                    ContentUnavailableView("No links yet", systemImage: "link")
                } else { ContentUnavailableView.search(text: linkQuery) }
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if editor != nil && item.value("priorVersion") == .null { Toggle("Include", isOn: $included) }
                    TextField("Title", text: $title, axis: .vertical).accessibilityLabel("Title")
                    TextField("Author", text: $author).accessibilityLabel("Author")
                    Picker("Kind", selection: $role) {
                        ForEach(["reading","account","reference","table","figure","example","question","assignment",
                                 "context","commentary","original","notice","hint","solution","rubric","work"], id: \.self) {
                            Text(materialKind($0)).tag($0)
                        }
                    }
                }
                if let issue = item.value("issue").string {
                    Section {
                        Text(issue)
                        Toggle("Checked against original", isOn: $confirmed)
                    }
                }
                ForEach(parts.filter { !$0.value("label").flag && $0.text("visibility") != "private" }, id: \.self) { part in
                    let segment = part.text("segmentID")
                    Section(partTitle(part)) {
                        if let concern = part.value("concern").string, concern != item.text("issue") {
                            Label(concern, systemImage: "exclamationmark.triangle").font(.callout)
                        }
                        Text(part.text("text")).textSelection(.enabled)
                        if let sourceID = UUID(uuidString: part.text("sourceID")),
                           let source = library.sources.first(where: { $0.cloudID == part.text("sourceID") }),
                           let page = part["page"], page.int > 0, !part.value("reading").value("region").array.isEmpty {
                            CloudSourceRegion(sourceID: sourceID, page: page.int, isPhoto: source.text("kind") == "images",
                                              segment: SourceSegment(part), controlsFirst: true)
                        }
                        NavigationLink {
                            CloudSourcePassagesView(sourceID: part.text("sourceID"), focus: segment, quote: part.text("text"))
                        } label: { Label("View original", systemImage: "doc.text") }
                        diagramLabels(for: part)
                        TextField("Corrected reading", text: Binding(get: { corrections[segment] ?? part.text("correction") },
                                                                    set: { corrections[segment] = $0 }), axis: .vertical)
                    }
                }
                let notes = parts.filter { $0.value("label").flag || $0.text("visibility") == "private" }
                if !notes.isEmpty {
                    Section {
                        DisclosureGroup("Edit labels and annotations (\(notes.count))") {
                            ForEach(notes, id: \.self) { note in
                                let segment = note.text("segmentID")
                                NavigationLink {
                                    CloudSourcePassagesView(sourceID: note.text("sourceID"), focus: segment, quote: note.text("text"))
                                } label: { Text(note.text("text")) }
                                TextField("Corrected reading", text: Binding(get: { corrections[segment] ?? note.text("correction") },
                                                                           set: { corrections[segment] = $0 }), axis: .vertical)
                            }
                        }
                    }
                }
                if editor != nil && item.value("priorVersion") == .null { boundaries }
                Section {
                    NavigationLink { connections } label: {
                        LabeledContent("Links", value: "\(links.count)")
                    }
                }
            }
            .navigationTitle(editor == nil ? "Edit material" : "Review material")
            .task(id: role) {
                guard ["question", "assignment"].contains(role), let subject = library.loadedSubjectID,
                      !library.conceptIndex.concepts.isEmpty, skills.isEmpty else { return }
                do {
                    let result = try await library.client.json("/api/v1/subjects/\(subject.uuidString)/objectives")
                    try Task.checkCancellation()
                    skills = result.value("objectives").array
                } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
            .navigationBarTitleDisplayMode(.inline)
            .disabled(saving)
            .interactiveDismissDisabled(saving)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Save", busyTitle: "Saving…", isBusy: saving, action: save)
                        .disabled(saving || title.trimmed.isEmpty)
                }
            }
            .errorAlert("Edit material", message: $error)
        }
    }

    private func partTitle(_ part: CloudJSON) -> String {
        let page = part.value("page").int
        let kind = materialKind(part.text("role"))
        return page > 0 ? "\(kind) · Page \(page)" : kind
    }

    @ViewBuilder private var boundaries: some View {
        let hasAnswer = parts.contains { $0.text("visibility") == "answer" || $0.text("visibility") == "hint" }
        let boundaries = parts.dropFirst().filter { $0.text("visibility") == "open" && !$0.value("label").flag }
        let following = candidates.lazy.filter {
            $0.value("priorVersion") == .null && $0.value("selected").flag &&
                $0.value("order").int > item.value("order").int &&
                !$0.value("parts").array.contains { $0.text("visibility") == "answer" || $0.text("visibility") == "hint" } &&
                $0.value("parts").array.first?.text("visibility") == "open" && $0.text("author") == author
        }.prefix(5)
        if !hasAnswer && (!boundaries.isEmpty || !following.isEmpty) {
            Section {
                if !boundaries.isEmpty && join.isEmpty {
                    Picker("Split before", selection: $split) {
                        Text("Keep together").tag("")
                        ForEach(boundaries, id: \.self) { Text(String($0.text("text").prefix(75))).tag($0.text("segmentID")) }
                    }
                }
                if !following.isEmpty && split.isEmpty {
                    Picker("Join continuation", selection: $join) {
                        Text("None").tag("")
                        ForEach(Array(following), id: \.cloudID) { Text($0.text("title")).tag($0.cloudID) }
                    }
                }
            }
        }
    }

    private func linkToggle(_ name: String, _ relation: String, _ target: String, _ revision: String? = nil) -> some View {
        let matches: (CloudJSON) -> Bool = { $0.text("relation") == relation && $0.text("targetID") == target && $0.value("targetVersion").string == revision }
        let inferred = links.contains { matches($0) && $0.text("origin") == "inferred" }
        return Toggle(isOn: Binding(get: { links.contains(where: matches) }, set: { enabled in
            links.removeAll(where: matches)
            if enabled {
                var link: [String: CloudJSON] = ["relation": .string(relation), "targetID": .string(target)]
                if let revision { link["targetVersion"] = .string(revision) }
                links.append(.object(link))
            }
        })) {
            Text(name)
            if inferred { Text("Suggested").font(.caption).foregroundStyle(.secondary) }
        }
    }

    private func save() {
        guard let subject = library.loadedSubjectID else { return }
        var values: [String: CloudJSON] = ["id": item.value("id")]
        if title != item.text("title") { values["title"] = .string(title) }
        if author != item.text("author") { values["author"] = .string(author) }
        if role != item.text("role") { values["role"] = .string(role) }
        if included != item.value("selected").flag { values["selected"] = .bool(included) }
        if links != item.value("links").array {
            values["links"] = .array(links.map { link in
                var fields = ["relation": link.value("relation"), "targetID": link.value("targetID")]
                if link.text("relation") == "assesses" { fields["targetVersion"] = link.value("targetVersion") }
                return .object(fields)
            })
        }
        if !join.isEmpty { values["join"] = .string(join) }
        if !split.isEmpty { values["splitAt"] = .string(split) }
        if confirmed { values["confirm"] = .bool(true) }
        if included && !labelChoices.isEmpty {
            values["labels"] = .array(candidates.flatMap { $0.value("parts").array }.compactMap { part in
                guard let choice = labelChoices[part.text("segmentID")] else { return nil }
                return .object(["segmentID": part.value("segmentID"), "include": .bool(choice)])
            })
        }
        if !corrections.isEmpty {
            values["corrections"] = .array(corrections.keys.sorted().map { key in
                .object(["segmentID": .string(key), "text": .string(corrections[key] ?? "")])
            })
        }
        guard values.count > 1 else { dismiss(); return }
        saving = true
        Task {
            defer { saving = false }
            do {
                let path: String
                if let editor {
                    guard editor.version == version, !editor.requiresReview else {
                        throw CloudFailure(code: "VERSION_CONFLICT", message: "The draft changed. Reopen this item.")
                    }
                    try await editor.flush()
                    version = editor.version
                    path = "/api/v1/imports/\(editor.importID)/materials"
                } else { path = "/api/v1/subjects/\(subject.uuidString)/materials" }
                _ = try await library.mutate(path, method: "PATCH", fields: ["expectedVersion": .number(version), "edit": .object(values)])
                if let editor {
                    try await library.loadDraft(editor.importID)
                    try editor.synchronize()
                } else { try await library.refresh() }
                done()
            } catch { self.error = error.localizedDescription }
        }
    }
}
