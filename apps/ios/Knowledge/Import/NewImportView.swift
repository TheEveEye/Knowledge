import SwiftUI
import PhotosUI
import Observation
import UIKit
import UniformTypeIdentifiers

extension View {
    func newImportSheet(isPresented: Binding<Bool>, subjectID: UUID, openDraft: @escaping (UUID) -> Void) -> some View {
        modifier(NewImportSheet(isPresented: isPresented, subjectID: subjectID, openDraft: openDraft))
    }
}

private struct NewImportSheet: ViewModifier {
    @Binding var isPresented: Bool
    let subjectID: UUID
    let openDraft: (UUID) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var uploaded: UUID?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented, onDismiss: {
            // Wait for the sheet to leave before pushing onto the presenting stack.
            guard let id = uploaded else { return }
            uploaded = nil
            guard library.activeSubjectID == subjectID else { return }
            openDraft(id)
        }) {
            if UIDevice.current.userInterfaceIdiom == .pad {
                NewImportView(subjectID: subjectID, onCreated: { uploaded = $0 })
            } else {
                NewImportView(subjectID: subjectID)
            }
        }
    }
}

struct NewImportView: View {
    private enum InputField: Hashable {
        case title, notes
    }

    private enum Source: String {
        case files = "Files", photos = "Photos", text = "Paste text"
    }

    let subjectID: UUID
    var onCreated: ((UUID) -> Void)? = nil
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var source = Source.files
    @State private var selectedFiles: [URL] = []
    @State private var fileRevision = UUID()
    @State private var document: ImportPDF?
    @State private var documentError: String?
    @State private var pages: PDFReadingPages?
    @State private var showingPages = false
    @State private var pendingPages: PDFReadingPages?
    @State private var selectedPhotos: [PhotosPickerItem] = []
    @State private var showFiles = false
    @State private var confirmingDiscard = false
    @State private var confirmingSource = false
    @State private var titleInput = ImportTextInput()
    @State private var notesInput = ImportTextInput()
    @State private var createdImportID: UUID?
    @State private var error: String?
    @State private var isPreparing = false
    @State private var cloudSelection = CloudSelection()
    @State private var prepareObjectives = false
    @State private var pendingAnalysis: CloudSelection?
    @State private var pendingObjectives = false
    @State private var didLoadSelection = false
    @State private var showAccount = false
    @FocusState private var focusedField: InputField?
    private var hasUnsavedInput: Bool {
        createdImportID == nil && (!titleInput.text.isEmpty || !notesInput.text.isEmpty ||
            !selectedFiles.isEmpty || !selectedPhotos.isEmpty)
    }
    private var fileTypes: [UTType] {
        [.pdf, .plainText, .text] + (library.supportsPhotoImport ? [.jpeg, .png, .heic, .heif] : [])
    }

    private var hasContent: Bool {
        switch source {
        case .files: !selectedFiles.isEmpty
        case .photos: !selectedPhotos.isEmpty
        case .text: !notesInput.text.trimmed.isEmpty
        }
    }

    private var hasOtherInput: Bool {
        (source != .files && !selectedFiles.isEmpty) ||
        (source != .photos && !selectedPhotos.isEmpty) ||
        (source != .text && !notesInput.text.isEmpty)
    }

    private var pdfFile: URL? {
        guard selectedFiles.count == 1, let file = selectedFiles.first, file.pathExtension.lowercased() == "pdf" else { return nil }
        return file
    }
    private var readingPages: PDFReadingPages? { source == .files && pdfFile != nil ? pages : nil }

    private var validation: String? {
        guard library.activeSubjectID == subjectID else { return "Reopen this subject to import your notes." }
        if titleInput.text.trimmed.utf16.count > 240 { return "Choose a title of at most 240 characters." }
        guard hasContent, source != .text else { return nil }
        if source == .files, pdfFile != nil, let documentError { return documentError }
        do {
            let kind = try CloudSourceReader.sourceKind(files: source == .files ? selectedFiles : [],
                                                        photoCount: source == .photos ? selectedPhotos.count : 0)
            if kind == "images", !library.supportsPhotoImport { return "Choose a PDF or text file." }
        } catch { return error.localizedDescription }
        return nil
    }

    private var canStart: Bool {
        !isPreparing && hasContent && validation == nil && (source != .files || pdfFile == nil || document?.file == pdfFile)
            && !(prepareObjectives && readingPages != nil)
    }

    private var inputPicker: some View {
        Picker("Source", selection: $source) {
            Text(Source.files.rawValue).tag(Source.files)
            if library.supportsPhotoImport || source == .photos { Text(Source.photos.rawValue).tag(Source.photos) }
            Text(Source.text.rawValue).tag(Source.text)
        }
    }

