import SwiftUI

struct ModelPicker: View {
    let title: String
    @Binding var selection: String
    var isSaving = false
    @Environment(CloudLibraryStore.self) private var library

    var body: some View {
        Picker(selection: $selection) {
            if !library.models.contains(where: { $0.text("id") == selection }) {
                Text(selection == "gpt-6.1-terra" ? "GPT-6.1 Terra" : selection).tag(selection)
            }
            ForEach(library.models, id: \.cloudID) { model in
                Text(model.text("name")).tag(model.text("id"))
            }
        } label: {
            ActionProgressLabel(title: title, isBusy: isSaving)
        }
    }
}
