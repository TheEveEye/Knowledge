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

    static func sourceKind(files: [URL], photoCount: Int) throws -> String {
        if photoCount == 0, files.count == 1, let file = files.first,
           let kind = ["pdf": "pdf", "txt": "text", "text": "text", "md": "markdown", "markdown": "markdown"][file.pathExtension.lowercased()] {
            return kind
        }
        guard (1...32).contains(files.count + photoCount),
              files.allSatisfy({ ["heic", "heif", "png", "jpg", "jpeg"].contains($0.pathExtension.lowercased()) }) else {
            throw CloudFailure(code: "SOURCE_UNSUPPORTED", message: "Choose one PDF or text file, or up to 32 HEIC, JPEG or PNG images.")
        }
        return "images"
    }

    @concurrent static func collect(files: [URL], photos: [PhotosPickerItem]) async throws -> Upload {
        let kind = try sourceKind(files: files, photoCount: photos.count)
        if kind != "images", let file = files.first {
            return Upload(data: try await read(file), title: file.deletingPathExtension().lastPathComponent, kind: kind)
        }
        let count = files.count + photos.count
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
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var loadingKey: String?
    @State private var error: String?
    @Binding var showAccount: Bool
    private var key: String { selection.funding + (selection.connectionID?.uuidString ?? "") }
    private var connected: Bool { TutorStartController.configured(selection, in: library) }
    var body: some View {
        Section("AI settings") {
            if connected {
                LabeledContent("Funding", value: library.aiSelectionSummary(selection.json, includeModel: false))
                if typeSize.isAccessibilitySize { options.pickerStyle(.inline) }
                else { options }
                ReloadModelsButton(isLoading: loadingKey == key) { await reload() }
                Toggle("Prepare learning objectives", isOn: $prepareObjectives)
                if prepareObjectives {
                    LabeledContent("Tutor", value: library.aiSelectionSummary(selection.forTutor.json))
                }
            } else {
                Text(library.apiEnabled ? "Choose how to fund analysis before importing." : "Connect ChatGPT before importing.")
                    .foregroundStyle(.secondary)
                Button("Set up AI") { showAccount = true }
            }
            if let error { InlineErrorMessage(message: error) }
        }
        .onChange(of: selection.model) {
            if !RecallPreparationReasoning.options(for: selection.model).contains(where: { $0.rawValue == selection.reasoning }) {
                selection.reasoning = "automatic"
            }
        }
    }

    @ViewBuilder private var options: some View {
        ModelPicker(title: "Model", selection: $selection.model)
        let efforts = RecallPreparationReasoning.options(for: selection.model)
        if efforts.count > 1 {
            Picker("Reasoning", selection: $selection.reasoning) {
                ForEach(efforts, id: \.self) { Text($0.title).tag($0.rawValue) }
            }
        }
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
    var quote = ""
    var onImportCreated: ((UUID) -> Void)? = nil
    @Environment(CloudLibraryStore.self) private var library
    @State private var reader = SourcePassageReader()
    private var source: CloudJSON { reader.source }
    @State private var original: SourcePreviewFile?
    @State private var downloadError: String?
    @State private var openingPage: Int?
    @State private var prepareObjectives = false
    @State private var importError: String?
    @State private var visible = false
    @State private var confirmation: SourceImport?

    private struct SourceImport {
        let selection: CloudSelection
        let includeObjectives: Bool
        let subject: CloudSubject
        var materialsOnly = false
        var rereadOriginal = false
    }

    private var canStartImport: Bool {
        source.text("status") == "ready" && !library.drafts.contains {
            $0.text("sourceID") == sourceID && $0.text("status") != "saved"
        }
    }

    var body: some View {
        let title = source.value("title").string ?? library.sources.first { $0.text("id") == sourceID }?.text("title") ?? "Source"
        SourceDetailContent(title: title, reader: reader, focus: focus, quote: quote, openingPage: openingPage) { page in
            openingPage = page ?? 0
            downloadError = nil
        }
        .id(sourceID)
        .loadPassages(sourceID, into: reader)
        .task(id: openingPage) {
            guard let page = openingPage else { return }
            defer { openingPage = nil }
            do {
                let file = try await library.downloadSource(sourceID, page: page == 0 ? nil : page)
                try Task.checkCancellation()
                guard library.activeSubjectID == UUID(uuidString: source.text("subjectID")) else { return }
                original = file
            } catch is CancellationError { }
            catch { if !Task.isCancelled { downloadError = error.localizedDescription } }
        }
        .toolbar {
            if canStartImport, let subject = library.activeSubject {
                let selection = library.selection(for: "import")
                let key = "import-source-" + sourceID
                Menu {
                    if library.supportsMaterials {
                        Button("Review materials", systemImage: "books.vertical") {
                            library.perform(key, reportError: { importError = $0 }) {
                                try await startImport(SourceImport(selection: selection, includeObjectives: false, subject: subject, materialsOnly: true))
                            }
                        }
                    }
                    Section(library.aiSelectionSummary(selection.json)) {
                        Toggle("Prepare objectives with GPT-6.1 Terra", isOn: $prepareObjectives)
                            .menuActionDismissBehavior(.disabled)
                        let reread = library.supportsMaterials && reader.readings?.passages.contains { $0.id.hasPrefix("original-") } == true
                        Button(reread ? "Read original with AI" : "Analyze stored reading", systemImage: "square.and.arrow.down") {
                            confirmation = SourceImport(selection: selection, includeObjectives: prepareObjectives, subject: subject, rereadOriginal: reread)
                        }
                        if !reread, library.supportsRegroup, ["pdf", "images"].contains(source.text("kind")) {
                            Button("Read original again with AI", systemImage: "doc.viewfinder") {
                                confirmation = SourceImport(selection: selection, includeObjectives: prepareObjectives, subject: subject, rereadOriginal: true)
                            }
                        }
                    }
                } label: {
                    ActionProgressLabel(title: "Review or reanalyze source", systemImage: "doc.text.magnifyingglass",
                                        isBusy: library.busyActions.contains(key), busyTitle: "Preparing review…")
                }
                .disabled(library.busyActions.contains(key))
                .onChange(of: selection.funding, initial: true) { _, funding in prepareObjectives = funding == "chatgpt" }
                .confirmationDialog("Import notes into \(subject.name)?", isPresented: Binding(
                    get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }
                ), titleVisibility: .visible, presenting: confirmation) { approved in
                    Button(approved.rereadOriginal ? "Read a new copy with AI" : "Import notes") {
                        library.perform(key, reportError: { importError = $0 }) {
                            try await startImport(approved)
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: { approved in
                    let funding = library.aiSelectionSummary(approved.selection.json)
                    let summary = approved.includeObjectives ? "\(funding) · Prepare objectives with GPT-6.1 Terra" : funding
                    if approved.rereadOriginal && library.supportsRegroup {
                        Text("\(summary)\nCreates a separate draft from the original pages. Your saved version stays in place. Choose what to add before saving.")
                    } else {
                        Text(summary)
                    }
                }
            }
        }
        .errorAlert("Knowledge", message: $importError)
        .errorAlert("Open original", message: $downloadError)
        .quickLookPreview(Binding(
            get: { original?.url },
            set: { url in
                if url == nil {
                    original?.remove()
                    original = nil
                }
            }
        ))
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }

    private func startImport(_ approved: SourceImport) async throws {
        let selection = approved.selection
        guard canStartImport, let subject = library.activeSubject, subject.id == approved.subject.id,
              subject.id == UUID(uuidString: source.text("subjectID")), source.cloudID == sourceID else {
            throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this source before importing your notes.")
        }
        guard approved.materialsOnly || (selection == library.selection(for: "import") && TutorStartController.configured(selection, in: library)) else {
            throw CloudFailure(code: "SELECTION_CHANGED", message: "Check your import settings before trying again.")
        }
        var fields: [String: CloudJSON] = ["sourceID": .string(sourceID), "selection": selection.json]
        if approved.materialsOnly { fields["materialsOnly"] = .bool(true) }
        if approved.rereadOriginal { fields["rereadOriginal"] = .bool(true) }
        if approved.includeObjectives { fields["objectiveSelection"] = selection.forTutor.json }
        let receipt = try await library.mutate("/api/v1/subjects/\(subject.id.uuidString.lowercased())/imports", fields: fields)
        if let onImportCreated, visible, library.activeSubjectID == subject.id,
           let id = UUID(uuidString: receipt.text("importID")) {
            onImportCreated(id)
        }
    }
}
