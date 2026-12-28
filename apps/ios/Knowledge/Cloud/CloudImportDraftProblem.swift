import SwiftUI

struct ImportDraftProblem: View {
    let editor: CloudImportEditor
    @Binding var error: String?
    @Environment(CloudLibraryStore.self) private var library
    @State private var replacingVersion: Int?

    private var saved: CloudJSON {
        library.drafts.first { $0.text("id") == editor.importID } ?? .null
    }

    var body: some View {
        if let message = editor.error ?? error {
            Section {
                InlineErrorMessage(message: message)
                if editor.requiresReview {
                    if saved.value("version").int > editor.version, saved.value("draft") != .null {
                        reviewConflict
                    } else {
                        CloudActionButton("Refresh saved draft", key: "refresh-draft-" + editor.importID) {
                            try await library.loadDraft(editor.importID)
                        }
                        .foregroundStyle(Color(.label))
                    }
                } else if editor.dirty {
                    Button(action: retry) {
                        ActionProgressLabel(title: "Retry saving changes", isBusy: editor.saving, busyTitle: "Saving changes…")
                    }
                    .foregroundStyle(Color(.label))
                    .disabled(editor.saving)
                }
            }
        }
    }

    @ViewBuilder private var reviewConflict: some View {
        DisclosureGroup("Current saved draft") {
            ForEach(saved.value("draft").value("entries").array.filter {
                ["concept", "fact", "connection", "topic"].contains($0.value("record").text("kind"))
            }, id: \.cloudID) { entry in
                let fields = entry.value("record").value("fields")
                VStack(alignment: .leading) {
                    if !fields.text("name").isEmpty { Text(fields.text("name")).font(.headline) }
                    if !fields.text("statement").isEmpty { Text(fields.text("statement")) }
                    if !fields.text("explanation").isEmpty { Text(fields.text("explanation")) }
                    if !fields.text("qualifications").isEmpty { Text(fields.text("qualifications")) }
                    Text(entry.value("selected").flag ? "Included" : "Excluded").font(.subheadline).foregroundStyle(.secondary)
                }
                .textSelection(.enabled)
            }
        }
        Button("Reload saved draft", role: .destructive) { replacingVersion = saved.value("version").int }
            .alert("Replace your unsaved edits?", isPresented: Binding(
                get: { replacingVersion != nil }, set: { if !$0 { replacingVersion = nil } }
            ), presenting: replacingVersion) { version in
                Button("Replace edits", role: .destructive) {
                    guard saved.value("version").int == version else {
                        editor.error = "The saved draft changed again. Check it before replacing your edits."
                        return
                    }
                    do { try editor.reloadSaved(); error = nil }
                    catch { editor.error = error.localizedDescription }
                }
                Button("Keep editing", role: .cancel) {}
            } message: { _ in
                Text("Reloading will discard your unsaved changes in this draft.")
            }
    }

    private func retry() {
        Task {
            do { try await editor.flush(); error = nil }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}
