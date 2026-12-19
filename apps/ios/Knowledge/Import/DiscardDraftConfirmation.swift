import SwiftUI

struct DiscardDraftConfirmation: ViewModifier {
    @Binding var isPresented: Bool
    let onDiscard: () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog("Discard this draft?", isPresented: $isPresented, titleVisibility: .visible) {
            Button("Discard Draft", role: .destructive, action: onDiscard)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This stops active processing and deletes the draft, its progress, and any unused source. This can’t be undone.")
        }
    }
}
