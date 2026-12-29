import CoreGraphics
import SwiftUI

/// One-based physical page numbers, independent of the labels printed on a page.
nonisolated struct PDFReadingPages: Equatable, Sendable {
    let first: Int
    let last: Int
    let total: Int

    init?(first: Int, last: Int, total: Int) {
        guard first > 0, first <= last, last <= total else { return nil }
        self.first = first
        self.last = last
        self.total = total
    }

    init?(_ json: CloudJSON) {
        self.init(first: json.value("first").int, last: json.value("last").int, total: json.value("total").int)
    }

    var whole: Bool { first == 1 && last == total }
    var json: CloudJSON? {
        whole ? nil : .object(["first": .number(first), "last": .number(last), "total": .number(total)])
    }
    var label: String {
        if whole { return "All \(total) pages" }
        if first == last { return "Page \(first) of \(total)" }
        return "Pages \(first)–\(last) of \(total)"
    }
}

/// Retain the exact (size-limited) bytes the user previews for upload.
/// A change in the file provider must not change the confirmed selection.
nonisolated struct ImportPDF: Sendable {
    let file: URL
    let data: Data
    let count: Int

    @concurrent static func open(_ url: URL) async throws -> Self {
        let data = try await CloudSourceReader.read(url)
        try Task.checkCancellation()
        guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
              document.isUnlocked, document.numberOfPages > 0 else {
            throw CloudFailure(code: "UNREADABLE_PDF", message: "Choose an unlocked PDF with readable pages.")
        }
        return Self(file: url, data: data, count: document.numberOfPages)
    }
}

struct PDFPagePicker: View {
    private enum Choice { case all, one, range }
    private enum Field: String { case page = "Page", first = "First page", last = "Last page" }

    let data: Data
    let total: Int
    let onChoose: (PDFReadingPages) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var choice: Choice
    @State private var start: String
    @State private var end: String
    @State private var single: String?
    @State private var finding: Field?
    @FocusState private var focused: Field?
    @State private var pageSelection: TextSelection?
    @State private var firstSelection: TextSelection?
    @State private var lastSelection: TextSelection?

    init(data: Data, total: Int, current: PDFReadingPages?, onChoose: @escaping (PDFReadingPages) -> Void) {
        self.data = data
        self.total = total
        self.onChoose = onChoose
        _start = State(initialValue: String(current?.first ?? 1))
        _end = State(initialValue: String(current?.last ?? total))
        _choice = State(initialValue: current.map { $0.whole ? .all : $0.first == $0.last ? .one : .range } ?? .all)
    }

    // A one-page draft starts at the range's first page, but edits stay independent.
    private var singlePage: Binding<String> {
        Binding(get: { single ?? start }, set: { single = $0 })
    }

    private var selection: PDFReadingPages? {
        switch choice {
        case .all:
            return PDFReadingPages(first: 1, last: total, total: total)
        case .one:
            guard let page = Int(singlePage.wrappedValue) else { return nil }
            return PDFReadingPages(first: page, last: page, total: total)
        case .range:
            guard let first = Int(start), let last = Int(end) else { return nil }
            return PDFReadingPages(first: first, last: last, total: total)
        }
    }

