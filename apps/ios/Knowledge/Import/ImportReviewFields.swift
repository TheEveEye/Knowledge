import SwiftUI

struct ConceptReviewFields: View {
    @Binding var value: DraftConcept
    let target: String?
    let onEvidence: () -> Void
    let onResolutionEvidence: ([EvidenceReference]) -> Void
    @State private var aliases: [String] = []
    private var editedAliases: [String] { aliases.map(\.trimmed).filter { !$0.isEmpty } }
    var body: some View {
        ImportReviewEvidence(reason: value.reviewReason, references: value.evidence, action: onEvidence)
        if let target {
            Toggle("Merge with \(target)", isOn: Binding(get: { value.acceptMerge }, set: { accept in
                // Toggling back before autosave is still an explicit choice.
                var edited = value
                edited.acceptMerge = accept
                edited.mergeDecisionLocked = true
                value = edited
            }))
            if let reason = value.mergeReason, !reason.isEmpty { Text(reason).font(.callout).foregroundStyle(.secondary) }
            if value.acceptMerge {
                Text("Merging keeps the target’s name and explanation and adds this source’s facts and wording.")
                    .font(.callout)
            }
        }
        ConceptResolutionControls(concept: $value, onEvidence: onResolutionEvidence)
        ReviewTextField(title: "Concept name", text: $value.name)
        ReviewTextField(title: "Explanation", text: $value.explanation)
        OriginalContentDisclosure(isEdited: value.isUserEdited, original: value.original.name + ": " + value.original.explanation)
        ForEach(aliases.indices, id: \.self) { index in
            HStack {
                TextField("Alias", text: Binding(
                    get: { aliases.indices.contains(index) ? aliases[index] : "" },
                    set: { text in
                        guard aliases.indices.contains(index) else { return }
                        aliases[index] = text
                        value.aliases = editedAliases
                    }))
                    .accessibilityLabel("Alias \(index + 1)")
                Button(role: .destructive) {
                    guard aliases.indices.contains(index) else { return }
                    aliases.remove(at: index)
                    value.aliases = editedAliases
                } label: {
                    Label("Remove alias \(index + 1)", systemImage: "minus.circle")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
            }
        }
        Button("Add alias", systemImage: "plus") { aliases.append("") }
            .foregroundStyle(Color(.label))
            .disabled(aliases.count >= 100 || aliases.contains { $0.trimmed.isEmpty })
            .onChange(of: value.aliases, initial: true) { _, saved in
                if saved != editedAliases { aliases = saved }
            }
    }
}

struct FactReviewFields: View {
    @Binding var value: DraftFact
    let onEvidence: () -> Void
    var body: some View {
        ImportReviewEvidence(reason: value.reviewReason, references: value.evidence, action: onEvidence)
        ReviewTextField(title: "Statement", text: $value.statement)
        Picker("Type", selection: $value.kind) {
            ForEach(FactKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
        }
        ReviewTextField(title: "Qualifications or conditions", text: $value.qualifications, optional: true)
        OriginalContentDisclosure(isEdited: value.isUserEdited, original: value.original.statement,
                                  qualifications: value.original.qualifications)
    }
}

struct ConnectionReviewFields: View {
    @Binding var value: DraftConnection
    let onEvidence: () -> Void
    var body: some View {
        if value.isInferred { Label("Inferred connection", systemImage: "sparkles").font(.callout).foregroundStyle(.secondary) }
        ImportReviewEvidence(reason: value.reviewReason, references: value.evidence, action: onEvidence)
        Picker("Relationship", selection: $value.kind) {
            ForEach(ConnectionKind.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        ReviewTextField(title: "Connection explanation", text: $value.explanation)
        OriginalContentDisclosure(isEdited: value.isUserEdited, original: value.original.explanation,
                                  title: "Original explanation")
    }
}

private struct ReviewTextField: View {
    let title: String
    @Binding var text: String
    var optional = false

    var body: some View {
        VStack(alignment: .leading) {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField(optional ? "Optional" : title, text: $text, axis: .vertical)
                .accessibilityLabel(title)
        }
    }
}

private struct ImportReviewEvidence: View {
    let reason: String?
    let references: [EvidenceReference]
    let action: () -> Void

    var body: some View {
        if let reason, !reason.isEmpty {
            Label(reason, systemImage: "exclamationmark.triangle")
                .font(.callout).foregroundStyle(Color(.label))
        }
        if !references.isEmpty {
            Button(action: action) {
                VStack(alignment: .leading) {
                    Label("View source", systemImage: "text.quote")
                    if let quote = references.first(where: { !$0.quote.isEmpty })?.quote {
                        Text("“\(quote)”").font(.callout).lineLimit(4)
                    }
                }
                .foregroundStyle(Color(.label))
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
        }
    }
}
