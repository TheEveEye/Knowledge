import SwiftUI

struct RecallActionButton: View {
    let title: String
    var systemImage: String? = nil
    var isBusy = false
    var busyTitle: String? = nil
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    func primaryAction() -> some View {
        foregroundStyle(.black)
            .buttonStyle(.glass(.regular.tint(.accentColor)))
    }

    var body: some View {
        if isBusy || !isEnabled {
            // Disabled tinted glass turns bright gray in dark mode. Keep the
            // same footprint as the active button with a quiet system fill.
            Button(action: action) {
                ActionProgressLabel(title: title, systemImage: systemImage, isBusy: isBusy, busyTitle: busyTitle)
                    .font(.body.weight(.medium))
                    .foregroundStyle(isBusy ? Color.primary : Color.secondary)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Color(uiColor: .tertiarySystemFill), in: Capsule())
            }
            .buttonStyle(InactiveRecallButtonStyle())
            .disabled(true)
        } else {
            Button(action: action) {
                ActionProgressLabel(title: title, systemImage: systemImage, isBusy: false)
                    .frame(maxWidth: .infinity, minHeight: 32)
            }
        }
    }
}

// The label already uses secondary colors. Avoid dimming it a second time.
private struct InactiveRecallButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
    }
}
