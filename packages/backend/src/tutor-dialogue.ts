import { correctionToSpeech, qualifiedProblem, repeatsDisclosure, requestedSkill, tutorCue } from "./tutor-conversation.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { activeQuestion, isSpokenTask } from "./tutor-live-question.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { reservedStep } from "./tutor-guided-handoff.js";
import type { objectiveState } from "./tutor-proficiency.js";
import { deeperQuestion } from "./tutor-reasoning.js";

type Turn = { role: string; text: string };
type DialoguePlan = {
  signal: "stretch" | "clarify" | "help" | "regular" | "explore";
  level: "understand" | "apply" | "evaluate";
  repeated: boolean;
  complaintOnly: boolean;
  direction: string;
};

const plain = (s: string) => s.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'")
  .replace(/\[(?:laugh(?:s|ter)?|chuckles?|sighs?)\s*\]/gu, " ").replace(/\s+/gu, " ").trim();
const sentences = (s: string) => s.trim().replace(/(?<=[.!?。！？؟;；])(?=\p{L})/gu, " ")
  .split(/(?<=[.!?。！？؟;；])\s+|\n+|[—:]\s+(?=(?:who|what|which|wie|was|welche)\b)/iu);
const numbers = new Map<string, string>();
for (const list of ["zero one two three four five six seven eight nine ten eleven twelve",
  "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf"]) {
  list.split(" ").forEach((word, i) => numbers.set(word, String(i)));
}

