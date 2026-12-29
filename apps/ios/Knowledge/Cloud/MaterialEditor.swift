import SwiftUI

struct MaterialReviewSelection: Identifiable {
    let item: CloudJSON
    let version: Int
    var id: String { item.cloudID }
}

struct MaterialEditor: View {
    let item: CloudJSON
    let parts: [CloudJSON]
    let editor: CloudImportEditor?
    let candidates: [CloudJSON]
    let updateOnly: Bool
    @State private var setupExpanded: Bool
    let done: () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var version: Int
    @State private var title: String
    @State private var author: String
    @State private var role: String
    @State private var included: Bool
    @State private var links: [CloudJSON]
    @State private var approveGivens = false
    @State private var contextComplete = false
    @State private var confirmed = false
    @State private var revealed = Set<String>()
    @State private var revealTitle = false
    @State private var editingReadings = Set<String>()
    @State private var join = ""
    @State private var split = ""
    @State private var corrections: [String: String] = [:]
    @State private var correctionSources: [String: CloudJSON] = [:]
    @State private var validUpdate = false
    @State private var labelChoices: [String: Bool] = [:]
    @State private var saving = false
    @State private var error: String?
    @State private var linkQuery = ""
    @State private var relation = "related"
    @State private var conceptRelation = "illustrates"
    @State private var claimRelation = "supports"
    @State private var skills: [CloudJSON] = []

