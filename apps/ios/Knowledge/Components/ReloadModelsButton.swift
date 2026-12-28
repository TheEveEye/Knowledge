import SwiftUI

struct ReloadModelsButton: View {
    let isLoading: Bool
    let reload: @MainActor () async -> Void

    var body: some View {
        Button {
            Task { await reload() }
        } label: {
            ActionProgressLabel(title: "Reload models", systemImage: "arrow.clockwise", isBusy: isLoading, busyTitle: "Loading your models…")
        }
        .disabled(isLoading)
    }
}
