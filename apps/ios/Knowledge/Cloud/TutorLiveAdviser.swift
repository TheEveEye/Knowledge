import Foundation

/// A temporary caption window for one prepared task on one voice call.
/// Nothing here publishes a turn, requests speech or delays the voice journal.
@MainActor final class TutorLiveAdviser {
    typealias Request = @MainActor ([CloudJSON], [String]) async throws -> String
    private struct Call {
        let available: @MainActor () -> Bool
        let request: Request
        let deliver: @MainActor (String) -> Bool
        let trace: @MainActor (String) -> Void
    }

    private struct Window {
        var lines: [(role: String, text: String)] = []
        var length = 0

        mutating func add(_ role: String, _ text: String) {
            if lines.last?.role != role { lines.append((role, "")) }
            lines[lines.count - 1].text += text
            length += text.utf16.count
            while lines.count > 80 || length > 12_000 && lines.count > 1 {
                length -= lines.removeFirst().text.utf16.count
            }
            if length > 12_000 {
                lines[0].text = String(decoding: lines[0].text.utf16.suffix(12_000), as: UTF16.self)
                length = lines[0].text.utf16.count
            }
        }

        var captions: [CloudJSON] {
            lines.compactMap { line in
                let text = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
                return text.isEmpty ? nil : .object(["role": .string(line.role), "text": .string(text)])
            }
        }
    }

    // Audio offsets establish which speaker overlaps. The device clock
    // measures how long the learner's captions have actually been quiet.
    private struct Turn {
        let throughStudent: Window
        let received: ContinuousClock.Instant
        var replyStart: Double?
        var reply = ""

        mutating func confirmed(_ text: String, start: Double, end: Double, at now: ContinuousClock.Instant) -> Bool {
            let word = text.contains { $0.isLetter || $0.isNumber }
            if replyStart == nil, word, end > start { replyStart = start }
            guard let replyStart else { return false }
            if reply.utf8.count < 512 { reply += text }
            guard word, end > start, end - replyStart >= 800,
                  received.duration(to: now) >= .milliseconds(1500) else { return false }
            return reply.matches(of: #/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/#).count >= 3
        }
    }

    private var call: Call?
    private var window = Window()
    private var recent: [String] = []
    private var timer: Task<Void, Never>?
    private var pending: Task<Void, Never>?
    private var changed = false
    private var turn: Turn?
    private var studentEnd = 0.0
    private var revision = 0
    private var nextRequest: ContinuousClock.Instant?

    func add(role: String, text: String, start: Double = 0, end: Double = 0, at now: ContinuousClock.Instant = .now) {
        guard let call, !text.isEmpty else { return }
        window.add(role, text)
        if timer != nil { changed = true; return }

        if role == "student" {
            guard text.contains(where: { $0.isLetter || $0.isNumber }) else { return }
            // Ignore standalone noise markers. An interrupted annotation
            // may never close, so never carry bracket state across speakers.
            if turn == nil, let line = window.lines.last?.text, line.contains("[") {
                let speech = line.replacingOccurrences(of: #"\[[^\]\s]*\]?"#, with: "", options: .regularExpression)
                guard speech.contains(where: { $0.isLetter || $0.isNumber }) else { return }
            }
            revision += 1
            studentEnd = max(studentEnd, end)
            turn = Turn(throughStudent: window, received: now)
            return
        }
        guard start >= studentEnd, turn?.confirmed(text, start: start, end: end, at: now) == true,
              let answer = turn else { return }
        // Consume once, even if busy. A later word in the same reply must
        // never revive a skipped check or turn it into a second request.
        turn = nil
        guard pending == nil, nextRequest.map({ now >= $0 }) ?? true else {
            call.trace("Skipped handoff · rate limit.")
            return
        }
        guard call.available() else { call.trace("Skipped handoff · inactive task."); return }
        nextRequest = now.advanced(by: .seconds(15))
        let waited = Int(answer.received.duration(to: now) / .milliseconds(1))
        call.trace("Handoff · \(waited) ms since last learner word.")
        submit(call, answer.throughStudent, revision: revision)
    }

    func invalidateTurn() {
        turn = nil
        revision += 1
    }

    func stop() {
        call = nil
        timer?.cancel()
        timer = nil
        pending?.cancel()
        pending = nil
        invalidateTurn()
        window = Window()
        studentEnd = 0
        changed = false
        recent = []
        // Keep the rate limit across task changes on the same call.
    }

    deinit {
        timer?.cancel()
        pending?.cancel()
    }

    func start(onHandoff: Bool = false, interval: Duration = .seconds(15), available: @escaping @MainActor () -> Bool,
               request: @escaping Request, deliver: @escaping @MainActor (String) -> Bool,
               trace: @escaping @MainActor (String) -> Void) {
        stop()
        let call = Call(available: available, request: request, deliver: deliver, trace: trace)
        self.call = call
        guard !onHandoff else { return }
        // The 0.5.2 comparison stays on its original call clock.
        timer = Task { [weak self] in
            var next = ContinuousClock.now.advanced(by: interval)
            while !Task.isCancelled {
                do { try await Task.sleep(until: next, clock: .continuous) } catch { return }
                guard let self, !Task.isCancelled else { return }
                repeat { next += interval } while next <= .now
                guard changed, pending == nil, available() else { continue }
                changed = false
                submit(call, window, revision: nil)
            }
        }
    }

    private func submit(_ call: Call, _ snapshot: Window, revision expected: Int?) {
        let captions = snapshot.captions
        guard !captions.isEmpty else { return }
        pending = Task { [weak self, recent] in
            defer { if !Task.isCancelled { self?.pending = nil } }
            guard !Task.isCancelled, call.available(), expected == nil || self?.revision == expected else { return }
            let start = ContinuousClock.now
            do {
                let note = try await call.request(captions, recent)
                guard let self, !Task.isCancelled else { return }
                let elapsed = start.duration(to: .now)
                let ms = Int(elapsed / .milliseconds(1))
                if let expected, revision != expected {
                    call.trace("Discarded after \(ms) ms · learner or context changed.")
                    return
                }
                guard elapsed < .seconds(12), call.available() else {
                    call.trace("Discarded after \(ms) ms.")
                    return
                }
                guard !note.isEmpty else { call.trace("No suggestion · \(ms) ms."); return }
                guard !recent.contains(note), call.deliver(note) else { call.trace("Skipped · \(ms) ms."); return }
                self.recent = Array((recent + [note]).suffix(3))
                call.trace("Sent privately · \(ms) ms.")
            } catch {
                guard !Task.isCancelled else { return }
                let code = (error as? CloudFailure)?.code ?? "CONNECTION"
                call.trace("Unavailable · \(code).")
                if ["AI_LIMIT", "AI_SUBSCRIPTION_LIMIT", "AI_UNAUTHORIZED", "AI_DISCONNECTED",
                    "CHATGPT_DISABLED", "AI_VALIDATION", "TUTOR_LIVE_EXPIRED", "TUTOR_STALE"].contains(code) {
                    self?.stop()
                }
            }
        }
    }
}
