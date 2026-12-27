import SwiftUI

struct CloudHistoryView: View {
    let subjectID: UUID
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var revisions: [CloudJSON]?
    @State private var error: String?
    var body: some View {
        List {
            if let error { InlineLoadFailure(message: error, retry: load) }
            if let revisions {
                if revisions.isEmpty, error == nil { ContentUnavailableView("No history yet", systemImage: "clock", description: Text("Saved imports and changes to this subject appear here.")) }
                ForEach(revisions, id: \.cloudID) { revision in
                    NavigationLink { CloudRevisionView(subjectID: subjectID, revisionID: revision.text("id")) } label: {
                        LibraryRevisionRow(title: revision.text("title"), date: CloudDates.date(revision.text("createdAt")), summary: revision.text("summary"), isUndone: revisions.contains { $0.text("undoesRevisionID") == revision.text("id") })
                    }
                }
            } else if error == nil { ActionProgressLabel(title: "Loading history…", isBusy: true) }
        }.navigationTitle("History")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task(id: library.invalidationID(for: subjectID)) { await load() }
            .refreshable { await load() }
    }

    private func load() async {
        do {
            let rows = try await library.client.pages(CloudJSON.self, path: "/api/v1/subjects/\(subjectID.uuidString.lowercased())/history")
            try Task.checkCancellation()
            revisions = rows.filter { $0.text("origin") != "baseline" }.sorted { $0.text("createdAt") > $1.text("createdAt") }
            error = nil
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
}
struct CloudRevisionView: View {
    let subjectID: UUID
    let revisionID: String
    @Environment(CloudLibraryStore.self) private var library
    @State private var revision = CloudJSON.null
    private var conflicts: [CloudJSON] { revision.value("undoDecision").value("conflicts").array }
    @State private var choices: [String: CloudJSON] = [:]
    private var reviewVersion: CloudJSON { revision.value("undoDecision").value("subjectVersion") }
    private var needsNewReview: Bool { !conflicts.isEmpty && reviewVersion.int != library.activeSubject?.version }
    @State private var loadError: String?
    @State private var evidence: EvidencePresentation?
    @State private var pendingUndo: [String: CloudJSON]?
    private var undoJob: CloudJSON { revision.value("undoJob") }
    private var undoPending: Bool { ["queued", "running", "paused", "blocked"].contains(undoJob.text("status")) }
    private var undoKey: String { "undo-import-" + revisionID }
    private var isUndone: Bool { revision.value("isUndone").flag }
    var body: some View {
        List {
            if let loadError { InlineLoadFailure(message: loadError, retry: load) }
            Section {
                if let date = CloudDates.date(revision.text("createdAt")) { Text(date.formatted(date: .abbreviated, time: .shortened)).foregroundStyle(.secondary) }
                if revision != .null { Text(revision.text("summary")) }
                else if loadError == nil { ActionProgressLabel(title: "Loading history…", isBusy: true) }
                if isUndone { Label("Import undone", systemImage: "checkmark.circle") }
                else if undoPending {
                    Button {
                        library.perform(undoKey) { try await library.controlJob(undoJob.text("id"), action: "resume", expectedSelection: .null); try await refreshRevision() }
                    } label: {
                        ActionProgressLabel(
                            title: ["paused", "blocked"].contains(undoJob.text("status")) ? "Resume undo" : "Preparing undo…",
                            isBusy: ["queued", "running"].contains(undoJob.text("status")) || library.busyActions.contains(undoKey)
                        )
                    }.disabled(!["paused", "blocked"].contains(undoJob.text("status")) || library.busyActions.contains(undoKey))
                }
                else if revision.text("origin") == "import" {
                    Button(role: .destructive) {
                        guard let subject = library.activeSubject, subject.id == subjectID else { return }
                        pendingUndo = ["expectedVersion": .number(subject.version), "choices": .object(needsNewReview ? [:] : choices)]
                    } label: {
                        ActionProgressLabel(title: needsNewReview ? "Restart undo" : "Undo import", isBusy: library.busyActions.contains(undoKey))
                    }
                    .disabled(library.busyActions.contains(undoKey) || (!needsNewReview && conflicts.contains { choices[$0.cloudID] == nil }))
                }
            }
            .disabled(loadError != nil)
            ForEach(["concept", "fact", "connection", "topic", "placement"], id: \.self) { kind in
                let changes = revision.value("changes").array.filter { ($0.value("after") == .null ? $0.value("before") : $0.value("after")).text("kind") == kind }
                if !changes.isEmpty {
                    Section(kind == "placement" ? "Organization" : kind.capitalized + "s") {
                        ForEach(changes, id: \.self) { change in
                            let before = change.value("before"), after = change.value("after"), record = after == .null ? before : after
                            DisclosureGroup {
                                if before != .null, !before.value("isRetired").flag { Text("Before").font(.caption).foregroundStyle(.secondary); Text(title(before)); Text(detail(before)).foregroundStyle(.secondary) }
                                if after != .null, !after.value("isRetired").flag { Text("After").font(.caption).foregroundStyle(.secondary); Text(title(after)); Text(detail(after)).foregroundStyle(.secondary) }
                                else { Text(after.value("redirectID") == .null ? "Removed from this subject" : "Combined with an equivalent entry").foregroundStyle(.secondary) }
                                if !record.value("fields").value("evidence").array.isEmpty {
                                    Button("View source") {
                                        evidence = .init(references: record.value("fields").value("evidence").evidenceReferences)
                                    }.buttonStyle(.borderless)
                                }
                            } label: { Text(title(record)) }
                        }
                    }
                }
            }
            if !isUndone, !undoPending, !needsNewReview {
                ForEach(conflicts, id: \.cloudID) { conflict in
                    conflictSection(conflict)
                }
            }
            if let error = undoJob.value("error").string { InlineErrorMessage(message: error) }
        }.navigationTitle(revision.text("title"))
            .navigationBarTitleDisplayMode(.inline)
            .sheet(item: $evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
            .confirmationDialog("Undo this import?", isPresented: Binding(
                get: { pendingUndo != nil }, set: { if !$0 { pendingUndo = nil } }
            ), titleVisibility: .visible, presenting: pendingUndo) { fields in
                Button("Undo import", role: .destructive) { library.perform(undoKey) {
                    guard library.activeSubjectID == subjectID, loadError == nil else { return }
                    _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/history/\(revisionID)/undo", fields: fields)
                    try await refreshRevision()
                } }
            } message: { _ in
                Text(needsNewReview ? "The subject changed. This discards earlier choices and undoes the import if no conflicts remain." : "Later edits and information used by later notes will be kept.")
            }
            .task(id: library.invalidationID(for: subjectID)) { await load() }
            .refreshable { await load() }
    }

    private func load() async {
        do { try await refreshRevision() }
        catch is CancellationError {}
        catch { loadError = error.localizedDescription }
    }
    private func refreshRevision() async throws {
        let latest = try await library.client.json("/api/v1/subjects/\(subjectID.uuidString.lowercased())/history/\(revisionID)")
        try Task.checkCancellation()
        let decision = latest.value("undoDecision")
        let nextConflicts = decision.value("conflicts").array
        if nextConflicts != conflicts || reviewVersion != decision.value("subjectVersion") { choices = [:] }
        revision = latest
        loadError = nil
    }

    private func conflictSection(_ conflict: CloudJSON) -> some View {
        let id = conflict.cloudID, field = conflict.text("field")
        let topic = field == "parentID" || field == "topicID"
        let change = revision.value("changes").array.first {
            $0.value("after").cloudID == conflict.text("entityID") || $0.value("before").cloudID == conflict.text("entityID")
        }
        let record = change?.value("after") == .null ? change?.value("before") : change?.value("after")
        let fieldName = topic ? (field == "parentID" ? "Parent topic" : "Topic") : field == "isLocked" ? "Placement lock" : field.capitalized
        return Section {
            if let record { Text(title(record)).font(.headline) }
            if !conflict.text("reason").isEmpty { Text(conflict.text("reason")).font(.callout).foregroundStyle(.secondary) }
            LibraryReviewChoiceRow(title: topic ? "Keep current topic" : "Keep current value", text: library.reviewText(conflict.value("current"), field: field), selected: choices[id] == .string("current")) { choices[id] = .string("current") }
            LibraryReviewChoiceRow(title: topic ? "Use earlier topic" : "Use earlier value", text: library.reviewText(conflict.value("incoming"), field: field), selected: choices[id] == .string("incoming")) { choices[id] = .string("incoming") }
        } header: { Text(fieldName) }
    }

    private func title(_ record: CloudJSON) -> String {
        let f = record.value("fields")
        if record.text("kind") == "placement" { return revision.value("names").value(f.text("conceptID")).string ?? library.entries.first { $0.id.uuidString.lowercased() == f.text("conceptID").lowercased() }?.title ?? "Concept organization" }
        return !f.text("name").isEmpty ? f.text("name") : !f.text("statement").isEmpty ? f.text("statement") : f.text("explanation")
    }
    private func detail(_ record: CloudJSON) -> String {
        let f = record.value("fields")
        if record.text("kind") == "placement" {
            let topic = revision.value("names").value(f.text("topicID")).string ?? library.entries.first { $0.id.uuidString.lowercased() == f.text("topicID").lowercased() }?.title ?? "Unsorted"
            return topic + (f.value("isLocked").flag ? " · Locked" : " · Unlocked")
        }
        if record.text("kind") == "topic" { return (revision.value("names").value(f.text("parentID")).string ?? library.entries.first { $0.id.uuidString.lowercased() == f.text("parentID").lowercased() }?.title).map { "Under “\($0)”" } ?? "Top-level topic" }
        if record.text("kind") == "concept" {
            let aliases = f.value("aliases").array.compactMap(\.string)
            return f.text("explanation") + (aliases.isEmpty ? "" : "\nAlso known as: " + aliases.joined(separator: ", "))
        }
        return record.text("kind") == "fact" ? f.text("qualifications") : ""
    }
}
