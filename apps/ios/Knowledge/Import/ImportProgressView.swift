import SwiftUI

struct ImportConfirmationButton: View {
    let title: String
    var busyTitle: String?
    var isBusy = false
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            ActionProgressLabel(title: title, isBusy: isBusy, busyTitle: busyTitle)
                .foregroundStyle(Color(uiColor: enabled && !isBusy ? .darkText : .secondaryLabel))
                .fixedSize()
        }
        .buttonStyle(.borderedProminent)
        .disabled(isBusy)
    }
}

struct ImportReadingWidth: ViewModifier {
    @ScaledMetric(relativeTo: .body) private var width: CGFloat = 760

    func body(content: Content) -> some View {
        content.frame(maxWidth: width)
            .frame(maxWidth: .infinity)
            .background(Color(.systemGroupedBackground))
    }
}

struct ImportCountText: View {
    let counts: ImportMaterialCounts
    var provisional = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize && !counts.isEmpty {
            let labels = (provisional ? ["Provisional"] : []) + counts.labels
            Text(labels.joined(separator: "\n"))
        } else {
            Text(provisional ? "Provisional · \(counts.summary)" : counts.summary)
        }
    }
}

struct ImportProgressView: View {
    let progress: ExtractionProgress
    let job: CloudJSON
    let title: String
    let reader: ImportBatchReader
    let openSource: (String?) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @State private var showDetails = false
    private var model: String { library.aiSelectionSummary(job.value("selection")) }
    private var error: String? { job.value("error").string }
    private var serverStatus: String { job.text("status") }
    private var isRunning: Bool { ["queued", "running"].contains(serverStatus) }

