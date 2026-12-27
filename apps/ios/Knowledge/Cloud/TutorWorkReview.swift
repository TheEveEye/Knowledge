import SwiftUI

/// Read a saved attempt on demand. The server checks that the current
/// account still owns the work and that the observation is still in use.
struct TutorExampleView: View {
    let sessionID: UUID
    let version: Int
    @Environment(CloudLibraryStore.self) private var library
    @State private var example: Example?
    @State private var error: String?
    @State private var retry = 0
    @State private var loading = false

    private nonisolated struct Example: Decodable, Sendable {
        let sessionID: UUID
        let version: Int
        let observedAt: String
        let board: TutorBoard
        let work: TutorBoardWork
        let prompt: String
        let instructionActive: Bool
        let response: String
        let earlierQuote: String?
        let spoken: Bool
    }

    var body: some View {
        Group {
            if let example {
                TutorWorkReview(board: example.board, original: example.work, prompt: example.prompt,
                                showInstructions: example.instructionActive && !example.prompt.hasSuffix(example.board.instructions),
                                response: example.response, earlierQuote: example.earlierQuote, spoken: example.spoken)
            } else if let error {
                tutorOpeningFailure("Couldn’t open this example", error: error, loading: loading) { retry += 1 }
            } else { ProgressView("Opening work…") }
        }
        .navigationTitle("Your work")
        .navigationSubtitle(example.flatMap { CloudDates.date($0.observedAt) }?.formatted(date: .abbreviated, time: .shortened) ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: retry) {
            loading = true
            defer { loading = false }
            do {
                let path = "/api/v1/tutor/sessions/\(sessionID.uuidString.lowercased())/examples/\(version)"
                let saved = try await library.client.decoded(Example.self, path: path)
                try Task.checkCancellation()
                guard saved.sessionID == sessionID, saved.version == version, saved.work.fits(saved.board) else {
                    throw KnowledgeAccountError.invalidResponse
                }
                example = saved
            } catch is CancellationError {}
            catch { self.error = error.localizedDescription }
        }
    }
}

/// A separate local copy lets a student try the same construction again.
/// It has no voice peer, inference, save operation or impact on progress.
struct TutorWorkReview: View {
    let board: TutorBoard
    let original: TutorBoardWork
    var prompt = ""
    var showInstructions = true
    var response = ""
    var earlierQuote: String?
    var spoken = false
    var reviewGraphInstructions = false
    @State private var practicing = false

    // Keep instructions in place on inked work so the drawing stays aligned.
    private var separateInstructions: Bool {
        reviewGraphInstructions && board.kind == "graph" && original.strokes.isEmpty &&
        showInstructions && !board.instructions.isEmpty && board.instructions != board.title
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading) {
                if !prompt.isEmpty { Text(prompt).font(.headline) }
                if separateInstructions {
                    DisclosureGroup("Original instructions") {
                        TutorBoardText(board.instructions)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                if board.kind != "prompt" || !original.strokes.isEmpty {
                    TutorBoardView(board: board, work: .constant(original), editable: false, sharing: false,
                                   onFrame: { _ in }, showInstructions: showInstructions && !separateInstructions,
                                   allowsComparison: true)
                }
                if let earlierQuote {
                    Text("Earlier in your answer").font(.headline).padding(.top)
                    Text(earlierQuote).textSelection(.enabled)
                }
                if !response.isEmpty {
                    Text(spoken ? "What Tutor heard" : "Your answer").font(.headline).padding(.top)
                    Text(response).textSelection(.enabled)
                }
            }
            .padding()
            .frame(maxWidth: 740, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Try a copy", systemImage: "pencil") { practicing = true }
                    .labelStyle(.titleOnly)
                    .accessibilityHint("Opens a temporary copy. Your saved work stays unchanged.")
            }
        }
        .sheet(isPresented: $practicing) {
            NavigationStack {
                TutorPracticeCopy(board: board, prompt: prompt, showInstructions: showInstructions)
            }.cloudConnectionGate()
        }
    }
}

private struct TutorPracticeCopy: View {
    let board: TutorBoard
    let prompt: String
    let showInstructions: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var work: TutorBoardWork

