import SwiftUI

extension TutorSession {
    var practiceTarget: PracticeTarget {
        let next = finished ? nextPractice : nil
        return PracticeTarget(scope: .init(subjectID: subjectID),
                              objectiveID: next?.objectiveID ?? objective.id,
                              objectiveVersion: next?.objectiveVersion ?? objective.version,
                              lessonID: next?.sessionID ?? id, criterionID: next?.criterionID)
    }
}

/// A handoff keeps the original lesson or review mounted. Leaving the new
/// problem returns to that exact place, including the original board edits.
struct PracticeHandoff: View {
    let target: PracticeTarget
    var title = "Try on your own"
    @Environment(CloudLibraryStore.self) private var library
    @State private var session: Presented?
    @State private var starting = false
    @State private var preparation = PracticePreparation()
    @State private var error: String?
    @State private var showing = true

    private struct Presented: Identifiable {
        let id: UUID
    }

    var body: some View {
        if library.supportsPractice {
            Button {
                guard !starting else { return }
                starting = true
                error = nil
                Task {
                    defer { starting = false }
                    do {
                        let id = try await preparation.create(target, in: library)
                        if showing { session = Presented(id: id) }
                    } catch is CancellationError {
                    } catch { self.error = error.localizedDescription }
                }
            } label: {
                Group {
                    if starting { PracticeProgress(preparation.status) }
                    else { Label(title, systemImage: StudyTool.practice.icon) }
                }
                .font(.headline)
                .foregroundStyle(Color(uiColor: .label))
                .frame(minHeight: 44)
            }
            .disabled(starting)
            .onAppear { showing = true }
            .onDisappear { showing = false }
            .sheet(item: $session) { item in
                NavigationStack {
                    PracticeSessionScreen(sessionID: item.id, close: { session = nil })
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Close", systemImage: "xmark") { session = nil }
                            }
                        }
                }
                .cloudConnectionGate()
            }
            if let error { InlineErrorMessage(message: error) }
        }
    }
}

struct PracticeAfterRecall<Completion: View>: View {
    let sessionID: String
    @ViewBuilder let completion: () -> Completion
    @Environment(CloudLibraryStore.self) private var library
    @State private var choice: StudyActivity.Suggestion?

    private nonisolated struct FollowUp: Decodable, Sendable {
        let suggestion: StudyActivity.Suggestion?
    }

    var body: some View {
        if let choice, let target = choice.target {
            Section(choice.title) {
                PracticeHandoff(target: target, title: "Try a practice problem")
            }
        }
        Section {
            completion()
                .task(id: sessionID) {
                    choice = nil
                    guard library.supportsPractice else { return }
                    let path = "/api/v1/recall/sessions/\(sessionID)/practice"
                    let result = try? await library.client.decoded(FollowUp.self, path: path)
                    if !Task.isCancelled { choice = result?.suggestion }
                }
        }
    }
}
