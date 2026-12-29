import SwiftUI

/// The same eligibility rule applies to single rows, search results and
/// required context. The detailed editor handles protected and prior items.
struct StudySectionChoices {
    let version: Int
    let apply: (Int, [CloudJSON]) -> Void

    nonisolated static func canChoose(_ item: CloudJSON) -> Bool {
        item.value("priorVersion") == .null && item.text("role") != "notice" &&
        !item.value("parts").array.isEmpty &&
        !ReviewReading.protectedTitle(item)
    }

    func set(_ included: Bool, for items: [CloudJSON]) {
        let changes = items.compactMap { item -> CloudJSON? in
            guard Self.canChoose(item), item.value("selected").flag != included else { return nil }
            return .object(["id": item.value("id"), "selected": .bool(included)])
        }
        if !changes.isEmpty { apply(version, changes) }
    }
}

struct StudySectionSummary: View {
    let choices: StudySectionChoices
    let items: [CloudJSON]
    let matches: [CloudJSON]
    let searching: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let sections = items.filter(StudySectionChoices.canChoose)
        let visible = matches.filter(StudySectionChoices.canChoose)
        let count = sections.count(where: { $0.value("selected").flag })
        let all = visible.allSatisfy { $0.value("selected").flag }
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        if !visible.isEmpty {
            layout {
                Text("\(count) of \(sections.count) included")
                    .font(.subheadline.weight(.semibold))
                    .accessibilityLabel("\(count) of \(sections.count) study sections included")
                if !typeSize.isAccessibilitySize { Spacer(minLength: 4) }
                Button {
                    choices.set(!all, for: visible)
                } label: {
                    Group {
                        if searching { Text(all ? "Exclude matches" : "Include matches") }
                        else { Text(all ? "Clear all" : "Include all") }
                    }
                    .frame(minHeight: 44)
                    .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .accessibilityHint(searching ? "Changes only matching study sections" : "Changes only new study sections")
            }
        }
    }
}

struct StudySectionToggle: View {
    let choices: StudySectionChoices
    let item: CloudJSON

    var body: some View {
        let included = item.value("selected").flag
        Button {
            choices.set(!included, for: [item])
        } label: {
            Image(systemName: included ? "checkmark.circle.fill" : "circle")
                .font(.title2)
                .foregroundStyle(included ? Color.accentColor : Color.secondary)
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(included ? "Exclude \(ReviewReading.title(item))" : "Include \(ReviewReading.title(item))")
        .accessibilityValue(included ? "Included" : "Excluded")
        .accessibilityAddTraits(included ? .isSelected : [])
    }
}
