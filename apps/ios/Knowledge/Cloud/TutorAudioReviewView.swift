import SwiftUI

struct TutorAudioReviewView: View {
    let model: TutorSessionController
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var review: TutorAudioReview?
    @State private var runID: Int?
    @State private var error: String?
    @State private var refresh = UUID()
    @State private var confirmation: Action?
    @State private var busy: Action?

    private enum Action { case delete, replay }
    private var recordingID: UUID? { model.lesson.audioReview?.id }
    private var temporary: Bool { review?.retainsAudio == false || model.lesson.audioReview?.retainsAudio == false }
    private var deleteTitle: String {
        if !temporary { return "Delete recording and review" }
        return review?.pending == true ? "Stop and delete review" : "Delete review"
    }
    private var path: String { model.audioReviewPath }
    private var recordingPath: String { path + "/" + (recordingID?.uuidString.lowercased() ?? "") }
    private var inCall: Bool { model.voice.active || model.voice.connecting }
    private var screenID: String { path + refresh.uuidString + (phase == .active ? "active" : "") }

    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Section {
                        InlineErrorMessage(message: error)
                        Button("Refresh audio review") { reload() }
                    }
                }
                if let review, review.available {
                    summary(review)
                    if let runs = review.runs, !runs.isEmpty { results(runs, review) }
                    AudioReviewEvidence(review: review, path: recordingPath, inCall: inCall)
                } else if review != nil {
                    ContentUnavailableView("Audio review unavailable", systemImage: "waveform.slash")
                } else if error == nil {
                    ProgressView("Opening review…")
                }
                if recordingID != nil, review?.available != false {
                    Section { actions }
                }
            }
            .navigationTitle("Audio review")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.disabled(busy != nil)
                }
            }
            .refreshable { await load() }
            .alert(deleteTitle + "?", isPresented: confirming(.delete)) {
                Button("Delete", role: .destructive) { perform(.delete) }
                Button("Cancel", role: .cancel) {}
            } message: {
                if temporary {
                    Text("This stops recording and deletes the review, any remaining audio and its notes for future planning. The lesson and diagnostics stay unchanged. A request already sent to OpenAI cannot be recalled.")
                } else {
                    Text("This stops recording for this lesson and deletes its audio, reviews and notes for future planning from Knowledge. The ordinary lesson and diagnostics stay unchanged. A request already sent to OpenAI cannot be recalled.")
                }
            }
            .alert("Run another audio review?", isPresented: confirming(.replay)) {
                Button("Run review") { perform(.replay) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This sends the saved audio and lesson context to OpenAI again. Each part uses one paid API request. Shared notebook images are omitted. Previous reviews stay available.")
            }
        }
        .interactiveDismissDisabled(busy != nil)
        .task(id: screenID) {
            guard phase == .active else { return }
            repeat {
                await load()
                guard review?.pending == true, error == nil, !Task.isCancelled else { break }
                do { try await Task.sleep(for: .seconds(model.lesson.finished ? 4 : 10)) }
                catch { return }
            } while !Task.isCancelled
        }
        .task(id: review?.expiresAt) {
            guard let expires = review?.expiry else { return }
            if expires > .now { try? await Task.sleep(for: .seconds(expires.timeIntervalSinceNow)) }
            guard !Task.isCancelled, let recordingID else { return }
            model.removedAudioReview(recordingID)
            review = nil
            dismiss()
        }
    }

    private func confirming(_ action: Action) -> Binding<Bool> {
        Binding(get: { confirmation == action }, set: { if !$0 { confirmation = nil } })
    }

    @ViewBuilder private func summary(_ review: TutorAudioReview) -> some View {
        Section {
            let collecting = review.status == "collecting"
            if review.pending && (!collecting || model.lesson.finished) {
                HStack {
                    ProgressView().controlSize(.small)
                    Text(collecting ? "Closing calls…" : review.title)
                }
            } else {
                LabeledContent("Status", value: collecting && inCall && !model.voice.recordingProblem ? "Recording" : review.title)
            }
            if let expires = review.expiry {
                LabeledContent("Review expires", value: expires.formatted(date: .abbreviated, time: .shortened))
            }
            if temporary {
                LabeledContent("Audio", value: review.pending ? "Temporary · No playback" : "Not retained")
            } else if review.diagnosticAudioReview == true {
                Text("Knowledge keeps recorded audio encrypted on the server for diagnostics until you delete it, even if the review fails.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if let issue = review.issue {
                Text(TutorAudioReview.problem(issue))
            } else if model.voice.recordingProblem {
                Text("A call could not start recording. You can continue the lesson.")
            }
            if let warnings = review.context?.warnings {
                ForEach(Array(warnings.enumerated()), id: \.offset) { _, warning in Text(warning) }
            }
        }
    }

    @ViewBuilder private func results(_ runs: [TutorAudioReview.Run], _ review: TutorAudioReview) -> some View {
        if let run = runs.first(where: { $0.revision == runID }) ?? runs.last {
            Section(run.revision == review.revision ? "Observations" : "Earlier observations") {
                if runs.count > 1 {
                    Picker("Review", selection: Binding(get: { run.revision }, set: { runID = $0 })) {
                        ForEach(runs.reversed()) { item in
                            Text("Run \(item.revision)").tag(item.revision)
                        }
                    }
                }
                if let issue = run.issue, issue != review.issue { Text(TutorAudioReview.problem(issue)) }
                if let withheld = run.withheld, withheld > 0 {
                    LabeledContent("Unverified observations withheld", value: String(withheld))
                }
                if let observations = run.observations {
                    if observations.isEmpty && run.issue == nil { Text("No observations are available for this review.") }
                    ForEach(Array(observations.enumerated()), id: \.offset) { _, observation in
                        NavigationLink {
                            AudioReviewObservation(observation: observation, review: review, path: recordingPath, inCall: inCall)
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(observation.title).font(.headline)
                                Text(observation.observation).lineLimit(4)
                            }
                        }
                    }
                }
                NavigationLink("Run details") { AudioRunDetails(run: run) }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        if !temporary, review?.canReplay == true, !inCall {
            Button { confirmation = .replay } label: {
                ActionProgressLabel(title: "Run again", systemImage: "arrow.clockwise",
                                    isBusy: busy == .replay, busyTitle: "Requesting review…")
            }.disabled(busy != nil)
        }
        Button(role: .destructive) { confirmation = .delete } label: {
            ActionProgressLabel(title: deleteTitle, systemImage: "trash",
                                isBusy: busy == .delete, busyTitle: "Deleting…")
        }.disabled(busy != nil)
    }

    private func reload() {
        error = nil
        refresh = UUID()
    }

    private func load() async {
        guard busy == nil, let summary = model.lesson.audioReview else { return }
        let current = refresh
        do {
            let result = try await TutorAudioReview.fetch(summary, path: path, client: library.client)
            guard current == refresh, busy == nil, summary.id == recordingID else { return }
            if !result.available { model.removedAudioReview(summary.id) }
            review = result
            error = nil
        } catch is CancellationError {
        } catch {
            if current == refresh, busy == nil { self.error = error.localizedDescription }
        }
    }

    private func perform(_ action: Action) {
        guard busy == nil, let recordingID else { return }
        busy = action
        error = nil
        Task {
            defer { busy = nil }
            do {
                switch action {
                case .delete:
                    _ = try await library.client.json(recordingPath, method: "DELETE")
                    model.removedAudioReview(recordingID)
                    review = nil
                    dismiss()
                case .replay:
                    guard !temporary, !inCall, review?.canReplay == true, let version = review?.revision else { return }
                    _ = try await library.client.json(recordingPath + "/replay", method: "POST",
                                                       body: .object(["revision": .number(version)]))
                    runID = nil
                    reload()
                }
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct AudioRunDetails: View {
    let run: TutorAudioReview.Run

    var body: some View {
        List {
            Section {
                if let date = CloudDates.date(run.startedAt) {
                    LabeledContent("Started", value: date.formatted(date: .abbreviated, time: .standard))
                }
                LabeledContent("Elapsed", value: (Double(run.elapsedMs) / 1000).formatted(.number.precision(.fractionLength(1))) + " s")
                if let sections = run.sections { LabeledContent("Audio parts", value: sections.formatted()) }
                if run.dispatched == false { Text("No audio request was sent.") }
                LabeledContent("Model", value: run.model)
                LabeledContent("Reasoning", value: run.effort)
                LabeledContent("Instructions", value: run.policy)
            }
            if run.inputTokens != nil || run.outputTokens != nil || run.estimatedUSD != nil {
                Section("Review usage") {
                    if let input = run.inputTokens { LabeledContent("Input tokens", value: input.formatted()) }
                    if let output = run.outputTokens { LabeledContent("Output tokens", value: output.formatted()) }
                    if let estimate = run.estimatedUSD {
                        LabeledContent("Estimated cost", value: estimate.formatted(.currency(code: "USD").precision(.fractionLength(4))))
                    }
                }
            }
            if let digest = run.inputDigest {
                Section("Input fingerprint") { Text(digest).font(.footnote.monospaced()).textSelection(.enabled) }
            }
        }
        .navigationTitle("Run \(run.revision)")
        .navigationBarTitleDisplayMode(.inline)
    }
}
