import CryptoKit
import Foundation
import SwiftUI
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
    @Binding var showAccount: Bool
    var selectedPages = false
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var loadingKey: String?
    @State private var error: String?
    private var key: String { selection.funding + (selection.connectionID?.uuidString ?? "") }
    private var connected: Bool { TutorStartController.configured(selection, in: library) }
    var body: some View {
        Section {
            if connected {
                choice(false, title: "Study guide",
                       detail: "Open a question or section with Tutor after you save. Lessons are ungraded.")
                choice(true, title: "Prepare learning objectives",
                       detail: selectedPages ? "Choose all pages to use this option." :
                        "Add a concept map and let Tutor check your skills. Takes longer and uses more of your AI allowance.")
                    .disabled(selectedPages)
                DisclosureGroup {
                    if typeSize.isAccessibilitySize { options.pickerStyle(.inline) }
                    else { options }
                    ReloadModelsButton(isLoading: loadingKey == key) { await reload() }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                        .foregroundStyle(Color(.label))
                    if let error { InlineErrorMessage(message: error) }
                } label: {
                    LabeledContent("Analysis", value: library.aiSelectionSummary(selection.json))
                }
                if prepareObjectives {
                    LabeledContent("After saving", value: library.aiSelectionSummary(selection.forTutor.json))
                }
            } else {
                Text(library.apiEnabled ? "Choose how to fund analysis before importing." : "Connect ChatGPT before importing.")
                    .foregroundStyle(.secondary)
                Button("Set up AI") { showAccount = true }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .foregroundStyle(Color(.label))
            }
        } header: {
            Text("How to study")
        }
        .onChange(of: key) { error = nil }
        .onChange(of: selection.model) {
            if !RecallPreparationReasoning.options(for: selection.model).contains(where: { $0.rawValue == selection.reasoning }) {
                selection.reasoning = "automatic"
            }
        }
    }

    private func choice(_ assessed: Bool, title: String, detail: String) -> some View {
        let selected = assessed == prepareObjectives
        return Button {
            prepareObjectives = assessed
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.headline)
                    Text(detail).font(.subheadline).foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 3)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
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
    @Environment(CloudLibraryStore.self) private var library
    @State private var reader = SourcePassageReader()
    private var source: CloudJSON { reader.source }
    @State private var request: SourcePreviewRequest?

    var body: some View {
        let title = source.value("title").string ?? library.sources.first { $0.text("id") == sourceID }?.text("title") ?? "Source"
        SourceDetailContent(title: title, reader: reader, focus: focus, quote: quote,
                            openingPage: request.map { $0.page ?? 0 }) { page in
            request = SourcePreviewRequest(sourceID: sourceID, page: page)
        }
        .id(sourceID)
        .loadPassages(sourceID, into: reader)
        .modifier(SourcePreview(request: $request, enabled: source.cloudID == sourceID))
    }
}
