import SwiftUI
import UIKit

struct PracticePrompt: View {
    let workspace: PracticeWorkspace
    @Binding var draft: PracticeDraft
    var editable: Bool
    var showsPrompt = true
    var reviewFunctions = false
    @State private var exploringGraph = false
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let scenario = workspace.scenario { Text(scenario) }
            if let i = workspace.fields.firstIndex(where: { $0.kind == .passage }) {
                Text(passage(at: i))
                    .font(.system(.body, design: .serif))
                    .lineSpacing(3)
                    .environment(\.openURL, OpenURLAction { url in
                        // Only the locally assigned index can update the draft.
                        // No part of the passage becomes an external link.
                        guard enabled, editable, url.scheme == "practice-excerpt", url.host == "choice",
                              let index = Int(url.lastPathComponent),
                              workspace.fields[i].excerpts?.indices.contains(index) == true else { return .discarded }
                        draft[i] = [String(index)]
                        return .handled
                    })
            }
            if let graph = workspace.functionGraph {
                let i = workspace.fields.firstIndex { $0.kind == (graph.mode == .coefficient ? .scale : .point) }
                StudyFunctionGraph(graph: graph, field: i.map { workspace.fields[$0] },
                                   answer: i.map { $draft[$0] } ?? .constant([]), editable: editable)
                    .id(graph)
                if reviewFunctions && !editable {
                    Button { exploringGraph = true } label: {
                        Label("Explore graph", systemImage: "function")
                            .foregroundStyle(Color(uiColor: .label))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .sheet(isPresented: $exploringGraph) {
                        FunctionReview(graph: graph, workspace: workspace, draft: draft, index: i)
                    }
                }
            } else if let figure = workspace.figure {
                let i = workspace.fields.firstIndex(where: { $0.kind == .point || $0.kind == .select })
                PracticeFigureView(figure: figure, field: i.map { workspace.fields[$0] },
                                   point: i.map { $draft[$0] } ?? .constant([]), editable: editable)
            }
            if showsPrompt { Text(workspace.prompt).fontWeight(.medium) }
        }
        .padding(.vertical, 6)
    }

    private func passage(at index: Int) -> AttributedString {
        let field = workspace.fields[index]
        var paragraph = AttributedString(field.passage ?? "")
        if editable, let excerpts = field.excerpts {
            // Nested quotations remain available through the detail picker.
            // Only independent ranges can be unambiguous inline tap targets.
            let ranges = excerpts.compactMap { paragraph.range(of: $0.quote) }
            if ranges.count == excerpts.count, ranges.indices.allSatisfy({ i in
                ranges[..<i].allSatisfy { !$0.overlaps(ranges[i]) }
            }) {
                for (i, range) in ranges.enumerated() {
                    paragraph[range].link = URL(string: "practice-excerpt://choice/\(i)")
                    paragraph[range].foregroundColor = Color(uiColor: .label)
                    paragraph[range].underlineStyle = .init(pattern: .dot, color: .accentColor)
                }
            }
        }
        if let n = draft[index].first.flatMap(Int.init), let excerpts = field.excerpts, excerpts.indices.contains(n),
           let range = paragraph.range(of: excerpts[n].quote) {
            paragraph[range].backgroundColor = Color(uiColor: .systemMint).opacity(0.26)
            paragraph[range].underlineStyle = .single
        }
        return paragraph
    }
}

