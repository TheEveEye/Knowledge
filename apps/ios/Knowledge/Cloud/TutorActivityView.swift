import SwiftUI
import CoreTransferable
import UniformTypeIdentifiers

// Keep drag data local. A drop into another lesson, or an older board
// after its state changed, cannot move a different piece by mistake.
private nonisolated struct ActivityDrag: Codable, Transferable {
    let surface: UUID
    let source: Int
    let piece: Int
    static var transferRepresentation: some TransferRepresentation {
        CodableRepresentation(contentType: .json).visibility(.ownProcess)
    }
}

// ImageRenderer can't draw platform controls. Keep their layout so ink stays
// aligned and draw only the visible value from the board's frozen work.
private struct BoardVideoRepresentation<Display: View>: ViewModifier {
    @Environment(\.renderingBoardVideo) private var video
    let alignment: Alignment
    let display: () -> Display

    func body(content: Content) -> some View {
        if video {
            content.hidden().overlay(alignment: alignment, content: display).clipped()
        } else {
            content
        }
    }
}

extension View {
    func boardVideoRepresentation<Display: View>(alignment: Alignment = .center,
                                                  @ViewBuilder _ display: @escaping () -> Display) -> some View {
        modifier(BoardVideoRepresentation(alignment: alignment, display: display))
    }
}

struct BoardVideoScale: View {
    let value: Double?
    let range: ClosedRange<Double>

    var body: some View {
        GeometryReader { area in
            Capsule().fill(.secondary.opacity(0.4)).frame(height: 4)
                .frame(maxHeight: .infinity)
            if let value, range.upperBound > range.lowerBound {
                let fraction = (value - range.lowerBound) / (range.upperBound - range.lowerBound)
                HStack(spacing: 0) {
                    Color.clear.frame(width: max(0, area.size.width - 14) * fraction)
                    Circle().frame(width: 14, height: 14)
                }
            }
        }
    }
}

/// A board authored as bounded data. The same view is used on the live
/// surface, in shared frames and for a read-only review of the attempt.
struct TutorActivityView: View {
    let ui: TutorActivity
    let state: TutorActivity.State
    let editable: Bool
    let send: (TutorBoardAction) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var surface = UUID()
    @State private var editing: Int?
    @FocusState private var input: Int?
    @State private var sliding = false

