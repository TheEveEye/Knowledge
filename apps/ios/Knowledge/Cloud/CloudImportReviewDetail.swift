import SwiftUI

enum ImportReviewItem {
    case concept(UUID), fact(UUID), connection(UUID)

    var id: UUID {
        switch self {
        case .concept(let id), .fact(let id), .connection(let id): id
        }
    }

    var title: String {
        switch self {
        case .concept: "Concept"
        case .fact: "Fact"
        case .connection: "Connection"
        }
    }
}

struct ImportReviewDetail: View {
    let item: ImportReviewItem
    let editor: CloudImportEditor
    // A pushed editor owns its citation even when the previous destination disappears.
    @State private var selection = ImportReviewSelection()
    @Environment(CloudLibraryStore.self) private var library
    @State private var error: String?
    @State private var reviewReader = UUID()

    private var row: CloudJSON { library.drafts.first { $0.text("id") == editor.importID } ?? .null }

    var body: some View {
        let source = ImportReviewSource(saved: row.value("draft"), entries: library.entries)
        Form {
            ImportDraftProblem(editor: editor, error: $error)
            if row.text("status") == "review" {
                ImportReviewFields(item: item, editor: editor, evidence: $selection.evidence, source: source)
                    .disabled(editor.acknowledging || editor.chatEditing || library.jobs.contains {
                        $0.text("importID") == editor.importID && ["queued", "running", "blocked", "paused"].contains($0.text("status"))
                    })
            } else {
                ContentUnavailableView("Draft unavailable", systemImage: "doc.questionmark")
            }
        }
        .modifier(ImportReadingWidth())
        .navigationTitle(item.title)
        .navigationBarTitleDisplayMode(.inline)
        .contentMargins(.bottom, 72, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .modifier(ImportReviewPanels(importID: editor.importID, sourceID: nil, chatSubjectID: nil,
                                     acknowledging: false, selection: $selection))
        .task {
            library.beginImportReview(editor.importID, reader: reviewReader)
            if row.value("draft") == .null {
                do { try await library.loadDraft(editor.importID) }
                catch is CancellationError { }
                catch { self.error = error.localizedDescription }
            }
        }
        .onChange(of: row.value("version"), initial: true) {
            do { try editor.synchronize() } catch { self.error = error.localizedDescription }
        }
        .onDisappear {
            library.endImportReview(editor.importID, reader: reviewReader)
            guard editor.dirty else { return }
            Task {
                do { try await editor.flush() }
                catch is CancellationError { }
                catch { editor.error = error.localizedDescription }
            }
        }
    }
}

private struct ImportReviewFields: View {
    let item: ImportReviewItem
    let editor: CloudImportEditor
    @Binding var evidence: EvidencePresentation?
    let source: ImportReviewSource

    var body: some View {
        let draft = editor.draft
        let index = ImportReviewIndex(draft: draft, source: source)
        switch item {
        case .concept(let id):
            if let concept = index.concepts[id] {
                Section {
                    ImportPlacementRow(editor: editor, concept: concept, index: index)
                    ImportReviewToggle(item: item, editor: editor, selected: concept.selected, title: Text("Include concept"))
                        .accessibilityLabel("Include concept, " + concept.name)
                        .accessibilityHint("Excluding also excludes its facts and dependent connections.")
                    ConceptReviewFields(value: binding(\.concepts, concept), target: index.proposedTargetName(concept),
                                        onEvidence: { show(concept.evidence) }, onResolutionEvidence: show)
                }
                relatedFacts(index.facts[id] ?? [], title: "Facts")
            } else { missing }
        case .fact(let id):
            if let fact = draft.facts.first(where: { $0.id == id }) {
                Section(index.conceptName(fact.conceptID)) {
                    ImportReviewToggle(item: item, editor: editor, selected: fact.selected, title: Text("Include fact"))
                        .accessibilityLabel("Include fact, " + fact.statement)
                        .accessibilityHint("Including also includes its concept. Excluding removes dependent connections.")
                    FactReviewFields(value: binding(\.facts, fact), onEvidence: { show(fact.evidence) })
                }
            } else { missing }
        case .connection(let id):
            if let link = draft.connections.first(where: { $0.id == id }) {
                Section {
                    ImportReviewToggle(item: item, editor: editor, selected: link.selected,
                                       title: Text(index.connectionTitle(link)).font(.headline))
                        .accessibilityHint("Includes the supporting facts and concepts when selected.")
                    ConnectionReviewFields(value: binding(\.connections, link), onEvidence: { show(link.evidence) })
                }
                let supporting = Set(link.supportingFactIDs)
                relatedFacts(draft.facts.filter { supporting.contains($0.id) }, title: "Supporting facts")
            } else { missing }
        }
    }

    private var missing: some View {
        ContentUnavailableView("Item no longer in this draft", systemImage: "doc.questionmark")
    }

    @ViewBuilder private func relatedFacts(_ facts: [DraftFact], title: String) -> some View {
        if !facts.isEmpty {
            Section(title) {
                ForEach(facts) { fact in
                    NavigationLink {
                        ImportReviewDetail(item: .fact(fact.id), editor: editor)
                    } label: {
                        ImportReviewLabel(title: fact.statement, selected: fact.selected, subtitle: fact.kind.rawValue.capitalized,
                                          detail: fact.qualifications, flagged: fact.reviewReason != nil)
                    }
                }
            }
        }
    }

    private func show(_ references: [EvidenceReference]) {
        evidence = EvidencePresentation(references: references, showsContext: true)
    }

    // Re-resolve by ID for every edit. A delayed field update must not write
    // through an old array index after a refresh or an explicit reload.
    private func binding<Value: Identifiable>(_ path: WritableKeyPath<ImportDraft, [Value]>, _ fallback: Value) -> Binding<Value> {
        Binding(get: {
            editor.draft[keyPath: path].first { $0.id == fallback.id } ?? fallback
        }, set: { value in
            guard let index = editor.draft[keyPath: path].firstIndex(where: { $0.id == fallback.id }) else { return }
            editor.draft[keyPath: path][index] = value
            editor.edited()
        })
    }
}

private struct ImportReviewToggle: View {
    let item: ImportReviewItem
    let editor: CloudImportEditor
    let selected: Bool
    let title: Text
    @State private var pending: RelatedImportSelection?
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Toggle(isOn: Binding(get: { selected }, set: { select($0) })) { title }
            .confirmationDialog(pending?.include == true ? "Include related items?" : "Exclude related items?",
                                isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }),
                                titleVisibility: .visible, presenting: pending) { change in
                Button(change.actionTitle) {
                    select(change.include, confirming: change)
                }
                Button("Cancel", role: .cancel) {}
            } message: { change in Text(change.message) }
    }

    private func select(_ include: Bool, confirming approval: RelatedImportSelection? = nil) {
        guard enabled, include != selected else { return }
        var proposed = editor.draft
        switch item {
        case .concept(let id): ReviewSelection.concept(id, selected: include, draft: &proposed)
        case .fact(let id): ReviewSelection.fact(id, selected: include, draft: &proposed)
        case .connection(let id): ReviewSelection.connection(id, selected: include, draft: &proposed)
        }
        let change = RelatedImportSelection(version: editor.version, toggling: item.id, include: include,
                                            from: editor.draft, to: proposed)
        if let approval, approval != change {
            editor.error = "Related items changed. Review your selection and try again."
            return
        }
        if let change, approval == nil {
            pending = change
            return
        }
        editor.draft = proposed
        editor.edited()
    }
}
