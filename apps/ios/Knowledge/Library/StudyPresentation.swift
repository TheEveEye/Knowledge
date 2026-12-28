import SwiftUI

struct ConceptSummarySection: View {
    let explanation: String
    let aliases: [String]
    var hasEvidence = true
    let onViewSource: () -> Void

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                ChatMathText(source: explanation, literal: true).textSelection(.enabled)
                if !aliases.isEmpty {
                    Text("Also known as \(aliases.joined(separator: ", "))")
                        .font(.subheadline).foregroundStyle(.secondary).textSelection(.enabled)
                }
            }
            if hasEvidence {
                Button(action: onViewSource) {
                    Label {
                        Text("View source").foregroundStyle(Color(.label))
                    } icon: { Image(systemName: "text.quote") }
                }
                .accessibilityHint("Shows passages for this concept")
            }
        }
    }
}

struct SavedFactRow: View {
    let kind: String
    var origin = ""
    var backgroundNote: String?
    let statement: String
    let qualifications: String
    let isUserEdited: Bool
    let reviewNote: String?
    var hasEvidence = true
    let onViewSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            let label = [kind.capitalized, origin.capitalized, isUserEdited ? "Edited by you" : ""]
            Text(label.filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline.weight(.medium))
            ChatMathText(source: statement, literal: true).textSelection(.enabled)
            if !qualifications.isEmpty {
                VStack(alignment: .leading) {
                    Text("Conditions").font(.subheadline.weight(.medium))
                    ChatMathText(source: qualifications, literal: true).textSelection(.enabled)
                }
            }
            if let backgroundNote, !backgroundNote.isEmpty {
                DisclosureGroup("Inferred background") {
                    ChatMathText(source: backgroundNote, literal: true).textSelection(.enabled)
                }
            }
            if let reviewNote, !reviewNote.isEmpty { SourceReviewNote(text: reviewNote) }
            if hasEvidence {
                MaterialSourceButton(title: "View source", action: onViewSource)
                    .accessibilityHint("Shows passages for this fact")
            }
        }
        .padding(.vertical, 4)
    }
}

struct SavedConnectionRow<Heading: View>: View {
    @ViewBuilder let heading: () -> Heading
    let explanation: String
    let isInferred: Bool
    let isUserEdited: Bool
    let reviewNote: String?
    var hasEvidence = true
    let onViewSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            heading()
            ChatMathText(source: explanation, literal: true).textSelection(.enabled)
            if isInferred { Label("Inferred connection", systemImage: "sparkles").font(.subheadline).foregroundStyle(.secondary) }
            if isUserEdited { Text("Edited by you").font(.subheadline).foregroundStyle(.secondary) }
            if let reviewNote, !reviewNote.isEmpty { SourceReviewNote(text: reviewNote) }
            if hasEvidence { MaterialSourceButton(title: "View supporting passages", action: onViewSource) }
        }
        .padding(.vertical, 4)
    }
}

struct MaterialSourceButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label {
                Text(title).foregroundStyle(Color(.label))
            } icon: { Image(systemName: "text.quote") }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
    }
}
