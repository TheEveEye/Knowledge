import CryptoKit
import Foundation
import SwiftUI
import QuickLook
import UniformTypeIdentifiers

nonisolated enum CloudSourceReader {
    @concurrent static func digest(_ data: Data) async -> String { Data(SHA256.hash(data: data)).base64EncodedString() }
    @concurrent static func write(_ data: Data, to url: URL) async throws -> URL { try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]); return url }
    @concurrent static func read(_ url: URL) async throws -> Data {
        let accessed = url.startAccessingSecurityScopedResource(); defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= 25 * 1024 * 1024 else { throw CloudFailure(code: "SOURCE_TOO_LARGE", message: "Choose a file of at most 25 MiB.") }
        let data = try Data(contentsOf: url)
        guard data.count <= 25 * 1024 * 1024 else { throw CloudFailure(code: "SOURCE_TOO_LARGE", message: "Choose a file of at most 25 MiB.") }
        return data
    }
}
struct CloudImportModelPicker: View {
    @Binding var selection: CloudSelection
    @Binding var prepareObjectives: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var loading = false
    @State private var error: String?
    @State private var showAccount = false
    private var key: String { selection.funding + (selection.connectionID?.uuidString ?? "") }
    private var connected: Bool { selection.funding == "api" ? library.apiEnabled : library.connections.contains { $0.text("id").lowercased() == selection.connectionID?.uuidString.lowercased() && $0.text("status") == "active" } }
    var body: some View {
        Section(selection.funding == "chatgpt" ? "ChatGPT model" : "AI model") {
            if connected {
                ModelPicker(title: "Model", selection: $selection.model)
                ReloadModelsButton(isLoading: loading) { await reload() }
                Toggle("Prepare learning objectives", isOn: $prepareObjectives)
                if prepareObjectives {
                    LabeledContent("Tutor", value: library.aiSelectionSummary(selection.forTutor.json))
                }
            } else {
                Text("Choose an AI connection or API allowance in Account before importing.").foregroundStyle(.secondary)
                Button("Account settings") { showAccount = true }
            }
            if let error { InlineErrorMessage(message: error) }
        }
        .task(id: key) { if connected { await reload() } }
        .sheet(isPresented: $showAccount) { KnowledgeAccountView() }
    }
    private func reload() async {
        guard !loading else { return }; loading = true; error = nil
        defer { loading = false }
        do { try await library.loadModels(selection: selection) }
        catch is CancellationError { }
        catch { self.error = error.localizedDescription }
    }
}
struct CloudSourcePassagesView: View {
    let sourceID: String
    var focus: String? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var source = CloudJSON.null
    @State private var segments: [SourceSegment] = []
    @State private var error: String?
    @State private var original: URL?
    @State private var opening = false
    @State private var prepareObjectives = false
    @State private var importError: String?
    var body: some View {
        ScrollViewReader { proxy in
            SourceDetailContent(title: source.value("title").string ?? library.sources.first { $0.text("id") == sourceID }?.text("title") ?? "Source", importedAt: CloudDates.date(source.text("createdAt")), segments: segments,
                reviewNotes: source.value("reviewNotes").array.compactMap(\.string), error: error, isReady: source != .null, isOpening: opening) {
                opening = true; error = nil
                Task {
                    defer { opening = false }
                    do { original = try await library.downloadSource(sourceID) }
                    catch is CancellationError { }
                    catch { self.error = error.localizedDescription }
                }
            }
            .task {
                do {
                    source = try await library.client.json("/api/v1/sources/" + sourceID)
                    error = source.value("error").string
                    let values = try await library.client.pages(CloudJSON.self, path: "/api/v1/sources/\(sourceID)/passages")
                    if let focus, !values.contains(where: { $0.text("id") == focus }) { throw CloudFailure(code: "PASSAGE_UNAVAILABLE", message: "This source passage is unavailable.") }
                    segments = values.map { SourceSegment(id: $0.text("id"), page: $0.value("page") == .null ? nil : $0.value("page").int, section: $0.value("section").string, text: $0.text("text")) }
                }
                catch { self.error = error.localizedDescription }
            }
            .onChange(of: segments.count) { if let focus { proxy.scrollTo(focus) } }
            .toolbar {
                if source.text("status") == "ready", !library.drafts.contains(where: { $0.text("sourceID") == sourceID }) {
                    let selection = library.selection(for: "import")
                    let key = "import-source-" + sourceID
                    Menu {
                        Toggle("Prepare objectives with GPT-6.1 Terra", isOn: $prepareObjectives)
                            .menuActionDismissBehavior(.disabled)
                        Button("Import notes", systemImage: "square.and.arrow.down") {
                            let includeObjectives = prepareObjectives
                            library.perform(key, reportError: { importError = $0 }) {
                                guard let subject = library.activeSubject, subject.id == UUID(uuidString: source.text("subjectID")) else {
                                    throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this subject to import your notes.")
                                }
                                var fields: [String: CloudJSON] = ["sourceID": .string(sourceID), "selection": selection.json]
                                if includeObjectives { fields["objectiveSelection"] = selection.forTutor.json }
                                _ = try await library.mutate("/api/v1/subjects/\(subject.id.uuidString.lowercased())/imports", fields: fields)
                            }
                        }
                    } label: {
                        ActionProgressLabel(title: "Import notes", systemImage: "square.and.arrow.down", isBusy: library.busyActions.contains(key))
                    }
                    .disabled(library.busyActions.contains(key))
                    .onChange(of: selection.funding, initial: true) { _, funding in prepareObjectives = funding == "chatgpt" }
                }
            }
            .errorAlert("Knowledge", message: $importError)
        }.quickLookPreview($original)
    }
}
