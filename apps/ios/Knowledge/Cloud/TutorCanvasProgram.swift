import SwiftUI

/// The editable document stays on the server. These bindings address only
/// public marks in the compiled scene. Values travel with the learner's work.
nonisolated struct TutorCanvasProgram: Codable, Hashable, Sendable {
    struct Choice: Codable, Hashable, Sendable {
        let id, label: String
        let options: [String]
        let initial: Int
    }
    struct Layer: Codable, Hashable, Sendable {
        struct Test: Codable, Hashable, Sendable {
            let index, equals: Int
        }
        let target: String
        let ids: [String]
        let trace: Bool
        let when: [Test]

        func matches(_ values: [Int]) -> Bool {
            when.allSatisfy { values.indices.contains($0.index) && values[$0.index] == $0.equals }
        }
    }
    struct Comparison: Codable, Hashable, Sendable {
        let x, y: String
        let maximum: Int
        let values: [Int]
        var end: Int { values.count - 1 }
        func summary(_ state: ArraySlice<Int>) -> String {
            let a = Array(state)
            let prediction = a[0] < 0 ? "unset" : String(a[0])
            let points = values.enumerated().compactMap { i, value in
                a[1] == 1 || i < 2 || i == end - 1 ? "\(i): \(value)" : nil
            }.joined(separator: ", ")
            let base = "\(x) · \(y) [\(points)]. Forecast at \(end): \(prediction)."
            guard a[1] == 1 else { return base }
            let d = a[2]
            return base + " Change 0–\(d): \(values[d] - values[0]). Change \(end-d)–\(end): \(values[end] - values[end-d])."
        }
    }
    let controls: [Choice]
    let layers: [Layer]
    let comparison: Comparison?

    var isSingleChoice: Bool { controls.count == 1 && comparison == nil }
    var initial: [Int] { controls.map(\.initial) + (comparison == nil ? [] : [-1, 0, 1]) }

    func valid(in scene: TutorCanvasScene) -> Bool {
        guard controls.count <= 5, layers.count <= 32, !controls.isEmpty || comparison != nil,
              controls.allSatisfy({ (2...12).contains($0.options.count) && $0.options.indices.contains($0.initial) })
        else { return false }
        if let c = comparison {
            guard (4...13).contains(c.values.count), (1...1000).contains(c.maximum),
                  c.values.allSatisfy({ (0...c.maximum).contains($0) }) else { return false }
        }
        let ids = Set(scene.shapes.filter { $0.kind != .reference }.map(\.id) + scene.labels.map(\.id))
        return layers.allSatisfy { layer in
            !layer.when.isEmpty && !layer.ids.isEmpty && ids.isSuperset(of: layer.ids) &&
            layer.when.allSatisfy { controls.indices.contains($0.index) && controls[$0.index].options.indices.contains($0.equals) }
        }
    }

    func accepts(_ state: [Int]) -> Bool {
        guard state.count == initial.count,
              controls.indices.allSatisfy({ controls[$0].options.indices.contains(state[$0]) }) else { return false }
        guard let c = comparison else { return true }
        let i = controls.count
        return (-1...c.maximum).contains(state[i]) && (0...1).contains(state[i+1]) &&
            (1...(c.end/2)).contains(state[i+2]) && (state[i+1] == 1 || state[i+2] == 1)
    }

    func summary(_ state: [Int]) -> String {
        guard accepts(state) else { return "" }
        var result = controls.enumerated().map { i,c in "\(c.label): \(c.options[state[i]])" }
        let visible = Set(layers.filter { $0.matches(state) }.map(\.target))
        if !visible.isEmpty { result.append("Visible layers · " + visible.sorted().joined(separator: ", ")) }
        if let comparison { result.append(comparison.summary(state.suffix(3))) }
        return result.joined(separator: " · ")
    }
}

struct TutorCanvasControls: View {
    let program: TutorCanvasProgram
    @Binding var work: TutorBoardWork
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var draft: Double?
    @State private var editing: Int?
    private var values: [Int] { work.canvas ?? program.initial }

    private func change(_ index: Int, _ value: Int) {
        var next = values
        next[index] = value
        if program.accepts(next) { work.canvas = next }
    }