    private var canRebuild: Bool {
        board.kind == "diagram" && (2...6).contains(board.items.count) && !board.visibleEdges.isEmpty &&
        Set(board.items.map { $0.label.lowercased() }).count == board.items.count
    }

    init(board: TutorBoard, prompt: String, showInstructions: Bool) {
        self.board = board
        self.prompt = prompt
        self.showInstructions = showInstructions
        _work = State(initialValue: TutorBoardWork(board: board))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading) {
                if !prompt.isEmpty { Text(prompt).font(.headline) }
                TutorBoardView(board: board, work: $work, editable: true, sharing: false, onFrame: { _ in },
                               showInstructions: showInstructions)
            }
            .padding()
        }
        .navigationTitle("Try a copy")
        .navigationSubtitle("Unsaved copy")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if canRebuild {
                ToolbarItem(placement: .primaryAction) {
                    NavigationLink("Rebuild links") { TutorLinkPractice(reference: board) }
                }
            }
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
    }
}

/// Let learners reconstruct a saved diagram before looking back at it.
/// The comparison is exact and local. Matching the arrows says nothing
/// about the learner's explanation or mastery of the original objective.
private struct TutorLinkPractice: View {
    let task: TutorBoard
    let reference: [TutorBoard.Edge]
    @State private var work: TutorBoardWork

    init(reference: TutorBoard) {
        let task = TutorBoard(id: "practice-" + reference.id, kind: "connections", title: reference.title,
                              instructions: "Tap an idea and choose what it leads to.",
                              items: reference.items, columns: [], rows: [], points: [], edges: [], axes: nil)
        self.task = task
        self.reference = reference.visibleEdges
        _work = State(initialValue: TutorBoardWork(board: task))
    }

    var body: some View {
        ScrollView {
            TutorBoardView(board: task, work: $work, editable: true, sharing: false, onFrame: { _ in })
                .padding()
                .frame(maxWidth: 740)
                .frame(maxWidth: .infinity)
        }
        .navigationTitle("Rebuild links")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                NavigationLink("Compare") {
                    comparison
                }
                .disabled(work.links?.isEmpty != false)
            }
        }
    }

    private var comparison: some View {
        let links = work.links ?? []
        let added = links.filter { !reference.contains($0) }
        let missing = reference.filter { !links.contains($0) }
        let reversed = added.filter { missing.contains($0.reversed) }
        return List {
            connections("Matching links", links.filter(reference.contains))
            if !reversed.isEmpty {
                Section("Opposite direction") {
                    ForEach(reversed, id: \.self) { edge in
                        VStack(alignment: .leading) {
                            linkLabel(edge)
                            Text("Saved diagram").font(.caption).foregroundStyle(.secondary)
                            linkLabel(edge.reversed)
                        }
                    }
                }
            }
            connections("Only in your work", added.filter { !reversed.contains($0) })
            connections("Only in the saved diagram", missing.filter { !reversed.contains($0.reversed) })
        }
        .navigationTitle("Compare links")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func connections(_ title: String, _ links: [TutorBoard.Edge]) -> some View {
        if !links.isEmpty {
            Section(title) {
                ForEach(links, id: \.self) { edge in linkLabel(edge) }
            }
        }
    }

    private func linkLabel(_ edge: TutorBoard.Edge) -> some View {
        let from = task.items[edge.from].label, to = task.items[edge.to].label
        return Text("\(from) → \(to)").accessibilityLabel("\(from) leads to \(to)")
    }
}

struct TutorGapExamples: View {
    let examples: [TutorStartCatalog.Gap.Example]

    var body: some View {
        NavigationLink {
            List(examples) { example in
                NavigationLink {
                    if example.origin == "practice" {
                        PracticeSessionScreen(sessionID: example.sessionID)
                    } else {
                        TutorExampleView(sessionID: example.sessionID, version: example.version)
                    }
                } label: {
                    Text(example.reason)
                }
            }
            .navigationTitle("Previous work")
            .navigationBarTitleDisplayMode(.inline)
        } label: {
            Label("See previous work", systemImage: "clock.arrow.circlepath")
        }
    }
}
