import SwiftUI

struct InlineErrorMessage: View {
    let message: String

    var body: some View {
        Text(message)
            .font(.callout)
            .foregroundStyle(.red)
            .accessibilityLabel("Error, \(message)")
    }
}

struct InlineLoadFailure: View {
    let message: String
    let retry: () async -> Void
    @State private var retrying = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            InlineErrorMessage(message: message)
            Button { retrying = true } label: {
                ActionProgressLabel(title: "Try again", systemImage: "arrow.clockwise", isBusy: retrying, busyTitle: "Retrying…")
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .foregroundStyle(Color(uiColor: .label))
            .disabled(retrying)
        }
        .task(id: retrying) {
            guard retrying else { return }
            await retry()
            retrying = false
        }
    }
}
