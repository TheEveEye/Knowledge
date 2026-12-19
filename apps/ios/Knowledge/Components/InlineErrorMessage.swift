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
