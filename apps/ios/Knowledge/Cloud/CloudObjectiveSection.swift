import SwiftUI

struct CloudObjectiveSection: View {
    let concept: CloudEntity
    let graph: CloudConceptGraph
    let index: CloudObjectiveIndex?
    let activity: TutorMapActivity?
    let error: String?
    let loading: Bool
    let reload: () -> Void
    let settings: () -> Void
    let select: (UUID) -> Void
    let open: (TutorMapDestination) -> Void
    @Binding var evidence: EvidencePresentation?
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let job = library.currentJob(kind: "prepareObjectives")
        Section {
            if let index {
                let objectives = index.goals(for: concept.id, activity: activity)
                ForEach(objectives) { objective in
                    objectiveRow(objective).id(objective.id + objective.version)
                }
                if index.issueConceptIDs.contains(concept.id) {
                    Label(objectives.isEmpty ? "The source material needs review." : "Additional source material needs review.",
                          systemImage: "exclamationmark.triangle")
                        .font(.callout)
                } else if objectives.isEmpty, !index.pendingConceptIDs.contains(concept.id) {
                    Text("No prepared objectives for this concept").foregroundStyle(.secondary)
                }
            }
            if let error {
                VStack(alignment: .leading, spacing: 8) {
                    InlineErrorMessage(message: error)
                    Button(action: reload) {
                        ActionProgressLabel(title: "Reload objectives", systemImage: "arrow.clockwise", isBusy: loading)
                    }
                    .disabled(loading)
                }
            }
            if let job {
                CloudJobRow(job: job)
            } else if let index, error == nil, !index.pendingConceptIDs.isEmpty || !index.issueConceptIDs.isEmpty {
                preparation(retrying: index.pendingConceptIDs.isEmpty).disabled(loading)
            }
        } header: {
            ActionProgressLabel(title: "Learning objectives", isBusy: index == nil && error == nil && job == nil)
                .controlSize(.small)
        }
    }

    private func objectiveRow(_ objective: CloudLearningObjective) -> some View {
        let recent = activity?.goal(objective)
        let prerequisites = objective.prerequisiteConceptIDs.compactMap { graph.concepts[$0] }
        let related = objective.conceptIDs.filter {
            $0 != concept.id && $0 != objective.conceptID && !objective.prerequisiteConceptIDs.contains($0)
        }
        return DisclosureGroup {
            VStack(alignment: .leading, spacing: 12) {
                Text(objective.teachingIntent).font(.callout).foregroundStyle(.secondary)
                if objective.conceptID != concept.id, let owner = graph.concepts[objective.conceptID] {
                    Button { select(owner.id) } label: {
                        Label("Goal for \(owner.title)", systemImage: "target")
                            .multilineTextAlignment(.leading).frame(minHeight: 44)
                    }
                    .accessibilityHint("Show the main concept for this goal")
                }
                if let recent {
                    Button {
                        open(recent.tool == .practice ? .independent(recent.sessionID) : .session(recent.sessionID))
                    } label: {
                        Label {
                            Text(recent.finished ? "Review last session" : "Resume last session").foregroundStyle(Color.primary)
                        } icon: {
                            Image(systemName: recent.finished ? "clock.arrow.circlepath" : "play.circle")
                        }
                        .frame(minHeight: 44)
                    }
                }
                Button {
                    open(.practice(concept: concept.id, objective: objective.id))
                } label: {
                    Label {
                        Text("Practise with Tutor").foregroundStyle(Color.primary)
                    } icon: { Image(systemName: "graduationcap") }
                    .frame(minHeight: 44)
                }
                PracticeHandoff(target: .init(scope: .init(subjectID: concept.subjectID, conceptID: concept.id),
                                              objectiveID: objective.id, objectiveVersion: objective.version),
                                title: "Practice this goal")
                Text("Success criteria").font(.subheadline.weight(.semibold))
                ForEach(objective.criteria) { criterion in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(criterion.meaning).textSelection(.enabled)
                        if let signal = recent?.observations.first(where: { $0.criterionID == criterion.id }) {
                            TutorMapObservation(observation: signal, open: open)
                        } else if activity != nil {
                            Text("Not yet checked").font(.callout).foregroundStyle(.secondary)
                        }
                        if !criterion.evidence.isEmpty {
                            Button {
                                evidence = EvidencePresentation(references: criterion.evidence)
                            } label: {
                                Label {
                                    Text("View supporting passages").foregroundStyle(Color.primary)
                                } icon: { Image(systemName: "text.quote") }
                                    .font(.callout).frame(minHeight: 44)
                            }
                            .accessibilityHint(criterion.meaning)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Ways to demonstrate it").font(.subheadline.weight(.semibold))
                    ForEach(Array(objective.demonstrationForms.enumerated()), id: \.offset) { _, form in
                        Text(form).font(.callout)
                    }
                }
                conceptLinks("Prerequisites for this goal", concepts: prerequisites, prerequisites: true)
                conceptLinks("Other concepts in this goal", concepts: related.compactMap { graph.concepts[$0] })
            }
            .padding(.vertical, 4)
            .buttonStyle(.borderless)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                if objective.conceptID != concept.id, let owner = graph.concepts[objective.conceptID] {
                    Text("\(objective.dimension.capitalized) · \(owner.title)").font(.caption).foregroundStyle(.secondary)
                } else {
                    Text(objective.dimension.capitalized).font(.caption).foregroundStyle(.secondary)
                }
                Text(objective.title).font(.body.weight(.medium))
                if let state = recent?.state, state.lastObservedAt != nil {
                    TutorProficiencySummary(proficiency: state)
                } else if let recent {
                    Label(recent.sessionCount == 1 ? "1 study session" : "\(recent.sessionCount) study sessions",
                          systemImage: recent.tool?.icon ?? "graduationcap")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder private func conceptLinks(_ title: String, concepts: [CloudEntity], prerequisites: Bool = false) -> some View {
        if !concepts.isEmpty {
            VStack(alignment: .leading) {
                Text(title).font(.subheadline.weight(.semibold))
                ForEach(concepts) { other in
                    if other.id == concept.id {
                        Label(other.title, systemImage: "scope").foregroundStyle(.secondary)
                    } else {
                        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
                        layout {
                            Button { select(other.id) } label: {
                                Label {
                                    Text(other.title).foregroundStyle(Color.primary)
                                } icon: {
                                    Image(systemName: prerequisites ? "key.fill" : "arrow.triangle.branch")
                                }
                                .multilineTextAlignment(.leading).frame(minHeight: 44)
                            }
                            .accessibilityHint("Show in the concept map")
                            if prerequisites {
                                let goals = index?.byConcept[other.id]?.filter { $0.conceptID == other.id } ?? []
                                if !goals.isEmpty {
                                    if !typeSize.isAccessibilitySize { Spacer() }
                                    Menu {
                                        ForEach(goals) { goal in
                                            Button(goal.title) { open(.practice(concept: other.id, objective: goal.id)) }
                                        }
                                    } label: {
                                        Text("Practise").fixedSize(horizontal: true, vertical: false)
                                    }
                                    .menuStyle(.button)
                                    .buttonStyle(.bordered)
                                    .frame(minHeight: 44)
                                    .accessibilityLabel("Choose a goal to practise \(other.title)")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func preparation(retrying: Bool) -> some View {
        let selection = library.selection(for: "preparation").forTutor
        if TutorStartController.configured(selection, in: library) {
            let subjectID = concept.subjectID
            let topicID = library.conceptIndex.hierarchy.placements[concept.id]?.topicID
            VStack(alignment: .leading, spacing: 4) {
                CloudActionButton(retrying ? "Retry subject objectives" : "Prepare subject objectives",
                                  key: "objectives-prepare-" + subjectID.uuidString, systemImage: "sparkles") {
                    guard library.activeSubjectID == subjectID else { throw CancellationError() }
                    _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/objectives/prepare",
                        fields: ["selection": selection.json, "topicID": topicID.map { .string($0.uuidString.lowercased()) } ?? .null])
                }
                Text(library.aiSelectionSummary(selection.json)).font(.caption).foregroundStyle(.secondary)
            }
        } else {
            Button("Choose an AI connection for objectives", systemImage: "slider.horizontal.3", action: settings)
        }
    }
}
