import SwiftUI

extension CloudLearningObjective.ReadingScope {
    /// Includes only passages that fit, even when the session tracks
    /// other related material for changes on another device.
    var title: String {
        let name = count == 1 ? "View reading" : "View \(count) readings"
        let place = files > 1 ? "\(files) files" : ReviewReading.pageLabel(pages)
        let detail = place.count > 30 ? "\(pages.count) pages" : place
        return [name, detail, excerpt == true ? "Excerpt" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

struct TutorSectionReading: Identifiable {
    let entry: CloudJSON
    let item: CloudJSON
    var id: String { item.cloudID }

    static func resolve(_ entries: [CloudJSON], for selected: TutorReading, in library: CloudLibraryStore) -> [Self]? {
        let materials = library.subjectMaterials
        let resolved = entries.compactMap { entry -> Self? in
            let pinned = entry.value("item")
            guard let item = materials.first(where: {
                $0.cloudID == pinned.cloudID && $0.text("version") == pinned.text("version")
            }) else { return nil }
            return Self(entry: entry, item: item)
        }
        guard resolved.count == entries.count, let first = resolved.first, TutorReading(first.item) == selected else { return nil }
        return resolved
    }

    var heading: String {
        let title = switch entry.text("relation") {
        case "added": "Added to this lesson"
        case "compares": "For comparison"
        case "related": "Related reading"
        default: "Starting reading"
        }
        return entry.value("excerpt").flag ? title + " · Excerpt" : title
    }
}

// The book and the notebook resolve exactly the same passages. A new
// typed or spoken turn alone doesn't change the edition of the lesson.
extension TutorSession {
    var readingsPath: String { "/api/v1/tutor/sessions/" + id.uuidString.lowercased() + "/readings" }

    @MainActor func readings(_ response: CloudJSON, in library: CloudLibraryStore) -> [TutorSectionReading]? {
        guard subjectID == library.loadedSubjectID, objective.version == response.text("readingVersion"),
              let selected = settings.reading else { return nil }
        return TutorSectionReading.resolve(response.value("items").array, for: selected, in: library)
    }
}

struct TutorBookSections: View {
    let readings: [TutorSectionReading]
    @Binding var original: SourcePreviewRequest?

    var body: some View {
        ForEach(readings) { reading in
            Section {
                MaterialReading(entry: reading.entry, item: reading.item, intent: "tutor",
                                focus: nil, original: $original)
            } header: {
                Text(reading.heading).textCase(nil)
            }
        }
    }
}

struct TutorLessonReadings: View {
    let model: TutorSessionController
    @Environment(CloudLibraryStore.self) private var library
    @State private var response: CloudJSON?
    @State private var failure: String?
    @State private var retry = 0
    @State private var original: SourcePreviewRequest?
    @State private var choosing = false

    private var choices: [String: String] {
        let refs = response?.value("choices").array ?? []
        return Dictionary(refs.map { ($0.cloudID, $0.text("version")) }, uniquingKeysWith: { first, _ in first })
    }

    private var readings: [TutorSectionReading]? {
        guard let response, !model.readingChanged else { return nil }
        return model.lesson.readings(response, in: library)
    }

    var body: some View {
        Group {
            if let readings {
                List {
                    if !choices.isEmpty, model.lesson.editable {
                        Section {
                            Button("Search this file", systemImage: "magnifyingglass") { choosing = true }
                                .tint(Color(uiColor: .label))
                                .disabled(!model.canAddReading)
                        } footer: {
                            if model.voice.active || model.voice.connecting {
                                Text("End voice first to add another reading. You can resume voice in this lesson.")
                            } else {
                                Text("Preview other passages that fit, then add one to this lesson if you need it.")
                            }
                        }
                    }
                    TutorBookSections(readings: readings.filter { $0.entry.text("relation") == "added" } +
                                      readings.filter { $0.entry.text("relation") != "added" }, original: $original)
                }
                .modifier(ImportReadingWidth())
            } else if response != nil || model.readingChanged {
                ContentUnavailableView("Reading changed", systemImage: "doc.badge.clock",
                                       description: Text("The readings used in this lesson are no longer available together."))
            } else if let failure {
                ContentUnavailableView {
                    Label("Cannot open readings", systemImage: "doc.questionmark")
                } description: {
                    Text(failure)
                } actions: {
                    Button("Try again") { retry += 1 }
                }
            } else {
                ProgressView("Opening readings…")
            }
        }
        .navigationSubtitle(subtitle)
        .navigationDestination(isPresented: $choosing) {
            AdditionalReadings(model: model, choices: choices)
        }
        .modifier(SourcePreview(request: $original, enabled: readings != nil))
        .onChange(of: model.lesson.objective.version) { _, _ in
            choosing = false
            response = nil
        }
        .task(id: model.lesson.objective.version + "-" + String(retry)) {
            let version = model.lesson.objective.version
            failure = nil
            do {
                let result = try await library.client.json(model.lesson.readingsPath + "?choices=1")
                try Task.checkCancellation()
                guard model.lesson.objective.version == version else { return }
                response = result
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }

    private var subtitle: String {
        guard let readings else { return "" }
        if readings.count == 1, let first = readings.first {
            let files = Set(first.entry.value("parts").array.map { $0.text("sourceID") })
            if files.count > 1 { return "Tutor uses this reading from \(files.count) files" }
            return "Tutor uses this reading only"
        }
        return "Tutor uses these \(readings.count) readings"
    }
}

private struct AdditionalReadings: View {
    let model: TutorSessionController
    let choices: [String: String]
    @State private var query = ""
    @State private var selected: CloudJSON?
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        List {
            MaterialMatches(query: query.trimmed, showEmpty: true, filter: {
                choices[$0.cloudID] == $0.text("version")
            }) { rows, searching in
                let focus = model.lesson.settings.reading?.item(in: library.subjectMaterials)?.value("order").int ?? 0
                let ordered = searching ? rows : rows.sorted {
                    abs($0.value("order").int - focus) < abs($1.value("order").int - focus)
                }
                Section(searching ? "Results" : "Closest to your reading") {
                    ForEach(ordered, id: \.cloudID) { item in
                        Button { selected = item } label: {
                            VStack(alignment: .leading) {
                                MaterialLabel(item: item, showPreview: searching)
                                if item.value("partialMatch").flag {
                                    Text("Some words match").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .tint(Color(uiColor: .label))
                    }
                }
            }
        }
        .modifier(ImportReadingWidth())
        .navigationTitle("Search this file")
        .navigationSubtitle("Only passages you can add to this lesson")
        .searchable(text: $query, prompt: "Search text or “Page 3”")
        .navigationDestination(item: $selected) { item in
            ReviewAdditionalReading(model: model, item: item)
        }
    }
}

private struct ReviewAdditionalReading: View {
    let model: TutorSessionController
    let item: CloudJSON
    @Environment(CloudLibraryStore.self) private var library
    @State private var preview: CloudJSON?
    @State private var original: SourcePreviewRequest?
    @State private var failure: String?
    @State private var confirm = false
    private var adding: Bool { model.action == .save }

    private var choice: TutorReading? {
        guard let reading = TutorReading(item), !model.readingChanged,
              library.loadedSubjectID == model.lesson.subjectID,
              reading.item(in: library.subjectMaterials) != nil else { return nil }
        return reading
    }

    var body: some View {
        List {
            if let preview, let choice {
                Section {
                    MaterialReading(entry: preview, item: item, intent: "tutor", focus: nil, original: $original)
                } header: {
                    Text("Check this passage")
                } footer: {
                    Text("Tutor will use this passage for the rest of the lesson, including when you resume voice.")
                }
                Section {
                    if let error = model.error { InlineErrorMessage(message: error) }
                    Button { confirm = true } label: {
                        ActionProgressLabel(title: "Add to lesson", systemImage: "plus", isBusy: adding)
                    }
                    .tint(Color(uiColor: .label))
                    .disabled(!model.canAddReading)
                    .confirmationDialog("Can you read this on its own, without an exercise key or private work?",
                                        isPresented: $confirm, titleVisibility: .visible) {
                        Button("Yes, add it") { model.addReading(choice) }
                    }
                }
            } else if let failure {
                InlineErrorMessage(message: failure)
            } else if choice == nil {
                InlineErrorMessage(message: "This reading changed. Choose it again from the file.")
            } else {
                ProgressView("Opening reading…")
            }
        }
        .modifier(ImportReadingWidth())
        .navigationTitle("Preview reading")
        .navigationBarBackButtonHidden(adding)
        .modifier(SourcePreview(request: $original, enabled: choice != nil))
        .task(id: item.cloudID) {
            guard preview == nil, choice != nil else { return }
            do {
                let result = try await library.client.json(model.lesson.readingsPath + "?preview=" + item.cloudID)
                try Task.checkCancellation()
                let entry = result.value("preview")
                let ref = entry.value("item")
                guard model.lesson.readings(result, in: library) != nil, entry.text("relation") == "added",
                      ref.cloudID == item.cloudID, ref.text("version") == item.text("version"),
                      !entry.value("excerpt").flag, !entry.value("parts").array.isEmpty else {
                    failure = "This reading changed. Choose it again from the file."
                    return
                }
                preview = entry
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }
}

/// The book for a new start can differ from one the learner has expanded.
/// Only the server knows which companions actually fit beside the task.
struct TutorReadingPlan: View {
    let item: CloudJSON
    let reading: TutorReading
    let preview: TutorStartCatalog.ReadingPreview
    let subjectID: UUID
    @Environment(CloudLibraryStore.self) private var library

    // A linked reading can still be waiting for approval, or just outside
    // this lesson's limit. An existing Study link never grants Tutor access.
    private var otherSections: [CloudJSON] {
        let included = Set(preview.items.map { $0.value("item").cloudID })
        let linked = Set(item.value("links").array.filter {
            ["compares", "related"].contains($0.text("relation"))
        }.map { $0.text("targetID") })
        guard !linked.isSubset(of: included) else { return [] }
        return library.subjectMaterials.filter { section in
            linked.contains(section.cloudID) && !included.contains(section.cloudID) &&
            section.guideSource == item.guideSource && !ReviewReading.protectedTitle(section) &&
            ["account", "reading", "reference", "context", "example", "table"].contains(section.text("role"))
        }
    }

    var body: some View {
        let other = otherSections
        let review = other.count == 1 && other[0].value("editable").flag &&
            !ReviewReading.missingContext(other[0]) &&
            other[0].value("links").array.contains(where: ReviewReading.proposedSetup)
        Section {
            NavigationLink {
                TutorBookPreview(subjectID: subjectID, reading: reading, preview: preview)
            } label: {
                Label(preview.scope.title, systemImage: "book")
            }
            if review, let linked = other.first {
                NavigationLink { MaterialDetail(items: [linked]) } label: {
                    MaterialLabel(item: linked)
                }
            } else if !other.isEmpty {
                DisclosureGroup("Other linked sections (\(other.count))") {
                    ForEach(other, id: \.cloudID) { section in
                        NavigationLink { MaterialDetail(items: [section]) } label: {
                            MaterialLabel(item: section)
                        }
                    }
                }
            }
        } header: {
            Text("Readings for a new lesson")
        } footer: {
            if review {
                Text("This linked section is outside the lesson. Open it to review the shared information before Tutor can use it.")
            } else if !other.isEmpty {
                Text("Other linked sections aren’t included as separate readings. You can open them in Study.")
            }
        }
    }
}

private struct TutorBookPreview: View {
    let subjectID: UUID
    let reading: TutorReading
    let preview: TutorStartCatalog.ReadingPreview
    @Environment(CloudLibraryStore.self) private var library
    @State private var original: SourcePreviewRequest?

    var body: some View {
        let sections = library.loadedSubjectID == subjectID ?
            TutorSectionReading.resolve(preview.items, for: reading, in: library) : nil
        Group {
            if let sections {
                List { TutorBookSections(readings: sections, original: $original) }
                    .modifier(ImportReadingWidth())
            } else {
                ContentUnavailableView("Readings changed", systemImage: "doc.badge.clock",
                                       description: Text("Reopen the section to see the current readings."))
            }
        }
        .navigationTitle("Lesson readings")
        .navigationBarTitleDisplayMode(.inline)
        .modifier(SourcePreview(request: $original, enabled: sections != nil))
    }
}
