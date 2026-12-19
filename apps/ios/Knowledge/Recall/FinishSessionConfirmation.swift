import SwiftUI

struct FinishSessionConfirmation<Item>: ViewModifier {
    @Binding var selection: Item?
    var unavailable = false
    let finish: (Item) -> Void

    func body(content: Content) -> some View {
        content.alert("Finish this session?", isPresented: Binding(
            get: { selection != nil },
            set: { if !$0 { selection = nil } }
        ), presenting: selection) { item in
            Button("Finish session", role: unavailable ? .destructive : nil) { finish(item) }
            Button(unavailable ? "Cancel" : "Keep practising", role: .cancel) {}
        } message: { _ in
            if unavailable {
                Text("Finishing ends this session and keeps saved answers and completed results. Unfinished answers won’t be graded.")
            } else {
                Text("Completed results and any fully graded answer are kept. Unfinished answers won't be graded, and remaining targets can appear in future sessions.")
            }
        }
    }
}
