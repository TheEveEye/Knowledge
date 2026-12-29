import SwiftUI

extension CloudLibraryStore {
    func updateNotes(for sourceID: String) -> [CloudJSON] {
        subjectMaterials.filter { $0.value("canSupportCorrection").flag && $0.materialSources.first != sourceID }
    }

    func updatedReadings(for item: CloudJSON) -> [CloudJSON] {
        let ids = Set(item.value("updates").array.compactMap(\.string))
        return ids.isEmpty ? [] : subjectMaterials.filter { ids.contains($0.cloudID) }
    }

    func readingName(_ sourceID: String) -> String? {
        sources.first { $0.cloudID == sourceID }?.readingName
    }
}

/// Keep the edition and the exact passage together. A preview is useful
/// for finding a note, but the learner chooses from the entire text.
struct ReadingUpdate: View {
    let sourceID: String
    @Binding var reference: CloudJSON
    @Environment(CloudLibraryStore.self) private var library
    @State private var choosing = false
    @State private var query = ""
    @State private var quote: String?
    @State private var failure: String?

    private var choices: [CloudJSON] { library.updateNotes(for: sourceID) }
    private var matches: [CloudJSON] {
        guard !query.trimmed.isEmpty else { return choices }
        return choices.filter { item in
            let source = library.readingName(item.materialSources.first ?? "") ?? ""
            return [source, item.text("title"), item.text("preview")].contains { $0.localizedStandardContains(query.trimmed) }
        }
    }

    var body: some View {
        if reference != .null || !choices.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                if reference != .null {
                    if let failure {
                        Label(failure, systemImage: "exclamationmark.triangle").font(.callout)
                    } else if let quote {
                        VStack(alignment: .leading, spacing: 6) {
                            Label(library.readingName(reference.text("sourceID")) ?? "Linked note", systemImage: "link")
                                .font(.subheadline.weight(.medium))
                            Text(quote).textSelection(.enabled).font(.callout)
                        }
                    } else {
                        ProgressView("Opening note…")
                    }
                }
                if !choices.isEmpty {
                    Button(reference == .null ? "Link a note from another file" : "Choose another passage", systemImage: "text.quote") {
                        query = ""
                        choosing = true
                    }
                }
                if reference != .null {
                    Button("Remove link", systemImage: "link") { reference = .null }
                    Text("Tutor will use your wording alongside the full note. If the note changes, you’ll need to check the link.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .buttonStyle(.borderless)
            .task(id: reference) {
                quote = nil
                failure = nil
                guard reference != .null else { return }
                let stale = "This note changed or is unavailable. Choose a passage again or remove the link."
                guard let note = choices.first(where: { $0.cloudID == reference.cloudID &&
                    $0.text("version") == reference.text("version") }) else { failure = stale; return }
                do {
                    let parts = try await library.studyParts(of: note)
                    guard let part = parts.first(where: { $0.text("sourceID") == reference.text("sourceID") &&
                        $0.text("segmentID") == reference.text("segmentID") && !ReviewReading.hidden($0) }) else {
                        failure = stale
                        return
                    }
                    quote = part.text("text")
                } catch { if !Task.isCancelled { failure = error.localizedDescription } }
            }
            .sheet(isPresented: $choosing) {
                NavigationStack {
                    List {
                        Section {
                            ForEach(matches, id: \.cloudID) { note in
                                NavigationLink {
                                    UpdatePassages(note: note) { part in
                                        reference = .object(["id": note.value("id"), "version": note.value("version"),
                                                             "sourceID": part.value("sourceID"), "segmentID": part.value("segmentID")])
                                        choosing = false
                                    }
                                } label: {
                                    MaterialLabel(item: note, sourceName: library.readingName(note.materialSources.first ?? ""))
                                }
                            }
                        } footer: {
                            Text("Choose a short reading that stands on its own. You can check the whole note before linking it.")
                        }
                    }
                    .searchable(text: $query, prompt: "File, title or preview")
                    .navigationTitle("Supporting note")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { choosing = false } } }
                }
            }
        }
    }
}

private struct UpdatePassages: View {
    let note: CloudJSON
    let choose: (CloudJSON) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var parts: [CloudJSON] = []
    @State private var selected: CloudJSON?
    @State private var error: String?

    var body: some View {
        List {
            Section {
                if let error {
                    Text(error)
                } else if parts.isEmpty {
                    ProgressView("Opening…")
                } else {
                    ForEach(parts, id: \.self) { part in
                        if part.value("reading").text("role") == "heading" {
                            Text(part.text("text").readingHeading).font(.headline)
                        } else {
                            Button { selected = part } label: {
                                HStack(alignment: .firstTextBaseline, spacing: 12) {
                                    Image(systemName: selected == part ? "checkmark.circle.fill" : "circle")
                                        .accessibilityHidden(true)
                                    Text(part.text("text")).foregroundStyle(Color(uiColor: .label))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(.rect)
                            }
                            .accessibilityAddTraits(selected == part ? .isSelected : [])
                        }
                    }
                }
            } header: {
                Text(library.readingName(note.materialSources.first ?? "") ?? note.text("title")).textCase(nil)
            } footer: {
                Text("Choose the passage that supports your correction. Check when and where it applies.")
            }
        }
        .navigationTitle("Choose a passage")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Link") { if let selected { choose(selected) } }.disabled(selected == nil)
            }
        }
        .task {
            do {
                let reading = try await library.studyParts(of: note)
                guard !reading.isEmpty, !reading.contains(where: ReviewReading.hidden) else {
                    error = "This note changed. Choose a current reading."
                    return
                }
                parts = reading
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
}
