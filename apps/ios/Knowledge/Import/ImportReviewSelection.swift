import Foundation

/// Describe only the other selections that the requested toggle would change.
/// Recompute before committing so a confirmation cannot apply to different items.
nonisolated struct RelatedImportSelection: Equatable {
    let version: Int
    let include: Bool
    let ids: Set<UUID>
    let message: String
    var actionTitle: String {
        let total = (ids.count + 1).formatted()
        return include ? "Include \(total) items" : "Exclude \(total) items"
    }

    init?(version: Int, toggling itemID: UUID, include: Bool, from before: ImportDraft, to after: ImportDraft) {
        let concepts = zip(before.concepts, after.concepts).compactMap { old, new in
            old.id != itemID && old.selected != new.selected ? new : nil
        }
        let facts = zip(before.facts, after.facts).compactMap { old, new in
            old.id != itemID && old.selected != new.selected ? new : nil
        }
        let links = zip(before.connections, after.connections).compactMap { old, new in
            old.id != itemID && old.selected != new.selected ? new : nil
        }
        let counts = ImportMaterialCounts(concepts: concepts.count, facts: facts.count, connections: links.count)
        guard !counts.isEmpty else { return nil }
        self.version = version
        self.include = include
        ids = Set(concepts.map(\.id) + facts.map(\.id) + links.map(\.id))
        var text: String
        if include, ids.count == 1, let concept = concepts.first {
            text = "This also includes the concept “\(concept.name)”."
        } else {
            let items = counts.labels.formatted(.list(type: .and))
            text = include ? "This also includes \(items)." : "This also excludes \(items)."
        }
        if include {
            let warnings = concepts.compactMap(\.reviewReason) + facts.compactMap(\.reviewReason)
            if let warning = warnings.first {
                text += warnings.count == 1 && !warning.isEmpty ? "\n\n\(warning)" : "\n\nSome of these items need review."
            }
        }
        message = text
    }
}

nonisolated enum ReviewSelection {
    static func concept(_ id: UUID, selected: Bool, draft: inout ImportDraft, explicit: Bool = true) {
        guard let index = draft.concepts.firstIndex(where: { $0.id == id }) else { return }
        draft.concepts[index].selected = selected
        // Only a person including a flagged concept has reviewed its current
        // identity. Including a dependent fact or link makes no such decision.
        if explicit, selected, draft.concepts[index].reviewReason != nil {
            draft.concepts[index].mergeDecisionLocked = true
        }
        if !selected {
            let removedFacts = Set(draft.facts.filter { $0.conceptID == id }.map(\.id))
            for index in draft.facts.indices where removedFacts.contains(draft.facts[index].id) { draft.facts[index].selected = false }
            for index in draft.connections.indices where draft.connections[index].fromConceptID == id || draft.connections[index].toConceptID == id
                || !removedFacts.isDisjoint(with: draft.connections[index].supportingFactIDs) { draft.connections[index].selected = false }
        }
    }
    static func fact(_ id: UUID, selected: Bool, draft: inout ImportDraft) {
        guard let index = draft.facts.firstIndex(where: { $0.id == id }) else { return }
        draft.facts[index].selected = selected
        if selected { concept(draft.facts[index].conceptID, selected: true, draft: &draft, explicit: false) }
        else {
            for index in draft.connections.indices where draft.connections[index].supportingFactIDs.contains(id) {
                draft.connections[index].selected = false
            }
        }
    }
    static func connection(_ id: UUID, selected: Bool, draft: inout ImportDraft) {
        guard let index = draft.connections.firstIndex(where: { $0.id == id }) else { return }
        draft.connections[index].selected = selected
        if selected {
            let value = draft.connections[index]
            concept(value.fromConceptID, selected: true, draft: &draft, explicit: false)
            concept(value.toConceptID, selected: true, draft: &draft, explicit: false)
            for factID in value.supportingFactIDs { fact(factID, selected: true, draft: &draft) }
        }
    }
    static func includeSuggested(draft: inout ImportDraft) {
        let unavailableConcepts = Set(draft.concepts.filter { !$0.selected || $0.reviewReason != nil }.map(\.id))
        let unavailableFacts = Set(draft.facts.filter { !$0.selected || $0.reviewReason != nil }.map(\.id))
        for index in draft.connections.indices {
            let link = draft.connections[index]
            guard link.isInferred, link.reviewReason == nil,
                  !unavailableConcepts.contains(link.fromConceptID), !unavailableConcepts.contains(link.toConceptID),
                  unavailableFacts.isDisjoint(with: link.supportingFactIDs) else { continue }
            draft.connections[index].selected = true
        }
    }
}