struct PracticeInputs: View {
    let workspace: PracticeWorkspace
    @Binding var draft: PracticeDraft
    @FocusState.Binding var editing: Int?
    var editable: Bool
    var revising: Bool = false
    var onBoard = false
    var tracking: (Bool) -> Void = { _ in }
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.verticalSizeClass) private var height

    private var groups: [PracticeWorkspace.ModelGroup] {
        workspace.fields.indices.compactMap { i in
            let field = workspace.fields[i]
            guard field.kind == .count, let tokens = field.tokens, !tokens.isEmpty else { return nil }
            return .init(label: field.label, tokens: tokens, count: draft[i].first.flatMap(Int.init) ?? 0)
        }
    }

    private var heading: String {
        if !editable { return "Your answer" }
        if revising { return "Revise your answer" }
        if workspace.fields.contains(where: { $0.kind == .passage }) { return "Your reading" }
        if !groups.isEmpty { return "Your model" }
        if workspace.fields.allSatisfy({ $0.kind == .number }) { return "Your calculation" }
        return "Your answer"
    }

    // Keep corresponding options in the same column across cases.
    private var pairWidth: CGFloat? {
        let choices = workspace.fields.filter { $0.kind == .choice }
        guard choices.allSatisfy({ $0.options?.count == 2 && $0.label.count <= 30 }) else { return nil }
        let longest = choices.flatMap { $0.options ?? [] }.map(\.count).max() ?? 0
        guard longest <= 7 else { return nil }
        return longest <= 4 ? 144 : 168
    }

    private var stackNumbers: Bool {
        size >= .xxLarge || workspace.fields.contains { field in
            field.kind == .number && (field.label.count > 26 || (field.unit?.count ?? 0) > 5)
        }
    }

    var body: some View {
        if onBoard {
            VStack(alignment: .leading, spacing: 10) { controls }
        } else {
            Section(heading) { controls }
        }
    }

    @ViewBuilder private var controls: some View {
        if !groups.isEmpty {
            PracticeModel(groups: groups, title: "Your model",
                          referenceTokens: workspace.figure?.groups?.flatMap(\.tokens) ?? [])
        }
        ForEach(workspace.fields.indices, id: \.self) { i in
            let field = workspace.fields[i]
            if onBoard && i > 0 { Divider() }
            if editable {
                control(field, at: i)
            } else {
                PracticeAnswerRow(field: field, values: draft[i], figure: workspace.figure)
            }
        }
    }

    @ViewBuilder private func control(_ field: PracticeWorkspace.Field, at i: Int) -> some View {
        let values = $draft[i]
        switch field.kind {
        case .choice:
            PracticeChoice(label: field.label, options: field.options ?? [], pairWidth: pairWidth, values: values)
        case .select:
            selectionMenu(field.label, options: workspace.figure?.observations ?? [],
                          placeholder: "Choose", values: values)
        case .passage:
            selectionMenu(field.label, options: field.excerpts?.map(\.label) ?? [],
                          placeholder: "Choose a detail", values: values)
        case .number:
            PracticeNumber(field: field, values: values, editing: $editing, index: i, stack: stackNumbers)
        case .count:
            let stack = size >= .xxLarge || workspace.fields.contains { $0.kind == .count && $0.label.count > 16 }
            let layout = stack ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(field.label)
                if !stack { Spacer(minLength: 0) }
                countControl(field, at: i, stacked: stack)
            }
        case .scale:
            if let min = field.min, let max = field.max, let step = field.step {
                PracticeScale(label: field.label, unit: field.unit, min: min, max: max, step: step,
                              value: decimal(at: i, index: 0, initial: [min]), tracking: tracking)
            }
        case .point:
            pointControl(field, at: i)
        case .order:
            PracticeOrder(label: field.label, items: field.items ?? [], values: values)
        case .text:
            writtenAnswer(field, at: i)
        }
    }

    private func selectionMenu(_ label: String, options: [String], placeholder: String, values: Binding<[String]>) -> some View {
        let selection = selectedIndex(values)
        let current = selection.wrappedValue.flatMap { options.indices.contains($0) ? options[$0] : nil }
        let row = LabeledContent {
            HStack(spacing: 5) {
                Text(current ?? placeholder)
                    .foregroundStyle(current == nil ? Color.secondary : Color(uiColor: .label))
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: "chevron.up.chevron.down").font(.caption.weight(.medium))
                    .foregroundStyle(.tint).accessibilityHidden(true)
            }
        } label: {
            Text(label).foregroundStyle(Color(uiColor: .label))
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(.rect)
        return Menu {
            Picker(label, selection: selection) {
                Text(placeholder).tag(Int?.none)
                ForEach(options.indices, id: \.self) { i in Text(options[i]).tag(Optional(i)) }
            }
            .pickerStyle(.inline)
        } label: {
            row
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label)
        .accessibilityValue(current ?? placeholder)
        .boardVideoRepresentation { row }
    }

    private func countControl(_ field: PracticeWorkspace.Field, at i: Int, stacked: Bool) -> some View {
        HStack(spacing: 8) {
            if draft[i].isEmpty {
                Button { count(at: i).wrappedValue = 0 } label: {
                    Text("Use 0").font(.subheadline).foregroundStyle(Color(uiColor: .label))
                        .frame(minHeight: 30)
                }
                .buttonStyle(.bordered)
                .frame(minHeight: 44)
                .accessibilityLabel("Use zero for \(field.label)")
                .boardVideoRepresentation { Text("—") }
            } else {
                Text(count(at: i).wrappedValue.formatted()).monospacedDigit().fontWeight(.medium)
                    .frame(minWidth: 44, minHeight: 44)
            }
            if stacked { Spacer(minLength: 0) }
            Stepper(field.label, value: count(at: i), in: 0...Int(field.max ?? 1))
                .labelsHidden()
                .accessibilityValue(draft[i].isEmpty ? "Unanswered" : count(at: i).wrappedValue.formatted())
                .boardVideoRepresentation { EmptyView() }
        }
    }

    @ViewBuilder private func pointControl(_ field: PracticeWorkspace.Field, at i: Int) -> some View {
        if let x = workspace.figure?.x, let y = workspace.figure?.y, let dx = field.xStep, let dy = field.yStep {
            VStack(alignment: .leading, spacing: 8) {
                Text(field.label).font(.headline)
                PracticeScale(label: x.label, min: x.min, max: x.max, step: dx,
                              value: decimal(at: i, index: 0, initial: [x.min, y.min]), tracking: tracking)
                PracticeScale(label: y.label, min: y.min, max: y.max, step: dy,
                              value: decimal(at: i, index: 1, initial: [x.min, y.min]), tracking: tracking)
            }
        }
    }

    private func writtenAnswer(_ field: PracticeWorkspace.Field, at i: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(field.label).font(.subheadline).foregroundStyle(.secondary)
            TextField("Your answer", text: Binding(get: { draft[i].first ?? "" }, set: {
                let text = $0.replacingOccurrences(of: "\0", with: "")
                let result = String(decoding: text.utf16.prefix(4000), as: UTF16.self)
                draft[i] = result.isEmpty ? [] : [result]
            }), axis: .vertical)
            .lineLimit(!onBoard && height == .compact && editing == i ? 1...2 : (size.isAccessibilitySize ? 3...4 : 3...9))
            .focused($editing, equals: i)
            .accessibilityLabel(field.label)
            .boardVideoRepresentation(alignment: .topLeading) {
                Text(verbatim: draft[i].first ?? "—")
                    .lineLimit(size.isAccessibilitySize ? 4 : 9)
            }
            .padding(.vertical, 5)
        }
    }

    private func count(at i: Int) -> Binding<Int> {
        Binding(get: { draft[i].first.flatMap(Int.init) ?? 0 }, set: { value in
            var next = draft
            next[i] = [String(value)]
            draft = next
        })
    }

    private func decimal(at i: Int, index: Int, initial: [Double]) -> Binding<Double?> {
        Binding(get: { draft[i].indices.contains(index) ? Double(draft[i][index]) : nil }, set: { value in
            var values = draft[i].isEmpty ? initial.map(practiceDecimal) : draft[i]
            if let value { values[index] = practiceDecimal(value) }
            draft[i] = values
        })
    }
}

