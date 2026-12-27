import SwiftUI

struct NewSubjectView: View {
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var error: String?
    @State private var creating = false
    @FocusState private var nameFocused: Bool
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Subject name", text: $name)
                        .accessibilityLabel("Subject name")
                        .autocorrectionDisabled()
                        .focused($nameFocused)
                }
                if let error { InlineErrorMessage(message: error) }
            }
            .disabled(creating)
            .navigationTitle("New subject")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(creating) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action: create) { ActionProgressLabel(title: "Create", isBusy: creating, style: .toolbar) }.accessibilityLabel("Create subject").disabled(creating || name.trimmed.isEmpty)
                }
            }
        }
        .onChange(of: library.ready) { _, ready in if !ready { nameFocused = false } }
        .interactiveDismissDisabled(creating)
    }
    private func create() {
        guard !creating else { return }
        creating = true; error = nil; let input = name
        Task {
            defer { creating = false }
            do { try await library.createSubject(input); library.scheduleRefresh(); dismiss() }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}