    init(item: CloudJSON, parts: [CloudJSON], version: Int, editor: CloudImportEditor? = nil,
         candidates: [CloudJSON] = [], updateOnly: Bool = false, reviewSetup: Bool = false, done: @escaping () -> Void) {
        self.item = item
        self.parts = parts
        self.editor = editor
        self.candidates = candidates
        self.updateOnly = updateOnly
        _setupExpanded = State(initialValue: reviewSetup)
        self.done = done
        _version = State(initialValue: version)
        _title = State(initialValue: item.text("title"))
        _author = State(initialValue: item.text("author"))
        _role = State(initialValue: item.text("role"))
        _included = State(initialValue: item.value("selected").flag)
        _links = State(initialValue: item.value("links").array)
        if ReviewReading.missingContext(item) || item.value("links").array.contains(where: ReviewReading.contextLink) {
            _relation = State(initialValue: "uses")
        }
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
        if editor != nil, included, part.value("reading").text("role") == "figure" {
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
                DisclosureGroup("Show annotations and choose labels (\(options.count))") {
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
        let availableTopics = topics
        let chosenTopics = availableTopics.filter { candidate($0.id.uuidString.lowercased(), $0.name, near: availableTopics.count <= 5) }
        let known = Set(candidates.map(\.cloudID))
        let showAll = needsContext
        let others = (candidates + library.subjectMaterials.filter { !known.contains($0.cloudID) && $0.value("editable").flag })
            .filter { $0.cloudID != item.cloudID && ($0.value("selected").flag || $0.value("editable").flag) &&
                $0.text("role") != "notice" && candidate($0.cloudID, ReviewReading.title($0),
                    near: known.contains($0.cloudID) && (showAll || abs($0.value("order").int - item.value("order").int) < 5)) }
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
                    ForEach(others, id: \.cloudID) { m in
                        linkToggle(ReviewReading.title(m), relation, m.cloudID)
                            .disabled(["uses", "continues"].contains(relation) &&
                                      (ReviewReading.protectedTitle(m) || ["question","assignment"].contains(m.text("role"))) &&
                                      !links.contains { $0.text("targetID") == m.cloudID && $0.text("relation") == relation })
                    }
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

    private var contextItems: [CloudJSON] {
        let ids = Set(links.filter(ReviewReading.contextLink).map { $0.text("targetID") })
        guard !ids.isEmpty else { return [] }
        return candidates.filter { ids.contains($0.cloudID) }
    }

    private var excludedContext: [CloudJSON] {
        contextItems.filter { !$0.value("selected").flag }
    }

    private var proposedSetup: [CloudJSON] { links.filter(ReviewReading.proposedSetup) }

    private var completeContext: [CloudJSON] {
        contextItems.filter { other in
            other.value("selected").flag && !links.contains { $0.value("onlySegments").flag && $0.text("targetID") == other.cloudID }
        }
    }

    private var needsContext: Bool {
        ReviewReading.missingContext(item) || !excludedContext.isEmpty
    }

    private var canConfirmContext: Bool {
        (item.value("missingContext").flag || item.text("contextStatus") == "missing") &&
            excludedContext.isEmpty && links == item.value("links").array && split.isEmpty && join.isEmpty
    }

    @ViewBuilder private var details: some View {
        TextField("Title", text: $title, axis: .vertical).accessibilityLabel("Title")
        TextField("Author", text: $author).accessibilityLabel("Author")
        Picker("Kind", selection: $role) {
            let roles = ReviewReading.protectedRoles.contains(item.text("role")) ? ReviewReading.protectedRoles :
                ["reading","account","reference","table","figure","example","question","assignment",
                 "context","commentary","original","notice"] + ReviewReading.protectedRoles
            ForEach(roles, id: \.self) { Text(materialKind($0)).tag($0) }
        }
        if role != item.text("role") && ReviewReading.protectedRoles.contains(role) {
            Text("This change hides the reading. You won’t be able to turn it back into an open prompt.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private var linksRow: some View {
        NavigationLink { connections } label: {
            Label(needsContext ? "Choose supporting material" : "Edit links", systemImage: "link")
        }
    }

    @ViewBuilder private var contextPreview: some View {
        let included = completeContext
        if !included.isEmpty {
            Section("Supporting material") {
                ForEach(included, id: \.cloudID) { other in
                    let name = ReviewReading.title(other)
                    let parts = other.value("parts").array
                    let page = ReviewReading.pageLabel(parts)
                    VStack(alignment: .leading) {
                        Text([page, name].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline.weight(.medium))
                        if !ReviewReading.protectedTitle(other) {
                            let excerpt = ReviewReading.excerpt(parts, title: name)
                            if !excerpt.isEmpty { Text(excerpt).font(.subheadline).lineLimit(4) }
                        }
                    }
                }
                if !needsContext { linksRow }
            }
        }
    }

    @ViewBuilder private var checks: some View {
        let issue = ReviewReading.concern(item)
        if editor == nil && ["question", "assignment"].contains(role) {
            let updates = library.updatedReadings(for: item)
            if !updates.isEmpty {
                Section {
                    ForEach(updates, id: \.cloudID) { reading in
                        linkToggle(reading.text("title"), "uses", reading.cloudID)
                    }
                } header: {
                    Text("Include an updated reading")
                } footer: {
                    Text("This task uses a note you linked to another reading. Include that reading if you need it to answer the task.")
                }
            }
        }
        if needsContext {
            Section("Missing context") {
                if let other = excludedContext.first {
                    Text("“\(ReviewReading.title(other))” is excluded. Go back and include it, or remove the link and choose another source.")
                    ForEach(excludedContext, id: \.cloudID) { target in
                        Button("Remove link to \(ReviewReading.title(target))") {
                            links.removeAll { ReviewReading.contextLink($0) && $0.text("targetID") == target.cloudID }
                        }
                    }
                } else if canConfirmContext {
                    Text("This section may depend on another reading. Link it below or check that the section has everything you need.")
                    Toggle("No other material needed", isOn: $contextComplete)
                } else if links != item.value("links").array && links.contains(where: ReviewReading.contextLink) {
                    Text("Save to check the supporting material you’ve chosen.")
                } else {
                    Text("Tutor needs the missing context. Link the table, diagram or passage this item uses.")
                }
                linksRow
            }
        }
        if item.value("hasCorrectionSource").flag && !item.value("canDiscuss").flag && !needsContext {
            Section {
                Label("Check the linked note in the corrected reading before starting a lesson.", systemImage: "link")
            }
        } else if let issue, issue != ReviewReading.setupWarning, !ReviewReading.missingContext(item) {
            Section {
                Label(issue, systemImage: issue == ReviewReading.answerWarning ? "eye.slash" : "exclamationmark.triangle")
                if issue != ReviewReading.answerWarning {
                    Toggle("Checked against the original", isOn: $confirmed)
                }
            } footer: {
                if issue == ReviewReading.answerWarning {
                    Text("You can still save this item. Opening the full page may reveal the answer.")
                } else {
                    Text("Check the text below and correct any mistakes. Mark it checked to clear the warning when you save.")
                }
            }
        }
    }

    @ViewBuilder private func reading(_ part: CloudJSON) -> some View {
        let segment = part.text("segmentID")
        let detail = part.value("reading")
        if let concern = part.value("concern").string ?? detail.value("uncertainty").string,
           concern != ReviewReading.concern(item) {
            Label(concern, systemImage: "exclamationmark.triangle").font(.callout)
        }
        let transcription = ReviewReading.transcription(part)
        if !transcription.trimmed.isEmpty {
            Text(transcription).textSelection(.enabled)
        }
        if let diagram = detail.value("diagram").string, !diagram.isEmpty {
            VStack(alignment: .leading) {
                Label("AI description of the diagram", systemImage: "sparkles").font(.subheadline.weight(.medium))
                Text(diagram).textSelection(.enabled)
                Text("Check shapes, labels and measurements on the original page.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        if let sourceID = UUID(uuidString: part.text("sourceID")),
           let source = library.sources.first(where: { $0.cloudID == part.text("sourceID") }),
           let page = part["page"], page.int > 0, !detail.value("region").array.isEmpty {
            CloudSourceRegion(sourceID: sourceID, page: page.int, isPhoto: source.text("kind") == "images",
                              segment: SourceSegment(part), controlsFirst: true)
        }
        NavigationLink {
            CloudSourcePassagesView(sourceID: part.text("sourceID"), focus: segment, quote: transcription)
        } label: { Label("View in full source", systemImage: "doc.text") }
        .accessibilityHint("The full source may contain answers.")
        diagramLabels(for: part)
        if editingReadings.contains(segment) || !part.text("correction").isEmpty {
            VStack(alignment: .leading) {
                Text("Your correction").font(.subheadline.weight(.medium))
                TextField("Corrected reading", text: Binding(
                    get: { corrections[segment] ?? part.value("correction").string ?? transcription },
                    set: { corrections[segment] = $0 }
                ), axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("Corrected reading")
                Text("The original stays unchanged. Clear this field to restore it and remove any link.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            if editor == nil, part.value("correctionFrom") != .null ||
                item.value("canReceiveCorrection").flag && ["body", "given", "row"].contains(detail.text("role")) {
                ReadingUpdate(sourceID: part.text("sourceID"), reference: Binding(
                    get: { correctionSources[segment] ?? part.value("correctionFrom") },
                    set: { correctionSources[segment] = $0 }
                ))
            }
        } else {
            Button("Correct reading", systemImage: "pencil") { editingReadings.insert(segment) }
        }
    }

    private func readingSection(_ part: CloudJSON) -> some View {
        let segment = part.text("segmentID")
        let hidden = ReviewReading.hidden(part) || (item.text("issue") == ReviewReading.answerWarning &&
                                                    !parts.contains(where: { $0.text("concern") == ReviewReading.answerWarning }))
        return Section(partTitle(part)) {
            if hidden {
                let name = switch part.text("visibility") {
                case "hint": "hint"
                case "answer": "answer"
                case "private": "personal notes"
                default: "marked text"
                }
                Button {
                    if revealed.contains(segment) { revealed.remove(segment) }
                    else { revealed.insert(segment) }
                } label: {
                    Label(revealed.contains(segment) ? "Hide \(name)" : "Show \(name)",
                          systemImage: revealed.contains(segment) ? "eye.slash" : "eye")
                }
            }
            if !hidden || revealed.contains(segment) { reading(part) }
        }
    }

    @ViewBuilder private var sections: some View {
        Section {
            if editor != nil && item.value("priorVersion") == .null { Toggle("Include in import", isOn: $included) }
            if ReviewReading.protectedTitle(item) {
                DisclosureGroup("Show hidden title and details", isExpanded: $revealTitle) { details }
            } else { details }
        }
        checks
        if !proposedSetup.isEmpty && !needsContext {
            SharedSetupReview(links: proposedSetup, draft: editor == nil ? nil : candidates,
                              approved: $approveGivens, expanded: $setupExpanded)
                .id(proposedSetup)
        }
        contextPreview
        ForEach(parts, id: \.self) { part in readingSection(part) }
        if editor != nil && item.value("priorVersion") == .null { boundaries }
        if !needsContext && completeContext.isEmpty { Section { linksRow } }
    }

    var body: some View {
        NavigationStack {
            Form {
                if updateOnly {
                    ReadingCorrectionForm(parts: parts, corrections: $corrections, references: $correctionSources,
                                          ready: $validUpdate)
                } else { sections }
            }
            .onChange(of: proposedSetup) { approveGivens = false }
            .onChange(of: canConfirmContext) { contextComplete = false }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(updateOnly ? "Correct reading" : editor == nil ? "Edit material" : "Review material")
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
                        .disabled(saving || title.trimmed.isEmpty || updateOnly && !validUpdate)
                }
            }
            .errorAlert("Edit material", message: $error)
        }
    }

    private func partTitle(_ part: CloudJSON) -> String {
        let page = part.value("page").int
        let kind = part.value("label").flag ? "Diagram label" : materialKind(part.text("role"))
        return page > 0 ? "\(kind) · Page \(page)" : kind
    }

    @ViewBuilder private var boundaries: some View {
        let hasAnswer = parts.contains { $0.text("visibility") == "answer" || $0.text("visibility") == "hint" }
        let boundaries = parts.dropFirst().filter {
            !ReviewReading.hidden($0) && !$0.value("label").flag && $0.value("reading").text("role") != "row"
        }
        let following = candidates.lazy.filter {
            $0.value("priorVersion") == .null && $0.value("selected").flag &&
                $0.value("order").int > item.value("order").int &&
                !$0.value("parts").array.contains { $0.text("visibility") == "answer" || $0.text("visibility") == "hint" } &&
                $0.value("parts").array.first?.text("visibility") == "open" && $0.text("author") == author
        }.prefix(5)
        if !hasAnswer && !ReviewReading.protectedTitle(item) && !ReviewReading.protectedRoles.contains(role) && (!boundaries.isEmpty || !following.isEmpty) {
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
                        ForEach(Array(following), id: \.cloudID) { Text(ReviewReading.title($0)).tag($0.cloudID) }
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
        if title != item.text("title") && title.trimmed.utf16.count > 240 {
            error = "Shorten the title to 240 characters or fewer."
            return
        }
        if author != item.text("author") && author.trimmed.utf16.count > 180 {
            error = "Shorten the author’s name to 180 characters or fewer."
            return
        }
        if corrections.values.contains(where: { $0.trimmed.utf16.count > 8_000 }) {
            error = "Shorten each corrected reading to 8,000 characters or fewer."
            return
        }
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
        if contextComplete && canConfirmContext { values["contextComplete"] = .bool(true) }
        if approveGivens && !proposedSetup.isEmpty { values["approveGivens"] = .bool(true) }
        if included && !labelChoices.isEmpty {
            values["labels"] = .array(candidates.flatMap { $0.value("parts").array }.compactMap { part in
                guard let choice = labelChoices[part.text("segmentID")] else { return nil }
                return .object(["segmentID": part.value("segmentID"), "include": .bool(choice)])
            })
        }
        if !corrections.isEmpty || !correctionSources.isEmpty {
            var changes: [CloudJSON] = []
            for part in parts {
                let key = part.text("segmentID")
                guard corrections[key] != nil || correctionSources[key] != nil else { continue }
                let original = ReviewReading.transcription(part)
                let wording = (corrections[key] ?? part.value("correction").string ?? original).trimmed
                let reference = correctionSources[key] ?? part.value("correctionFrom")
                if reference != .null && (wording == original.trimmed || wording.isEmpty && correctionSources[key] != nil) {
                    error = "Enter your correction before linking the supporting note."
                    return
                }
                var change: [String: CloudJSON] = ["segmentID": .string(key), "text": .string(wording == original.trimmed ? "" : wording)]
                if editor == nil && (correctionSources[key] != nil || reference != .null) {
                    change["from"] = wording.isEmpty ? .null : reference
                }
                changes.append(.object(change))
            }
            values["corrections"] = .array(changes)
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
