import SwiftUI

struct CloudImportLabel: View {
    let draft: CloudJSON
    @Environment(CloudLibraryStore.self) private var library
    private var summary: CloudJSON { library.allDrafts.first { $0.text("id") == draft.text("id") } ?? draft }
    private var title: String {
        let source = library.sources.first { $0.cloudID == draft.text("sourceID") }
        let name = summary.value("sourceTitle").string ?? source?.text("title") ?? "Import"
        let pages = PDFReadingPages(summary.value("readingPages")) ?? source.flatMap { PDFReadingPages($0.value("readingPages")) }
        return pages.map { name + " · " + $0.label } ?? name
    }
    private var isDiscarding: Bool { library.busyActions.contains("deleteDraft-" + draft.text("id")) }
    private var status: String {
        if summary.text("jobStatus") == "cancelled" { return "Import cancelled" }
        if ["failed", "blocked"].contains(summary.text("jobStatus")) { return "Needs attention" }
        if summary.text("jobStatus") == "queued" { return "Import queued" }
        if summary.text("jobStatus") == "paused" { return "Import paused" }
        if summary.value("processing").flag {
            return CloudImportProgress.summary(summary.value("progress"))
        } else {
            return switch summary.text("status") {
            case "review": "Ready to review"
            case "failed", "blocked": "Needs attention"
            default: "Ready to resume"
            }
        }
    }
    var body: some View { ImportDraftLabel(title: title, status: isDiscarding ? "Discarding draft…" : status, isActive: isDiscarding || summary.value("processing").flag) }
}

extension CloudLibraryStore {
    func discardDraft(_ id: String, version: CloudJSON, onDiscard: @escaping @MainActor @Sendable () -> Void) {
        perform("deleteDraft-" + id) {
            _ = try await self.mutate("/api/v1/imports/" + id, method: "DELETE", fields: ["expectedVersion": version])
            onDiscard()
        }
    }
}

extension View {
    func cloudDraftDiscard(_ draft: CloudJSON, onDiscard: @escaping @MainActor @Sendable () -> Void = {}) -> some View {
        modifier(CloudDraftDiscardModifier(draft: draft, onDiscard: onDiscard))
    }
}

private struct CloudDraftDiscardModifier: ViewModifier {
    let draft: CloudJSON
    let onDiscard: @MainActor @Sendable () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var confirming = false
    private var key: String { "deleteDraft-" + draft.text("id") }

    func body(content: Content) -> some View {
        content
            .swipeActions(edge: .leading, allowsFullSwipe: false) { discardButton }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) { discardButton }
            .disabled(library.busyActions.contains(key))
            .modifier(DiscardDraftConfirmation(isPresented: $confirming) {
                library.discardDraft(draft.text("id"), version: draft.value("version")) { onDiscard() }
            })
    }

    private var discardButton: some View {
        // Do not give the swipe button a destructive role: the row stays until confirmation succeeds.
        Button { confirming = true } label: { Label("Discard", systemImage: "trash") }
            .tint(.red)
    }
}
