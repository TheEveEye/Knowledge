import SwiftUI

struct CloudRecallQuestionLibrary: View {
    let subjectID: UUID
    var topicID: UUID? = nil
    var category: RecallOverviewCategory? = nil
    @Environment(CloudLibraryStore.self) private var library
    var body: some View {
        if library.activeSubjectID == subjectID, library.loadedSubjectID == subjectID {
            QuestionBankContent(subjectID: subjectID, topicID: topicID, category: category)
                .id(subjectID)
                .id(ObjectIdentifier(library))
        } else {
            ProgressView("Loading questions…").cloudConnectionGate()
        }
    }
}

extension CloudLibraryStore {
    func scopedRecallMaterials(_ materials: [CloudJSON], in topicID: UUID?) -> [CloudJSON] {
        guard let topicID else { return materials }
        var ids: Set<String> = [topicID.uuidString.lowercased()], changed = true
        while changed {
            changed = false
            for topic in entries where topic.kind == "topic" && !topic.isRetired && ids.contains(topic.text("parentID").lowercased()) {
                if ids.insert(topic.id.uuidString.lowercased()).inserted { changed = true }
            }
        }
        let concepts = Set(entries.filter { $0.kind == "placement" && !$0.isRetired && ids.contains($0.text("topicID").lowercased()) }.map { $0.text("conceptID").lowercased() })
        return materials.filter { material in
            let snapshot = material.value("snapshot")
            return concepts.contains(snapshot.text("conceptID").lowercased()) || snapshot.value("relatedConceptIDs").array.contains { concepts.contains($0.string?.lowercased() ?? "") }
        }
    }
}

private struct QuestionBankContent: View {
    let subjectID: UUID
    let topicID: UUID?
    let category: RecallOverviewCategory?
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    private struct ReadID: Equatable {
        let epoch: UUID?
        let ready: Bool
        let retry: Int
    }
    @State private var retry = 0
    @State private var bank: [CloudJSON] = []
    @State private var expanded: [String: Set<String>] = [:]
    @State private var loading = true
    @State private var error: String?
    private var readID: ReadID {
        ReadID(epoch: library.materialEpochs[subjectID], ready: library.ready, retry: retry)
    }
    private var scoped: [CloudJSON] { library.scopedRecallMaterials(bank, in: topicID) }
    private var visible: [CloudJSON] {
        scoped.filter { material in
            guard material.value("target") != .null, material.text("status") == "ready", material.value("current").flag else { return false }
            guard let category else { return true }
            let target = material.value("target")
            guard !target.value("excluded").flag else { return false }
            switch category { case .due: return target.value("due").flag; case .new: return target.value("isNew").flag; case .assessed: return target.value("assessed").flag }
        }
    }
    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Section {
                        InlineErrorMessage(message: error)
                        Button { retry += 1 } label: {
                            ActionProgressLabel(title: "Retry", isBusy: loading, busyTitle: "Loading questions…")
                        }.disabled(loading)
                    }
                }
                ForEach(visible, id: \.cloudID) { material in
                    CloudRecallQuestionBankRow(subjectID: subjectID, material: material, bank: bank,
                                               expanded: $expanded, showConcept: category != nil)
                }
                if category == nil {
                    let other = scoped.filter { $0.text("status") != "ready" || !$0.value("current").flag || $0.value("target") == .null || !$0.value("bank").text("issue").isEmpty }
                    if !other.isEmpty {
                        Section("Other saved material") {
                            materialGroup("Background information", items: other.filter { $0.text("status") == "context" })
                            materialGroup("Covered by other questions", items: other.filter { $0.text("status") == "duplicate" })
                            materialGroup("Needs attention", items: other.filter { !["context", "duplicate"].contains($0.text("status")) })
                        }
                    }
                }
                if !loading, error == nil, visible.isEmpty {
                    if let category { ContentUnavailableView("No \(category.title.lowercased())", systemImage: "list.bullet.rectangle", description: Text("There are no matching learning targets in this subject or topic.")) }
                    else if scoped.isEmpty { Text("Prepare Recall to create questions from your saved facts.").foregroundStyle(.secondary) }
                }
            }
            .overlay { if loading, error == nil, visible.isEmpty, category != nil || scoped.isEmpty { ProgressView("Loading questions…") } }
            .navigationTitle(category?.title ?? "Recall questions")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
        .task(id: readID) { [request = readID] in
            guard request.ready, request == readID, !Task.isCancelled else { return }
            loading = true
            do {
                let result = try await library.questionBank(for: subjectID, force: category == .due || category == .new)
                guard request == readID, !Task.isCancelled else { return }
                bank = result
                error = nil
            } catch {
                guard request == readID, !Task.isCancelled else { return }
                self.error = error.localizedDescription
            }
            loading = false
        }
        .cloudConnectionGate()
    }
    @ViewBuilder private func materialGroup(_ title: String, items: [CloudJSON]) -> some View {
        if !items.isEmpty {
            DisclosureGroup {
                ForEach(items, id: \.cloudID) { material in
                    DisclosureGroup(material.value("snapshot").text("statement")) {
                        Text(material.value("snapshot").text("conceptName")).font(.caption).foregroundStyle(.secondary)
                        Text(material.value("snapshot").value("learningPlan").text("reason")).foregroundStyle(.secondary)
                        if !material.value("bank").text("issue").isEmpty { ReviewFlag(text: material.value("bank").text("issue")) }
                        CloudActionButton("Regenerate", key: "regenerate-" + material.text("id")) {
                            _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/prepare", fields: ["selection": library.selection(for: "preparation").json, "regenerateMaterialID": material.value("id")])
                        }
                    }
                }
            } label: { HStack { Text(title); Spacer(); Text(items.count.formatted()).foregroundStyle(.secondary) } }
        }
    }
}

