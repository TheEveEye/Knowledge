import { tutorCue } from "./tutor-conversation.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { matchesLine } from "./tutor-plot.js";
import { resumeRequest, sessionIntent } from "./tutor-session-intent.js";
import { compareExercise } from "./tutor-exercise.js";
import { hash } from "./core.js";
import { matchGroups } from "./tutor-activity.js";
import { usesAdvisedTeaching, usesLiveTeacher } from "./tutor-version.js";

type Need = "form" | "reason" | "condition" | "teach" | "clarify" | "apply" | "visual" | "target" | "arrangement" | "verify" | "step";
type Focus = { kind: Need; version: number; question: string; followedUp: boolean };
const words = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
  .replace(/[,.!?…;:–—\s]+/gu, " ").trim();

// Only clear requests, not tentative answers prefaced by uncertainty.
export function helpRequest(text: string): "teach" | "clarify" | undefined {
  const cue = tutorCue(text, null, false, false);
  if (cue === "help" || cue === "clarify") return cue === "help" ? "teach" : "clarify";
  const s = words(text);
  if (/^(?:(?:well|so|okay|um|uh|please|actually) )*(?:(?:can|could|would) (?:we|you|i) |let's |i (?:want|need) to )?(?:please )?(?:learn|teach|explain|start|go over)(?: \w+){0,5} from (?:scratch|the beginning|the basics)(?: please)?$/u.test(s)) return "teach";
  if (/\b(?:we|i) (?:haven't|have not|hadn't|had not|never|have never|didn't|did not) (?:really |even |ever |yet )*(?:worked on|covered|learned|learnt|done|studied|seen|gone over|been taught|talked about|heard of) (?:that|this|it|these|those)(?: one| topic| term| concept)?(?: before| yet| in class| at all| so far)*$/u.test(s) ||
      /\b(?:i'm (?:completely |really )?unfamiliar with (?:that|this|it)|das haben wir (?:noch )?nicht (?:gemacht|gelernt|behandelt))$/u.test(s)) return "teach";
}

// An idle caption can end inside a word. Keep the existing request's
// receipt through a recognizable unfinished reason or destination. Each
// revision is checked again from the original end, including corrections.
const visualContinuations = [
  "because", "since", "'cause", "so i can", "so we can", "so that i can", "so that we can", "weil",
  "on my notebook screen", "on the notebook screen", "in my notebook", "in the notebook",
  "on my screen", "on the screen", "on my page", "on the page", "on my board", "on the board",
];

export function extendsVisualRequest(suffix: string) {
  if (suffix.length > 240) return false;
  // Speech recognition often appends the first question's punctuation
  // together with the reason. A second question still supersedes it.
  suffix = suffix.replace(/^[\s,.!…;:–—]*[?？؟]?[\s,.!…;:–—]*/u, "").toLowerCase().replace(/[’‘]/gu, "'");
  if (suffix.length >= 3 && visualContinuations.some(phrase => phrase.startsWith(suffix))) return true;
  const tail = words(suffix);
  return !tail || /^(?:please|thanks|thank you|bitte|danke|compar(?:e|ing) (?:the|these|those) (?:two|both)|(?:(?:and )?put it )?(?:(?:in|on) )?(?:the |my )?(?:notebook(?: screen)?|screen|board|page))$/u.test(tail) ||
    /^(?:because|since|'cause|so (?:that )?(?:i|we) can|weil)\b/u.test(tail) &&
    !/[\d=+*/^<>|?？؟]|\b(?:instead|rather|except|actually|cancel|wait|stop|no|never|not|don't|but|different|another|new|change|replace|add|remove|show|draw|move|hide|plot|switch|forget|wrong|make|can you|could you|would you|nicht|doch|aber)\b/iu.test(suffix);
}

export function visualTail(text: string) {
  return /^(?:(?:maybe |hopefully )?(?:(?:that |it |this )?helps|(?:that |it )?would help)(?: me| a bit| a little)?|please|thanks|thank you|bitte|das hilft|compar(?:e|ing) (?:the|these|those) two)$/u.test(words(text));
}

// Only whole requests qualify. A learner may repair the audio and then
// give an explanation in the very same turn.
export function conversationRepair(text: string) {
  const phrase = words(text).replace(/\s+\[(?:mouth noise|noise|inaudible|silence|breathing)\]?$/u, "")
    .replace(/^(?:(?:well|sorry|okay|ok|um|oh|wait|no|please|never mind|nevermind|yeah) )+/u, "")
    .replace(/(?: please| sorry| thanks| thank you| now)+$/u, "");
  return /^(?:(?:can|could|did|do) you (?:still |actually |just )?(?:hear|catch|get) (?:me|that|it|what i (?:just )?said|my (?:answer|question))|(?:i'm|i am) back|are you (?:still )?there|(?:you|it|the audio|your voice) (?:just |got |were |was )*(?:cut (?:off|out)|broke up)|i (?:didn't|did not|couldn't|could not) (?:hear|catch) (?:you|that|the (?:last part|end|question)))$/u.test(phrase) ||
    /^(?:(?:can|could|would|will) you (?:please |just )*)?(?:ask (?:me )?(?:your |the |that )?question again|(?:say|repeat|finish) (?:that|it|the last part|(?:your|the|that) question|what you were saying)(?: again)?|go back|say that one more time|noch mal bitte|wiederhol (?:das|die frage))$/u.test(phrase);
}

// A location can be a useful clue without distinguishing two outcomes.
// Only hold on an explicit claim or a request for the deciding evidence.
const distinction = /\b(?:sign change|changes? (?:its )?sign|negative .{0,40}positive|positive .{0,40}negative|increas\w* .{0,40}decreas\w*|decreas\w* .{0,40}increas\w*|below .{0,40}above|above .{0,40}below|second derivative|concav\w*|vorzeichenwechsel)\b/u;

// Match only a narrow mismatch between the requested form and the reply.
// A constant can itself be a valid expression. An explicit limiting claim
// in place of the expression, or a bare verdict in place of a reason, is
// a reason to probe, never a judgment of correctness.
export function missingForm(question: string, answer: string): "form" | "reason" | "condition" | undefined {
  const task = words(question.trim().split(/(?<=[.!?。！？])\s+/u).at(-1) ?? "");
  const reply = words(answer).replace(/^(?:(?:well|so|um|uh|maybe|i think|i guess|probably) )+/u, "");
  if (/\b(?:why|justify|what makes|what evidence)\b.*\b(?:not just|alone|instead|enough|sufficient|rather than)\b/u.test(task) &&
      (reply.match(/\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gu)?.length ?? 0) >= 2 &&
      !/\b(?:because|therefore|otherwise|could|would|might|if|implies|ensures|requires|must|need|cannot|can't|doesn't|does not|even|despite|rather|instead|different|change\w*|still|only|not)\b/u.test(reply)) return "reason";
  const extremum = /\b(?:minimum|maximum|extremum|turning point|tiefpunkt|hochpunkt)\b/u;
  if ((extremum.test(reply) || (extremum.test(task) && /\b(?:why|feature|what tells|how|justify|warum)\b/u.test(task))) &&
      /\b(?:zero|0|null|stationary|critical point|x[- ]?axis)\b/u.test(reply) &&
      !distinction.test(reply) && !/\b(?:not enough|doesn't mean|not necessarily|insufficient|could also|might|candidate|possible)\b/u.test(reply)) return "condition";
  // Naming a function at the end of a qualitative trend is not the
  // requested expression. Keep real algebra or a self-correction eligible.
  if (/\b(?:in terms of|expression|formula|equation)\b/u.test(task) &&
      /^(?:as|when) \S+ (?:approaches|tends to|goes to) \S+ .{1,65}\b(?:becomes?|gets?|comes?|moves?) (?:closer|nearer) to\b/u.test(reply) &&
      !/[=+×÷^]|\b(?:plus|minus|times|divided by|over|actually|instead|i mean)\b/u.test(reply)) return "form";
  if (!reply || /[=+×÷^]|(?:^| )(?:because|since|therefore|plus|minus the|times|divided by|squared|weil|denn) /u.test(reply)) return;
  if (/\b(?:(?:what|which|give|write|state|find|derive|tell me|work out) (?:is |do you get for |the |an? |simplified |general |exact )*(?:expression|formula|equation|function|rule)|(?:express|write|represent|give|describe)\b.{0,100}\bin terms of|(?:welche[nr]? |gib |nenne )(?:den |die )?(?:term|ausdruck|formel|gleichung))\b/u.test(task) &&
      /^(?:(?:as|when) \S+ (?:approaches|tends to|goes to) \S+ )?(?:(?:it|that|this|(?:the )?(?:value|result|answer|slope|ratio|quotient|expression)) (?:just )?(?:approaches|tends to|gets (?:closer|close) to|goes to|converges to)|the limit is|(?:es|das) (?:geht gegen|nähert sich)|der grenzwert ist) \S+(?: \S+){0,4}$/u.test(reply)) return "form";
  if (/\b(?:why|justify|give (?:a|your|one) reason|what evidence|how (?:can|do|did|would) you (?:know|tell|justify|support|decide)|warum|begründe)\b/u.test(task) &&
      /^(?:(?:it(?:'s| is)|the answer is) )?(?:yes|no|true|false|right|wrong|correct|incorrect|ja|nein|richtig|falsch|[+-]?\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)$/u.test(reply)) return "reason";
}

// Agreement alone carries no evidence. It need not trigger another exercise.
const comprehensionCheck = /\b(?:does (?:that|this|it|the)(?: \w+){0,4} make sense|is (?:that|this|it)(?: \w+){0,3} (?:clear|clearer|making sense)|(?:do you|did you) (?:understand|follow|get it|see (?:why|the difference))|are you with me|macht das sinn|ist das klar|hast du das verstanden)\b/iu;
const acknowledgment = /^(?:(?:ah|oh|um|uh|okay|ok|yeah|yes|no|right|sure|yep|mhm|thanks|got it|of course|i see|i get it|i understand|i follow|that makes sense|it does|i do|absolutely|ja|genau|danke) ?)+$/u;
const attempted = /\b(?:because|therefore|for example|which means|so that|if .{1,100} (?:then|would|could)|weil|deshalb)\b/iu;
const questionEnd = /[?？؟][”"’»)]*\s*$/u;

// Derive from the journal in conversation order. Revising a caption or
// restoring a board therefore can't leave a stale lock behind. Nothing in
// this function awards credit or waits for the assessment worker.
export function teachingNeed(lesson: TutorLesson, ignoreDisplay = false): Focus | undefined {
  if (!lesson.guide || lesson.detour || lesson.suspended || lesson.suggestion || lesson.current.wrapped) return;
  const task = spokenTaskVersion(lesson);
  let question = lesson.current.prompt.text;
  let need: Focus | undefined;
  let pendingVisual: Focus | undefined;
  let checkingGivens = lesson.current.instructionActive !== false;
  let mismatch: Focus | undefined;
  const stream = lesson.history.findLast(m => m.live?.promptVersion === task)?.live?.streamID;
  const learner = lesson.history.findLast(m => m.role === "student" && m.live?.promptVersion === task &&
    m.live.streamID === stream && !m.live.withdrawn);
  if (learner?.live && !learner.live.uncertain && !learner.live.blocked && !learner.live.visual &&
      (sessionIntent(learner.text) === "finish" ||
        !resumeRequest(learner.text) && tutorCue(learner.text, null, false, false) === "next")) return;
  for (const { role, text: original, version, live } of lesson.history) {
    if (!live || live.promptVersion !== task || live.visual || live.withdrawn || live.blocked) continue;
    if (!ignoreDisplay && live.requestedVisual && live.streamID === stream) {
      pendingVisual = live.visualOutcome ? undefined : { kind: "visual", question, version, followedUp: false };
    }
    if (live.presentedGroups && role === "student" && live.streamID === stream &&
        lesson.current.work.activity && hash(lesson.current.work.activity) === live.presentedGroups &&
        need && ["teach", "clarify", "apply"].includes(need.kind)) {
      // A new correct arrangement is a concrete attempt. It cannot
      // supply a requested explanation or deciding condition.
      need = undefined;
    }
    // Use the same separately timed final question as assessment. Do not
    // interpret the overlapped part as a new task or as learner evidence.
    const text = !live.uncertain ? original : role === "tutor" ? live.cleanTail : undefined;
    if (!text) continue;
    if (role === "tutor") {
      // Verification is a one-off screen offer after a premature sign-off.
      // An older review cannot follow the learner into a new exchange.
      const currentCheck = live.checkpoint?.kind !== "verify" || lesson.history.at(-1)?.version === version;
      if (currentCheck && live.checkpoint && live.checkpoint.kind !== "apply" && live.streamID === stream && !need && lesson.history.some(m =>
          m.version === live.checkpoint!.answer && m.role === "student" && m.live?.streamID === stream &&
          m.live?.promptVersion === task && !m.live.withdrawn && !m.live.blocked)) {
        need = { kind: live.checkpoint.kind, question, version, followedUp: false };
      }
      if ((checkingGivens || mismatch) && !live.requestedVisual &&
          (questionEnd.test(text) || /\b(?:move|find|calculate|build|give|compute|solve|draw|place|select|compare)\b/iu.test(text))) {
        const match = compareExercise(lesson.current.prompt.text, text);
        if (match === "conflict") mismatch = { kind: "target", question: lesson.current.prompt.text, version, followedUp: false };
        if (match === "same") mismatch = undefined;
        checkingGivens = false;
      }
      const tail = text.trim().split(/(?<=[.!?。！？])(?:\s+|(?=\p{Lu}\p{Ll}))/u).at(-1) ?? text;
      if (questionEnd.test(text) || /^(?:explain|describe|compare|give|show|tell|try|predict|apply|build|choose|justify|begründe|erkläre)\b/iu.test(tail)) {
        if (comprehensionCheck.test(tail)) continue;
        question = text;
        if (/\b(?:next (?:graph|question|exercise|topic)|move on|ready|would you like)\b/iu.test(tail)) continue;
        if (pendingVisual) pendingVisual.followedUp = true;
        if (need) need.followedUp = true;
      }
      continue;
    }
    if (sessionIntent(text) || live.requestedVisual || conversationRepair(text)) continue;
    if (!acknowledgment.test(words(text)) && !visualTail(text) && !questionEnd.test(text)) {
      checkingGivens = false;
    }
    // The course teacher and adviser decide when to revisit a difficulty.
    // Keep workspace obligations, without locking the lesson to a help phrase.
    const kind = usesAdvisedTeaching(lesson.settings.voiceVersion) && lesson.settings.mode === "topic" && lesson.objective.courseKey
      ? undefined : helpRequest(text) ?? (usesLiveTeacher(lesson.settings.voiceVersion) ? undefined : missingForm(question, text));
    if (kind) {
      need = { kind, question, version, followedUp: false };
      continue;
    }
    if ((!need && !pendingVisual) || visualTail(text) || !words(text) || /[?？؟]\s*$/u.test(text) ||
        /^(?:wait|hold on|one second|please|help|go on|repeat|again|(?:can|could|would) (?:you|we)|i mean|let me (?:finish|think))\b/u.test(words(text)) ||
        acknowledgment.test(words(text)) ||
        tutorCue(text, null, false, false)) continue;
    if (pendingVisual?.followedUp) pendingVisual = undefined;
    if (!need) continue;
    // A student can finish a split explanation without waiting for a
    // prompt. Help and visual requests need an actual return to teaching.
    if (need.followedUp || (["apply", "verify", "step"].includes(need.kind) && attempted.test(text)) ||
        (need.kind === "condition" && distinction.test(words(text))) ||
        ((need.kind === "form" || need.kind === "reason") &&
        /[=+×÷^]|\b(?:because|so that|since|therefore|plus|minus|times|divided|squared|weil|denn)\b/iu.test(text))) need = undefined;
  }
  if (mismatch) return mismatch;
  if (pendingVisual) return pendingVisual;
  const { groupCheck, board, instructionActive } = lesson.current;
  const arrangement = lesson.current.work.activity;
  // A full tray can depict the givens rather than the requested result.
  // Keep the option to move on private until this particular attempt
  // is revised. A stray tap must never interrupt the learner or earn a mark.
  if (!need && groupCheck && board.ui && arrangement && instructionActive !== false &&
      arrangement.groups.flat().length === board.ui.pieces.reduce((n, p) => n + p.count, 0) &&
      !matchGroups(board.ui, arrangement, groupCheck)) {
    const attempt = lesson.history.findLast(m => m.role === "student" && m.live?.streamID === stream &&
      m.live?.promptVersion === task && !m.live.withdrawn && !m.live.blocked && !m.live.visual &&
      !m.live.uncertain && !sessionIntent(m.text) && !acknowledgment.test(words(m.text)) &&
      !/^(?:hey|hi|hello|hallo)$/u.test(words(m.text)));
    if (attempt) return { kind: "arrangement", version: attempt.version, question: board.instructions, followedUp: false };
  }
  // An authenticated construction can be the requested application after
  // help. A drag, an automatic readout or unverified ink never qualifies.
  const { checkedConstruction: built, lineCheck, work, boardEvidenceCriterionIDs } = lesson.current;
  if (need && !["form", "reason", "condition"].includes(need.kind) && built && lineCheck && !lineCheck.followUp &&
      boardEvidenceCriterionIDs?.length && built.version > need.version && built.promptVersion === task &&
      built.streamID === lesson.history.find(m => m.version === need.version)?.live?.streamID &&
      !work.strokes.length && matchesLine(lineCheck, work.points)) return;
  return need;
}

export function focusAdvice(kind: Need): string {
  switch (kind) {
    case "step": return "Use the current line. Leave one operation to the learner.";
    case "verify": return "If still in doubt, check the discrepancy neutrally.";
    case "arrangement": return "The model differs from the requested state. Clarify the target when invited.";
    case "target": return "Own the changed given. Accept their answer to what they heard and clarify the actual target.";
    case "form": return "They gave a result. Check only the required expression if missing.";
    case "reason": return "If necessary, ask what supports the result.";
    case "condition": return "They identified a candidate. Check the deciding condition only if still open.";
    case "apply": return "Offer an uncued application when useful.";
    case "visual": return "Stay with the requested visual until confirmed or declined.";
    case "clarify": return "Clarify the decision without supplying the answer.";
    case "teach": return "Explain the missing idea directly.";
  }
}
