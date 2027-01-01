import SwiftUI

struct NewSubjectView: View {
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var psychology = false
    @State private var suggestedName = ""
    @State private var error: String?
    @State private var creating = false
    @FocusState private var nameFocused: Bool
    var body: some View {
        NavigationStack {
            Form {
                Section("Start with a course") {
                    Button {
                        nameFocused = false
                        psychology.toggle()
                        if psychology && name.trimmed.isEmpty {
                            let titles = Set(library.subjects.map { $0.name.lowercased() })
                            var title = "AP Psychology"
                            if titles.contains(title.lowercased()) { title += " · Unit 3" }
                            var suffix = 2
                            while titles.contains(title.lowercased()) {
                                title = "AP Psychology · Unit 3 (\(suffix))"
                                suffix += 1
                            }
                            suggestedName = title
                            name = title
                        } else if !psychology && name == suggestedName {
                            name = ""
                        }
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("AP Psychology").font(.headline)
                                Text("Unit 3 · Development and Learning")
                                Text("All 9 topics with interactive Tutor lessons")
                                    .font(.subheadline).foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer()
                            Image(systemName: psychology ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(Color.accentColor)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(psychology ? .isSelected : [])
                }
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
            do { try await library.createSubject(input, course: psychology ? "ap-psychology" : nil); library.scheduleRefresh(); dismiss() }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}