// Keep quantities, signs, units and math operators. "Two" and "2" are the
// same spoken label, but a change of value is a different question.
const filler = new Set((
  "a an the this that those these it its it's that's they're them be am is are were was has have had " +
  "your our you i would could can do did does with of by from in at on to for as so and because well um uh " +
  "yes yeah just really actually basically what which who identify named called describe say tell me " +
  "der die das den dem des ein eine einer einen einem es ist sind hat haben von zu an auf bei ja " +
  "welche welcher welches welchen was wer wie weil also du wir ich zeigt nennt"
).split(" "));
function anchors(text: string) {
  const words = plain(text).replace(/\bthe one (?:that|which)\b/gu, " ").replace(/−/gu, "-")
    .replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, " ")
    .match(/\p{L}[\p{L}\p{M}']*|\d+(?:[.,]\d+)?|[+*×÷/=<>^%√±≤≥≠−–-]/gu) ?? [];
  return words.filter(word => !filler.has(word)).map(word => numbers.get(word) ?? word);
}

const asksToCopy = /\b(?:using (?:this|that|my|the same) wording|repeat after me|(?:repeat|say|read) (?:it|that|the answer) (?:back|after me|word for word)|sag (?:es|das) (?:nach|noch einmal nach))\b/u;
const newDecision = /\b(?:why|explain|infer|support|justify|defend|compare|apply|predict|prove|calculate|solve|derive|conclude|evaluate|estimate|change|different|example|counterexample|instead|if|unless|or|no|not|without|how (?:many|much|long|far|do|does|did)|warum|weshalb|begründe|erkläre|wenn|oder|nicht|ohne|berechne|vergleiche|beurteile)\b/u;
const lookup = /^(?:(?:so|now|and|then|also|nun)[, ]+)*(?:what|which|who|name|identify|tell me|describe|how would you describe|was|wer|wie heißt|welche[rsn]?|nenne|benenne)\b/u;

/** Separate disclosure from a new problem with givens. A term in the
 * question alone doesn't supply its answer. Require a single earlier
 * assertion that contains the identifying clues and an additional fact. */
function supplied(prompt: string) {
  const parts = sentences(qualifiedProblem(prompt) ?? prompt);
  const question = plain(parts.pop() ?? "");
  const request = anchors(question);
  const copy = asksToCopy.test(question);
  if (!copy && (!lookup.test(question) || newDecision.test(question) || !request.length)) return [];
  const requested = new Set(request);
  return parts.flatMap(part => {
    if (/[?？؟]/u.test(part)) return [];
    return plain(part).split(/\b(?:while|whereas|but|während|aber)\b/u).flatMap(sentence => {
      if (!copy && !/\b(?:is|are|has|have|was|means|shows|gives|equals|called|includes|ist|sind|hat|zeigt|bedeutet|heißt)\b|=/u.test(sentence)) return [];
      const facts = anchors(sentence);
      if (!facts.length) return [];
      if (!copy) {
        const shared = new Set(facts.filter(word => requested.has(word)));
        const extra = facts.filter(word => !requested.has(word));
        if (!extra.length || !shared.size) return [];
        // Never confuse solving an equation with looking up its given result.
        if ([...facts, ...request].some(word => /^[=+*×÷/^√<>±≤≥≠−-]$/u.test(word))) {
          const [lhs, rhs, other] = sentence.split("=");
          if (!lhs || !rhs || other !== undefined ||
              anchors(lhs).join(" ") !== request.join(" ") || !/^\s*[+−-]?\d+(?:[.,]\d+)?\s*[.!]?\s*$/u.test(rhs)) return [];
        } else if (shared.size < requested.size && !(extra.length === 1 && shared.size >= 2 && shared.size === requested.size - 1)) return [];
      }
      return [{ facts, requested }];
    });
  });
}

// Pauses can split a worked answer from the lookup question that follows
// it. Check only adjacent tutor words, and never cross a learner turn.
function disclosureContext(prompt: string, history: readonly Turn[]) {
  const end = history.at(-1);
  if (!end || end.role !== "tutor" || end.text !== prompt) return prompt;
  const lead = history.at(-2);
  if (lead?.role !== "tutor" || lead.text === prompt || /[?？؟]/u.test(lead.text)) return prompt;
  return lead.text + "\n" + prompt;
}

export function asksForSuppliedAnswer(prompt: string, history: readonly Turn[] = []): boolean {
  return asksToCopy.test(plain(sentences(qualifiedProblem(prompt) ?? prompt).at(-1) ?? "")) ||
    supplied(disclosureContext(prompt, history)).length > 0;
}

/** Even a poor prompt can elicit a novel explanation. Only exclude an
 * answer made entirely from the already stated relationship. */
export function repeatsGivenAnswer(answer: string, prompt: string, history: readonly Turn[] = []): boolean {
  if (correctionToSpeech(answer) !== null ||
      /\b(?:instead|rather than|unlike|although|unless|if|therefore|however|not|isn't|without|aber|wenn|deshalb|nicht|ohne)\b/u.test(plain(answer))) return false;
  const response = anchors(answer);
  if (!response.length) return false;
  return supplied(disclosureContext(prompt, history)).some(({ facts, requested }) => {
    const known = new Set(facts);
    if (!response.every(word => known.has(word) || requested.has(word))) return false;
    if (!response.some(word => known.has(word) && !requested.has(word))) return false;
    if (facts.includes("=")) {
      const rhs = facts.slice(facts.indexOf("=") + 1);
      return response.join(" ") === rhs.join(" ") || response.join(" ") === facts.join(" ");
    }
    // Keep a changed ordering or a new operation eligible for interpretation.
    const asserted = response.filter(word => known.has(word));
    if (asserted.length === 1) return true;
    let cursor = 0;
    for (const word of facts) if (word === asserted[cursor]) cursor++;
    return cursor === asserted.length;
  });
}

function confused(answer: string) {
  return /\b(?:the|that|this|your) (?:question|wording|prompt) (?:makes? no sense|doesn't make (?:any )?sense|isn't clear)\b/u.test(answer) ||
    /\b(?:(?:the|that|this|your) (?:question|wording|prompt) (?:is|was|sounds)|that['’]s|this is) (?:really |very |so |kind of )*(?:confusing|unclear|ambiguous)\b/u.test(answer) ||
    /\b(?:what (?:exactly )?(?:are you asking|am i (?:supposed|meant) to|do you mean)|(?:not sure|don't understand|don't know|explain) (?:exactly )?what (?:exactly )?you\b|(?:explain|clarify) (?:the|your|that) question)\b/u.test(answer) ||
    /\b(?:(?:die|deine|diese) frage (?:ist|war) (?:echt |sehr )?(?:unklar|verwirrend)|was (?:genau )?(?:meinst du|willst du wissen))\b/u.test(answer) ||
    /^(?:what|huh|i(?: am|'m) (?:really |so )?confused|wie bitte|was bitte)[.,!? ]*$/u.test(answer);
}
const teaching = /^(?:(?:well|sorry|okay|please|can you|could you|would you|bitte|kannst du|könntest du)[, ]+)*(?:explain|teach me|show me how|walk me through|give me a hint|i need (?:some )?help|i'm (?:really )?stuck|erkläre?|zeig mir|ich brauche hilfe)\b/u;
const objections = [
  /^(?:(?:that|this|it|the question|this question|that question)(?:'s| is| was) )?(?:(?:just|way|really|so|far) )*(?:too (?:easy|simple|basic|obvious)|obvious|trivial|a given)(?=$|[.!?,]| (?:for me|to me|question|though|because|already|again)\b)/u,
  /^(?:no (?:shit|duh)|duh)\b/u,
  /^(?:you|you've) (?:already |basically |just )*(?:gave|given|told) (?:me )?(?:the |that )?answer\b/u,
  /^i (?:already answered|just (?:said|answered)) (?:that|this|it)\b/u,
  /^i already know (?:that|this)[.!? ]*$/u,
  /^(?:das|die frage) (?:ist|war) (?:doch |viel |echt )*(?:zu (?:leicht|einfach)|offensichtlich|trivial)\b/u,
  /^du hast (?:mir )?(?:gerade |doch |schon )*(?:die )?antwort (?:gesagt|gegeben|verraten)\b/u,
];
const circular = /\b(?:you (?:just |already |basically )*(?:told|gave) me the answer|that's (?:exactly )?what you (?:just |already )?said|you(?:'re| are) (?:just )?(?:repeating|asking) (?:yourself|the same)|you (?:just|already) (?:said|asked) that|i(?:'ve| have)? already (?:said|answered) that|das hast du (?:doch |gerade |schon )*gesagt|das habe ich (?:doch |gerade |schon )*beantwortet)\b/u;
const pause = /^(?:(?:please|can we|could we|bitte) )*(?:let me think|hold on|wait|stop|pause|one moment|i'm done|that's all|no more questions|warte|aufhören|einen moment)(?: (?:a moment|a second|please|bitte))?[.?!, ]*$/u;

// A learner can protest and still give a real answer. Only a turn consisting
// entirely of feedback on the task can be excluded on that basis.
function objectionTail(line: string) {
  const text = line.replace(/^(?:(?:well|yeah|so|okay|i mean|honestly|like|yes|also|ja)[, ]+)+/u, "");
  for (const expression of [...objections, circular]) {
    const match = expression.exec(text);
    if (match?.index === 0) return text.slice(match[0].length);
  }
  return null;
}

function onlyObjection(line: string) {
  const text = line.replace(/[.,!?\s]+$/u, "");
  const tail = objectionTail(text);
  if (tail !== null && /^(?: (?:for me|to me|question|though|again|already|man|obviously))?$/u.test(tail)) return true;
  if (/^(?:well|uh|yes|yeah|of course|what's the point|natürlich|ja)$/u.test(text)) return true;
  return tutorCue(text, null, false, false) === "stretch" &&
    /\b(?:harder|more challenging|challenge me|question|trivial|obvious|pointless|stupid|dumb|silly|einfach|leicht|frage)(?: please)?$/u.test(text);
}

function challengeFeedback(answer: string, cue: ReturnType<typeof tutorCue>) {
  const lines = sentences(answer).filter(line => /[\p{L}\p{N}]/u.test(line));
  const protest = cue === "stretch" || lines.some(line => objectionTail(line) !== null) || circular.test(answer);
  return { protest, only: protest && lines.length > 0 && lines.every(onlyObjection) };
}

export function complaintOnly(answer: string): boolean {
  const text = plain(answer);
  return challengeFeedback(text, tutorCue(text, null, false, false)).only;
}

// Compare the work being requested as well as the nouns. A prediction
// and a justification about the same example are different decisions.
const warrant = /\b(?:evidence|clues?|support|trust\w*|convinc\w*|justif\w*|conclu\w*|check|judge|show that|establish|(?:decide|determine|tell) (?:if|whether)|look for|beleg\w*|prüf\w*)\b/u;
const decisions = [
  /\b(?:predict\w*|would happen|expect|vorhersag\w*|erwart\w*)\b/u,
  /\b(?:counterexample|disprove|falsify|undermine|refute|gegenbeispiel|widerleg\w*)\b/u,
  /\b(?:calculate|compute|solve|derive|berechne|löse)\b/u,
  warrant,
  /\b(?:compare|contrast|differ\w*|distinguish|unterschied\w*|vergleiche)\b/u,
  /\b(?:why|explain|how|reason\w*|warum|weshalb|erkläre)\b/u,
];
const taskFiller = new Set((
  "how why might should will look need check decide evidence clue clues know think mean means show shows say " +
  "see seeing given consider suppose imagine example case now then again tell whether ask explain answer " +
  "actually also please briefly exactly really automatically differently warum erkläre erklären bitte"
).split(" "));
function idea(word: string) {
  if (/^(?:sequence|order|path|pattern|progression)s?$/u.test(word)) return "sequence";
  if (/^(?:appearances?|occurrences?|appears?|entries|entry|observations?)$/u.test(word)) return "occurrence";
  if (/^(?:repeat|recur|return)(?:s|red|ring|ed|ing)?$/u.test(word)) return "recur";
  if (/^(?:full|whole|complete)$/u.test(word)) return "complete";
  return word.length > 4 && !/(?:ss|us|is)$/u.test(word) ? word.replace(/s$/u, "") : word;
}

function taskShape(text: string) {
  if (text.length > 1600) return null;
  const parts = sentences(plain(text));
  const question = parts.pop() ?? "";
  if (question.length < 12 || !isSpokenTask(question)) return null;
  const setup = parts.filter(s => !/^(?:okay|right|correct|yes|exactly|genau)[.!]*$/u.test(s)).join(" ");
  const request = question.replace(/[?？؟.!。！]+$/u, "")
    .replace(/(?:,? in (?:one|a single) sentence|,? (?:in|using) your own words)$/u, "");
  const words = anchors(request);
  const keys = words.filter(w => !taskFiller.has(w)).map(idea);
  return {
    question: request, setup, keys,
    decision: decisions.findIndex(pattern => pattern.test(request)),
    // Keep expressions and ordered contrasts intact. Similar numbers,
    // signs or reversed roles are not interchangeable.
    exact: /[=+×÷*/^<>±≤≥≠−–-]|\b(?:cause\w*|affect\w*|influence\w*|between|versus|vs|before|after|from|than|more|less|not|never|no|nicht|vor|nach)\b/u.test(request),
    quantities: words.filter(w => /^\d/u.test(w)).join(" "),
  };
}

// Keep the scenario and ordered quantities. Punctuation, an introductory
// acknowledgment and requests to rephrase are not new givens.
export function questionFacts(text: string) {
  const task = taskShape(text);
  if (!task) return anchors(text);
  const context = anchors(task.setup);
  return task.exact ? [...context, ...anchors(task.question)] :
    [...context, ...task.keys].filter(word => !taskFiller.has(word));
}

// Tutor can work through the setup without saying the prepared question.
// Compare the complete givens so that a change in conditions is still usable.
export function repeatsSetup(prompt: string, previous: readonly string[]) {
  const setup = taskShape(prompt)?.setup;
  return !!setup && previous.some(line => (" " + plain(line)).includes(" " + setup));
}

// A learner may introduce their own scenario. A later suggestion can
// repeat it even when none of the tutor's questions mentioned it. Keep
// ordinary terms from the goal out of this check for copied examples.
export function repeatsExample(prompt: string, previous: readonly string[], goal: string): boolean {
  const terms = (text: string) => anchors(text).filter(w => !taskFiller.has(w)).map(idea);
  const shared = new Set(terms(goal));
  const example = (text: string) => terms(text).filter(w => !shared.has(w));
  const words = example(prompt);
  if (words.length < 3) return false;
  const phrases = words.slice(2).map((_, i) => " " + words.slice(i, i + 3).join(" ") + " ");
  return previous.some(text => {
    const line = " " + example(text).join(" ") + " ";
    return phrases.some(phrase => line.includes(phrase));
  });
}

// A lexical clue about the definition may coexist with a learner's own
// application. Require new content beyond both the spoken setup and the
// course terminology. A copied case or a new name alone is insufficient.
export function originalApplication(answer: string, supplied: string[], goal: string) {
  if (repeatsExample(answer, supplied, goal)) return false;
  const context = new Set(anchors([goal, ...supplied].join(" ")).map(idea));
  const newTerms = new Set(anchors(answer).filter(w => !taskFiller.has(w) &&
    /^(?:\p{L}{3,}|\d+(?:[.,]\d+)?)$/u.test(w)).map(idea).filter(w => !context.has(w)));
  return newTerms.size >= 2 && (anchors(answer).length >= 4 || /[=⇒<>]/u.test(answer));
}

export function repeatsReasoning(prompt: string, previous: readonly string[]): boolean {
  const task = taskShape(prompt);
  if (!task) return false;
  const wanted = new Set(task.keys);
  return previous.slice(-10).some(text => {
    const old = taskShape(text);
    if (!old || old.setup !== task.setup || old.quantities !== task.quantities) return false;
    if (task.question === old.question) return true;
    if (task.decision < 0 || task.decision !== old.decision || old.exact || task.exact) return false;
    const shared = new Set(old.keys.filter(word => wanted.has(word)));
    if (shared.size < 2) return false;
    // Preserve the order of the shared terms and allow very little
    // unmatched content. New cases often differ by exactly one noun.
    const first = old.keys.filter(word => shared.has(word)), second = task.keys.filter(word => shared.has(word));
    if (first.join(" ") !== second.join(" ")) return false;
    return first.length === old.keys.length && second.length === task.keys.length ||
      shared.size >= 3 && old.keys.length - first.length + task.keys.length - second.length <= 1;
  });
}

// Changing a name or number alone is weak evidence of a new challenge.
// Preserve a genuinely different operation on the same case, especially
// a comparison, prediction or request for evidence after a definition.
export function newReasoningTask(prompt: string, previous: readonly string[]) {
  const task = taskShape(prompt);
  if (!task || task.decision < 0 || !task.keys.length) return false;
  const old = previous.map(taskShape).filter(item => item != null);
  return old.length > 0 && !old.some(item => item.decision === task.decision) &&
    (task.decision < decisions.length - 1 || /\b(?:why|reason|warum|weshalb)\b/u.test(task.question));
}

function reasoned(answer: string) {
  if (/[?？؟]/u.test(answer) || /\b(?:not sure|maybe|i guess|probably|vielleicht|nicht sicher)\b/u.test(answer)) return false;
  const content = anchors(answer);
  const values = new Set(content.filter(word => /^\d/u.test(word)));
  return content.length >= 4 && (/\b(?:because|therefore|unless|whereas|that means|so that|compared (?:to|with)|which (?:implies|means)|weil|deshalb|daher|damit|während)\b/u.test(answer) ||
    (values.size >= 2 && /\b(?:while|but|than|between|versus|aber|mehr|weniger|zwischen)\b/u.test(answer)) ||
    (answer.match(/(?:=|⇒|→)/gu) ?? []).length >= 2);
}

function nonAttempt(answer: string) {
  return !answer || pause.test(answer) || confused(answer) || teaching.test(answer) ||
    correctionToSpeech(answer) !== null || requestedSkill(answer) !== null ||
    /^(?:(?:uh|um|oh|m+h+|h+m+|yeah|yes|no|sure|ok(?:ay)?|right|exactly|thanks?|thank you|fine|got it|i (?:know|understand)|makes sense|ja|nein|genau|danke|verstanden)\b[\s.,!?-]*)+$/u.test(answer) ||
    /^(?:(?:please|let's|can we|could we|can you|could you|i want to|bitte) )*(?:wait|stop|hold on|stay|pause|skip|finish|repeat|rephrase|continue|show me|go back|give me|tell me|let me|help me|mute|end (?:the |this )?(?:session|call)|hang up|start|warte|wiederhole|zeig mir|weiter)\b/u.test(answer);
}

/** Steer the next decision only. No level is a grade, a permission to
 * leave the selected scope, or a request to interrupt the conversation. */
export function dialoguePlan(history: readonly Turn[], scope: string, practice: string, voice?: "c21"): DialoguePlan {
  const recent = history.slice(-12);
  const index = recent.findLastIndex(turn => turn.role === "student" || turn.role === "user");
  const prior = recent.slice(0, Math.max(0, index));
  const prompt = prior.findLast(turn => turn.role === "tutor" || turn.role === "assistant")?.text ?? "";
  const answer = plain(recent[index]?.text ?? "");
  const cue = tutorCue(answer, null, false, false);
  const previous = prior.findLastIndex(turn => turn.role === "student" || turn.role === "user");
  const earlier = prior.slice(0, Math.max(0, previous)).filter(t => t.role === "tutor" || t.role === "assistant");
  const repeated = asksForSuppliedAnswer(prompt, prior) || circular.test(answer) || repeatsReasoning(prompt, earlier.map(t => t.text));
  const feedback = challengeFeedback(answer, cue);
  const plan = (signal: DialoguePlan["signal"], level: DialoguePlan["level"], direction: string): DialoguePlan =>
    ({ signal, level, repeated, direction, complaintOnly: signal === "stretch" && feedback.only });
  if (correctionToSpeech(answer) !== null || /^(?:(?:wait|sorry|no)[, ]+)*(?:i (?:actually )?(?:meant|said)|ich meinte)\b/u.test(answer)) {
    return plan("regular", "understand", voice === "c21"
      ? "Use the corrected detail. Keep the rest of the answer and continue from there." : "Replace only the corrected detail.");
  }
  if (!answer || pause.test(answer) || cue === "next") return plan("regular", "understand", "");
  if (/\b(?:is (?:this|that|it) (?:really |even |actually )?relevant|why are we (?:still )?(?:doing|discussing|repeating) this|ist (?:das|es) (?:wirklich |überhaupt )?relevant)[?.! ]*$/u.test(answer)) {
    return plan("clarify", "understand", voice === "c21"
      ? "State why this distinction matters in one short sentence. Leave the repeated example and connect it to a useful new decision within the lesson."
      : "Give a concrete reason if useful and drop incidental details.");
  }
  if (cue === "clarify" || (cue !== "help" && confused(answer))) {
    // A complaint followed by reasoning is still an answer. Don't force
    // it down the clarification-only path, where recognition is disabled.
    const continued = sentences(answer).some(line => !confused(line) && anchors(line).length >= 5 &&
      /\b(?:because|whereas|for example|which means|apply|instead|weil|zum beispiel)\b/u.test(line));
    if (continued) return plan("explore", "apply", "Use the reasoning they gave after questioning the wording.");
    return plan("clarify", "understand", voice === "c21"
      ? "The task was unclear. State the decision in plain words and give a concrete case. Leave their knowledge open."
      : "Make the decision concrete without revealing it.");
  }
  if (cue === "help" || teaching.test(answer)) {
    return plan("help", "understand", voice === "c21"
      ? "Explain the missing idea directly. Then change one condition and ask for a decision they cannot copy."
      : "Explain the missing idea directly. Leave a manageable part if needed.");
  }
  if (voice !== "c21" && !feedback.protest && !nonAttempt(answer) && anchors(answer).length >= 5 &&
      /\b(?:for (?:example|instance)|an? example|such as|could (?:also )?mean|two (?:different )?meanings|in (?:my|our) case|imagine|suppose|what if|zum beispiel|beispielsweise)\b/u.test(answer)) {
    const evaluate = scope === "explore" || (scope !== "required" && practice === "stretch");
    const direction = scope === "required" || practice === "consolidate"
      ? "Use their example for the required decision."
      : "If a distinction remains open, vary one clue in their example.";
    return plan("explore", evaluate ? "evaluate" : "apply", direction);
  }
  if (!feedback.protest && (nonAttempt(answer) || /[?？؟]/u.test(answer))) return plan("regular", "understand", "");
  const easy = feedback.protest || repeated;
  const strong = reasoned(answer) && !repeatsGivenAnswer(answer, prompt);
  const advanced = practice !== "consolidate" && (easy || strong || practice === "stretch");
  const level = advanced && scope !== "required" ? "evaluate" : "apply";
  if (voice === "c21") {
    if (easy) return plan("stretch", level, level === "evaluate"
      ? "Skip the obvious step. Ask which conclusion the evidence cannot justify or what counterexample would matter. Keep the challenge on the same skill."
      : "Change the decision within this goal. Give a fresh case whose answer cannot be read off the prompt.");
    if (strong || practice === "stretch") return plan("regular", level, level === "evaluate"
      ? "Check their reasoning. If sound, ask them to defend one inference against an alternative using the available evidence."
      : "If sound, use the same idea in a changed case within the selected material.");
    return plan("regular", "understand", "Ask only for a missing piece. If the answer is sufficient, move to a new application.");
  }
  if (easy) return plan("stretch", level, level === "evaluate"
    ? "Build on their reasoning. A harder decision can test the limits of their conclusion."
    : "Give them a less obvious decision on the same skill.");
  return plan("regular", strong || practice === "stretch" ? level : "understand", "");
}

export type DialogueProgress = {
  repeated: boolean;
  suggestNext?: boolean;
  attempts: number;
  stage: DialoguePlan["level"];
  direction: string;
};

/** Reconstruct opportunities from the active spoken task only. A transcript
 * revision replaces the old words, and multiple fragments answering one
 * question never add up to multiple demonstrations. No state is written. */
export function dialogueProgress(lesson: TutorLesson, proficiency?: ReturnType<typeof objectiveState> | null,
  sessionID?: string, voice?: "c21"): DialogueProgress {
  const idle: DialogueProgress = { repeated: false, attempts: 0, stage: "understand", direction: "" };
  const { current, settings, objective, history } = lesson;
  const last = history.at(-1), task = spokenTaskVersion(lesson);
  if (!last?.live || last.version !== lesson.lastLiveVersion || last.live.promptVersion !== task ||
      last.live.uncertain || last.live.withdrawn || last.live.blocked || last.live.visual ||
      settings.mode !== "topic" || settings.sourceIDs.length ||
      current.draft.trim() || current.wrapped || lesson.detour ||
      lesson.suspended || lesson.suggestion || "pendingGoal" in lesson) return idle;

  const targets = objective.criteria.filter(c => !current.targetCriterionIDs || current.targetCriterionIDs.includes(c.id));
  if (!targets.length || targets.some(c => !c.evidence.length)) return idle;
  const vocabulary = new Set(anchors([objective.title, ...targets.map(c => c.meaning)].join(" "))
    .filter(w => !taskFiller.has(w) && /^\p{L}{3}/u.test(w)).map(idea));
  const related = (text: string) => new Set(anchors(text).map(idea).filter(w => vocabulary.has(w)));
  const skills = proficiency?.objectiveID === objective.id && proficiency.objectiveVersion === objective.version && sessionID
    ? proficiency.criteria.filter(c => targets.some(t => t.id === c.criterionID)) : [];
  const reviews = skills.flatMap(({ current }) => current && current.sessionID === sessionID && current.version > task &&
    current.version <= last.version ? [current] : []);
  const verified = new Set(reviews.filter(item => item.result === "understood" || item.result === "met").map(item => item.version));

  const stream = last.live.streamID;
  const active = history.slice(-40);
  const planned = reservedStep(lesson);
  const pending = activeQuestion(lesson, active, stream);
  const asking = last.role === "tutor";
  if (pending.uncertain || (asking && (pending.version !== last.version || !isSpokenTask(last.text)))) return idle;
  const start = active.findLastIndex(m => !m.live || m.live.streamID !== stream || m.live.promptVersion !== task ||
    m.live.visual || m.live.withdrawn || m.live.blocked);
  const attempts = new Map<number, { prompt: string; versions: Set<number>; reasoning: boolean }>();
  const prompt = current.prompt.text;
  let question = start >= 0 && active[start]?.version === task ? prompt : "";
  let key = task;
  const turns = active.slice(start + 1);
  for (const message of turns) {
    if (message.live?.uncertain) {
      if (message.role === "tutor" && isSpokenTask(message.text)) question = "";
      continue;
    }
    if (message.role === "tutor") {
      if (isSpokenTask(message.text) || message.text.endsWith(prompt)) {
        question = planned && message.text.endsWith(planned.guidedPrompt) ? "" : message.text;
        key = message.version;
      }
      continue;
    }
    const answer = plain(message.text);
    if (!question || nonAttempt(answer) || tutorCue(answer, null, false, false) || challengeFeedback(answer, null).protest ||
        /[?？؟]/u.test(answer) || repeatsGivenAnswer(answer, question) || repeatsDisclosure(answer, question)) continue;
    const linked = related(answer);
    if (!verified.has(message.version) && (!linked.size || anchors(answer).length < 2)) continue;
    const attempt = attempts.get(key) ?? { prompt: question, versions: new Set<number>(), reasoning: false };
    attempt.versions.add(message.version);
    attempt.reasoning ||= linked.size >= 2 && reasoned(answer);
    attempts.set(key, attempt);
  }
  const completed = [...attempts.values()];
  const latest = completed.at(-1);
  const reply = turns.findLast(m => m.role === "student");
  if (!latest || !reply || !latest.versions.has(reply.version) || pending.version !== key) return idle;
  const earlier = (asking ? completed : completed.slice(0, -1)).map(a => a.prompt);
  const same = repeatsReasoning(question, earlier);
  const observed = reviews.length === targets.length && reviews.every(r => (r.result === "met" || r.result === "understood") &&
    completed.some(a => a.versions.has(r.version)));
  const supported = observed && reviews.some(r => r.assisted);
  // A new example can be legitimate practice and still probe the same
  // inference. Restrict this broader check to one source-backed criterion.
  const focus = related(question);
  const shape = taskShape(question);
  const relatedDecisions = shape && shape.decision >= 0
    ? earlier.filter(text => taskShape(text)?.decision === shape.decision && [...related(text)].some(term => focus.has(term)))
    : [];
  const reviewedInference = observed && relatedDecisions.length > 0 && !!shape && warrant.test(shape.question);
  const repeated = same || (targets.length === 1 && (relatedDecisions.length >= 2 || reviewedInference));
  const stage = settings.scope !== "required" && settings.practice !== "consolidate" && (latest.reasoning || repeated)
    ? "evaluate" : repeated || observed ? "apply" : "understand";
  if (voice === "c21") {
    const followUp = !asking && latest.reasoning && reviews.every(r => r.version < key) &&
      !asksForSuppliedAnswer(latest.prompt) && !same;
    const suggestNext = !!(!asking && lesson.guide && settings.guidedTopic && lesson.guidedNext && observed &&
      targets.length === objective.criteria.length && ((!supported && verified.has(reply.version)) || followUp) &&
      (settings.practice !== "consolidate" || completed.length > 1));
    let direction = "";
    if (asking) {
      if (repeated) direction = "Let them answer. If they independently show the reasoning, connect it to the next available idea. Otherwise teach just the missing distinction and let them use it in a changed case. No further paraphrases.";
    } else if (suggestNext) {
      direction = "If the latest reasoning holds without a supplied clue, briefly connect it to the reserved task. Avoid another version of this question. If you supplied a missing step, let them use it first.";
    } else if (repeated) {
      direction = "This decision has been practised repeatedly. Stop rephrasing it. Consolidate the useful distinction briefly and address only an unresolved idea in a genuinely different case.";
    } else if (supported) {
      direction = "They have used the idea with help. Try one independent decision with different givens. Do not supply the missing clue again.";
    }
    return { repeated, attempts: completed.length, stage, suggestNext, direction };
  }
  const direction = asking ? "" : repeated ? "Skip the repeated question. Address only what remains open."
    : supported ? "Help contributed here. Look for an uncued opportunity when useful."
    : observed ? deeperQuestion(settings, reviews) ?? "" : "";
  return { repeated, attempts: completed.length, stage, direction };
}