struct PracticeAnswerRow: View {
    let field: PracticeWorkspace.Field
    let values: [String]
    let figure: PracticeWorkspace.Figure?
    var body: some View {
        if [.text, .order, .passage, .select].contains(field.kind) {
            VStack(alignment: .leading, spacing: 6) {
                Text(field.label).font(.subheadline).foregroundStyle(.secondary)
                Text(field.describe(values, figure: figure)).textSelection(.enabled)
            }
        } else {
            LabeledContent(field.label, value: field.describe(values))
        }
    }
}

private func selectedIndex(_ values: Binding<[String]>) -> Binding<Int?> {
    Binding(get: { values.wrappedValue.first.flatMap(Int.init) },
            set: { values.wrappedValue = $0.map { [String($0)] } ?? [] })
}

private struct PracticeChoice: View {
    let label: String
    let options: [String]
    let pairWidth: CGFloat?
    @Binding var values: [String]
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if options.count <= 3 && options.allSatisfy({ $0.count <= (options.count == 2 ? 10 : 7) }) && size < .xxLarge {
            ViewThatFits(in: .horizontal) {
                if let pairWidth {
                    HStack(spacing: 12) {
                        Text(label)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(minWidth: 112, maxWidth: .infinity, alignment: .leading)
                        picker.frame(width: pairWidth)
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(label)
                    picker
                }
            }
            .padding(.vertical, 3)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(label).font(.subheadline).foregroundStyle(.secondary)
                ForEach(options.indices, id: \.self) { i in
                    let selected = values.first == String(i)
                    Button {
                        values = [String(i)]
                    } label: {
                        Label {
                            Text(options[i]).foregroundStyle(Color(uiColor: .label))
                        } icon: {
                            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
        }
    }

    private var picker: some View {
        PracticeSegments(options: options, selected: selectedIndex($values))
        .frame(minHeight: 44)
        .boardVideoRepresentation {
            HStack(spacing: 4) {
                ForEach(options.indices, id: \.self) { i in
                    let selected = values.first == String(i)
                    HStack(spacing: 3) {
                        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                        Text(options[i])
                    }
                    .font(.subheadline)
                    .fontWeight(selected ? .semibold : .regular)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityRepresentation {
            HStack {
                ForEach(options.indices, id: \.self) { i in
                    Button(label + ", " + options[i]) { values = [String(i)] }
                        .accessibilityAddTraits(values.first == String(i) ? .isSelected : [])
                }
            }
        }
    }
}

// A question starts unanswered. UISegmentedControl's native noSegment
// keeps that state without a placeholder choice or an invalid Picker tag.
private struct PracticeSegments: UIViewRepresentable {
    let options: [String]
    @Binding var selected: Int?

    @MainActor final class Coordinator: NSObject {
        var binding: Binding<Int?>

        init(_ binding: Binding<Int?>) { self.binding = binding }

        @objc func select(_ sender: UISegmentedControl) {
            let index = sender.selectedSegmentIndex
            binding.wrappedValue = index == UISegmentedControl.noSegment ? nil : index
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator($selected) }

    func makeUIView(context: Context) -> UISegmentedControl {
        let control = UISegmentedControl(items: options)
        control.addTarget(context.coordinator, action: #selector(Coordinator.select(_:)), for: .valueChanged)
        return control
    }

    func updateUIView(_ control: UISegmentedControl, context: Context) {
        context.coordinator.binding = $selected
        if control.numberOfSegments != options.count {
            control.removeAllSegments()
            for i in options.indices { control.insertSegment(withTitle: options[i], at: i, animated: false) }
        } else {
            for i in options.indices where options[i] != control.titleForSegment(at: i) {
                control.setTitle(options[i], forSegmentAt: i)
            }
        }
        let index = selected ?? UISegmentedControl.noSegment
        if control.selectedSegmentIndex != index { control.selectedSegmentIndex = index }
        control.isEnabled = context.environment.isEnabled
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UISegmentedControl, context: Context) -> CGSize? {
        let size = uiView.intrinsicContentSize
        guard let width = proposal.width, width.isFinite else { return size }
        return CGSize(width: width, height: max(44, size.height))
    }
}

private struct PracticeNumber: View {
    let field: PracticeWorkspace.Field
    @Binding var values: [String]
    @Environment(\.locale) private var locale
    @FocusState.Binding var editing: Int?
    let index: Int
    let stack: Bool

    private var binding: Binding<String> {
        Binding(get: {
            (values.first ?? "").replacingOccurrences(of: ".", with: locale.decimalSeparator ?? ".")
        }, set: { input in
            let ascii = input.replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: "−", with: "-")
                .replacingOccurrences(of: locale.decimalSeparator ?? ".", with: ".")
            // Pasted expressions must never silently turn into a different
            // number. Keep the edit visible and require a decimal to check.
            let text = ascii.trimmingCharacters(in: .whitespacesAndNewlines).map { character -> String in
                guard character.isNumber, let digit = character.wholeNumberValue, (0...9).contains(digit)
                else { return String(character) }
                return String(digit)
            }.joined().replacingOccurrences(of: "\0", with: "")
            let bounded = String(decoding: text.utf16.prefix(80), as: UTF16.self)
            values = bounded.isEmpty ? [] : [bounded]
        })
    }

    var body: some View {
        let layout = stack ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        layout {
            Text(field.label).fixedSize(horizontal: false, vertical: true)
            if !stack { Spacer(minLength: 0) }
            HStack(spacing: 6) {
                if editing == index {
                    Button {
                        let amount = values.first ?? ""
                        let magnitude = amount.trimmingPrefix("+")
                        if amount.hasPrefix("-") {
                            values = amount.count == 1 ? [] : [String(amount.dropFirst())]
                        } else if magnitude.count < 30 {
                            values = ["-" + magnitude]
                        }
                    } label: {
                        Image(systemName: "plus.forwardslash.minus")
                            .frame(width: 44, height: 44)
                            .contentShape(.rect)
                    }
                    .accessibilityLabel("Change sign")
                    .buttonStyle(.borderless)
                }
                TextField("Value", text: binding)
                    .keyboardType(.decimalPad)
                    .accessibilityLabel([field.label, field.unit].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "))
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .focused($editing, equals: index)
                    .frame(minWidth: 62, maxWidth: stack ? .infinity : 110, minHeight: 44)
                    .boardVideoRepresentation(alignment: .trailing) {
                        Text(verbatim: values.isEmpty ? "—" : binding.wrappedValue)
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                if let unit = field.unit, !unit.isEmpty { Text(unit).foregroundStyle(.secondary) }
            }
        }
        .contentShape(.rect)
        .onTapGesture { editing = index }
        if !values.isEmpty && !field.ready(values) && (editing != index || !["-", ".", "-.", "+"].contains(values.first ?? "")) {
            Text("Enter a decimal number between −1,000,000,000 and 1,000,000,000, using up to 30 characters.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
}

private struct PracticeScale: View {
    let label: String
    var unit: String?
    let min, max, step: Double
    @Binding var value: Double?
    let tracking: (Bool) -> Void

    var body: some View {
        let steps = Int(((max - min) / step).rounded())
        let ticks = Binding<Int>(
            get: { Int((((value ?? min) - min) / step).rounded()) },
            set: { value = min + Double($0) * step }
        )
        let display = value?.formatted(.number.precision(.fractionLength(0...8))) ?? "—"
        let reading = LabeledContent(label, value: display + (unit.map { " " + $0 } ?? ""))
            .monospacedDigit()
        VStack(alignment: .leading, spacing: 2) {
            Stepper(value: ticks, in: 0...steps) {
                reading
            }
            .accessibilityValue(display)
            .frame(minHeight: 44)
            .boardVideoRepresentation {
                HStack {
                    reading
                    Stepper(label, value: ticks, in: 0...steps).labelsHidden().hidden()
                }
            }
            HStack {
                let minimum = min.formatted(.number.precision(.fractionLength(0...8)))
                Button { value = min } label: {
                    Text("Use \(minimum)").font(.subheadline)
                        .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Use \(minimum) for \(label)")
                .disabled(value == min)
                Slider(value: Binding(get: { Double(ticks.wrappedValue) }, set: { ticks.wrappedValue = Int($0.rounded()) }),
                       in: 0...Double(steps), step: 1, onEditingChanged: tracking)
                    .accessibilityLabel(label)
                    .accessibilityValue(display)
                    .boardVideoRepresentation {
                        BoardVideoScale(value: value, range: min...max)
                    }
            }
        }
    }
}

private struct PracticeOrder: View {
    let label: String
    let items: [String]
    @Binding var values: [String]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var order: [Int] { values.isEmpty ? Array(items.indices) : values.compactMap(Int.init) }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.subheadline).foregroundStyle(.secondary)
            ForEach(order, id: \.self) { item in
                let index = order.firstIndex(of: item) ?? 0
                HStack(spacing: 4) {
                    Text("\(index + 1).").monospacedDigit().foregroundStyle(.secondary)
                    Text(items[item]).frame(maxWidth: .infinity, alignment: .leading)
                    Button { move(index, by: -1) } label: {
                        Image(systemName: "chevron.up").frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Move \(items[item]) up")
                    .disabled(index == 0)
                    Button { move(index, by: 1) } label: {
                        Image(systemName: "chevron.down").frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Move \(items[item]) down")
                    .disabled(index == items.count - 1)
                }
                .buttonStyle(.borderless)
                .accessibilityElement(children: .contain)
            }
            if values.isEmpty {
                Button { values = order.map(String.init) } label: {
                    Text("Use this order")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
            }
        }
        .animation(reduceMotion ? nil : .snappy, value: order)
    }

    private func move(_ from: Int, by offset: Int) {
        var next = order
        guard next.indices.contains(from + offset) else { return }
        next.swapAt(from, from + offset)
        values = next.map(String.init)
    }
}
