import Foundation
import SwiftUI

/// A keyboard and VoiceOver route to exact coordinates, including points obscured by other points.
/// Table edits use the same presentation so only confirmed values enter the shared board.
struct TutorBoardEditor: View {
    nonisolated enum Target: Hashable, Identifiable {
        case point(Int)
        case row(Int, column: Int)
        case field(Int)
        var id: Self { self }

        func available(on board: TutorBoard, work: TutorBoardWork) -> Bool {
            switch self {
            case .field(let i):
                return board.ui?.fields.indices.contains(i) == true && work.activity?.fields.indices.contains(i) == true
            case .point(let index):
                return board.points.indices.contains(index) && board.points[index].movable && work.points.indices.contains(index)
            case .row(let row, let column):
                return work.cells.indices.contains(row) && board.columns.indices.contains(column)
                    && board.rows.indices.contains(row) && work.cells[row].count == board.columns.count
                    && board.rows[row].count == board.columns.count
            }
        }
    }

    let board: TutorBoard
    @Binding var work: TutorBoardWork
    let target: Target
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focus: Int?
    @State private var draft: [String]
    private let opened: [String]

    init(board: TutorBoard, work: Binding<TutorBoardWork>, target: Target) {
        self.board = board
        self._work = work
        self.target = target
        switch target {
        case .field(let i):
            self.opened = [work.wrappedValue.activity?.fields[i] ?? ""]
        case .point(let index):
            let point = work.wrappedValue.points[index]
            self.opened = [String(point.x), String(point.y)]
        case .row(let row, _):
            self.opened = work.wrappedValue.cells[row]
        }
        self.draft = opened
    }

    private var original: [String] {
        switch target {
        case .field:
            return [""]
        case .point(let index):
            let point = board.points[index]
            return [String(point.x), String(point.y)]
        case .row(let row, _):
            return board.rows[row]
        }
    }

    private var canCommit: Bool { draft.indices.allSatisfy { issue($0) == nil } }

    private var track: TutorBoard.Plot.Track? {
        guard case .point(let index) = target, let track = board.drawing?.track, track.index == index else { return nil }
        return track
    }

    private var onCurve: TutorBoardWork.Position? {
        guard let x = coordinate(0), let sample = track?.nearest(to: x), sample.x == x else { return nil }
        return sample
    }

    private func editable(_ offset: Int) -> Bool {
        guard case .point(let index) = target else { return true }
        let motion = board.motion(index)
        return offset == 0 ? motion.changesX : motion.changesY
    }

    private var fields: [Int] { draft.indices.filter { editable($0) } }
    private var equationAnswer: Bool { board.progression != nil && board.kind == "equation" }

    var body: some View {
        NavigationStack {
            Form {
                ForEach(draft.indices, id: \.self) { index in
                    if index == 1 && track != nil {
                        LabeledContent("y", value: onCurve.map { TutorGraphNumber.label($0.y, locale: .current) } ?? "—")
                    } else if !editable(index) {
                        LabeledContent(label(index), value: draft[index])
                            .accessibilityValue("Fixed at \(draft[index])")
                    } else {
                        VStack(alignment: .leading) {
                            if board.progression != nil {
                                if let detail = board.items.last?.detail, !detail.isEmpty {
                                    TutorBoardText(detail, equation: equationAnswer)
                                        .lineLimit(nil)
                                        .fixedSize(horizontal: false, vertical: true)
                                        .accessibilityElement(children: .ignore)
                                        .accessibilityLabel(FormulaSpeech.readable(detail))
                                }
                                TutorBoardText(board.instructions)
                                    .font(.headline)
                                    .lineLimit(nil)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .accessibilityElement(children: .ignore)
                                    .accessibilityLabel(FormulaSpeech.readable(board.instructions))
                            } else {
                                Text(label(index)).font(.headline)
                            }
                            TextField(label(index), text: $draft[index], axis: board.kind == "graph" ? .horizontal : .vertical)
                                .lineLimit(board.progression == nil ? nil : 5)
                                .keyboardType(board.kind == "graph" ? .numbersAndPunctuation : .default)
                                .textInputAutocapitalization(equationAnswer ? .never : nil)
                                .autocorrectionDisabled(equationAnswer)
                                .submitLabel(index != fields.last ? .next : .done)
                                .onSubmit {
                                    if let next = fields.first(where: { $0 > index }) { focus = next }
                                    else if canCommit { commit() }
                                }
                                .focused($focus, equals: index)
                                .accessibilityLabel(label(index))
                            if let issue = issue(index) {
                                Text(issue).font(.callout).foregroundStyle(.red)
                            }
                        }
                    }
                }
                if draft != original {
                    Button(resetLabel, systemImage: "arrow.counterclockwise") {
                        draft = original
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: commit).disabled(!canCommit)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    if fields.count > 1, let index = focus {
                        Button("Previous field", systemImage: "chevron.up") { focus = index - 1 }
                            .disabled(index == 0)
                        Button("Next field", systemImage: "chevron.down") { focus = index + 1 }
                            .disabled(index + 1 >= draft.count)
                    }
                    Spacer()
                    Button("Hide keyboard", systemImage: "keyboard.chevron.compact.down") { focus = nil }
                }
            }
            .onAppear {
                switch target {
                case .point, .field: focus = fields.first
                case .row(_, let column): focus = column
                }
            }
        }
        .interactiveDismissDisabled(draft != opened)
    }

