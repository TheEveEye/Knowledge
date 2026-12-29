import SwiftUI

/// A different set of pages always creates a separate reading. Keep the
/// earlier draft or approved edition intact, including student corrections.
struct MorePDFPages: View {
    let source: CloudJSON
    let current: PDFReadingPages
    @Environment(CloudLibraryStore.self) private var library
    @State private var document: Data?
    @State private var pages: PDFReadingPages?
    @State private var choosing = false
    @State private var pending: CloudSelection?
    @State private var confirming = false
    @State private var creating = false
    @State private var created: UUID?
    @State private var error: String?
    @State private var previewRequest: UUID?
    @State private var account = false

    private var selection: CloudSelection { library.selection(for: "import") }
    private var configured: Bool { TutorStartController.configured(selection, in: library) }

    var body: some View {
        Form {
            Section {
                Text(source.text("title")).font(.headline)
                LabeledContent("Current guide", value: current.label)
            } footer: {
                Text("Create a separate guide from the saved PDF. Your current reading and corrections stay in place.")
            }
            Section {
                if current.first > 1 {
                    Button("Include page \(current.first - 1)") {
                        propose(PDFReadingPages(first: current.first - 1, last: current.last, total: current.total))
                    }
                }
                Button("Choose pages") {
                    error = nil
                    pages = nil
                    pending = selection
                    previewRequest = UUID()
                }
                Button("Read the entire PDF") {
                    propose(PDFReadingPages(first: 1, last: current.total, total: current.total))
                }
            } footer: {
                Text("Start at a section heading. After analysis, choose which sections to save.")
            }
            .tint(.primary)
            .disabled(!configured || creating || previewRequest != nil)
            if previewRequest != nil { ProgressView("Opening PDF…") }
            if creating { ProgressView("Creating draft…") }
            Section("Analysis") {
                if configured { Text(library.aiSelectionSummary(selection.json)) }
                else { Button("Set up AI") { account = true } }
            }
            if let error { InlineErrorMessage(message: error) }
        }
        .navigationTitle("Study more pages")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: previewRequest) {
            guard let request = previewRequest else { return }
            defer { if request == previewRequest { previewRequest = nil } }
            do {
                let file = try await library.sourceBytes(source.cloudID)
                try Task.checkCancellation()
                guard file.ext == "pdf", request == previewRequest,
                      library.activeSubjectID == UUID(uuidString: source.text("subjectID")) else { return }
                document = file.data
                choosing = true
            } catch is CancellationError {} catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
        .sheet(isPresented: $account) { CloudChatGPTAccountView() }
        .sheet(isPresented: $choosing, onDismiss: {
            document = nil
            if let pages {
                if pages == current { error = "These pages are already in your guide. Choose a different range." }
                else { confirming = true }
            }
        }) {
            if let document {
                PDFPagePicker(data: document, total: current.total, current: current) { pages = $0 }
            }
        }
        .alert("Create another study guide?", isPresented: $confirming) {
            Button("Analyze") { create() }
            Button("Cancel", role: .cancel) {}
        } message: {
            if let pending, let pages {
                Text("Knowledge will send " + pages.label.lowercased() + " for analysis using "
                     + library.aiSelectionSummary(pending.json) + ". Your previous reading stays unchanged.")
            }
        }
        .navigationDestination(item: $created) { id in
            CloudImportReviewView(importID: id.uuidString.lowercased())
        }
    }

    private func propose(_ selection: PDFReadingPages?) {
        guard let selection else { return }
        pages = selection
        pending = self.selection
        confirming = true
    }

    private func create() {
        guard let pages, let pending, pending == selection, configured,
              let subject = library.activeSubjectID, subject == UUID(uuidString: source.text("subjectID")) else {
            error = "Your subject or analysis settings changed. Check them before continuing."
            return
        }
        creating = true
        error = nil
        Task {
            defer { creating = false }
            var fields: [String: CloudJSON] = ["sourceID": .string(source.cloudID), "selection": pending.json,
                                               "rereadOriginal": .bool(true)]
            fields["readingPages"] = pages.json
            do {
                let path = "/api/v1/subjects/" + subject.uuidString.lowercased() + "/imports"
                let receipt = try await library.mutate(path, fields: fields)
                guard let id = UUID(uuidString: receipt.text("importID")) else { throw KnowledgeAccountError.invalidResponse }
                library.scheduleRefresh()
                if subject == library.activeSubjectID { created = id }
            } catch is CancellationError {} catch { self.error = error.localizedDescription }
        }
    }
}
