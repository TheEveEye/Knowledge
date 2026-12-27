import SwiftUI

struct ReconnectView: View {
    let message: String
    let isConnecting: Bool
    let retry: () -> Void
    var switchAccount: (() -> Void)? = nil

    var body: some View {
        ContentUnavailableView {
            Label("Reconnect to Knowledge", systemImage: "wifi.exclamationmark")
        } description: {
            Text(message)
        } actions: {
            Button(action: retry) {
                ActionProgressLabel(title: "Try again", isBusy: isConnecting, busyTitle: "Connecting…")
                    .foregroundStyle(Color(uiColor: isConnecting ? .label : .darkText))
            }
            .buttonStyle(.borderedProminent)
            .disabled(isConnecting)
            if let switchAccount {
                Button("Sign in with another account", action: switchAccount)
                    .disabled(isConnecting)
            }
        }
    }
}
