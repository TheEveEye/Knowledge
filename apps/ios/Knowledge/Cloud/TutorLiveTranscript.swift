import Foundation

/// Live supplies two streams of timestamped fragments without a final-turn
/// event. Keep this independent of delegation, playback and diagnostic capture.
@MainActor
final class TutorLiveTranscript {
    struct Caption: Identifiable, Equatable {
        let id: UUID
        let text: String
    }

    nonisolated struct Phrase: Sendable {
        let id: UUID
        let streamID: UUID
        let revision: Int
        let role: String
        let text: String
        let startMs: Int
        let endMs: Int
        let uncertain: Bool
        // A later, complete sentence can anchor a question or a sign-off.
        // Never reinterpret the overlapping exchange as academic evidence.
        var cleanTail: String? = nil
        var cleanTailAfterMs: Int? = nil
        // The text stays intact. Only the server can decide whether a
        // complete earlier sentence is usable for a positive observation.
        var clearPrefix: ClearPrefix? = nil
        var confirmationOverlap = false
        // Brief reactions heard inside a continuing tutor sentence. They
        // belong to the record, never to the question or an answer.
        var acknowledgments: [Acknowledgment] = []
        var endedWithConnection = false
    }

    nonisolated struct Acknowledgment: Sendable {
        let text: String
        let startMs: Int
        let endMs: Int
    }

    nonisolated struct ClearPrefix: Sendable {
        let length: Int
        let beforeMs: Int
    }

    var onPhrase: ((Phrase) -> Void)?
    var onSettledReply: ((Phrase, String?) -> Void)?
    var onFinishRequest: ((Phrase) -> Void)?
    var onJoinedAnswer: (() -> Void)?
    var onBriefOverlap: (() -> Void)?
    var onSpeechOverlap: ((Range<Double>) -> Void)?
    var signoff: String?
    var boardBridge: String?

    private struct Part {
        let eventID: String
        let start: Int
        let end: Int
        let text: String
        // Keep exact, half-open media times for timing evidence. The
        // journal's floor/ceil envelope can meet inside a single ms.
        var speech: Range<Double>?
    }

    private struct Draft {
        let id = UUID()
        let role: String
        var start: Int
        var end: Int
        var parts: [Part] = []
        var units = 0
        var ambiguous = false
        // Keep overlaps separate. Recognizing a split “Mm-h” / “mm.”
        // can resolve just that pair, never an unrelated interruption.
        struct Overlap {
            let start: Int
            let end: Int
        }
        var overlaps: [UUID: Overlap] = [:]
        var overlapThrough: Int? { overlaps.values.map(\.end).max() }
        var reordered = false
        var revision = 0
        var dirty = true
        var crossed: UUID?
        var acknowledgments: [Acknowledgment] = []
        var acknowledgmentEvents: [String] = []
        var confirmationID: UUID?
        var briefOverlap: Bool { confirmationID != nil }
        var reportedOverlap = false
        var publishedVisualRequest = false
        var delegatedDrawing = false

        // The first word on the other channel can precede the end of a
        // sentence. Preserve that word, but do not turn it into a question
        // or split the learner's answer around an "Exactly".
        private var shortText: String? {
            guard units <= 32, end - start <= 1_000 else { return nil }
            let value = parts.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                .replacing("‑", with: "-")
            return end - start <= 600 || role == "tutor" && Self.murmur(value) ? value : nil
        }

        private static func murmur(_ text: String) -> Bool {
            ["mm", "mhm", "mm-hm", "mm-hmm", "mm hm", "mm hmm", "mhmm", "mmhm", "mmhmm"]
                .contains(text.trimmingCharacters(in: CharacterSet(charactersIn: ".!。！")))
        }

        var incompleteMurmur: Bool {
            guard role == "tutor", let shortText else { return false }
            return ["mm-", "mm-h", "mm h"].contains(shortText)
        }

        private static let singleConfirmations: Set<String> = [
            "yes", "right", "correct", "exactly", "okay", "ja", "genau", "oui", "sí", "sim", "sì"
        ]
        private static let confirmations = [
            "that fits", "that works", "that's right", "that's correct", "makes sense",
            "that's it", "it does", "yes exactly", "das passt", "das stimmt"
        ]
        private static let separateTurnLeads: Set<String> = [
            "oh", "wait", "stop", "pause", "skip", "mute", "help", "no", "warte", "stopp", "nein"
        ]

        private static func startsConfirmation(_ text: String) -> Bool {
            !singleConfirmations.contains(text) && confirmations.contains { $0.hasPrefix(text + " ") }
        }

        var incompleteConfirmation: Bool {
            guard role == "tutor", let shortText else { return false }
            return Self.startsConfirmation(shortText.replacing("’", with: "'"))
        }

        private var opensClause: Bool {
            guard role == "tutor", let last = shortText?.last else { return false }
            return ",:;—–".contains(last)
        }

        var confirmationBeforeClause: Bool {
            opensClause && Self.singleConfirmations.contains(firstWord ?? "")
        }

        var firstWord: String? {
            guard let shortText else { return nil }
            let words = shortText.trimmingCharacters(in: CharacterSet(charactersIn: ".!,:;—–。！"))
            if role == "tutor", Self.murmur(words) {
                return "mhm"
            }
            guard !words.isEmpty, words.allSatisfy(\.isLetter) else { return nil }
            return words
        }

        var briefAcknowledgment: Bool {
            guard !ambiguous, !reordered else { return false }
            if role == "student" { return listenerAcknowledgment }
            guard let shortText else { return false }
            // A short confirmation can span two words and a separate
            // colon. Match the entire utterance, never a prefix of help.
            let phrase = shortText.trimmingCharacters(in: CharacterSet(charactersIn: ".!:。！"))
                .replacing("’", with: "'")
            if Self.confirmations.contains(phrase) { return true }
            guard let firstWord else { return false }
            // “Right, but…” is a possible correction. A new clause or
            // question from the tutor is never a neutral backchannel.
            if opensClause { return false }
            return ["yes", "yeah", "okay", "ok", "right", "exactly", "correct", "mm", "mhm", "ja", "genau"].contains(firstWord)
        }

