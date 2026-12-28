import SwiftUI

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
        _name = State(initialValue: name)
        _capturedName = State(initialValue: name)
    }

    private var current: CloudSubject? { library.subjects.first { $0.id == subjectID } }
    private var reviewed: Bool {
        didCaptureVersion && current?.version == expectedVersion && current?.name == capturedName
    }
    private var canSave: Bool { reviewed && !name.trimmed.isEmpty && name.trimmed != capturedName }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Subject name", text: $name)
                        .accessibilityLabel("Subject name")
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit(save)
                } header: { Text("Subject name") }
                if let error { Section { InlineErrorMessage(message: error) } }
                if let current, didCaptureVersion && !reviewed {
                    Section {
                        if current.name != capturedName {
                            LabeledContent("Current saved name", value: current.name)
                        } else {
                            Text("This subject has changed since you last reviewed it.")
                        }
                        Button("Review latest version", systemImage: "arrow.clockwise") {
                            if name == capturedName { name = current.name }
                            capturedName = current.name
                            expectedVersion = current.version
                            error = nil
                        }
                        .foregroundStyle(Color(uiColor: .label))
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
                .disabled(!reviewed)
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
        .onAppear {
            guard !didCaptureVersion, let current else { return }
            expectedVersion = current.version
            didCaptureVersion = true
        }
        .interactiveDismissDisabled(name != capturedName || updating != nil)
        .alert("Reset learning progress?", isPresented: $showResetConfirmation) {
            Button("Reset learning progress", role: .destructive, action: resetLearningProgress)
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("This clears Recall progress and review schedules for “\(capturedName)” and ends active Recall sessions. Your session history, Tutor progress, notes, sources and prepared questions are kept. This can’t be undone.")
        }
        .alert("Delete subject?", isPresented: $showDeleteConfirmation) {
            Button("Delete subject", role: .destructive, action: delete)
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("This permanently deletes “\(capturedName)” and all its knowledge, source files, and draft imports. This can’t be undone.")
        }
    }

    private func save() {
        guard canSave else { return }
        let input = name, version = expectedVersion
        cloudCommand("save") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())", method: "PATCH", fields: ["name": .string(input), "expectedVersion": .number(version)])
            library.scheduleRefresh(); dismiss()
        }
    }

    private func resetLearningProgress() {
        guard reviewed else { return }
        let version = expectedVersion
        cloudCommand("reset") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/reset", fields: ["expectedVersion": .number(version)])
            didResetProgress = true
            library.scheduleRefresh()
        }
    }

    private func delete() {
        guard reviewed else { return }
        let version = expectedVersion
        cloudCommand("delete") {
            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())", method: "DELETE", fields: ["expectedVersion": .number(version)])
            library.select(nil); library.scheduleRefresh(); dismiss()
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
    var showsContext = false

    var withContext: Self {
        var result = self
        result.showsContext = true
        return result
    }
}

struct EvidenceView: View {
    let presentation: EvidencePresentation
    var onClose: (() -> Void)? = nil
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var sources: [UUID: Source] = [:]
    @State private var error: String?
    private struct Source {
        let title: String
        let segments: [SourceSegment]
        let isPhoto: Bool
    }
    var body: some View {
        NavigationStack {
            List {
                if presentation.showsContext {
                    MaterialEvidence(references: presentation.references).id(presentation.id)
                } else {
                    ForEach(Array(presentation.references.enumerated()), id: \.offset) { _, reference in
                        Section {
                            let segment = sources[reference.sourceID]?.segments.first { $0.id == reference.segmentID }
                            Text(reference.quote.isEmpty ? segment?.text ?? "" : reference.quote).textSelection(.enabled)
                            if let segment {
                                if let parent = sources[reference.sourceID]?.segments.first(where: { $0.id == segment.reading.text("parentID") }) {
                                    Text(parent.text).font(.subheadline).foregroundStyle(.secondary)
                                }
                                if !segment.uncertainty.isEmpty { ReviewFlag(text: segment.uncertainty) }
                                if !reference.quote.isEmpty, reference.quote != segment.text {
                                    DisclosureGroup("Full passage") { Text(segment.text).textSelection(.enabled) }
                                }
                                if let page = segment.page, let source = sources[reference.sourceID] {
                                    CloudSourceRegion(sourceID: reference.sourceID, page: page, isPhoto: source.isPhoto, segment: segment)
                                }
                                NavigationLink("View in source") {
                                    CloudSourcePassagesView(sourceID: reference.sourceID.uuidString.lowercased(), focus: segment.id)
                                }
                                Text(segment.locationLabel).font(.caption).foregroundStyle(.secondary)
                            } else if sources[reference.sourceID] != nil {
                                Text("This original passage is unavailable.").foregroundStyle(.secondary)
                            }
                        } header: { Text(sources[reference.sourceID]?.title ?? "Source") }
                    }
                    if let error { InlineErrorMessage(message: error) }
                }
            }
            .navigationTitle("Supporting passages")
            .navigationBarTitleDisplayMode(onClose != nil || (presentation.showsContext && typeSize.isAccessibilitySize) ? .inline : .automatic)
            .overlay {
                if onClose != nil && presentation.references.isEmpty {
                    ContentUnavailableView("No supporting passages", systemImage: "doc.text.magnifyingglass")
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if let onClose {
                        Button("Close supporting passages", systemImage: "xmark", action: onClose)
                    } else {
                        Button("Done") { dismiss() }
                    }
                }
            }
        }
        .task {
            guard !presentation.showsContext else { return }
            for sourceID in Set(presentation.references.map(\.sourceID)) where sources[sourceID] == nil {
                do {
                    let path = "/api/v1/sources/" + sourceID.uuidString.lowercased()
                    let source = try await library.client.json(path)
                    let passages = try await library.client.pages(CloudJSON.self, path: path + "/passages")
                    try Task.checkCancellation()
                    let segments = passages.map(SourceSegment.init)
                    sources[sourceID] = Source(title: source.text("title"), segments: segments, isPhoto: source.text("kind") == "images")
                } catch {
                    if Task.isCancelled { return }
                    self.error = "Some supporting passages could not be loaded."
                }
            }
        }
    }
}

struct ReviewFlag: View {
    let text: String
    var body: some View { Label(text, systemImage: "exclamationmark.bubble").font(.callout).foregroundStyle(.orange) }
}

nonisolated extension SourceSegment {
    var locationLabel: String {
        [page.map { "Page \($0)" }, section, isTranscription ? "Transcription" : nil,
         isTranscription ? reading.text("role").capitalized : nil].compactMap { $0 }.joined(separator: " · ")
    }
}
