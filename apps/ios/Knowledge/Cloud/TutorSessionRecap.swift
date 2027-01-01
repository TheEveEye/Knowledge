import SwiftUI

/// A transcript excerpt is available before the audio review, or without one.
/// The two sources never count as separate evidence of the learner's progress.
struct TutorSessionRecap: View {
    let summary: TutorAudioReviewSummary?
    let recap: TutorSession.VoiceRecap?
    let history: [TutorSession.Message]
    let referenceOnly: Bool
    let suspended: Bool
    let fetch: (TutorAudioReviewSummary) async throws -> TutorAudioReview
    let removed: (UUID) -> Void
    let open: () -> Void

    @Environment(\.scenePhase) private var phase
    @State private var preview: Preview?
    @State private var failed = false
    @State private var earlierShown = false

    // Keep only the first observation here. The detail sheet resolves all
    // citations, warnings, historical runs and recordings itself.
    private struct Preview {
        let id: UUID
        let pending: Bool
        let hasRecording: Bool
        let status: String
        let observation: TutorAudioReview.Observation?
        let count: Int

        init(_ value: TutorAudioReview, id: UUID) {
            self.id = id
            pending = value.pending
            hasRecording = value.hasRecording
            let observations = value.currentObservations
            observation = observations.first
            count = observations.count
            if value.status == "complete", observations.isEmpty {
                status = "No observations are available for this review."
            } else if let problem = value.issue, !value.pending {
                status = TutorAudioReview.problem(problem)
            } else {
                status = value.status == "collecting" ? "Finishing voice calls…" : value.title
            }
        }
    }

    private var current: Preview? {
        guard !referenceOnly, preview?.id == summary?.id else { return nil }
        return preview
    }

    var body: some View {
        if let summary {
            if referenceOnly {
                Button(action: open) {
                    Label { Text("Audio review").foregroundStyle(Color.primary) } icon: { Image(systemName: "waveform") }
                }
            } else {
                Section("Audio review") {
                    if let observation = current?.observation {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(observation.title).font(.headline)
                            Text(observation.observation).textSelection(.enabled)
                        }
                    } else if let current, !current.pending {
                        Text(current.status)
                    }
                    Button(action: open) {
                        Label {
                            Text(actionTitle).foregroundStyle(Color.primary)
                        } icon: {
                            if !failed && current?.pending != false {
                                ProgressView().controlSize(.small)
                            } else { Image(systemName: "waveform") }
                        }
                    }
                    .accessibilityHint("Opens the full audio review")
                    .task(id: phase == .active && !suspended ? summary.id : nil) {
                        guard phase == .active, !suspended else { return }
                        await follow(summary)
                    }
                    .task(id: summary.expiresAt) {
                        guard let expiry = summary.expiry else { return }
                        if expiry > .now { try? await Task.sleep(for: .seconds(expiry.timeIntervalSinceNow)) }
                        if !Task.isCancelled { removed(summary.id) }
                    }
                }
            }
        }
        if !referenceOnly, let recap {
            let excerpts = recap.excerpts(in: history)
            if let last = excerpts.last {
                if current?.observation == nil || earlierShown || recap.previous?.isEmpty == false {
                    Section("From the transcript") {
                        exchange(last)
                        if excerpts.count > 1, let first = excerpts.first {
                            DisclosureGroup("Earlier exchange", isExpanded: $earlierShown) { exchange(first) }
                        }
                    }
                }
                if let question = recap.reflection, !question.isEmpty {
                    Section {
                        DisclosureGroup("A question to consider") { Text(question).textSelection(.enabled) }
                    }
                }
            }
        }
    }

    private var actionTitle: String {
        if failed { return "Couldn’t load the review. Open to retry." }
        guard let current else { return "Checking audio review…" }
        if current.pending { return current.status }
        if current.hasRecording {
            return current.count == 0 ? "Listen to recording" : "Recording and observations"
        }
        if current.count > 1 { return "View all observations" }
        return "Review details"
    }

    private func exchange(_ item: (question: String, reply: String)) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Tutor").font(.subheadline.weight(.semibold))
            Text(item.question)
            Text("You").font(.subheadline.weight(.semibold))
            Text(item.reply)
        }
        .textSelection(.enabled)
    }

    private func follow(_ summary: TutorAudioReviewSummary) async {
        failed = false
        do {
            repeat {
                let result = try await fetch(summary)
                try Task.checkCancellation()
                guard result.available else { removed(summary.id); return }
                preview = Preview(result, id: summary.id)
                guard result.pending else { return }
                try await Task.sleep(for: .seconds(5))
            } while !Task.isCancelled
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}
