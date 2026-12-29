import SwiftUI

struct CloudImportReviewView: View {
    let importID: String
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var editor: CloudImportEditor?
    @State private var finishedLoading = false
    @State private var error: String?
    @State private var saving = false
    @State private var pendingSaveJobID: String?
    @State private var requestingRecheck = false
    @State private var pendingRecheckVersion: Int?
    @State private var reviewDecision: CloudImportDecision?
    @State private var selection = ImportReviewSelection()
    @State private var batchReader = ImportBatchReader()
    @State private var reviewQuery = ""
    @State private var searching = false
    @State private var reviewReader = UUID()
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var reviewingItem: MaterialReviewSelection?
    @State private var sectionError: String?
    @State private var confirmingDiscard = false
    // Share the passage-review lock with the editor, including across windows.
    private var sectionKey: String {
        CloudImportEditor.Review.passage("section-selection").actionKey(for: importID)
    }
    private var changingSections: Bool { library.busyActions.contains(sectionKey) }
    private var sectionChoices: StudySectionChoices? {
        guard isGuide, let reviewVersion else { return nil }
        return StudySectionChoices(version: reviewVersion, apply: changeSections)
    }
    private var draft: CloudJSON { library.drafts.first { $0.text("id") == importID } ?? .null }
    private var source: CloudJSON? { library.sources.first { $0.text("id") == draft.text("sourceID") } }
    private var sourceTitle: String {
        source?.text("title")
            ?? library.allDrafts.first { $0.text("id") == importID }?.value("sourceTitle").string ?? "Notes"
    }
    private var job: CloudJSON? { library.currentJob(importID: importID) }
    private var rechecking: Bool {
        requestingRecheck || (pendingRecheckVersion ?? 0) > draft.value("version").int
    }
    private var acknowledging: Bool { editor?.acknowledging == true }
    private var materials: [CloudJSON] { draft.value("draft").value("materials").array }
    private var isGuide: Bool { draft.value("draft").value("guide").flag }
    private var hasSelection: Bool {
        (!isGuide && editor?.draft.includedCounts.isEmpty == false) || materials.contains { $0.value("selected").flag }
    }
    private var hasPendingSave: Bool {
        CloudImportDecision.hasPendingSave(library, importID: importID)
    }
    private var changingJob: Bool {
        guard let job else { return false }
        let id = job.text("id")
        return library.busyActions.contains {
            $0 == "import-control-" + id || $0 == "changeFunding-" + id || $0.hasPrefix("job-\(id)-")
        }
    }
    private var canDiscard: Bool {
        !committing && !changingSections && !hasPendingSave && !rechecking && !acknowledging &&
        !changingJob && editor?.chatEditing != true && !library.busyActions.contains("deleteDraft-" + importID)
    }
    private var reviewVersion: Int? {
        guard draft.text("status") == "review", draft.value("draft") != .null else { return nil }
        return draft.value("version").int
    }
    private var saveAcknowledged: Bool {
        guard let pendingSaveJobID else { return false }
        return draft.text("status") == "saved" || library.jobs.contains { $0.text("id") == pendingSaveJobID }
    }
    private var currentDecision: CloudImportDecision? {
        guard let editor, !committing, !rechecking else { return nil }
        return CloudImportDecision(library: library, editor: editor)
    }
    private var saveJob: CloudJSON? {
        library.jobs.first {
            $0.text("importID") == importID && $0.text("kind") == "prepareCommit" && ["queued", "running"].contains($0.text("status"))
        }
    }
    private var committing: Bool { saving || pendingSaveJobID != nil || saveJob != nil }
    private var saveProgress: String {
        guard let progress = saveJob?.value("progress") else { return "Saving…" }
        let total = progress.value("total").int
        let count = min(total, max(0, progress.value("completed").int))
        guard total > 0 else { return "Saving…" }
        switch progress.text("phase") {
        case "commit": return "Matching \(count)/\(total)"
        case "changedInferences": return "Checking \(count)/\(total)"
        default: return "Saving…"
        }
    }
    private var canShowChat: Bool {
        draft != .null && !isGuide && draft.text("status") != "saved" && !committing && !hasPendingSave && !rechecking && !acknowledging
            && !(sizeClass == .compact && searching)
    }
    private var screenTitle: String {
        switch draft.text("status") {
        case "review": sizeClass == .compact ? "Review" : "Review import"
        case "saved": "Saved import"
        default: "Import"
        }
    }

