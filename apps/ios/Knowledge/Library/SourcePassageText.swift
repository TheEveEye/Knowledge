import SwiftUI

/// Emphasize only the cited words. With no exact match, leave the original
/// intact instead of guessing at a location in a different transcription.
struct SourcePassageText: View {
    let text: String
    let quote: String
    var match = ""

    private var content: AttributedString {
        var value = AttributedString(text)
        if !quote.isEmpty, quote != text, let range = value.range(of: quote) {
            value[range].inlinePresentationIntent = .stronglyEmphasized
        }
        if !match.isEmpty, let range = value.range(of: match) {
            value[range].inlinePresentationIntent = .stronglyEmphasized
        }
        return value
    }

    var body: some View {
        Text(content).textSelection(.enabled)
    }
}
