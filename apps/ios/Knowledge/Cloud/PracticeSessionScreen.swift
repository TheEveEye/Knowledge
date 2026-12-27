import SwiftUI

struct PracticeSessionScreen: View {
    let sessionID: UUID
    var close: (() -> Void)?
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var controller: PracticeController?
    @State private var review: UUID?
    @State private var sheet: PracticeSheet?

    private func leave() {
        if let close { close() } else { dismiss() }
    }

    var body: some View {
        Group {
            if let controller, let task = controller.session {
                PracticeTaskView(model: controller, task: task, sheet: $sheet, review: $review, leave: leave)
            } else if let error = controller?.error, controller?.loading == false {
                ContentUnavailableView {
                    Label("Couldn’t open Practice", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { Task { await controller?.load() } }
                }
            } else {
                ProgressView("Opening practice…")
            }
        }
        .navigationTitle("Practice")
        .navigationSubtitle(library.activeSubject?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $review) { id in
            CloudRecallSessionScreen(sessionID: id.uuidString.lowercased(), backToPractice: { review = nil })
        }
        .sheet(item: $sheet) { kind in
            if let controller {
                NavigationStack {
                    switch kind {
                    case .help, .explain, .question:
                        PracticeTutorSheet(model: controller, mode: kind == .help ? .hint : kind == .question ? .reconsider : .explain)
                    case .evidence:
                        PracticeEvidenceView(model: controller)
                    case .variant:
                        PracticeVariantView(preparation: controller.preparation, prepare: controller.prepareVariation)
                    }
                }
                .presentationDetents(detents(for: kind, model: controller))
                .presentationDragIndicator(.visible)
                .interactiveDismissDisabled(controller.busy)
            }
        }
        .task(id: library.isForeground && library.ready && review == nil) {
            guard library.isForeground, library.ready, review == nil else { return }
            if controller == nil { controller = .init(id: sessionID, library: library) }
            await controller?.load()
        }
        .onChange(of: library.isForeground) { _, active in
            if !active { controller?.preserveEdits() }
        }
        .onDisappear { controller?.saveIfNeeded() }
    }

    private func detents(for sheet: PracticeSheet, model: PracticeController) -> Set<PresentationDetent> {
        guard typeSize < .xxLarge else { return [.large] }
        switch sheet {
        case .help:
            // Keep the composer in reach below the draft, even when a
            // passage, multi-part answer or previous hint wraps over lines.
            guard let task = model.session, task.hints.isEmpty, task.workspace.fields.count <= 2,
                  !task.workspace.fields.contains(where: { [.passage, .order, .select, .text].contains($0.kind) })
            else { return [.large] }
            return [.medium, .large]
        case .variant: return [.medium, .large]
        case .question, .explain, .evidence: return [.large]
        }
    }
}

private enum PracticeSheet: String, Identifiable {
    case help, explain, evidence, question, variant
    var id: String { rawValue }
}

private struct PracticeTaskView: View {
    let model: PracticeController
    let task: PracticeSession
    @Binding var sheet: PracticeSheet?
    @Binding var review: UUID?
    let leave: () -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var editing: Int?
    @Environment(\.verticalSizeClass) private var height
    @State private var expanded = false
    @State private var tutorExpanded = false
    private var compactEditing: Bool { editing != nil && height == .compact }

    private var draft: Binding<PracticeDraft> {
        Binding(get: {
            model.session?.id == task.id ? model.draft : task.draft
        }, set: { values in
            guard model.session?.id == task.id else { return }
            model.update(values)
        })
    }