    var body: some View {
        Group {
            if draft.text("status") == "saved" {
                CloudSavedImport(title: sourceTitle, draft: draft)
            } else if draft.text("status") == "review", let editor {
                List {
                    ImportDraftProblem(editor: editor, error: $error)
                        .disabled(committing || hasPendingSave || rechecking || editor.chatEditing)
                    if let job, ["failed", "blocked", "paused"].contains(job.text("status")) { Section { CloudJobRow(job: job) } }
                    if let decision = currentDecision {
                        Section {
                            Button("Review changes") {
                                if decision == currentDecision { reviewDecision = decision }
                            }
                        }
                    }
                    if isGuide || (!materials.isEmpty && draft.value("draft").value("entries").array.isEmpty) {
                        if reviewQuery.trimmed.isEmpty { sourceOverview }
                        if !reviewQuery.trimmed.isEmpty && !materials.contains(where: { MaterialReviewSection.matches($0, query: reviewQuery) }) {
                            ContentUnavailableView.search(text: reviewQuery)
                        }
                        MaterialReviewSection(items: materials, query: reviewQuery, choices: sectionChoices) { item in
                            guard !acknowledging, !editor.chatEditing else { return }
                            reviewingItem = MaterialReviewSelection(item: item, version: editor.version)
                        }
                            .disabled(committing || hasPendingSave || rechecking || editor.chatEditing ||
                                      changingJob || editor.requiresReview || library.busyActions.contains("deleteDraft-" + importID))
                    } else {
                        CloudImportReviewSections(editor: editor, title: sourceTitle, onRecheck: recheck, isRechecking: rechecking,
                                                  evidence: $selection.evidence, query: reviewQuery) { item in
                            reviewingItem = MaterialReviewSelection(item: item, version: editor.version)
                        }
                            .disabled(committing || hasPendingSave || rechecking || editor.chatEditing)
                    }
                }
                .disabled(acknowledging)
                .modifier(ImportReadingWidth())
                .searchable(text: $reviewQuery, isPresented: $searching, placement: .toolbar, prompt: isGuide ? "Search by title, text or page" : "Search import")
                .searchToolbarBehavior(.minimize)
                .toolbar {
                    if sizeClass == .compact { DefaultToolbarItem(kind: .search, placement: .topBarTrailing) }
                }
            } else if let job, draft.text("status") != "review" {
                ImportProgressView(progress: CloudImportProgress.make(job), job: job, title: sourceTitle, reader: batchReader) { focus in
                    selection.panel = .source(focus)
                }
                    .toolbar {
                        if ["queued", "running", "cancelled"].contains(job.text("status")) {
                            ToolbarItem(placement: .primaryAction) { CloudImportJobControls(job: job) }
                        }
                    }
            } else if finishedLoading || error != nil {
                ContentUnavailableView {
                    Label(draft == .null ? "Draft unavailable" : "Import status unavailable", systemImage: "doc.questionmark")
                } description: {
                    if let error { Text(error) }
                } actions: {
                    CloudActionButton("Reload draft", key: "refresh-draft-" + importID) {
                        try await library.loadDraft(importID)
                        error = nil
                        loadEditor()
                    }
                }
            } else { ProgressView("Loading your draft…") }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            if draft.text("status") == "saved" {
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Done") { dismiss() }
                }
            } else if draft != .null {
                ToolbarItem(placement: .topBarTrailing) {
                    ImportDraftActionsMenu(onDiscard: discard, isDiscarding: library.busyActions.contains("deleteDraft-" + importID))
                        .disabled(!canDiscard)
                }
            }
            if draft.text("status") == "review" {
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: currentDecision == nil ? "Save" : "Changes",
                                             busyTitle: changingSections ? "Updating…" : saveProgress,
                                             isBusy: committing || changingSections, action: save)
                    .disabled(committing || hasPendingSave || rechecking || acknowledging || changingJob ||
                              !hasSelection || editor?.requiresReview == true || editor?.chatEditing == true)
                }
            }
        }
        .task(id: importID) {
            finishedLoading = false
            defer { if !Task.isCancelled { finishedLoading = true } }
            library.beginImportReview(importID, reader: reviewReader)
            loadEditor()
            let justUploaded = draft == .null && job == nil && !library.allDrafts.contains { $0.text("id") == importID }
            if justUploaded || reviewVersion != nil || draft.text("status") == "processing" {
                // A new upload needs the job and source. A warm review can
                // revalidate its confirmed draft with the same snapshot read.
                await library.refreshForNavigation(reuseConfirmedSnapshot: true)
                guard !Task.isCancelled else { return }
                if draft != .null, draft.text("status") != "review" || reviewVersion != nil { loadEditor(); return }
            }
            do {
                try await library.loadDraft(importID)
                error = nil
                loadEditor()
            } catch is CancellationError { return }
            catch { self.error = error.localizedDescription }
            // The draft is already visible; supporting library data loads afterward.
            await library.refreshForNavigation(reuseConfirmedSnapshot: true)
            loadEditor()
        }
        .onChange(of: reviewVersion) { loadEditor() }
        .task(id: batchReader.request) { await batchReader.load(importID: importID, in: library) }
        .sheet(item: $batchReader.preview) { preview in
            ImportBatchPreviewView(batch: preview, reviewReady: reviewVersion != nil)
                .presentationSizing(.page)
                .cloudConnectionGate()
        }
        .onChange(of: saveAcknowledged) { if saveAcknowledged { pendingSaveJobID = nil } }
        .onDisappear {
            library.endImportReview(importID, reader: reviewReader)
            guard let editor, editor.dirty else { return }
            Task { do { try await editor.flush() } catch is CancellationError { } catch { editor.error = error.localizedDescription } }
        }
        .sheet(item: $reviewDecision) { decision in
            if let editor { CloudImportChangesView(editor: editor, decision: decision, onSaved: finishSave) }
        }
        .errorAlert("Update sections", message: $sectionError)
        .sheet(item: $reviewingItem) { selected in
            if let editor {
                MaterialEditor(item: selected.item, parts: selected.item.value("parts").array, version: selected.version,
                               editor: editor, candidates: materials) { reviewingItem = nil }
                    .cloudConnectionGate()
            }
        }
        .modifier(ImportReviewPanels(
            importID: importID,
            sourceID: reviewVersion != nil || (draft.text("status") == "processing" && job?.value("progress").text("stage") == "mapping")
                ? draft.value("sourceID").string : nil,
            chatSubjectID: canShowChat ? library.activeSubjectID : nil,
            acknowledging: acknowledging,
            selection: $selection
        ))
    }

    private var sourceOverview: some View {
        let pages = source.flatMap { PDFReadingPages($0.value("readingPages")) }
        let missingStart = isGuide && materials.contains { $0.value("startsMidSection").flag }
        let canGoBack = missingStart && (pages?.first ?? 1) > 1
        let selectable = isGuide && materials.contains(where: StudySectionChoices.canChoose)
        let noticesOnly = !hasSelection && !missingStart && !materials.isEmpty && materials.allSatisfy { $0.text("role") == "notice" }
        return Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(sourceTitle).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                if let subject = library.activeSubject?.name, !subject.isEmpty {
                    Text(subject).font(.subheadline).foregroundStyle(.secondary)
                }
                if missingStart {
                    Label("This section may start on an earlier page.", systemImage: "exclamationmark.triangle")
                        .font(.subheadline.weight(.semibold))
                }
                if isGuide {
                    ForEach(draft.value("draft").value("reviewNotes").array, id: \.self) { note in
                        if let text = note.string {
                            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                if materials.isEmpty {
                    Text("No material was found. Check the original or try importing a clearer copy.")
                } else if noticesOnly {
                    Text("No study sections found").font(.headline)
                    Text("This looks like an announcement. If your study material is in another file, import that file. If we missed something, open an item below to change its kind and include it.")
                        .font(.subheadline)
                } else if selectable && !hasSelection {
                    Text("Check the sections you want to save.").font(.subheadline)
                } else if !missingStart && !selectable && !hasSelection && materials.contains(where: { $0.value("parts").array.contains { !ReviewReading.hidden($0) } }) {
                    Text("Open an item and turn on Include to save this import.").font(.subheadline)
                }
            }
            if let source, let pages {
                NavigationLink {
                    MorePDFPages(source: source, current: pages)
                } label: {
                    Label {
                        VStack(alignment: .leading, spacing: 4) {
                            if canGoBack { Text("Try pages \(pages.first - 1)–\(pages.last)") }
                            else { Text("Study more pages") }
                            Text("Create a separate guide and keep this reading.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "doc.badge.plus") }
                }
                .disabled(committing || hasPendingSave || rechecking || editor?.chatEditing == true)
            }
            if draft.value("sourceID").string != nil {
                Button {
                    selection.panel = .source(nil)
                } label: {
                    Label("View source", systemImage: "doc.text")
                        .foregroundStyle(Color(uiColor: .label))
                }
                .accessibilityHint("Opens the full source, which may contain answers")
            }
            if noticesOnly {
                Button("Discard Draft", systemImage: "trash", role: .destructive) { confirmingDiscard = true }
                    .disabled(!canDiscard)
                    .modifier(DiscardDraftConfirmation(isPresented: $confirmingDiscard, onDiscard: discard))
            }
        } footer: {
            if materials.contains(where: { !$0.value("startsMidSection").flag && $0.value("parts").array.contains(where: ReviewReading.hidden) }) {
                Text("Hints, answers and personal notes stay hidden in this preview. The full source may show them.")
            }
        }
    }

    private func changeSections(version: Int, changes: [CloudJSON]) {
        guard let editor, !acknowledging, !committing, !rechecking, !hasPendingSave, !changingJob,
              !editor.chatEditing, !editor.requiresReview, reviewingItem == nil, reviewDecision == nil else { return }
        guard changes.count <= 2000 else {
            sectionError = "Use search to change up to 2,000 sections at a time."
            return
        }
        library.perform(sectionKey, reportError: { sectionError = $0 }) {
            try await editor.flush()
            guard editor.importID == importID, editor.version == version, reviewVersion == version,
                  isGuide, !editor.dirty, !editor.saving, !editor.requiresReview, !editor.chatEditing,
                  !committing, !rechecking, !hasPendingSave, !changingJob,
                  !library.busyActions.contains("deleteDraft-" + importID),
                  library.ready, library.isForeground, let subject = library.activeSubjectID,
                  library.loadedSubjectID == subject, UUID(uuidString: draft.text("subjectID")) == subject else {
                throw CloudFailure(code: "VERSION_CONFLICT", message: "The draft changed. Check the sections and try again.")
            }
            let result = try await library.mutate("/api/v1/imports/\(importID)/materials", method: "PATCH", fields: [
                "expectedVersion": .number(version), "selection": .array(changes)
            ])
            do {
                try await library.loadDraft(importID)
                try editor.synchronize()
                guard result.value("version").int == version + 1, editor.version > version else {
                    throw KnowledgeAccountError.invalidResponse
                }
            } catch {
                library.scheduleRefresh()
                throw error
            }
        }
    }

    private func discard() {
        guard canDiscard else { return }
        library.discardDraft(importID, version: draft.value("version")) {
            editor?.close()
            dismiss()
        }
    }
    private func loadEditor() {
        guard draft.text("status") == "review", draft.value("draft") != .null else { return }
        do { if editor == nil { editor = try library.importEditor(for: importID) }; try editor?.synchronize() }
        catch { self.error = error.localizedDescription }
    }
    private func save() {
        guard let editor, !committing, !rechecking, !acknowledging, !changingJob, !editor.chatEditing, !editor.requiresReview,
              hasSelection,
              !CloudImportDecision.hasPendingSave(library, importID: importID) else { return }
        if let currentDecision { reviewDecision = currentDecision; return }
        let selection = draft.value("selection")
        saving = true; error = nil
        Task {
            defer { saving = false }
            do {
                try await editor.flush()
                guard !editor.dirty, !editor.saving, !acknowledging, !editor.chatEditing, !editor.requiresReview,
                      draft.text("status") == "review", draft.value("selection") == selection,
                      !CloudImportDecision.hasPendingSave(library, importID: importID) else {
                    throw CloudFailure(code: "VERSION_CONFLICT", message: "This import changed. Review it before saving.")
                }
                if let decision = CloudImportDecision(library: library, editor: editor) {
                    reviewDecision = decision
                    return
                }
                // A previous decision is invalid after edits. Ask for new choices
                // against the acknowledged editor version, without reusing any.
                let result = try await library.mutate("/api/v1/imports/\(importID)/save", fields: [
                    "expectedVersion": .number(editor.version), "expectedSubjectVersion": .null,
                    "expectedSelection": selection, "choices": .object([:])
                ])
                finishSave(result)
            } catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
    private func finishSave(_ result: CloudJSON) {
        // A superseded refresh may return before the queued job is displayed.
        pendingSaveJobID = result.value("jobID").string
        if saveAcknowledged { pendingSaveJobID = nil }
        library.scheduleRefresh()
    }
    private func recheck(using selection: CloudJSON) {
        guard let editor, !committing, !hasPendingSave, !rechecking, !acknowledging, !editor.chatEditing, !editor.requiresReview else { return }
        requestingRecheck = true; error = nil
        Task {
            defer { requestingRecheck = false }
            do {
                try await editor.flush()
                guard !editor.dirty, !editor.saving, !acknowledging, !editor.requiresReview, !editor.chatEditing, !hasPendingSave,
                      draft.text("status") == "review", selection != .null, selection == draft.value("selection") else {
                    throw CloudFailure(code: "VERSION_CONFLICT", message: "The draft or its AI settings changed. Review them before rechecking.")
                }
                let result = try await library.mutate("/api/v1/imports/\(importID)/recheck", fields: [
                    "expectedVersion": .number(editor.version), "selection": selection, "expectedSelection": selection
                ])
                pendingRecheckVersion = result.value("version").int
                library.scheduleRefresh()
            } catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}

// One destination at a time. Switching references never recreates the draft
// editor, and the text of an unsent chat message survives panel changes.
struct ImportReviewSelection {
    enum Panel {
        case source(String?), chat, passages(EvidencePresentation)
    }

    var panel: Panel?
    enum PanelID: Equatable { case source, chat, passages(UUID) }
    var panelID: PanelID? {
        switch panel {
        case .source: .source
        case .chat: .chat
        case .passages(let evidence): .passages(evidence.id)
        case nil: nil
        }
    }
    var showingSource: Bool {
        if case .source = panel { return true }
        return false
    }
    var showingChat: Bool {
        if case .chat = panel { return true }
        return false
    }
    var evidence: EvidencePresentation? {
        get {
            if case .passages(let value) = panel { return value }
            return nil
        }
        set { panel = newValue.map(Panel.passages) }
    }
    var presented: Bool {
        get { panel != nil }
        set { if !newValue { panel = nil } }
    }
}

struct ImportReviewPanels: ViewModifier {
    let importID: String
    let sourceID: String?
    let chatSubjectID: UUID?
    let acknowledging: Bool
    @Binding var selection: ImportReviewSelection
    @State private var chatDraft = ""

    func body(content: Content) -> some View {
        if UIDevice.current.userInterfaceIdiom == .pad {
            content
                .toolbar {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        if sourceID != nil {
                            Button("Source", systemImage: "doc.text") {
                                selection.panel = selection.showingSource ? nil : .source(nil)
                            }
                            .accessibilityAddTraits(selection.showingSource ? .isSelected : [])
                        }
                        if chatSubjectID != nil {
                            Button("Import chat", systemImage: "bubble.left") {
                                selection.panel = selection.showingChat ? nil : .chat
                            }
                            .accessibilityAddTraits(selection.showingChat ? .isSelected : [])
                        }
                    }
                }
                .libraryInspector(selection: selection.panelID, isPresented: $selection.presented) { inspector }
                .onChange(of: sourceID) {
                    if !selection.showingChat { selection.panel = nil }
                }
                .onChange(of: chatSubjectID) {
                    if selection.showingChat { selection.panel = nil }
                }
        } else {
            content
                .safeAreaPadding(.bottom, chatSubjectID != nil || acknowledging ? 68 : 0)
                .anchorPreference(key: ImportChatPlacementKey.self, value: .bounds) { bounds in
                    guard chatSubjectID != nil, let id = UUID(uuidString: importID) else { return nil }
                    return .init(jobID: id, bounds: bounds)
                }
                .preference(key: ImportChatJobKey.self, value: chatSubjectID == nil ? nil : UUID(uuidString: importID))
                .sheet(item: $selection.evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
                .sheet(isPresented: Binding(get: { selection.showingSource }, set: {
                    if !$0 && selection.showingSource { selection.panel = nil }
                })) { inspector.cloudConnectionGate() }
        }
    }

    @ViewBuilder private var inspector: some View {
        switch selection.panel {
        case .passages(let evidence):
            EvidenceView(presentation: evidence, onClose: { selection.panel = nil })
                .id(evidence.id)
        case .source(let focus):
            if let sourceID {
                NavigationStack {
                    CloudSourcePassagesView(sourceID: sourceID, focus: focus)
                        .id(focus)
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { closeButton }
                }
            }
        case .chat:
            if let chatSubjectID {
                NavigationStack {
                    CloudSubjectChatOverlay(subjectID: chatSubjectID, importID: importID,
                                            isExpanded: $selection.presented, inlineDraft: $chatDraft)
                        .navigationTitle("Import chat")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { closeButton }
                }
            }
        case nil: EmptyView()
        }
    }

    private var closeButton: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Close inspector", systemImage: "xmark") { selection.panel = nil }
        }
    }
}

private struct CloudImportJobControls: View {
    let job: CloudJSON
    @Environment(CloudLibraryStore.self) private var library
    private var running: Bool { ["queued", "running"].contains(job.text("status")) }
    private var title: String { running ? "Pause" : job.text("status") == "paused" ? "Resume" : "Retry" }
    var body: some View {
        CloudActionButton(title, key: "import-control-" + job.text("id")) {
            try await library.controlJob(job.text("id"), action: running ? "pause" : "retry", expectedSelection: job.value("selection"),
                                         retryCancelledImport: job.text("status") == "cancelled")
        }
        .disabled(library.busyActions.contains("deleteDraft-" + job.text("importID")))
        .accessibilityHint(running ? "Keeps checked batches so you can resume later" : "Processes only unfinished batches using the selected model")
    }
}

/// Choices are valid only for the exact decision the student read. Conflict
/// keys can recur with different wording on a later save of the same draft.
private struct CloudImportDecision: Identifiable, Equatable {
    let record: CloudJSON
    let selection: CloudJSON
    var id: String { record.text("id") }
    var state: CloudJSON { record.value("state") }
    var conflicts: [CloudJSON] { state.value("conflicts").array }

    static func hasPendingSave(_ library: CloudLibraryStore, importID: String) -> Bool {
        library.jobs.contains { job in
            guard job.text("importID") == importID, job.text("kind") == "prepareCommit" else { return false }
            return ["queued", "running", "paused", "blocked"].contains(job.text("status"))
                || library.busyActions.contains { $0.hasPrefix("job-" + job.cloudID + "-") }
        }
    }

    init?(library: CloudLibraryStore, editor: CloudImportEditor) {
        let importID = editor.importID
        guard !editor.dirty, !editor.saving, !editor.acknowledging, !editor.chatEditing, !editor.requiresReview,
              !Self.hasPendingSave(library, importID: importID),
              !library.busyActions.contains("deleteDraft-" + importID),
              let subject = library.activeSubject, subject.id == library.loadedSubjectID,
              subject.revisionID == library.displayedRevisionID,
              let draft = library.drafts.first(where: { $0.text("id") == importID }),
              UUID(uuidString: draft.text("subjectID")) == subject.id,
              draft.text("status") == "review", draft.value("draft") != .null,
              draft.value("version").int == editor.version else { return nil }
        let records = library.decisions.filter { $0.text("importID") == importID }
        guard records.count == 1, let record = records.first, UUID(uuidString: record.text("id")) != nil,
              UUID(uuidString: record.text("subjectID")) == subject.id else { return nil }
        let state = record.value("state"), keys = state.value("conflicts").array.map(\.cloudID)
        guard state.value("importVersion").int == editor.version,
              state.value("subjectVersion").int == subject.version,
              !keys.isEmpty, !keys.contains(""), Set(keys).count == keys.count else { return nil }
        self.record = record
        selection = draft.value("selection")
    }
}

private struct CloudImportChangesView: View {
    let editor: CloudImportEditor
    let decision: CloudImportDecision
    let onSaved: (CloudJSON) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var choices: [String: CloudJSON] = [:]
    @State private var saving = false
    @State private var failure: String?
    private var isCurrent: Bool { CloudImportDecision(library: library, editor: editor) == decision }
    private func title(for conflict: CloudJSON) -> String {
        let id = UUID(uuidString: conflict.text("entityID"))
        guard let entry = library.entries.first(where: { $0.id == id }) else {
            return conflict.text("field") == "parentID" ? "Topic" : conflict.text("field").capitalized
        }
        if entry.kind == "placement", let conceptID = UUID(uuidString: entry.text("conceptID")) {
            return library.entries.first { $0.id == conceptID }?.title ?? "Concept placement"
        }
        return entry.title
    }
    private var canSave: Bool {
        !saving && isCurrent && library.ready && library.isForeground &&
            Set(choices.keys) == Set(decision.conflicts.map(\.cloudID))
    }
    var body: some View {
        NavigationStack {
            List {
                Section { CloudImportFundingLabel(selection: decision.selection) }
                ForEach(decision.conflicts, id: \.cloudID) { conflict in
                    let field = conflict.text("field")
                    let isTopic = field == "parentID" || field == "topicID"
                    Section {
                        Text(title(for: conflict)).font(.headline)
                        Text(conflict.text("reason")).font(.callout).foregroundStyle(.secondary)
                        LibraryReviewChoiceRow(title: isTopic ? "Keep current topic" : "Keep current wording",
                            text: choiceText(conflict.value("current"), field: field),
                            selected: choices[conflict.cloudID] == .string("current")) { choices[conflict.cloudID] = .string("current") }
                        LibraryReviewChoiceRow(title: isTopic ? "Use new topic" : "Use new wording",
                            text: choiceText(conflict.value("incoming"), field: field),
                            selected: choices[conflict.cloudID] == .string("incoming")) { choices[conflict.cloudID] = .string("incoming") }
                    }
                }
            }
            .disabled(saving || !isCurrent)
            .navigationTitle("Review changes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    ImportConfirmationButton(title: "Save", busyTitle: "Saving…", isBusy: saving, action: save)
                        .disabled(!canSave)
                }
            }
        }
        .interactiveDismissDisabled(saving)
        .onChange(of: !saving && !isCurrent, initial: true) { _, expired in if expired { dismiss() } }
        .errorAlert("Knowledge", message: $failure)
        .cloudConnectionGate()
    }

    private func choiceText(_ value: CloudJSON, field: String) -> String {
        if field == "parentID" || field == "topicID", let id = value.string,
           let draft = library.drafts.first(where: { $0.cloudID == editor.importID }),
           let topic = draft.value("draft").value("entries").array.first(where: {
               $0.cloudID == id && $0.value("record").text("kind") == "topic"
           }) {
            return topic.value("record").value("fields").text("name")
        }
        return library.reviewText(value, field: field)
    }

    private func save() {
        guard canSave else { return }
        let submitted = choices
        saving = true
        Task {
            defer { saving = false }
            do {
                try await editor.flush()
                guard isCurrent, library.ready, library.isForeground else { dismiss(); return }
                let result = try await library.mutate("/api/v1/imports/\(editor.importID)/save", fields: [
                    "expectedVersion": decision.state.value("importVersion"),
                    "expectedSubjectVersion": decision.state.value("subjectVersion"),
                    "decisionID": .string(decision.id), "expectedSelection": decision.selection, "choices": .object(submitted)
                ])
                onSaved(result)
                dismiss()
            } catch is CancellationError { }
            catch {
                if isCurrent { failure = error.localizedDescription }
                else { dismiss() }
            }
        }
    }
}