    private var resetLabel: String {
        switch target {
        case .field: "Clear answer"
        case .point: "Reset point"
        case .row: "Reset row"
        }
    }

    private var title: String {
        switch target {
        case .field: "Answer"
        case .point(let index): "Point \(board.points[index].label)"
        case .row(let index, _): "Row \(index + 1)"
        }
    }

    private func label(_ index: Int) -> String {
        switch target {
        case .field(let i): board.decisionLabel ?? board.ui?.fields[i].label ?? "Answer"
        case .point: index == 0 ? "x" : "y"
        case .row: board.columns[index]
        }
    }

    private func coordinate(_ index: Int) -> Double? {
        Double(draft[index].trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: "−", with: "-"))
    }

    private func textIssue(_ value: String) -> String? {
        if value.contains("\0") { return "Remove unsupported characters." }
        var units = value.unicodeScalars.count
        guard units > TutorBoardWork.maxCellLength else { return nil }
        var excess = 0
        for character in value.reversed() {
            units -= character.unicodeScalars.count
            excess += 1
            if units <= TutorBoardWork.maxCellLength { break }
        }
        return excess == 1 ? "Remove the last character." : "Remove the last \(excess) characters."
    }

    private func issue(_ index: Int) -> String? {
        switch target {
        case .point:
            guard let axes = board.axes else { return "Missing graph axes." }
            if let track, let first = track.samples.first, let last = track.samples.last {
                if index == 1 || onCurve != nil { return nil }
                return "Choose x from \(first.x.formatted()) to \(last.x.formatted()) in steps of \(axes.step.formatted())."
            }
            let lower = index == 0 ? axes.xMin : axes.yMin
            let upper = index == 0 ? axes.xMax : axes.yMax
            guard let value = coordinate(index), value.isFinite, (lower...upper).contains(value) else {
                return "Enter a number between \(lower.formatted()) and \(upper.formatted())."
            }
        case .field(let i):
            let value = draft[index].trimmingCharacters(in: .whitespacesAndNewlines)
            if let field = board.ui?.fields[i], !field.accepts(value) {
                if field.kind == .number { return "Enter a whole number between \(field.min) and \(field.max)." }
                return field.kind == .text ? textIssue(value) : "Choose an available option."
            }
        case .row:
            return textIssue(draft[index].trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return nil
    }

    private func commit() {
        guard target.available(on: board, work: work), canCommit else { return }
        switch target {
        case .field(let i):
            work.activity?.fields[i] = draft[0].trimmingCharacters(in: .whitespacesAndNewlines)
        case .point(let index):
            guard let x = coordinate(0), let y = coordinate(1) else { return }
            let point = onCurve ?? TutorBoardWork.Position(x: editable(0) ? x : board.points[index].x,
                                                          y: editable(1) ? y : board.points[index].y)
            if work.points[index] != point { work.points[index] = point }
        case .row(let row, _):
            // Opening a row must not edit another column just because its
            // original wording happened to include whitespace.
            let cells = draft.indices.map { index in
                draft[index] == opened[index] || draft[index] == original[index] ?
                    draft[index] : draft[index].trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if work.cells[row] != cells { work.cells[row] = cells }
        }
        dismiss()
    }
}