private struct CloudRecallQuestionBankRow: View {
    let subjectID: UUID
    let material: CloudJSON
    let bank: [CloudJSON]
    @Binding var expanded: [String: Set<String>]
    var showConcept = false
    @Environment(CloudLibraryStore.self) private var library
    @State private var busy = false
    @State private var evidence: EvidencePresentation?
    @State private var error: String?
    @State private var pendingExposures: [String: Int] = [:]
    @State private var exposureScope = Set<String>()
    @State private var exposureConflict = false
    private var questions: [CloudJSON] { material.value("bank").value("questions").array.filter { $0.value("verified").flag } }
    private var target: CloudJSON { material.value("target") }
    private var path: String { "/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/targets/\(target.text("id"))" }
    var body: some View {
        if let first = questions.first {
            switch Result(catching: { try CloudRecallPresentation.question(first, targetID: material.text("id"), library: library, bank: bank) }) {
            case .success(let question):
                // A regenerated bank must record exposure before revealing new variants.
                let variants = Set(questions.map(\.cloudID))
                DisclosureGroup(isExpanded: Binding(get: { expanded[material.cloudID] == variants }, set: { value in
                    if !value { expanded[material.cloudID] = nil }
                    else { run { try await expose(questions); withAnimation { expanded[material.cloudID] = variants } } }
                })) {
                    VStack(alignment: .leading, spacing: 8) {
                        answerDetails(question)
                        ForEach(questions.dropFirst(), id: \.cloudID) { value in
                            if let variant = try? CloudRecallPresentation.question(value, targetID: material.text("id"), library: library, bank: bank) {
                                Divider(); RecallText(source: variant.prompt).font(.subheadline.weight(.semibold)); answerDetails(variant)
                            }
                        }
                    }.padding(.vertical, 4)
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            if showConcept { Text(question.material.conceptName).font(.caption).foregroundStyle(.secondary) }
                            RecallText(source: question.prompt).font(.body.weight(.medium))
                            if target.value("excluded").flag { Label("Excluded from practice", systemImage: "pause.circle").font(.caption).foregroundStyle(.secondary) }
                            if let issue = target.value("issue").string { Text(issue).font(.caption).foregroundStyle(.secondary) }
                        }
                        if busy { ProgressView() }
                    }
                }
                .disabled(busy)
                .swipeActions(edge: .leading, allowsFullSwipe: false) {
                    Button("View source", systemImage: "doc.text.magnifyingglass") { run { try await expose([first]); evidence = .init(references: question.sourceEvidence) } }.tint(.blue)
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    Button(target.value("excluded").flag ? "Restore" : "Exclude", systemImage: target.value("excluded").flag ? "arrow.uturn.backward" : "pause.circle") {
                        run { _ = try await library.mutate(path, method: "PATCH", fields: ["expectedVersion": target.value("version"), "excluded": .bool(!target.value("excluded").flag)]); try await library.refresh() }
                    }.tint(.orange)
                    Button("Regenerate", systemImage: "sparkles") {
                        run { _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/prepare", fields: ["selection": library.selection(for: "preparation").json, "regenerateMaterialID": material.value("id")]); try await library.refresh() }
                    }.tint(.indigo)
                }
                .sheet(item: $evidence) { EvidenceView(presentation: $0).cloudConnectionGate() }
                .errorAlert("Recall", message: $error)
            case .failure(let error): InlineErrorMessage(message: error.localizedDescription)
            }
        } else {
            Text("No verified questions are available for this material.").foregroundStyle(.secondary)
        }
    }
    private func answerDetails(_ question: RecallQuestion) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            RecallAnswerDetails(question: question)
            if let notes = question.precisionNotes, !notes.isEmpty { Text("Non-blocking precision notes").font(.subheadline); ForEach(notes) { Text($0.text).font(.caption).foregroundStyle(.secondary) } }
            Text("Answer format: " + question.input.kind.rawValue).font(.caption)
        }
    }
    private func expose(_ variants: [CloudJSON]) async throws {
        let scope = Set(variants.map(\.cloudID))
        if pendingExposures.isEmpty || scope != exposureScope || exposureConflict {
            // A confirmed conflict needs current versions. Keep the original request
            // after transport errors, and never repeat confirmed targets on retry.
            let rows = exposureConflict ? try await library.questionBank(for: subjectID, force: true) : bank
            let ids = !pendingExposures.isEmpty && scope == exposureScope
                ? Set(pendingExposures.keys)
                : Set(variants.flatMap { $0.value("criteria").array.map { $0.text("unitKey") } })
            pendingExposures = try Dictionary(uniqueKeysWithValues: ids.map { id in
                guard let row = rows.first(where: { $0.text("id") == id }) else { throw KnowledgeAccountError.invalidResponse }
                return (id, row.value("target").value("version").int)
            })
            exposureScope = scope
            exposureConflict = false
        }
        for id in pendingExposures.keys.sorted() {
            guard let version = pendingExposures[id] else { continue }
            do {
                _ = try await library.mutate("/api/v1/subjects/\(subjectID.uuidString.lowercased())/recall/targets/\(id)/exposure", fields: ["expectedVersion": .number(version)])
            } catch let failure as CloudFailure where failure.code == "VERSION_CONFLICT" {
                exposureConflict = true
                throw failure
            }
            pendingExposures[id] = nil
        }
        // Each confirmed mutation changes materialEpochs, restarting the full
        // bank read independently of the dashboard refresh.
        library.scheduleRefresh()
    }
    private func run(_ operation: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }; busy = true; error = nil
        Task { defer { busy = false }; do { try await operation() } catch is CancellationError { } catch { self.error = error.localizedDescription } }
    }
}
