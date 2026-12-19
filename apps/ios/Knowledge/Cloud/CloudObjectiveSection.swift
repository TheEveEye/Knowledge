import SwiftUI

struct CloudObjectiveSection: View {
    let concept: CloudEntity
    let graph: CloudConceptGraph
    let index: CloudObjectiveIndex?
    let error: String?
    let loading: Bool
    let reload: () -> Void
    let settings: () -> Void
    let select: (UUID) -> Void
    @Binding var evidence: EvidencePresentation?
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let job = library.currentJob(kind: "prepareObjectives")
        Section {
            if let index {
                let objectives = index.byConcept[concept.id] ?? []
                ForEach(objectives) { objective in
                    objectiveRow(objective).id(objective.version)
                }
                if index.issueConceptIDs.contains(concept.id) {
                    Label("Some objectives couldn’t be verified against the source material.", systemImage: "exclamationmark.triangle")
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
        let prerequisites = objective.prerequisiteConceptIDs.compactMap { graph.concepts[$0] }
        let related = objective.conceptIDs.filter { $0 != concept.id && !objective.prerequisiteConceptIDs.contains($0) }
        return DisclosureGroup {
            VStack(alignment: .leading, spacing: 12) {
                Text(objective.teachingIntent).font(.callout).foregroundStyle(.secondary)
                Text("Success criteria").font(.subheadline.weight(.semibold))
                ForEach(objective.criteria) { criterion in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(criterion.meaning).textSelection(.enabled)
                        if !criterion.evidence.isEmpty {
                            Button {
                                evidence = EvidencePresentation(references: criterion.evidence)
                            } label: {
                                Label("View supporting passages", systemImage: "text.quote")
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
                conceptLinks("Suggested prerequisites", concepts: prerequisites)
                conceptLinks("Related concepts", concepts: related.compactMap { graph.concepts[$0] })
            }
            .padding(.vertical, 4)
            .buttonStyle(.borderless)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(objective.dimension.capitalized).font(.caption).foregroundStyle(.secondary)
                Text(objective.title).font(.body.weight(.medium))
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder private func conceptLinks(_ title: String, concepts: [CloudEntity]) -> some View {
        if !concepts.isEmpty {
            VStack(alignment: .leading) {
                Text(title).font(.subheadline.weight(.semibold))
                ForEach(concepts) { other in
                    if other.id == concept.id {
                        Label(other.title, systemImage: "scope").foregroundStyle(.secondary)
                    } else {
                        Button { select(other.id) } label: {
                            Label(other.title, systemImage: "arrow.triangle.branch")
                                .multilineTextAlignment(.leading).frame(minHeight: 44)
                        }
                        .accessibilityHint("Show in the concept map")
                    }
                }
            }
        }
    }

    @ViewBuilder private func preparation(retrying: Bool) -> some View {
        let selection = library.selection(for: "preparation")
        let connection = library.connections.first {
            UUID(uuidString: $0.text("id")) == selection.connectionID && $0.text("status") == "active"
        }
        if selection.funding == "api" ? library.apiEnabled : connection != nil {
            let subjectID = concept.subjectID
            let topicID = library.conceptIndex.hierarchy.placements[concept.id]?.topicID
            let funding = selection.funding == "api" ? "Server API allowance" : connection?.value("label").string ?? "ChatGPT"
            VStack(alignment: .leading, spacing: 4) {
                CloudActionButton(retrying ? "Retry subject objectives" : "Prepare subject objectives",
                                  key: "objectives-prepare-" + subjectID.uuidString, systemImage: "sparkles") {
                    guard library.activeSubjectID == subjectID else { throw CancellationError() }
                    _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/objectives/prepare",
                        fields: ["selection": selection.json, "topicID": topicID.map { .string($0.uuidString.lowercased()) } ?? .null])
                }
                Text("\(selection.model) · \(funding)").font(.caption).foregroundStyle(.secondary)
            }
        } else {
            Button("Choose an AI connection for objectives", systemImage: "slider.horizontal.3", action: settings)
        }
    }
}
