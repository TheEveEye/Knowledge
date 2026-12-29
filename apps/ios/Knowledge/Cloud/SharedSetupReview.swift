import SwiftUI

extension CloudLibraryStore {
    /// Fetch the exact edition in the picker. Never use a preview to
    /// approve a passage, or borrow text from its own dependencies.
    func studyParts(of item: CloudJSON) async throws -> [CloudJSON] {
        guard let id = loadedSubjectID else { throw CancellationError() }
        let scope = CloudJSON.object([
            "items": .array([.object(["id": item.value("id"), "version": item.value("version")])]),
            "sourceIDs": item.value("sourceIDs"), "intent": .string("study")
        ])
        let value = try await client.json("/api/v1/subjects/\(id.uuidString)/materials/open", method: "POST", body: scope)
        try Task.checkCancellation()
        guard loadedSubjectID == id else { throw CancellationError() }
        return value.value("items").array.first?.value("parts").array.filter { !$0.value("context").flag } ?? []
    }
}

struct SharedSetupReview: View {
    let links: [CloudJSON]
    let draft: [CloudJSON]?
    @Binding var approved: Bool
    @Binding var expanded: Bool
    @Environment(CloudLibraryStore.self) private var library
    @State private var excerpts: [String] = []
    @State private var failure: String?

    var body: some View {
        Section {
            DisclosureGroup("Review text from an earlier task", isExpanded: $expanded) {
                if let failure {
                    Text(failure).foregroundStyle(.secondary)
                } else if excerpts.isEmpty {
                    ProgressView("Opening…")
                } else {
                    ForEach(excerpts.indices, id: \.self) { Text(excerpts[$0]).textSelection(.enabled) }
                    Toggle("Use this setup in this section", isOn: $approved)
                }
            }
        } header: {
            Text("Shared information")
        } footer: {
            if approved {
                Text("Saving lets Tutor use this text in lessons on this section. Only include the setup, without an answer or anyone’s work.")
            } else {
                Text("Check that the text gives the setup without an answer or anyone’s work. Leave it off to decide later.")
            }
        }
        .task(id: expanded) {
            guard expanded, excerpts.isEmpty else { return }
            failure = nil
            var text: [String] = []
            do {
                for link in links {
                    let choices = draft ?? library.subjectMaterials
                    guard let owner = choices.first(where: { $0.cloudID == link.text("targetID") }),
                          !ReviewReading.protectedTitle(owner) else { throw MissingText() }
                    let parts = draft == nil ? try await library.studyParts(of: owner) : owner.value("parts").array
                    for segment in link.value("segmentIDs").array {
                        guard let part = parts.first(where: { $0.value("segmentID") == segment && !$0.value("context").flag }),
                              !ReviewReading.hidden(part), part.text("correction").isEmpty else { throw MissingText() }
                        text.append(part.text("text"))
                    }
                }
                try Task.checkCancellation()
                guard !text.isEmpty else { throw MissingText() }
                excerpts = text
            } catch is MissingText {
                failure = "The earlier task changed. Check its links or choose another reading."
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }

    private struct MissingText: Error {}
}
