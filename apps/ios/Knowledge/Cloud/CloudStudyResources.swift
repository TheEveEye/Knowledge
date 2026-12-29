import SwiftUI

/// The study endpoint omits private solutions. Tutor and Recall continue to
/// authorize their own evidence and select their own tasks.
private nonisolated struct StudyResponse: Decodable, Sendable {
    let revisionID: UUID
    let resources: [Resource]

    struct Resource: Decodable, Sendable, Identifiable {
        let id: String
        let conceptID: UUID
        let origin: String
        let title: String
        let criteria: [CloudLearningObjective.Criterion]
        let guides: [Guide]?
        let demonstrationForms: [String]
        let explanation: String
        let workedSteps: [String]
        let alternatives: String
        let insufficient: String
        let connection: String
        let contrast: String
        let tasks: [Exercise]
        let table: StudyTable?
    }

    struct Guide: Decodable, Sendable {
        let criterionID: String
        let explanation: String
        let contrast: String
        let connection: String
        let insufficient: String
    }

    struct Exercise: Decodable, Sendable, Identifiable {
        let id: String
        let prompt: String
        let representations: [String]
    }

    struct StudyTable: Decodable, Sendable {
        let title: String
        let headings: [String]
        let rows: [[String]]
    }
}

@MainActor @Observable final class CloudStudyLoader {
    struct Request: Equatable {
        let subjectID: UUID
        let conceptID: UUID
        let revisionID: UUID
        let invalidation: Int
        let attempt: Int
    }

    fileprivate var result: (request: Request, response: StudyResponse)?
    fileprivate var failure: (request: Request, message: String)?
    fileprivate var retry = 0

    func request(for concept: CloudEntity, in library: CloudLibraryStore) -> Request? {
        guard concept.kind == "concept", !concept.isRetired, library.supportsStudyResources,
              library.isForeground, library.loadedSubjectID == concept.subjectID,
              let subject = library.activeSubject, subject.id == concept.subjectID else { return nil }
        return Request(subjectID: subject.id, conceptID: concept.id, revisionID: subject.revisionID,
                       invalidation: library.objectiveInvalidationID(for: subject.id), attempt: retry)
    }

    func load(_ request: Request?, in library: CloudLibraryStore) async {
        guard let request, result?.request != request else { return }
        let path = "/api/v1/subjects/\(request.subjectID.uuidString.lowercased())/entries/\(request.conceptID.uuidString.lowercased())/study"
        do {
            let response = try await library.client.decoded(StudyResponse.self, path: path)
            try Task.checkCancellation()
            guard library.activeSubjectID == request.subjectID, response.revisionID == request.revisionID,
                  response.resources.allSatisfy({ $0.conceptID == request.conceptID }) else { return }
            failure = nil
            result = (request, response)
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled { failure = (request, error.localizedDescription) }
        }
    }
}

struct CloudStudyResources: View {
    let loader: CloudStudyLoader
    let request: CloudStudyLoader.Request
    @Binding var evidence: EvidencePresentation?

    var body: some View {
        if let result = loader.result, result.request == request {
            ForEach(result.response.resources) { resource in
                StudyResourceSection(resource: resource, evidence: $evidence)
            }
        } else if let failure = loader.failure, failure.request.conceptID == request.conceptID,
                  failure.request.revisionID == request.revisionID {
            let retrying = failure.request != request
            Section {
                InlineErrorMessage(message: failure.message)
                Button { loader.retry += 1 } label: {
                    ActionProgressLabel(title: "Reload study material", systemImage: "arrow.clockwise", isBusy: retrying)
                }
                .disabled(retrying)
            }
        }
    }
}

private struct StudyResourceSection: View {
    let resource: StudyResponse.Resource
    @Binding var evidence: EvidencePresentation?

    // Older clients receive a summary of one guide on the resource. Show
    // each of those details just once, beside the skill that it supports.
    private var guides: [StudyResponse.Guide] {
        (resource.guides ?? []).filter { guide in
            resource.criteria.contains { $0.id == guide.criterionID }
        }
    }