    @ViewBuilder private var fileInput: some View {
        Button { showFiles = true } label: {
            Label {
                Text(selectedFiles.isEmpty ? "Choose files" : "Change files")
                    .foregroundStyle(Color(.label))
                    .fixedSize(horizontal: false, vertical: true)
            } icon: { Image(systemName: "doc.badge.plus") }
        }
        ImportPageSelection(pages: $selectedFiles) { file, number in
            HStack {
                if selectedFiles.count > 1 { Text(number.formatted()).foregroundStyle(.secondary) }
                Text(file.lastPathComponent)
            }
            .accessibilityElement(children: .combine)
        }
        if let pdfFile, documentError == nil {
            if let document, document.file == pdfFile {
                if document.count > 1 {
                    Button { showingPages = true } label: {
                        LabeledContent("Pages to study", value: pages?.label ?? "All \(document.count) pages")
                    }
                    Text(pages == nil ? "Choose a chapter or exercise to start sooner."
                         : "Knowledge keeps the full PDF. Only your chosen pages go to the AI for this guide.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            } else {
                HStack { ProgressView(); Text("Checking PDF pages…") }
            }
        }
    }

    var body: some View {
        @Bindable var titleInput = titleInput
        @Bindable var notesInput = notesInput
        NavigationStack {
            let form = Form {
                Section {
                    if let subject = library.subjects.first(where: { $0.id == subjectID }) {
                        LabeledContent("Subject", value: subject.name)
                    }
                    if typeSize.isAccessibilitySize {
                        inputPicker.pickerStyle(.menu)
                    } else {
                        inputPicker.pickerStyle(.segmented)
                    }
                    if source == .files { fileInput }
                    if source == .photos { ImportPhotoSelection(selection: $selectedPhotos) }
                    if source == .text || hasContent || !titleInput.text.isEmpty {
                        TextField("Title (optional)", text: $titleInput.text, selection: $titleInput.selection)
                            .accessibilityLabel("Title (optional)")
                            .focused($focusedField, equals: .title)
                            .submitLabel(source == .text ? .next : .done)
                            .onSubmit { focusedField = source == .text ? .notes : nil }
                    }
                    if source == .text {
                        TextField("Notes to import", text: $notesInput.text, selection: $notesInput.selection, axis: .vertical)
                            .focused($focusedField, equals: .notes)
                            .lineLimit(nil)
                            .fixedSize(horizontal: false, vertical: true)
                            .scrollDisabled(true)
                            .frame(maxWidth: .infinity, minHeight: 140, alignment: .topLeading)
                            .contentShape(Rectangle())
                            .simultaneousGesture(
                                TapGesture().onEnded { focusedField = .notes }
                            )
                            .accessibilityLabel("Notes to import")
                            .id(InputField.notes)
                    }
                    if let validation { InlineErrorMessage(message: validation) }
                }
                CloudImportModelPicker(selection: $cloudSelection, prepareObjectives: $prepareObjectives,
                                       showAccount: $showAccount, selectedPages: readingPages != nil)
                if let error { Section { InlineErrorMessage(message: error).id("importError") } }
            }
            ScrollViewReader { reader in
                form
                    .onChange(of: focusedField) { _, field in
                        // Keep the first line above the keyboard's Paste and
                        // Done controls after advancing from the title.
                        if field == .notes, notesInput.text.isEmpty {
                            reader.scrollTo(InputField.notes, anchor: .center)
                        }
                    }
                    .onChange(of: error) { _, message in
                        if message != nil { reader.scrollTo("importError") }
                    }
            }
            .disabled(isPreparing)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaBar(edge: .bottom, spacing: 0) {
                if focusedField != nil {
                    HStack {
                        Button("Paste", systemImage: "doc.on.clipboard") {
                            UIApplication.shared.sendAction(#selector(UIResponder.paste(_:)), to: nil, from: nil, for: nil)
                        }
                        .labelStyle(.iconOnly)
                        Spacer()
                        Button("Done") { focusedField = nil }
                    }
                    .controlSize(.large)
                    .buttonStyle(.glass)
                    .foregroundStyle(Color(.label))
                    .padding(.horizontal)
                    .padding(.vertical, 8)
                }
            }
            .navigationTitle("Add material")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        if hasUnsavedInput { confirmingDiscard = true }
                        else { dismiss() }
                    }
                    .keyboardShortcut(.cancelAction)
                    .disabled(isPreparing)
                    .alert("Discard this import?", isPresented: $confirmingDiscard) {
                        Button("Discard", role: .destructive) { dismiss() }
                        Button("Keep editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Import", busyTitle: "Importing…", isBusy: isPreparing) {
                        pendingAnalysis = cloudSelection
                        pendingObjectives = prepareObjectives
                        pendingPages = readingPages
                        confirmingSource = true
                    }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!canStart || !TutorStartController.configured(cloudSelection, in: library))
                    .alert(pendingObjectives ? "Prepare learning objectives?" : "Create a study guide?", isPresented: $confirmingSource) {
                        Button("Import") { prepare() }
                        Button("Keep editing", role: .cancel) {}
                    } message: {
                        Text(confirmationText)
                    }
                }
            }
            .fileImporter(isPresented: $showFiles, allowedContentTypes: fileTypes,
                          allowsMultipleSelection: library.supportsPhotoImport) { result in
                do {
                    let files = try result.get()
                    guard !files.isEmpty else { return }
                    fileRevision = UUID()
                    document = nil
                    documentError = nil
                    pages = nil
                    selectedFiles = files
                    error = nil
                }
                catch { if (error as? CocoaError)?.code != .userCancelled { self.error = error.localizedDescription } }
            }
            .onChange(of: source) { focusedField = nil; error = nil }
            .onChange(of: selectedFiles) {
                error = nil
                if pdfFile == nil { document = nil; documentError = nil; pages = nil }
            }
            .task(id: fileRevision) {
                guard let url = pdfFile, document == nil else { return }
                do {
                    let pdf = try await ImportPDF.open(url)
                    if !Task.isCancelled, url == pdfFile { document = pdf }
                } catch {
                    if !Task.isCancelled, url == pdfFile { documentError = error.localizedDescription }
                }
            }
            .sheet(isPresented: $showingPages) {
                if let document {
                    PDFPagePicker(data: document.data, total: document.count, current: pages) { selection in
                        pages = selection.whole ? nil : selection
                    }
                }
            }
            .onChange(of: readingPages) { if readingPages != nil { prepareObjectives = false } }
            .onChange(of: selectedPhotos) { error = nil }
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
        .sheet(isPresented: $showAccount) { CloudChatGPTAccountView() }
        .interactiveDismissDisabled(isPreparing || hasUnsavedInput)
        .onAppear {
            if !didLoadSelection {
                cloudSelection = library.selection(for: "import")
                didLoadSelection = true
            }
        }
        .onChange(of: library.preferences) { _, _ in
            let selected = library.selection(for: "import")
            if showAccount || selected.connectionID != cloudSelection.connectionID || selected.funding != cloudSelection.funding {
                cloudSelection = selected
            }
        }
        .onChange(of: cloudSelection.funding) { prepareObjectives = false }
        .onChange(of: cloudSelection.connectionID) { prepareObjectives = false }
    }
    private var confirmationText: String {
        var lines: [String] = []
        if let analysis = pendingAnalysis {
            if let pendingPages {
                lines.append("Knowledge will save the entire PDF and send only " + pendingPages.label.lowercased()
                             + " for analysis using " + library.aiSelectionSummary(analysis.json) + ".")
            } else {
                lines.append("Knowledge will send this material for analysis using " + library.aiSelectionSummary(analysis.json) + ".")
            }
            if pendingObjectives {
                lines.append("After you save, Knowledge will use " + library.aiSelectionSummary(analysis.forTutor.json) +
                             " to prepare skills for Tutor to assess. This uses additional AI allowance.")
            } else {
                lines.append("Review the guide before saving. Lessons from these sections are ungraded.")
            }
        }
        if hasOtherInput { lines.append("Input in the other tabs will be discarded after a successful import.") }
        return lines.joined(separator: "\n")
    }

    private func prepare() {
        guard canStart else { return }
        guard pendingAnalysis == cloudSelection, pendingObjectives == prepareObjectives, pendingPages == readingPages,
              TutorStartController.configured(cloudSelection, in: library) else {
            error = "The import settings changed. Check them before importing."
            return
        }
        isPreparing = true
        focusedField = nil
        error = nil
        let selection = cloudSelection, includeObjectives = prepareObjectives
        let files = source == .files ? selectedFiles : []
        let pdf = source == .files && pdfFile != nil ? document : nil
        let requestedPages = readingPages
        let photos = source == .photos ? selectedPhotos : []
        let title = titleInput.text.trimmed
        let notes = source == .text ? notesInput.text : nil
        Task {
            defer { isPreparing = false }
            do {
                guard library.activeSubjectID == subjectID else { throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this subject to import your notes.") }
                let upload: CloudSourceReader.Upload
                if let notes {
                    upload = .init(data: Data(notes.utf8), title: "Pasted notes", kind: "text")
                } else if let pdf {
                    upload = .init(data: pdf.data, title: pdf.file.deletingPathExtension().lastPathComponent, kind: "pdf")
                } else {
                    upload = try await CloudSourceReader.collect(files: files, photos: photos)
                }
                try Task.checkCancellation()
                guard library.activeSubjectID == subjectID else { throw CloudFailure(code: "SUBJECT_CHANGED", message: "Reopen this subject to import your notes.") }
                guard cloudSelection == selection, includeObjectives == prepareObjectives, requestedPages == readingPages,
                      TutorStartController.configured(selection, in: library) else {
                    throw CloudFailure(code: "SELECTION_CHANGED", message: "AI settings changed. Check them before importing.")
                }
                let id = try await library.upload(data: upload.data, title: title.isEmpty ? upload.title : title, kind: upload.kind,
                                                  selection: selection, prepareObjectives: includeObjectives, photos: upload.photos,
                                                  readingPages: requestedPages)
                if let onCreated {
                    onCreated(id)
                    dismiss()
                } else {
                    createdImportID = id
                }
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
                .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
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
