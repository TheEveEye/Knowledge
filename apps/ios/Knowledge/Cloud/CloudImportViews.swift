import CryptoKit
import Foundation
import SwiftUI
import QuickLook
import PhotosUI

nonisolated enum CloudSourceReader {
    struct Upload: Sendable {
        let data: Data
        let title: String
        let kind: String
        var photos: [CloudJSON] = []
    }

    @concurrent static func collect(files: [URL], photos: [PhotosPickerItem]) async throws -> Upload {
        if files.count == 1, let file = files.first,
           let kind = ["pdf": "pdf", "txt": "text", "text": "text", "md": "markdown", "markdown": "markdown"][file.pathExtension.lowercased()] {
            return Upload(data: try await read(file), title: file.deletingPathExtension().lastPathComponent, kind: kind)
        }
        let count = files.count + photos.count
        guard (1...32).contains(count), files.allSatisfy({ ["heic", "heif", "png", "jpg", "jpeg"].contains($0.pathExtension.lowercased()) }) else {
            throw CloudFailure(code: "SOURCE_UNSUPPORTED", message: "Choose one PDF or text file, or up to 32 HEIC, JPEG or PNG images.")
        }
        var data = Data(), manifest: [CloudJSON] = []
        func append(_ page: Data, name: String) throws {
            guard name.utf16.count <= 160 else {
                throw CloudFailure(code: "PHOTO_NAMES_TOO_LONG", message: "Shorten each photo file name to 160 characters or fewer.")
            }
            guard !page.isEmpty, data.count + page.count <= 25 * 1024 * 1024 else {
                throw CloudFailure(code: "SOURCE_TOO_LARGE", message: "Choose nonempty photos totaling at most 25 MiB.")
            }
            manifest.append(.object(["name": .string(name), "byteCount": .number(page.count)]))
            data.append(page)
        }
        for file in files {
            try Task.checkCancellation()
            try append(try await read(file), name: file.lastPathComponent)
        }
        for (index, photo) in photos.enumerated() {
            try Task.checkCancellation()
            guard let page = try await photo.loadTransferable(type: Data.self) else {
                throw CloudFailure(code: "PHOTO_UNAVAILABLE", message: "Couldn’t load photo \(index + 1). Choose it again.")
            }
            try append(page, name: "Photo \(index + 1)")
        }
        return Upload(data: data, title: files.first?.deletingPathExtension().lastPathComponent ?? (count == 1 ? "Photo" : "\(count) photos"),
                      kind: "images", photos: manifest)
    }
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
    @State private var loadingKey: String?
    @State private var error: String?
    @State private var showAccount = false
    private var key: String { selection.funding + (selection.connectionID?.uuidString ?? "") }
    private var connected: Bool { TutorStartController.configured(selection, in: library) }
    var body: some View {
        Section(selection.funding == "chatgpt" ? "ChatGPT model" : "AI model") {
            if connected {
                ModelPicker(title: "Model", selection: $selection.model)
                let efforts = RecallPreparationReasoning.options(for: selection.model)
                if efforts.count > 1 {
                    Picker("Reasoning", selection: $selection.reasoning) {
                        ForEach(efforts, id: \.self) { Text($0.title).tag($0.rawValue) }
                    }
                }
                ReloadModelsButton(isLoading: loadingKey == key) { await reload() }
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
        .onChange(of: selection.model) {
            if !RecallPreparationReasoning.options(for: selection.model).contains(where: { $0.rawValue == selection.reasoning }) {
                selection.reasoning = "automatic"
            }
        }
        .sheet(isPresented: $showAccount) { KnowledgeAccountView() }
    }
    private func reload() async {
        let requestedKey = key
        guard loadingKey != requestedKey else { return }
        loadingKey = requestedKey
        error = nil
        defer { if loadingKey == requestedKey { loadingKey = nil } }
        do { try await library.loadModels(selection: selection) }
        catch is CancellationError { }
        catch { if loadingKey == requestedKey { self.error = error.localizedDescription } }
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
    @State private var downloadError: String?
    @State private var openingPage: Int?
    @State private var prepareObjectives = false
    @State private var importError: String?
    var body: some View {
        ScrollViewReader { proxy in
            SourceDetailContent(title: source.value("title").string ?? library.sources.first { $0.text("id") == sourceID }?.text("title") ?? "Source", importedAt: CloudDates.date(source.text("createdAt")), segments: segments,
                reviewNotes: source.value("reviewNotes").array.compactMap(\.string), error: error, isReady: source != .null, openingPage: openingPage,
                photos: source.value("photos").array.map { $0.text("name") }) { page in
                openingPage = page ?? 0; downloadError = nil
                Task {
                    defer { openingPage = nil }
                    do { original = try await library.downloadSource(sourceID, page: page) }
                    catch is CancellationError { }
                    catch { downloadError = error.localizedDescription }
                }
            }
            .task {
                do {
                    source = try await library.client.json("/api/v1/sources/" + sourceID)
                    error = source.value("error").string
                    let values = try await library.client.pages(CloudJSON.self, path: "/api/v1/sources/\(sourceID)/passages")
                    if let focus, !values.contains(where: { $0.text("id") == focus }) { throw CloudFailure(code: "PASSAGE_UNAVAILABLE", message: "This source passage is unavailable.") }
                    segments = values.map(SourceSegment.init)
                }
                catch { self.error = error.localizedDescription }
            }
            .onChange(of: segments.count) { if let focus { proxy.scrollTo(focus) } }
            .toolbar {
                if source.text("status") == "ready", !library.drafts.contains(where: { $0.text("sourceID") == sourceID && $0.text("status") != "saved" }) {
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
            .errorAlert("Open original", message: $downloadError)
        }.quickLookPreview($original)
    }
}
