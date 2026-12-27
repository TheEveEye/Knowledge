import Foundation

nonisolated enum FunctionInteraction: String, Codable, Sendable {
    case trace, tangent, area, construct, coefficient, plot
}

// The same bounded coefficient conventions as Tutor's plotSchema. No model
// text is ever evaluated. A defined point need not have a finite derivative.
nonisolated struct StudyFunction: Codable, Hashable, Sendable {
    enum Family: String, Codable {
        case polynomial, sin, cos, exp, log, sqrt, cbrt, absolute, reciprocal
    }
    let family: Family
    var coefficients: [Double]
    let tangentAt: Double?

    var valid: Bool {
        let c = coefficients
        guard c.allSatisfy({ abs($0) <= 10_000 }),
              family == .polynomial ? (1...7).contains(c.count) : (c.count == 4 && c[0] != 0 && c[1] != 0)
        else { return false }
        if let t = tangentAt { return at(t).y.isFinite && at(t).slope.isFinite }
        return true
    }

    func at(_ x: Double) -> (y: Double, slope: Double) {
        let c = coefficients
        if family == .polynomial {
            var y = 0.0, slope = 0.0
            for value in c.reversed() {
                slope = slope * x + y
                y = y * x + value
            }
            return (y, slope)
        }
        let u = c[1] * x + c[2]
        let pair: (Double, Double)
        switch family {
        case .polynomial: return (.nan, .nan)
        case .sin: pair = (sin(u), cos(u))
        case .cos: pair = (cos(u), -sin(u))
        case .exp: pair = (exp(u), exp(u))
        case .log:
            guard u > 0 else { return (.nan, .nan) }
            pair = (log(u), 1 / u)
        case .sqrt: pair = (sqrt(u), 0.5 / sqrt(u))
        case .cbrt: pair = (cbrt(u), 1 / (3 * cbrt(u) * cbrt(u)))
        case .absolute: pair = (abs(u), u == 0 ? .nan : u.sign == .minus ? -1 : 1)
        case .reciprocal: pair = (1 / u, -1 / (u * u))
        }
        return (c[0] * pair.0 + c[3], c[0] * c[1] * pair.1)
    }

    // Split at vertical asymptotes. A LinePlot never connects opposite
    // branches. Limit the domain of roots and logarithms before sampling.
    func intervals(in domain: ClosedRange<Double>) -> [ClosedRange<Double>] {
        guard [.reciprocal, .log, .sqrt].contains(family) else { return [domain] }
        let boundary = -coefficients[2] / coefficients[1]
        let epsilon = family == .sqrt ? 0 : (domain.upperBound - domain.lowerBound) * 1e-8
        var ranges: [ClosedRange<Double>] = []
        let left = min(domain.upperBound, boundary - epsilon)
        let right = max(domain.lowerBound, boundary + epsilon)
        if (family == .reciprocal || coefficients[1] < 0), domain.lowerBound < left {
            ranges.append(domain.lowerBound...left)
        }
        if (family == .reciprocal || coefficients[1] > 0), right < domain.upperBound {
            ranges.append(right...domain.upperBound)
        }
        return ranges
    }

    static func number(_ n: Double) -> String {
        guard n.isFinite else { return "Undefined" }
        return n.formatted(.number.grouping(.never).precision(.significantDigits(1...8)))
    }

    var formula: String {
        func polynomial(_ c: [Double]) -> String {
            var result = ""
            let powers = ["", "x", "x²", "x³", "x⁴", "x⁵", "x⁶"]
            for i in c.indices.reversed() where c[i] != 0 {
                result += result.isEmpty ? (c[i] < 0 ? "−" : "") : (c[i] < 0 ? " − " : " + ")
                if i == 0 || abs(c[i]) != 1 { result += Self.number(abs(c[i])) }
                result += powers[i]
            }
            return result.isEmpty ? "0" : result
        }
        let c = coefficients
        if family == .polynomial { return polynomial(c) }
        let argument = polynomial([c[2], c[1]])
        let factor = c[0] == 1 ? "" : c[0] == -1 ? "−" : Self.number(c[0])
        let term: String
        switch family {
        case .reciprocal: term = Self.number(c[0]) + "/(" + argument + ")"
        case .absolute: term = factor + "|" + argument + "|"
        default:
            let name = [.log: "ln", .sqrt: "√", .cbrt: "∛"][family] ?? family.rawValue
            term = factor + name + "(" + argument + ")"
        }
        return term + (c[3] == 0 ? "" : (c[3] < 0 ? " − " : " + ") + Self.number(abs(c[3])))
    }
}

nonisolated struct StudyPlot: Hashable, Sendable {
    let x, y: PracticeWorkspace.Axis
    let curves: [StudyFunction]
    let mode: FunctionInteraction
    let coefficient: Int?
    let anchors: [PracticeWorkspace.Point]
}

extension PracticeWorkspace {
    nonisolated func validFunctions(_ figure: Figure) -> Bool {
        guard let curves = figure.curves, (1...3).contains(curves.count), curves.allSatisfy(\.valid),
              let mode = figure.interaction, let anchors = figure.points, anchors.count <= 4,
              anchors.allSatisfy({ !$0.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
              !fields.contains(where: { $0.kind == .select }) else { return false }
        let pointCount = fields.filter { $0.kind == .point }.count
        guard pointCount <= 1, (mode == .coefficient) == (figure.coefficient != nil) else { return false }
        if mode == .coefficient {
            guard let index = figure.coefficient, curves[0].family == .polynomial,
                  curves[0].coefficients.indices.contains(index), fields.filter({ $0.kind == .scale }).count == 1 else { return false }
        }
        if mode == .construct {
            return anchors.count == 1 && pointCount == 1 && curves.allSatisfy { $0.tangentAt == nil }
        }
        if mode == .area, let y = figure.y, y.min > 0 || y.max < 0 { return false }
        return mode == .plot || pointCount == 0
    }

    nonisolated var functionGraph: StudyPlot? {
        guard let figure, figure.kind == .graph, let x = figure.x, let y = figure.y else { return nil }
        if figure.style == "function", validFunctions(figure), let curves = figure.curves, let mode = figure.interaction {
            return StudyPlot(x: x, y: y, curves: curves, mode: mode, coefficient: figure.coefficient, anchors: figure.points ?? [])
        }
        // Older tasks stored a sampled line even when the equation was
        // explicitly supplied. Never fit a curve to empirical observations.
        guard figure.style == "line", let points = figure.points, points.count >= 3,
              !fields.contains(where: { $0.kind == .select }) else { return nil }
        let text = [scenario, prompt].compactMap { $0 }.joined(separator: " ")
        guard let match = text.firstMatch(of: #/(?i)(?:^|\s)(?:y|f\(x\))\s*=\s*x(?:\^([2-6])|([²³⁴⁵⁶]))\s*(?:[.,;?!]|$)/#),
              let power = (match.1 ?? match.2)?.first?.wholeNumberValue else { return nil }
        let curve = StudyFunction(family: .polynomial, coefficients: Array(repeating: 0, count: power) + [1], tangentAt: nil)
        guard points.allSatisfy({ abs(curve.at($0.x).y - $0.y) < 1e-8 }) else { return nil }
        let anchors = points.filter { !$0.label.isEmpty }
        let placing = fields.contains { $0.kind == .point }
        let build = placing && anchors.count == 1 && text.localizedCaseInsensitiveContains("tangent")
        return StudyPlot(x: x, y: y, curves: [curve], mode: build ? .construct : placing ? .plot : .trace,
                         coefficient: nil, anchors: anchors)
    }
}
