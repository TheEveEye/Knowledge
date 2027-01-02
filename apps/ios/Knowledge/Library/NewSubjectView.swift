import SwiftUI

private struct PreparedCourse: Identifiable {
    let id: String
    let title: String
    let unit: Int
    let unitTitle: String
    let topicCount: Int

    static let courses = [
        PreparedCourse(id: "ap-psychology", title: "AP Psychology", unit: 3, unitTitle: "Development and Learning", topicCount: 9),
        PreparedCourse(id: "ap-physics-2", title: "AP Physics 2", unit: 9, unitTitle: "Thermodynamics", topicCount: 6),
    ]

    func suggestedName(among names: Set<String>) -> String {
        if !names.contains(title.lowercased()) { return title }
        let base = "\(title) · Unit \(unit)"
        var candidate = base
        var suffix = 2
        while names.contains(candidate.lowercased()) {
            candidate = "\(base) (\(suffix))"
            suffix += 1
        }
        return candidate
    }
}

struct NewSubjectView: View {
    @Environment(CloudLibraryStore.self) private var library: CloudLibraryStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var courseID: String?
    @State private var suggestedName = ""
    @State private var error: String?
    @State private var creating = false
    @FocusState private var nameFocused: Bool
    var body: some View {
        NavigationStack {
            Form {
                Section("Start with a course") {
                    ForEach(PreparedCourse.courses) { course in
                        let selected = courseID == course.id
                        Button {
                            select(selected ? nil : course)
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(course.title).font(.headline)
                                    Text("Unit \(course.unit) · \(course.unitTitle)")
                                    Text("All \(course.topicCount) topics with interactive Tutor lessons")
                                        .font(.subheadline).foregroundStyle(.secondary)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                Spacer()
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(Color.accentColor)
                                    .accessibilityHidden(true)
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                Section {
                    TextField("Subject name", text: $name)
                        .accessibilityLabel("Subject name")
                        .autocorrectionDisabled()
                        .focused($nameFocused)
                }
                if let error { InlineErrorMessage(message: error) }
            }
            .disabled(creating)
            .navigationTitle("New subject")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(creating) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action: create) { ActionProgressLabel(title: "Create", isBusy: creating, style: .toolbar) }.accessibilityLabel("Create subject").disabled(creating || name.trimmed.isEmpty)
                }
            }
        }
        .onChange(of: library.ready) { _, ready in if !ready { nameFocused = false } }
        .interactiveDismissDisabled(creating)
    }

    private func select(_ course: PreparedCourse?) {
        nameFocused = false
        error = nil
        courseID = course?.id
        if name.trimmed.isEmpty || name == suggestedName {
            suggestedName = course?.suggestedName(among: Set(library.subjects.map { $0.name.lowercased() })) ?? ""
            name = suggestedName
        }
    }

    private func create() {
        guard !creating else { return }
        creating = true
        error = nil
        let input = name
        let course = courseID
        Task {
            defer { creating = false }
            do { try await library.createSubject(input, course: course); library.scheduleRefresh(); dismiss() }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
}
