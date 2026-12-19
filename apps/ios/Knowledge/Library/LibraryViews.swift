import SwiftUI

nonisolated struct RecallDestination: Hashable {
    let subjectID: UUID
    /// A topic scope includes its descendants. No topic selects the entire subject.
    let topicID: UUID?
}

/// Reports the detail column to the app-level overlay, above split-view chrome.
struct SubjectChatPlacement {
    let bounds: Anchor<CGRect>
    let isSubjectRoot: Bool
}

struct SubjectChatBoundsKey: PreferenceKey {
    static var defaultValue: SubjectChatPlacement? { nil }

    static func reduce(value: inout SubjectChatPlacement?, nextValue: () -> SubjectChatPlacement?) {
        value = nextValue() ?? value
    }
}

struct SubjectSettingsView: View {
    private let subjectID: UUID
    private let originalName: String
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var error: String?
    @State private var showResetConfirmation = false
    @State private var didResetProgress = false
    @State private var showDeleteConfirmation = false
    @State private var expectedVersion = 0
    @State private var updating: String?
    @State private var capturedName: String
    @State private var didCaptureVersion = false

    init(subjectID: UUID, name: String) {
        self.subjectID = subjectID
        originalName = name
        _name = State(initialValue: name)
        _capturedName = State(initialValue: name)
    }

    private var canSave: Bool { !name.trimmed.isEmpty && name.trimmed != capturedName }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Subject name", text: $name)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit(save)
                } header: { Text("Subject name") }
                if let error { Section { InlineErrorMessage(message: error) } }
                if let current = library.subjects.first(where: { $0.id == subjectID }), current.name != capturedName {
                    Section {
                        LabeledContent("Current saved name", value: current.name)
                        Button("Review latest version") { capturedName = current.name; expectedVersion = current.version }
                    }
                }
                if didResetProgress {
                    Section { Label("Learning progress reset", systemImage: "checkmark.circle") }
                }
                Section {
                    Button(role: .destructive) {
                        showResetConfirmation = true
                    } label: {
                        ActionProgressLabel(
                            title: updating == "reset" ? "Resetting learning progress…" : "Reset learning progress",
                            systemImage: "arrow.counterclockwise",
                            isBusy: updating == "reset"
                        )
                    }
                    Button(role: .destructive) { showDeleteConfirmation = true } label: {
                        ActionProgressLabel(
                            title: updating == "delete" ? "Deleting subject…" : "Delete subject",
                            systemImage: "trash",
                            isBusy: updating == "delete"
                        )
                    }
                }
            }
            .disabled(updating != nil)
            .navigationTitle("Subject settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(updating != nil) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action: save) { ActionProgressLabel(title: "Save", isBusy: updating == "save", style: .toolbar) }.accessibilityLabel("Save").disabled(!canSave || updating != nil)
                }
            }
        }
        .onAppear { if !didCaptureVersion { expectedVersion = library.subjects.first { $0.id == subjectID }?.version ?? 0; didCaptureVersion = true } }
        .interactiveDismissDisabled(name != originalName || updating != nil)
        .alert("Reset learning progress?", isPresented: $showResetConfirmation) {
            Button("Reset learning progress", role: .destructive, action: resetLearningProgress)
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("This permanently clears learning progress, review schedules, answers and session history for “\(originalName)” across all topics and learning methods. Your notes, sources and prepared questions are kept. This can’t be undone.")
        }
        .alert("Delete subject?", isPresented: $showDeleteConfirmation) {
            Button("Delete subject", role: .destructive, action: delete)
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("This permanently deletes “\(originalName)” and all its knowledge, source files, and draft imports. This can’t be undone.")
        }
    }

    private func save() {
        guard canSave else { return }
        let input = name, version = expectedVersion
        cloudCommand("save") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())", method: "PATCH", fields: ["name": .string(input), "expectedVersion": .number(version)])
            try await library.refresh(); dismiss()
        }
    }

    private func resetLearningProgress() {
        let version = library.subjects.first { $0.id == subjectID }?.version ?? expectedVersion
        cloudCommand("reset") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/reset", fields: ["expectedVersion": .number(version)])
            try await library.refresh()
            if let latest = library.subjects.first(where: { $0.id == subjectID }), latest.name == capturedName { expectedVersion = latest.version }
            didResetProgress = true
        }
    }

    private func delete() {
        let version = library.subjects.first { $0.id == subjectID }?.version ?? expectedVersion
        cloudCommand("delete") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())", method: "DELETE", fields: ["expectedVersion": .number(version)])
            library.select(nil); try await library.refresh(); dismiss()
        }
    }
    private func cloudCommand(_ action: String, operation: @escaping @MainActor () async throws -> Void) {
        guard updating == nil else { return }; updating = action; error = nil
        Task {
            defer { updating = nil }
            do { try await operation() }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}

nonisolated struct EvidencePresentation: Identifiable {
    let id = UUID()
    let references: [EvidenceReference]
}

struct EvidenceView: View {
    let presentation: EvidencePresentation
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var sources: [UUID: Source] = [:]
    @State private var error: String?
    private struct Source {
        let title: String
        let segments: [SourceSegment]
    }
    var body: some View {
        NavigationStack {
            List {
                ForEach(Array(presentation.references.enumerated()), id: \.offset) { _, reference in
                    Section {
                        let segment = sources[reference.sourceID]?.segments.first { $0.id == reference.segmentID }
                        Text(reference.quote.isEmpty ? segment?.text ?? "" : reference.quote).textSelection(.enabled)
                        if let segment {
                            DisclosureGroup("Full passage") { Text(segment.text).textSelection(.enabled) }
                            Text(segment.locationLabel).font(.caption).foregroundStyle(.secondary)
                        } else { Text("This original passage is unavailable.").foregroundStyle(.secondary) }
                    } header: { Text(sources[reference.sourceID]?.title ?? "Source") }
                }
                if let error { InlineErrorMessage(message: error) }
            }
            .navigationTitle("Supporting passages")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
        .task {
            do {
                for sourceID in Set(presentation.references.map(\.sourceID)) {
                    let path = "/api/v1/sources/" + sourceID.uuidString.lowercased()
                    let source = try await library.client.json(path)
                    let passages = try await library.client.pages(CloudJSON.self, path: path + "/passages")
                    let segments = passages.map { SourceSegment(id: $0.text("id"), page: $0.value("page") == .null ? nil : $0.value("page").int,
                        section: $0.value("section").string, text: $0.text("text")) }
                    sources[sourceID] = Source(title: source.text("title"), segments: segments)
                }
            } catch { self.error = "Some supporting passages could not be loaded." }
        }
    }
}

struct ReviewFlag: View {
    let text: String
    var body: some View { Label(text, systemImage: "exclamationmark.bubble").font(.callout).foregroundStyle(.orange) }
}

nonisolated extension SourceSegment {
    var locationLabel: String { ([page.map { "Page \($0)" }, section].compactMap { $0 }).joined(separator: " · ") }
}
