import SwiftUI

struct ImportProgressView: View {
    let progress: ExtractionProgress
    let model: String
    let importID: String
    let title: String
    let isRunning: Bool
    let error: String?
    let serverStatus: String
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showDetails = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if typeSize.isAccessibilitySize { summaryContent }
                if let error {
                    InlineErrorMessage(message: error)
                } else if progress.batches.contains(where: { $0.state == .failed }) {
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Some notes need another attempt. Finished work is saved.", systemImage: "exclamationmark.circle")
                            .font(.callout)
                        Button("View details") { showDetails = true }
                    }
                }
                let accepted = progress.batches.filter { $0.state == .checked }
                if !accepted.isEmpty {
                    CloudImportBatchPreviews(importID: importID, batches: accepted)
                        .id(importID)
                }
                if !progress.sourceSections.isEmpty { sourceOverview }
                else if !isRunning {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Your draft is kept").font(.headline)
                        Text(serverStatus == "cancelled" ? "Retry to continue from your saved progress." : "Resume when you’re ready. Your completed work is saved.")
                            .font(.callout).foregroundStyle(.secondary)
                    }
                }
            }
            .padding(20).frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity)
        }
        .background(Color(.systemGroupedBackground))
        .safeAreaInset(edge: .top, spacing: 0) {
            if !typeSize.isAccessibilitySize {
                summaryContent.padding(.horizontal, 20).padding(.vertical, 12)
                    .frame(maxWidth: .infinity).background(.bar)
            }
        }
        .sheet(isPresented: $showDetails) {
            ImportProgressDetailsView(progress: progress, model: model, title: title, stage: stageTitle, isRunning: isRunning, error: error)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    private var sourceOverview: some View {
        let sections = ImportSourceSummary.make(progress: progress, isRunning: isRunning)
        return VStack(alignment: .leading, spacing: 16) {
            Text("Your notes").font(.headline).accessibilityAddTraits(.isHeader)
            ForEach(sections.prefix(6)) { section in ImportSourceSectionCard(section: section) }
            if sections.count > 6 {
                DisclosureGroup("\(sections.count - 6) more sections") {
                    VStack(alignment: .leading, spacing: 16) {
                        ForEach(sections.dropFirst(6)) { section in ImportSourceSectionCard(section: section) }
                    }.padding(.top, 12)
                }
            }
        }
    }

    private var summaryContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(displayTitle).font(.subheadline.weight(.semibold))
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .accessibilityAddTraits(.isHeader)
                    ActionProgressLabel(title: stageTitle, isBusy: isRunning && error == nil, style: .status)
                        .font(.subheadline).foregroundStyle(.secondary)
                    if !isRunning { Text(model).font(.caption).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button { showDetails = true } label: {
                    Label("Import details", systemImage: "info.circle")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain).foregroundStyle(.secondary)
                .accessibilityHint("Shows the model and processing activity")
            }
            if isRunning, error == nil, !progress.isRepairing { stageProgress }
        }
        .frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity)
    }

    private var displayTitle: String {
        let cleaned = title.replacingOccurrences(of: "_", with: " ")
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return cleaned.isEmpty ? "Notes" : cleaned.prefix(1).uppercased() + String(cleaned.dropFirst())
    }

    private var stageTitle: String {
        if serverStatus == "cancelled" { return "Import cancelled" }
        if serverStatus == "failed" || serverStatus == "blocked" { return "Import needs attention" }
        if serverStatus == "queued" { return "Import queued" }
        if error != nil { return "Import needs attention" }
        if !isRunning { return "Import paused" }
        switch progress.stage {
        case .preparingSource: return "Preparing your notes…"
        case .reviewing: return "Checking source support…"
        case .naming: return "Considering names and classifications…"
        case .organizing: return "Organizing topics…"
        case .connecting, .reconciling: return "Connecting ideas…"
        case .extracting: return progress.isRepairing ? "Checking your notes…" : "Reading your notes…"
        }
    }

    @ViewBuilder private var stageProgress: some View {
        let completed = progress.stage == .extracting ? progress.completed : progress.stageCompleted
        let total = progress.stage == .extracting ? progress.total : progress.stageTotal
        if total > 0, progress.stage != .connecting, progress.stage != .preparingSource {
            VStack(alignment: .leading, spacing: 6) {
                ProgressView(value: Double(completed), total: Double(total))
                    .accessibilityLabel(stageTitle)
                Group {
                    switch progress.stage {
                    case .reviewing: Text("\(completed) of \(total) issues checked")
                    case .naming: Text("\(completed) of \(total) concepts considered")
                    case .organizing: Text("\(completed) of \(total) concepts organized")
                    default: EmptyView()
                    }
                }.font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct ImportSourceSectionCard: View {
    let section: ImportSourceSummary
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if typeSize.isAccessibilitySize {
                Text(section.title).font(.headline)
                status
            } else {
                HStack(alignment: .center, spacing: 12) {
                    Text(section.title).font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    status.fixedSize()
                }
            }
            if !section.examples.isEmpty {
                Text(section.examples.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var status: some View {
        if section.status == .reading || section.status == .checking {
            ActionProgressLabel(title: section.status.rawValue, isBusy: true, style: .status)
                .font(.caption).foregroundStyle(.secondary)
        } else {
            Label(section.status.rawValue, systemImage: section.status.symbol)
                .font(.caption).foregroundStyle(.secondary)
        }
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
                    case .reviewing: LabeledContent("Source issues checked", value: counts)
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
                                if let error = batch.error { InlineErrorMessage(message: error) }
                            }.padding(.vertical, 4).accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .navigationTitle("Import details").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func elapsed(at now: Date) -> String {
        let seconds = max(0, Int(now.timeIntervalSince(progress.startedAt)))
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
