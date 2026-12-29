import SwiftUI

struct MaterialDetail: View {
    let items: [CloudJSON]
    var topicID: UUID?
    var conceptID: UUID?
    var intent = "study"
    var segmentID: String?
    @Environment(CloudLibraryStore.self) private var library
    @State private var original: SourcePreviewRequest?
    @State private var presentation = CloudJSON.null
    @State private var failure: String?
    @State private var retry = 0
    @State private var working: String?
    @State private var message = ""
    private enum Edit: String, Identifiable {
        case details, correction, setup
        var id: String { rawValue }
    }
    @State private var editing: Edit?
    @State private var comparing = false
    @State private var comparison: CloudJSON?
    @State private var sessionIntent: String?
    @Environment(\.dismiss) private var dismiss

    private var path: String { "/api/v1/subjects/" + (library.loadedSubjectID?.uuidString.lowercased() ?? "") + "/materials" }
    private var state: CloudJSON { presentation.value("state") }
    private var delivered: [CloudJSON] { presentation.value("items").array }
    private var scopeName: String {
        if let topicID { return TopicTree.path(for: topicID, topics: library.conceptIndex.hierarchy.topics) }
        if let conceptID, let concept = library.conceptIndex.byID[conceptID] { return concept.concept.title }
        return library.activeSubject?.name ?? ""
    }

    private var available: [CloudJSON] {
        let all = library.subjectMaterials
        if let conceptID { return all.filter { $0.illustrates(conceptID) } }
        guard let topicID else { return all }
        var branch = Set([topicID])
        var previous = 0
        while previous != branch.count {
            previous = branch.count
            for topic in library.conceptIndex.hierarchy.topics {
                if let parent = topic.parentTopicID, branch.contains(parent) { branch.insert(topic.id) }
            }
        }
        let keys = Set(branch.map { $0.uuidString.lowercased() })
        return all.filter { !keys.isDisjoint(with: $0.materialTopics) }
    }
    private var active: Bool {
        let selection = delivered.isEmpty ? items : delivered.map { $0.value("item") }
        let choices = available
        return selection.allSatisfy { item in choices.contains { $0.cloudID == item.cloudID && $0.text("version") == item.text("version") } }
    }
    private var scope: CloudJSON {
        let choices = items.map { item -> CloudJSON in
            var value = ["id": item.value("id"), "version": item.value("version")]
            if let segmentID { value["segmentID"] = .string(segmentID) }
            if item.value("task") != .null { value["taskVersion"] = item.value("task").value("version") }
            return .object(value)
        }
        let sources = Set(items.flatMap(\.materialSources)).sorted()
        var values: [String: CloudJSON] = ["items": .array(choices), "sourceIDs": .array(sources.map(CloudJSON.string)), "intent": .string(intent)]
        if let topicID { values["topicID"] = .string(topicID.uuidString.lowercased()) }
        if let conceptID { values["conceptID"] = .string(conceptID.uuidString.lowercased()) }
        return .object(values)
    }

