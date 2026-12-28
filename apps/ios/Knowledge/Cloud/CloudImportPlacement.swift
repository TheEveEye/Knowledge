import SwiftUI

struct ImportPlacementRow: View {
    let editor: CloudImportEditor
    let concept: DraftConcept
    let index: ImportReviewIndex
    @Environment(CloudLibraryStore.self) private var library
    @State private var destination: ImportPlacementChoice?
    @State private var preparing = false

    var body: some View {
        let path = index.path(for: concept.id)
        if index.movable.contains(concept.id) {
            Button(action: choose) {
                LabeledContent {
                    Text(path).multilineTextAlignment(.trailing)
                } label: {
                    ActionProgressLabel(title: "Move to topic", systemImage: "folder", isBusy: preparing, busyTitle: "Saving edits…")
                }
                .foregroundStyle(Color(.label))
            }
            .disabled(preparing || editor.requiresReview)
            .sheet(item: $destination) { choice in
                ImportPlacementPicker(editor: editor, choice: choice)
                    .cloudConnectionGate()
            }
        } else {
            LabeledContent("Topic", value: path)
        }
        if let reason = index.placements[concept.id]?.reason, !reason.isEmpty {
            Text(reason).font(.callout).foregroundStyle(.secondary)
        }
        if let undoID = editor.undoID(for: concept.id) {
            let version = editor.version
            CloudActionButton("Undo move", key: editor.moveKey, systemImage: "arrow.uturn.backward") {
                try await editor.changePlacement(of: concept.id, change: .undo(undoID), expectedVersion: version)
            }
            .foregroundStyle(Color(.label))
        }
    }

    private func choose() {
        guard !preparing, let subject = library.activeSubject else { return }
        preparing = true
        Task {
            defer { preparing = false }
            do {
                try await editor.flush()
                guard library.activeSubject == subject, !editor.dirty, !editor.requiresReview,
                      let row = library.drafts.first(where: { $0.text("id") == editor.importID }),
                      row.text("status") == "review", row.value("draft") != .null else { return }
                try editor.synchronize()
                let source = ImportReviewSource(saved: row.value("draft"), entries: library.entries)
                let current = ImportReviewIndex(draft: editor.draft, source: source)
                guard current.movable.contains(concept.id), let value = current.concepts[concept.id] else { return }
                destination = ImportPlacementChoice(concept: value, topicID: current.placements[value.id]?.topicID,
                                                     version: editor.version, subject: subject, source: source)
            } catch is CancellationError { }
            catch { editor.error = error.localizedDescription }
        }
    }
}

private struct ImportPlacementChoice: Identifiable {
    let id = UUID()
    let concept: DraftConcept
    let topicID: UUID?
    let version: Int
    let subject: CloudSubject
    let source: ImportReviewSource
}

private struct ImportPlacementPicker: View {
    let editor: CloudImportEditor
    let choice: ImportPlacementChoice
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var selected: UUID?
    @State private var query = ""
    @State private var failure: String?

    init(editor: CloudImportEditor, choice: ImportPlacementChoice) {
        self.editor = editor
        self.choice = choice
        _selected = State(initialValue: choice.topicID)
    }

    private var busy: Bool { library.busyActions.contains(editor.moveKey) }
    private var stale: Bool {
        if busy { return false }
        let row = library.drafts.first { $0.text("id") == editor.importID }
        return row?.text("status") != "review" || (row?.value("version").int ?? 0) > choice.version ||
            editor.version != choice.version || editor.dirty || editor.requiresReview || editor.chatEditing ||
            library.activeSubject?.revisionID != choice.subject.revisionID || library.activeSubjectID != choice.subject.id
    }

    var body: some View {
        NavigationStack {
            List {
                if stale {
                    InlineErrorMessage(message: "The draft or its topics changed. Reopen the topic list to review them.")
                } else {
                    let existing = matches(choice.source.savedTopicIDs)
                    let proposed = matches(choice.source.draftTopicIDs)
                    let unsorted = query.trimmed.isEmpty || "Unsorted".localizedStandardContains(query.trimmed)
                    if unsorted { row(nil, label: "Unsorted") }
                    group(proposed, title: "New in this import")
                    group(existing, title: choice.subject.name)
                    if !unsorted && proposed.isEmpty && existing.isEmpty { ContentUnavailableView.search(text: query) }
                }
            }
            .searchable(text: $query, prompt: "Find a topic")
            .disabled(busy)
            .navigationTitle("Move concept")
            .navigationSubtitle(choice.concept.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Move", busyTitle: "Moving…", isBusy: busy) {
                        library.perform(editor.moveKey, reportError: { failure = $0 }) {
                            try await editor.changePlacement(of: choice.concept.id, change: .move(to: selected),
                                                             expectedVersion: choice.version)
                            dismiss()
                        }
                    }
                    .disabled(stale || selected == choice.topicID)
                    .errorAlert("Knowledge", message: $failure)
                }
            }
        }
        .interactiveDismissDisabled(busy)
    }

    private func matches(_ ids: Set<UUID>) -> [UUID] {
        let needle = query.trimmed
        let paths = choice.source.paths
        return ids.filter { id in
            guard let name = paths[id] else { return false }
            return needle.isEmpty || name.localizedStandardContains(needle)
        }.sorted { (paths[$0] ?? "").localizedStandardCompare(paths[$1] ?? "") == .orderedAscending }
    }

    @ViewBuilder private func group(_ ids: [UUID], title: String) -> some View {
        if !ids.isEmpty {
            Section(title) {
                ForEach(ids, id: \.self) { id in
                    if let name = choice.source.paths[id] { row(id, label: name) }
                }
            }
        }
    }

    private func row(_ id: UUID?, label: String) -> some View {
        Button { selected = id } label: {
            HStack {
                Text(label).foregroundStyle(Color(.label))
                Spacer()
                if id == selected { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
            .contentShape(.rect)
        }
        .accessibilityAddTraits(id == selected ? .isSelected : [])
    }
}
