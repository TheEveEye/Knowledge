import SwiftUI

struct ActionProgressLabel: View {
    enum Style {
        case inline
        case toolbar
        case status
    }

    let title: String
    var systemImage: String? = nil
    let isBusy: Bool
    var busyTitle: String? = nil
    var style: Style = .inline

    var body: some View {
        if style == .status {
            HStack(spacing: 8) {
                Text(title)
                if isBusy {
                    ProgressView().controlSize(.small).accessibilityHidden(true)
                }
            }
        } else if isBusy && style == .toolbar {
            ProgressView().accessibilityLabel(title)
        } else if let systemImage {
            Label {
                Text(isBusy ? busyTitle ?? title : title)
            } icon: {
                if isBusy {
                    ProgressView()
                } else {
                    Image(systemName: systemImage)
                }
            }
        } else if isBusy {
            HStack {
                ProgressView()
                Text(busyTitle ?? title)
            }
        } else {
            Text(title)
        }
    }
}
