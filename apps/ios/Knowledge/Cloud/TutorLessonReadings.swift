import SwiftUI

// A session's readings can include a second account or part of a long
// passage. The book shows the same text as Tutor, with the student's
// familiar titles and links back to the original files.
struct TutorLessonReadings: View {
    let model: TutorSessionController
    @Environment(CloudLibraryStore.self) private var library
    @State private var response: CloudJSON?
    @State private var failure: String?
    @State private var retry = 0
    @State private var original: SourcePreviewRequest?

    private struct SectionReading: Identifiable {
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

    private var readings: [SectionReading]? {
        guard model.lesson.subjectID == library.loadedSubjectID, !model.readingChanged,
              let selected = model.lesson.settings.reading else { return nil }
        let entries = response?.value("items").array ?? []
        let resolved = entries.compactMap { entry -> SectionReading? in
            let pinned = entry.value("item")
            guard let item = library.subjectMaterials.first(where: {
                $0.cloudID == pinned.cloudID && $0.text("version") == pinned.text("version")
            }) else { return nil }
            return SectionReading(entry: entry, item: item)
        }
        guard resolved.count == entries.count, let first = resolved.first, TutorReading(first.item) == selected else { return nil }
        return resolved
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
                let id = model.lesson.id.uuidString.lowercased()
                let result = try await library.client.json("/api/v1/tutor/sessions/" + id + "/readings")
                try Task.checkCancellation()
                response = result
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }

    private var subtitle: String {
        guard let count = readings?.count else { return "" }
        return count == 1 ? "Tutor uses this reading only" : "Tutor uses these \(count) readings"
    }
}