    private var options: some View {
        Picker("Pages", selection: $choice) {
            Text("All").tag(Choice.all)
            Text("One page").tag(Choice.one)
            Text("Range").tag(Choice.range)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if typeSize.isAccessibilitySize { options.pickerStyle(.menu) }
                    else { options.pickerStyle(.segmented) }
                    if choice == .one {
                        numberField(.page, singlePage, $pageSelection)
                    } else if choice == .range {
                        numberField(.first, $start, $firstSelection)
                        numberField(.last, $end, $lastSelection)
                    }
                    if selection == nil {
                        if choice == .range, let first = Int(start), let last = Int(end),
                           first <= total, last >= 1, first > last {
                            InlineErrorMessage(message: "The last page must be \(first) or later.")
                            Button("Use page \(first) only") {
                                focused = nil
                                single = start
                                choice = .one
                            }
                            .tint(.primary)
                        } else {
                            InlineErrorMessage(message: "Enter a page number from 1 to \(total).")
                        }
                    }
                } header: {
                    Text("\(total) pages in this PDF").textCase(nil)
                } footer: {
                    Text("Use PDF page numbers, which may differ from the printed ones. Start at a heading so Tutor has the setup.")
                }
                Section {
                    if choice == .range {
                        find("Find the first page", field: .first)
                        find("Find the last page", field: .last)
                    } else {
                        find("Browse or search the PDF", field: .page)
                    }
                } footer: {
                    Text("Search runs on this device. The original can show answers and personal notes.")
                }
                if let selection {
                    Section {
                        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(alignment: .top, spacing: 16))
                        layout {
                            PagePreview(data: data, page: selection.first)
                            if selection.first != selection.last {
                                PagePreview(data: data, page: selection.last)
                            }
                        }
                        .listRowBackground(Color.clear)
                        .listRowInsets(.init())
                    } header: {
                        Text(selection.label).textCase(nil)
                    } footer: {
                        Text("Knowledge saves the full PDF and analyzes only the pages you choose.")
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Pages to study")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(item: $finding) { field in
                PDFPageFinder(data: data, total: total, title: field == .page ? "Choose a page" : "Choose \(field.rawValue.lowercased())") { page in
                    switch field {
                    case .page:
                        single = String(page)
                        choice = .one
                    case .first: start = String(page)
                    case .last: end = String(page)
                    }
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        guard let selection else { return }
                        onChoose(selection)
                        dismiss()
                    }
                    .disabled(selection == nil)
                }
            }
        }
    }

    private func find(_ name: String, field: Field) -> some View {
        Button(name, systemImage: "magnifyingglass") {
            focused = nil
            finding = field
        }.tint(.primary)
    }

    private func numberField(_ field: Field, _ text: Binding<String>, _ highlight: Binding<TextSelection?>) -> some View {
        let name = field.rawValue
        let step = Binding(get: { min(total, max(1, Int(text.wrappedValue) ?? 1)) },
                           set: { text.wrappedValue = String($0) })
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        return layout {
            Text(name).accessibilityHidden(true)
            HStack(spacing: 12) {
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                TextField(name, text: text, selection: highlight)
                    // The floating iPad number pad can cover the next field and its error.
                    .keyboardType(UIDevice.current.userInterfaceIdiom == .pad ? .numbersAndPunctuation : .numberPad)
                    .focused($focused, equals: field)
                    .onChange(of: focused == field) { _, editing in
                        let value = text.wrappedValue
                        highlight.wrappedValue = editing ? TextSelection(range: value.startIndex..<value.endIndex) : nil
                    }
                    .submitLabel(field == .first ? .next : .done)
                    .onSubmit { focused = field == .first ? .last : nil }
                    .multilineTextAlignment(.trailing)
                    .monospacedDigit()
                    .textFieldStyle(.roundedBorder)
                    .frame(minWidth: 60, maxWidth: typeSize.isAccessibilitySize ? .infinity : 84)
                Stepper("Adjust \(name.lowercased())", value: step, in: 1...total)
                    .labelsHidden()
                    .accessibilityValue(text.wrappedValue)
            }
        }
    }
}

private struct PagePreview: View {
    let data: Data
    let page: Int
    @State private var enlarged = false

    var body: some View {
        Button { enlarged = true } label: {
            PageThumbnail(data: data, page: page)
                .contentShape(.rect)
        }
        .accessibilityLabel("Enlarge page \(page)")
        .buttonStyle(.plain)
        .sheet(isPresented: $enlarged) {
            DiagramDetail(title: "Page \(page)", original: true) {
                PageThumbnail(data: data, page: page, height: nil, caption: false)
            } details: { EmptyView() }
        }
    }
}

struct PageThumbnail: View {
    let data: Data
    let page: Int
    var height: CGFloat? = 246
    var caption = true
    @Environment(\.displayScale) private var scale
    @State private var rendered: (page: Int, image: CGImage?)?

    var body: some View {
        VStack(spacing: 8) {
            Group {
                if let rendered, rendered.page == page {
                    if let image = rendered.image {
                        Image(decorative: image, scale: scale)
                            .resizable().scaledToFit()
                            .clipShape(.rect(cornerRadius: 4))
                    } else { Text("Preview unavailable").foregroundStyle(.secondary) }
                } else { ProgressView() }
            }
            .frame(maxWidth: .infinity, minHeight: min(104, height ?? 104), maxHeight: height)
            if caption {
                Label("Page \(page)", systemImage: "plus.magnifyingglass")
                    .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .task(id: page) {
            // Wait out rapid typing and repeated stepper taps.
            do { try await Task.sleep(for: .milliseconds(130)) } catch { return }
            let image = await CloudSourceRegion.render(data: data, page: page, isPhoto: false,
                                                       maximum: height.map { Int(($0 * scale).rounded(.up)) } ?? 1800)
            if !Task.isCancelled { rendered = (page, image) }
        }
    }
}