    // Preview a slider locally. Send one completed change to Live per gesture.
    private func slider(_ label: String, index: Int, min: Int, max: Int) -> some View {
        let value = editing == index ? draft ?? Double(min) : Double(values[index])
        let binding = Binding<Double>(get: { Swift.max(Double(min), value) }, set: { v in
            if editing == index { draft = v } else { change(index, Int(v.rounded())) }
        })
        return VStack(alignment: .leading) {
            Text("\(label) · \(value < 0 ? "—" : String(Int(value.rounded())))")
            Slider(value: binding, in: Double(min)...Double(max), step: 1) { active in
                if active {
                    draft = Double(values[index])
                    editing = index
                } else {
                    if let draft, draft >= Double(min) { change(index, Int(draft.rounded())) }
                    editing = nil
                    draft = nil
                }
            }
            .accessibilityLabel(Text(label))
            .accessibilityValue(value < 0 ? "No prediction" : String(Int(value.rounded())))
        }
    }

    private func picker(_ i: Int) -> some View {
        let choice = program.controls[i]
        return Picker(choice.label, selection: Binding(get: { values[i] }, set: { change(i, $0) })) {
            ForEach(choice.options.indices, id: \.self) { j in
                Text(verbatim: choice.options[j]).tag(j)
            }
        }
    }

    var body: some View {
        controls
            #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
            .task(id: enabledForRehearsal) {
                guard enabledForRehearsal, TutorRehearsalEvents.interactive else { return }
                while !Task.isCancelled {
                    receiveControl()
                    do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
                }
            }
            #endif
    }

    #if DEBUG && targetEnvironment(simulator) && TUTOR_REHEARSAL
    @Environment(\.isEnabled) private var enabledForRehearsal
    private struct Input: Decodable {
        let token: UUID
        let id: String
        let index: Int
    }

    // Exercise the same binding as a picker or a completed slider gesture.
    // A reply confirms the binding readback. The harness independently
    // verifies the displayed pixels and the context received by Live.
    private func receiveControl() {
        let dir = FileManager.default.temporaryDirectory
        let request = dir.appendingPathComponent("control.json")
        guard let data = try? Data(contentsOf: request), data.count < 1024,
              let input = try? JSONDecoder().decode(Input.self, from: data) else { return }
        let reply = dir.appendingPathComponent(input.token.uuidString.lowercased() + ".json")
        let i = program.controls.count
        var accepted = false
        defer {
            try? FileManager.default.removeItem(at: request)
            let result: [String: Any] = ["accepted": accepted, "values": values]
            try? JSONSerialization.data(withJSONObject: result).write(to: reply, options: .atomic)
        }
        let offset: Int
        switch input.id {
        case "$reset" where !program.isSingleChoice:
            work.canvas = program.initial
            accepted = values == program.initial
            return
        case "$prediction" where program.comparison != nil && values[i+1] == 0: offset = i
        case "$reveal" where program.comparison != nil && values[i+1] == 0 && input.index == 1: offset = i+1
        case "$interval" where program.comparison != nil && values[i+1] == 1: offset = i+2
        default:
            guard let match = program.controls.firstIndex(where: { $0.id == input.id }) else { return }
            offset = match
        }
        change(offset, input.index)
        accepted = values[offset] == input.index
    }
    #endif

    @ViewBuilder private var controls: some View {
        if program.isSingleChoice {
            // Both the starting view and its alternatives are one selection away.
            ViewThatFits(in: .horizontal) {
                if !typeSize.isAccessibilitySize && program.controls[0].options.count <= 4 {
                    picker(0).pickerStyle(.segmented)
                }
                picker(0).pickerStyle(.menu)
            }
            .frame(maxWidth: 600)
            .frame(maxWidth: .infinity)
        } else {
            adjustments
        }
    }

    private var adjustments: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(program.controls.indices, id: \.self) { i in
                let choice = program.controls[i]
                HStack {
                    Text(choice.label).accessibilityHidden(true)
                    Spacer()
                    picker(i).labelsHidden().pickerStyle(.menu)
                }
            }
            if let c = program.comparison {
                let i = program.controls.count
                if values[i+1] == 0 {
                    slider("Prediction · " + c.y, index: i, min: -1, max: c.maximum)
                    Button("Reveal observations") { change(i+1, 1) }.buttonStyle(.borderedProminent)
                } else {
                    if c.end >= 4 { slider("Equal intervals · " + c.x, index: i+2, min: 1, max: c.end/2) }
                    let span = values[i+2]
                    HStack {
                        if values[i] >= 0 { Text("Prediction · \(values[i])") }
                        Text("Observed · \(c.values[c.end])")
                    }.font(.callout).monospacedDigit()
                    ForEach([0, c.end-span], id: \.self) { start in
                        let end = start + span
                        LabeledContent("\(start)–\(end)") {
                            Text("\(c.values[start]) → \(c.values[end])   Δ \(c.values[end] - c.values[start])")
                                .monospacedDigit()
                        }
                    }
                }
            }
            Button("Reset drawing controls") { work.canvas = program.initial }
                .disabled(values == program.initial)
        }
        .padding(12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
    }
}