    var body: some View {
        Group {
            if !active {
                ContentUnavailableView("Selection changed", systemImage: "doc.badge.clock", description: Text("Reopen the item to see its current version."))
            } else if presentation == .null {
                if let failure {
                    ContentUnavailableView {
                        Label("Cannot open selection", systemImage: "doc.questionmark")
                    } description: { Text(failure) } actions: { Button("Try again") { retry += 1 } }
                } else { ProgressView("Opening…") }
            } else {
                List {
                    if intent == "study", items.count == 1, let item = items.first {
                        ReadingTutorLink(item: item)
                        if let notice = item.value("lessonNotice").string {
                            Label(notice, systemImage: "book").font(.callout)
                        }
                        if item.value("editable").flag, active, !ReviewReading.missingContext(item),
                           item.value("links").array.contains(where: ReviewReading.proposedSetup) {
                            Button("Review shared information", systemImage: "doc.text.magnifyingglass") { editing = .setup }
                                .tint(.primary)
                        }
                        updates(item)
                    }
                    if delivered.count == 2 && regular {
                        Section {
                            HStack(alignment: .top, spacing: 20) {
                                ForEach(delivered, id: \.self) { entry in
                                    VStack(alignment: .leading) {
                                        MaterialReading(entry: entry, item: readingItem(entry), intent: intent, focus: focus(entry), original: $original)
                                    }.frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }.buttonStyle(.borderless)
                        }
                    } else {
                        ForEach(delivered, id: \.self) { entry in
                            Section {
                                MaterialReading(entry: entry, item: readingItem(entry), intent: intent, focus: focus(entry), original: $original)
                            } header: {
                                let item = readingItem(entry)
                                Text([materialKind(item.text("role")), item.text("collection")].filter { !$0.isEmpty }.joined(separator: " · ")).textCase(nil)
                            }
                        }
                    }
                    if intent == "study" { launches }
                    if intent == "practice" { attempt }
                    if intent == "tutor" { conversation }
                    if intent != "tutor", delivered.count == 1 { help }
                    if let failure { InlineErrorMessage(message: failure) }
                    if intent == "study", items.count == 1, let first = items.first { connections(first) }
                }
                .scrollDismissesKeyboard(.interactively)
                .modifier(ImportReadingWidth())
            }
        }
        .navigationTitle(items.count > 1 && intent == "study" ? "Compare" : intent.capitalized)
        .navigationSubtitle(scopeName)
        .modifier(ReadingTutorHost())
        .modifier(SourcePreview(request: $original, enabled: active))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: retry) {
            guard presentation == .null, active else { return }
            failure = nil
            do {
                let value: CloudJSON
                if intent == "study" {
                    value = try await library.client.json(path + "/open", method: "POST", body: scope)
                } else {
                    value = try await library.mutate(path + "/sessions", fields: ["scope": scope])
                }
                try Task.checkCancellation()
                presentation = value
            } catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
        .toolbar {
            if intent == "study", let item = items.first, items.count == 1, let first = delivered.first,
               item.value("editable").flag, active {
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit") { editing = .details }
                        .sheet(item: $editing) { edit in
                            MaterialEditor(item: item, parts: first.value("parts").array.filter { !$0.value("context").flag },
                                           version: library.displayedSubjectVersion ?? 0,
                                           updateOnly: edit == .correction, reviewSetup: edit == .setup) {
                                editing = nil
                                dismiss()
                            }
                            .presentationSizing(.form)
                        }
                }
            }
        }
        .sheet(isPresented: $comparing) {
            NavigationStack {
                List(available.filter { $0.cloudID != items.first?.cloudID }, id: \.cloudID) { item in
                    Button { comparison = item; comparing = false } label: { MaterialLabel(item: item) }.buttonStyle(.plain)
                }
                .navigationTitle("Compare with")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { comparing = false } } }
            }
        }
        .navigationDestination(isPresented: Binding(get: { comparison != nil && !comparing }, set: { if !$0 { comparison = nil } })) {
            if let comparison { MaterialDetail(items: items + [comparison], topicID: topicID, conceptID: conceptID) }
        }
        .fullScreenCover(isPresented: Binding(get: { sessionIntent != nil }, set: { if !$0 { sessionIntent = nil } })) {
            NavigationStack {
                MaterialDetail(items: items, topicID: topicID, conceptID: conceptID, intent: sessionIntent ?? "tutor", segmentID: selectedPart)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { sessionIntent = nil } } }
            }.cloudConnectionGate()
        }
    }

    @Environment(\.horizontalSizeClass) private var width
    @State private var selectedPart: String?
    private var regular: Bool { width == .regular }
    // Tutor receives a stripped title. The learner can still recognize
    // the exact edition they opened in their own subject.
    private func readingItem(_ entry: CloudJSON) -> CloudJSON {
        let projected = entry.value("item")
        guard intent == "tutor" else { return projected }
        return available.first {
            $0.cloudID == projected.cloudID && $0.text("version") == projected.text("version")
        } ?? projected
    }

    private func focus(_ entry: CloudJSON) -> String? {
        guard let item = items.first, entry.value("item").cloudID == item.cloudID else { return nil }
        if let segmentID { return segmentID }
        // A search hit is a local reading aid. It must not change the
        // requested scope or separate an individual row from its table.
        guard intent == "study", let hit = item.value("match")["segmentID"]?.string,
              entry.value("parts").array.contains(where: {
                  !$0.value("context").flag && $0.text("segmentID") == hit && $0.value("reading").text("role") != "row"
              }) else { return nil }
        return hit
    }

    private var related: [CloudJSON] {
        let selected = delivered.map { $0.value("item") }
        guard selected.count < 8 else { return [] }
        let allowed = Set(items.flatMap(\.materialSources))
        let links = selected.flatMap { $0.value("links").array }
        let direct = Set(links.filter { ["compares", "related", "continues", "uses"].contains($0.text("relation")) }.map { $0.text("targetID") })
        let ideas = Set(links.filter { ["illustrates", "requires"].contains($0.text("relation")) }.map { $0.text("targetID") })
        return available.filter { candidate in
            guard candidate.value("canDiscuss").flag, !selected.contains(where: { $0.cloudID == candidate.cloudID }),
                  Set(candidate.materialSources).isSubset(of: allowed) else { return false }
            return direct.contains(candidate.cloudID) || candidate.value("links").array.contains {
                $0.text("relation") == "illustrates" && ideas.contains($0.text("targetID"))
            }
        }
    }

    @ViewBuilder private var launches: some View {
        Section {
            if items.allSatisfy({ $0.value("canDiscuss").flag }) {
                Button("Ask a question", systemImage: "text.bubble") { selectedPart = nil; sessionIntent = "tutor" }
                if items.count == 1, let parts = delivered.first?.value("parts").array.filter({ !$0.value("context").flag && $0.text("visibility") == "open" && !$0.value("label").flag }),
                   parts.count > 1 {
                    Menu("Ask about a passage", systemImage: "text.quote") {
                        ForEach(parts, id: \.self) { p in
                            Button(p.text("text") == "[figure]" ? "Diagram on page \(p.value("page").int)" : String((p.value("correction").string ?? p.text("text")).prefix(100))) { selectedPart = p.text("segmentID"); sessionIntent = "tutor" }
                        }
                    }
                }
            }
            if items.count == 1, let first = items.first {
                if first.value("task") != .null { Button("Practice", systemImage: StudyTool.practice.icon) { selectedPart = nil; sessionIntent = "practice" } }
                if available.count > 1 { Button("Compare", systemImage: "rectangle.split.2x1") { comparing = true } }
                if first.value("canReceiveCorrection").flag,
                   !library.updateNotes(for: first.materialSources.first ?? "").isEmpty {
                    Button("Correct from another file", systemImage: "pencil.and.list.clipboard") { editing = .correction }
                }
            }
        }
    }

    @ViewBuilder private func updates(_ item: CloudJSON) -> some View {
        let readings = library.updatedReadings(for: item)
        if !readings.isEmpty {
            Section {
                ForEach(readings, id: \.cloudID) { reading in
                    NavigationLink { MaterialDetail(items: [reading]) } label: {
                        MaterialLabel(item: reading, sourceName: library.readingName(reading.materialSources.first ?? ""))
                    }
                }
                if ["assignment", "question"].contains(item.text("role")) {
                    Button("Include an updated reading", systemImage: "text.badge.plus") { editing = .details }
                }
            } header: {
                Text("Updated with this note")
            }
        }
    }

    @ViewBuilder private var attempt: some View {
        Section("Your response") {
            if !state.text("response").isEmpty { Text(state.text("response")).textSelection(.enabled) }
            TextField("Response", text: $message, axis: .vertical).lineLimit(3...12)
            action("respond", "Save response", "square.and.arrow.down").disabled(message.trimmed.isEmpty)
        }
    }

    @ViewBuilder private var conversation: some View {
        let selection = library.selection(for: "chat").forTutor
        let messages = state.value("messages").array
        let options = related
        if !options.isEmpty {
            DisclosureGroup("Related materials") {
                ForEach(options, id: \.cloudID) { item in
                    action("include", item.text("title"), "plus.circle", item: item)
                }
            }
        }
        ForEach(messages.indices, id: \.self) { index in
            Section(messages[index].text("role") == "user" ? "You" : "Tutor") {
                Text(messages[index].text("content")).textSelection(.enabled)
            }
        }
        Section {
            TextField("Ask about this selection", text: $message, axis: .vertical)
            LabeledContent("Funding", value: library.aiSelectionSummary(selection.json))
                .font(.footnote)
                .foregroundStyle(.secondary)
            if !TutorStartController.configured(selection, in: library) { Text("Connect AI in Account to send a question.").foregroundStyle(.secondary) }
            action("ask", "Send", "arrow.up.circle", selection: selection)
                .disabled(message.trimmed.isEmpty || !TutorStartController.configured(selection, in: library))
        }
    }

    @ViewBuilder private var help: some View {
        let offered = delivered.first?.value("help").array ?? []
        let unopened = offered.filter { !state.value("opened").array.contains($0) }
        if !unopened.isEmpty {
            Section {
                if unopened.contains(.string("hint")) { action("hint", "Show hint", "lightbulb") }
                if unopened.contains(.string("answer")) { action("answer", "Reveal answer", "eye") }
            }
        }
    }

    private func action(_ kind: String, _ label: String, _ icon: String, item: CloudJSON? = nil,
                        selection: CloudSelection? = nil) -> some View {
        let key = item?.cloudID ?? kind
        return Button {
            working = key
            failure = nil
            let sent = message
            Task {
                defer { working = nil }
                do {
                    if presentation.cloudID.isEmpty {
                        presentation = try await library.mutate(path + "/sessions", fields: ["scope": scope])
                    }
                    var input: [String: CloudJSON] = ["expectedVersion": presentation.value("version"), "action": .string(kind)]
                    if let item { input["item"] = .object(["id": item.value("id"), "version": item.value("version")]) }
                    if kind == "ask" || kind == "respond" { input["text"] = .string(sent) }
                    if kind == "ask" {
                        guard let selection, selection.json == library.selection(for: "chat").forTutor.json,
                              TutorStartController.configured(selection, in: library) else {
                            failure = "Your AI settings changed. Check the funding before sending again."
                            return
                        }
                        input["selection"] = selection.json
                    }
                    let result = try await library.mutate(path + "/sessions/" + presentation.cloudID, fields: input, streaming: kind == "ask")
                    presentation = result
                    if message == sent && (kind == "ask" || kind == "respond") { message = "" }
                } catch { failure = error.localizedDescription }
            }
        } label: { ActionProgressLabel(title: label, systemImage: icon, isBusy: working == key) }
        .disabled(working != nil || !active)
    }

    @ViewBuilder private func connections(_ item: CloudJSON) -> some View {
        let links = item.value("links").array.filter { $0.text("relation") != "assesses" }
        MaterialSkills(items: [item])
        if !links.isEmpty {
            Section("Connections") {
                ForEach(links, id: \.self) { link in
                    let id = link.text("targetID")
                    if let related = library.subjectMaterials.first(where: { $0.cloudID == id }) {
                        NavigationLink { MaterialDetail(items: [related]) } label: {
                            VStack(alignment: .leading) {
                                Text(link.text("relation") == "possibleMatch" ? "Possible match" : link.text("relation").capitalized)
                                    .font(.subheadline).foregroundStyle(.secondary)
                                Text(related.text("title"))
                            }
                        }
                    } else if let entity = library.entries.first(where: { $0.id == UUID(uuidString: id) }) {
                        NavigationLink {
                            if entity.kind == "topic" { MaterialTopicView(topicID: entity.id) } else { CloudEntryView(entity: entity) }
                        } label: { LabeledContent(entity.title, value: link.text("relation").capitalized) }
                    }
                }
            }
        }
    }
}

