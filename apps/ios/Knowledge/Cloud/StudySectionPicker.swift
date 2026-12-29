import SwiftUI

/// A selection edits one revision of a draft. Keep only the public row
/// labels and dependencies here. The detailed editor owns corrections.
struct StudySectionChoices: Identifiable {
    struct Row: Identifiable {
        let id: String
        let title: String
        let detail: String
        let needs: Set<String>
        let concern: String?
    }

    let id = UUID()
    let version: Int
    let rows: [Row]
    let included: Set<String>
    let excluded: Set<String>

    nonisolated static func canChoose(_ item: CloudJSON) -> Bool {
        item.value("priorVersion") == .null && item.text("role") != "notice" &&
        !item.value("parts").array.isEmpty && !ReviewReading.protectedTitle(item)
    }

    init(_ items: [CloudJSON], version: Int) {
        self.version = version
        let choices = items.filter(Self.canChoose)
        rows = choices.map { item in
            let detail = [ReviewReading.pageLabel(item.value("parts").array), materialKind(item.text("role")),
                          item.text("collection")].filter { !$0.isEmpty }.joined(separator: " · ")
            let needs = item.value("links").array.filter(ReviewReading.contextLink).map { $0.text("targetID") }
            return Row(id: item.cloudID, title: ReviewReading.title(item), detail: detail,
                       needs: Set(needs), concern: ReviewReading.concern(item))
        }
        included = Set(choices.filter { $0.value("selected").flag }.map(\.cloudID))
        excluded = Set(items.filter { !$0.value("selected").flag && !Self.canChoose($0) }.map(\.cloudID))
    }
}

struct StudySectionPicker: View {
    let choices: StudySectionChoices
    let editor: CloudImportEditor
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String>
    @State private var query = ""
    @State private var error: String?
    @State private var saving = false

    init(choices: StudySectionChoices, editor: CloudImportEditor) {
        self.choices = choices
        self.editor = editor
        _selected = State(initialValue: choices.included)
    }

    var body: some View {
        let term = query.trimmed
        let rows = choices.rows.filter {
            term.isEmpty || $0.title.localizedStandardContains(term) || $0.detail.localizedStandardContains(term)
        }
        let missing = Set(choices.rows.map(\.id)).subtracting(selected).union(choices.excluded)
        let count = selected.symmetricDifference(choices.included).count
        NavigationStack {
            List {
                if rows.isEmpty {
                    ContentUnavailableView.search(text: term)
                } else {
                    Section {
                        let all = rows.allSatisfy { selected.contains($0.id) }
                        Button {
                            if all { selected.subtract(rows.map(\.id)) }
                            else { selected.formUnion(rows.map(\.id)) }
                        } label: {
                            if term.isEmpty { Text(all ? "Clear selection" : "Include all") }
                            else { Text(all ? "Clear these results" : "Include these results") }
                        }
                    } header: {
                        Text("\(selected.count) of \(choices.rows.count) study sections included").textCase(nil)
                    } footer: {
                        Text("Apply to update the draft. Earlier readings, separate answers and private notes stay as they are.")
                    }
                    Section {
                        ForEach(rows) { row in
                            choice(row, missing: missing)
                        }
                    }
                }
            }
            .modifier(ImportReadingWidth())
            .navigationTitle("Choose sections")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, prompt: "Search title, section or page")
            .scrollDismissesKeyboard(.interactively)
            .disabled(saving)
            .interactiveDismissDisabled(saving || count > 0)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Apply", busyTitle: "Applying…", isBusy: saving, action: apply)
                        .disabled(saving || count == 0)
                }
            }
            .errorAlert("Choose sections", message: $error)
        }
    }

    private func choice(_ row: StudySectionChoices.Row, missing: Set<String>) -> some View {
        let included = selected.contains(row.id)
        let needs = included && !row.needs.isDisjoint(with: missing)
        return Button {
            if included { selected.remove(row.id) } else { selected.insert(row.id) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: included ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(included ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title).font(.body.weight(.medium))
                    Text(row.detail).font(.subheadline).foregroundStyle(.secondary)
                    if let warning = needs ? "A supporting section is excluded." : row.concern {
                        Label(warning, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityValue(included ? "Included" : "Excluded")
        .accessibilityAddTraits(included ? .isSelected : [])
    }

    private func apply() {
        guard !saving else { return }
        let changes = choices.rows.compactMap { row -> CloudJSON? in
            let include = selected.contains(row.id)
            guard include != choices.included.contains(row.id) else { return nil }
            return .object(["id": .string(row.id), "selected": .bool(include)])
        }
        guard !changes.isEmpty else { return }
        guard changes.count <= 2000 else { error = "Change up to 2,000 sections at a time."; return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await editor.flush()
                guard editor.version == choices.version, !editor.requiresReview, !editor.chatEditing else {
                    throw CloudFailure(code: "VERSION_CONFLICT", message: "The draft changed. Reopen the selection to review it.")
                }
                let path = "/api/v1/imports/\(editor.importID)/materials"
                _ = try await library.mutate(path, method: "PATCH", fields: [
                    "expectedVersion": .number(choices.version), "selection": .array(changes)
                ])
                try await library.loadDraft(editor.importID)
                try editor.synchronize()
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}
