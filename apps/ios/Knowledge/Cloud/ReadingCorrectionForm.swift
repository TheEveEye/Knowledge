import SwiftUI

/// Edit one passage and its source together, without exposing the rest
/// of the material editor. The original quotation remains in the file.
struct ReadingCorrectionForm: View {
    let parts: [CloudJSON]
    @Binding var corrections: [String: String]
    @Binding var references: [String: CloudJSON]
    @Binding var ready: Bool
    @State private var selected: CloudJSON?
    @State private var entered: [String]?

    private var choices: [CloudJSON] {
        parts.filter { !ReviewReading.hidden($0) && ["body", "given", "row"].contains($0.value("reading").text("role")) }
    }

    var body: some View {
        if let part = selected ?? (choices.count == 1 ? choices.first : nil) {
            entry(part)
        } else {
            Section("Choose a line to correct") {
                ForEach(choices, id: \.self) { part in
                    Button { selected = part } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            let cells = part.value("reading").value("cells").array.compactMap(\.string)
                            let line = part.value("correction").string ?? part.text("text")
                            Text(cells.isEmpty ? line : cells.joined(separator: "  ·  "))
                                .foregroundStyle(Color(uiColor: .label))
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Image(systemName: "pencil").accessibilityHidden(true)
                        }
                        .contentShape(.rect)
                    }
                }
            }
        }
    }

    @ViewBuilder private func entry(_ part: CloudJSON) -> some View {
        let id = part.text("segmentID")
        let original = ReviewReading.transcription(part)
        let current = part.value("correction").string ?? original
        let proposed = corrections[id] ?? current
        let from = part.value("correctionFrom")
        let reference = references[id] ?? from
        let row = EditableRow(part, in: parts)
        let valid = row?.valid(entered) ?? true
        let changed = proposed.trimmed != current.trimmed || reference != from
        let canSave = valid && changed && !proposed.trimmed.isEmpty &&
            (reference != .null && proposed.trimmed != original.trimmed || from != .null && reference == .null)

        Section {
            if let row {
                ForEach(row.labels.indices, id: \.self) { index in
                    let name = row.labels[index]
                    let value = Binding<String>(
                        get: { (entered ?? row.values)[index] },
                        set: { newValue in
                            var cells = entered ?? row.values
                            cells[index] = newValue
                            entered = cells
                            corrections[id] = cells == row.values ? nil : row.line(cells)
                        })
                    CorrectionCell(name: name, value: value)
                    if value.wrappedValue != row.values[index] {
                        Text("Was \(row.values[index])").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if !valid {
                    Label("Keep one value per column. Use Edit to change the structure of the row.",
                          systemImage: "exclamationmark.triangle").font(.footnote)
                }
            } else {
                Text(original).foregroundStyle(.secondary).textSelection(.enabled)
                TextField("Corrected reading", text: Binding(get: { proposed }, set: { corrections[id] = $0 }),
                          axis: .vertical)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Corrected reading")
            }
            if choices.count > 1 && !changed {
                Button("Choose another line") { selected = nil; entered = nil }
            }
        } header: {
            Text(row == nil ? "Your correction" : "Update the values")
        } footer: {
            Text("The original stays unchanged.")
        }
        Section("Supporting note") {
            ReadingUpdate(sourceID: part.text("sourceID"), reference: Binding(
                get: { reference }, set: { references[id] = $0 }))
        }
        .onChange(of: canSave, initial: true) { ready = canSave }
    }
}

private struct CorrectionCell: View {
    let name: String
    @Binding var value: String
    @FocusState private var editing: Bool
    @State private var selection: TextSelection?

    var body: some View {
        LabeledContent(name) {
            TextField("", text: $value, selection: $selection)
                .multilineTextAlignment(.trailing)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .focused($editing)
                .onChange(of: editing) { _, active in
                    selection = active ? TextSelection(range: value.startIndex..<value.endIndex) : nil
                }
        }
    }
}

/// Only a recognized plain-text row with its own unchanged header is
/// editable by column. Leave escaped delimiters and code as literal text.
private struct EditableRow {
    let labels: [String]
    let values: [String]
    let markdown: Bool

    init?(_ part: CloudJSON, in parts: [CloudJSON]) {
        let reading = part.value("reading")
        guard reading.text("method") == "text", reading.text("role") == "row",
              let header = parts.first(where: { $0.text("segmentID") == reading.text("parentID") &&
                  $0.text("sourceID") == part.text("sourceID") && $0.value("reading").text("role") == "table" }),
              !ReviewReading.hidden(header), header.text("correction").isEmpty else { return nil }
        labels = header.value("reading").value("cells").array.compactMap(\.string)
        values = reading.value("cells").array.compactMap(\.string)
        let text = part.value("correction").string ?? part.text("text")
        markdown = text.contains("|")
        guard labels.count == values.count, (2...12).contains(labels.count),
              Set(labels).count == labels.count, labels.allSatisfy({ !$0.trimmed.isEmpty && $0.count <= 64 }),
              markdown || text.contains("\t"), valid(values) else { return nil }
    }

    func valid(_ fields: [String]?) -> Bool {
        guard let fields else { return true }
        let reserved = CharacterSet(charactersIn: markdown ? "|\\\u{60}\t\r\n" : "\"|\t\r\n")
        return fields.allSatisfy { $0.rangeOfCharacter(from: reserved) == nil } &&
            (markdown || fields.first?.trimmed.isEmpty == false && fields.last?.trimmed.isEmpty == false) &&
            line(fields).utf16.count <= 1_800
    }

    func line(_ fields: [String]) -> String {
        let cells = fields.map(\.trimmed)
        return markdown ? "| " + cells.joined(separator: " | ") + " |" : cells.joined(separator: "\t")
    }
}
