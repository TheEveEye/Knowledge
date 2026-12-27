import SwiftUI

/// Count units grouped by formula, without suggesting bond geometry.
/// The immutable server inventory is shared by the controls and tally.
struct TutorReactionBoard: View {
    let reaction: TutorBoard.Reaction
    let values: [Int]
    let editable: Bool
    let pointed: Bool
    let send: (TutorBoardAction) -> Void
    @Environment(\.renderingBoardVideo) private var video
    @Environment(\.boardMath) private var math
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let totals = reaction.totals(values)
        let typeset = reaction.formulas.allSatisfy { math?.images[reaction.formulaTeX($0)] != nil }
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                TutorBoardText(reaction.equation(values, typeset: typeset))
                    .font(.title3.monospacedDigit())
                    .accessibilityLabel((pointed ? "Tutor points here. " : "") + reaction.equation(values, typeset: false))
                if pointed { TutorBoardIndicators(marked: false, pointed: true) }
            }
            .environment(\.layoutDirection, .leftToRight)
            .foregroundStyle(.primary)
            ForEach(reaction.formulas.indices, id: \.self) { i in
                if i == 0 || i == reaction.split {
                    if i != 0 { Divider() }
                    Text(i == 0 ? "Reactants" : "Products")
                        .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                        .accessibilityAddTraits(.isHeader)
                }
                species(i, typeset: typeset)
            }
            Divider()
            Grid(horizontalSpacing: 12, verticalSpacing: 8) {
                GridRow {
                    Text("Atoms").gridColumnAlignment(.leading)
                    Text("Left")
                    Text("Right")
                    Color.clear.frame(width: 1, height: 1)
                }
                .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                .accessibilityHidden(true)
                ForEach(totals.indices, id: \.self) { i in
                    let atom = totals[i]
                    GridRow {
                        HStack {
                            Circle().fill(atomColor(i)).frame(width: 10, height: 10)
                            Text(atom.symbol)
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(atom.symbol), \(atom.left) on the left, \(atom.right) on the right")
                        .accessibilityValue(atom.left == atom.right ? "Equal" : "Unequal")
                        Text(atom.left, format: .number).frame(maxWidth: .infinity).accessibilityHidden(true)
                        Text(atom.right, format: .number).frame(maxWidth: .infinity).accessibilityHidden(true)
                        Image(systemName: atom.left == atom.right ? "equal" : "notequal")
                            .foregroundStyle(atom.left == atom.right ? Color.primary : Color.secondary)
                            .accessibilityHidden(true)
                    }
                }
            }
            .monospacedDigit()
            .environment(\.layoutDirection, .leftToRight)
        }
        .padding(.vertical, 4)
    }

    private func species(_ index: Int, typeset: Bool) -> some View {
        let name = reaction.formulas[index]
        let amount = values[index]
        let role = index < reaction.split ? "Reactant" : "Product"
        let stacked = typeSize.isAccessibilitySize || name.count > 9
        let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        return layout {
            HStack(spacing: 4) {
                Text(amount, format: .number).monospacedDigit()
                TutorBoardText(typeset && !stacked ? reaction.formulaTeX(name) : name)
            }
            .fixedSize(horizontal: !stacked, vertical: true)
            .layoutPriority(1)
            .environment(\.layoutDirection, .leftToRight)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(role) \(name), coefficient \(amount)")
            .accessibilityHidden(editable)
            if !stacked {
                units(index, count: amount)
                    .frame(maxWidth: .infinity, minHeight: 36)
                    .accessibilityHidden(true)
            }
            if editable {
                if video {
                    // The native control is not available in ImageRenderer.
                    Color.clear.frame(width: 94, height: 32)
                } else {
                    Stepper(value: Binding(get: { amount }, set: { send(.coefficient(index, $0)) }), in: 1...reaction.limit) {
                        Text("\(role) \(name) coefficient")
                    }
                    .labelsHidden()
                    .accessibilityValue(String(amount))
                }
            }
        }
        .frame(minHeight: 44)
    }

    private func atomColor(_ index: Int) -> Color {
        [Color.blue, .orange, .purple, .green, .pink, .indigo][index % 6]
    }

    // Each group contains the exact inventory of one formula unit. For
    // dense formulas omit the dots rather than hiding or rounding an atom.
    private func units(_ index: Int, count: Int) -> some View {
        let atoms = reaction.atoms.indices.flatMap { i in
            Array(repeating: i, count: reaction.atoms[i].counts[index])
        }
        return Canvas { context, size in
            guard (1...12).contains(atoms.count), size.width > 0 else { return }
            let columns = min(4, atoms.count)
            let rows = (atoms.count + columns - 1) / columns
            let perLine = min(count, max(1, Int(size.width / CGFloat(columns * 10 + 7))))
            let lines = (count + perLine - 1) / perLine
            let pitch = min(12, size.width / CGFloat(perLine * (columns + 1)), size.height / CGFloat(lines * rows + lines - 1))
            guard pitch >= 4 else { return }
            for group in 0..<count {
                let x = CGFloat(group % perLine * (columns + 1)) * pitch
                let y = CGFloat(group / perLine * (rows + 1)) * pitch
                let offset = (size.height - CGFloat(lines * rows + lines - 1) * pitch) / 2
                for (i, atom) in atoms.enumerated() {
                    let rect = CGRect(x: x + CGFloat(i % columns) * pitch,
                                      y: offset + y + CGFloat(i / columns) * pitch,
                                      width: pitch - 1, height: pitch - 1)
                    context.fill(Path(ellipseIn: rect), with: .color(atomColor(atom)))
                }
            }
        }
    }
}