    private var remaining: [Int] { state.remaining(in: ui) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let workspace = ui.workspace, let answers = state.answers {
                let draft = Binding(get: { answers }, set: { values in edit { $0.answers = values } })
                if workspace.scenario != nil || workspace.figure != nil || workspace.fields.contains(where: { $0.kind == .passage }) {
                    PracticePrompt(workspace: workspace, draft: draft, editable: editable, showsPrompt: false)
                }
                PracticeInputs(workspace: workspace, draft: draft, editing: $input,
                               editable: editable, onBoard: true, tracking: { sliding = $0 })
                    .toolbar {
                        if input != nil {
                            ToolbarItemGroup(placement: .keyboard) {
                                Spacer()
                                Button("Done") { input = nil }
                            }
                        }
                    }
            }
            if !ui.groups.isEmpty {
                if ui.pieces.count <= 4 {
                    let supply = ui.pieces.map { p in
                        "\(p.label) × \(remaining.count { ui.inventory[$0] == p.label })"
                    }
                    Text("Remaining · \(supply.joined(separator: "   "))")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
                ForEach(ui.groups.indices, id: \.self) { i in
                    if i != 0 { Divider() }
                    VStack(alignment: .leading, spacing: 8) { group(i) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                        .dropDestination(for: ActivityDrag.self,
                                         isEnabled: editable && state.groups[i].count < ui.groups[i].capacity) { items, _ in
                            guard items.count == 1, let drag = items.first, drag.surface == surface,
                                  drag.source != i, state.groups.indices.contains(drag.source),
                                  state.groups[drag.source].contains(drag.piece) else { return }
                            edit { $0.move(drag.piece, to: i) }
                        }
                }
            }
            ForEach(ui.fields.indices, id: \.self) { i in
                if i != 0 || !ui.groups.isEmpty { Divider() }
                field(i)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: state) { surface = UUID(); editing = nil }
        .onChange(of: editable) {
            if !editable { editing = nil; input = nil; sliding = false }
        }
        .onChange(of: input != nil || sliding) { _, active in send(.editingWorkspace(active)) }
        .onDisappear {
            if input != nil || sliding { send(.editingWorkspace(false)) }
        }
    }

    private func edit(_ action: (inout TutorActivity.State) -> Void) {
        guard editable else { return }
        var next = state
        action(&next)
        if next != state && next.fits(ui) { send(.activity(next, replacing: state)) }
    }

    @ViewBuilder private func field(_ i: Int) -> some View {
        let field = ui.fields[i]
        let value = state.fields[i]
        if !editable {
            LabeledContent(field.label, value: value.isEmpty ? "—" : value)
        } else if field.kind == .choice {
            LabeledContent(field.label) {
                Picker(field.label, selection: Binding(get: { value }, set: { v in edit { $0.fields[i] = v } })) {
                    Text("Choose").tag("")
                    ForEach(field.options, id: \.self) { option in Text(option).tag(option) }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .boardVideoRepresentation(alignment: .trailing) {
                    Text(value.isEmpty ? "Choose" : value)
                        .foregroundStyle(value.isEmpty ? Color.secondary : .primary)
                }
            }
        } else {
            let label = value.isEmpty ? "Enter answer" : value
            LabeledContent(field.label) {
                Button(label) { send(.edit(.field(i))) }
                    .accessibilityLabel("Edit \(field.label)")
                    .accessibilityValue(value)
            }
            if field.kind == .number, let number = Int(value) {
                Stepper(field.label, value: Binding(get: { number }, set: { v in edit { $0.fields[i] = String(v) } }),
                        in: field.min...field.max)
                    .labelsHidden()
                    .accessibilityValue(value)
                    .boardVideoRepresentation { EmptyView() }
            }
        }
    }

    @ViewBuilder private func group(_ i: Int) -> some View {
        let members = state.groups[i]
        let group = ui.groups[i]
        let compact = !typeSize.isAccessibilitySize && ui.pieces.count <= 3 &&
            ui.pieces.allSatisfy { $0.label.count < 4 }
        HStack {
            Text(group.label).font(.headline).accessibilityAddTraits(.isHeader)
            Spacer()
            if editable {
                if compact {
                    ForEach(ui.pieces.indices, id: \.self) { j in
                        add(j, to: i, inline: true)
                    }
                } else {
                    Menu("Add", systemImage: "plus") {
                        ForEach(ui.pieces.indices, id: \.self) { j in add(j, to: i, inline: false) }
                    }
                    .accessibilityLabel("Add to \(group.label)")
                    .disabled(remaining.isEmpty || members.count >= group.capacity)
                    .boardVideoRepresentation { EmptyView() }
                }
            }
        }
        if !members.isEmpty {
            if ui.layout == .cluster && !typeSize.isAccessibilitySize && !voiceOver &&
                members.count <= 8 && members.allSatisfy({ ui.inventory[$0].count <= 3 }) {
                cluster(members, in: i)
            } else {
                ForEach(members, id: \.self) { id in
                    HStack(alignment: .firstTextBaseline) {
                        if ui.layout == .sequence, let position = members.firstIndex(of: id) {
                            Text("\(position + 1).").foregroundStyle(.secondary)
                        }
                        member(id, in: i, symbol: false)
                    }
                }
                ForEach(state.links.filter { members.contains($0.from) }, id: \.self) { edge in
                    let arrow = ui.links == .directed ? "→" : "↔"
                    Text("\(ui.name(edge.from)) \(arrow) \(ui.name(edge.to))")
                        .accessibilityLabel("\(ui.name(edge.from)) \(ui.links == .directed ? "points to" : "linked with") \(ui.name(edge.to))")
                }
            }
            if editable, let duplicate = state.duplicating(i, in: ui),
               let destination = state.groups.indices.first(where: { state.groups[$0] != duplicate.groups[$0] }) {
                let target = ui.groups[destination].label
                Button {
                    send(.activity(duplicate, replacing: state))
                } label: {
                    Label("Copy to \(target)", systemImage: "plus.square.on.square")
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Copy \(group.label) to \(target)")
            }
        }
    }

    private func add(_ index: Int, to i: Int, inline: Bool) -> some View {
        let label = ui.pieces[index].label
        let available = remaining.filter { ui.inventory[$0] == label }
        return Button {
            if let id = available.first { edit { $0.move(id, to: i) } }
        } label: {
            Label {
                Text(inline ? label : "\(label) · \(available.count)").foregroundStyle(Color.primary)
            } icon: { Image(systemName: "plus") }
        }
        .buttonStyle(.bordered)
        .controlSize(inline ? .large : .regular)
        .accessibilityLabel("Add \(label) to \(ui.groups[i].label)")
        .accessibilityValue("\(available.count) remaining")
        .disabled(available.isEmpty || state.groups[i].count >= ui.groups[i].capacity)
    }

    private func linkDescription(_ id: Int) -> String {
        guard ui.links != .none else { return "" }
        let outgoing = state.links.compactMap { edge -> String? in
            if edge.from == id { return ui.name(edge.to) }
            if ui.links == .undirected, edge.to == id { return ui.name(edge.from) }
            return nil
        }.joined(separator: ", ")
        if ui.links == .undirected { return outgoing.isEmpty ? "No links" : "Linked to \(outgoing)" }
        let incoming = state.links.filter { $0.to == id }.map { ui.name($0.from) }.joined(separator: ", ")
        return [outgoing.isEmpty ? nil : "Points to \(outgoing)", incoming.isEmpty ? nil : "From \(incoming)"]
            .compactMap { $0 }.joined(separator: ". ")
    }

    @ViewBuilder private func member(_ id: Int, in i: Int, symbol: Bool) -> some View {
        if editable {
            // A Menu consumes the long press that starts a drag. A button
            // opens the native action chooser only on a completed tap.
            Button { editing = id } label: {
                if symbol { symbolLabel(id) }
                else {
                    Label(ui.name(id), systemImage: "ellipsis.circle")
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(ui.name(id)) in \(ui.groups[i].label)")
            .accessibilityValue(linkDescription(id))
            .accessibilityHint(ui.links == .none ? "Show available actions" :
                "Tap for actions or drag onto another piece in this group to link.")
            .draggable(ActivityDrag(surface: surface, source: i, piece: id)) {
                Text(ui.name(id)).padding().background(.background)
            }
            .dropDestination(for: ActivityDrag.self, isEnabled: ui.links != .none) { items, _ in
                guard items.count == 1, let drag = items.first, drag.surface == surface, drag.piece != id,
                      state.groups.indices.contains(drag.source), state.groups[drag.source].contains(drag.piece) else { return }
                if drag.source != i {
                    // Dropping on another group's member still moves the
                    // piece. Never create an unrequested cross-group link.
                    edit { $0.move(drag.piece, to: i) }
                    return
                }
                let edge = TutorBoard.Edge(from: drag.piece, to: id)
                edit { $0.links.append(edge) }
            }
            .confirmationDialog(ui.name(id), isPresented: Binding(
                get: { editing == id }, set: { if !$0 && editing == id { editing = nil } }
            ), titleVisibility: .visible) {
                if ui.layout == .sequence, let position = state.groups[i].firstIndex(of: id) {
                    Button("Move earlier") {
                        edit { $0.groups[i].swapAt(position, position - 1) }
                    }.disabled(position == 0)
                    Button("Move later") {
                        edit { $0.groups[i].swapAt(position, position + 1) }
                    }.disabled(position + 1 == state.groups[i].count)
                }
                if ui.links != .none && state.groups[i].count > 1 {
                    ForEach(state.groups[i].filter { $0 != id }, id: \.self) { other in
                        let edge = TutorBoard.Edge(from: id, to: other)
                        let linked = state.links.firstIndex { $0 == edge || ui.links == .undirected && $0 == edge.reversed }
                        Button(linked == nil ? "Link to \(ui.name(other))" : "Unlink \(ui.name(other))") {
                            edit { next in
                                if let linked { next.links.remove(at: linked) }
                                else { next.links.append(edge) }
                            }
                        }
                        .disabled(linked == nil && state.links.count >= 32)
                    }
                }
                let destinations = ui.groups.indices.filter { i != $0 && state.groups[$0].count < ui.groups[$0].capacity }
                ForEach(destinations, id: \.self) { destination in
                    Button("Move to \(ui.groups[destination].label)") { edit { $0.move(id, to: destination) } }
                }
                Button("Return to supply") { edit { $0.move(id, to: nil) } }
                Button("Cancel", role: .cancel) {}
            }
        } else if symbol { symbolLabel(id) }
        else { Text(ui.name(id)) }
    }

    private func symbolLabel(_ id: Int) -> some View {
        VStack(spacing: 0) {
            Text(ui.inventory[id]).font(.headline)
            if let number = ui.copyNumber(id) {
                Text("#\(number)").font(.caption2).foregroundStyle(Color.secondary)
            }
        }
        .foregroundStyle(Color.primary)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(width: 48, height: 48)
        .background(.background, in: Circle())
        .overlay(Circle().strokeBorder(Color.secondary))
    }

    // Reserve drawing for spatial content. A group is not itself a
    // relationship. Show lines only for links the learner actually made.
    private func cluster(_ ids: [Int], in group: Int) -> some View {
        let order = state.clusterOrder(ids)
        let members = order.ids
        let n = members.count
        let straight = n <= 2 || n == 3 && (order.hasHub || !state.links.contains { ids.contains($0.from) })
        let ringCount = n - (order.hasHub ? 1 : 0)
        let radius: Double = straight ? 0 : order.hasHub ? (n <= 5 ? 68 : 78) : max(46, 31 / sin(.pi / Double(ringCount)))
        let size = CGSize(width: straight ? CGFloat(n * 76) : 2 * radius + 52, height: 2 * radius + 52)
        let positions: [CGPoint] = members.indices.map { index in
            if straight {
                let slot = n == 3 && order.hasHub ? [1, 0, 2][index] : index
                return CGPoint(x: CGFloat(38 + slot * 76), y: 26)
            }
            if order.hasHub && index == 0 { return CGPoint(x: size.width / 2, y: size.height / 2) }
            let slot = order.hasHub ? index - 1 : index
            let angle = Double(slot) * 2 * Double.pi / Double(ringCount) - Double.pi / 2
            return CGPoint(x: size.width / 2 + radius * cos(angle), y: size.height / 2 + radius * sin(angle))
        }
        return ZStack {
            Canvas { context, _ in
                for edge in state.links {
                    guard let a = members.firstIndex(of: edge.from), let b = members.firstIndex(of: edge.to) else { continue }
                    let p = positions[a], q = positions[b]
                    var path = Path()
                    path.move(to: p)
                    path.addLine(to: q)
                    if ui.links == .directed {
                        let angle = atan2(q.y - p.y, q.x - p.x)
                        let tip = CGPoint(x: q.x - 24 * cos(angle), y: q.y - 24 * sin(angle))
                        for offset in [-0.5, 0.5] {
                            path.move(to: tip)
                            path.addLine(to: CGPoint(x: tip.x - 7 * cos(angle + offset), y: tip.y - 7 * sin(angle + offset)))
                        }
                    }
                    context.stroke(path, with: .color(.primary), lineWidth: 2)
                }
            }
            .accessibilityHidden(true)
            ForEach(Array(members.enumerated()), id: \.element) { index, id in
                member(id, in: group, symbol: true).position(positions[index])
            }
        }
        .frame(width: size.width, height: size.height)
        .frame(maxWidth: .infinity)
    }
}
