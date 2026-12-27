import SwiftUI

struct ConceptReviewFields: View {
    @Binding var value: DraftConcept
    let target: String?
    let onSelect: (Bool) -> Void
    let onEvidence: () -> Void
    let onResolutionEvidence: ([EvidenceReference]) -> Void
    @State private var aliases: [String] = []
    private var editedAliases: [String] { aliases.map(\.trimmed).filter { !$0.isEmpty } }
    var body: some View {
        ConceptResolutionControls(concept: $value, onEvidence: onResolutionEvidence)
        Toggle("Include concept", isOn: .init(get: { value.selected }, set: onSelect))
            .accessibilityLabel("Include concept: " + value.name)
        TextField("Concept name", text: $value.name)
            .accessibilityLabel("Concept name")
        TextField("Explanation", text: $value.explanation, axis: .vertical)
            .accessibilityLabel("Explanation")
        ForEach(aliases.indices, id: \.self) { index in
            TextField("Alias", text: Binding(
                get: { aliases.indices.contains(index) ? aliases[index] : "" },
                set: { text in
                    guard aliases.indices.contains(index) else { return }
                    aliases[index] = text
                    value.aliases = editedAliases
                }))
                .accessibilityLabel("Alias \(index + 1)")
        }
        Button("Add alias", systemImage: "plus") { aliases.append("") }
            .buttonStyle(.borderless)
            .disabled(aliases.count >= 100 || aliases.contains { $0.trimmed.isEmpty })
            .onChange(of: value.aliases, initial: true) { _, saved in
                if saved != editedAliases { aliases = saved }
            }
        if let reason = value.reviewReason { ReviewFlag(text: reason) }
        if let target {
            Toggle("Merge with \(target)", isOn: Binding(get: { value.acceptMerge }, set: { accept in
                // Toggling back to the original value before autosave is still an explicit choice.
                var edited = value
                edited.acceptMerge = accept
                edited.mergeDecisionLocked = true
                value = edited
            }))
            if let reason = value.mergeReason, !reason.isEmpty { Text(reason).font(.callout).foregroundStyle(.secondary) }
            Text("Merging keeps the existing name and explanation and adds this source’s facts and wording.")
                .font(.caption).foregroundStyle(.secondary)
        }
        OriginalContentDisclosure(
            isEdited: value.isUserEdited,
            original: value.original.name + ": " + value.original.explanation
        )
        Button("View source", action: onEvidence)
    }
}

struct FactReviewFields: View {
    @Binding var value: DraftFact
    let onSelect: (Bool) -> Void
    let onEvidence: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            Toggle("Include fact", isOn: .init(get: { value.selected }, set: onSelect))
                .accessibilityLabel("Include fact: " + value.statement)
            TextField("Statement", text: $value.statement, axis: .vertical)
                .accessibilityLabel("Statement")
            Picker("Type", selection: $value.kind) {
                ForEach(FactKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
            }
            .pickerStyle(.menu)
            .buttonStyle(.borderless)
            TextField("Qualifications or conditions", text: $value.qualifications, axis: .vertical)
                .accessibilityLabel("Qualifications or conditions")
            if let reason = value.reviewReason { ReviewFlag(text: reason) }
            OriginalContentDisclosure(
                isEdited: value.isUserEdited,
                original: value.original.statement,
                qualifications: value.original.qualifications
            )
            Button("View source", action: onEvidence)
                .buttonStyle(.borderless)
        }.padding(.vertical, 6)
    }
}

struct ConnectionReviewFields: View {
    @Binding var value: DraftConnection
    let from: String
    let to: String
    let onSelect: (Bool) -> Void
    let onEvidence: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Toggle(isOn: .init(get: { value.selected }, set: onSelect)) {
                Text(from + " " + value.kind.label + " " + to).font(.headline)
            }
            .accessibilityHint("Includes the supporting facts and concepts when selected.")
            if value.isInferred { Label("Inferred connection", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary) }
            Picker("Relationship", selection: $value.kind) {
                ForEach(ConnectionKind.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.menu)
            .buttonStyle(.borderless)
            TextField("Connection explanation", text: $value.explanation, axis: .vertical)
                .accessibilityLabel("Connection explanation")
            if let reason = value.reviewReason { ReviewFlag(text: reason) }
            OriginalContentDisclosure(
                isEdited: value.isUserEdited,
                original: value.original.explanation,
                title: "Original explanation"
            )
            Button("View supporting passages", action: onEvidence)
                .buttonStyle(.borderless)
        }.padding(.vertical, 6)
    }
}
