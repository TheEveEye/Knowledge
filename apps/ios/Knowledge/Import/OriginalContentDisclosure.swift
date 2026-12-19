import SwiftUI

struct OriginalContentDisclosure: View {
    let isEdited: Bool
    let original: String
    var qualifications: String = ""
    var title = "Original extracted wording"

    var body: some View {
        if isEdited {
            DisclosureGroup(title) {
                Text(original).textSelection(.enabled)
                if !qualifications.isEmpty {
                    Text(qualifications).textSelection(.enabled)
                }
            }
        }
    }
}