    var body: some View {
        ScrollViewReader { reader in
            List {
                if task.stale {
                    Section {
                        Label("The material changed. This copy is read-only.", systemImage: "doc.badge.clock")
                    }
                }
                if let conflict = model.conflict {
                    Section("Draft on this phone") {
                        PracticeAnswers(workspace: task.workspace, draft: conflict)
                        if task.editable {
                            Button("Use this draft") { model.chooseCopy(local: true) }
                        }
                        Button("Keep the saved version") { model.chooseCopy(local: false) }
                    }
                }
                if task.status == .checked {
                    PracticeFeedback(task: task) { sheet = .evidence }
                        .id("feedback")
                } else {
                    Section {
                        PracticePrompt(workspace: task.workspace, draft: draft, editable: task.editable,
                                       reviewFunctions: task.status == .explained)
                            .disabled(model.busy || model.conflict != nil)
                    } header: {
                        Text(topic)
                    }
                    .id("prompt")
                }
                if task.status == .explained, let answer = task.hints.last {
                    Section("Tutor’s solution") {
                        Text(answer.message)
                        Button("View evidence", systemImage: "doc.text.magnifyingglass") { sheet = .evidence }
                    }
                }
                PracticeInputs(workspace: task.workspace, draft: draft, editing: $editing, editable: task.editable,
                               revising: !task.responses.isEmpty)
                    .disabled(model.busy || model.conflict != nil)
                if let hint = task.hints.last, task.editable {
                    Section("Tutor’s hint") { Text(hint.message).padding(.vertical, 4) }
                }
                if task.status == .checked {
                    Section {
                        DisclosureGroup("Original question", isExpanded: $expanded) {
                            PracticePrompt(workspace: task.workspace, draft: draft, editable: false, reviewFunctions: true)
                        }
                    }
                }
                if task.status == .pending && model.action != .submit {
                    Section { Label("Your answer is saved and waiting for a check.", systemImage: "clock") }
                }
                if task.status == .skipped { Section { Text("Skipped") } }
                if !task.stale && (task.status == .checked || task.status == .explained) {
                    Section {
                        followUp
                            .foregroundStyle(Color(uiColor: .label))
                            .disabled(model.busy || model.conflict != nil)
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            // Keep the focused row clear of the action bar when the keyboard
            // opens or a multiline answer grows. A manual scroll keeps its place.
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentSize.height + geometry.contentInsets.bottom - geometry.containerSize.height
            } action: { _, _ in
                if let editing { reader.scrollTo(editing, anchor: .bottom) }
            }
            .simultaneousGesture(TapGesture().onEnded { tutorExpanded = false }, isEnabled: tutorExpanded)
            .onScrollPhaseChange { _, phase in
                if phase == .interacting { tutorExpanded = false }
            }
            .onChange(of: task.status) { _, status in
                guard status != .pending else { return }
                let location = status == .checked ? "feedback" : "prompt"
                withAnimation(reduceMotion ? nil : .default) { reader.scrollTo(location, anchor: .top) }
            }
            .onChange(of: task.responses.last?.checks.count) { old, count in
                if task.status == .checked, let old, let count, count > old {
                    reader.scrollTo("feedback", anchor: .top)
                }
            }
        }
        .onChange(of: task.id) { tutorExpanded = false }
        .onChange(of: sheet) { if sheet != nil { tutorExpanded = false } }
        .onChange(of: model.busy) { if model.busy { tutorExpanded = false } }
        .onDisappear { tutorExpanded = false }
        .toolbar {
            if offersRetry {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: leave)
                        .disabled(model.busy || model.conflict != nil)
                }
            }
            if compactEditing {
                ToolbarItemGroup(placement: .primaryAction) {
                    if task.editable, let error = model.saveError { syncButton(error) }
                    Button("Dismiss keyboard", systemImage: "keyboard.chevron.compact.down") { editing = nil }
                }
            } else {
                ToolbarItem(placement: .primaryAction) {
                    if model.action == .plan || model.action == .unplan { PracticeProgress("Saving…") }
                    else { menu }
                }
            }
        }
        .safeAreaBar(edge: .bottom, spacing: 0) {
            if !compactEditing { actionBar }
        }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
    }

