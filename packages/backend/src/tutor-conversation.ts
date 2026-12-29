import { DomainError } from "./core.js";
import type { TutorBoard } from "./tutor-board.js";

// A correction explicitly refers to the previous utterance. A disagreement
// with the teaching, a new answer or a bare “no” does not retract evidence.
export function correctionToSpeech(message: string): string | null {
  const phrase = message.trim().replace(/[’‘]/g, "'");
  const correction = /^(?:(?:sorry|no|wait|actually)[,.\s]+)*(?:(?:you misheard me|that(?:'s| is) not what i said|i did(?:n't| not) say that)[.,!:\s]+)?(?:i meant to say|i actually said|what i said was|ich wollte sagen|ich habe gesagt)[,:\s]+(.+)$/iu.exec(phrase)
    ?? /^(?:no|sorry|you misheard me|that's not what i said)[,.\s]+i (?:said|meant)[,:\s]+(.+)$/iu.exec(phrase);
  if (correction?.[1] && /[\p{L}\p{N}]/u.test(correction[1])) {
    // Keep the original typography so quotations still match the transcript.
    return message.trim().slice(-correction[1].length);
  }
  if (/^(?:(?:no|wait|sorry)[,.\s]+)?(?:you misheard me|that(?:'s| is) not what i said|i did(?:n't| not) say that|das habe ich nicht gesagt)[.!?]*$/iu.test(phrase)) return "";
  return null;
}

function requestsMoreChallenge(text: string) {
  const phrase = text.replace(/^(?:(?:i mean|honestly|like|you know|i think) )+/, "");
  const objection = phrase
    .replace(/^(?:(?:that|this|it)(?:'s| is| was)|(?:this|that|your|the) question(?:'s| is| was)) /, "")
    .replace(/^(?:(?:just|really|way|a|such a|pretty|so|very) )+/, "");
  if (/^(?:too (?:easy|simple|basic|obvious)|(?:stupid|dumb|silly|pointless|obvious|trivial) question)\b/.test(objection)) return true;
  if (/^(?:this|that|your|the) question\b/.test(phrase) && /^(?:stupid|dumb|silly|trivial|obvious|pointless)\b/.test(objection)) return true;
  return /^(?:(?:give|ask) me (?:something (?:harder|more challenging)|a (?:harder|more challenging) question)|make (?:it|this) harder|challenge me|(?:das ist |die frage ist )?(?:viel )?zu (?:einfach|leicht)|stell mir eine schwierigere frage)$/.test(text);
}

// These cover short, unambiguous navigation requests even when Live sends
// them as ordinary answers. Longer, mixed and multilingual utterances are
// interpreted in context by the teaching model.
export type TutorCue = "next" | "continue" | "clarify" | "help" | "stretch" | "accept" | "decline" | "return" | null;

// Only an explicit request for a named exercise is permission to switch.
// Return the learner's own phrase, never a skill invented by the model.
export function requestedSkill(message: string): string | null {
  const phrase = message.trim().replace(/[\s.?!]+$/u, "");
  const request = /^(?:(?:please|hey)[, ]+)?(?:(?:can we|could we|let['’]?s|help me|i want to|i['’]d like to) )?(?:please )?(?:practi[cs]e|drill|do (?:an?|one|some) (?:short )?(?:exercise|practice) (?:on|with)) (.{2,90}?)(?: first| before (?:we (?:continue|move on)|that)| please)?$/iu.exec(phrase)
    ?? /^(?:können wir|lass uns|ich möchte) (?:erst |zuerst )?(.{2,90}?) (?:üben|trainieren)$/iu.exec(phrase);
  const skill = request?.[1]?.trim();
  if (!skill || skill.length > 120 || !/[\p{L}\p{N}]/u.test(skill) ||
      /[?!.;,\n]|\b(?:if|unless|but|or|not|never|instead|without|don['’]?t|another|different|nicht|oder|wenn|aber)\b/iu.test(skill)) return null;
  if (/^(?:(?:a|the|one|this|that|my|some|new|more)\s+)*(?:it|this|that|one|these|those|more|again|together|problem|step|example|question|exercise|task|skill|topic|subject|practice|das|es|weiter)$/iu.test(skill)) return null;
  return skill;
}

export function tutorCue(message: string, offeredSkill: string | null, inDetour: boolean, problem: boolean): TutorCue {
  const words = message.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim()
    .replace(/^(?:(?:well|um|uh|so|please|alright|actually|right|thanks|hey) )+/, "");
  const text = words
    .replace(/^(?:(?:ok|okay|yeah|sure|please|can we|could we|can you|could you|let's|lets|just) )+/, "")
    .replace(/(?: (?:please|thanks|now|then))+$|^ +/g, "");
  // An objection to the level of our question is feedback on the task.
  // Merely mentioning an easy condition in a study isn't such a request.
  if (requestsMoreChallenge(text)) return "stretch";
  if (offeredSkill && !inDetour) {
    if (/^(?:no|no thanks|not now|later|stay here|keep going|nein|continue|stay with this|stick with this)$/.test(text) ||
        /^(?:no|not now|no thanks) (?:(?:just|let'?s|can you|could you|can we|please) )*(?:walk|help|explain|show|continue|keep|stay|stick|do)\b/.test(words) ||
        /^(?:keep going with|stick with|stay on|finish) (?:the |my )?(?:original |current )?(?:problem|question|exercise|task)$/.test(text)) return "decline";
    if (/^(?:yes|sure|ok|yeah|okay|yes please|do it|try it|do that|that sounds good|sounds good|go ahead|yes let'?s (?:do|try) (?:it|that)|practi[cs]e (?:that|this) first|ja|gerne)$/.test(text)) return "accept";
    const request = /^(?:(?:yes|yeah|sure|ok|okay) )?(?:(?:let'?s|can we|could we|i'?d like to|i want to) )?(?:practi[cs]e|work on|try) (.{1,90}?)$/.exec(words)?.[1];
    if (request && !/\b(?:no|don'?t|not|instead|original|but|without|another|different)\b/.test(words)) {
      const target = request.replace(/^(?:the |a )| (?:first|please|now)$/g, "");
      const skill = normalized(offeredSkill);
      if (/^(?:it|that|this|that first|short exercise|practice exercise)$/.test(target) ||
          (target.length >= 4 && (" " + skill + " ").includes(" " + target + " "))) return "accept";
    }
  }
  if (problem && /^(?:continue|go on|keep going|next step|what'?s (?:the )?next(?: step)?|what (?:is|comes) next|weiter)$/.test(text)) return "continue";
  if (/^(?:(?:move on|go on|skip|skip this|pass|next|continue|go to the next|(?:try|do|give me|show me) (?:another|a new|a different))(?: (?:one|question|exercise|problem|case|example|topic|this|to the next one))?(?: or what'?s next)?|what'?s next|what is next|what comes next|weiter|nächste (?:frage|aufgabe)|überspringen)$/.test(text)) {
    return inDetour ? "return" : "next";
  }
  if (inDetour && /^(?:go |get |take me )?back(?: to (?:the |my )?(?:original |first )?(?:problem|question|exercise|task))?$|^return to (?:the )?(?:original )?(?:problem|question)$/.test(text)) return "return";
  // Only an entire request for orientation counts. A tentative answer
  // after "I'm not sure" can still contain useful reasoning.
  if (/^(?:(?:i(?:'m| am) )?(?:(?:really|quite|entirely) )?not sure(?: (?:about (?:that|this)|what (?:that|it|this) (?:is|means)))?|i (?:don'?t|do not) know (?:that (?:term|one)|what (?:that|this|it) (?:is|means))|i(?:'ve| have) never heard (?:of )?(?:that|this|it)(?: before)?|(?:that|this) is new to me|ich bin (?:mir )?nicht sicher|das kenne ich nicht|no lo sé|je ne sais pas|non lo so|não sei)$/u.test(text)) return "help";
  // An explicit request to be taught takes priority over merely rewording
  // the prompt, even if the request starts by saying the prompt is unclear.
  if (/^(?:(?:i )?(?:have no idea|don'?t know|do not know|don'?t understand|do not understand|am not sure)|i'?m not sure) (?:what (?:you(?:'re| are) asking|to do|you mean)|(?:your|this|the) question) (?:(?:could you|can you|please|just) )*(?:explain|show me|teach me)(?: (?:it|this|that|how|again|first|to me))*$/.test(text)) return "help";
  if (/^(?:(?:i )?have no idea what (?:you(?:'re| are) asking|you mean|to do)|what (?:are you asking|am i meant to do))$/.test(text)) return "clarify";
  if (/^(?:(?:this|that|your|the) question (?:makes no sense|does(?:n't| not) make (?:any )?sense|isn't clear)|die frage ergibt keinen sinn)$/.test(text)) return "clarify";
  if (/^(?:huh|what (?:am i (?:supposed|meant) to do|should i (?:do|answer)|do i do)(?: (?:now|here|with that|with this))?|(?:ask|say|put) (?:that|it|the question) (?:another way|more simply|in simpler words)|(?:i )?(?:don'?t|didn'?t|do not) (?:understand|get|follow) (?:the|your|that|this) question|(?:that|the|your) question (?:is|was) (?:confusing|unclear)|was soll ich (?:hier |jetzt )?(?:tun|machen))$/.test(text)) return "clarify";
  if (/(?:not sure|don'?t (?:know|understand|get)|do not understand|confused (?:by|about)) (?:exactly )?(?:what|which) (?:exactly )?(?:you(?:'re| are)?|i(?:'m| am)? supposed|the question)|(?:^| )what (?:exactly )?(?:are you asking|do you (?:mean|want me to do))|(?:^| )(?:rephrase|clarify) (?:that|the question|it)|(?:^| )i'?m confused$|was (?:genau )?meinst du|ich verstehe die frage nicht/.test(text)) return "clarify";
  if (/^(?:(?:i )?(?:honestly |really |just )?(?:don'?t know|have no (?:idea|clue)|can'?t remember|forgot)|(?:i'?m )?lost|no idea|idk)(?: (?:(?:please|can you|could you|just) )*(?:show me|explain|tell me|teach me|walk me through)(?: (?:it|how|this|that|the answer|the steps))?)?$/.test(text)) return "help";
  if (/^(?:(?:i )?(?:don'?t know|do not know|have no idea|don'?t get it|don'?t understand|am stuck|need help)|i'?m stuck|help(?: me)?|hint|(?:give me |show me )?(?:a |the )?(?:hint|answer|solution|formula|explanation)|explain(?: it| this| that)?(?: to me)?|show me(?: how)?|walk me through (?:this|it)|keine ahnung|ich weiß es nicht|erklär(?:e)? (?:mir )?(?:das|es))(?: (?:please|can you (?:explain|show me)(?: it| how)?))?$/.test(text)) return "help";
  return null;
}

export const courseMoves = ["stay", "probe", "clarify", "step", "wrap", "understood", "moveOn", "teachAndApply"] as const;
export type CourseMove = typeof courseMoves[number];

// The same boundaries apply to an ordinary reply and a richer board turn.
// Eligibility and citations are validated separately from this decision.
export const teachingPolicy = [
  "Consider offered work and justified challenges to a premise. Agreement, a displayed value or an echoed clue alone shows no new reasoning.",
  "End active work with an answerable question or concrete action. Never ask them to repeat your answer. A conclusion has no new task.",
].join("\n");

const moveMeaning: Record<CourseMove, string> = {
  stay: "direct help or discussion",
  clarify: "clearer wording",
  step: "next part of this task",
  probe: "one neutral question about an uncertain target without a clue, correction or pointer",
  understood: "new application after success",
  teachAndApply: "new case after teaching",
  moveOn: "requested change without credit or penalty",
  wrap: "solved problem, conclusion or eligible handoff, including success with help",
};

export function conversationPolicy(moves: CourseMove[], returning = false) {
  return moves.map(move => {
    const meaning = returning && ["understood", "moveOn", "wrap"].includes(move)
      ? "return to the paused task" : moveMeaning[move];
    return move + " = " + meaning;
  }).join(". ") + ".";
}

function normalized(value: string) {
  return value.toLocaleLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}+\-*/=<>]+/gu, " ").trim();
}

// A quoted question can be the material being analysed. Count only the
// questions addressed to the learner, including non-Latin question marks.
function questions(text: string) {
  const outside = text.replace(/“[^”]*”|«[^»]*»|"[^"]*"|「[^」]*」/gu, "…");
  return outside.match(/[?？؟]+/gu)?.length ?? 0;
}

export function oneQuestion(text: string) {
  return questions(text) === 1 && /[?？؟]\s*$/u.test(text) && /[\p{L}\p{N}]/u.test(text);
}

// Asking a student to confirm our correction cannot distinguish a slip
// from a mistaken rule. A probe gets one neutral question. After teaching,
// the learner must do something with the idea beyond echoing our words.
export function checkTeachingQuestion(text: string, probe: boolean, afterHelp: boolean) {
  const sentences = text.trim().split(/[.!。！;；]\s+|\n/u);
  const question = sentences.at(-1) ?? "";
  const leading = /\b(?:do you mean|did you mean|are you saying|would you agree|isn['’]?t it (?:true|the case)|meinst du|willst du sagen)\b/iu;
  if (probe && (!oneQuestion(text) || sentences.length > 1 || text.length > 180 ||
      leading.test(text) || /\b(?:or|oder)\b|,\s*(?:right|correct)\s*\?/iu.test(text))) {
    throw new DomainError("INVALID_TUTOR_REPLY", "Probe with one neutral question under 180 characters. Omit the correction, preface, suggested answer and options. Change one condition and ask what follows.");
  }
  if (!probe && afterHelp && /\b(?:repeat (?:that|it|what i)|say (?:that|it) back)\b/iu.test(question)) {
    throw new DomainError("INVALID_TUTOR_REPLY", "Give them a decision they cannot settle by repeating the supplied answer.");
  }
}

// Only an exact sentence or complete suggested answer copied from a
// disclosure is an echo. Short terms, numbers and rephrasings remain usable.
export function repeatsDisclosure(message: string, previous: string) {
  const words = normalized(message);
  if (words.split(" ").length < 5) return false;
  return previous.split(/[.!?。！？;；]\s+|\n|\b(?:do you mean|did you mean|are you saying)\s+/iu)
    .some(sentence => normalized(sentence) === words);
}

// A direct invitation to work can be clearer than phrasing a command as a
// question. For other wording the normal question-mark rule still applies.
const commands = new Set([
  "add adjust build calculate change circle compare complete connect convert derive drag draw enter estimate fill find finish",
  "highlight label link make mark match move place plot point put read rewrite select set simplify sketch solve sort subtract tap write",
  "apply check choose classify contrast decide define describe determine discuss distinguish evaluate explain give identify justify",
  "list name pick predict say show state summarise summarize tell trace try type use",
  "zeig zeige nenn nenne erklär erkläre zieh ziehe wähle berechne beschreibe verbinde zeichne tippe vergleiche markiere gib begründe",
].join(" ").split(" "));

function handoff(text: string) {
  if (oneQuestion(text)) {
    // Generic agreement is not a check of the underlying idea.
    return !/(?:^|[.!。]\s+)(?:does (?:that|this|it) make sense(?: now)?|(?:are you )?ready(?: to continue)?|(?:do you )?(?:understand|get it)(?: now)?|got it|okay|ok|any questions|what do you think|alles klar|verstanden)\s*[?？؟]+$/iu.test(text);
  }
  if (questions(text)) return false;
  const last = text.split(/(?:[.!。]\s+|\n)/u).at(-1)?.trim().toLowerCase() ?? "";
  const command = last.replace(/^(?:(?:now|next|then|please|your turn|on the (?:board|graph)|try to|jetzt|nun|bitte)[,:\s]+)*/u, "");
  const [verb, object] = command.split(/\s+/u, 2);
  return !!verb && !!object && commands.has(verb);
}

// A short qualifier can follow a problem, e.g. “Use g = 9.8 m/s².”
// Keep it in every presentation but check the question itself for echoes.
export function qualifiedProblem(text: string) {
  const parts = /^(.+[?？؟])\s+((?:explain|justify|use|show|erklär|erkläre|begründe|verwende|zeige)\s+[^?？؟\n;；]{1,96})$/isu.exec(text);
  if (!parts || /[.!。！](?!\d|$)/u.test(parts[2]!) || !oneQuestion(parts[1]!)) return;
  return parts[1]!;
}

/** Validate what will actually be spoken. The client adds a practice
 * invitation or restores a paused prompt separately, never both. */
export function withLearnerHandoff(text: string, closing: boolean, invitation: string | undefined, boardTask?: string, newProblem = false) {
  const line = text.trim();
  if (closing || invitation !== undefined) {
    if (questions(line)) throw new DomainError("INVALID_TUTOR_REPLY", "Use a specific conclusion without a question. Any invitation or returning prompt is spoken separately.");
    if (invitation !== undefined && !oneQuestion(invitation)) {
      throw new DomainError("INVALID_TUTOR_REPLY", "Ask one clear yes/no question to switch to practice in suggestion.question.");
    }
    return line;
  }
  if (handoff(line)) return line;
  if (newProblem) {
    const problem = qualifiedProblem(line);
    if (problem && handoff(problem)) return line;
    throw new DomainError("INVALID_TUTOR_REPLY", "Put all givens and constraints first. End text with one specific task or question. Leave nothing after the question mark.");
  }
  // An otherwise valid response may contain the next action only in the
  // new board's instructions. Make that same action audible without a retry.
  const instruction = boardTask?.trim();
  if (instruction && line && !questions(line) && handoff(instruction) && !line.endsWith(instruction)) {
    return line + " " + instruction;
  }
  throw new DomainError("INVALID_TUTOR_REPLY", "Leave one answerable question or specific action, or conclude a resolved task with wrap.");
}

// A change of numbers, punctuation, names or feedback is weak evidence
// of a new application. Keep such an exercise usable as ordinary practice.
export function differentApplication(previous: string[], next: string) {
  function content(value: string) {
    const task = value.split(" · ").at(-1) ?? value;
    return new Set(normalized(task).replace(/\p{N}+/gu, "#").split(" ").filter(word => word.length > 1));
  }
  const after = content(next);
  if (!after.size) return false;
  return previous.every(text => {
    const before = content(text);
    if (!before.size) return true;
    const common = [...after].filter(word => before.has(word)).length;
    return common / Math.max(before.size, after.size) < 0.75;
  });
}

// Compare the question itself, separating it from preceding feedback.
// A reworded request for the same contrast can repeat the question even
// when the scaffolding verbs and subject of the sentence have changed.
export function checkRepeatedQuestion(previous: string, next: string, message: string) {
  if (/\b(?:repeat|say (?:that|it) again|read (?:that|it)|wiederhol\w*)\b/i.test(message)) return;
  function lastQuestion(text: string) {
    if (!/[?？]\s*$/u.test(text)) return "";
    return normalized(text.trim().slice(0, -1).split(/[!?。！？;；\n]|[.:—]\s+/u).at(-1) ?? "");
  }
  const contrast = (question: string) => /\b(?:more than|beyond|apart from|besides|other than|instead of|rather than) (?:(?:just|simply|merely|only) )*(.+)$/.exec(question)?.[1];
  const before = lastQuestion(previous), question = lastQuestion(next);
  const pivot = contrast(question);
  if ((question.length >= 20 && question === before) ||
      (pivot && pivot.length >= 10 && pivot.includes(" ") && pivot === contrast(before))) {
    throw new DomainError("INVALID_TUTOR_REPEAT", "You already asked for this reasoning. Keep any supported recognition and wrap, or ask about a genuinely different application.");
  }
}

export function checkNewTask(old: TutorBoard, board: Omit<TutorBoard, "id">) {
  const content = ({ items, points, rows, columns, edges, plot, ui }: Omit<TutorBoard, "id">) =>
    JSON.stringify([normalized(JSON.stringify([items, points, rows, columns])), edges, plot?.curves ?? [],
      ui?.workspace ?? (ui ? [ui.pieces, ui.groups, ui.links, ui.fields] : null)]);
  const sameContent = old.kind === board.kind && content(old) === content(board);
  const before = normalized(old.instructions), after = normalized(board.instructions);
  const beforeWords = new Set(before.split(" ")), afterWords = new Set(after.split(" "));
  const overlap = [...beforeWords].filter(word => afterWords.has(word)).length / Math.max(beforeWords.size, afterWords.size);
  if (sameContent && (before === after || overlap > 0.75) ||
      sameContent && old.kind === "diagram" && normalized(old.title) === normalized(board.title)) {
    throw new DomainError("INVALID_TUTOR_REPEAT", "Use a genuinely different example AND prompt. Change the task, not only its title.");
  }
}
