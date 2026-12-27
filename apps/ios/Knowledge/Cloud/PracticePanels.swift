import SwiftUI

struct PracticeTutorSheet: View {
    enum Mode { case hint, explain, reconsider }
    let model: PracticeController
    let mode: Mode
    @Environment(\.dismiss) private var dismiss
    @State private var question = ""
    @State private var answers = 0
    @State private var presetPending = false
    @FocusState private var composing: Bool

    private var trimmed: String { question.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var presetTitle: String {
        switch mode {
        case .hint: "Give me a hint"
        case .explain: "Explain this feedback"
        case .reconsider: "Recheck my answer"
        }
    }

    var body: some View {
        ScrollViewReader { reader in
            List {
                if let task = model.session {
                    Section(mode == .hint ? "Your draft" : "Your answer") {
                        if task.workspace.fields.count > 3 || model.draft.joined().contains(where: { $0.count > 180 }) {
                            DisclosureGroup("View work") { PracticeAnswers(workspace: task.workspace, draft: model.draft) }
                        } else {
                            PracticeAnswers(workspace: task.workspace, draft: model.draft)
                        }
                    }
                    if mode != .hint, let last = task.check {
                        Section(answers > 0 && mode == .reconsider ? "Reconsideration" : "Feedback") {
                            if !last.message.isEmpty { Text(last.message).foregroundStyle(.secondary) }
                            Text(last.feedback).id("feedback")
                        }
                    }
                    let hints = task.hints.indices.filter { i in
                        mode == .hint || (mode == .explain && task.hints[i].explanation == true &&
                                          task.hints[i].attempt == task.responses.count)
                    }
                    if !hints.isEmpty {
                        Section(mode == .explain ? "Tutor’s explanation" : "Tutor") {
                            ForEach(hints, id: \.self) { i in
                                let hint = task.hints[i]
                                VStack(alignment: .leading, spacing: 6) {
                                    if !hint.question.isEmpty { Text(hint.question).foregroundStyle(.secondary) }
                                    Text(hint.message)
                                }.id(i)
                            }
                        }
                    }
                    if canAsk(task) { composer }
                }
                if let error = model.error { Section { InlineErrorMessage(message: error) } }
            }
            .onChange(of: answers) {
                if mode == .reconsider { reader.scrollTo("feedback", anchor: .top) }
                else if let i = model.session?.hints.indices.last { reader.scrollTo(i, anchor: .top) }
            }
        }
        .navigationTitle(mode == .reconsider ? "Question this feedback" : "Tutor")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close", systemImage: "xmark") { dismiss() }.disabled(model.busy)
            }
        }
        .safeAreaBar(edge: .bottom, spacing: 0) {
            PracticePrimary("Back to Practice", icon: "arrow.uturn.backward", disabled: model.busy) { dismiss() }
                .padding(.horizontal, 20).padding(.vertical, 8)
        }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
    }

    private func canAsk(_ task: PracticeSession) -> Bool {
        switch mode {
        case .hint: task.editable && task.hints.count < 12
        case .explain: task.canExplain
        case .reconsider: task.canQuestion
        }
    }

    private var composer: some View {
        Section {
            if mode == .hint || answers == 0 {
                Button {
                    send(mode == .reconsider ? "Please reconsider my answer and explain your judgment." : "", preset: true)
                } label: {
                    if presetPending && model.action != nil {
                        PracticeProgress(mode == .reconsider ? "Reviewing…" : "Thinking…")
                    } else {
                        Label(presetTitle, systemImage: mode == .reconsider ? "arrow.clockwise" : "lightbulb")
                    }
                }
                .foregroundStyle(Color(uiColor: .label))
                .disabled(model.busy)
            }
            HStack(alignment: .center) {
                TextField(mode == .reconsider ? "What should Tutor reconsider?" : "Ask about this step",
                          text: $question, axis: .vertical)
                    .lineLimit(1...6)
                    .focused($composing)
                    .disabled(model.busy)
                if !presetPending && model.action != nil {
                    PracticeProgress("Sending…").fixedSize(horizontal: true, vertical: false)
                } else {
                    Button { send(trimmed, preset: false) } label: {
                        Image(systemName: "arrow.up.circle.fill").font(.title2)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Send")
                    .buttonStyle(.borderless)
                    .disabled(trimmed.isEmpty || trimmed.utf16.count > 1200 || model.busy)
                }
            }
            if trimmed.utf16.count > 1200 { Text("Shorten the question to 1,200 characters.").foregroundStyle(.secondary) }
        }
    }

    private func send(_ text: String, preset: Bool) {
        composing = false
        presetPending = preset
        let action: PracticeController.Action = switch mode {
        case .hint: preset ? .hint : .ask
        case .explain: .explain
        case .reconsider: .question
        }
        Task {
            if await model.perform(action, message: text) {
                if !preset { question = "" }
                answers += 1
            }
        }
    }
}

