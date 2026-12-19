import Foundation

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