struct MaterialReading: View {
    let entry: CloudJSON
    let item: CloudJSON
    let intent: String
    let focus: String?
    @Binding var original: SourcePreviewRequest?
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let parts = entry.value("parts").array
        let byline = item.text("author")
        if !byline.isEmpty, !parts.contains(where: { !$0.value("context").flag && $0.text("text").trimmed == byline }) {
            Text(byline).font(.headline)
        }
        if let first = parts.first(where: { !$0.value("context").flag }), !first.text("text").hasPrefix(item.text("title")) {
            if item.text("role") != "table" { Text(item.text("title")).font(.headline) }
        }
        if let issue = entry.value("item").value("issue").string,
           !parts.contains(where: { ($0["concern"]?.string ?? $0.value("reading")["uncertainty"]?.string) == issue }) {
            Label(issue, systemImage: "exclamationmark.triangle").font(.callout)
        }
        if intent != "practice" {
            MaterialOriginals(parts: parts, browsePassages: intent == "study", request: $original)
        }
        if item.text("origin") == "generated" { Label("Knowledge", systemImage: "sparkles") }
        ForEach(ReadingLine.blocks(parts, focus: focus)) { line in
            let p = line.part
            if let author = p.value("contextAuthor").string, !p.text("text").hasPrefix(author) {
                Text(author).font(.headline)
            }
            let reading = p.value("reading")
            if !p.text("correction").isEmpty {
                correction(p, in: parts)
            }
            if let concern = p["concern"]?.string ?? reading["uncertainty"]?.string, !concern.isEmpty {
                Label(concern, systemImage: "exclamationmark.triangle").font(.callout)
            }
            if p.value("excerpt").flag {
                Label("Tutor has only the beginning of this passage.", systemImage: "text.quote")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if p.text("visibility") != "open" {
                Text(p.text("visibility") == "answer" ? "Answer" : p.text("visibility") == "private" ? "Learner work" : "Hint").font(.headline)
            }
            if !p.value("context").flag && p.text("segmentID") == focus {
                Label("Selected passage", systemImage: "text.quote").font(.subheadline)
            }
            let figure = reading.text("role") == "figure" && intent != "practice"
            if figure {
                MaterialDiagram(item: item, part: p, labels: line.labels)
                    .id([item.cloudID, item.text("version"), line.id])
            }
            let cells = reading.value("cells").array
            if !line.tableRows.isEmpty {
                ReadingTable(rows: [line] + line.tableRows)
                ForEach(line.tableRows.filter { !$0.part.text("correction").isEmpty }) { row in
                    correction(row.part, in: parts)
                    originalWording(row.part)
                }
            } else if !cells.isEmpty {
                HStack(alignment: .firstTextBaseline) {
                    ForEach(cells.indices, id: \.self) { i in
                        Text(cells[i].string ?? "").frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .fontWeight(p.value("reading").text("role") == "table" ? .semibold : .regular)
                .textSelection(.enabled)
            } else {
                let literal = p.value("correction").string ?? p.text("text")
                if figure && literal == "[figure]" {
                    EmptyView()
                } else if p.value("label").flag {
                    LabeledContent(p.text("correction").isEmpty ? "Label" : "Corrected label", value: literal)
                } else if !byline.isEmpty && !p.value("context").flag && literal.hasPrefix(byline + ": ") {
                    Text(String(literal.dropFirst(byline.count + 2))).textSelection(.enabled)
                } else if ["equation", "step"].contains(reading.text("role")) && p.text("correction").isEmpty {
                    TutorBoardText(literal, equation: true)
                        .textSelection(.enabled)
                } else {
                    Text(reading.text("role") == "heading" ? literal.readingHeading : literal)
                        .fontWeight(reading.text("role") == "heading" ? .semibold : .regular)
                        .textSelection(.enabled)
                }
            }
            originalWording(p)
            if intent != "practice", let diagram = reading["diagram"]?.string, !diagram.isEmpty {
                DisclosureGroup("AI interpretation · May contain answers") {
                    Text("Check the figure against the original for labels and measurements.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Text(diagram).textSelection(.enabled)
                }
            }
        }
    }

    private func correction(_ part: CloudJSON, in parts: [CloudJSON]) -> some View {
        let source = part.value("correctionFrom").text("sourceID")
        let name = library.readingName(part.text("sourceID"))
        let note = parts.contains { $0.text("sourceID") == source } ? library.readingName(source) : nil
        return Label {
            VStack(alignment: .leading) {
                Text(name.map { "Your correction · " + $0 } ?? "Your correction").fontWeight(.medium)
                if let note { Text("Based on " + note) }
            }
        } icon: { Image(systemName: "pencil") }
        .font(.subheadline).foregroundStyle(.secondary)
    }

    @ViewBuilder private func originalWording(_ part: CloudJSON) -> some View {
        if intent == "study", !part.text("correction").isEmpty, part.text("text") != part.text("correction") {
            DisclosureGroup("Original wording") { Text(part.text("text")).textSelection(.enabled) }
        }
    }
}

private struct MaterialOriginals: View {
    let parts: [CloudJSON]
    let browsePassages: Bool
    @Binding var request: SourcePreviewRequest?
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        let passages = parts.filter { $0.value("addition") == .null }
        let grouped = Dictionary(grouping: passages) { $0.text("sourceID") }
        ForEach(library.sources.filter { grouped[$0.cloudID] != nil }, id: \.cloudID) { source in
            MaterialOriginal(source: source, local: grouped[source.cloudID] ?? [], browsePassages: browsePassages, request: $request)
        }
    }
}

private struct MaterialOriginal: View {
    let source: CloudJSON
    let local: [CloudJSON]
    let browsePassages: Bool
    @Binding var request: SourcePreviewRequest?
    var body: some View {
        let pages = Set(local.map { $0.value("page").int }.filter { $0 > 0 }).sorted()
        DisclosureGroup {
            Text("Originals may include answers or personal notes.")
                .font(.footnote).foregroundStyle(.secondary)
            let photos = source.text("kind") == "images"
            ForEach(pages, id: \.self) { page in
                let regions = local.filter {
                    $0.value("page").int == page && !$0.value("reading").value("region").array.isEmpty
                }.map(SourceSegment.init)
                if let id = UUID(uuidString: source.cloudID), let first = regions.first {
                    CloudSourceRegion(sourceID: id, page: page, isPhoto: photos, segment: first, additional: Array(regions.dropFirst()))
                }
                if photos { open(page: page) }
            }
            if !photos { open(page: nil) }
            if browsePassages {
                ForEach(ReadingLine.group(local, focus: nil)) { line in
                    let part = line.part
                    NavigationLink {
                        CloudSourcePassagesView(sourceID: source.cloudID, focus: part.text("segmentID"), quote: part.text("text"))
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(part.text("text") == "[figure]" ? "Diagram on page \(part.value("page").int)" : part.text("text"))
                                .lineLimit(2).font(.subheadline)
                            if !line.labels.isEmpty {
                                ReadingLine.DiagramLabel.summary(line.labels).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        } label: {
            VStack(alignment: .leading) {
                Label(source.text("title"), systemImage: "doc.text")
                if !pages.isEmpty {
                    Text((pages.count == 1 ? "Page " : "Pages ") + pages.map { String($0) }.joined(separator: ", "))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func open(page: Int?) -> some View {
        let target = SourcePreviewRequest(sourceID: source.cloudID, page: page)
        return Button { request = target } label: {
            ActionProgressLabel(title: page.map { "Open photo \($0)" } ?? "Open original file",
                                systemImage: page == nil ? "doc" : "photo", isBusy: request == target)
        }
        .buttonStyle(.borderless)
        .tint(.primary)
        .disabled(request != nil)
    }
}
