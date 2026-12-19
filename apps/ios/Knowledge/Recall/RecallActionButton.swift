import SwiftUI

struct RecallActionButton: View {
    let title: String
    var systemImage: String? = nil
    var isBusy = false
    var busyTitle: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ActionProgressLabel(title: title, systemImage: systemImage, isBusy: isBusy, busyTitle: busyTitle)
                .frame(maxWidth: .infinity, minHeight: 32)
        }
        .disabled(isBusy)
    }
}
