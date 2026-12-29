import Foundation

/// Interpret complete utterances. The session controller owns the pending
/// choice and must still check its identity before changing the lesson.
nonisolated enum TutorSpeechRouting {
    private static func phrase(_ text: String) -> String {
        text.lowercased().replacing("’", with: "'").replacing("‘", with: "'")
            .replacing(",", with: " ").split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }

    private static let listenerReplies: Set<Substring> = [
        "yes", "yeah", "yep", "okay", "ok", "right", "exactly", "correct", "mm", "mhm",
        "mm-hm", "mm-hmm", "uh-huh", "ja", "genau", "stimmt", "oui", "sí", "sim", "sì"
    ]

    // Only while Tutor is already speaking. A stand-alone proposition
    // such as “true” can answer a question and must never match by itself.
    static func listenerAcknowledgment(_ text: String) -> Bool {
        guard text.utf16.count <= 32 else { return false }
        let words = text.lowercased().replacing("’", with: "'")
            .split { $0.isWhitespace || ".,!。！，".contains($0) }
        guard let first = words.first, words.count <= 3 else { return false }
        if ["mm hm", "mm hmm", "uh huh", "that's right", "that's true", "got it", "makes sense",
            "i see", "alles klar", "ja das stimmt"].contains(words.joined(separator: " ")) { return true }
        return listenerReplies.contains(first) && words.dropFirst().allSatisfy { $0 == "true" || listenerReplies.contains($0) }
    }

    // Keep quotes, questions and any additional clauses visible to the
    // whole-utterance match. “Sure, but ...” is not permission to switch.
    static func acceptsGoal(_ text: String) -> Bool {
        guard text.utf16.count <= 120, !text.contains(where: \.isNewline) else { return false }
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！"))
        return [
            "yes", "yes please", "yes let's", "yes next goal", "yes please continue", "yes move on",
            "yes go ahead", "yes let's move on", "sure", "sure please", "sure let's move on", "sure go ahead",
            "yeah", "yep", "sounds good", "go ahead", "let's do it", "let's move on", "lets move on",
            "move on", "move on please", "next goal", "next goal please", "go to the next goal",
            "move on to the next goal", "ja", "ja bitte", "ja gerne", "gerne", "klar",
            "nächstes lernziel", "weiter zum nächsten lernziel", "lass uns weitermachen"
        ].contains(reply)
    }

    static func skipsGoal(_ text: String) -> Bool {
        guard text.utf16.count <= 140, !text.contains(where: \.isNewline) else { return false }
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!?。！？"))
        let lead = #"^(?:(?:well|please|okay|ok|yes|sure|yeah) )?(?:(?:can we|could we|let's|lets|i want to|i'd like to) )?(?:please )?"#
        let command = #"(?:move on(?: to the next (?:one|topic|goal))?|skip(?: this| this one| this topic| this question)?|(?:go to the )?next (?:topic|goal))"#
        let german = #"(?:weiter zum nächsten (?:thema|lernziel)|nächstes (?:thema|lernziel)|überspringen|(?:können wir |lass uns )(?:das )?überspringen)"#
        return matches(reply, lead + command + #"(?: please| now| or what's next)?$"#)
            || matches(reply, "^(?:bitte )?" + german + "(?: bitte)?$")
    }

    /// Only the final invitation counts. A mention, a question *about*
    /// the material or a choice of two topics cannot authorize “yes”.
    static func goalOffered(_ output: String, topic: String) -> Bool {
        // A hyphenated word in a topic title may be two words in speech.
        // Don't erase other symbols, such as a minus sign in an equation.
        func spokenForm(_ value: String) -> String {
            phrase(value.replacingOccurrences(of: #"(?<=\p{L})[-‐‑](?=\p{L})"#, with: " ", options: .regularExpression))
        }
        let name = spokenForm(topic)
        guard !name.isEmpty, name.utf16.count <= 200 else { return false }
        let message = output.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!?。！？"))
        let last = message.split(whereSeparator: { "!?。！？\n".contains($0) }).last
        guard let last else { return false }
        let words = spokenForm(String(last))
        let target = NSRegularExpression.escapedPattern(for: name)
        let invitation = #"(?:want to|do you want to|would you like to|ready to|are you ready to|shall we|should we|can we)"#
        let next = #"(?:move on to|go on to|switch to|continue with|continue to|try another part of|explore|tackle|try|study|start|cover)"#
        let start = #"(?:^|[.]\s+)(?:(?:now|so|okay|ok|great|also) )?"#
        let english = start + "(?:" + invitation + " " + next + #"|want another part of|(?:are you )?ready for(?: another part of)?) "# +
            target + #"(?: next| now)?$"#
        let german = start + #"(?:bist du bereit für|bereit für|(?:sollen wir|wollen wir|möchtest du) (?:jetzt )?(?:mit|zu)) "# +
            target + #"(?: weitermachen| übergehen| wechseln)?$"#
        return matches(words, english) || matches(words, german)
    }

    /// A yes to a question about a picture is still an answer. Only act on
    /// one explicit offer from the tutor to provide a particular visual.
    static func acceptsActivity(_ text: String, after tutor: String) -> Bool {
        guard text.utf16.count <= 64, !text.contains(where: \.isNewline) else { return false }
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！"))
        guard ["yes", "yes please", "yes go ahead", "sure", "sure please", "sure go ahead",
               "yeah", "yep", "go ahead", "please do", "sounds good", "ja", "ja bitte",
               "ja gerne", "gerne", "klar"].contains(reply) else { return false }
        let output = tutor.trimmingCharacters(in: .whitespacesAndNewlines)
        guard output.last == "?" || output.last == "？" else { return false }
        let before = output.dropLast()
        guard !before.contains(where: { "?？".contains($0) }),
              let final = before.split(whereSeparator: { ".!。！\n".contains($0) }).last else { return false }
        let offer = phrase(String(final))
        guard offer.utf16.count <= 240,
              !matches(offer, #"\b(?:or|instead|rather|not|don't|which|move on|switch|oder|statt|nicht|wechseln)\b"#) else { return false }

        let invitation = #"(?:(?:would you like|do you want|want) me to|shall i|should i|can i|could i)"#
        let show = #"(?:draw|sketch|make|create|build|put up|show|open|bring up|display|generate|give)(?: you)?"#
        let subject = #"(?:(?:this|that|it|these|those|them) (?:as|on|in|with) )?"#
        let visual = #"(?:graph|diagram|table|chart|sketch|drawing|canvas|board|timeline|number line|scatter plot|workspace|passage|slider|stepper|interactive (?:activity|model|comparison|exercise)|builder|sorting task|movable pieces|draggable pieces)"#
        let object = #"(?:a |an |one |the )(?:(?:small|simple|quick|interactive|blank|labelled|labeled|bar|line|comparison|visual) ){0,3}"# + visual
        let prefix = #"^(?:(?:now|so|okay) )?(?:"# + invitation + " " + show + " " + subject +
            #"|(?:would you like|do you want|want) to see )"#
        if matches(offer, prefix + object + #"(?: (?:of|for|to|showing|comparing|with|on|about|that|from) .+| now)?$"#) {
            // A second offered action makes the intended choice ambiguous.
            return !matches(offer, #"\b(?:and|then) (?:also )?(?:draw|show|start|make|open|create|"# + object + #")\b"#)
        }
        let german = #"^(?:soll ich|möchtest du dass ich) (?:dir )?ein(?:e|en)? (?:(?:kleine|kurze|einfache)[ns]? )?"#
        return matches(offer, german + #"(?:graphen|tabelle|diagramm|skizze|zeitstrahl) (?:erstellen|zeigen|zeichnen|öffnen|erstelle|zeige|zeichne|öffne)$"#)
    }

    // Narrow, conditional teaching cues for a Live response which can begin
    // before a journal receipt arrives. Never authorize a lesson operation.
    enum Adjustment: String {
        case challenge, relevance, clarify, unfamiliar, distinction, generalization, example, thinkingAloud, missingForm
        case condition, audioRepair, checkExpression

        var c21Cue: String? {
            switch self {
            case .challenge:
                "If the learner found that obvious, leave the repeated question. Use the verified follow-up when ready, otherwise a genuinely harder decision."
            case .relevance:
                "If they question relevance, give one concrete reason this matters and move on within the topic. Drop incidental details."
            case .clarify:
                "If the question was confusing, clarify just the decision with a concrete case. No extra difficulty or diagnosis."
            default:
                nil
            }
        }

        var cue: String? {
            switch self {
            case .challenge:
                "If still too easy, increase the challenge on this skill. Keep their reasoning and original problem."
            case .relevance:
                "Give a concrete reason if useful. Drop incidental details."
            case .clarify:
                "Clarify the decision concretely unless they have since answered."
            case .unfamiliar:
                "If still unfamiliar, explain the idea plainly. Leave them a manageable part if needed."
            case .missingForm:
                "Check what was asked. Request only a required expression or reason still missing."
            case .condition:
                "If their clue locates a candidate, what distinguishes it from the alternative?"
            case .audioRepair:
                "Repeat only the missed part with the same givens once, unless they go on to answer."
            case .checkExpression:
                "Check equivalence against the givens. Ask neutrally about any discrepancy."
            case .distinction, .generalization:
                "Check the whole claim. If a distinction remains open, keep the sound part and try one contrast in their example. Drop this if corrected."
            case .example:
                "Consider what their example or method already demonstrates."
            case .thinkingAloud:
                nil
            }
        }
    }

    static func asksForTime(_ text: String) -> Bool {
        guard text.utf16.count <= 160 else { return false }
        let words = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！？?…"))
        let duration = #"(?:(?:a|one|another|just a|a few|some|more|\d+) )?(?:(?:little|bit of|more) )?(?:moments?|minutes?|seconds?|time|sec)"#
        let request = #"(?:(?:wait|hold on|hold up|hang on|pause|stop)(?: (?:wait|hold on|please))*|let me (?:think|finish|work|try)(?: (?:it|this|that|first|for a moment))?|(?:give me|i need|can i have) "# + duration +
            #"|(?:just )?(?:one|a) (?:moment|minute|second|sec)|warte|einen moment|gib mir (?:einen moment|etwas zeit)|lass mich (?:überlegen|nachdenken))"#
        return matches(words, #"^(?:(?:please|can you|could you|just|bitte) )*"# + request +
                       #"(?: (?:please|bitte|to (?:think|finish|work|try)(?: (?:it|this|that|it out|on this))?))*$"#)
    }

    static func revisesClaim(_ words: String, version: TutorVoiceVersion? = nil) -> Bool {
        let text = phrase(String(words.suffix(180)))
        // An unfinished restart needs room. Once the learner has continued,
        // "I mean" alone says nothing about whether they withdrew a claim.
        let restart = version?.uses022Teaching == true ? #"\bi mean\b[\p{P}\s]*$"# : #"\bi mean\b"#
        return matches(text, restart) ||
            matches(text, #"\b(?:i (?:meant|take that back|was wrong)|no (?:wait|actually|that's wrong)|let me (?:correct|change) that|ich meinte|ich korrigiere)\b"#)
    }

    static func adjustment(_ words: String) -> Adjustment? {
        let text = phrase(String(words.suffix(180)))
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!?,… "))
        guard text.count >= 6 else { return nil }
        if asksToRepeat(text) { return .audioRepair }
        if matches(text, #"^(?:(?:well|so|um|uh|okay|also|ähm) )*(?:(?:how (?:can|could|would) i(?: tell| know| do that)?|what (?:would|should) i|wie (?:soll|kann) ich(?: das erkennen)?)|let me think)$"#) {
            return .thinkingAloud
        }
        if matches(text, #"\b(?:is (?:that|this|it) (?:really |even )?relevant|why (?:does (?:this|that) matter|is (?:this|that) important)|what'?s the point of (?:this|that)|ist (?:das|es) (?:überhaupt |wirklich )?(?:relevant|wichtig))$"#) {
            return .relevance
        }
        if matches(text, #"\b(?:(?:rephrase|clarify) (?:that|this|the question|that question)|what (?:exactly )?(?:are you asking|do you mean)|(?:this|that|your|the) question (?:(?:is|was) (?:really |so |very )?(?:unclear|confusing)|makes no sense|doesn't make (?:any )?sense)|was (?:genau )?meinst du|die frage (?:ist (?:unklar|verwirrend)|ergibt keinen sinn))$"#) {
            return .clarify
        }
        if matches(text, #"\b(?:no shit|(?:that|this|it)(?:'s| is| was) (?:just |so |really |way )?(?:obvious|trivial|too easy|too simple)|you (?:just |already )?(?:gave|told) me the answer|i already answered (?:that|this)|give me (?:something|a question) harder|das ist (?:doch |viel )?(?:zu einfach|zu leicht|offensichtlich))$"#) {
            return .challenge
        }
        let statement = text.replacingOccurrences(of: #"^(?:(?:well|so|um|uh|oh|actually|okay|ähm|also) )+"#,
                                                  with: "", options: .regularExpression)
        if matches(statement, #"\b(?:we|i) (?:haven't|have not|hadn't|had not|never|have never|didn't|did not) (?:really |even |ever |yet )*(?:worked on|covered|learned|learnt|done|studied|seen|gone over|been taught|talked about|heard of) (?:that|this|it|these|those)(?: one| topic| term| concept)?(?: before| yet| in class| at all| so far)*$|\bdas haben wir (?:noch )?nicht (?:gemacht|gelernt|behandelt)$"#) {
            return .unfamiliar
        }
        if matches(statement, #"\b(?:learn|teach|explain|start|go over)(?: \w+){0,5} from (?:scratch|the beginning|the basics)$"#) {
            return .unfamiliar
        }
        if matches(statement, #"^(?:(?:i(?:'m| am) )?(?:(?:really|quite|entirely) )?not sure|(?:i )?(?:don't know|do not know|have no idea|can't remember)|no idea|i(?:'ve| have) never heard of (?:this|that|it)(?: before)?|(?:this|that) is new to me|ich bin (?:mir )?nicht sicher|ich weiß (?:es )?nicht|keine ahnung|das kenne ich nicht|no lo sé|je ne sais pas|non lo so|não sei)$"#) {
            return .unfamiliar
        }
        // These are reasons to listen carefully, never classifications of
        // the learner. A precise equality may be exactly the right answer.
        if matches(text, #"\b(?:except (?:for|when|if)|only (?:if|when|exception|case|time)|(?:it|they|that|this|there|you|we) (?:can |would |will )?(?:never|always)|always (?:has|does|is)|never (?:has|does|is)|no matter (?:what|how)|in every case|under no circumstances|without exception|ausser wenn|außer (?:wenn|bei)|nur wenn|immer wenn)\b"#)
            || matches(text, #"\b(?:always|never|every|all|none|only|necessarily|must|can't|cannot|immer|nie|alle)\b.{0,110}\b(?:i guess|i suppose|i think|probably|maybe|not sure|glaube ich|vielleicht)\b"#) {
            return .generalization
        }
        if matches(text, #"\b(?:(?:is|are|means?) (?:basically |exactly |simply )?(?:the same(?: thing)? as|identical to|interchangeable with|always|never)|which is (?:basically |just )?the \p{L}{3,}|there'?s no difference between|must (?:always|therefore)|(?:ist|sind) (?:genau )?(?:das gleiche wie|dasselbe wie|immer|nie))\b"#) {
            return .distinction
        }
        if matches(text, #"\b(?:for (?:example|instance)|an? example (?:is|would be)|two (?:different )?meanings|in (?:my|our) case|could also mean|zum beispiel|beispielsweise)\b"#) {
            return .example
        }
        return nil
    }

    // Only expedites saving a complete announcement. The server checks
    // identity and actual delivery before authorizing a board change.
    static func announcesWorkspace(_ output: String) -> Bool {
        matches(phrase(String(output.suffix(210))),
                #"(?:^|[.!。！:：—–]\s*)(?:(?:now|so|okay|next) )?(?:let's (?:look at|try|use|go to|switch to|move to)|(?:i'll|i will|let me) (?:show|bring up|open|draw|put up)|here(?:'s| is)) (?:you )?(?:(?:a|the|our) )?(?:next|new|another|following|different) (?:graph|diagram|board|workspace|table|plot|chart|sketch|drawing)(?: now| together| on (?:the|your) (?:board|screen))?[.!。！]*$"#)
    }

    // This only flushes a complete statement for verification. A cue
    // cannot authorize a transition or open a board by itself.
    static func announcesNextTask(_ output: String) -> Bool {
        matches(phrase(String(output.suffix(210))),
                #"(?:^|[.!。！:：—–]\s*)(?:(?:now|so|okay|then|next) )?(?:let's|let us|we'll|we will|time to) (?:go to|move (?:on )?to|turn to|switch to|tackle|look at|try|take|work on|start|explore|consider|discuss) (?:(?:the |our )?next (?:task|example|exercise|problem|question|part|case|activity|visual)|.{1,100} on (?:the|your) (?:screen|board))(?: now| together)?[.!。！]*$"#)
    }

    static func unfinishedTransition(_ text: String) -> Bool {
        let output = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: " .!…:—-"))
        guard !output.contains(where: { "?？؟".contains($0) }) else { return false }
        return matches(output, #"(?:^|[.!。！]\s*)(?:next in this topic|next (?:question|task|exercise)|the next (?:question|task) is|nächste frage|als nächstes)$"#)
    }

    // Handle a delegated request for orientation or a conclusion without a
    // second teaching call. Neither of these speech matches can end the call.
    // Keep an isolated “done” available for submitting work on the board.
    enum SessionControl {
        case status, finish

        func instruction(signoff: String?) -> String {
            switch self {
            case .status:
                return "Briefly answer what is covered or still open. Keep the lesson open. No quiz or delegation."
            case .finish:
                let ending = signoff.map { "End separately with “\($0)”" } ?? "Use the agreed sign-off."
                return "If still finishing, briefly connect their work to the goal. " + ending +
                    " No question, grade, offer or delegation. Stay silent if interrupted, waiting or already concluded."
            }
        }
    }

    /// Only direct, whole-utterance requests can press Finish on the
    /// learner's behalf. Status questions, quotations, ending just the
    /// call and asking to wrap up a thought keep their separate meanings.
    static func explicitFinish(_ text: String) -> Bool {
        guard text.utf16.count <= 160, !text.contains(where: \.isNewline) else { return false }
        // A permission question still needs an answer. Match the entire
        // statement before stripping punctuation for direct commands.
        let statement = text.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if matches(statement, #"^(?:(?:okay|ok|thanks|thank you|please),? )*you can (?:close|end|finish) (?:the|this|our) (?:session|lesson)(?: now)?(?:,? (?:please|thanks|thank you))?[.!。！]?$"#) { return true }
        let value = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！"))
        let lead = #"(?:(?:okay|ok|thanks|thank you|please) )*"#
        let ask = #"(?:(?:can|could) (?:you|we)|would you)"#
        let request = lead + "(?:(?:" + ask + #"|let'?s) (?:please )?)?"#
        let target = #"(?:(?:the|this|our) )?(?:(?:tutoring|tutor|study) )?(?:session|lesson)"#
        let command = "(?:(?:close|end|finish|stop|wrap up) " + target + "|(?:open|show|go to) (?:the )?session review)"
        if matches(value, "^" + request + command + #"(?: now| please| thanks| thank you)*$"#) { return true }
        if matches(value, "^" + lead + ask + " (?:please )?" + command + #"(?: now)?(?: please)?\?$"#) { return true }
        return matches(value, #"^(?:bitte )?(?:beende|schließe|schliesse) (?:bitte )?(?:die|diese) (?:stunde|sitzung|lektion)(?: jetzt)?(?: bitte)?$"#) ||
            matches(value, #"^(?:termina (?:la )?(?:sesión|clase)|encerre (?:a )?(?:sessão|aula))(?: por favor)?$"#) ||
            matches(value, #"^termine (?:la )?(?:séance|leçon)(?: s'il te plaît)?$"#) ||
            matches(value, #"^termina (?:la )?(?:sessione|lezione)(?: per favore)?$"#)
    }

    static func sessionControl(_ text: String) -> SessionControl? {
        guard text.utf16.count <= 200, !text.contains(where: \.isNewline) else { return nil }
        if explicitFinish(text) { return .finish }
        let words = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！？?¿¡…"))
            .replacingOccurrences(of: #"^(?:(?:well|so|wait|uh|um|oh|hey|right|okay|ok|alright|actually|please|thanks|thank you|also|bitte) )+"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"(?: (?:please|thanks|thank you|then|bitte|danke|por favor|s'il te plaît|per favore))+$"#, with: "", options: .regularExpression)
        let lesson = #"(?:the|this|our) (?:tutoring )?(?:lesson|session)"#
        let done = #"(?:(?:is|was) (?:this|that) (?:really |already )?(?:it|all|everything)|are we (?:almost |already |nearly )?(?:done|finished|through))"#
        if matches(words, #"^(?:where are we(?: (?:now|in (?:the|this) (?:lesson|session|topic)))?|how much time (?:is left|do we have left)|what(?:'s| is) left in (?:this|the) (?:lesson|session|topic)|wo stehen wir(?: jetzt)?)$"#) ||
            matches(words, "^" + done + "(?: for (?:today|now)| (?:for|with) " + lesson + "| already| yet| here)?$") ||
            matches(words, "^(?:is (?:it|" + lesson + #") (?:already |almost )?(?:over|complete|done|finished)|does that mean we(?:'re| are) (?:done|finished))$"#) ||
            matches(words, #"^(?:war(?:'s| es) das|ist das alles|sind wir (?:jetzt |schon )?fertig|ist (?:die (?:stunde|sitzung)|das) (?:schon )?vorbei)(?: schon| für heute)?$"#) ||
            matches(words, #"^(?:eso (?:es|era) todo|(?:ya )?hemos terminado|c'est (?:tout|fini)|(?:est-ce qu')?on a fini|è (?:tutto|finita)|abbiamo finito|é só isso|acabamos)(?: por hoy| pour aujourd'hui| per oggi| por hoje)?$"#) {
            return .status
        }
        let ask = #"(?:(?:can we|could we|can you|could you|let'?s|we can|i want to|i'd like to) (?:please |just )?)?"#
        let finish = "(?:(?:stop|end|close|finish|wrap up) " + lesson + "|(?:stop|end|finish|wrap up) (?:here|for today|for now)|end it here|wrap (?:it |this )?up|finish up)"
        if matches(words, "^" + ask + finish + "(?: now)?$") ||
            matches(words, #"^i(?:'m| am) done (?:for today|with (?:the|this) (?:session|lesson))$"#) ||
            matches(words, #"^(?:(?:lass uns|können wir) (?:hier aufhören|(?:die|diese) (?:stunde|sitzung) beenden)|beende (?:die|diese) (?:stunde|sitzung))$"#) ||
            matches(words, #"^(?:(?:termina|terminemos) la (?:sesión|clase)|(?:termine|terminons) la (?:séance|leçon)|(?:termina|terminiamo) la (?:sessione|lezione)|(?:encerre|vamos encerrar) a (?:sessão|aula))$"#) {
            return .finish
        }
        return nil
    }

    /// An idle gap is insufficient on its own. Only prompt after complete
    /// instructional feedback that gave the learner no next step.
    static func needsHandoff(after text: String, learner: String) -> Bool {
        let output = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let student = phrase(learner)
        guard !student.isEmpty, !isConversationControl(student), !skipsGoal(student),
              let end = output.last, (".!。！".contains(end) && !output.hasSuffix("..")) || unfinishedTransition(output),
              !output.contains(where: { "?？؟".contains($0) }) else { return false }
        let teaching = phrase(output)
        let meta = #"\b(?:diagnostics?|transcript|microphone|mute|unmute|recording|voice mode|voice connection|sharing|diagnosemodus|mikrofon)\b"#
        guard !matches(student, meta), !matches(teaching, meta) else { return false }
        let pause = #"\b(?:wait|pause|hold on|let me (?:think|work|finish|figure)|(?:give me|i need|can i have) (?:a |some |more )?(?:moment|minute|second|time)|one (?:minute|second|moment)|warte|einen moment)\b"#
        let wrap = #"\b(?:thanks|thank you|stop|i'm done|that'?s (?:all|enough)|wrap (?:up|this|it)|(?:finish|end|leave it) (?:there|here|now)|danke|aufhören|keine fragen|genug)\b"#
        let noQuestion = #"\b(?:no (?:more |further )?(?:questions?|follow[- ]?ups?|quiz)|(?:don't|do not) (?:ask|quiz|want)|without (?:a |any )?(?:questions?|follow[- ]?up))\b"#
        let onlyAnswer = #"\b(?:(?:only|just) (?:answer|give|tell|explain|show|(?:want )?the answer)|(?:answer|explanation|solution) only|(?:give|tell|show) me (?:only|just)|nothing else|nur (?:die antwort|erklären))\b"#
        guard !matches(student, pause), !matches(student, wrap), !matches(student, noQuestion),
              !matches(student, onlyAnswer) else { return false }
        let closing = #"\b(?:take your time|when you're ready|i'll|i will|let's (?:stop|pause)|we(?: can| will|'ll) (?:stop|pause|finish|end|wrap up|leave it)|all done|we're done|that (?:wraps|completes|finishes|concludes)|(?:session|lesson) (?:ends|finishes|concludes) (?:here|there)|that's (?:all|it for)|you can stop|nimm dir zeit|ich warte|wir sind fertig|für heute machen wir hier schluss|on s'arrête|por hoy terminamos|per oggi ci fermiamo|por hoje ficamos)\b"#
        guard !matches(teaching, closing) else { return false }
        if unfinishedTransition(output) { return true }
        guard !containsInvitation(output) else { return false }
        // Require an actual statement, excluding short confirmations,
        // clipped fragments, and promises to perform a future action.
        let verbs = "is|are|was|were|has|have|had|can|means|shows|gives|tells|makes|describes|explains|suggests|fits|matches|includes|indicates|identifies"
        let other = "starts|lasts|happens|occurs|depends|changes|stays|ist|sind|war|waren|hat|zeigt|bedeutet|dauert"
        return teaching.split(separator: " ").count >= 4 &&
            matches(teaching, #"\b(?:"# + verbs + "|" + other + #"|(?:that|it|there)'s|you(?:'ve| correctly) \p{L}+)\b"#)
    }

    private static let promptWords = Set("""
        what which where why when who how do does did is are can should would was wie wo wer warum welche welcher welches welchen
        add adjust apply build calculate change check choose circle classify compare complete connect consider contrast convert
        decide define derive describe determine discuss distinguish drag draw enter estimate evaluate explain fill find finish
        give highlight identify imagine label link list look make mark match move name open pick place plot point predict put
        read rewrite say select set show simplify sketch solve sort state subtract summarize summarise suppose tap tell think
        trace try type use write zeig zeige nenn nenne erklär erkläre zieh ziehe wähle berechne beschreibe verbinde zeichne
        tippe vergleiche markiere gib begründe
        """.split(whereSeparator: \.isWhitespace))

    private static func containsInvitation(_ output: String) -> Bool {
        let invitation = #"\b(?:your turn|over to you|up to you|any questions|would you|could you|can you|will you|shall we|let's|want to|ready to|ready for|you (?:can|could|should|need to|try)|i can (?:show|give|draw)|ich möchte dass du|willst du|kannst du|du bist dran)\b"#
        if matches(phrase(output), invitation) { return true }
        // Live can punctuate a question as a statement or put the task
        // before a closing sentence. Inspect every clause.
        let lead: Set<Substring> = ["now", "then", "next", "please", "so", "and", "first", "jetzt", "nun", "bitte"]
        return output.lowercased().split(whereSeparator: { ".!,:;。！，：；\n—".contains($0) }).contains { clause in
            let words = clause.split(whereSeparator: \.isWhitespace).drop(while: { lead.contains($0) })
            if words.starts(with: ["on", "the", "board"]) || words.starts(with: ["on", "the", "graph"]) { return true }
            guard let first = words.first else { return false }
            return promptWords.contains(first)
        }
    }

    // A conservative early cue while the learner still has the floor.
    // Only the journal can decide whether to accept a spoken transition.
    static func acknowledgesExplanation(_ answer: String, question: String) -> Bool {
        guard !question.isEmpty, answer.utf16.count <= 100,
              matches(phrase(question), #"\b(?:does (?:that|this|it|the)(?: \w+){0,4} make sense|is (?:that|this|it)(?: \w+){0,3} (?:clear|clearer|making sense)|(?:do you|did you) (?:understand|follow|get it|see why)|macht das sinn|ist das klar|hast du das verstanden)\b"#) else { return false }
        return onlyAcknowledges(phrase(answer))
    }

    private static func onlyAcknowledges(_ reply: String) -> Bool {
        guard reply.utf16.count <= 140 else { return false }
        let words = reply.split { $0.isWhitespace || ".!。！".contains($0) }.joined(separator: " ")
        return matches(words, #"^(?:(?:ah|oh|um|uh|yes|yeah|yep|okay|ok|right|sure|thanks|thank you|of course|(?:got it|i see|i get it|i follow|i understand(?: that| it)?|(?:that |it )?makes sense(?: to me)?)(?: now)?|it does|i do|ja|genau)(?: |$))+$"#)
    }

    static func answerCheck(_ text: String, to prompt: String) -> Adjustment? {
        guard !prompt.isEmpty, text.utf16.count <= 240 else { return nil }
        let task = phrase(prompt).split(whereSeparator: { ".!?。！？".contains($0) }).last.map(String.init) ?? ""
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!?,… "))
            .replacingOccurrences(of: #"^(?:(?:well|so|um|uh|maybe|i think|i guess|probably) )+"#,
                                  with: "", options: .regularExpression)
        let extremum = #"\b(?:minimum|maximum|extremum|turning point|tiefpunkt|hochpunkt)\b"#
        let value = #"\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b"#
        if matches(task, #"\b(?:why|justify|what makes|what evidence)\b.*\b(?:not just|alone|instead|enough|sufficient|rather than)\b"#),
           matches(reply, value + #".{1,160}"# + value),
           !matches(reply, #"\b(?:because|therefore|otherwise|could|would|might|if|implies|ensures|requires|must|need|cannot|can't|doesn't|does not|even|despite|rather|instead|different|change\w*|still|only|not)\b"#) {
            return .missingForm
        }
        if (matches(reply, extremum) || (matches(task, extremum) && matches(task, #"\b(?:why|feature|what tells|how|justify|warum)\b"#))),
           matches(reply, #"\b(?:zero|0|null|stationary|critical point|x[- ]?axis)\b"#),
           !matches(reply, #"\b(?:sign change|changes? (?:its )?sign|negative .{0,40}positive|positive .{0,40}negative|increas\w* .{0,40}decreas\w*|decreas\w* .{0,40}increas\w*|below .{0,40}above|above .{0,40}below|second derivative|concav\w*|vorzeichenwechsel|not enough|doesn't mean|not necessarily|insufficient|could also|might|candidate|possible)\b"#) {
            return .condition
        }
        if matches(task, #"\b(?:in terms of|expression|formula|equation)\b"#),
           matches(reply, #"^(?:as|when) \S+ (?:approaches|tends to|goes to) \S+ .{1,65}\b(?:becomes?|gets?|comes?|moves?) (?:closer|nearer) to\b"#),
           !matches(reply, #"[=+×÷^]|\b(?:plus|minus|times|divided by|over|actually|instead|i mean)\b"#) { return .missingForm }
        if matches(reply, #"[=+×÷^]|\b(?:because|since|therefore|plus|times|divided by|squared|weil|denn)\b"#) { return nil }
        if matches(task, #"\b(?:(?:what|which|give|write|state|find|derive|tell me|work out) (?:is |do you get for |the |an? |simplified |general |exact )*(?:expression|formula|equation|function|rule)|(?:express|write|represent|give|describe)\b.{0,100}\bin terms of|(?:welche[nr]? |gib |nenne )(?:den |die )?(?:term|ausdruck|formel|gleichung))\b"#),
           matches(reply, #"^(?:(?:as|when) \S+ (?:approaches|tends to|goes to) \S+ )?(?:(?:it|that|this|(?:the )?(?:value|result|answer|slope|ratio|quotient|expression)) (?:just )?(?:approaches|tends to|gets (?:closer|close) to|goes to|converges to)|the limit is|(?:es|das) (?:geht gegen|nähert sich)|der grenzwert ist) \S+(?: \S+){0,4}$"#) { return .missingForm }
        // A single variable may well be correct. Verify it before offering
        // the next task, without declaring any gap or denying credit.
        if matches(reply, #"^(?:(?:it's|it is|just|the answer is) )?[a-z]$"#),
           matches(task, #"\b(?:simplif\w*|expression|in terms of|reduce\w*|what (?:remains|is left) after|vereinfach\w*)\b"#) { return .checkExpression }
        return matches(task, #"\b(?:why|justify|give (?:a|your|one) reason|what evidence|how (?:can|do|did|would) you (?:know|tell|justify|support|decide)|warum|begründe)\b"#) &&
            matches(reply, #"^(?:(?:it's|it is|the answer is) )?(?:yes|no|true|false|right|wrong|correct|incorrect|ja|nein|richtig|falsch|[+-]?\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)$"#) ? .missingForm : nil
    }

    static func asksToRepeat(_ text: String) -> Bool {
        let value = phrase(text).replacingOccurrences(of: #"\s+\[(?:mouth noise|noise|inaudible|silence|breathing)\]?$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!?,… "))
        return matches(value, #"^(?:(?:well|sorry|okay|ok|um|oh|wait|please|can you|could you|would you|will you|did you|just|bitte) )*(?:(?:you|it|the audio|your voice) (?:just |got |were |was )*(?:cut (?:off|out)|broke up)|i (?:didn't|did not|couldn't|could not) (?:hear|catch) (?:you|that|the (?:last part|end|question))|ask (?:me )?(?:your |the |that )?question again|(?:say|repeat|finish) (?:that|it|the last part|(?:your|the|that) question|what you were saying)(?: again)?|say that one more time|wiederhol (?:das|die frage))(?: please| sorry| thanks)?$"#)
    }

    static func visualTail(_ text: String) -> Bool {
        matches(phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!… ")),
                #"^(?:(?:maybe |hopefully )?(?:(?:that |it |this )?helps|(?:that |it )?would help)(?: me| a bit| a little)?|please|thanks|thank you|bitte|das hilft|compar(?:e|ing) (?:the|these|those) two)$"#)
    }

    static func asksToSeeCurrentWork(_ words: String) -> Bool {
        let text = phrase(words).trimmingCharacters(in: CharacterSet(charactersIn: ".!?,… "))
        return matches(text, #"^(?:(?:hey|now|please|okay|so) )*(?:(?:can|could|would) you (?:please |now )?)?(?:see|check|look at|review|take a look at) (?:my (?:drawing|sketch|graph|curve|line|plot|work)|what i(?:'ve| have)? (?:drawn|drew|sketched|plotted))(?: please| now)?$"#)
    }

    static func discussingSketch(_ words: String) -> Bool {
        let text = phrase(String(words.suffix(600)))
        // An explicit request for a new visual still wins, even after the
        // student has described their own drawing.
        if matches(text, #"(?:^|[.!?]\s*|\b(?:(?:can|could|would|will) you|please|i (?:want|need) you to|instead) )(?:please |just |also |like |maybe )*(?:draw|plot|sketch|graph|give|create|add|show|overlay|highlight|put|display|write|bring|open|make)\b|\b(?:blank|empty|new|clean|editable) (?:board|canvas|sketchpad|axes|graph)\b"#) { return false }
        return matches(text, #"\b(?:i(?:'m| am) (?:(?:going|trying) to )?|i (?:can |can't |cannot |will |want to |would like to |just )?|i'll |i'd like to |let me |can i )(?:draw(?:ing)?|drew|sketch(?:ed|ing)?|plot(?:ted|ting)?)\b|\b(?:my (?:drawing|sketch|graph|curve|line|plot)|what i(?:'ve| have)? (?:drawn|drew|sketched|plotted)|meine (?:zeichnung|skizze))\b"#)
    }

    /// Allow a silent option for Live. This neither switches tasks nor
    /// assesses an answer. Don't release it on the first token of a request.
    static func canOfferNextTask(_ text: String, complete: Bool, requireAttempt: Bool = false) -> Bool {
        let caption = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = caption.last, !"?？؟…,:;—–".contains(last), !caption.hasSuffix(".."),
              complete || ".!。！".contains(last) else { return false }
        // A speaker can search for a word or question their own answer.
        // Require an independent explanation after their *last* question.
        // A question followed by a pause or a backchannel still waits.
        let lastQuestion = caption.lastIndex { "?？؟".contains($0) }
        let value = phrase(lastQuestion.map { String(caption[caption.index(after: $0)...]) } ?? caption)
        guard value.contains(where: { $0.isLetter || $0.isNumber }),
              !matches(value, #"\b(?:(?:can|could|did|do) you (?:still |actually |just )?(?:hear|catch|get) (?:me|that|it|what i (?:just )?said|my (?:answer|question))|(?:i'm|i am) back|are you (?:still )?there|go back)(?: please| now)?[.!?… ]*$"#),
              !isConversationControl(value), !acceptsGoal(value), !skipsGoal(value), !visualTail(value),
              !listenerAcknowledgment(value), !onlyAcknowledges(value), !discussingSketch(text),
              !requestsNextLine(value, tutor: false) else { return false }
        if let signal = adjustment(value), signal != .distinction && signal != .example { return false }
        var words = value.trimmingCharacters(in: CharacterSet(charactersIn: ".!。！？?… "))
        if requireAttempt {
            // A greeting can otherwise hide a request from the checks below.
            words = words.replacingOccurrences(of: #"^(?:(?:hey|hi|hello|hallo|sorry)[\s.!…—–-]+)+"#,
                                               with: "", options: .regularExpression)
        }
        words = words
            .replacingOccurrences(of: #"^(?:(?:well|right|so|oh|um|uh|yeah|okay|ok|actually|maybe|like|also|ähm|ja) )+"#,
                                  with: "", options: .regularExpression)
        if requireAttempt {
            let request = #"^(?:teach me|walk me through|(?:i (?:need|want|would like)|i'd like) (?:help|to learn|you to)|(?:what|where|why|how)'s)\b"#
            guard !words.isEmpty, !matches(words, request),
                  !matches(words, #"(?:\p{L}-| (?:my|our|your|is|are|was|were|if))$"#) else { return false }
        }
        // A learner can think aloud and then give an answer in the same
        // caption. Only the new statement can release the silent option.
        if matches(words, #"^(?:how (?:can|could|would) i (?:tell|know)|what (?:exactly )?(?:do you mean|are you asking)|(?:that|this|your|the) question (?:makes no sense|doesn't make (?:any )?sense))\b"#) {
            guard let boundary = words.range(of: #"[.?!…]+|\s+(?:well|i think|i would|for example)\s+"#,
                                             options: .regularExpression) else { return false }
            words = words[boundary.upperBound...].trimmingCharacters(in: .whitespaces)
            guard words.split(separator: " ").count >= 4 else { return false }
        }
        if lastQuestion != nil {
            guard words.split(separator: " ").count >= 4,
                  matches(words, #"[=+×÷^]|\b(?:because|since|therefore|instead|which means|that means|so that|it follows|implies|is|are|was|were|has|have|would|could|must|can't|cannot|doesn't|does not|it's|that's|there's|weil|deshalb|ist|sind)\b"#)
            else { return false }
        }
        // A restatement or a request for clarification is still about
        // this question. Don't prime Live to change tasks mid-sentence.
        let lead = #"^(?:(?:but|and|so|then) )?"#
        let question = #"(?:what|why|how|where|when|which|who) (?:exactly |even |actually )?(?:am|is|are|was|were|can|could|should|would|do|does|did|will|have)"#
        let clarification = #"(?:am|was) i|(?:are|were|have) (?:we|you)|(?:is|does) (?:it|that|this|there)|(?:do|did|can|could|would|should) (?:i|we|you)"#
        if matches(words, lead + "(?:" + question + "|" + clarification + #")\b"#) { return false }
        if matches(words, #"\b(?:because|therefore|but|and|or|the|of|to|with|um|uh)$"#) { return false }
        if matches(words, #"^(?:are|is|i want|let's|let's stop|give|let|sind wir|ist das|(?:that|this|your|the) question(?: makes| is| doesn't)?|for example|an example)$"#) { return false }
        if matches(words, #"^(?:well|ok|okay|yes|no|right|so|oh|maybe|like|please|wait|stop|hold on|i|i'm|i am|i think|i guess|i mean|i don't|i do not|i'm not|can|could|would|what|how|why|the|a|an|it|it is|it's|that|that is|that's|because|ich|ich denke|also|ja|nein)$"#) { return false }
        if matches(words, lead + #"(?:please|help|explain|clarify|show me|repeat|let me|give me|tell me|i (?:just )?(?:don't|do not) (?:know|understand|get)|i(?:'m| am) (?:not sure|confused|stuck)|wait|pause|stop|hold on|skip|finish|kannst du|ich weiß nicht|warte|bitte)\b"#) { return false }
        return true
    }

    static func checksVisibleAnswer(_ text: String) -> Bool {
        let value = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！？?"))
        return matches(value, #"^(?:(?:can you|could you|would you|please|just|now) )*(?:check (?:this|that|it|my (?:answer|work|model))|is (?:this|that|it|my (?:answer|work|model)) (?:good|correct|right|okay|ok|enough))(?: please| now)?$"#)
    }

    static func endsWithBoardCheck(_ text: String) -> Bool {
        let last = phrase(text).split { ".!?。！？؟".contains($0) }
            .last?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return matches(last, #"^(?:is (?:that|this|it|my (?:work|answer|model)) (?:good|correct|right|okay|ok|enough)|does (?:that|this|it) (?:work|look (?:good|right|correct))|ist (?:das|es) (?:so )?(?:richtig|gut)|stimmt das)(?: now| so)?$"#)
    }

    static func isMuteCommand(_ reply: String) -> Bool {
        matches(reply, #"^(?:(?:please|can you|could you|bitte) )?(?:mute me|(?:mute|turn off) (?:my |the )?(?:mic|microphone)|mikrofon stummschalten)(?: please| bitte)?$"#)
    }

    static func isConversationControl(_ text: String) -> Bool {
        if sessionControl(text) != nil || asksForTime(text) { return true }
        guard text.utf16.count <= 140 else { return false }
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!。！"))
        if matches(reply, #"^(?:(?:sorry|please|bitte|entschuldigung) )*(?:(?:can|could) you )?(?:continue|go on|finish what you were saying|mach weiter|fahr fort|continúa|continuez|continua|prossiga)(?: (?:sorry|please|bitte|entschuldigung))*$"#) { return true }
        if ["ok", "okay", "okay okay", "sure", "thanks", "thank you", "ok thanks", "okay thanks",
            "got it", "i get it", "makes sense", "that makes sense", "alles klar", "danke",
            "verstanden", "hey", "hi", "hello", "hallo", "um", "uh", "hmm", "mhm"].contains(reply) { return true }
        let stop = #"stop (?:voice|voice mode|listening|sharing|sharing (?:the |my )?(?:board|photo|camera)|video|the camera)"#
        let call = #"end (?:voice|voice mode|the call)|hang up|disconnect voice|turn off (?:video|(?:my |the )?camera)"#
        let flag = "flag this moment|mark this moment for diagnostics"
        let german = "markiere diese stelle|sprachmodus beenden|leg auf|freigabe beenden|kamera aus"
        let commands = [stop, call, flag, german].joined(separator: "|")
        return isMuteCommand(reply) || matches(reply, #"^(?:(?:please|can you|could you|bitte) )?(?:"# + commands + #")(?: please| bitte)?$"#)
    }

    private static func respondsToPractice(_ reply: String) -> Bool {
        if ["yes", "sure", "ok", "yeah", "okay", "yes please", "do it", "try it", "do that",
            "that sounds good", "sounds good", "go ahead", "yes let's do it", "yes let's try it",
            "no", "no thanks", "not now", "later", "stay here", "keep going", "continue",
            "stay with this", "stick with this", "ja", "gerne", "nein", "weiter"].contains(reply) { return true }
        return matches(reply, #"^(?:no|not now|no thanks) (?:just )?(?:stay|continue|keep|help|explain|show|walk|stick)\b"#)
            || matches(reply, #"^(?:(?:can we|let's|please) )?(?:practice|practise|try) (?:that|this|it)(?: first)?$"#)
    }

    private static func requestsReturn(_ reply: String) -> Bool {
        let start = #"^(?:(?:can we|let's|please) )?"#
        let problem = #"(?: to (?:the |my )?(?:original |current )?(?:question|task|problem|exercise))?"#
        return matches(reply, start + #"(?:back|go back|get back|take me back|return)"# + problem + "$")
            || matches(reply, #"^zurück(?: zur aufgabe| zum problem)?$"#)
    }

    /// Only considered when Live has requested delegation. A word like
    /// “graph” or “study” in the learner's explanation is never enough.
    static func needsTool(_ text: String, awaitingProblem: Bool, practiceOffered: Bool, inDetour: Bool,
                          hasPaper: Bool = false, topicOverviews: Bool = false) -> Bool {
        let reply = phrase(text).trimmingCharacters(in: CharacterSet(charactersIn: ".!?。！？"))
        guard !reply.isEmpty else { return false }
        if practiceOffered && !inDetour && !text.contains(where: { "?？".contains($0) }) && respondsToPractice(reply) { return true }
        if inDetour && (skipsGoal(text) || requestsReturn(reply)) { return true }
        guard !isConversationControl(text), !acceptsGoal(text) else { return false }
        if awaitingProblem { return !skipsGoal(text) }
        // Keep punctuation until after identifying the requested action.
        // A separate clause may ask for a visual after a clarification.
        if workspaceAction(text, tutor: false, hasPaper: hasPaper, topicOverviews: topicOverviews) != nil { return true }
        if hasPaper, discussingSketch(text) { return false }
        guard !matches(reply, #"\b(?:don't|do not|never mind|nevermind|cancel that|forget it|doch nicht|vergiss es)\b"#) else { return false }
        let intro = #"^(?:(?:please|hey|well|yes|sure|okay|ok) )?"#
        let start = intro + #"(?:(?:can you|could you|would you|can we|could we|let's|lets|i want to|i'd like to|help me) )?(?:please )?"#
        if requestsVerification(reply, start: start) { return true }
        if !inDetour && matches(reply, start + #"(?:practi[cs]e|drill|do (?:an?|one|some) (?:short )?(?:exercise|practice) (?:on|with)) .+$"#) {
            return true
        }
        guard !matches(reply, #"\b(?:nicht|kein(?:e|en)?|ohne)\b"#) else { return false }
        let german = #"^(?:bitte )?(?:(?:kannst du|könntest du|können wir|lass uns) )?(?:bitte )?"#
        if matches(reply, german + #"(?:zeichne|zeichnen|skizziere|skizzieren|visualisiere|überprüfe|prüfe|berechne|beweise|zitiere|markiere)\b"#)
            || (matches(reply, #"^(?:bitte|kannst du|könntest du|können wir|zeige?|erstelle?|wo|was|wie) "#)
                && matches(reply, #"\b(?:diagramm|graph|graphen|tabelle|skizze|tafel|notizen|quelle|lehrbuch|zeichnen|berechnen|überprüfen|nachschlagen)\b"#)) {
            return true
        }
        return !inDetour && matches(reply, #"^(?:können wir|lass uns|ich möchte) (?:erst |zuerst )?.+ (?:üben|trainieren)$"#)
    }

    enum WorkspaceAction { case illustrate, restore, exercise, clear }

    /// Only meaningful while the displayed board has more lines to reveal.
    /// A question about the next step or a promise conditional on the
    /// learner's answer must leave that step hidden.
    static func requestsNextLine(_ words: String, tutor: Bool) -> Bool {
        guard words.utf16.count <= 160, !words.contains(where: \.isNewline) else { return false }
        let text = phrase(words).trimmingCharacters(in: CharacterSet(charactersIn: tutor ? ".!。！" : ".!?。！？"))
        guard text.hasSuffix("step") || text.hasSuffix("line") || text.hasSuffix("please") || text.hasSuffix("now") else { return false }
        let lead = #"(?:(?:now|so|then|okay|ok|yes|yeah|sure|please) )*"#
        let action = #"(?:show(?: me| us| you)?|reveal|display|add|write(?: out)?|bring up|(?:go|move)(?: on)? to) "#
        let target = #"(?:the )?next (?:step|line)(?: please| now)?$"#
        if tutor {
            // Short feedback can precede a separate commitment. A question,
            // quotation or condition anywhere in the turn rules that out.
            guard !text.contains(where: { "?？؟“”\"„«»".contains($0) }),
                  !matches(text, #"(?:^|[\s:])'\p{L}|\b(?:if|unless|until|when|once|provided|assuming|suppose|whether|don't|do not|never|won't|will not|cancel that|forget it|say|said|says|quote|repeat)\b"#)
            else { return false }
            let commitment = #"(?:let's|let us|let me|i'll|i will|we'll|we will|i'm going to) (?:now |just )?"#
            return matches(text, #"(?:^|[.!。！]\s*)"# + lead + commitment + action + target)
        }
        let request = #"(?:(?:(?:can|could|would|will) (?:you|we)|let me|let's) )?(?:please |just )*"#
        return matches(text, "^" + lead + request + action + target)
            || matches(text, "^" + lead + #"(?:(?:can|could) (?:i|we) (?:please )?(?:see|have|get) )?"# + target)
    }

    private static let screenDestination = #"\b(?:on[- ]?screen|(?:on|onto) (?:(?:the|my|our|your|this|a) )?(?:screen|board|white ?board|canvas)|(?:in|into|on|onto) (?:(?:the|my|our|your|this|a|shared) )*(?:note ?book|page)|visually|in writing)\b"#
    private static let graphic = #"\b(?:figures?|graphs?|plots?|curves?|(?:tangent|secant)(?: line)?s?|diagrams?|tables?|charts?|boards?|white ?boards?|canvases|canvas|sketch(?:es)?|drawings?|workspaces?|number lines?|timelines?|axes|arrows?|points?|coordinates?|highlights?|equations?|expressions?|derivations?|calculations?|expansions?|numerators?|denominators?|quotients?|substitutions?|algebra|intermediate steps?|worked steps?|step[- ]by[- ]step|passages?|sliders?|steppers?|selectable (?:phrases?|excerpts?)|interactive|visuals?|illustrations?|functions?|comparisons?|lines?|slopes?|pictures?|formula(?:s|e)?|(?:chemical )?reactions?|particle models?|activit(?:y|ies)|builders?|movable pieces|sorting tasks?|fractions?|latex)\b"#

    /// An early journal flush only. Keep the entire caption for routing so
    /// a later cancellation or a quote can still invalidate the request.
    static func completeVisualRequest(_ words: String) -> Bool {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = text.last else { return false }
        if ".!?。！？؟".contains(last) {
            return requestsNextLine(text, tutor: false) || workspaceAction(text, tutor: false) != nil ||
                workspaceAction(text, tutor: false, hasPaper: true) == .restore
        }
        // Most fragments end mid-word. Only inspect the whole request
        // after a definite reference, a destination or a reason boundary.
        // A bare noun may still be followed by the expression to draw.
        let tail = text.suffix(240)
        let end = tail.suffix(60).lowercased()
        if end.contains(/\b(?:this|that|the same) (?:function|curve)$/) ||
            (end.contains(/(?:screen|board|canvas|notebook|page|visually|writing)$/) && matches(end, screenDestination + "$")) {
            return workspaceAction(text, tutor: false) == .illustrate
        }
        guard let reason = tail.firstMatch(of: /(?i)\s+(?:because|since|['’]cause|so (?:that )?(?:i|we) can)\b/) else { return false }
        let request = text[..<reason.range.lowerBound]
        guard request.contains(/(?i)\b(?:show|see|give|display|put|bring|draw|plot|graph|sketch|write|create|make|build|open|visuali[sz]e|editable|interactive)\b/),
              workspaceAction(String(request), tutor: false) == .illustrate else { return false }
        return workspaceAction(text, tutor: false) == .illustrate
    }

    private static let spokenOverview = #"\b(?:(?:(?:just|only) )?out loud|(?:just |only )?(?:verbally|orally)|in words only|(?:no|without|not)(?: a| the| on| on the)? (?:table|visual|screen|display)|just say|(?:we|i)(?:'ve| have)? (?:already |just )?(?:done|covered|learned|discussed|missed|did wrong|got wrong)|(?:let me|i want to) try (?:it )?first|my (?:progress|performance|results|mistakes|scores|feedback|grades|abilities|options)|the feedback)\b"#

    // A named list or overview is an explicit request to keep a reference
    // in view. Narrating an example, imagining a sound or quoting a request
    // must not change the workspace.
    static func requestsOverview(_ words: String) -> Bool {
        guard words.utf16.count <= 420 else { return false }
        let text = phrase(words)
        guard !matches(text, spokenOverview),
              !matches(text, #"["“”«»]|\b(?:don't|do not|not|never mind|nevermind|actually no|forget it|cancel|interactive|editable|sortable|draggable)\b"#)
        else { return false }
        let lead = #"^(?:(?:ok|okay|well|so|yes|please|now|first|just|actually|hey|um|uh|wait) ){0,5}(?:(?:can|could|would|will) you )?(?:(?:please|just|also|like|maybe|um|uh) ){0,4}"#
        let ask = #"(?:(?:give|show|make|write|display|put(?: up)?|bring up) (?:me |us )?|(?:compare|summari[sz]e) |(?:can|could) (?:i|we) (?:please |just )?(?:see|get|have) |i'd like (?:to see )?|i (?:need|want) )(?:like |just )?"#
        // Keep named and numbered requests aligned with tutor-overview.ts.
        // Allow a short qualifier after a count, never an arbitrary clause.
        let qualifier = #"(?:(?:all(?: of)?|the|these|those|different|main|other) ){0,4}(?:[\p{L}-]{2,36}'s )?"#
        let numbered = #"(?:\d+|two|three|four|five|six) (?:(?!(?:and|or|to|of|for|my|our|your|more|other) )[\p{L}-]{2,36}(?:'s)? ){0,2}"#
        let kinds = qualifier + "(?:" + numbered + #")?(?:stages|phases|types|kinds|terms|concepts|theories|categories|differences|ideas)\b"#
        let examples = #"(?:(?:one |concrete |short |an? )?examples? (?:of|for) (?:each of )?)(?:each (?:stage|phase|type|kind|term|concept|theory|category|idea)\b|"# + kinds + ")"
        let members = "(?:" + kinds + "|" + examples + ")"
        let list = #"list (?:out )?"# + members
        let table = #"(?:list of |table (?:of |with |about |comparing |listing |that compares |(?:showing|that shows|where (?:i|we) can see) (?:what )?))"#
        let reference = #"(?:(?:an?|the) (?:(?:quick|brief|small|short|simple|visual|little) )?)?(?:overview\b|comparison table\b|"# + table + members + ")"
        let inTable = kinds + #" (?:side by side )?in a (?:small |comparison )?table\b"#
        return matches(text, lead + "(?:" + list + "|" + ask + "(?:" + reference + "|" + inTable + "))")
    }

    // “Ich lese und zeichne …” describes the learner's own work. The
    // same verb at the beginning of a sentence can be an imperative.
    private static func asksForGermanDrawing(_ text: String) -> Bool {
        let start = #"(?:^|[.!?;]\s*)(?:(?:ja|bitte|dann|also|okay) ){0,3}"#
        let direct = start + #"(?![^.!?]{0,160}\b(?:nicht|kein(?:e|en|em|er|es)?|nie(?:mals)?)\b)"#
        let visual = #"\b(?:graphen|diagramm|skizze|tabelle|zeichnung)\b"#
        let imperative = #"(?:zeichne|skizziere|visualisiere|markiere)(?:n sie)? (?!ich\b|[^.!?;]{1,140} auf(?:[.!?;]|$))\S"#
        if matches(text, direct + imperative) ||
            matches(text, direct + #"(?:zeige?|erstelle) (?!ich\b)[^.!?;]{0,80}"# + visual) { return true }

        // A modal question needs a target and a final drawing verb.
        // "Kannst du gut zeichnen?" only asks about ability.
        let ask = #"(?:(?:kannst|könntest|würdest) du|können wir) "#
        let question = direct + ask + #"(?![^.!?;]{0,140}\b(?:wie|ob|was|helfen|erklären|sagen|beibringen|zu zeichnen)\b)"#
        let object = #"(?:das|es|ihn|sie|beide|etwas|alles|[^.!?; ]+ [^.!?;]{1,130}) "#
        let draw = object + #"(?:(?:ein)?zeichnen|skizzieren|visualisieren)"#
        let show = #"[^.!?;]{0,80}"# + visual + #"[^.!?;]{0,60} (?:zeigen|erstellen|machen)"#
        return matches(text, question + "(?:" + draw + "|" + show + #")(?: bitte)?(?:[.!?]|$)"#)
    }

    // Ignore a reported instruction even when the transcript supplies
    // just a comma instead of quotation marks. The two languages can mix.
    private static func reportsVisualRequest(_ text: String) -> Bool {
        let report = #"\b(?:if i (?:say|ask)|said|asked|asks|says?|reads?|sag(?:e|t|te)|gesagt|frag(?:e|t|te)|lautet|gelesen)[: ]+"#
        let english = #"(?:(?:can|could|would|will) you|(?:please )?(?:draw|sketch|plot|graph|show))"#
        let german = #"(?:bitte )?(?:zeichne|skizziere|markiere|zeige?|erstelle|(?:kannst|könntest|würdest) du)"#
        return matches(text, report + "(?:" + english + "|" + german + #")\b"#)
    }

    // “Draw a conclusion” asks for reasoning. Ignore just that verb in
    // the local match so a later request for a diagram can still win.
    private static func literalDrawingVerbs(_ words: String) -> String {
        guard words.range(of: "draw", options: .caseInsensitive) != nil else { return words }
        return words.replacing(#/
            (?i)\bdraw(?:ing)?(?=\s+
                (?:(?:a|an|the|any|some|our|your)\s+)?
                (?:(?:logical|valid|proper|final)\s+)?
                (?:(?:conclusions?|inferences?|distinctions?|analog(?:y|ies))\b(?!\s+(?:diagram|map))
                  |parallels?\s+between\b|attention\s+to\b|lessons?\s+from\b)
            )
            /#, with: "")
    }

    // Evaluate a workspace request even if it follows a different question.
    static func workspaceAction(_ words: String, tutor: Bool, hasPaper: Bool = false, hasDiagram: Bool = false,
                                topicOverviews: Bool = false) -> WorkspaceAction? {
        // A missing prefix in a truncated caption must not make a quoted
        // command look like a standalone imperative.
        // Keep clause boundaries here. The general speech normalizer
        // intentionally drops commas for other, whole-answer matches.
        let literal = literalDrawingVerbs(words)
        let spoken = phrase(literal)
        let text = literal.contains(",") ? phrase(literal.replacing(",", with: "; ")) : spoken
        // Revealing the next line of an existing progression must never
        // generate a replacement illustration.
        if spoken.contains("next "), requestsNextLine(words, tutor: tutor) { return nil }
        guard !text.isEmpty, !text.contains(where: { "“”\"„«»".contains($0) }),
              !matches(spoken, #"(?:^|[\s:])'(?!cause\b)\p{L}"#), !reportsVisualRequest(spoken),
              !matches(spoken, #"\b(?:never mind|nevermind|cancel that|forget it|actually (?:no|don't)|(?:don'?t|do not|never|not|not to)(?: want (?:you )?to)? (?:please |just |actually |like )*(?:draw|show|change|plot|clear|hide|display|make|create|move|shift|graph|give|bring|highlight|sketch|put|write|open|restore|reopen|go back|return to|pull|add|reveal|build|generate|visuali[sz]e)|without (?:a |the )?(?:graph|diagram)|doch nicht|vergiss es|nicht (?:zeigen|zeichnen))\b"#)
        else { return nil }
        if !tutor, matches(spoken, #"\b(?:no thanks|nein danke|lieber nicht|lass es|(?:actually|instead|no|wait) (?:please )?(?:just |only )?(?:explain|describe|say) (?:it|that|this) (?:in words|out loud|verbally)(?: instead| only| please)?)[.!?]*$"#) { return nil }
        if !tutor, matches(spoken, #"^(?:how (?:can|could|would) you (?:draw|sketch|plot) [^.!?]{1,140}|(?:(?:can|could|would) you )?(?:please )?show me how to (?:draw|sketch|plot) [^.!?]{1,140} myself)[.!?]*$"#) { return nil }
        if matches(spoken, #"\b(?:without (?:actually |also )?(?:drawing|sketching|marking|circling|adding|showing)|(?:don'?t|do not|never|not to) (?:please |just )?(?:mark|circle|label))\b"#) { return nil }
        if tutor && (announcesWorkspace(words) || matches(text, #"\b(?:do you want|would you like|shall i|should i|i could|if you want)\b"#)) { return nil }
        let reference = !tutor && topicOverviews && matches(spoken, #"\b(?:overview|list|table)\b"#)
        if reference {
            if matches(spoken, spokenOverview) { return nil }
            if matches(spoken, #"^(?:(?:please|now|hey) )*(?:can|could) (?:i|we) (?:please )?(?:see|have|get) (?:that|the|this) (?:list|overview|table) (?:back|again)\b"#) {
                return .restore
            }
        }
        if !tutor, matches(spoken, #"\b(?:show|open|put|display|annotate|draw|bring up|pull up)\b"#),
           matches(spoken, #"\b(?:figure|image|diagram|photo|picture|chart|drawing|illustration|graph)s?\b"#),
           matches(spoken, #"\b(?:source|notes|textbook|imported|course figure)\b"#), !discussingSketch(words) {
            return .illustrate
        }
        let previous = #"(?:graph|plot|board|chart|diagram|sketch|drawing|visual|illustration|equation|table|screen|workspace|page|activity|builder|one"# +
            (reference ? "|overview|list)" : ")")
        if matches(spoken, #"(?:^|[.!?]\s*)(?:(?:now|okay|please|can you|can we|let's|let me|we'll|i'll) )*(?:show|reopen|return to|go back to|bring back|back to) (?:me )?(?:the |our )?(?:current|main) (?:exercise|task|problem|board|graph|question)\b"#) {
            return .exercise
        }
        if !tutor, hasPaper,
           matches(text, #"(?:^|[.!?;]\s*| (?:please|can we|can you|could we|let's) )(?:no[; ]+)*(?:go back|bring it back|back to the last one|zurück|geh zurück)(?: please| again| bitte)?[.!?]*$"#) {
            return .restore
        }
        if matches(spoken, #"\b(?:show|bring|put|restore|reopen|go back to|return to|bring back|draw|pull up) (?:me |us )?(?:the )?(?:previous|last|earlier|original) (?:\p{L}+ ){0,2}"# + previous + #"\b"#) ||
            matches(spoken, #"\b(?:show|bring|put|pull) (?:me |us )?(?:that|the|this|my) "# + previous + #" (?:back|again|back up)\b"#) ||
            matches(spoken, #"\b(?:zeig|zeige|öffne) (?:mir )?(?:den|die|das) (?:vorherige[nr]? |letzte[nr]? )?(?:graphen|skizze|diagramm) (?:wieder|nochmal)\b"#) {
            return .restore
        }
        if matches(spoken, #"^(?:(?:please|can you|could you|would you|can we|let me|let's|i'll|just|now) )*(?:(?:open|give|bring up|create|make|show|use|(?:can|could) (?:i|we) (?:have|get|use)|i need|i want|i'd like) (?:me )?)?(?:(?:a|an|the) )?(?:(?:blank|empty|clean|new|editable|writable) ){0,2}(?:sketch ?pad|drawing (?:space|board|pad)|canvas|white ?board|(?:blank|empty|editable|writable) board|(?:new|clean|empty|blank) page)(?: please| to (?:draw|write)(?: on)?)?[.!?]*$"#) {
            return .illustrate
        }
        if !tutor, !hasPaper, matches(spoken, #"^(?:can i|could i|i'd like to|i want to|let me) (?:quickly |just )?(?:draw|sketch|write)(?: (?:it|this|that|something|my answer|my solution)(?: out| down)?)?(?: here| myself| please| on (?:a |the )?(?:board|canvas|white ?board|screen))?[.!?]*$"#) {
            return .illustrate
        }
        let lead = tutor
            ? #"(?:^|[.!?。！？:;—–]\s*| (?:and|so) )(?:(?:now|okay|then|so|here) )?(?:let's|let us|let me|i'll|i will|i'm going to|we'll) "#
            : #"(?:^|[.!?。！？:;—–]\s*| (?:and|then|or|also|instead|oder|und) | (?=(?:can|could|would|will) (?:you|we) ))(?:(?:yes|sure|okay|ok|well|please|hey|actually|maybe|or|and|also|then|instead) )*(?:(?:can you|could you|would you|will you|can we|could we|let's|lets|i want to|i'd like to|i want you to|i need you to|help me) )?(?:please |just |also |like |maybe |quickly |um |uh )*"#
        if !tutor, matches(text, #"\b(?:(?:can|could) i|let me|i want to) (?:try |just )?(?:balance (?:this|that|the) (?:reaction|equation)|(?:edit|change|adjust) (?:these|the) coefficients)(?: myself| here| on (?:the )?board)?[.!?]*$"#) {
            return .illustrate
        }
        let object = #"(?:(?:a|an|the|this|that|our|previous|last|old|original|earlier|main|current) )*(?:graph|diagram|board|exercise|example|visual|illustration|plot|canvas|sketch|drawing|workspace|activity|builder"# +
            (reference ? "|overview|list|table)" : ")")
        if matches(text, lead + #"(?:go back to|bring back|return to|restore|reopen|show (?:me )?(?:the )?(?:previous|last|original|earlier)) "# + object + #"(?: again| please)?[.!?]*$"#) {
            return .restore
        }
        if matches(text, lead + #"(?:clear|dismiss|hide|remove|close|put away) "# + object + #"(?: now| please)?[.!?]*$"#) {
            return .clear
        }
        if hasDiagram, !tutor,
           matches(spoken, #"^(?:(?:please|now|just|also|can you|could you|would you|will you|let's) )*(?:change|edit|rotate|add|move|hide|reveal|erase|circle|underline|label|mark|highlight|connect|extend|shade|annotate|point to) \S"#),
           !matches(spoken, #"\b(?:my|answer|question|exercise|task|subject|topic|voice|lesson|instead of|then don't|do not|never mind|forget|cancel|stop)\b"#) {
            return .illustrate
        }
        if !tutor, matches(spoken, #"^(?:please )?(?:let me|can i|could i|i'd like to) (?:just )?(?:select|tap|pick|choose|highlight) (?:a |an |the )?(?:excerpt|phrase|row|data point|bar)(?: here| on (?:the |this )?(?:graph|chart|table|passage)| myself| please)?[.!?]*$"#) {
            return .illustrate
        }
        if reference, requestsOverview(words) { return .illustrate }
        // A request for controls may describe the intended gesture
        // without ever naming a picture. Require an explicit request
        // or offer to create them. Leave narration of edits alone.
        let controls = #"(?:\b(?:draggable|movable|moveable|drag[- ]and[- ]drop|interactive|editable|writable|sliders?|steppers?|selectable (?:phrases?|excerpts?|rows?))\b|\b(?:a way to|(?:where|so|that|which|something|pieces|items|board|canvas) (?:i|we|you) can) (?:move|drag|link|connect|arrange|rearrange|sort|group|reorder|edit|draw|write|select (?:a |an |the )?(?:row|excerpt|phrase|point)|tap (?:a |the )?(?:row|bar|point))\b)"#
        let create = tutor
            ? lead + #"(?:give|make|build|create|set up|prepare|show|open|put up) "#
            : #"(?:^|[.!?;]\s*| )(?:(?:can|could|would|will) you (?:please |just |like |also )*(?:give|make|build|create|set up|prepare|show|open|put up)|(?:can|could) (?:i|we) (?:get|have|use|try)|please (?:give|make|create|set up)) "#
        if matches(spoken, create + #"[^.!?。！？]{0,112}"# + controls) { return .illustrate }
        if !tutor, matches(spoken, lead + #"(?:make (?:this|that|it|the board|the canvas) editable|let me (?:edit|write on|draw on) (?:the |this |that )?(?:board|canvas|white ?board))\b"#) { return .illustrate }
        let destination = #"\b[^.!?。！？]{1,160}"# + screenDestination
        let suggestion = #"(?:^|[.!?]\s*| (?:but|instead) )(?:(?:okay|please|so|well) )*(?:would you mind|could you try|how about) "#
        if !tutor, matches(spoken, suggestion + #"(?:sketching|drawing) (?!nothing\b|[^.!?]{0,140}\bmyself\b)\S"#) ||
            matches(spoken, suggestion + #"(?:putting|adding|showing|marking)"# + destination) {
            return .illustrate
        }
        if !tutor, hasPaper || matches(spoken, #"\b(?:i can|i will|i'll|myself)\b"#), discussingSketch(literal) { return nil }
        // Requesting an extra construction is different from asking how
        // to make it or checking work the learner has already drawn.
        if hasPaper {
            let ask = tutor ? lead :
                #"^(?:(?:yes|sure|hey|okay|ok|well|so|please|now) )*(?:(?:can|could|would|will) you |can we |i want you to |i need you to )?(?:just |also |please )*"#
            let mark = #"(?:circle|highlight|show|draw|mark|add) (?:(?:me|you|us) )?(?:where )?(?:(?:a|the|this|that|its|force's) ){0,3}"#
            let force = #"(?:(?:(?:left|right)(?:[- ]hand)?|\d+(?:\.\d+)?\s*(?:n|newtons?)) (?:force|weight)'s )?"#
            if matches(spoken, ask + mark + #"(?:pivot|"# + force + #"line of action|perpendicular (?:distance|from (?:the |that |this )?pivot)|moment arm|lever arm)\b"#) {
                return .illustrate
            }
        }
        if !tutor, matches(spoken, #"\b(?:can|could) (?:i|we) (?:please |just |also |like )*(?:see|get|have) (?:(?:some|a|an|the|this|that|those|these|both|two|same|new|blank) ){0,3}(?:boards?|canvases|canvas|white ?boards?|graphs?|plots?|diagrams?|tables?|charts?|equations?|expressions?|formula(?:s|e)?|visuals?|illustrations?|pictures?|sketch(?:es)?)\b"#) {
            return .illustrate
        }
        // The destination alone can specify a visual, even when the learner
        // names the content in their own words or refers to several things.
        if matches(spoken, lead + #"(?:put|show|draw|bring|display|write|place|pull up|lay out|list|project)"# + destination)
            || (!tutor && matches(spoken, #"\b(?:can|could) (?:i|we) (?:please |just )?see"# + destination)) {
            return .illustrate
        }
        let action = #"(?:show|make|create|generate|bring up|open|put|write|add|shift|adjust|update|hide|reveal|build|display|label|overlay|superimpose|mark)\b"#
        // "I can also, like, visualize the sound" describes the learner's
        // thinking. A comma or "also" alone is no request for a diagram.
        let visualize = #"visuali[sz]e \S"#
        let request = #"(?:^|[.!?。！？]\s*)(?:(?:well|ok|okay|so|please|now|just) )*"#
        let directed = #"\b(?:(?:can|could|would|will) (?:you|we)|help me|let's|i want you to) (?:please |also |just |quickly )*"#
        if tutor ? matches(text, lead + visualize) : matches(spoken, "(?:" + request + "|" + directed + ")" + visualize) {
            return .illustrate
        }
        let draw = #"(?:draw|sketch|plot|graph|highlight|annotate) (?!theory\b|device\b|conclusions?\b|shows?\b|means?\b|represents?\b|of\b|is\b|has\b)"#
        if matches(text, lead + draw) || matches(text, lead + action + #"[^.!?。！？]{0,160}"# + graphic) { return .illustrate }
        if matches(text, lead + #"(?:(?:move|shift|translate) (?:it|this|that) (?:up|down|left|right)|(?:point to|mark) (?:the )?(?:point|row|item|step) [\p{L}\d_]{1,8})\b"#) {
            return .illustrate
        }
        if !tutor, matches(text, lead + #"(?:move|change|give|use|connect|translate)\b[^.!?。！？;]{0,100}"# + graphic) {
            return .illustrate
        }
        if !tutor, matches(text, #"\b(?:can you|could you|would you|please|can we) (?:also )?(?:move|change|give|use|compare|connect|show|draw|plot|graph|shift|highlight|sketch|add|display|create|adjust) [^.!?]{0,120}\b(?:this|that|it|these|those|me)\b"#),
           matches(text, graphic) || matches(text, #"\b(?:plot|sketch|draw|graph|visuali[sz]e|shift|highlight) (?:this|that|it)\b"#) {
            return .illustrate
        }
        if matches(text, lead + #"(?:put|show|draw|bring) (?:it|that|this) (?:up |back )?(?:on (?:the |my )?(?:screen|board)|visually|as a .+)"#) { return .illustrate }
        if !tutor, matches(text, #"(?:^|[.!?;]\s*| (?:or|and) )(?:can i draw|i'd like to draw|can i sketch|can i see (?:a |the )?(?:graph|curve|tangent|diagram|table|board))\b"#) ||
            asksForGermanDrawing(text) {
            return .illustrate
        }
        let spanish = #"^(?:(?:por favor )?¿?(?:dibújame|(?:me )?(?:puedes|podrías) (?:por favor )?dibujar(?:me)?)|por favor dibuja|dibuja(?= [^.!?]{1,140} por favor\b)) "#
        if !tutor, matches(spoken, spanish + #"(?:el|la|los|las|un|una|unos|unas|esto|eso|este|esta|estos|estas|ambos|ambas|dos|tres|\d+)\b"#),
           !matches(spoken, #"\b(?:no|olvídalo|cancela)\b"#) {
            return .illustrate
        }
        if tutor, matches(text, #"(?:^|[.!?]\s*)(?:ich zeige|ich zeichne|wir zeichnen|schauen wir uns)[^.!?]{0,80}\b(?:graphen|diagramm|skizze|tabelle)\b"#) {
            return .illustrate
        }
        return nil
    }


    private static func requestsVerification(_ reply: String, start: String) -> Bool {
        let lookup = #"(?:look up|cite|quote|find (?:the |my )?(?:source|passage|study)|check (?:the |my |our )?(?:notes|source|textbook|evidence))\b"#
        let source = #"\b(?:notes|textbook|source|passage|study guide|course material)\b"#
        let check = #"(?:verify|double[ -]check|fact[ -]check|check (?:if|whether|that|my|this|the result|the calculation|the proof)|grade (?:my|this)|evaluate my|derive|prove|solve)\b"#
        return matches(reply, start + lookup) || matches(reply, start + check)
            || (matches(reply, #"^(?:what|where|which|how|does|do|is|can you show me|could you show me)\b"#) && matches(reply, source))
            || matches(reply, #"^is (?:my|this|the) (?:derivation|proof|calculation|answer|solution|equation|work) (?:correct|right|valid)\b"#)
    }
}
