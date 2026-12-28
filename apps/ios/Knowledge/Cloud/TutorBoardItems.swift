import Foundation
import SwiftUI

/// A pointer comes from Tutor. A highlighter marks an ungraded student selection.
/// Keep room for both so a new cue won't rewrap annotated lines.
struct TutorBoardIndicators: View {
    let marked: Bool
    let pointed: Bool
    @ScaledMetric(relativeTo: .callout) private var width: CGFloat = 22

    var body: some View {
        VStack(spacing: 2) {
            if pointed {
                Image(systemName: "hand.point.left.fill")
                    .flipsForRightToLeftLayoutDirection(true)
                    .foregroundStyle(Color.primary)
            }
            if marked {
                Image(systemName: "highlighter")
                    .foregroundStyle(.tint)
            }
        }
        .font(.callout)
        .frame(width: width)
        .accessibilityHidden(true)
    }
}

struct TutorBoardTable: View {
    let board: TutorBoard
    let cells: [[String]]
    let editable: Bool
    let send: (TutorBoardAction) -> Void
    var visibility: ((Bool) -> Void)?
    @State private var visibleKeys: Set<String> = []
    @ScaledMetric(relativeTo: .callout) private var columnWidth: CGFloat = 66

    private func record(_ key: String, _ shown: Bool) {
        guard visibility != nil else { return }
        if shown { visibleKeys.insert(key) } else { visibleKeys.remove(key) }
        let grid = board.columns.indices.allSatisfy { visibleKeys.contains("header-\($0)") && visibleKeys.contains("cell-\($0)") }
        let stack = board.columns.indices.allSatisfy { visibleKeys.contains("stack-\($0)") }
        visibility?(grid || stack)
    }
    @ScaledMetric(relativeTo: .caption) private var rowWidth: CGFloat = 24

