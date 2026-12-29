import SwiftUI

struct TutorSectionReading: Identifiable {
    let entry: CloudJSON
    let item: CloudJSON
    var id: String { item.cloudID }

    var heading: String {
        let title = switch entry.text("relation") {
        case "compares": "For comparison"
        case "related": "Related reading"
        default: "Your selection"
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
        let entries = response.value("items").array
        let resolved = entries.compactMap { entry -> TutorSectionReading? in
            let pinned = entry.value("item")
            guard let item = library.subjectMaterials.first(where: {
                $0.cloudID == pinned.cloudID && $0.text("version") == pinned.text("version")
            }) else { return nil }
            return TutorSectionReading(entry: entry, item: item)
        }
        guard resolved.count == entries.count, let first = resolved.first, TutorReading(first.item) == selected else { return nil }
        return resolved
    }
}

struct TutorLessonReadings: View {
    let model: TutorSessionController
    @Environment(CloudLibraryStore.self) private var library
    @State private var response: CloudJSON?
    @State private var failure: String?
    @State private var retry = 0
    @State private var original: SourcePreviewRequest?

    private var readings: [TutorSectionReading]? {
        guard let response, !model.readingChanged else { return nil }
        return model.lesson.readings(response, in: library)
    }

    var body: some View {
        Group {
            if let readings {
                List {
                    ForEach(readings) { reading in
                        Section {
                            MaterialReading(entry: reading.entry, item: reading.item, intent: "tutor",
                                            focus: nil, original: $original)
                        } header: {
                            Text(reading.heading).textCase(nil)
                        }
                    }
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
        .modifier(SourcePreview(request: $original, enabled: readings != nil))
        .task(id: retry) {
            guard response == nil else { return }
            failure = nil
            do {
                let result = try await library.client.json(model.lesson.readingsPath)
                try Task.checkCancellation()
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
