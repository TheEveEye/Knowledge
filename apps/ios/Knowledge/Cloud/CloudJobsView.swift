import SwiftUI

extension CloudLibraryStore {
    func aiSelectionSummary(_ selection: CloudJSON, includeModel: Bool = true) -> String {
        let funding: String
        switch selection.text("funding") {
        case "api":
            funding = "Server API allowance"
        case "chatgpt":
            let id = selection.text("connectionID").lowercased()
            let label = connections.first { $0.text("id").lowercased() == id }?.text("label") ?? ""
            funding = label.isEmpty || label == "ChatGPT" ? "ChatGPT plan" : "ChatGPT · " + label
        default:
            return "AI settings unavailable"
        }
        guard includeModel else { return funding }
        let model = selection.text("model")
        var details = [funding, CloudSelection.modelName(model)]
        if let reasoning = RecallPreparationReasoning(rawValue: selection.text("reasoning")), reasoning != .automatic {
            details.append(reasoning.title + " reasoning")
        }
        return details.joined(separator: " · ")
    }
}

struct CloudJobsView: View {
    @Environment(CloudLibraryStore.self) private var library

    private var sortedJobs: [CloudJSON] {
        library.jobs.sorted { $0.text("updatedAt") > $1.text("updatedAt") }
    }

    var body: some View {
        let ordered = sortedJobs
        List {
            jobSection("In progress", jobs: ordered.filter { ["queued", "running"].contains($0.text("status")) })
            jobSection("Needs attention", jobs: ordered.filter {
                !["queued", "running", "completed", "cancelled"].contains($0.text("status")) || library.canRetryCancelledImport($0)
            })
            jobSection("Recent", jobs: ordered.filter { ["completed", "cancelled"].contains($0.text("status")) && !library.canRetryCancelledImport($0) })
        }
        .listStyle(.insetGrouped)
        .overlay {
            if library.jobs.isEmpty {
                ContentUnavailableView("No background work", systemImage: "checkmark.circle")
            }
        }
        .navigationTitle("Background work")
        .navigationBarTitleDisplayMode(.inline)
        .task { await library.refreshForNavigation() }
    }

    @ViewBuilder
    private func jobSection(_ title: String, jobs: [CloudJSON]) -> some View {
        if !jobs.isEmpty {
            Section(title) {
                ForEach(jobs, id: \.cloudID) { job in
                    CloudJobRow(job: job)
                }
            }
        }
    }
}

struct CloudJobRow: View {
    private struct FundingChange {
        let jobID: String
        let version: CloudJSON
        let selection: CloudJSON
        let message: String
        let action: String
    }
    let job: CloudJSON
    // The import screen already shows the source, progress, funding and error.
    // Reuse the same versioned actions and funding confirmation in that context.
    var importControlsOnly = false
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var fundingChange: FundingChange?
    @State private var fundingError: String?
    @State private var confirmingDiscard = false

    private var status: String { job.text("status") }
    private var cancelledImport: Bool { library.canRetryCancelledImport(job) }
    private var isFinished: Bool { status == "completed" || (status == "cancelled" && !cancelledImport) }
    private var canRetry: Bool { ["paused", "blocked", "failed"].contains(status) || cancelledImport }
    private var sourceTitle: String? {
        let id = job.text("importID")
        guard !id.isEmpty else { return nil }
        let sourceID = library.drafts.first { $0.text("id") == id }?.text("sourceID")
        return library.sources.first { $0.text("id") == sourceID }?.value("title").string
            ?? library.allDrafts.first { $0.text("id") == id }?.value("sourceTitle").string
    }
    private var title: String {
        switch job.text("kind") {
        case "prepareRecall": "Recall preparation"
        case "prepareObjectives": "Learning objectives"
        case "prepareCommit": "Saving import"
        case "prepareUndo": "Undo preparation"
        case "extract": "Preparing source"
        case "import" where job.value("isRecheck").flag: "Rechecking source"
        case "import" where cancelledImport: sourceTitle ?? "Import draft"
        case "import": sourceTitle.map { "Importing · " + $0 } ?? "Importing"
        default: "Importing"
        }
    }
    private var statusSymbol: String {
        switch status {
        case "completed": "checkmark.circle.fill"
        case "cancelled": "xmark.circle"
        case "paused": "pause.circle.fill"
        case "failed", "blocked": "exclamationmark.circle.fill"
        default: "clock"
        }
    }
    private var isCancelling: Bool { library.busyActions.contains("job-\(job.text("id"))-cancel") }
    private var isChangingFunding: Bool { library.busyActions.contains("changeFunding-" + job.text("id")) }
    private var isDiscarding: Bool { cancelledImport && library.busyActions.contains("deleteDraft-" + job.text("importID")) }
    private var statusTitle: String {
        if isCancelling { return "Cancelling…" }
        if isChangingFunding { return "Changing AI settings…" }
        if isDiscarding { return "Discarding draft…" }
        if status == "running", ["import", "prepareCommit"].contains(job.text("kind")) {
            return CloudImportProgress.summary(job.value("progress"))
        }
        return status.capitalized
    }
    private var newSelection: CloudJSON? {
        guard canRetry, job.value("selection") != .null else { return nil }
        let preparation = ["prepareRecall", "prepareObjectives"].contains(job.text("kind"))
        let source = library.selection(for: preparation ? "preparation" : "import")
        let selected = job.text("kind") == "prepareObjectives" ? source.forTutor : source
        guard selected.json != job.value("selection") else { return nil }
        return TutorStartController.configured(selected, in: library) ? selected.json : nil
    }
    private var total: Int { max(0, job.value("progress").value("total").int) }
    private var completed: Int { min(total, max(0, job.value("progress").value("completed").int)) }