    var body: some View {
        let width = rowWidth + CGFloat(board.columns.count) * (columnWidth + 8)
        ViewThatFits(in: .horizontal) {
            Grid(horizontalSpacing: 8) {
                GridRow {
                    Color.clear.frame(width: rowWidth, height: 1).accessibilityHidden(true)
                    ForEach(board.columns.indices, id: \.self) { index in
                        TutorBoardText(board.columns[index])
                            .font(.headline)
                            .frame(minWidth: columnWidth, maxWidth: .infinity)
                            .accessibilityAddTraits(.isHeader)
                            .onScrollVisibilityChange(threshold: 0.94) { record("header-\(index)", $0) }
                    }
                }
                ForEach(cells.indices, id: \.self) { row in
                    Divider().gridCellUnsizedAxes(.horizontal)
                    GridRow {
                        VStack {
                            Text("\(row + 1)").font(.caption.monospacedDigit()).foregroundStyle(Color.secondary)
                            if board.pointsTo("row", row) {
                                Image(systemName: "hand.point.right.fill")
                                    .flipsForRightToLeftLayoutDirection(true)
                            }
                        }
                        .frame(width: rowWidth)
                        .accessibilityHidden(true)
                        ForEach(board.columns.indices, id: \.self) { column in
                            cell(row, column, stacked: false)
                                .onScrollVisibilityChange(threshold: 0.94) {
                                    if row == 0 { record("cell-\(column)", $0) }
                                }
                        }
                    }
                }
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(minWidth: width, idealWidth: width, maxWidth: .infinity)

            VStack(alignment: .leading) {
                ForEach(cells.indices, id: \.self) { row in
                    if row > 0 { Divider() }
                    HStack {
                        Text("Row \(row + 1)").font(.headline)
                        TutorBoardIndicators(marked: false, pointed: board.pointsTo("row", row))
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    ForEach(board.columns.indices, id: \.self) { column in
                        cell(row, column, stacked: true)
                            .onScrollVisibilityChange(threshold: 0.94) {
                                if row == 0 { record("stack-\(column)", $0) }
                            }
                    }
                }
            }
        }
    }

    private func cell(_ row: Int, _ column: Int, stacked: Bool) -> some View {
        let value = cells[row].indices.contains(column) ? cells[row][column] : ""
        let original = board.rows.indices.contains(row) && board.rows[row].indices.contains(column)
            ? board.rows[row][column] : value
        let previous = original.isEmpty ? "blank" : original
        let current = value.isEmpty ? "Blank" : value
        let contents = VStack(alignment: stacked ? .leading : .center) {
            if stacked { TutorBoardText(board.columns[column]).font(.subheadline).foregroundStyle(Color.secondary) }
            if value.isEmpty {
                if editable { Image(systemName: "pencil") }
                else { Text("—").foregroundStyle(Color.secondary) }
            } else {
                TutorBoardText(value).monospacedDigit().foregroundStyle(Color.primary)
            }
        }
        .lineLimit(nil)
        .fixedSize(horizontal: false, vertical: true)
        .frame(minWidth: stacked ? 44 : columnWidth, maxWidth: .infinity, minHeight: 44,
               alignment: stacked ? .leading : .center)
        .contentShape(.rect)
        let cue = board.pointsTo("row", row) ? "Tutor points here. " : ""
        return Group {
            if editable {
                Button { send(.edit(.row(row, column: column))) } label: { contents }
                    .buttonStyle(.borderless)
                    .accessibilityHint("Edits this row")
            } else {
                contents.accessibilityElement(children: .ignore)
            }
        }
        .accessibilityLabel("\(cue)Row \(row + 1), \(FormulaSpeech.readable(board.columns[column]))")
        .accessibilityValue(FormulaSpeech.readable(value == original ? current : "\(current). Originally \(previous)"))
    }
}

struct TutorBoardItems: View {
    let board: TutorBoard
    let selected: [Int]
    let editable: Bool
    let send: (TutorBoardAction) -> Void
    private var passage: Bool { board.kind == "passage" }

    var body: some View {
        VStack {
            ForEach(board.items.indices, id: \.self) { index in
                if index > 0 && !passage { Divider() }
                item(at: index)
            }
        }
    }

    private func item(at index: Int) -> some View {
        let item = board.items[index]
        let response = board.stepResponses?[String(index + 1)]
        let equation = board.kind == "equation"
        let detailFormula = equation && TutorBoardText.math(TutorBoardText.source(item.detail, equation: true))
        let marked = selected.contains(index)
        let pointed = board.pointsTo("item", index)
        let contents = HStack(alignment: .firstTextBaseline) {
            Text("\(index + 1).").font(.callout.monospacedDigit()).foregroundStyle(Color.secondary)
            VStack(alignment: .leading) {
                TutorBoardText(item.label, equation: equation, highlighted: marked)
                    .font(detailFormula ? .headline : equation ? .title3.monospacedDigit() : .body)
                    .foregroundStyle(Color.primary)
                if !item.detail.isEmpty {
                    TutorBoardText(item.detail, equation: equation, highlighted: marked)
                        .font(passage || detailFormula ? .body : .subheadline)
                        .foregroundStyle(passage || marked || detailFormula ? Color.primary : Color.secondary)
                }
                if let response {
                    Text("Your entry").font(.caption).foregroundStyle(.secondary)
                    TutorBoardText(response, equation: equation).foregroundStyle(.primary)
                }
            }
            .lineLimit(nil)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            TutorBoardIndicators(marked: marked, pointed: pointed)
        }
        .frame(maxWidth: .infinity, minHeight: 44)
        .contentShape(.rect)
        return Group {
            if editable {
                Button { send(.select(index)) } label: { contents }
                    .buttonStyle(.plain)
                    .accessibilityHint(marked ? "Removes the highlight" : "Highlights this line")
            } else {
                contents.accessibilityElement(children: .combine)
            }
        }
        .accessibilityLabel(["\(passage || board.progression != nil ? "Line" : "Step") \(index + 1)", FormulaSpeech.readable(item.label), FormulaSpeech.readable(item.detail)]
            .filter { !$0.isEmpty }.joined(separator: ". "))
        .accessibilityValue([pointed ? "Tutor points here" : nil,
                             response.map { "Your entry. \(FormulaSpeech.readable($0))" }]
            .compactMap { $0 }.joined(separator: ". "))
        .accessibilityAddTraits(marked ? .isSelected : [])
    }
}

extension TutorBoard {
    var decisionLabel: String? {
        guard progression != nil, let label = ui?.fields.first?.label else { return nil }
        return label == instructions || label == title ? String(localized: "Your answer") : label
    }
}

/// Keep the question and committed answer below the supplied lines. The
/// editor owns its draft, so a shared frame only ever sees confirmed work.
struct TutorBoardDecision: View {
    nonisolated struct ScrollTarget: Hashable {
        let boardID: String
    }

    let board: TutorBoard
    let step: TutorBoard.Progression
    let label: String
    let value: String
    let showInstructions: Bool
    let editable: Bool
    let send: (TutorBoardAction) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading) {
            VStack(alignment: .leading) {
                Text("Step \(step.index) of \(step.count)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                if showInstructions {
                    TutorBoardText(board.instructions)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(FormulaSpeech.readable(board.instructions))
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .id(ScrollTarget(boardID: board.id))

            if editable {
                Button { send(.edit(.field(0))) } label: { entry }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Edit \(label)")
                    .accessibilityValue(value.isEmpty ? "Blank" : FormulaSpeech.readable(value))
            } else {
                entry.accessibilityElement(children: .ignore)
                    .accessibilityLabel(label)
                    .accessibilityValue(value.isEmpty ? "Blank" : FormulaSpeech.readable(value))
            }
        }
        .lineLimit(nil)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var entry: some View {
        let name = Text(verbatim: label).foregroundStyle(.primary)
        // Give a typeset answer the full line before scaling it to fit.
        let formula = TutorBoardText.math(TutorBoardText.source(value, equation: board.kind == "equation"))
        return Group {
            if typeSize.isAccessibilitySize || formula {
                VStack(alignment: .leading) {
                    name
                    response
                }
            } else {
                LabeledContent { response } label: { name }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(.rect)
    }

    @ViewBuilder private var response: some View {
        if value.isEmpty {
            if editable { Text("Enter answer").foregroundStyle(.tint) }
            else { Text("—").foregroundStyle(.secondary) }
        } else {
            HStack(alignment: .firstTextBaseline) {
                TutorBoardText(value, equation: board.kind == "equation")
                    .foregroundStyle(.primary)
                if editable { Image(systemName: "pencil").foregroundStyle(.tint) }
            }
        }
    }
}