        // An answer to a completed question is never folded. Match the
        // whole utterance, including any suffix interleaved with the other
        // channel. In particular a lone “true” can be a substantive answer.
        var listenerAcknowledgment: Bool {
            guard role == "student", !ambiguous, !reordered, overlaps.isEmpty, crossed == nil,
                  units <= 32, end - start <= 1_000 else { return false }
            return TutorSpeechRouting.listenerAcknowledgment(parts.map(\.text).joined())
        }

        // A short confirmation can occupy the same final audio packet as
        // a substantive answer. If the rest of the feedback starts later,
        // "Exactly. …" must not retroactively invalidate that whole answer.
        // Re-evaluate the entire overlap on every extension, including late
        // words. Never excuse a hint, a question or a competing instruction.
        func acknowledgedOnly(atEndOf learner: Draft, checkingGroups: Bool) -> Bool {
            guard role == "tutor", learner.role == "student", !ambiguous, !reordered,
                  !learner.ambiguous, !learner.reordered, learner.start <= start,
                  (1...300).contains(learner.end - start), let first = parts.first, first.end <= learner.end,
                  first.end > first.start else { return false }
            let prefix = parts.prefix { $0.start < learner.end }
            guard prefix.count <= 3, prefix.allSatisfy({ $0.end <= learner.end }) else { return false }
            // Only a confirmation may occupy the shared packet. Its second
            // word can arrive just after the learner finished ("That's" / " it:").
            let punctuation = CharacterSet(charactersIn: ".,!:—–。！")
            var spoken = prefix.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased().replacing("’", with: "'")
            var following = parts.dropFirst(prefix.count)
            if Self.startsConfirmation(spoken),
               let next = following.first, next.end > next.start, next.end - start <= 600 {
                spoken += next.text.lowercased()
                following = following.dropFirst()
            }
            let word = spoken.trimmingCharacters(in: punctuation)
            let single = Self.singleConfirmations.contains(word)
            guard single || Self.confirmations.contains(word) else { return false }
            // A dash can introduce a restatement or a correction. Revoke
            // the exception when the next fragment disputes the answer.
            let lead = following.lazy.flatMap { $0.text }
                .drop(while: { $0.isWhitespace || ".,!:;—–".contains($0) })
            guard lead.first.map({ !"?？؟".contains($0) }) ?? true,
                  !["but", "except", "however", "actually", "no", "not", "wait", "aber", "nein", "nicht"]
                    .contains(String(lead.prefix(while: \.isLetter)).lowercased()) else { return false }
            let answer = learner.text
            guard !TutorSpeechRouting.isConversationControl(answer) else { return false }
            let simple = single && !spoken.contains(where: { ":—–".contains($0) })
            // Punctuation on a request to check a model must not turn
            // a single overlapping "yes" into a lost submission. The
            // server still verifies the exact work, never these words.
            if checkingGroups, simple, word != "okay", prefix.count == 1, learner.crossed == nil,
               learner.overlaps.isEmpty, TutorSpeechRouting.endsWithBoardCheck(answer) {
                return true
            }
            guard !answer.contains(where: { "?？؟".contains($0) }) else { return false }
            if learner.start + 1_200 <= start && learner.units >= 12 && learner.parts.count >= 4 &&
                answer.split(whereSeparator: \.isWhitespace).count >= 4 { return true }

            // Both tracks can timestamp a complete short answer and a
            // confirmation in one packet. No overlap with the explanation,
            // no unfinished clause, backchannel, guess or trailing question.
            guard simple, learner.crossed == nil, learner.overlaps.isEmpty, prefix.count == 1,
                  learner.end > learner.start, learner.end - learner.start <= 2_500,
                  learner.parts.allSatisfy({ $0.end > $0.start }), word != "okay" else { return false }
            let clean = answer.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".!。！"))
            return clean.wholeMatch(of: /(?:(?:minus|negative) )?(?:[+\-−]?\d+(?:[.,]\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|null|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)/) != nil
        }

        // A confirmation and the beginning of an explanation can share
        // a packet. Keep the final word of an unfinished answer with its
        // speaker, but retain the overlap even if both say the same word.
        func unfinishedBeforeExplanation(_ other: Draft) -> Bool {
            guard role == "student", other.role == "tutor", other.revision == 0,
                  crossed == nil, !ambiguous, !reordered, !other.ambiguous, !other.reordered,
                  end <= other.start, other.start - end <= 600,
                  let opening = other.shortText,
                  opening.wholeMatch(of: /(?:right|correct|exactly|yes|genau|ja)[—–:,]\s*\p{L}+/) != nil,
                  let last = parts.suffix(4).map(\.text).joined().lowercased().split(whereSeparator: \.isWhitespace).last
            else { return false }
            return ["have", "has", "had", "is", "are", "the", "a", "an", "to", "of", "with", "and",
                    "haben", "hat", "ist", "sind", "die", "der", "das"].contains(String(last))
        }

        func interruptedTail(across other: Draft, with value: String, at time: Int) -> Bool {
            // The final few words on one track can arrive after the next
            // speaker has started. Keep each side's words together. This
            // is competing speech, never a neutral acknowledgment.
            if (-100...1_200).contains(time - end), other.start - end <= 300, time >= other.start,
               time < other.end || (time - other.end <= 400 && other.text.last.map { "—–".contains($0) } == true),
               !reordered, !other.reordered, crossed == nil,
               !other.briefAcknowledgment, !briefAcknowledgment,
               let last = text.last, !".!?。！？؟—–".contains(last) {
                let next = value.drop(while: \.isWhitespace)
                if next.first?.isLowercase == true,
                   !Self.separateTurnLeads.contains(String(next.prefix(while: \.isLetter))),
                   !TutorSpeechRouting.isConversationControl(String(next)),
                   !TutorSpeechRouting.explicitFinish(String(next)) { return true }
            }
            guard time - end <= 600, time - other.end <= 400, unfinishedBeforeExplanation(other) else { return false }
            let word = value.trimmingCharacters(in: .whitespacesAndNewlines.union(.init(charactersIn: ".!。！")))
            return word.first?.isLowercase == true && word.allSatisfy(\.isLetter) && !Self.separateTurnLeads.contains(word)
        }

