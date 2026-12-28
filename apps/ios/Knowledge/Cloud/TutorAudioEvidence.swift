import SwiftUI

struct AudioReviewEvidence: View {
    let review: TutorAudioReview
    let path: String
    let inCall: Bool

    var body: some View {
        if let streams = review.streams, !streams.isEmpty {
            Section(review.allowsPlayback ? "Recordings" : "Voice calls") {
                ForEach(streams) { stream in
                    VStack(alignment: .leading, spacing: 5) {
                        if review.allowsPlayback && stream.playable && !inCall {
                            NavigationLink {
                                player(stream, clip: nil)
                            } label: { callLabel(stream) }
                        } else if let events = review.context?.calls.first(where: { $0.call == stream.call })?.events,
                                  !events.isEmpty {
                            NavigationLink {
                                List {
                                    Section("Approximate timing") {
                                        ForEach(Array(events.enumerated()), id: \.offset) { _, event in
                                            LabeledContent(event.label, value: audioTime(event.atMs))
                                        }
                                    }
                                }
                                .navigationTitle("Call \(stream.call)")
                                .navigationBarTitleDisplayMode(.inline)
                            } label: { callLabel(stream) }
                        } else { callLabel(stream) }
                        if let issue = stream.issue {
                            Text(TutorAudioReview.problem(issue)).font(.subheadline)
                        }
                    }
                }
            }
        }
        if let context = review.context, !context.moments.isEmpty || !context.boards.isEmpty || !context.goals.isEmpty {
            Section(context.subject) {
                if !context.moments.isEmpty {
                    NavigationLink("Lesson timeline") {
                        List {
                            ForEach(context.moments) { moment in
                                AudioMomentRow(moment: moment, evidence: self)
                            }
                        }
                        .navigationTitle("Lesson timeline")
                        .navigationBarTitleDisplayMode(.inline)
                    }
                }
                if !context.boards.isEmpty {
                    NavigationLink("Saved boards") {
                        List(context.boards) { item in boardLink(item) }
                            .navigationTitle("Saved boards")
                            .navigationBarTitleDisplayMode(.inline)
                    }
                }
                ForEach(context.goals) { goal in goalLink(goal) }
            }
        }
    }

    private func callLabel(_ stream: TutorAudioReview.Stream) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            LabeledContent("Call \(stream.call)", value: audioTime(stream.durationMs))
            HStack {
                if review.allowsPlayback { Text(stream.tracks) }
                if let date = CloudDates.date(stream.startedAt) {
                    Text(date.formatted(date: .abbreviated, time: .shortened))
                }
            }
            .foregroundStyle(.secondary).font(.subheadline)
        }
    }

    private func player(_ stream: TutorAudioReview.Stream, clip: TutorAudioReview.Range?) -> some View {
        TutorAudioPlayback(path: path, stream: stream, clip: clip,
                           events: review.context?.calls.first { $0.call == stream.call }?.events ?? [])
    }

    @ViewBuilder func clipLink(_ clip: TutorAudioReview.Range) -> some View {
        if clip.startMs >= 0, clip.endMs >= clip.startMs {
            let timing = "Call \(clip.call) · \(evidenceTime(clip.startMs)) – \(evidenceTime(clip.endMs))"
            if review.allowsPlayback, !inCall, let stream = review.streams?.first(where: { $0.call == clip.call }),
               stream.playable, clip.startMs < stream.durationMs {
                NavigationLink {
                    player(stream, clip: clip)
                } label: { Label(timing, systemImage: "play.circle") }
            } else {
                Label { Text(timing) } icon: { Image(systemName: "clock").foregroundStyle(.secondary) }
            }
        }
    }

    func boardLink(_ item: TutorAudioReview.Board) -> some View {
        let reference = item.topicOverview == true && !item.offered
        let title = reference ? "Reference" : item.offered ? "Shared work" : "Task"
        return NavigationLink {
            if reference, item.board.fitsTopicOverview {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(item.board.title).font(.headline).accessibilityAddTraits(.isHeader)
                        TutorOverviewTable(board: item.board)
                    }
                    .padding()
                }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
            } else if !reference, item.work.fits(item.board) {
                TutorWorkReview(board: item.board, original: item.work,
                                prompt: item.board.kind == "prompt" ? item.board.instructions : "",
                                reviewGraphInstructions: true)
                    .navigationTitle(title)
                    .navigationBarTitleDisplayMode(.inline)
            } else {
                ContentUnavailableView("Board unavailable", systemImage: "rectangle.slash")
            }
        } label: {
            Label {
                Text("Board \(item.id) · \(title)")
                if !item.board.title.isEmpty { Text(item.board.title) }
            } icon: { Image(systemName: reference ? "tablecells" : "rectangle.and.pencil.and.ellipsis") }
        }
    }

    func goalLink(_ goal: TutorAudioReview.Goal) -> some View {
        NavigationLink {
            AudioReviewGoal(goal: goal)
        } label: {
            Label(goal.candidateOnly == true ? "Possible goal · " + goal.title : goal.title, systemImage: "book")
        }
    }
}

