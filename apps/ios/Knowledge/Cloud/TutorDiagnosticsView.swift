import SwiftUI

private struct CaptureNotice: View {
    var body: some View {
        Text("For up to 7 days you can review transcripts, sent messages, board changes, course excerpts, teaching guidance, delivery timing and assessment links on the server. Diagnostics don’t record audio or video. Lesson history is saved separately.")
            .font(.subheadline)
            .foregroundStyle(.secondary)
    }
}

struct TutorDiagnosticsOptIn: View {
    @Binding var enabled: Bool

    var body: some View {
        Section {
            Toggle(isOn: $enabled) {
                Label("Session diagnostics", systemImage: "waveform.path.ecg")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                    .onTapGesture { enabled.toggle() }
            }
            if enabled { CaptureNotice() }
        }
    }
}

struct TutorDiagnosticsView: View {
    let model: TutorSessionController
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showTranscript = true
    @State private var deleting = false
    @State private var jumpToEvent: Int?

    private var log: TutorDiagnostics { model.diagnostics }
    private var voice: Bool { showTranscript && !log.transcript.isEmpty }
    private var items: [TutorDiagnosticEvent] {
        voice ? log.transcript : log.events
    }
    private var emptyReview: Bool {
        model.lesson.finished && log.status.expiresAt == nil && log.events.isEmpty && log.error == nil && log.warning == nil
    }

