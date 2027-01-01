import Foundation

// Host-side checks using the same MainActor adviser as a voice lesson.
@main @MainActor struct CheckAdviser {
    static func until(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now.advanced(by: .seconds(2))
        while !condition() {
            precondition(ContinuousClock.now < deadline, "Missing adviser event")
            try await Task.sleep(for: .milliseconds(2))
        }
    }

    static func handoffs() async throws {
        let adviser = TutorLiveAdviser(), origin = ContinuousClock.now
        var delivered: [String] = [], events: [String] = [], requests: [[String]] = []
        var pending: CheckedContinuation<String, Never>?
        func add(_ role: String, _ text: String, _ start: Double, _ end: Double, _ at: Int) {
            adviser.add(role: role, text: text, start: start, end: end, at: origin.advanced(by: .milliseconds(at)))
        }
        adviser.start(onHandoff: true, available: { true }, request: { captions, recent in
            precondition(captions.last?.text("role") == "student")
            precondition(recent == delivered)
            requests.append(captions.map { $0.text("text") })
            if requests.count == 1 { return await withCheckedContinuation { pending = $0 } }
            return "Follow up."
        }, deliver: { delivered.append($0); return true }, trace: { events.append($0) })

        add("tutor", "Who could take part?", 0, 1000, 1000)
        add("student", "[", 1300, 1400, 1400)
        add("student", "chuckle]", 1400, 1500, 1500)
        add("tutor", "Have a think.", 1800, 2800, 3600)
        add("student", "It depends", 4000, 5000, 5000)
        add("tutor", "A long overlap", 4600, 6300, 6800)
        add("tutor", "Mm-hmm.", 6600, 7500, 7550)
        precondition(events.isEmpty)
        add("student", " on who was invited.", 7100, 8400, 8500)
        add("tutor", "Yes, invitations matter", 8500, 9000, 9400)
        add("tutor", " because", 9000, 9500, 9999)
        precondition(events.isEmpty)
        add("tutor", " some", 9500, 9750, 10000)
        try await until { pending != nil }
        precondition(requests[0].suffix(3) == ["It depends", "A long overlapMm-hmm.", "on who was invited."])
        add("student", ".", 8400, 8450, 10100)
        add("tutor", " people were excluded.", 9750, 11000, 11000)
        add("student", "And who accepted.", 11100, 12200, 12200)
        pending?.resume(returning: "Obsolete.")
        try await until { events.last?.hasPrefix("Discarded") == true }
        precondition(delivered.isEmpty)
        add("tutor", "What did you notice?", 12300, 13900, 14000)
        precondition(events.last?.contains("rate limit") == true)
        add("tutor", "Another part of the same reply.", 14000, 20000, 25000)
        precondition(events.filter { $0.hasPrefix("Handoff") }.count == 1)

        // A real interrupted caption lost its closing bracket between speakers.
        add("student", "Speed. [", 26000, 26600, 26600)
        add("tutor", "Exactly.", 26600, 26800, 26800)
        add("student", "gasp", 26600, 27000, 27000)
        add("tutor", "Recording when the hand first moves", 27100, 28300, 28400)
        add("student", "Because movement can slow down.", 28300, 30300, 30500)
        add("tutor", "Yes, that could matter.", 30500, 31300, 32000)
        try await until { delivered.count == 1 }
        precondition(requests.count == 2 && requests.last?.last == "Because movement can slow down.")
        add("tutor", "Still the same reply.", 32000, 48000, 49000)
        add("student", "One more thing.", 49100, 50000, 50500)
        adviser.invalidateTurn()
        add("tutor", "A reply after muting.", 50300, 52600, 52700)
        precondition(events.filter { $0.hasPrefix("Handoff") }.count == 2)
        adviser.stop()
        print("Passed handoffs, overlap, quiet guard, interrupted captions, rate limit, stale advice and mute")
    }

    static func main() async throws {
        try await handoffs()
        let adviser = TutorLiveAdviser()
        var delivered: [String] = [], events: [String] = []
        var calls = 0, ready = true
        let deliver: @MainActor (String) -> Bool = { delivered.append($0); return true }
        let trace: @MainActor (String) -> Void = { events.append($0) }
        adviser.start(interval: .milliseconds(8), available: { ready }, request: { captions, recent in
            calls += 1
            switch calls {
            case 1:
                precondition(captions.map { $0.text("text") } == ["Why?", "I think"])
                precondition(captions.map { $0.text("role") } == ["tutor", "student"])
                precondition(recent.isEmpty)
                return ""
            case 2:
                precondition(captions.last?.text("text") == "I think it depends.")
                return "Ask what it depends on."
            case 3:
                precondition(recent == delivered)
                return recent[0]
            case 4:
                precondition(captions.count == 1 && captions[0].text("text").utf16.count == 12_000)
                ready = false
                return "Stale advice"
            default:
                throw CloudFailure(code: "AI_SUBSCRIPTION_LIMIT", message: "Unavailable")
            }
        }, deliver: deliver, trace: trace)
        adviser.add(role: "tutor", text: "Why?")
        adviser.add(role: "student", text: "I")
        adviser.add(role: "student", text: " think")
        try await until { events.count == 1 }
        try await Task.sleep(for: .milliseconds(30))
        precondition(calls == 1 && delivered.isEmpty)
        adviser.add(role: "student", text: " it depends.")
        try await until { events.count == 2 }
        adviser.add(role: "tutor", text: "Go on.")
        try await until { events.count == 3 }
        adviser.add(role: "student", text: String(repeating: "🌊", count: 8_000))
        try await until { events.count == 4 }
        precondition(events.last?.hasPrefix("Discarded") == true)
        ready = true
        adviser.add(role: "student", text: "One more thing.")
        try await until { events.count == 5 }
        adviser.add(role: "tutor", text: "After quota exhaustion")
        try await Task.sleep(for: .milliseconds(30))
        precondition(calls == 5 && events.last?.contains("AI_SUBSCRIPTION_LIMIT") == true)
        var pending: CheckedContinuation<String, Never>?
        var finished = false
        adviser.start(interval: .milliseconds(8), available: { true }, request: { captions, recent in
            precondition(recent.isEmpty && captions.count == 1)
            let note = await withCheckedContinuation { pending = $0 }
            finished = true
            return note
        }, deliver: deliver, trace: trace)
        adviser.add(role: "student", text: "New call")
        try await until { pending != nil }
        adviser.stop()
        pending?.resume(returning: "Late reply")
        try await until { finished }
        precondition(delivered == ["Ask what it depends on."])
        print("Passed caption assembly, silence, delivery, deduplication, stale replies, quota and cancellation")
    }
}