    private func syncButton(_ error: String) -> some View {
        Button { model.saveIfNeeded() } label: {
            ActionProgressLabel(title: model.syncingDraft ? "Syncing draft…" : "Sync draft",
                                systemImage: "exclamationmark.icloud", isBusy: model.syncingDraft)
                .foregroundStyle(Color(uiColor: .label))
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .accessibilityHint(error)
        .disabled(model.syncingDraft || model.busy || model.conflict != nil)
    }

    private var actionBar: some View {
        VStack(spacing: 8) {
            if task.editable, let error = model.saveError, sheet == nil {
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout())
                layout {
                    if editing == nil { InlineErrorMessage(message: model.error ?? error).lineLimit(typeSize.isAccessibilitySize ? 2 : 4) }
                    syncButton(error).layoutPriority(1)
                }
            } else if let error = model.error, sheet == nil {
                InlineErrorMessage(message: error).lineLimit(4)
            }
            PracticeActionRow(expanded: $tutorExpanded,
                              showsTutor: tutorSheet != nil && (editing == nil || typeSize < .xxLarge)) {
                editing = nil
                sheet = tutorSheet
            } primary: {
                HStack(spacing: 10) {
                    actions
                    if editing != nil {
                        Button("Dismiss keyboard", systemImage: "keyboard.chevron.compact.down") { editing = nil }
                            .labelStyle(.iconOnly)
                            .buttonStyle(.glass)
                            .controlSize(.large)
                            .foregroundStyle(Color(uiColor: .label))
                            .fixedSize()
                    }
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .frame(maxWidth: 650)
        .disabled(model.busy || model.conflict != nil)
    }

    private var topic: String {
        if let id = task.conceptID, let concept = library.conceptIndex.byID[id] { return concept.concept.title }
        if let id = task.topicID, let name = library.conceptIndex.hierarchy.topics.first(where: { $0.id == id })?.name { return name }
        return "Question"
    }

    private var menu: some View {
        Menu("Options", systemImage: "ellipsis") {
            if task.editable || task.status == .pending {
                Button("Leave for later", systemImage: "clock") {
                    Task { if await model.perform(.leave) { leave() } }
                }
            }
            if task.editable {
                Button("Skip", systemImage: "forward.end") {
                    Task { if await model.perform(.skip) { leave() } }
                }
            }
            if task.status == .checked || task.status == .explained {
                Button("View evidence", systemImage: "doc.text.magnifyingglass") { sheet = .evidence }
                if task.canExplain {
                    Button("Explain this feedback", systemImage: StudyTool.tutor.icon) { sheet = .explain }
                }
                if task.canQuestion {
                    Button("Question this feedback", systemImage: "questionmark.bubble") { sheet = .question }
                }
            }
            if task.revisit != nil {
                Button("Remove from plan", systemImage: "calendar.badge.minus") { Task { await model.perform(.unplan) } }
            } else if task.status == .checked && !task.stale {
                Button("Practice again in a day", systemImage: "calendar.badge.plus") { Task { await model.perform(.plan) } }
            }
            if !task.stale && task.status != .pending {
                Button("Create a variation", systemImage: "slider.horizontal.3") { sheet = .variant }
            }
        }
        .disabled(model.busy || model.conflict != nil)
    }

    private var offersRetry: Bool {
        task.check?.correct == false && task.canRevise
    }

    private var tutorSheet: PracticeSheet? {
        if task.editable && task.hints.count < 12 { return .help }
        return task.canExplain ? .explain : nil
    }

    @ViewBuilder private var followUp: some View {
        if task.review || (task.recallID != nil && !task.recallFinished) {
            Button {
                Task {
                    if let id = task.recallID { review = id }
                    else if await model.perform(.recall) { review = model.session?.recallID }
                }
            } label: {
                if model.action == .recall { PracticeProgress("Opening Recall…") }
                else { Label(task.recallID == nil ? "Recall · 1 due" : "Continue Recall", systemImage: StudyTool.recall.icon) }
            }
        } else if let gap = task.tutorGap {
            NavigationLink {
                TutorStartView(subjectID: task.subjectID,
                               gapID: .init(objectiveID: task.objectiveID, criterionID: gap.criterionID),
                               sourceIDs: gap.sourceIDs)
            } label: { Label("Work through it with Tutor", systemImage: StudyTool.tutor.icon) }
        } else if !offersRetry && (task.status == .explained || task.responses.last?.helped.isEmpty == false
                    || task.responses.count > 1 || task.check?.correct == false) {
            Button {
                Task { await model.perform(.another) }
            } label: {
                if model.action == .another { PracticeProgress(model.preparation.status) }
                else { Label("Try a new example", systemImage: "arrow.triangle.2.circlepath") }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        if task.stale || task.status == .skipped {
            PracticePrimary("Done", action: leave)
        } else if task.status == .pending {
            PracticePrimary("Retry check", busy: model.action == .submit ? "Checking…" : nil) {
                Task { await model.perform(.submit) }
            }
        } else if task.editable {
            let busy = switch model.action {
            case .submit: "Checking…"
            case .leave: "Saving…"
            case .skip: "Skipping…"
            default: String?.none
            }
            PracticePrimary(task.workspace.checkTitle, compactTitle: "Check", busy: busy,
                            disabled: !task.workspace.ready(model.draft)) {
                editing = nil
                Task { await model.perform(.submit) }
            }
        } else if offersRetry {
            PracticePrimary(task.retryTitle, compactTitle: "Retry", icon: "arrow.counterclockwise",
                            busy: model.action == .retry ? "Opening…" : nil) {
                Task { await model.perform(.retry) }
            }
        } else {
            PracticePrimary("Done", action: leave)
        }
    }
}

private struct PracticeFeedback: View {
    let task: PracticeSession
    let evidence: () -> Void

    private var title: String {
        if task.check?.unresolved == true { return "One point is still open" }
        if task.check?.correct != true {
            let findings = task.check?.findings ?? []
            if findings.filter({ $0.result != "met" }).count == 1,
               let i = findings.firstIndex(where: { $0.result != "met" }),
               task.workspace.fields.indices.contains(i), task.workspace.fields[i].label.count < 24 {
                return "Check \(task.workspace.fields[i].label)"
            }
            return "One step to revisit"
        }
        if task.responses.count > 1 { return "Solved on retry" }
        if task.responses.last?.helped.isEmpty == false { return "Solved with a hint" }
        if task.workspace.fields.contains(where: { $0.kind == .passage }) { return "Your reading" }
        return "Solved on your own"
    }

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 9) {
                Label(title, systemImage: task.check?.correct == true ? "checkmark.circle.fill" : "arrow.counterclockwise.circle")
                    .font(.headline)
                    .symbolRenderingMode(.hierarchical)
                if let check = task.check { Text(check.feedback) }
                if !task.stale, let at = task.revisit?.at, let date = CloudDates.date(at) {
                    Label("Practice again \(date.formatted(date: .abbreviated, time: .shortened))", systemImage: "calendar")
                        .font(.subheadline)
                }
                if let comparison = task.comparison {
                    if let fields = comparison.fields, fields.count < task.workspace.fields.count, !fields.isEmpty {
                        Text(fields.formatted(.list(type: .and))).font(.subheadline.weight(.semibold))
                    }
                    Text(comparison.text).font(.subheadline).foregroundStyle(.secondary)
                }
                if let helped = task.responses.last?.helped, !helped.isEmpty && helped.count < task.workspace.fields.count {
                    let labels = task.workspace.fields.indices.filter { helped.contains($0) }.map { task.workspace.fields[$0].label }
                    Text("Tutor helped with \(labels.formatted(.list(type: .and))).")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 5)
            Button("View evidence", systemImage: "doc.text.magnifyingglass", action: evidence)
                .foregroundStyle(Color(uiColor: .label))
        }
    }
}

struct PracticeAnswers: View {
    let workspace: PracticeWorkspace
    let draft: PracticeDraft
    var body: some View {
        ForEach(workspace.fields.indices, id: \.self) { i in
            if draft.indices.contains(i) { PracticeAnswerRow(field: workspace.fields[i], values: draft[i], figure: workspace.figure) }
        }
    }
}

// Keep the label attached to the cap, including when a tap reverses the animation.
private struct PracticeTutorLabel: View, Animatable {
    var progress: Double
    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Text("Ask Tutor")
            .padding(.leading, 8)
            .opacity(max(0, min(1, (progress - 0.9) * 10)))
    }
}

private struct PracticeActionRow<Primary: View>: View {
    @Binding var expanded: Bool
    let showsTutor: Bool
    let openTutor: () -> Void
    @ViewBuilder let primary: () -> Primary
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Keep the cap under the same finger for the second tap.
        let stack = typeSize >= .xxLarge
        let layout = stack ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
        GlassEffectContainer(spacing: 6) {
            layout {
                if showsTutor {
                    Button {
                        if expanded {
                            expanded = false
                            openTutor()
                        } else {
                            expanded = true
                        }
                    } label: {
                        HStack(spacing: 0) {
                            Image(systemName: StudyTool.tutor.icon)
                            PracticeTutorLabel(progress: expanded ? 1 : 0)
                                .fixedSize(horizontal: !stack, vertical: true)
                                .frame(width: expanded ? nil : 0, height: expanded ? nil : 0, alignment: .leading)
                                .clipped()
                        }
                        .font(.headline)
                        .foregroundStyle(Color(uiColor: .label))
                        .frame(minHeight: 28)
                        .fixedSize(horizontal: !stack, vertical: true)
                    }
                    .accessibilityLabel(expanded ? "Ask Tutor" : "Expand Ask Tutor")
                    .accessibilityHint(expanded ? "Opens Tutor with your work" : "Reveals the Ask Tutor button")
                    .buttonStyle(.glass)
                    .controlSize(.large)
                    .layoutPriority(1)
                }
                primary()
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.32), value: expanded)
    }
}

struct PracticePrimary: View {
    private let title: String
    private let compactTitle: String?
    private let busy: String?
    private let disabled: Bool
    private let icon: String
    private let action: () -> Void

