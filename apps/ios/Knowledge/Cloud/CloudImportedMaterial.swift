import SwiftUI

/// A saved draft no longer contains its entries. Use current, active library
/// records citing this source. These can include merged or re-imported material.
struct ImportedMaterial {
    let sourceID: UUID
    let concepts: [CloudConceptIndex.Row]
    let facts: [UUID: [CloudEntity]]
    let connections: [CloudEntity]

    init(sourceID: UUID, subjectID: UUID, library: CloudLibraryStore) {
        self.sourceID = sourceID
        var conceptIDs = Set<UUID>()
        var facts: [UUID: [CloudEntity]] = [:]
        var connections: [CloudEntity] = []
        for entity in library.entries where entity.subjectID == subjectID && !entity.isRetired {
            guard ["concept", "fact", "connection"].contains(entity.kind) else { continue }
            let cited = entity.fields["sourceIDs"]?.array.contains { UUID(uuidString: $0.string ?? "") == sourceID } == true
            guard cited || entity.fields["evidence"]?.evidenceReferences.contains(where: { $0.sourceID == sourceID }) == true else { continue }
            switch entity.kind {
            case "concept":
                conceptIDs.insert(entity.id)
            case "fact":
                if let owner = UUID(uuidString: entity.text("conceptID")) {
                    conceptIDs.insert(owner)
                    facts[owner, default: []].append(entity)
                }
            default:
                connections.append(entity)
            }
        }
        self.facts = facts
        self.connections = connections
        concepts = library.conceptIndex.rows.filter { $0.concept.subjectID == subjectID && conceptIDs.contains($0.id) }
    }

    var counts: ImportMaterialCounts {
        .init(concepts: concepts.count, facts: facts.values.reduce(0) { $0 + $1.count }, connections: connections.count)
    }
}

struct CloudSavedImport: View {
    let title: String
    let draft: CloudJSON
    @State private var search = ""
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        if let sourceID = UUID(uuidString: draft.text("sourceID")),
           let subject = library.activeSubject, subject.id == UUID(uuidString: draft.text("subjectID")),
           library.loadedSubjectID == subject.id {
            let material = ImportedMaterial(sourceID: sourceID, subjectID: subject.id, library: library)
            let id = sourceID.uuidString.lowercased()
            let items = library.subjectMaterials.filter { $0.materialSources.contains(id) }
            List {
                if search.trimmed.isEmpty {
                    Section {
                        VStack(alignment: .leading) {
                            Text(title).font(.headline).accessibilityAddTraits(.isHeader)
                            Label("Saved in \(subject.name)", systemImage: "checkmark.circle")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if !material.concepts.isEmpty, let job = library.currentJob(kind: "prepareObjectives") {
                        Section {
                            CloudJobRow(job: job)
                        } header: {
                            Text("Skills for this subject")
                        } footer: {
                            Text("You can still study a saved section with Tutor.")
                        }
                    }
                    SourceStudyGuide(sourceID: id, items: items)
                    ImportedMaterialSections(material: material)
                } else {
                    MaterialSearchResults(query: search.trimmed, filter: { $0.materialSources.contains(id) })
                }
            }
            .modifier(ImportReadingWidth())
            .searchable(text: $search, placement: .toolbar, prompt: "Search text or “Page 3”")
            .searchToolbarBehavior(.minimize)
            .modifier(ReadingTutorHost())
        } else {
            ContentUnavailableView("Import saved", systemImage: "checkmark.circle")
        }
    }
}

struct ImportedMaterialSections: View {
    let material: ImportedMaterial
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        if !material.concepts.isEmpty {
            Section("Concepts from this source · \(material.concepts.count)") {
                ForEach(material.concepts) { row in
                    NavigationLink {
                        CloudEntryView(entity: row.concept)
                    } label: {
                        VStack(alignment: .leading) {
                            Text(row.concept.title).font(.headline)
                            let count = material.facts[row.id]?.count ?? 0
                            let facts = count == 1 ? "1 fact" : "\(count.formatted()) facts"
                            Text(count > 0 ? "\(row.path) · \(facts)" : row.path)
                                .font(.subheadline).foregroundStyle(.secondary)
                            let explanation = row.concept.text("explanation")
                            if !explanation.isEmpty { Text(explanation).font(.callout).lineLimit(2) }
                        }
                    }
                }
            }
        }
        if !material.connections.isEmpty {
            Section("Connections from this source") {
                ForEach(material.connections) { link in
                    NavigationLink {
                        CloudEntryView(entity: link)
                    } label: {
                        VStack(alignment: .leading) {
                            let kind = ConnectionKind(rawValue: link.text("kind"))?.label ?? link.text("kind")
                            Text("\(name(link.text("fromConceptID"))) \(kind) \(name(link.text("toConceptID")))")
                                .font(.headline)
                            Text(link.text("explanation")).lineLimit(2)
                            if link.fields["isInferred"]?.flag == true {
                                Text("Inferred connection").font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }
    }

    private func name(_ id: String) -> String {
        UUID(uuidString: id).flatMap { library.conceptIndex.byID[$0]?.concept.title } ?? "Unavailable concept"
    }
}

/// Keep the facts, their qualifications and their citations together before
/// the generated study resources. Large sets can be opened a few at a time.
struct CloudConceptFacts: View {
    let concept: CloudEntity
    @Binding var evidence: EvidencePresentation?
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        let facts = library.entries.filter {
            $0.kind == "fact" && !$0.isRetired && UUID(uuidString: $0.text("conceptID")) == concept.id
        }
        if !facts.isEmpty {
            Section("Facts") {
                ForEach(facts.prefix(3)) { row($0) }
                if facts.count > 3 {
                    DisclosureGroup("More facts · \(facts.count - 3)") {
                        ForEach(facts.dropFirst(3)) { row($0) }
                    }
                }
            }
        }
    }

    private func row(_ fact: CloudEntity) -> some View {
        SavedFactRow(kind: fact.text("kind"), origin: fact.text("origin"), backgroundNote: fact.fields["background"]?.text("text"),
                     statement: fact.text("statement"), qualifications: fact.text("qualifications"),
                     isUserEdited: !fact.protectedFields.isEmpty, reviewNote: fact.fields["reviewNote"]?.string,
                     hasEvidence: !fact.evidencePresentation.references.isEmpty) { evidence = fact.evidencePresentation }
            .contextMenu { NavigationLink("Edit fact") { CloudEntryView(entity: fact) } }
    }
}
