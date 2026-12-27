import CoreText
import Foundation
import SwiftUI

// An immutable set of rendered expressions belongs to the actual paper,
// not the video renderer. A frame may be created without any SwiftUI tasks
// running, or while the user is changing the same board at high frequency.
struct TutorBoardMath: Equatable {
    struct Request: Equatable {
        let fields: [String]
        let font: Font.Resolved
        let scale: CGFloat
    }

    let request: Request
    let images: [String: RenderedEquation]

    static func == (lhs: Self, rhs: Self) -> Bool {
        // A placeholder and a completed page have the same request.
        lhs.request == rhs.request && lhs.images.keys == rhs.images.keys
    }

    @MainActor static func prepare(_ request: Request, reusing old: Self?) async -> Self? {
        var result = [String: RenderedEquation]()
        let reuse = old?.request.font == request.font && old?.request.scale == request.scale
        let height = CTFontGetXHeight(request.font.ctFont)
        var seen = Set<String>()
        var pixels: CGFloat = 0
        for field in request.fields {
            for formula in MathDocument(field).allEquations.sorted() where seen.insert(formula).inserted {
                guard !Task.isCancelled else { return nil }
                if seen.count > 60 || pixels >= 5_000_000 { return Self(request: request, images: result) }
                if reuse, let existing = old?.images[formula] {
                    result[formula] = existing
                } else {
                    result[formula] = await RenderedEquation.make(formula, xHeight: height, scale: request.scale, board: true)
                }
                if let image = result[formula] {
                    pixels += image.width * image.height * request.scale * request.scale
                }
            }
        }
        return Self(request: request, images: result)
    }
}

extension EnvironmentValues {
    @Entry var boardMath: TutorBoardMath? = nil
    @Entry var renderingBoardVideo = false
}

enum FormulaSpeech {
    // Keep unfamiliar symbols intact when there is no useful expansion.
    nonisolated static func readable(_ value: String) -> String {
        guard value.contains("\\") || value.contains("$") || value.contains("^") else { return value }
        var text = value
        for (marker, replacement) in [("\\(", ""), ("\\)", ""), ("\\[", ""), ("\\]", ""), ("\\ ", " "),
            ("\\,", " "), ("\\;", " "), ("\\!", ""), ("\\qquad", " "), ("\\quad", " "),
            ("\\neq ", " is not equal to "), ("\\ne ", " is not equal to "),
            ("\\times", " times "), ("\\cdot", " times "), ("\\to ", " approaches "),
            ("\\rightarrow", " yields "), ("\\pm", " plus or minus "), ("\\infty", " infinity ")] {
            if marker.last?.isLetter == true {
                let command = NSRegularExpression.escapedPattern(for: marker) + "(?![A-Za-z])"
                text = text.replacingOccurrences(of: command, with: replacement, options: .regularExpression)
            } else {
                text = text.replacing(marker, with: replacement)
            }
        }
        if text.hasPrefix("$") && text.hasSuffix("$") { text = text.trimmingCharacters(in: CharacterSet(charactersIn: "$")) }
        for (pattern, replacement) in [(#"\\(?:mathrm|text|ce)\{([^{}]+)\}"#, "$1"),
            (#"\\lim_\{([^{}]+)\}"#, "limit as $1 of "),
            (#"\^(?:\{([^{}]+)\}|([+-]?\d+|\w))"#, " to the power $1$2 "),
            (#"_(?:\{([^{}]+)\}|(\w))"#, " subscript $1$2 "),
            (#"\\sqrt\{([^{}]+)\}"#, "square root of $1"),
            (#"\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}"#, "fraction $1 over $2 end fraction")] {
            text = text.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        return text.replacingOccurrences(of: #"\\(?:mathrm|text|ce)\{([^{}]+)\}"#, with: "$1", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}

struct TutorBoardText: View {
    let source: String
    let highlighted: Bool

    init(_ text: String, equation: Bool = false, highlighted: Bool = false) {
        self.source = Self.source(text, equation: equation)
        self.highlighted = highlighted
    }

    static func source(_ text: String, equation: Bool) -> String {
        guard equation else { return text }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // A whole equation has its own row. Use display style for a
        // fraction even if the generator used inline delimiters.
        if value.hasPrefix("\\("), value.hasSuffix("\\)"), !value.dropFirst(2).contains("\\(") {
            return "\\[" + value.dropFirst(2).dropLast(2) + "\\]"
        }
        if value.hasPrefix("$"), value.hasSuffix("$"), value.count > 2,
           !value.dropFirst().dropLast().contains("$") {
            return "\\[" + value.dropFirst().dropLast() + "\\]"
        }
        // A learner can enter a power on a standard keyboard. Group all
        // digits of an exponent so the renderer cannot change its value.
        if value.contains("^"), value.range(of: #"^[a-zA-Z0-9+()=., \-^]+$"#, options: .regularExpression) != nil,
           value.range(of: #"\^(?![+-]?\d+(?![\d.,]))"#, options: .regularExpression) == nil {
            let math = value.replacingOccurrences(of: #"\^([+-]?\d+)"#, with: "^{$1}", options: .regularExpression)
            return "\\[" + math + "\\]"
        }
        guard !text.contains("$"), !text.contains("\\("), !text.contains("\\["),
              text.range(of: #"\\(?:frac|sqrt|dfrac|sum|lim|int|prod|mathrm|ce|begin|sin|cos)\b|[\^_]\{"#,
                         options: .regularExpression) != nil else { return text }
        return "\\[" + text + "\\]"
    }

    static func math(_ text: String) -> Bool {
        text.contains("\\(") || text.contains("\\[") || text.contains("$")
    }

    var body: some View {
        if Self.math(source) {
            ChatMathText(source: source, literal: true)
                .background(highlighted ? Color.accentColor.opacity(0.18) : Color.clear)
        } else if highlighted {
            Text(highlightedText)
        } else {
            Text(verbatim: source)
        }
    }

    private var highlightedText: AttributedString {
        var marked = AttributedString(source)
        marked.backgroundColor = Color.accentColor.opacity(0.18)
        return marked
    }
}

extension TutorBoard {
    @MainActor func formulaFields(work: TutorBoardWork, showInstructions: Bool) -> [String] {
        if let reaction {
            let headings = showInstructions ? [title, instructions] : [title]
            return reaction.formulas.map { reaction.formulaTeX($0) } + headings.filter(TutorBoardText.math)
        }
        var fields = [title]
        if showInstructions { fields.append(instructions) }
        for item in items {
            fields.append(TutorBoardText.source(item.label, equation: kind == "equation"))
            fields.append(TutorBoardText.source(item.detail, equation: kind == "equation"))
        }
        if progression != nil, let answer = work.activity?.fields.first {
            fields.append(TutorBoardText.source(answer, equation: kind == "equation"))
            for entry in stepResponses?.sorted(by: { $0.key < $1.key }) ?? [] {
                fields.append(TutorBoardText.source(entry.value, equation: kind == "equation"))
            }
        }
        fields.append(contentsOf: columns)
        fields.append(contentsOf: work.cells.joined())
        return fields.filter(TutorBoardText.math)
    }
}
