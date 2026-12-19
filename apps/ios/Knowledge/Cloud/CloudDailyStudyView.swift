import SwiftUI

struct CloudDailyStudyView: View {
    let study: CloudDailyStudy
    let open: (CloudDailyStudy.Session) -> Void
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var starting: CloudSubject?

    private func recommendation(_ counts: [CloudDailyStudy.Count]) -> CloudSubject? {
        let active = Set(study.sessions.filter { $0.topicID == nil }.map(\.subjectID))
        let eligible = counts.filter { !active.contains($0.subjectID) && $0.availableDue + $0.availableNew > 0 }
        let best = eligible.max { ($0.availableDue, $0.availableNew) < ($1.availableDue, $1.availableNew) }
        return library.subjects.first { $0.id == best?.subjectID }
    }

    var body: some View {
        let counts = library.subjects.compactMap { subject in study.subjects.first { $0.subjectID == subject.id } }
        let due = counts.reduce(0) { $0 + $1.due }
        let fresh = counts.reduce(0) { $0 + $1.new }
        if !counts.isEmpty || !study.sessions.isEmpty {
            Section("Today") {
                VStack(alignment: .leading, spacing: 16) {
                    if due + fresh > 0 {
                        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
                        layout {
                            metric(due, "Due for review", "clock", .orange)
                            metric(fresh, "New items", "sparkles", .blue)
                        }
                    } else {
                        Label("No reviews due", systemImage: "checkmark.circle.fill")
                            .foregroundStyle(.secondary, .green)
                        if let next = study.nextChangeAt.flatMap(CloudDates.date) {
                            Text("Next review \(next, style: .relative) from now").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if let subject = starting ?? recommendation(counts) {
                        Button { start(subject) } label: {
                            HStack {
                                if starting != nil { ProgressView() } else { Image(systemName: "play.fill") }
                                Text(starting == nil ? "Start studying · \(subject.name)" : "Starting · \(subject.name)")
                            }.frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(starting != nil)
                    }
                }.padding(.vertical, 6)
            }
        }
        if !study.sessions.isEmpty {
            Section("Continue studying") {
                ForEach(study.sessions) { session in
                    if let subject = library.subjects.first(where: { $0.id == session.subjectID }) {
                        Button { open(session) } label: {
                            Label {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(session.topicName.map { subject.name + " · " + $0 } ?? subject.name)
                                        .foregroundStyle(.primary)
                                    Text("\(session.voice ? "Voice Recall" : "Recall") · \(session.remaining == 1 ? "1 item left" : "\(session.remaining) items left")")
                                        .font(.subheadline).foregroundStyle(.secondary)
                                }
                            } icon: { Image(systemName: session.voice ? "waveform" : "play.circle.fill") }
                        }.disabled(starting != nil)
                    }
                }
            }
        }
    }

    private func metric(_ value: Int, _ title: LocalizedStringKey, _ symbol: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value, format: .number).font(.largeTitle.bold()).monospacedDigit()
            Label { Text(title) } icon: { Image(systemName: symbol).foregroundStyle(color) }
                .font(.subheadline).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

    private func start(_ subject: CloudSubject) {
        let key = "recall-start-" + subject.id.uuidString
        guard starting == nil, !library.busyActions.contains(key) else { return }
        starting = subject
        let previous = library.activeSubjectID
        library.perform(key) {
            defer { starting = nil }
            let result = try await library.mutate("/api/v1/subjects/\(subject.id.uuidString.lowercased())/recall/sessions",
                fields: ["selection": library.selection(for: "assessment").json, "topicID": .null])
            let session = result.value("session")
            guard library.activeSubjectID == previous else { return }
            guard !session.value("finished").flag else {
                library.message = "No items are available to study in \(subject.name) right now."
                return
            }
            open(.init(id: session.text("id"), subjectID: subject.id, topicID: nil, topicName: nil, voice: false,
                       remaining: session.value("state").value("queue").array.count))
        }
    }
}