    var body: some View {
        Section {
            Text(resource.title).font(.headline)
            if !resource.explanation.isEmpty { ChatMathText(source: resource.explanation, literal: true).textSelection(.enabled) }
            if let table = resource.table {
                DisclosureGroup(table.title) {
                    ReadingTable(headings: table.headings, rows: table.rows)
                }
            }
            if !resource.workedSteps.isEmpty {
                DisclosureGroup("Worked example") {
                    ForEach(Array(resource.workedSteps.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .firstTextBaseline) {
                            Text("\(index + 1).").monospacedDigit().foregroundStyle(.secondary)
                                .accessibilityLabel("Step \(index + 1)")
                            ChatMathText(source: step, literal: true).textSelection(.enabled)
                        }
                    }
                }
            }
            if !resource.connection.isEmpty, !guides.contains(where: { $0.connection == resource.connection }) {
                ChatMathText(source: resource.connection, literal: true).textSelection(.enabled)
            }
            if !resource.contrast.isEmpty, !guides.contains(where: { $0.contrast == resource.contrast }) {
                DisclosureGroup("Compare") { ChatMathText(source: resource.contrast, literal: true).textSelection(.enabled) }
            }
            let prompts = resource.tasks.filter { $0.representations.contains("prompt") }
            if !prompts.isEmpty {
                DisclosureGroup("Try it") {
                    ForEach(prompts) { task in ChatMathText(source: task.prompt, literal: true).textSelection(.enabled) }
                }
            }
            DisclosureGroup("Check your reasoning") {
                ForEach(resource.criteria) { criterion in
                    VStack(alignment: .leading, spacing: 8) {
                        ChatMathText(source: criterion.meaning, literal: true)
                        if let guide = guides.first(where: { $0.criterionID == criterion.id }) {
                            studyGuide(guide)
                        }
                        if !criterion.evidence.isEmpty {
                            MaterialSourceButton(title: "View evidence") {
                                evidence = EvidencePresentation(references: criterion.evidence, showsContext: true)
                            }
                        }
                    }
                }
                if !resource.alternatives.isEmpty { Text(resource.alternatives) }
                if !resource.insufficient.isEmpty, !guides.contains(where: { $0.insufficient == resource.insufficient }) {
                    Text(resource.insufficient)
                }
                ForEach(resource.demonstrationForms, id: \.self) { Text($0).foregroundStyle(.secondary) }
            }
        } header: {
            Text(resource.origin == "authored" ? "Authored study material" : "Generated study material")
        }
    }

    @ViewBuilder
    private func studyGuide(_ guide: StudyResponse.Guide) -> some View {
        if !guide.explanation.isEmpty, guide.explanation != resource.explanation {
            ChatMathText(source: guide.explanation, literal: true).textSelection(.enabled)
        }
        if !guide.connection.isEmpty {
            ChatMathText(source: guide.connection, literal: true).textSelection(.enabled)
        }
        if !guide.contrast.isEmpty {
            Text("Compare").font(.subheadline.weight(.medium))
            ChatMathText(source: guide.contrast, literal: true).textSelection(.enabled)
        }
        if !guide.insufficient.isEmpty {
            Text("What would still be missing").font(.subheadline.weight(.medium))
            ChatMathText(source: guide.insufficient, literal: true).textSelection(.enabled)
        }
    }
}

struct ReadingTable: View {
    let headings: [String]
    let rows: [[String]]
    // Imported tables keep the original column order and empty cells.
    // Index zero is the header. Each change stays next to its row.
    var correctedLines: Set<Int>? = nil

    private var columns: Range<Int> {
        0..<max(headings.count, rows.map(\.count).max() ?? 0)
    }

    var body: some View {
        if correctedLines != nil {
            ScrollView(.horizontal) {
                grid.font(.callout).textSelection(.enabled)
            }
            .scrollBounceBehavior(.basedOnSize)
        } else {
            ViewThatFits(in: .horizontal) {
                grid.fixedSize(horizontal: true, vertical: false)
                stacked
            }
            .textSelection(.enabled)
            .padding(.vertical, 4)
        }
    }

    private var grid: some View {
        Grid(alignment: .leading, horizontalSpacing: correctedLines == nil ? 20 : 14, verticalSpacing: 10) {
            GridRow {
                ForEach(columns, id: \.self) { i in
                    Text(heading(i)).font(.subheadline.weight(.medium))
                }
                change(0)
            }
            .accessibilityHidden(correctedLines?.contains(0) != true)
            Divider().gridCellUnsizedAxes(.horizontal)
            ForEach(rows.indices, id: \.self) { row in
                GridRow {
                    ForEach(columns, id: \.self) { column in
                        let value = cell(row, column)
                        Text(verbatim: value).accessibilityLabel("\(heading(column)), \(value.isEmpty ? "Blank" : value)")
                    }
                    change(row + 1)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    @ViewBuilder private func change(_ index: Int) -> some View {
        if correctedLines?.contains(index) == true {
            Image(systemName: "pencil").accessibilityLabel("Your correction")
        }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(rows.indices, id: \.self) { row in
                if row > 0 { Divider() }
                ForEach(columns, id: \.self) { column in
                    VStack(alignment: .leading) {
                        Text(heading(column)).font(.subheadline.weight(.medium))
                        Text(cell(row, column))
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private func heading(_ index: Int) -> String {
        guard headings.indices.contains(index), !headings[index].isEmpty else { return "Column \(index + 1)" }
        return headings[index]
    }

    private func cell(_ row: Int, _ column: Int) -> String {
        let values = rows[row]
        guard values.indices.contains(column), correctedLines != nil || !values[column].isEmpty else { return "Blank" }
        return values[column]
    }
}
