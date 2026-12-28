import SwiftUI

/// The iPad keeps one path across window sizes. A subject owns the study
/// launchers, so a session never has a second navigation surface beside it.
struct PadLibraryView: View {
    private enum Destination: Hashable {
        case subject(UUID)
        case draft(String, subjectID: UUID)
    }

    @Binding var newSubject: Bool
    @Binding var account: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var path = NavigationPath()
    @State private var panel: LibraryPanel?
    @State private var search = ""
    @ScaledMetric(relativeTo: .title2) private var columnWidth: CGFloat = 294
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if !library.subjects.isEmpty {
                    subjectGrid
                    Section {
                        NavigationLink(value: StudyRoute.sessions) {
                            Label("All sessions", systemImage: "clock.arrow.circlepath")
                        }
                    }
                    drafts
                }
            }
            .listStyle(.insetGrouped)
            .overlay {
                if library.subjects.isEmpty {
                    ContentUnavailableView {
                        Label("No subjects", systemImage: "books.vertical")
                    } actions: {
                        LibraryEmptyAction(title: "Create a subject", systemImage: "plus") { newSubject = true }
                    }
                }
            }
            .navigationTitle("Subjects")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Account", systemImage: "person.crop.circle") { account = true }
                }
                if !library.subjects.isEmpty {
                    ToolbarItem(placement: .primaryAction) {
                        Button("New subject", systemImage: "plus") { newSubject = true }
                    }
                }
            }
            .refreshable { await library.refreshLibrary() }
            .navigationDestination(for: Destination.self) { target in
                switch target {
                case .subject(let id):
                    CloudSubjectView(subjectID: id, search: $search, libraryPath: $path)
                case .draft(let id, let subjectID):
                    Group {
                        if library.activeSubjectID == subjectID {
                            CloudImportReviewView(importID: id)
                        } else {
                            ProgressView("Loading your draft…")
                        }
                    }
                    .onAppear {
                        if library.activeSubjectID != subjectID {
                            library.select(subjectID, loadSnapshot: false)
                        }
                    }
                }
            }
            .navigationDestination(for: StudyRoute.self) { StudyDestinationView(route: $0) }
        }
        .environment(\.libraryPanel, $panel)
        // The inspector must wrap the stack. Installing it inside a pushed
        // destination can replace the visible stack when a panel appears.
        .inspector(isPresented: Binding(
            get: { panel != nil },
            set: { if !$0 { closePanel() } }
        )) {
            panel?.view
                .inspectorColumnWidth(min: 320, ideal: 400, max: 520)
                .cloudConnectionGate()
        }
        .onChange(of: path.count) { closePanel() }
        .onChange(of: path.isEmpty) { _, atRoot in
            if atRoot {
                search = ""
                if library.activeSubjectID != nil { library.select(nil) }
            }
        }
        .onChange(of: library.activeSubjectID) { old, id in
            // Creation sets the ID before the first snapshot arrives.
            if let id, path.isEmpty {
                path.append(Destination.subject(id))
            } else if id == nil, old != nil, !path.isEmpty {
                // A deleted subject can disappear in a background refresh.
                path = NavigationPath()
            }
        }
    }

    private func closePanel() {
        panel?.isPresented.wrappedValue = false
        panel = nil
    }

    private var subjectGrid: some View {
        let singleColumn = typeSize.isAccessibilitySize
        let size: GridItem.Size = singleColumn ? .flexible() : .adaptive(minimum: columnWidth)
        return LazyVGrid(columns: [GridItem(size, spacing: 16, alignment: .top)], spacing: 16) {
            ForEach(library.subjects) { subject in
                let due = library.study?.subjects.first { $0.subjectID == subject.id }?.due ?? 0
                // Keep a lone button's accessibility frame inside its grid cell.
                VStack {
                    Button {
                        path.append(Destination.subject(subject.id))
                        library.select(subject.id)
                    } label: {
                        GroupBox {
                            VStack(alignment: .leading, spacing: 28) {
                                HStack {
                                    Image(systemName: "book.closed.fill")
                                        .font(.title)
                                        .foregroundStyle(.tint)
                                        .accessibilityHidden(true)
                                    Spacer()
                                    if due > 0 {
                                        Text("\(due) due").font(.subheadline).foregroundStyle(.secondary)
                                    }
                                }
                                Text(subject.name)
                                    .font(.title2.weight(.semibold))
                                    .foregroundStyle(.primary)
                                    .multilineTextAlignment(.leading)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(6)
                        }
                        .backgroundStyle(Color(uiColor: .secondarySystemGroupedBackground))
                        .clipShape(.rect(cornerRadius: 26))
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(subject.name)
                    .accessibilityIdentifier("subject.\(subject.id)")
                    .accessibilityValue(due > 0 ? "\(due) due for recall" : "")
                }
                .accessibilityElement(children: .contain)
            }
        }
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }

    @ViewBuilder private var drafts: some View {
        if !library.allDrafts.isEmpty {
            Section("Draft imports") {
                ForEach(library.allDrafts, id: \.cloudID) { draft in
                    if let subjectID = UUID(uuidString: draft.text("subjectID")),
                       let id = UUID(uuidString: draft.text("id")) {
                        NavigationLink(value: Destination.draft(id.uuidString.lowercased(), subjectID: subjectID)) {
                            CloudImportLabel(draft: draft)
                        }
                        .cloudDraftDiscard(draft)
                    }
                }
            }
        }
    }
}

// Each destination owns its selection and drafts. The window owns only
// the visible inspector, which can contain one of several independent views.
private struct LibraryPanel {
    let owner: UUID
    let view: AnyView
    let isPresented: Binding<Bool>
}

private extension EnvironmentValues {
    @Entry var libraryPanel: Binding<LibraryPanel?>?
}

private struct LibraryPanelSource<ID: Equatable, Panel: View>: ViewModifier {
    @Environment(\.libraryPanel) private var host
    @State private var owner = UUID()
    let selection: ID?
    @Binding var isPresented: Bool
    @ViewBuilder let panel: () -> Panel

    func body(content: Content) -> some View {
        content
            .onChange(of: selection, initial: true) {
                if selection != nil {
                    host?.wrappedValue = LibraryPanel(owner: owner, view: AnyView(panel()), isPresented: $isPresented)
                } else if host?.wrappedValue?.owner == owner {
                    host?.wrappedValue = nil
                }
            }
            .onDisappear {
                if host?.wrappedValue?.owner == owner {
                    isPresented = false
                    host?.wrappedValue = nil
                }
            }
    }
}

extension View {
    func libraryInspector<ID: Equatable, Panel: View>(selection: ID?, isPresented: Binding<Bool>,
                                                       @ViewBuilder content: @escaping () -> Panel) -> some View {
        modifier(LibraryPanelSource(selection: selection, isPresented: isPresented, panel: content))
    }
}