    init(_ title: String, compactTitle: String? = nil, icon: String = "checkmark", busy: String? = nil, disabled: Bool = false,
         action: @escaping () -> Void) {
        self.title = title
        self.compactTitle = compactTitle
        self.busy = busy
        self.icon = icon
        self.disabled = disabled
        self.action = action
    }

    var body: some View {
        if let busy {
            PracticeProgress(busy)
                .font(.headline)
                .foregroundStyle(Color(uiColor: .label))
                .frame(maxWidth: .infinity, minHeight: 56)
        } else {
            Button(action: action) {
                ViewThatFits(in: .horizontal) {
                    Label(title, systemImage: icon).fixedSize()
                    if compactTitle != nil { Text(title).fixedSize() }
                    Text(compactTitle ?? title).fixedSize(horizontal: false, vertical: true)
                }
                .font(.headline)
                .foregroundStyle(disabled ? Color.secondary : Color(uiColor: .darkText))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 3)
            }
            .accessibilityLabel(title)
            .buttonStyle(.glassProminent)
            .controlSize(.large)
            .disabled(disabled)
        }
    }
}

struct PracticeProgress: View {
    private let title: String
    init(_ title: String) { self.title = title }
    var body: some View {
        HStack(spacing: 8) { ProgressView().controlSize(.small); Text(title) }
            .accessibilityElement(children: .combine)
    }
}