    var body: some View {
        let sections = ImportSourceSummary.make(progress: progress, isRunning: isRunning)
        List {
            Section {
                summaryContent
                if let error, !error.isEmpty { InlineErrorMessage(message: error) }
                if ["paused", "blocked", "failed"].contains(serverStatus) {
                    CloudJobRow(job: job, importControlsOnly: true)
                        .foregroundStyle(Color(.label))
                        .disabled(library.busyActions.contains("deleteDraft-" + job.text("importID")))
                }
            }
            if progress.stage == .mapping && serverStatus != "cancelled" {
                Section {
                    if progress.previews.isEmpty {
                        Button("Read the source", systemImage: "doc.text") { openSource(nil) }
                            .tint(.primary)
                    }
                    ForEach(progress.previews) { item in
                        Button {
                            openSource(item.id)
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.title).font(.headline)
                                    let kind = materialKind(item.role)
                                    Text(item.page.map { "\(kind) · Page \($0)" } ?? kind)
                                        .font(.subheadline).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: "doc.text.magnifyingglass").foregroundStyle(.secondary)
                            }
                            .frame(minHeight: 44).contentShape(.rect)
                        }
                        .foregroundStyle(Color(.label))
                        .accessibilityHint("Shows this section in the source, which may contain answers.")
                    }
                } header: {
                    Text(progress.previews.isEmpty ? "While you wait" : "First suggestions")
                } footer: {
                    Text("The full source may contain answers. You can check the guide before saving it.")
                }
            } else if !sections.isEmpty {
                Section("Source sections") {
                    ForEach(sections) { section in
                        ImportSectionRow(section: section, reader: reader)
                            .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                    }
                }
            }
        }
        .modifier(ImportReadingWidth())
        .sheet(isPresented: $showDetails) {
            ImportProgressDetailsView(progress: progress, model: model, title: title, stage: stageTitle, isRunning: isRunning, error: error)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    private var summaryContent: some View {
        VStack(alignment: .leading) {
            HStack(alignment: .top) {
                VStack(alignment: .leading) {
                    Text(displayTitle).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    ActionProgressLabel(title: stageTitle, isBusy: isRunning && error == nil, style: .status)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button { showDetails = true } label: {
                    Label("Import details", systemImage: "info.circle")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .accessibilityHint("Shows the model and processing activity")
            }
            stageProgress
            if progress.stage == .mapping, progress.sectionCount > 0 {
                Text(progress.sectionCount == 1 ? "1 section found" : "\(progress.sectionCount.formatted()) sections found")
                    .font(.subheadline)
            }
            if isRunning && (progress.stage == .preparingSource || progress.stage == .mapping) {
                Text("You can leave this screen and return to the draft while Knowledge works.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if let counts = progress.provisionalCounts, !counts.isEmpty {
                ImportCountText(counts: counts, provisional: true)
                    .font(.subheadline)
            }
            if !isRunning {
                Text(model).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }

    private var displayTitle: String {
        let cleaned = title.replacingOccurrences(of: "_", with: " ")
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return cleaned.isEmpty ? "Notes" : cleaned.prefix(1).uppercased() + String(cleaned.dropFirst())
    }

    private var stageTitle: String {
        if serverStatus == "cancelled" { return "Import cancelled" }
        if serverStatus == "paused" { return "Import paused" }
        if job.text("kind") == "extract", isRunning { return "Preparing your notes…" }
        if serverStatus == "failed" || serverStatus == "blocked" { return "Import needs attention" }
        if serverStatus == "queued" { return "Import queued" }
        if error != nil { return "Import needs attention" }
        if !isRunning { return "Import paused" }
        if progress.isRepairing { return "Checking your notes…" }
        return progress.stage.title(phase: progress.phase) + "…"
    }

    @ViewBuilder private var stageProgress: some View {
        let reading = progress.stage == .extracting
        let total = reading ? progress.total : progress.stageTotal
        let completed = min(total, max(0, reading ? progress.completed : progress.stageCompleted))
        if let label = progress.stage.countLabel(completed: completed, total: total) {
            ProgressView(value: Double(completed), total: Double(total))
                .accessibilityHidden(true)
            Text(label).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
        }
    }
}

private struct ImportSectionRow: View {
    let section: ImportSourceSummary
    let reader: ImportBatchReader
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if section.batches.count > 1 {
            DisclosureGroup {
                ForEach(section.batches) { batch in
                    if batch.state == .checked {
                        previewButton(batch) { batchLabel(batch) }
                    } else {
                        batchLabel(batch)
                    }
                }
            } label: { sectionLabel }
        } else if let batch = section.batches.first, batch.state == .checked {
            previewButton(batch) { sectionLabel }
        } else {
            sectionLabel
        }
    }

    private var sectionLabel: some View {
        VStack(alignment: .leading) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading))
                : AnyLayout(HStackLayout(alignment: .center))
            layout {
                Text(section.title).font(.headline)
                if !typeSize.isAccessibilitySize { Spacer() }
                status
            }
            if !section.examples.isEmpty {
                Text(section.examples.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            }
            if section.batches.count > 1 {
                let ready = section.batches.count { $0.state == .checked }
                if ready > 0 {
                    Label(ready == 1 ? "1 preview available" : "\(ready.formatted()) previews available",
                          systemImage: "doc.text.magnifyingglass")
                        .font(.subheadline)
                }
                if section.hasReviewFlags && section.status != .needsReview {
                    Label("Needs review", systemImage: "exclamationmark.circle").font(.subheadline)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func batchLabel(_ batch: ImportBatchActivity) -> some View {
        VStack(alignment: .leading) {
            Text(batch.location ?? "Batch \(batch.index + 1)")
            Text(batch.label).font(.subheadline).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private func previewButton(_ batch: ImportBatchActivity, @ViewBuilder label: () -> some View) -> some View {
        let request = ImportBatchReader.Request(sectionID: section.id, index: batch.index)
        let opening = reader.request == request
        let failed = reader.failure?.request == request
        Button { reader.open(request) } label: {
            VStack(alignment: .leading) {
                label().foregroundStyle(Color(.label))
                if failed, let failure = reader.failure {
                    InlineErrorMessage(message: failure.message)
                }
                ActionProgressLabel(title: failed ? "Retry preview" : "Preview batch \(batch.index + 1)", systemImage: "doc.text.magnifyingglass",
                                    isBusy: opening, busyTitle: "Opening preview…")
                    .font(.subheadline)
                    .foregroundStyle(Color(.label))
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .disabled(reader.request != nil)
        .accessibilityHint("Opens provisional results and their source passages")
    }

    private var status: some View {
        Group {
            if section.status == .reading || section.status == .checking {
                ActionProgressLabel(title: section.status.rawValue, isBusy: true, style: .status)
            } else {
                Label(section.status.rawValue, systemImage: section.status.symbol)
            }
        }
        .font(.subheadline).foregroundStyle(.secondary)
    }
}

private struct ImportProgressDetailsView: View {
    let progress: ExtractionProgress
    let model: String
    let title: String
    let stage: String
    let isRunning: Bool
    let error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("Source") { Text(title).textSelection(.enabled) }
                Section("Import") {
                    LabeledContent("AI settings", value: model)
                    LabeledContent("Status") {
                        ActionProgressLabel(title: stage, isBusy: isRunning && error == nil, style: .status)
                    }
                    if isRunning {
                        TimelineView(.periodic(from: .now, by: 1)) { timeline in
                            LabeledContent("Elapsed", value: elapsed(at: timeline.date)).monospacedDigit()
                        }
                    }
                    if progress.total > 0 {
                        LabeledContent("Batches checked", value: "\(progress.completed) of \(progress.total)")
                    }
                    if progress.receivedCharacters > 0, isRunning {
                        LabeledContent("Response received", value: "\(progress.receivedCharacters.formatted()) characters")
                    }
                    if isRunning, progress.stage == .extracting {
                        LabeledContent("Active source batches", value: progress.activeWorkerCount.formatted())
                    }
                    let counts = "\(progress.stageCompleted) of \(progress.stageTotal)"
                    switch progress.stage {
                    case .reconciling where progress.stageTotal > 0:
                        LabeledContent("Concepts checked", value: counts)
                    case .organizing:
                        ActionProgressLabel(title: "Organizing concepts into topics", isBusy: isRunning && error == nil, style: .status)
                            .font(.callout).foregroundStyle(.secondary)
                    case .naming: LabeledContent("Concepts considered", value: counts)
                    case .reviewing where progress.stageTotal > 0: LabeledContent("Checks in this step", value: counts)
                    case .preparingSource where progress.stageTotal > 0: LabeledContent("Pages read", value: counts)
                    case .mapping: LabeledContent("Sections found", value: progress.sectionCount.formatted())
                    default: EmptyView()
                    }
                }
                if !progress.batches.isEmpty {
                    Section("Batch activity") {
                        ForEach(progress.batches) { batch in
                            VStack(alignment: .leading, spacing: 4) {
                                ActionProgressLabel(title: "Batch \(batch.index + 1) · \(batch.label)", isBusy: isRunning && error == nil && batch.state == .active, style: .status)
                                    .font(.subheadline)
                                if let location = batch.location { Text(location).font(.caption).foregroundStyle(.secondary) }
                                if let counts = batch.counts {
                                    ImportCountText(counts: counts).font(.caption).foregroundStyle(.secondary)
                                }
                                if let error = batch.error { InlineErrorMessage(message: error) }
                            }.padding(.vertical, 4).accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .navigationTitle("Import details").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } } }
        }
    }

    private func elapsed(at now: Date) -> String {
        let seconds = max(0, Int(now.timeIntervalSince(progress.startedAt)))
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