        func mayInterrupt(_ previous: Draft) -> Bool {
            guard revision == 0 else { return false }
            if previous.role == "tutor", listenerAcknowledgment { return true }
            if previous.revision == 0, firstWord != nil || incompleteMurmur || incompleteConfirmation ||
                previous.unfinishedBeforeExplanation(self) { return true }
            return role == "tutor" && briefAcknowledgment && previous.role == "student" &&
                !previous.ambiguous && previous.overlapThrough == nil
        }

        func canContinue(across other: Draft, with value: String, at time: Int) -> Bool {
            guard time >= end, time - end < 3_000 else { return false }
            guard other.revision == 0 || (crossed == other.id && overlaps[other.id] != nil) else { return false }
            if crossed == other.id { return true }
            // A comma can arrive with a single "Yes," before the student
            // completes the sentence. Only bridge the gap if they actually
            // resume. Any further tutor words form a separate draft below.
            let comma = role == "student" && !other.ambiguous && !other.reordered &&
                other.shortText?.last == "," &&
                ["yes", "yeah", "right", "exactly", "okay", "ok", "ja", "genau"].contains(other.firstWord ?? "")
            let reply = other.briefAcknowledgment || comma
            guard reply || other.firstWord != nil else { return false }
            let tail = parts.suffix(4).map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines)
            let next = value.trimmingCharacters(in: .whitespacesAndNewlines)
            // A neutral murmur can split two clauses even when automatic
            // punctuation closed the first. Require actual connecting words,
            // not a standalone comma, a confirmation or a new request.
            if role == "student", !ambiguous, !reordered, overlaps.isEmpty, crossed == nil,
               other.briefAcknowledgment, other.firstWord == "mhm", other.overlaps.isEmpty,
               other.start >= start, other.start - end <= 900, time - max(end, other.end) <= 900,
               let last = tail.last, !"?？؟".contains(last) {
                let clause = next.drop(while: { $0.isWhitespace || ",.".contains($0) })
                let link = clause.prefix(while: \.isLetter).lowercased()
                if ["and", "but", "because", "which", "whereas", "und", "aber", "weil"].contains(link),
                   !TutorSpeechRouting.isConversationControl(String(clause)) { return true }
            }
            guard let last = tail.last, !".!?。！？".contains(last) else { return false }
            if role == "tutor" {
                return reply && other.start >= start && time - end <= 1_200 && acknowledgments.count < 8
            }
            if let word = other.firstWord, next.first == "," && ["that", "and", "so", "then"].contains(word) { return true }
            // Measure the short gaps *around* the acknowledgment. Its
            // duration is speech and shouldn't count as student silence.
            if reply, other.start - end <= 600, time - max(end, other.end) <= 600, time - end <= 1_200 {
                // Live may start the continuing student fragment with
                // punctuation, as in “, then” or “. Um”. Keep independent
                // responses and commands as new turns.
                let resumed = next.drop(while: { $0.isWhitespace || ",.".contains($0) })
                let lead = resumed.prefix(while: \.isLetter).lowercased()
                guard !Self.separateTurnLeads.contains(lead) else { return false }
                let unfinished = tail.lowercased().split(whereSeparator: \.isWhitespace).last
                if let unfinished, ["the", "a", "an", "my", "our", "your", "their", "to", "of", "with", "and",
                                    "der", "die", "den", "dem", "das", "eine", "einen"].contains(String(unfinished)),
                   resumed.first?.isLetter == true || resumed.first?.isNumber == true { return true }
                if resumed.first?.isLowercase == true || ["um", "uh", "äh", "ähm"].contains(lead) { return true }
            }
            // A repeated word at a handoff, e.g. “stage [Stage] two”,
            // supplies no new information. A number, hint or a real
            // question from the other speaker always starts a new turn.
            guard let word = other.firstWord, time - end <= 600, next.first?.isLowercase == true else { return false }
            let repeatedWord = tail.lowercased().split(whereSeparator: { !$0.isLetter }).last.map(String.init)
            return repeatedWord == word
        }

        mutating func insert(_ part: Part, separator: Bool) {
            // Equal offsets can represent consecutive pieces of one word.
            // Keep their arrival order and the exact intervening whitespace.
            if let last = parts.last, last.start > part.start,
               let index = parts.firstIndex(where: { $0.start > part.start }) {
                parts.insert(part, at: index)
                reordered = true
                if !separator { ambiguous = true }
            } else {
                parts.append(part)
            }
            // Live sends spaces and punctuation with independent time spans,
            // sometimes over the first word on the other channel. Preserve
            // their position in the text, but only words occupy speech time.
            if !separator {
                start = min(start, part.start)
                end = max(end, part.end)
            }
            units += part.text.utf16.count
            dirty = true
        }

        mutating func markUncertain() {
            if !ambiguous { dirty = true }
            ambiguous = true
        }

        mutating func markOverlap(with other: UUID, from onset: Int, through time: Int) {
            let old = overlaps[other]
            let first = min(old?.start ?? onset, onset)
            let last = max(old?.end ?? time, time)
            // Only a changed boundary for this speaker needs a revision.
            if old == nil || (role == "tutor" ? last != old?.end : first != old?.start) { dirty = true }
            overlaps[other] = Overlap(start: first, end: last)
        }

        private func clearPrefix(of text: String) -> ClearPrefix? {
            guard role == "student", !ambiguous, !reordered, crossed == nil, overlaps.count == 1,
                  let boundary = overlaps.values.first?.start, boundary - start >= 1_000,
                  (1...800).contains(end - boundary) else { return nil }
            let spoken = parts.prefix { $0.start < boundary && $0.end <= boundary }
                .map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines)
            guard !spoken.isEmpty, spoken.utf16.count < text.utf16.count, text.hasPrefix(spoken) else { return nil }
            return ClearPrefix(length: spoken.utf16.count, beforeMs: boundary)
        }

        func cleanSuffix(of text: String) -> String? {
            guard role == "tutor", !ambiguous, !reordered, let overlapThrough,
                  let affected = parts.lastIndex(where: { $0.start < overlapThrough }),
                  affected + 1 < parts.count else { return nil }
            // Keep the entire overlapping fragment out, even when only
            // part of it was spoken simultaneously. Resume at the next
            // sentence boundary so a split word cannot start a task.
            let remainder = parts[(affected + 1)...].map(\.text).joined()
            func startsSentence(after c: Character, next: Character) -> Bool {
                if c.isNewline || "。！？".contains(c) { return true }
                // Spacing sometimes vanishes between transcript deltas.
                // Keep decimal points and fragments of words intact.
                return ".!?؟".contains(c) && (next.isWhitespace || next.isUppercase)
            }
            let tail: String
            if let last = parts[affected].text.trimmingCharacters(in: .whitespaces).last,
               let next = remainder.first, startsSentence(after: last, next: next) {
                tail = remainder.trimmingCharacters(in: .whitespacesAndNewlines)
            } else {
                guard let boundary = remainder.indices.first(where: { i in
                    let next = remainder.index(after: i)
                    return next < remainder.endIndex && startsSentence(after: remainder[i], next: remainder[next])
                }) else { return nil }
                tail = remainder[remainder.index(after: boundary)...].trimmingCharacters(in: .whitespacesAndNewlines)
            }
            guard tail != text, text.hasSuffix(tail), tail.contains(where: { $0.isLetter || $0.isNumber }) else { return nil }
            return tail
        }

        var text: String {
            parts.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines)
        }

        mutating func take(_ streamID: UUID) -> Phrase? {
            guard dirty else { return nil }
            dirty = false
            let text = self.text
            guard !text.isEmpty else { return nil }
            revision += 1
            let tail = cleanSuffix(of: text)
            return Phrase(id: id, streamID: streamID, revision: revision, role: role, text: text,
                          startMs: start, endMs: end, uncertain: ambiguous || overlapThrough != nil,
                          cleanTail: tail, cleanTailAfterMs: tail == nil ? nil : overlapThrough,
                          clearPrefix: clearPrefix(of: text), confirmationOverlap: briefOverlap,
                          acknowledgments: acknowledgments)
        }
    }

    private var streamID: UUID?
    private var drafts: [Draft] = []
    private var eventIDs = Set<String>()
    private var possibleMarkers: [String: [Part]] = [:]

    // Read the assembled output without publishing a phrase. Reordered
    // fragments and revisions belong to the same turn. A brief “mm-hm”
    // in the middle of the learner's answer shouldn't displace the question.
    var tutorCaption: Caption? {
        guard let index = drafts.lastIndex(where: {
            $0.role == "tutor" && !$0.briefAcknowledgment && !$0.incompleteMurmur &&
                !$0.incompleteConfirmation && !$0.confirmationBeforeClause
        }) else { return nil }
        let turn = drafts[index]
        var id = turn.id, text = turn.text
        guard let last = text.last else { return nil }
        // A cut-off reply should not float over the student's next turn.
        // A complete question can remain visible while they answer.
        if !".!?。！？؟".contains(last),
           let learner = drafts.last(where: { $0.role == "student" && !$0.listenerAcknowledgment }),
           learner.end >= turn.end || ("—–".contains(last) && turn.overlaps[learner.id] != nil) { return nil }
        // A long mid-clause pause may legitimately have published two
        // phrases. Link only the caption, never their evidence or routing.
        if index > 0, text.first?.isLowercase == true, !turn.ambiguous, turn.overlaps.isEmpty {
            let before = drafts[index - 1]
            if before.role == "tutor", (3_000...12_000).contains(turn.start - before.end),
               !before.ambiguous, before.overlaps.isEmpty, !before.briefAcknowledgment,
               let end = before.text.last, !".!?。！？؟—–".contains(end) {
                id = before.id
                text = before.text + " " + text
            }
        }
        // Repair missing sentence spaces on screen only. Keep the exact
        // delta text for revisions, prefix/suffix bounds and commands.
        text = text.replacing(/(?:\p{Ll}\.|[!?])(?=\p{Lu})/) { String($0.output) + " " }
        return Caption(id: id, text: text)
    }

    // A follow-up can be audible before its revision enters the journal.
    // Wait for that existing publication, never an extra silence interval.
    var hasUnpublishedSpeech: Bool { !possibleMarkers.isEmpty || drafts.contains(where: \.dirty) }
    private var closedThrough = -1
    private var delegatedThrough = -1
    private var idle: Task<Void, Never>?

    // The tool buffer is normally discarded once Tutor answers. Do not
    // discard the opening words of a follow-up around a cut-off reply.
    func continuesInterruptedInput(_ text: String, at offset: Double, after previous: Double) -> Bool {
        guard let time = Int(exactly: offset.rounded(.down)),
              let learner = drafts.suffix(2).last(where: { $0.role == "student" }),
              let tutor = drafts.suffix(2).last(where: { $0.role == "tutor" }),
              Double(learner.end) == previous.rounded(.up), tutor.end > learner.end else { return false }
        return learner.interruptedTail(across: tutor, with: text, at: time)
    }

    func begin(_ streamID: UUID) {
        reset()
        self.streamID = streamID
    }

    func reset() {
        idle?.cancel()
        idle = nil
        streamID = nil
        signoff = nil
        boardBridge = nil
        drafts.removeAll()
        eventIDs.removeAll()
        possibleMarkers.removeAll()
        closedThrough = -1
        delegatedThrough = -1
    }

    func add(role: String, text: String, start: Double, end: Double, eventID: String, checkingGroups: Bool) {
        guard let streamID, role == "student" || role == "tutor", !text.isEmpty,
              start >= 0, end >= start,
              let lower = Int(exactly: start.rounded(.down)),
              let upper = Int(exactly: end.rounded(.up)), upper > closedThrough else { return }
        let timed = start < end && text.contains { $0.isLetter || $0.isNumber }
        let part = Part(eventID: eventID, start: lower, end: upper, text: text,
                        speech: timed ? start..<end : nil)
        let other = role == "student" ? "tutor" : "student"
        if let marker = possibleMarkers[other]?.first, lower - marker.start > 1_500 {
            drainMarker(for: other)
            guard self.streamID == streamID else { return }
        }
        // Live can interleave the pieces of “[laugh]” with actual words on
        // the other channel. Hold only an isolated, bounded possible marker
        // for its own speaker. Never discard unknown or unfinished brackets.
        let held = possibleMarkers[role] ?? []
        guard eventID.isEmpty || (!eventIDs.contains(eventID) && !held.contains { $0.eventID == eventID }) else { return }
        let sound = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().replacing("‑", with: "-")
        let partialSound = role == "tutor" && ["mm-", "mm-h", "mm h"].contains(sound)
        if !held.isEmpty || text.contains("[") || partialSound {
            let parts = held + [part]
            if parts.count <= 16, text.utf8.count <= 40,
               lower >= (held.last?.start ?? lower), upper - (held.first?.start ?? lower) <= 1_500 {
                let raw = parts.map(\.text).joined()
                // A split backchannel can straddle the learner's next word.
                // Buffer only the unfinished sound, never the learner's audio.
                if role == "tutor", raw.utf8.count <= 20, upper - parts[0].start <= 600 {
                    let murmur = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                        .replacing("‑", with: "-").trimmingCharacters(in: CharacterSet(charactersIn: ".!"))
                    if ["mm-", "mm-h", "mm h"].contains(murmur) {
                        possibleMarkers[role] = parts
                        return
                    }
                    if ["mm-hm", "mm-hmm", "mm hm", "mm hmm"].contains(murmur) {
                        possibleMarkers[role] = nil
                        append(Part(eventID: eventID, start: parts[0].start, end: upper, text: raw), role: role)
                        if let i = drafts.lastIndex(where: { $0.role == role && $0.parts.last?.eventID == eventID }) {
                            let ids = held.map(\.eventID).filter { !$0.isEmpty }
                            drafts[i].acknowledgmentEvents.append(contentsOf: ids)
                            eventIDs.formUnion(ids)
                        }
                        return
                    }
                }
                let candidate = raw.drop(while: { $0.isWhitespace || ".,;:?!。，？！".contains($0) })
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if raw.utf8.count <= 40, candidate.first == "[" {
                    let name = candidate.dropFirst().trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                    let names = ["laugh", "laughs", "laughter", "chuckle", "chuckles", "chuckling"]
                    if name.last == "]", names.contains(name.dropLast().trimmingCharacters(in: .whitespacesAndNewlines)) {
                        possibleMarkers[role] = nil
                        let marker = Part(eventID: eventID, start: parts[0].start, end: upper, text: raw)
                        append(marker, role: role, annotation: true)
                        return
                    }
                    if names.contains(where: { $0.hasPrefix(name) }) {
                        possibleMarkers[role] = parts
                        return
                    }
                }
            }
            drainMarker(for: role)
            guard self.streamID == streamID else { return }
        }
        append(part, role: role, checkingGroups: checkingGroups)
    }

    private func drainMarker(for role: String) {
        guard let streamID, let parts = possibleMarkers.removeValue(forKey: role) else { return }
        for part in parts where self.streamID == streamID {
            append(part, role: role)
        }
    }

    private func append(_ part: Part, role: String, annotation: Bool = false, checkingGroups: Bool = false) {
        let lower = part.start, upper = part.end, text = part.text, eventID = part.eventID
        guard upper > closedThrough else { return }
        let value = text.replacingOccurrences(of: "\0", with: "\u{fffd}")
        let position = drafts.firstIndex(where: { $0.start > lower }) ?? drafts.count
        let separator = annotation || value.allSatisfy { $0.isWhitespace || ".,;:?!。，？！—–".contains($0) }
        // A microphone can send a lone space while the tutor is talking.
        // Separators can join existing words but never create a new speaker.
        let returning = position >= 2 && position == drafts.count && drafts[position - 2].role == role &&
            drafts[position - 1].role != role
        let continuing = returning && drafts[position - 2].canContinue(across: drafts[position - 1], with: value, at: lower)
        let interrupted = returning && !continuing && !separator &&
            drafts[position - 2].interruptedTail(across: drafts[position - 1], with: value, at: lower)
        // Use the speech timeline here. Packet delivery can pause and resume
        // even in the middle of a sentence.
        let gap = 3_000
        let maximum = 6_000
        let candidate: Int?
        if continuing || interrupted {
            candidate = position - 2
        } else if position > 0, drafts[position - 1].role == role, lower - drafts[position - 1].end < gap,
                  !drafts[position - 1].delegatedDrawing || lower < drafts[position - 1].end,
                  position < 2 || drafts[position - 2].crossed != drafts[position - 1].id ||
                    (drafts[position - 1].listenerAcknowledgment && lower - drafts[position - 1].end <= 400) {
            // A speaker returning after the other person has continued
            // cannot add new words to the earlier acknowledgment. The
            // new contribution needs its own overlap and timing checks.
            candidate = position - 1
        } else if position < drafts.count, drafts[position].role == role, drafts[position].start - upper < gap {
            candidate = position
        } else {
            candidate = nil
        }
        guard !separator || candidate != nil else { return }
        if let candidate, !drafts[candidate].dirty, annotation || value.allSatisfy(\.isWhitespace) { return }
        guard eventID.isEmpty || eventIDs.insert(eventID).inserted else { return }

        // Keep both pieces of long answers, but never assess a fragment of
        // one as if it were the student's entire contribution.
        let index: Int
        if let candidate, drafts[candidate].units + value.utf16.count <= maximum {
            index = candidate
            if continuing {
                if role == "student", drafts[index].crossed == nil, !separator { onJoinedAnswer?() }
                drafts[index].crossed = drafts[position - 1].id
            }
        } else {
            if let candidate { drafts[candidate].markUncertain() }
            let ambiguous = candidate != nil || position < drafts.count || lower < closedThrough
            drafts.insert(Draft(role: role, start: lower, end: upper, ambiguous: ambiguous), at: position)
            index = position
        }
        let clipped = value.utf16.count > maximum
        if clipped || text != value { drafts[index].markUncertain() }
        var fragment = value
        if clipped {
            // End at a complete Unicode scalar, including for non-BMP text.
            let prefix = value.utf16.prefix(maximum)
            let splitPair = prefix.last.map { (0xD800...0xDBFF).contains($0) } ?? false
            fragment = String(decoding: prefix.dropLast(splitPair ? 1 : 0), as: UTF16.self)
        }
        let resolvingMurmur = drafts[index].incompleteMurmur
        let resolvingConfirmation = !drafts[index].overlaps.isEmpty && drafts[index].incompleteConfirmation
        let afterConfirmation = drafts[index].confirmationBeforeClause
        let wasAcknowledgment = drafts[index].briefAcknowledgment
        drafts[index].insert(Part(eventID: eventID, start: lower, end: upper, text: fragment,
                                  speech: separator ? nil : part.speech), separator: separator)
        if resolvingMurmur, drafts[index].briefAcknowledgment, drafts[index].revision == 0,
           index > 0, drafts[index - 1].role == "student", drafts[index - 1].revision == 0 {
            // The first half alone was ambiguous. Resolve only the
            // unpublished pair, keeping all other uncertainty intact.
            let student = drafts[index - 1].id, tutor = drafts[index].id
            drafts[index - 1].overlaps.removeValue(forKey: tutor)
            drafts[index].overlaps.removeValue(forKey: student)
        }

        // A late question or clue may change the context of an answer the
        // client already saved. Publish uncertainty for that same answer ID.
        if !separator, role == "tutor", index + 1 < drafts.count,
           drafts[index + 1].role == "student", drafts[index + 1].revision > 0 {
            drafts[index + 1].markUncertain()
        }

        // If speech overlaps, the order in which the learner heard a hint
        // and supplied an answer is unknown. Revoke certainty on either side.
        let expanded = interrupted || resolvingConfirmation || afterConfirmation ||
            (wasAcknowledgment && !drafts[index].briefAcknowledgment)
        if expanded, role == "student", index > 0, drafts[index - 1].crossed == drafts[index].id {
            // “Yeah, but…” is an interruption. Revisit the whole interval,
            // including the first word that originally sounded neutral.
            drafts[index - 1].crossed = nil
        }
        for i in drafts.indices where i != index && drafts[i].role != role {
            let tutor = role == "tutor" ? index : i
            let student = role == "student" ? index : i
            // Timing is independent of interpretation. Either channel can
            // arrive first, even for an acknowledgment. Count one actual
            // shared interval per learner turn, never a gap between words.
            if !separator, !drafts[student].reportedOverlap, let interval = part.speech,
               drafts[i].start < upper, drafts[i].end > lower,
               let other = drafts[i].parts.last(where: { $0.speech?.overlaps(interval) == true })?.speech {
                drafts[student].reportedOverlap = true
                onSpeechOverlap?(interval.clamped(to: other))
            }
            guard drafts[i].crossed != drafts[index].id, drafts[index].crossed != drafts[i].id else { continue }
            // A correction can arrive one syllable at a time after the overlapping confirmation.
            let revisit = expanded || drafts[i].confirmationID == drafts[index].id
            guard !separator || revisit else { continue }
            let onset = interrupted ? drafts[position - 1].start : revisit ? drafts[index].start : lower
            let through = revisit ? drafts[index].end : upper
            if drafts[i].start < through && drafts[i].end > onset {
                if drafts[student].briefAcknowledgment || (!resolvingConfirmation && drafts[tutor].briefAcknowledgment) { continue }
                if drafts[tutor].acknowledgedOnly(atEndOf: drafts[student], checkingGroups: checkingGroups) {
                    if resolvingConfirmation, drafts[tutor].revision == 0, drafts[student].revision == 0 {
                        let studentID = drafts[student].id, tutorID = drafts[tutor].id
                        drafts[student].overlaps.removeValue(forKey: tutorID)
                        drafts[tutor].overlaps.removeValue(forKey: studentID)
                    }
                    if !drafts[student].briefOverlap { onBriefOverlap?() }
                    if !drafts[student].briefOverlap { drafts[student].dirty = true }
                    let confirmationID = drafts[tutor].id
                    drafts[student].confirmationID = confirmationID
                    continue
                }
                if drafts[student].confirmationID == drafts[tutor].id { drafts[student].confirmationID = nil }
                let otherStart = drafts[i].start, otherEnd = drafts[i].end
                let otherID = drafts[i].id, currentID = drafts[index].id
                drafts[i].markOverlap(with: currentID, from: onset, through: through)
                drafts[index].markOverlap(with: otherID, from: otherStart, through: otherEnd)
            }
        }

        // Keep subsequent syllables of this same question together, even
        // beyond the narrow window for identifying the initial crossover.
        // Set this only after recording uncertainty on both sides.
        if interrupted, role == "student", index == position - 2,
           drafts[index].overlaps[drafts[position - 1].id] != nil {
            let interruption = drafts[position - 1].id
            drafts[index].crossed = interruption
        }

        // Only the router can close a new delegation, after it has matched
        // the words and updated the learner's turn. A late correction to
        // an already published answer must invalidate its earlier reading.
        let revisesAnswer = role == "student" && drafts[index].revision > 0 &&
            (lower <= delegatedThrough || (separator && text.contains(where: { "?？".contains($0) })))
        let revisesContext = index + 1 < drafts.count && (drafts.last?.revision ?? 0) > 0
        // A planned next question can be verified as soon as its final
        // punctuation arrives, even when the learner answers immediately.
        let question = role == "tutor" &&
            value.trimmingCharacters(in: .whitespacesAndNewlines).last.map { "?？؟".contains($0) } == true
        // Publish the exact server-specified sign-off without waiting for
        // the idle flush. Only a verified receipt can authorize a finish.
        let complete = role == "tutor" && (index == drafts.count - 1 || enclosesAcknowledgment(at: index)) &&
            !annotation && possibleMarkers.isEmpty &&
            value.trimmingCharacters(in: .whitespacesAndNewlines).last.map { ".!。！".contains($0) } == true
        let ending = complete && matchesSignoff(drafts[index])
        // A board handoff ends in a statement. Publish it on punctuation,
        // just like a question. The server verifies the exact current task.
        let bridge = complete && !drafts[index].ambiguous && !drafts[index].reordered && {
            let tail = drafts[index].parts.suffix(100).map(\.text).joined()
            return announcesTransition(tail) || TutorSpeechRouting.requestsNextLine(tail, tutor: true) ||
                TutorSpeechRouting.workspaceAction(tail, tutor: true) != nil
        }()
        // A complete, punctuated Finish request can arrive without a
        // delegation or any answer from Live. Never act on a word prefix.
        let finish = role == "student" && index == drafts.count - 1 && !annotation && possibleMarkers.isEmpty &&
            drafts[index].units <= 160 && value.trimmingCharacters(in: .whitespacesAndNewlines).last.map {
                ".!?。！？".contains($0)
            } == true && TutorSpeechRouting.explicitFinish(drafts[index].parts.map(\.text).joined())
        // A complete request is actionable without waiting for a provider
        // delegation or for the other speaker to start talking.
        let visual = role == "student" && index == drafts.count - 1 && !annotation && possibleMarkers.isEmpty &&
            !drafts[index].ambiguous && !drafts[index].reordered && drafts[index].overlapThrough == nil && {
                let punctuated = value.trimmingCharacters(in: .whitespacesAndNewlines).last.map { ".!?。！？؟".contains($0) } == true
                // A trailing explanation can grow by many fragments.
                // Expedite it once and still publish a completed revision
                // promptly, including a change of mind.
                if drafts[index].publishedVisualRequest { return punctuated }
                guard punctuated || drafts[index].units <= 420 else { return false }
                return TutorSpeechRouting.completeVisualRequest(drafts[index].parts.map(\.text).joined())
            }()
        if visual { drafts[index].publishedVisualRequest = true }
        publish(includeLast: revisesAnswer || revisesContext || question || bridge || ending || finish || visual,
                settled: ending || bridge)
    }

    func announcesTransition(_ text: String) -> Bool {
        matchesFinalLine(text, expected: boardBridge) || TutorSpeechRouting.announcesWorkspace(text) ||
            boardBridge != nil && TutorSpeechRouting.announcesNextTask(text)
    }

    private func matchesSignoff(_ draft: Draft) -> Bool {
        guard !draft.ambiguous, !draft.reordered else { return false }
        if draft.overlapThrough != nil {
            guard let tail = draft.cleanSuffix(of: draft.text) else { return false }
            return matchesFinalLine(tail, expected: signoff)
        }
        return matchesFinalLine(draft.parts.suffix(80).map(\.text).joined(), expected: signoff)
    }

    func canSettleReply(_ phrase: Phrase) -> Bool {
        if !phrase.uncertain { return true }
        guard let tail = phrase.cleanTail, let boundary = phrase.cleanTailAfterMs,
              phrase.startMs <= boundary, boundary < phrase.endMs,
              tail.last.map({ ".!。！".contains($0) }) == true else { return false }
        return matchesFinalLine(tail, expected: signoff)
    }

    func isCurrentCommand(_ phrase: Phrase) -> Bool {
        guard streamID == phrase.streamID, let last = drafts.last(where: { $0.role == "student" }) else { return false }
        return last.id == phrase.id && last.revision == phrase.revision && !last.dirty &&
            !last.ambiguous && !last.reordered && !last.briefOverlap && last.overlapThrough == nil && possibleMarkers.isEmpty
    }

    private func settledAnswer(_ learner: Draft, endingAt offset: Double) -> String? {
        guard possibleMarkers.isEmpty, learner.role == "student", !learner.dirty,
              Double(learner.end) == offset.rounded(.up), !learner.ambiguous,
              !learner.reordered, learner.overlapThrough == nil else { return nil }
        return learner.text
    }

    // A provider boundary can publish the complete turn before Live replies.
    // Never use a partial delegation, overlapping audio or an earlier turn.
    func delegatedAnswer(endingAt offset: Double) -> String? {
        guard let learner = drafts.last, learner.revision > 0, !learner.briefOverlap,
              learner.end <= delegatedThrough else { return nil }
        return settledAnswer(learner, endingAt: offset)
    }

    // A first Tutor word may still be a backchannel inside the answer.
    func answeredTurn(endingAt offset: Double) -> String? {
        guard let reply = drafts.last, reply.role == "tutor", reply.revision == 0,
              let learner = lastSpeaker(in: drafts.dropLast()), learner.crossed != reply.id,
              !reply.mayInterrupt(learner) else { return nil }
        return settledAnswer(learner, endingAt: offset)
    }

    private func matchesFinalLine(_ text: String, expected: String?) -> Bool {
        guard let expected, !expected.isEmpty, expected.utf8.count <= 400 else { return false }
        let sentence = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { ".!。！？?؟\n".contains($0) }).last.map(String.init) ?? ""
        func normalized(_ text: String) -> String {
            text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.init(charactersIn: ".!。！")))
                .lowercased().replacing("’", with: "'").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        }
        return normalized(sentence) == normalized(expected)
    }

    func publishWorkspaceCue() {
        guard let last = drafts.last, last.role == "tutor", !last.ambiguous, !last.reordered,
              last.overlapThrough == nil, possibleMarkers.isEmpty else { return }
        publish(includeLast: true, settled: true)
    }

    // The creation request is bound to this exact published caption. Even
    // within the usual three-second gap, new speech after returning control
    // is a separate explanation. Overlapping corrections can still revise it.
    func separateDrawingContinuation(after phrase: Phrase) {
        guard phrase.streamID == streamID, phrase.role == "tutor", let last = drafts.last,
              last.id == phrase.id, last.revision == phrase.revision, !last.dirty else { return }
        drafts[drafts.count - 1].delegatedDrawing = true
    }

    func boundary(through offset: Double) {
        guard streamID != nil, offset >= 0, let limit = Int(exactly: offset.rounded(.down)),
              limit >= delegatedThrough, limit > closedThrough else { return }
        if let held = possibleMarkers["student"]?.first, held.start <= limit { drainMarker(for: "student") }
        delegatedThrough = limit
        if let last = lastSpeaker(in: drafts[...]), last.role == "student", last.start <= limit {
            publish(includeLast: true)
        }
    }

    // Keep an acknowledgment as its own transcript entry, while treating
    // the learner who continued through it as the last actual speaker.
    private func lastSpeaker(in turns: ArraySlice<Draft>) -> Draft? {
        guard let last = turns.last, last.role == "tutor",
              let learner = turns.dropLast().last, learner.role == "student",
              last.briefAcknowledgment || learner.overlaps[last.id] != nil,
              learner.crossed == last.id, learner.end >= last.end else { return turns.last }
        return learner
    }

    /// Call before changing lesson ownership or closing the connection.
    func flush(endingConnection: Bool = false) {
        drainMarker(for: "tutor")
        drainMarker(for: "student")
        publish(includeLast: true, closing: true, endingConnection: endingConnection)
    }

    func advance(after question: Phrase) {
        guard streamID == question.streamID else { return }
        // The question has already been asked on this peer. Keep every
        // following word, including the first syllable of an early answer.
        while let first = drafts.first, first.id == question.id || first.end <= question.endMs {
            let retired = drafts.removeFirst()
            for part in retired.parts where !part.eventID.isEmpty { eventIDs.remove(part.eventID) }
            eventIDs.subtract(retired.acknowledgmentEvents)
            if retired.id == question.id { break }
        }
        closedThrough = max(closedThrough, question.endMs)
        possibleMarkers = possibleMarkers.filter { ($0.value.first?.start ?? -1) >= closedThrough }
    }

    private func enclosesAcknowledgment(at index: Int) -> Bool {
        guard index + 1 < drafts.count else { return false }
        let tutor = drafts[index], reaction = drafts[index + 1]
        return tutor.role == "tutor" && tutor.crossed == reaction.id && reaction.revision == 0 &&
            reaction.listenerAcknowledgment && tutor.start < reaction.start && tutor.end >= reaction.end
    }

    // Keep an interleaved “yeah” / “, true” open while acoustic offsets
    // still allow another fragment. No timer delays questions or controls.
    // Once enclosed, only the complete tutor turn goes through routing.
    private func foldAcknowledgments(includeLast: Bool) {
        guard drafts.count >= 2 else { return }
        for i in (0..<(drafts.count - 1)).reversed() where enclosesAcknowledgment(at: i) {
            guard includeLast || i + 2 < drafts.count || drafts[i].end - drafts[i + 1].end > 400 else { continue }
            let reaction = drafts.remove(at: i + 1)
            drafts[i].acknowledgments.append(Acknowledgment(text: reaction.text, startMs: reaction.start, endMs: reaction.end))
            drafts[i].acknowledgmentEvents.append(contentsOf: reaction.parts.map(\.eventID).filter { !$0.isEmpty })
            drafts[i].crossed = nil
            drafts[i].dirty = true
        }
    }

    private func publish(includeLast: Bool, closing: Bool = false, settled: Bool = false,
                         endingConnection: Bool = false) {
        guard let streamID else { return }
        idle?.cancel()
        idle = nil
        foldAcknowledgments(includeLast: includeLast)
        var output: [Phrase] = []
        // Wait for words, never a fixed silence interval. A delegation,
        // explicit flush or command still closes both sides immediately.
        // A late overlap with an already published phrase must revoke its
        // previous interpretation immediately, even during a split word.
        // A student can already have an earlier revision on file when a
        // brief confirmation interrupts the last word. Keep the extension
        // on the same ID. Don't delay corrections to ambiguous overlaps.
        let provisional = drafts.count >= 2 && drafts[drafts.count - 1].mayInterrupt(drafts[drafts.count - 2])
        let count = includeLast ? drafts.count : max(0, drafts.count - (provisional ? 2 : 1))
        for index in 0..<count {
            if var phrase = drafts[index].take(streamID) {
                phrase.endedWithConnection = endingConnection && index == drafts.count - 1 && phrase.role == "student"
                output.append(phrase)
            }
        }
        // Keep a small window for late fragments, including revisions to
        // the question that preceded the current answer.
        let keep = closing ? 0 : 6
        while drafts.count > keep {
            let retired = drafts.removeFirst()
            closedThrough = max(closedThrough, retired.end)
            // Earlier packets are rejected by time even after their IDs
            // are retired. Bound deduplication to the retained speech.
            for part in retired.parts where !part.eventID.isEmpty {
                eventIDs.remove(part.eventID)
            }
            eventIDs.subtract(retired.acknowledgmentEvents)
        }
        if closing {
            closedThrough = max(closedThrough, delegatedThrough)
        } else if drafts.last?.dirty == true {
            // Idle publication can deliver an unpunctuated Finish request.
            // A later continuation still revises this same phrase.
            idle = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                guard !Task.isCancelled, let self, self.streamID == streamID else { return }
                self.idle = nil
                self.publish(includeLast: true, settled: true)
            }
        }
        for phrase in output {
            guard self.streamID == streamID else { return }
            onPhrase?(phrase)
        }
        // Only a completed learner phrase can issue this command. A stream
        // of partial words, an exit flush, or a stale revision cannot.
        if !closing, self.streamID == streamID, possibleMarkers.isEmpty,
           let command = output.last(where: { $0.role == "student" }),
           let student = drafts.last(where: { $0.role == "student" }),
           command.id == student.id, command.revision == student.revision,
           !command.uncertain, !student.reordered, !student.dirty,
           TutorSpeechRouting.explicitFinish(command.text) {
            onFinishRequest?(command)
        }
        // A spoken conclusion may follow a typed message or an earlier
        // summary on the same channel. Neither requires previous microphone
        // input. A follow-up still needs a specific preceding learner turn.
        // Never run this on a save, assessment, command or flush.
        if settled, self.streamID == streamID, let reply = output.last, reply.role == "tutor",
           reply.id == drafts.last?.id, possibleMarkers.isEmpty {
            let previous = lastSpeaker(in: drafts.dropLast())
            let learner = previous?.role == "student" ? previous?.parts.map(\.text).joined() : nil
            onSettledReply?(reply, learner)
        }
    }
}
