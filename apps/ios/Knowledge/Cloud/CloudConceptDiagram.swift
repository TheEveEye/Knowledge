import SwiftUI

/// All connections read from top to bottom. Only the focused neighborhood is
/// mounted, with native controls for both the nodes and high-degree paging.
struct CloudConceptDiagram: View {
    let concept: CloudEntity
    let branches: [CloudConceptGraph.Branch]
    let chooseConcept: () -> Void
    let focus: (UUID) -> Void
    @ScaledMetric(relativeTo: .callout) private var nodeWidth: CGFloat = 142
    @State private var columns = 2

    var body: some View {
        let minimumWidth = nodeWidth
        let incoming = branches.filter(\.incoming)
        let outgoing = branches.filter { !$0.incoming }
        VStack(spacing: 0) {
            if !incoming.isEmpty {
                ConceptBranches(concept: concept, branches: incoming, incoming: true, columns: columns, focus: focus)
            }
            Button(action: chooseConcept) {
                HStack {
                    Text(concept.title)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    Image(systemName: "chevron.up.chevron.down").font(.caption.weight(.semibold))
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .frame(minHeight: 44)
                .background(Color.accentColor.opacity(0.18), in: .rect(cornerRadius: 16))
                .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Color.accentColor, lineWidth: 2) }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Current concept, \(concept.title)")
            .accessibilityHint("Choose another concept")
            .accessibilityAddTraits(.isHeader)
            .accessibilitySortPriority(1)
            if !outgoing.isEmpty {
                ConceptBranches(concept: concept, branches: outgoing, incoming: false, columns: columns, focus: focus)
            }
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: Int.self) { proxy in
            min(4, max(1, Int(proxy.size.width / minimumWidth)))
        } action: { columns = $0 }
    }
}

private struct ConceptBranches: View {
    let concept: CloudEntity
    let branches: [CloudConceptGraph.Branch]
    let incoming: Bool
    let columns: Int
    let focus: (UUID) -> Void
    @State private var offset = 0

    var body: some View {
        let start = min(offset, branches.count - 1) / columns * columns
        let visible = branches.dropFirst(start).prefix(columns)
        let column = GridItem(.flexible(minimum: 0), spacing: 0, alignment: incoming ? .bottom : .top)
        let lines = BranchLines(count: visible.count, incoming: incoming)
            .stroke(.secondary, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
            .frame(height: 32)
            .accessibilityHidden(true)
        VStack(spacing: 0) {
            if incoming { paging(start: start) } else { lines }
            LazyVGrid(columns: Array(repeating: column, count: visible.count), spacing: 0) {
                ForEach(visible) { branch in
                    node(branch).padding(.horizontal, 4)
                }
            }
            if incoming { lines } else { paging(start: start) }
        }
    }

    private func node(_ branch: CloudConceptGraph.Branch) -> some View {
        let relation = HStack(spacing: 4) {
            if branch.inferred { Image(systemName: "sparkles") }
            Text(branch.relation)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        return Button { focus(branch.neighbor.id) } label: {
            VStack(spacing: 4) {
                if !incoming { relation }
                Text(branch.neighbor.title).font(.callout.weight(.medium))
                if incoming { relation }
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(10)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 14))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel((branch.inferred ? "Inferred connection. " : "") + branch.statement(about: concept))
        .accessibilityHint("Show \(branch.neighbor.title) in the map")
    }

    @ViewBuilder private func paging(start: Int) -> some View {
        if branches.count > columns {
            HStack {
                Button { offset = start - columns } label: {
                    Image(systemName: "chevron.backward").frame(minWidth: 44, minHeight: 44)
                }
                .disabled(start == 0)
                .accessibilityLabel(incoming ? "Previous incoming connections" : "Previous outgoing connections")
                Text("\(start + 1)–\(min(start + columns, branches.count)) of \(branches.count)")
                    .monospacedDigit()
                Button { offset = start + columns } label: {
                    Image(systemName: "chevron.forward").frame(minWidth: 44, minHeight: 44)
                }
                .disabled(start + columns >= branches.count)
                .accessibilityLabel(incoming ? "Next incoming connections" : "Next outgoing connections")
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(.secondary)
            .buttonStyle(.plain)
        }
    }
}

private struct BranchLines: Shape {
    var count: Int
    var incoming: Bool

    func path(in rect: CGRect) -> Path {
        var path = Path()
        for index in 0..<count {
            let x = rect.minX + rect.width * (CGFloat(index) + 0.5) / CGFloat(count)
            let start = CGPoint(x: incoming ? x : rect.midX, y: rect.minY)
            let end = CGPoint(x: incoming ? rect.midX : x, y: rect.maxY - 3)
            path.move(to: start)
            path.addCurve(to: end, control1: CGPoint(x: start.x, y: rect.midY),
                          control2: CGPoint(x: end.x, y: rect.midY))
            if !incoming || index == 0 {
                path.move(to: CGPoint(x: end.x - 4, y: end.y - 5))
                path.addLine(to: end)
                path.addLine(to: CGPoint(x: end.x + 4, y: end.y - 5))
            }
        }
        return path
    }
}
