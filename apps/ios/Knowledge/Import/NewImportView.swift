import SwiftUI
import PhotosUI
import Observation
import UIKit
import UniformTypeIdentifiers

struct NewImportView: View {
    private enum InputField: Hashable {
        case title, notes
    }

    let subjectID: UUID
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var useFile = true
    @State private var selectedFiles: [URL] = []
    @State private var selectedPhotos: [PhotosPickerItem] = []
    @State private var showFiles = false
    @State private var confirmingDiscard = false
    @State private var titleInput = ImportTextInput()
    @State private var notesInput = ImportTextInput()
    @State private var createdImportID: UUID?
    @State private var error: String?
    @State private var isPreparing = false
    @State private var cloudSelection = CloudSelection()
    @State private var prepareObjectives = true
    @State private var didLoadSelection = false
    @FocusState private var focusedField: InputField?
    private var hasUnsavedInput: Bool {
        createdImportID == nil && (!titleInput.text.isEmpty || !notesInput.text.isEmpty ||
            !selectedFiles.isEmpty || !selectedPhotos.isEmpty)
    }
    private var fileTypes: [UTType] {
        [.pdf, .plainText, .text] + (library.supportsPhotoImport ? [.jpeg, .png, .heic, .heif] : [])
    }
    var body: some View {
        @Bindable var titleInput = titleInput
        @Bindable var notesInput = notesInput
        NavigationStack {
            let form = Form {
                Section {
                    Picker("Input", selection: $useFile) {
                        Text("File").tag(true); Text("Paste text").tag(false)
                    }.pickerStyle(.segmented)
                    if useFile {
                        Button { showFiles = true } label: {
                            Label { Text("Choose files").foregroundStyle(.primary) } icon: { Image(systemName: "doc.badge.plus") }
                        }
                        if library.supportsPhotoImport {
                            PhotosPicker(selection: $selectedPhotos, maxSelectionCount: 32, selectionBehavior: .ordered,
                                         matching: .images, preferredItemEncoding: .current) {
                                Label { Text("Choose photos").foregroundStyle(.primary) } icon: { Image(systemName: "photo.on.rectangle") }
                            }
                            .onChange(of: selectedPhotos) { _, photos in
                                if !photos.isEmpty { selectedFiles = []; error = nil }
                            }
                            if !selectedPhotos.isEmpty {
                                LabeledContent("Selected photos", value: selectedPhotos.count.formatted())
                            }
                        }
                        ForEach(Array(selectedFiles.enumerated()), id: \.element) { index, file in
                            HStack {
                                Text("\(index + 1)").foregroundStyle(.secondary)
                                Text(file.lastPathComponent)
                            }
                            .contextMenu {
                                if index > 0 {
                                    Button("Move up", systemImage: "arrow.up") { selectedFiles.swapAt(index, index - 1) }
                                }
                                if index + 1 < selectedFiles.count {
                                    Button("Move down", systemImage: "arrow.down") { selectedFiles.swapAt(index, index + 1) }
                                }
                                Button("Remove", systemImage: "minus.circle", role: .destructive) { selectedFiles.remove(at: index) }
                            }
                        }
                    } else {
                        TextField("Title (optional)", text: $titleInput.text, selection: $titleInput.selection)
                            .accessibilityLabel("Title (optional)")
                            .focused($focusedField, equals: .title)
                        TextField("Notes to import", text: $notesInput.text, selection: $notesInput.selection, axis: .vertical)
                            .focused($focusedField, equals: .notes)
                            .lineLimit(nil)
                            .fixedSize(horizontal: false, vertical: true)
                            .scrollDisabled(true)
                            .frame(maxWidth: .infinity, minHeight: 200, alignment: .topLeading)
                            .contentShape(Rectangle())
                            .simultaneousGesture(
                                TapGesture().onEnded { focusedField = .notes }
                            )
                            .accessibilityLabel("Notes to import")
                    }
                } header: { Text("Your notes") }
                CloudImportModelPicker(selection: $cloudSelection, prepareObjectives: $prepareObjectives)
                if let error { Section { InlineErrorMessage(message: error).id("importError") } }
            }
            ScrollViewReader { reader in
                form.onChange(of: error) { _, message in
                    if message != nil { reader.scrollTo("importError") }
                }
            }
            .disabled(isPreparing)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if focusedField != nil {
                    HStack {
                        Button("Paste", systemImage: "doc.on.clipboard") {
                            UIApplication.shared.sendAction(
                                #selector(UIResponder.paste(_:)), to: nil, from: nil, for: nil
                            )
                        }
                            .labelStyle(.iconOnly)
                            .buttonStyle(.glass)
                            .controlSize(.large)
                        Spacer()
                        Button("Done") { focusedField = nil }
                            .buttonStyle(.glass)
                            .controlSize(.large)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
            }
            .navigationTitle("Import notes")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        if hasUnsavedInput { confirmingDiscard = true }
                        else { dismiss() }
                    }
                    .disabled(isPreparing)
                    .alert("Discard this import?", isPresented: $confirmingDiscard) {
                        Button("Discard", role: .destructive) { dismiss() }
                        Button("Keep editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action: prepare) {
                        ActionProgressLabel(title: "Extract concepts", systemImage: "sparkles", isBusy: isPreparing, style: .toolbar)
                    }
                        .accessibilityLabel("Extract concepts")
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderedProminent)
                        .disabled(isPreparing || !TutorStartController.configured(cloudSelection, in: library)
                                  || (useFile ? selectedFiles.isEmpty && selectedPhotos.isEmpty : notesInput.text.trimmed.isEmpty))
                }
            }
            .fileImporter(isPresented: $showFiles, allowedContentTypes: fileTypes,
                          allowsMultipleSelection: library.supportsPhotoImport) { result in
                do {
                    let files = try result.get()
                    guard !files.isEmpty else { return }
                    selectedFiles = files
                    selectedPhotos = []
                    error = nil
                }
                catch { if (error as? CocoaError)?.code != .userCancelled { self.error = error.localizedDescription } }
            }
            .navigationDestination(item: $createdImportID) { id in
                CloudImportReviewView(importID: id.uuidString.lowercased())
            }
            .onChange(of: createdImportID) { previous, current in
                // A native back-button tap or completed swipe keeps the created draft
                // and closes the creation flow instead of returning to the input form.
                if previous != nil, current == nil { dismiss() }
            }
        }
        .modifier(ImportChatHost())
        .interactiveDismissDisabled(isPreparing || hasUnsavedInput)
        .onAppear {
            if !didLoadSelection {
                cloudSelection = library.selection(for: "import")
                prepareObjectives = cloudSelection.funding == "chatgpt"
                didLoadSelection = true
            }
        }
        .onChange(of: library.preferences) { _, _ in
            let selected = library.selection(for: "import")
            if selected.connectionID != cloudSelection.connectionID || selected.funding != cloudSelection.funding { cloudSelection = selected }
        }
        .onChange(of: cloudSelection.funding) { _, funding in prepareObjectives = funding == "chatgpt" }
    }
    private func prepare() {
        guard !isPreparing else { return }
        isPreparing = true
        focusedField = nil
        error = nil
        let selection = cloudSelection, includeObjectives = prepareObjectives
        Task {
            defer { isPreparing = false }
            do {
                guard library.activeSubjectID == subjectID else { throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this subject to import your notes.") }
                let upload: CloudSourceReader.Upload
                if useFile {
                    upload = try await CloudSourceReader.collect(files: selectedFiles, photos: selectedPhotos)
                } else {
                    upload = .init(data: Data(notesInput.text.utf8), title: titleInput.text.trimmed.isEmpty ? "Pasted notes" : titleInput.text, kind: "text")
                }
                try Task.checkCancellation()
                guard library.activeSubjectID == subjectID else { throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this subject to import your notes.") }
                createdImportID = try await library.upload(data: upload.data, title: upload.title, kind: upload.kind,
                                                           selection: selection, prepareObjectives: includeObjectives, photos: upload.photos)
            } catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}

@MainActor @Observable private final class ImportTextInput {
    var text = ""
    var selection: TextSelection?
}

struct ImportDraftLabel: View {
    let title: String
    let status: String
    let isActive: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.headline)
            ActionProgressLabel(title: status, isBusy: isActive, style: .status)
                .font(.caption).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(isActive ? "Import in progress" : "")
    }
}

struct ImportDraftActionsMenu: View {
    let onDiscard: () -> Void
    let isDiscarding: Bool
    @State private var confirmingDiscard = false

    var body: some View {
        Menu {
            Button("Discard Draft", systemImage: "trash", role: .destructive) { confirmingDiscard = true }
        } label: {
            ActionProgressLabel(title: "Draft actions", systemImage: "ellipsis", isBusy: isDiscarding, style: .toolbar)
        }
        .accessibilityLabel("Draft actions")
        .labelStyle(.iconOnly)
        .modifier(DiscardDraftConfirmation(isPresented: $confirmingDiscard, onDiscard: onDiscard))
    }
}