struct AudioReviewObservation: View {
    let observation: TutorAudioReview.Observation
    let review: TutorAudioReview
    let path: String
    let inCall: Bool

    var body: some View {
        let evidence = AudioReviewEvidence(review: review, path: path, inCall: inCall)
        List {
            Section {
                Text(observation.title).font(.headline)
                Text(observation.observation).textSelection(.enabled)
            }
            if !observation.audio.isEmpty {
                Section(review.allowsPlayback ? "Audio evidence" : "Call times") {
                    ForEach(Array(observation.audio.enumerated()), id: \.offset) { _, clip in evidence.clipLink(clip) }
                }
            }
            if let context = review.context {
                let cited = context.moments.filter { observation.moments.contains($0.id) }
                if !cited.isEmpty {
                    Section("Cited moments") {
                        ForEach(cited) { moment in
                            AudioMomentRow(moment: moment, evidence: evidence)
                        }
                    }
                }
                let goals = context.goals.filter { observation.goals.contains($0.id) }
                if !goals.isEmpty {
                    Section("Lesson material") {
                        ForEach(goals) { goal in evidence.goalLink(goal) }
                    }
                }
            }
        }
        .navigationTitle("Observation")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct AudioMomentRow: View {
    let moment: TutorAudioReview.Moment
    let evidence: AudioReviewEvidence

    var body: some View {
        NavigationLink {
            List {
                if let context = evidence.review.context {
                    if let previous = context.moments.first(where: { $0.id == moment.id - 1 }) {
                        Section("Before") { content(previous) }
                    }
                    Section("Moment \(moment.id)") {
                        content(moment)
                        if let call = moment.call, let from = moment.startMs, let to = moment.endMs {
                            evidence.clipLink(.init(call: call, startMs: from, endMs: to))
                        }
                        if let board = context.boards.first(where: { $0.id == moment.board }) { evidence.boardLink(board) }
                    }
                    if let next = context.moments.first(where: { $0.id == moment.id + 1 }) {
                        Section("After") { content(next) }
                    }
                    if let goal = context.goals.first(where: { $0.id == moment.goal }) {
                        Section("Lesson material") { evidence.goalLink(goal) }
                    }
                }
            }
            .navigationTitle("Evidence")
            .navigationBarTitleDisplayMode(.inline)
        } label: {
            content(moment).lineLimit(5)
        }
    }

    private func content(_ item: TutorAudioReview.Moment) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.label).font(.subheadline).foregroundStyle(.secondary)
            Text(item.text).textSelection(.enabled)
        }
    }
}

private struct AudioReviewGoal: View {
    let goal: TutorAudioReview.Goal

    var body: some View {
        List {
            Section {
                Text(goal.title).font(.headline)
                if !goal.topic.isEmpty { Text(goal.topic) }
                if !goal.intent.isEmpty { Text(goal.intent) }
                if !goal.question.isEmpty { Text(goal.question) }
                if !goal.concepts.isEmpty { LabeledContent("Concepts", value: goal.concepts.joined(separator: ", ")) }
                if !goal.prerequisites.isEmpty { LabeledContent("Prerequisites", value: goal.prerequisites.joined(separator: ", ")) }
            }
            ForEach(Array(goal.criteria.enumerated()), id: \.offset) { _, criterion in
                Section("Learning goal") {
                    Text(criterion.meaning)
                    ForEach(Array(criterion.excerpts.enumerated()), id: \.offset) { _, quote in
                        Text(quote).foregroundStyle(.secondary)
                    }
                }
            }
            if !goal.teaching.isEmpty {
                Section("Teaching notes") {
                    ForEach(Array(goal.teaching.enumerated()), id: \.offset) { _, text in Text(text) }
                }
            }
            Section("Session options") {
                LabeledContent("Mode", value: goal.settings.mode.capitalized)
                LabeledContent("Scope", value: goal.settings.scope.capitalized)
                LabeledContent("Practice", value: goal.settings.practice.capitalized)
                LabeledContent("Feedback", value: goal.settings.feedback.capitalized)
            }
        }
        .textSelection(.enabled)
        .navigationTitle("Lesson material")
        .navigationBarTitleDisplayMode(.inline)
    }
}