struct PracticeEvidenceView: View {
    let model: PracticeController
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            if let task = model.session {
                Section("Question") {
                    PracticePrompt(workspace: task.workspace, draft: .constant(task.draft), editable: false,
                                   reviewFunctions: task.status == .checked || task.status == .explained)
                }
                ForEach(task.responses.indices, id: \.self) { i in
                    help(task, index: i)
                    let response = task.responses[i]
                    Section(i == 0 ? "First answer" : "Revision \(i)") {
                        if let submitted = response.submittedAt, let date = CloudDates.date(submitted) {
                            Text(date.formatted(date: .abbreviated, time: .shortened))
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        PracticeAnswers(workspace: task.workspace, draft: response.draft)
                    }
                    ForEach(response.checks.indices, id: \.self) { j in
                        let check = response.checks[j]
                        Section(j == 0 ? "Feedback" : "Reconsideration \(j)") {
                            if !check.message.isEmpty { Text(check.message).foregroundStyle(.secondary) }
                            Text(check.feedback)
                            ForEach(check.findings.indices, id: \.self) { k in
                                let finding = check.findings[k]
                                VStack(alignment: .leading, spacing: 6) {
                                    if task.workspace.fields.indices.contains(k) {
                                        Label(task.workspace.fields[k].label,
                                              systemImage: finding.result == "met" ? "checkmark.circle" : "circle.dotted")
                                            .font(.subheadline.weight(.semibold))
                                    }
                                    if let quote = finding.quote {
                                        Text("“\(quote)”").foregroundStyle(.secondary).textSelection(.enabled)
                                    }
                                    Text(finding.reason)
                                    if response.helped.contains(k) {
                                        Label("With Tutor", systemImage: StudyTool.tutor.icon)
                                            .font(.subheadline).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                }
                help(task, index: task.responses.count)
                if let comparison = task.comparison {
                    Section("Earlier work") {
                        if let fields = comparison.fields, !fields.isEmpty {
                            Text(fields.formatted(.list(type: .and))).font(.headline)
                        }
                        Text(comparison.text)
                        NavigationLink {
                            if comparison.origin == "practice" {
                                PracticeSessionScreen(sessionID: comparison.id)
                            } else {
                                TutorSessionView(subjectID: task.subjectID, sessionID: comparison.id, startVoice: false)
                            }
                        } label: {
                            Label("View earlier work", systemImage: "clock.arrow.circlepath")
                        }
                    }
                }
                if !task.criteria.isEmpty {
                    Section("Learning goal") {
                        ForEach(task.criteria.indices, id: \.self) { i in Text(task.criteria[i]) }
                    }
                }
                Section("Sources") {
                    if task.sources.isEmpty {
                        Button {
                            Task { await model.perform(.sources) }
                        } label: {
                            if model.action == .sources { PracticeProgress("Opening sources…") }
                            else { Label("Show source passages", systemImage: "doc.text") }
                        }
                        .disabled(model.busy)
                    } else {
                        ForEach(task.sources.indices, id: \.self) { i in
                            let source = task.sources[i]
                            VStack(alignment: .leading, spacing: 6) {
                                if let name = library.sources.first(where: { $0.cloudID == source.sourceID })?.text("title") {
                                    Text(name).font(.subheadline).foregroundStyle(.secondary)
                                }
                                Text(source.quote).textSelection(.enabled)
                            }
                        }
                    }
                    if let error = model.error { InlineErrorMessage(message: error) }
                }
            }
        }
        .navigationTitle("Evidence")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }

    @ViewBuilder private func help(_ task: PracticeSession, index: Int) -> some View {
        ForEach(task.hints.indices.filter { task.hints[$0].attempt == index }, id: \.self) { i in
            let hint = task.hints[i]
            if hint.explanation != true {
                Section("Before help") { PracticeAnswers(workspace: task.workspace, draft: hint.draft) }
            }
            Section(hint.solved ? "Tutor’s solution" : hint.explanation == true ? "Tutor’s explanation" : "Tutor’s hint") {
                if !hint.question.isEmpty { Text(hint.question).foregroundStyle(.secondary) }
                Text(hint.message)
            }
        }
    }
}

struct PracticeVariantView: View {
    private enum Issue: Equatable {
        case options, unavailable, other(String)
    }

    let preparation: PracticePreparation
    var continueWithTutor: (() -> Void)? = nil
    let prepare: (PracticeFormat, String) async throws -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var format = PracticeFormat.automatic
    @State private var note = ""
    @State private var issue: Issue?
    @State private var busy = false

    private var request: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
            Section {
                if typeSize.isAccessibilitySize {
                    Menu {
                        formatPicker.pickerStyle(.inline)
                    } label: {
                        VStack(alignment: .leading) {
                            Text("Format").font(.subheadline).foregroundStyle(Color(uiColor: .secondaryLabel))
                            HStack {
                                Text(format.title)
                                    .multilineTextAlignment(.leading)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 4)
                                Image(systemName: "chevron.up.chevron.down").font(.caption)
                            }
                            .foregroundStyle(Color(uiColor: .label))
                        }
                    }
                    .accessibilityLabel("Format")
                    .accessibilityValue(format.title)
                } else { formatPicker }
                TextField(typeSize.isAccessibilitySize ? "Request" : "What would you like to try?", text: $note, axis: .vertical)
                    .accessibilityLabel("Request")
                    .lineLimit(typeSize.isAccessibilitySize ? 1...4 : 2...6)
                if note.utf16.count > 1200 { Text("Shorten the request to 1,200 characters.").foregroundStyle(.secondary) }
                switch issue {
                case .options:
                    Text("No verified example matched these options. Change them or let Tutor choose.")
                        .foregroundStyle(.secondary)
                case .unavailable:
                    Text("There’s no verified new example for this goal yet.").foregroundStyle(.secondary)
                case .other(let message):
                    InlineErrorMessage(message: message)
                case nil:
                    EmptyView()
                }
            }
        }
        .disabled(busy)
        .onChange(of: format) { issue = nil }
        .onChange(of: note) { issue = nil }
        .navigationTitle("New example")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        }
        .safeAreaBar(edge: .bottom, spacing: 0) {
            Group {
                if issue == .unavailable {
                    if let continueWithTutor {
                        PracticePrimary("Continue with Tutor", icon: StudyTool.tutor.icon) {
                            continueWithTutor()
                            dismiss()
                        }
                    } else {
                        PracticePrimary("Close", icon: "xmark") { dismiss() }
                    }
                } else {
                    let automatic = issue == .options
                    PracticePrimary(automatic ? "Try without preferences" : "Create example",
                                    compactTitle: automatic ? nil : "Create",
                                    icon: automatic ? StudyTool.tutor.icon : StudyTool.practice.icon,
                                    busy: busy ? preparation.status : nil, disabled: note.utf16.count > 1200) {
                        create(format: automatic ? .automatic : format, request: automatic ? "" : request)
                    }
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 8)
        }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
        .interactiveDismissDisabled(busy)
    }

    private var formatPicker: some View {
        Picker("Format", selection: $format) {
            ForEach(PracticeFormat.allCases.filter { $0 != .function || library.supportsFunctionGraphs }) { option in
                Label(option.title, systemImage: option.icon).tag(option)
            }
        }
    }

    private func create(format: PracticeFormat, request: String) {
        guard !busy else { return }
        issue = nil
        busy = true
        Task {
            defer { busy = false }
            do {
                try await prepare(format, request)
                dismiss()
            } catch let failure as CloudFailure where failure.code == "NO_FRESH_PRACTICE" {
                // Keep the original options editable even if Tutor's own choice fails.
                issue = format == .automatic && request.isEmpty ? .unavailable : .options
            } catch is CancellationError {
            } catch {
                issue = .other(error.localizedDescription)
            }
        }
    }
}
