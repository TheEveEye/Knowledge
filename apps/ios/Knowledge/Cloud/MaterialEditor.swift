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

    var body: some View {
        let included = items.count { $0.value("selected").flag }
        let matches = items.filter { m in
            query.trimmed.isEmpty || m.text("title").localizedStandardContains(query) ||
                m.value("parts").array.contains { $0.text("text").localizedStandardContains(query) }
        }
        if !matches.isEmpty {
            Section("Materials · \(included) of \(items.count) included") {
                ForEach(matches, id: \.cloudID) { m in
                    Button { select(m) } label: {
                        HStack {
                            MaterialLabel(item: m)
                            Spacer()
                            Image(systemName: m.value("selected").flag ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(m.value("selected").flag ? Color.accentColor : Color.secondary)
                                .accessibilityLabel(m.value("selected").flag ? "Included" : "Excluded")
                        }
                    }.buttonStyle(.plain)
                }
            }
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
    @State private var saving = false
    @State private var error: String?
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

    @ViewBuilder private var ideaLinks: some View {
        let ideas = proposed.filter { $0.text("kind") == "concept" }
        if !library.conceptIndex.concepts.isEmpty || !ideas.isEmpty {
            Section("Concepts") {
                Picker("Relationship", selection: $conceptRelation) {
                    Text("Illustrates").tag("illustrates")
                    Text("Requires").tag("requires")
                }
                ForEach(library.conceptIndex.concepts) { c in linkToggle(c.title, conceptRelation, c.id.uuidString.lowercased()) }
                ForEach(ideas, id: \.cloudID) { c in linkToggle(c.value("fields").text("name"), conceptRelation, c.cloudID) }
            }
        }
        let claims = library.entries.filter { !$0.isRetired && $0.kind == "fact" }
        let newClaims = proposed.filter { $0.text("kind") == "fact" }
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
        if ["question", "assignment"].contains(role), !skills.isEmpty {
            Section("Skills assessed") {
                ForEach(skills, id: \.self) { skill in linkToggle(skill.text("title"), "assesses", skill.cloudID, skill.text("version")) }
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if editor != nil { Toggle("Include", isOn: $included) }
                    TextField("Title", text: $title, axis: .vertical).accessibilityLabel("Title")
                    TextField("Author", text: $author).accessibilityLabel("Author")
                    Picker("Kind", selection: $role) {
                        ForEach(["reading","account","reference","table","figure","example","question","assignment",
                                 "context","commentary","original","notice","hint","solution","rubric","work"], id: \.self) {
                            Text($0.capitalized).tag($0)
                        }
                    }
                }
                if let issue = item.value("issue").string {
                    Section {
                        Text(issue)
                        Toggle("Checked against original", isOn: $confirmed)
                    }
                }
                ForEach(parts, id: \.self) { part in
                    let segment = part.text("segmentID")
                    Section(part.text("role").capitalized) {
                        Text(part.text("text")).textSelection(.enabled)
                        NavigationLink {
                            CloudSourcePassagesView(sourceID: part.text("sourceID"), focus: segment, quote: part.text("text"))
                        } label: { Label("View original", systemImage: "doc.text") }
                        TextField("Corrected reading", text: Binding(get: { corrections[segment] ?? part.text("correction") },
                                                                    set: { corrections[segment] = $0 }), axis: .vertical)
                    }
                }
                if editor != nil && item.value("priorVersion") == .null { boundaries }
                if !topics.isEmpty {
                    Section("Topics") {
                        ForEach(topics) { topic in linkToggle(topic.name, "topic", topic.id.uuidString.lowercased()) }
                    }
                }
                ideaLinks
                let known = Set(candidates.map(\.cloudID))
                let others = (candidates + library.subjectMaterials.filter { !known.contains($0.cloudID) && $0.value("editable").flag })
                    .filter { $0.cloudID != item.cloudID }
                if !others.isEmpty {
                    Section("Linked materials") {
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

    @ViewBuilder private var boundaries: some View {
        let following = candidates.filter { $0.value("priorVersion") == .null && $0.value("order").int > item.value("order").int }
        if parts.count > 1 || !following.isEmpty {
            Section {
                if parts.count > 1 && join.isEmpty {
                    Picker("Split before", selection: $split) {
                        Text("Keep together").tag("")
                        ForEach(parts.dropFirst(), id: \.self) { Text(String($0.text("text").prefix(75))).tag($0.text("segmentID")) }
                    }
                }
                if !following.isEmpty && split.isEmpty {
                    Picker("Join continuation", selection: $join) {
                        Text("None").tag("")
                        ForEach(following, id: \.cloudID) { Text($0.text("title")).tag($0.cloudID) }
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