    private var displayPicker: some View {
        Picker("Show", selection: $showTranscript) {
            Text("Voice").tag(true)
            Text("Timeline").tag(false)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { reader in
                if emptyReview {
                    ContentUnavailableView("No diagnostics saved", systemImage: "waveform.path.ecg")
                } else {
                    entries
                        .onChange(of: jumpToEvent) { _, index in
                            guard let index else { return }
                            if !voice && log.events.indices.contains(index) {
                                reader.scrollTo("timeline-\(index)", anchor: .center)
                            }
                            jumpToEvent = nil
                        }
                }
            }
            .safeAreaBar(edge: .top) {
                if !log.transcript.isEmpty {
                    Group {
                        if typeSize.isAccessibilitySize {
                            displayPicker.pickerStyle(.menu)
                        } else {
                            displayPicker.pickerStyle(.segmented)
                        }
                    }
                    .padding(.horizontal)
                }
            }
            .privacySensitive()
            .redacted(reason: phase == .active ? [] : .placeholder)
            .navigationTitle("Diagnostics")
            .navigationSubtitle(model.lesson.settings.teachingPolicy.map { "Voice · " + $0.title } ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
                if !log.markers.isEmpty && !log.busy {
                    ToolbarItem(placement: .primaryAction) {
                        Menu("Flagged moments", systemImage: "flag") {
                            let events = log.events
                            ForEach(log.markers, id: \.self) { index in
                                if events.indices.contains(index) {
                                    Button {
                                        showTranscript = false
                                        jumpToEvent = index
                                    } label: {
                                        Text(events[index].date, format: .dateTime.hour().minute().second())
                                    }
                                }
                            }
                        }
                    }
                }
                if !items.isEmpty && !log.busy {
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: log.report(voice: voice), subject: Text(voice ? "Tutor transcript" : "Tutor timeline"))
                            .accessibilityLabel(voice ? "Share transcript" : "Share timeline")
                    }
                }
            }
            .confirmationDialog("Delete this session’s diagnostics and stop capture?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete diagnostics", role: .destructive) { log.change(.delete, lesson: model.lesson) }
            } message: {
                Text("This removes the diagnostic transcript and timeline. Your lesson and its normal history stay saved.")
            }
            .task(id: phase == .background) {
                if phase == .background { log.closeViewer() }
                else if !emptyReview { await log.refresh() }
            }
            .onDisappear { log.closeViewer() }
            .refreshable { await log.refresh() }
        }
    }

    private var entries: some View {
        List {
            controls
            if let error = log.error { InlineErrorMessage(message: error) }
            if let warning = log.warning { InlineErrorMessage(message: warning) }
            if !log.voiceReview.isEmpty {
                Section {
                    DisclosureGroup("Voice turns to review (\(log.voiceReview.count))") {
                        ForEach(log.voiceReview) { moment in
                            Button {
                                showTranscript = false
                                jumpToEvent = moment.id
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(moment.date, format: .dateTime.hour().minute().second())
                                        .monospacedDigit()
                                    Text(moment.summary).font(.subheadline).foregroundStyle(Color.primary)
                                }
                            }
                            .accessibilityHint("Show this request in the timeline.")
                            .disabled(log.busy)
                        }
                    }
                }
            }
            if !voice, let updates = log.deliverySummary {
                Section {
                    DisclosureGroup("Teaching updates") {
                        LabeledContent("Parts sent", value: String(updates.sent))
                        LabeledContent("Acknowledged", value: String(updates.acknowledged))
                        LabeledContent("Acknowledged after the next transcript", value: String(updates.earlyOutput))
                        LabeledContent("Rejected", value: String(updates.rejected))
                        LabeledContent("Unconfirmed", value: String(updates.unconfirmed))
                        LabeledContent("Failed to send", value: String(updates.failed))
                    }
                }
            }
            if !voice, let times = log.responseTimes {
                Section {
                    DisclosureGroup("Request to lesson update") {
                        LabeledContent("Replies measured", value: String(times.count))
                        LabeledContent("Median", value: times.median)
                        LabeledContent("Longest", value: times.longest)
                    }
                    if let speech = log.transcriptTimes {
                        DisclosureGroup("End of speech to reply transcript") {
                            LabeledContent("Replies measured", value: String(speech.count))
                            LabeledContent("Median", value: speech.median)
                            LabeledContent("Longest", value: speech.longest)
                            Text("Uses the first Tutor transcript after each lesson update. Audio playback can differ.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            timeline
        }
    }

    private var controls: some View {
        Section {
            let active = log.changing == .disable || (log.changing != .enable && log.status.enabled && !model.lesson.finished)
            if model.editable || active {
                if !active { CaptureNotice() }
                Button {
                    log.change(active ? .disable : .enable, lesson: model.lesson, work: model.work)
                } label: {
                    ActionProgressLabel(title: active ? "Stop capture" : "Start capture for this session",
                                        systemImage: active ? "stop.circle" : "waveform.path.ecg",
                                        isBusy: log.changing == .enable || log.changing == .disable,
                                        busyTitle: active ? "Stopping…" : "Starting…")
                }.disabled(log.changing != nil || (!active && log.loading))
            }
            if let date = log.status.expiry {
                LabeledContent("Expires") { Text(date.formatted(date: .abbreviated, time: .shortened)) }
            }
            if log.status.expiresAt != nil || log.error != nil || log.warning != nil {
                Button { Task { await log.refresh() } } label: {
                    ActionProgressLabel(title: "Refresh", systemImage: "arrow.clockwise",
                                        isBusy: log.loading, busyTitle: "Refreshing…")
                }.disabled(log.busy)
            }
            if log.status.expiresAt != nil || !log.events.isEmpty {
                Button(role: .destructive) { deleting = true } label: {
                    ActionProgressLabel(title: "Delete diagnostics", systemImage: "trash",
                                        isBusy: log.changing == .delete, busyTitle: "Deleting…")
                }.disabled(log.changing != nil)
            }
        }
    }

    @ViewBuilder private var timeline: some View {
        let visible = items
        if !visible.isEmpty {
            Section {
                ForEach(visible.indices, id: \.self) { index in
                    let event = visible[index]
                    if voice {
                        entry(event)
                    } else {
                        DisclosureGroup {
                            if event.containsGuidance {
                                Text(verbatim: event.text)
                                    .textSelection(.enabled)
                            }
                            Text(verbatim: event.details)
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                        } label: {
                            entry(event)
                        }
                        .id("timeline-\(index)")
                    }
                }
            } header: {
                if voice { Text("Live transcription and timing may differ from playback") }
                else { Text("Timeline") }
            }
        }
    }

    private func entry(_ event: TutorDiagnosticEvent) -> some View {
        VStack(alignment: .leading) {
            LabeledContent {
                Text(event.date, format: .dateTime.hour().minute().second())
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(Color.secondary)
            } label: {
                if event.kind == "marker" {
                    Label(event.label, systemImage: "flag.fill").font(.headline)
                } else {
                    Text(event.label).font(.headline)
                }
            }
            if !event.containsGuidance {
                Text(verbatim: event.text.trimmingCharacters(in: .whitespacesAndNewlines))
                    .textSelection(.enabled)
            }
            if let timing = event.timing {
                Text(timing).font(.caption.monospacedDigit()).foregroundStyle(Color.secondary)
            }
        }
        .foregroundStyle(Color.primary)
    }
}
