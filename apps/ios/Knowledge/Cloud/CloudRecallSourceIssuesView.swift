import SwiftUI

struct CloudRecallSourceIssuesView: View {
    let subjectID: UUID
    let topicID: UUID?
    @Environment(CloudLibraryStore.self) private var library
    @State private var evidence: EvidencePresentation?
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        List {
            if let error {
                InlineErrorMessage(message: error)
            }
            if library.activeSubjectID == subjectID, library.loadedSubjectID == subjectID {
                let entries = library.entries.filter { $0.subjectID == subjectID && !$0.isRetired }
                let materials = sourceIssues(in: entries)
                if materials.isEmpty {
                    if loading {
                        ProgressView("Loading source issues…")
                    } else if error == nil {
                        ContentUnavailableView("No source issues", systemImage: "doc.text.magnifyingglass")
                    }
                } else {
                    ForEach(materials, id: \.cloudID) { material in
                        let entityID = UUID(uuidString: material.text("entityID"))
                        issueSection(material, entry: entries.first { $0.id == entityID })
                    }
                }
            } else {
                ContentUnavailableView("Subject unavailable", systemImage: "books.vertical")
            }
        }
        .navigationTitle("Source issues")
        .sheet(item: $evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
        .task(id: library.materialEpochs[subjectID]) { await loadMaterials() }
        .refreshable { await loadMaterials() }
        .cloudConnectionGate()
    }

    private func loadMaterials() async {
        loading = true
        error = nil
        do {
            try await library.loadRecallMaterials(for: subjectID, includeQuestions: false)
        } catch {
            guard !Task.isCancelled else { return }
            self.error = error is CancellationError ? "Loading was interrupted. Pull to retry." : error.localizedDescription
        }
        if !Task.isCancelled { loading = false }
    }

    private func sourceIssues(in entries: [CloudEntity]) -> [CloudJSON] {
        // Match materialBlocked even when there is no current practice target.
        let issues = library.recall.value("materials").array.filter {
            ["blocked", "sourceIssue"].contains($0.text("status"))
        }
        guard let topicID else { return issues }
        var topics = Set([topicID.uuidString.lowercased()])
        var previousCount: Int
        repeat {
            previousCount = topics.count
            for entry in entries where entry.kind == "topic" && topics.contains(entry.text("parentID").lowercased()) {
                topics.insert(entry.id.uuidString.lowercased())
            }
        } while topics.count != previousCount
        let concepts = Set(entries.filter {
            $0.kind == "placement" && topics.contains($0.text("topicID").lowercased())
        }.map { $0.text("conceptID").lowercased() })
        return issues.filter { material in
            let snapshot = material.value("snapshot")
            return concepts.contains(snapshot.text("conceptID").lowercased())
                || snapshot.value("relatedConceptIDs").array.contains { concepts.contains($0.string?.lowercased() ?? "") }
        }
    }

    private func issueSection(_ material: CloudJSON, entry: CloudEntity?) -> some View {
        let snapshot = material.value("snapshot")
        let statement = snapshot.text("statement")
        let reasons = recordedReasons(material)
        let references = snapshot.value("evidence").array.compactMap { item -> EvidenceReference? in
            guard let sourceID = UUID(uuidString: item.text("sourceID")) else { return nil }
            return EvidenceReference(sourceID: sourceID, segmentID: item.text("segmentID"), quote: item.text("quote"))
        }
        return Section {
            VStack(alignment: .leading, spacing: 6) {
                if !snapshot.text("conceptName").isEmpty {
                    Text(snapshot.text("conceptName")).font(.caption).foregroundStyle(.secondary)
                }
                Text(statement.isEmpty ? entry?.title ?? "Learning target" : statement).font(.headline)
                if reasons.isEmpty {
                    Text("No reason was recorded.").foregroundStyle(.secondary)
                } else {
                    ForEach(reasons, id: \.self) { reason in Text(reason).font(.callout) }
                }
            }
            .textSelection(.enabled)
            if !references.isEmpty {
                Button("View source", systemImage: "doc.text.magnifyingglass") {
                    evidence = EvidencePresentation(references: references)
                }
            } else if let saved = entry?.evidencePresentation, !saved.references.isEmpty {
                Button("View saved entry source", systemImage: "doc.text.magnifyingglass") {
                    evidence = saved
                }
            }
            if let entry, entry.kind == "fact" || entry.kind == "connection" {
                NavigationLink(entry.kind == "fact" ? "Open saved fact" : "Open saved connection") {
                    CloudEntryView(entity: entry)
                }
                if material.value("current").flag, !references.isEmpty, snapshot.text("reviewNote").isEmpty,
                   library.currentJob(kind: "prepareRecall") == nil {
                    CloudActionButton("Regenerate", key: "regenerate-" + material.cloudID, systemImage: "sparkles") {
                        _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/prepare",
                            fields: ["selection": library.selection(for: "preparation").json, "regenerateMaterialID": material.value("id")])
                    }
                }
            }
        }
    }

    private func recordedReasons(_ material: CloudJSON) -> [String] {
        let snapshot = material.value("snapshot")
        let values = [material.value("bank").text("issue"), snapshot.text("reviewNote"), snapshot.value("learningPlan").text("reason")]
        var reasons: [String] = []
        for value in values {
            let reason = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if !reason.isEmpty && !reasons.contains(reason) { reasons.append(reason) }
        }
        return reasons
    }
}