extension TutorSketchView {
    // All coordinates are in the same 600 x 400 plane as the ink and sharing frame.
    func paintComparison(_ chart: TutorCanvasProgram.Comparison, values: [Int], in context: inout GraphicsContext) {
        let n = chart.end, forecast = values[values.count - 3]
        let revealed = values[values.count - 2] == 1, span = values[values.count - 1]
        func point(_ i: Int, _ v: Int) -> CGPoint {
            CGPoint(x: 58 + 485 * CGFloat(i) / CGFloat(n), y: 306 - 244 * CGFloat(v) / CGFloat(chart.maximum))
        }
        func line(_ p: CGPoint, _ q: CGPoint, _ color: Color, _ width: CGFloat, dashed: Bool = false) {
            var path = Path()
            path.move(to: p)
            path.addLine(to: q)
            context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, dash: dashed ? [6,4] : []))
        }
        func label(_ text: String, _ p: CGPoint, _ color: Color = .primary) {
            context.draw(Text(verbatim: text).font(.system(size: 19, weight: .medium)).foregroundStyle(color), at: p)
        }
        let accent = Color.orange.mix(with: .primary, by: 0.25)
        let curve = Color.teal.mix(with: .primary, by: 0.28)
        label(chart.y, CGPoint(x: 300, y: 19))
        label(chart.x, CGPoint(x: 300, y: 383))
        for value in Set([0, chart.maximum / 2, chart.maximum]) {
            let start = point(0, value)
            line(start, point(n, value), .secondary.opacity(0.5), 1)
            label(String(value), CGPoint(x: 28, y: start.y))
        }
        for i in 0...n {
            let p = point(i, chart.values[i])
            label(String(i), CGPoint(x: p.x, y: 325))
            if !revealed && i > 1 && i != n-1 { continue }
            if i > 0 && (revealed || i == 1) { line(point(i-1, chart.values[i-1]), p, curve, 4) }
            context.fill(Path(ellipseIn: CGRect(x: p.x-5,y: p.y-5,width: 10,height: 10)), with: .color(curve))
            label(String(chart.values[i]), CGPoint(x: p.x, y: p.y-16), curve)
        }
        if forecast >= 0 {
            let p = point(n, forecast)
            if !revealed { line(point(n-1, chart.values[n-1]), p, accent, 3, dashed: true) }
            context.stroke(Path(ellipseIn: CGRect(x: p.x-10,y: p.y-10,width: 20,height: 20)), with: .color(accent), lineWidth: 3)
        }
        for i in [0, n-span] {
            let a = point(i, chart.values[i]), b = point(i+span, chart.values[i+span])
            line(CGPoint(x: a.x+2, y: 343), CGPoint(x: b.x-2, y: 343), accent, 4)
            if revealed {
                let corner = CGPoint(x: b.x, y: a.y)
                line(a, corner, accent, 2, dashed: true)
                line(corner, b, accent, 2)
                let delta = chart.values[i+span] - chart.values[i]
                label("Δ \(delta)", CGPoint(x: (a.x+b.x)/2, y: 358), accent)
            }
        }
    }
}

/// Only the moving accent is transient. Snapshots and Reduce Motion always
/// show the complete selected path, even during playback.
struct TutorCanvasTrace: View {
    let shape: TutorCanvasScene.Shape
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var traveling = false

    var body: some View {
        GeometryReader { area in
            let plane = TutorSketch.Plane(in: CGRect(origin: .zero, size: area.size))
            let path = Path { p in
                for i in 0..<(shape.xy.count / 2) {
                    let point = shape.point(i)
                    let position = CGPoint(x: plane.origin.x + plane.scale * point.x,
                                           y: plane.origin.y + plane.scale * point.y)
                    if i == 0 { p.move(to: position) } else { p.addLine(to: position) }
                }
            }
            path.trim(from: 0, to: traveling || reduceMotion ? 1 : 0)
                .stroke(shape.ink.color, style: StrokeStyle(lineWidth: plane.scale * 7, lineCap: .round, lineJoin: .round))
                .onAppear { withAnimation(.linear(duration: 1.1)) { traveling = true } }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