    var body: some View {
        if importControlsOnly {
            controls
        } else {
            jobRow
        }
    }

    private var jobRow: some View {
        VStack(alignment: .leading) {
            HStack {
                VStack(alignment: .leading) {
                    Text(title)
                        .font(.body.weight(.medium))
                    ActionProgressLabel(
                        title: statusTitle,
                        systemImage: statusSymbol,
                        isBusy: status == "running" || isCancelling || isChangingFunding || isDiscarding
                    )
                    .controlSize(.small)
                    .symbolRenderingMode(.hierarchical)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)

                if !isFinished {
                    controls
                }
            }

            if !isFinished, job.value("selection") != .null {
                Text(library.aiSelectionSummary(job.value("selection")))
                    .font(.caption).foregroundStyle(.secondary)
            }

            if !isFinished, total > 0 {
                HStack {
                    ProgressView(value: Double(completed), total: Double(total))
                        .accessibilityLabel("\(title) progress")
                    Text(Double(completed) / Double(total), format: .percent.precision(.fractionLength(0)))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                }
            }

            if !isFinished, !job.text("error").isEmpty {
                InlineErrorMessage(message: job.text("error"))
                    .fixedSize(horizontal: false, vertical: true)
            }
            let issues = job.value("progress").value("issues").int
            if job.text("kind") == "prepareObjectives", issues > 0 {
                Label(issues == 1 ? "Couldn’t verify objectives for 1 concept" : "Couldn’t verify objectives for \(issues) concepts",
                      systemImage: "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var controls: some View {
        let layout = dynamicTypeSize.isAccessibilitySize && !importControlsOnly
            ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        return layout {
            if ["queued", "running"].contains(status) {
                control("Pause", "pause")
            }
            if canRetry {
                let paused = status == "paused"
                control(paused ? "Resume" : "Retry", "retry",
                        symbol: importControlsOnly ? (paused ? "play" : "arrow.clockwise") : nil)
            }
            if importControlsOnly { Spacer() }
            jobActions
        }
        .buttonStyle(.borderless)
        .disabled(isCancelling || isChangingFunding || isDiscarding || library.busyActions.contains("job-\(job.text("id"))-retry")
                  || library.busyActions.contains("job-\(job.text("id"))-pause"))
        .modifier(DiscardDraftConfirmation(isPresented: $confirmingDiscard) {
            guard cancelledImport, let draft = library.drafts.first(where: { $0.text("id") == job.text("importID") }) else { return }
            library.discardDraft(job.text("importID"), version: draft.value("version")) {}
        })
        .errorAlert("Knowledge", message: $fundingError)
    }

    private var jobActions: some View {
        Menu {
            if let newSelection {
                Button("Change AI settings…", systemImage: "slider.horizontal.3") {
                    proposeFundingChange(to: newSelection)
                }
            }
            if cancelledImport {
                Button("Discard Draft", systemImage: "trash", role: .destructive) { confirmingDiscard = true }
            } else { control("Cancel", "cancel", symbol: "xmark") }
        } label: {
            Label("Job actions", systemImage: "ellipsis")
                .labelStyle(.iconOnly)
                .frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("Actions for \(title)")
        .confirmationDialog("Change AI settings?", isPresented: Binding(
            get: { fundingChange != nil }, set: { if !$0 { fundingChange = nil } }
        ), titleVisibility: .visible, presenting: fundingChange) { change in
            Button(change.action) { applyFundingChange(change) }
            Button("Cancel", role: .cancel) {}
        } message: { Text($0.message) }
    }

    private func proposeFundingChange(to selection: CloudJSON) {
        let current = library.aiSelectionSummary(job.value("selection"))
        let proposed = library.aiSelectionSummary(selection)
        var message = "Current settings\n\(current)\n\nNew settings\n\(proposed)"
        let recheck = job.value("isRecheck").flag
        let draft = library.drafts.first { $0.text("id") == job.text("importID") }
        if ["import", "prepareCommit"].contains(job.text("kind")), !recheck || selection != draft?.value("selection") {
            let timing = recheck ? "If the recheck succeeds, future save checks will use the new settings." : "Future save checks will use the new settings."
            message += "\n\n" + timing
            if draft?.value("draft").value("guide").flag != true {
                message += " If you chose automatic objective preparation, this turns it off. You can prepare objectives after saving."
            }
        }
        // Freeze both the displayed selection and job version for this confirmation.
        fundingChange = FundingChange(jobID: job.text("id"), version: job.value("version"), selection: selection,
                                      message: message, action: status == "paused" ? "Change and resume" : "Change and retry")
    }

    private func applyFundingChange(_ change: FundingChange) {
        library.perform("changeFunding-" + change.jobID, reportError: { fundingError = $0 }) {
            _ = try await library.mutate("/api/v1/jobs/\(change.jobID)/control", fields: [
                "expectedVersion": change.version, "action": .string("retry"), "selection": change.selection
            ])
        }
    }

    private func control(_ title: String, _ action: String, symbol: String? = nil) -> some View {
        CloudActionButton(title, key: "job-\(job.text("id"))-\(action)", role: action == "cancel" ? .destructive : nil, systemImage: symbol) {
            try await library.controlJob(job.text("id"), action: action, expectedSelection: job.value("selection"), retryCancelledImport: cancelledImport)
        }
        .accessibilityLabel(title + " " + self.title)
        // Preserve the iOS minimum hit area around the compact button artwork.
        .frame(minWidth: 44, minHeight: 44)
    }
}
