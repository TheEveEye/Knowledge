import { isDeepStrictEqual } from "node:util";
import type { TutorLesson } from "./tutor-lesson.js";
import { compareExercise } from "./tutor-exercise.js";
import { incompleteRequest, unfinishedClaim } from "./tutor-live-assessment.js";
import { movedAttachment } from "./tutor-sketch.js";
import { exerciseSketch } from "./tutor-diagram.js";
import { diagramRelations, statedDiagram } from "./tutor-diagram-facts.js";
import { interruptedHint, spokenTaskVersion } from "./tutor-live-support.js";
import { activeBoundary, isReservedQuestion, restatesCurrentTask } from "./tutor-guided-handoff.js";
import { spokenTokens, isNumberWord } from "./tutor-spoken-math.js";
import { writtenReaction } from "./tutor-reaction.js";
import { speechAside as aside, directQuestionAfterOverlap, invitesExplanation, isSpokenTask } from "./tutor-spoken-task.js";
import { uses023Workspace, uses022Teaching } from "./tutor-version.js";
import { declinedInvitation, hasSpokenClose, invitesQuestions, quotedInvitation } from "./tutor-closing.js";
import { sessionIntent } from "./tutor-session-intent.js";
import { diagramNumbers, diagramValues } from "./tutor-sketch-values.js";
export { isSpokenTask } from "./tutor-spoken-task.js";

type Message = TutorLesson["history"][number];

// A question mark can belong to the end of a sentence spoken across
// an interruption. Preserve the caption without assigning a new task.
function trailingQuestion(text: string) {
  const last = sentencesIn(text).at(-1)?.trim() ?? "";
  if (!/[?？؟]$/u.test(last)) return false;
  if (incompleteRequest(last)) return true;
  // "What would you set 10 N·m equal to?" is complete. Its numeric
  // tail after another speaker took the floor is not.
  if (/^(?:(?:now|so|then|specifically|and)[, ]+)*(?:what|which|who|how|where|why|when|was|wie|welche[rsn]?)\b/iu.test(last)) return false;
  return unfinishedClaim(last) ||
    /^(?:(?:and|or|so|then)\s+)?(?:[-+−]?\d|[=×÷])[^?]*\b(?:equal|equals|times|plus|minus|over|by|at|from|to|of|and|or)\s*[?？؟]$/iu.test(last);
}

function asksLearner(lesson: TutorLesson, text: string) {
  if (uses023Workspace(lesson.settings.voiceVersion) && trailingQuestion(text)) return false;
  return isSpokenTask(text) || uses022Teaching(lesson.settings.voiceVersion) && invitesExplanation(text);
}

function asksOrRepeatsBoard(lesson: TutorLesson, text: string) {
  return asksLearner(lesson, text) || text.trim().endsWith(lesson.current.prompt.text.trim());
}

// A question followed by more speech may be quoted, rhetorical or already
// answered. It can rule out a confident link, never establish one.
export function hasEmbeddedQuestion(text: string) {
  if (!/[?？؟]/u.test(text)) return false;
  const parts = text.split(/(?<=[?？؟])/u);
  const tail = parts.pop()!;
  return /[\p{L}\p{N}]/u.test(tail) && parts.some(part => isSpokenTask(part) && !invitesQuestions(part));
}

// Called only for a revision of the same tutor phrase on this presentation.
// Losing the last question in a caption does not reopen the preceding task.
export function trackQuestionRevision(lesson: TutorLesson, previous: Message, message: Message) {
  const live = message.live, old = previous.live;
  if (!live || !old) return;
  const optional = uses022Teaching(lesson.settings.voiceVersion);
  const invitation = optional && invitesQuestions(message.text);
  if (!invitation && asksOrRepeatsBoard(lesson, message.text)) return;
  let end = old.displacedQuestionEnd;
  if (end === undefined) {
    if (asksOrRepeatsBoard(lesson, previous.text) && !(optional && invitesQuestions(previous.text))) end = previous.text.length;
    else if (hasEmbeddedQuestion(previous.text)) end = null;
    else return;
  }
  const prefix = end ? previous.text.slice(0, end) : "";
  live.displacedQuestionEnd = /[.!?。！？؟]$/u.test(prefix) && message.text.startsWith(prefix) &&
    old.startMs === live.startMs && !old.uncertain && !old.visual && !old.blocked && !old.withdrawn &&
    old.currentQuestionAt === undefined && !invitation ? end : null;
}

// A prepared board can stay up through several different spoken cases.
// Only a follow-up about a decision already made can connect their parts.
export function continuesSpokenTask(text: string) {
  if (/\b(?:next (?:one|question|exercise|topic|case)|another|different (?:case|question|example)|new (?:one|case|example|question)|instead|suppose|imagine|what if|now (?:take|use|consider|try)|move on|change (?:the|that)|nächste|anderes beispiel|stattdessen)\b/iu.test(text)) return false;
  if (!isSpokenTask(text)) return true;
  const question = text.trim().split(/(?<=[.!?。！？؟])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u)
    .findLast(part => !aside.test(part.trim())) ?? "";
  return !/\b(?:if|unless|hypothetically|wenn|falls)\b/iu.test(question) &&
    /^(?:(?:and|so|but|now|then|okay|please)[, ]+)*(?:why|how (?:do|did|can) you|explain|justify|warum|wieso|begründe)\b|\b(?:this|that|these|those|it|them|your (?:answer|work|reasoning|choice)|the same|each|das|diese[rsn]?)\b/iu.test(question);
}

// Check the complete wording even when it arrived in several packets.
// Never borrow words from a completed question or another presentation.
function reservedCaptions(lesson: TutorLesson, history: readonly Message[], index: number) {
  const live = history[index]!.live!;
  const original = history[index]!.text;
  if (isReservedQuestion(lesson, original)) return true;
  let text = original;
  for (let i = index - 1; i >= 0 && text.length < 2000; i--) {
    const m = history[i]!;
    if (m.role !== "tutor" || m.live?.streamID !== live.streamID || m.live.promptVersion !== live.promptVersion ||
        m.live.blocked || m.live.withdrawn || m.live.visual || m.live.currentQuestionAt !== undefined ||
        /[?？؟]\s*$/u.test(m.text) || restatesCurrentTask(lesson, m)) break;
    text = m.text + " " + text;
    if (/[.!。！]\s*$/u.test(m.text)) break;
  }
  return text !== original && isReservedQuestion(lesson, text);
}

// A dependent "why?" cannot settle which exercise the learner answered.
// Follow references in conversational order, stopping at an independent
// question. A caption correction can therefore change this decision.
function followsReservedQuestion(lesson: TutorLesson, history: readonly Message[], index: number) {
  const live = history[index]!.live!;
  for (let i = index - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.live?.streamID !== live.streamID || m.live.promptVersion !== live.promptVersion) break;
    if (m.role !== "tutor" || m.live.withdrawn || !asksLearner(lesson, m.text)) continue;
    if (m.live.currentQuestionAt !== undefined || restatesCurrentTask(lesson, m)) break;
    if (reservedCaptions(lesson, history, i)) return true;
    if (!continuesSpokenTask(m.text)) break;
  }
  return false;
}

// A late packet (or an older phone) can split one question into two
// transcript entries. Recover only a mid-sentence join around a brief,
// fully enclosed acknowledgment. A genuine answer, command, correction,
// second question, or change of task must never be bridged here.
function interruptedQuestion(history: readonly Message[], index: number, task: number) {
  const end = history[index]!, tail = end.live!;
  if (!tail.uncertain || !/^[^?？؟]+[?？؟]$/u.test(end.text) || tail.endMs <= tail.startMs) return null;
  const same = (m: Message): m is Message & { live: NonNullable<Message["live"]> } =>
    m.action === "live" && m.version > task && !!m.live &&
    m.live.streamID === tail.streamID && m.live.promptVersion === task && !m.live.withdrawn &&
    !m.live.blocked && !m.live.visual && m.live.endMs > m.live.startMs;
  let cursor = index - 1;
  while (index - cursor <= 4 && history[cursor]?.role === "student") cursor--;
  const lead = history[cursor];
  if (!lead || cursor === index - 1 || lead.role !== "tutor" || !same(lead) || lead.live.uncertain ||
      /[?？؟]|[.!。！]$/u.test(lead.text) || lead.live.endMs > tail.startMs) return null;
  const replies = history.slice(cursor + 1, index);
  if (!replies.every(same)) return null;
  const first = replies[0]!.live, last = replies.at(-1)!.live;
  if (first.startMs <= lead.live.startMs || first.startMs > lead.live.endMs ||
      last.endMs <= tail.startMs || last.endMs >= tail.endMs || last.endMs - first.startMs > 1000 ||
      replies.some((m, j) => j > 0 && (m.live.startMs < replies[j - 1]!.live.endMs ||
        m.live.startMs - replies[j - 1]!.live.endMs > 400))) return null;
  const words = replies.map(m => m.text).join(" ").replace(/[,.!。！，\s]+/gu, " ").trim().replace(/’/gu, "'");
  if (words.length > 32 || !/^(?:(?:yes|yeah|yep|right|okay|ok|exactly|correct|mm|mhm|ja|genau|stimmt|oui|sí|sim|sì)(?: (?:true|yes|yeah|right|okay|ok|exactly|correct|genau|stimmt)){0,2}|mm[- ]?hmm?|uh[- ]huh|that's (?:right|true)|got it|makes sense|i see|alles klar|ja das stimmt)$/iu.test(words)) return null;
  const question = lead.text + " " + end.text;
  if (question.length > 6000 || !isSpokenTask(question)) return null;
  return { question, versions: [lead.version, ...replies.map(m => m.version)] };
}

function questionAfterOverlap(lesson: TutorLesson, history: readonly Message[], message: Message) {
  const { text, live } = message;
  const tail = live?.uncertain && live.cleanTail;
  if (!tail || !text.endsWith(tail) || !isSpokenTask(tail)) return null;
  const prefix = text.slice(0, -tail.length);
  if (/[?？؟]/u.test(prefix)) return null;
  if (/[?？؟]$/u.test(tail)) return { tail };

  // Without a question mark require both the phone's sentence boundary
  // and a matching learner interval. Never use a later overlap, a bare
  // fragment, or the absence of timing information to clear uncertainty.
  const boundary = live.cleanTailAfterMs;
  if (!uses022Teaching(lesson.settings.voiceVersion) || boundary === undefined ||
      boundary <= live.startMs || live.endMs - boundary < 1000 || !/[.!。！\n]\s*$/u.test(prefix) ||
      isSpokenTask(prefix) || !directQuestionAfterOverlap(tail)) return null;
  const replies = history.filter(m => m.role === "student" && m.live?.streamID === live.streamID);
  const overlap = replies.findLast(({ live: reply }) => reply && reply.promptVersion === live.promptVersion &&
    !reply.withdrawn && !reply.blocked && !reply.visual && reply.endMs === boundary && reply.startMs < boundary);
  if (!overlap || replies.some(({ live: reply }) => reply && reply.startMs < live.endMs && reply.endMs > boundary)) return null;
  return { tail, overlap: overlap.version };
}

/** Work in conversational order. A transcript revision keeps its original
 * position even when its storage version is newer than later turns. */
export function activeQuestion(lesson: TutorLesson, history: readonly Message[] = lesson.history, streamID?: string) {
  const task = spokenTaskVersion(lesson);
  const board = lesson.current.prompt.text;
  let question = board, version = task, uncertain = false, reserved = false;
  // An overlap can obscure words without changing the owner of the
  // answer. A different task, stream or display has no such guarantee.
  let unattributed = false;
  let joined: ReturnType<typeof interruptedQuestion> = null;
  let stream = streamID;
  const contextVersions: number[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (!m.live) {
      if (m.role === "tutor") break;
      continue;
    }
    if (m.live.promptVersion !== task || m.version <= task) {
      // An interrupted handoff is saved for the transcript only.
      if (m.role === "tutor") unattributed = true;
      break;
    }
    stream ??= m.live.streamID;
    if (m.role !== "tutor") continue;
    contextVersions.push(m.version);
    if (m.live.streamID !== stream) {
      // A reconnect may resume the confirmed board. Do not silently use a
      // follow-up from a different conversation as a new assessment.
      if (!m.text.trim().endsWith(board.trim()) || m.live.uncertain) unattributed = true;
      break;
    }
    if (m.live.visual || m.live.blocked || m.live.withdrawn) {
      unattributed = true;
      break;
    }
    // A clipped dash left by a previous client contains no spoken help.
    // Never ignore questions, symbols used as answers, or actual words.
    const displaced = m.live.displacedQuestionEnd;
    if (displaced === undefined && /^[—–]+$/u.test(m.text.trim()) && m.live.endMs - m.live.startMs <= 400) continue;
    // Keep the whole message in history so its disclosures still count as help.
    const clean = questionAfterOverlap(lesson, history, m);
    const recovered = clean?.tail;
    if (clean?.overlap) contextVersions.push(clean.overlap);
    const combined = !recovered && !lesson.current.work.strokes.length
      ? interruptedQuestion(history, i, task) : null;
    if (m.live.uncertain && !recovered && !combined) uncertain = true;
    const previous = history[i - 1];
    const lead = previous?.role === "tutor" && previous.live?.streamID === stream &&
      previous.live.promptVersion === task && !previous.live.withdrawn ? previous : null;
    // Exclusion is deliberately stricter than navigation. If Live already
    // asked the reserved question and a switch was interrupted, an answer
    // must not earn credit against the old objective.
    const optional = uses022Teaching(lesson.settings.voiceVersion);
    const invitation = optional && invitesQuestions(m.text);
    const asked = !invitation && asksOrRepeatsBoard(lesson, m.text);
    if (!combined && uses023Workspace(lesson.settings.voiceVersion) && trailingQuestion(recovered ?? m.text)) {
      // Do not turn the preceding task into a certain evidence link.
      uncertain = true;
      continue;
    }
    const ambiguous = displaced !== undefined || !asked && !combined && hasEmbeddedQuestion(m.text);
    if (invitation && !ambiguous) continue;
    const current = m.live.currentQuestionAt;
    const prefix = displaced ? m.text.slice(0, displaced) : "";
    reserved = current === undefined && !restatesCurrentTask(lesson, m) && (
      (optional ? reservedCaptions(lesson, history, i) : isReservedQuestion(lesson, m.text)) ||
      !!prefix && isReservedQuestion(lesson, prefix) ||
      !!recovered && isReservedQuestion(lesson, recovered) ||
      !!combined && isReservedQuestion(lesson, combined.question) ||
      !optional && !!lead && (isReservedQuestion(lesson, lead.text) || isReservedQuestion(lesson, lead.text + " " + m.text)) ||
      optional && (ambiguous || asksLearner(lesson, m.text) && continuesSpokenTask(m.text)) &&
        followsReservedQuestion(lesson, history, i));
    if (!reserved && !combined && !ambiguous && !asked) continue;
    if (ambiguous) {
      // Trailing instructions may qualify or withdraw the question. Retain
      // only a verbatim prefix for context. All disclosures stay in history.
      question = prefix;
      unattributed = true;
    } else {
      question = current !== undefined ? m.text.slice(current) : combined?.question ?? recovered ?? m.text;
    }
    // Ending an announcement frees the workspace. It does not by itself
    // prove which task a reply concerns. Keep ambiguous attribution open.
    if (current !== undefined && compareExercise(board, question) !== "same") unattributed = true;
    if (combined) {
      joined = combined;
      contextVersions.push(...combined.versions);
    }
    version = m.version;
    if (lead) contextVersions.push(lead.version);
    break;
  }
  // A rephrasing or a hint may be the latest question, even though Live
  // is already talking about the successor. Retain the exclusion until
  // that task is installed, corrected or replaced.
  if (activeBoundary(lesson)) reserved = true;
  return { question, version, spoken: version !== task, uncertain: uncertain || reserved || unattributed,
    unattributed, reserved, contextVersions, joined };
}

type Display = NonNullable<TutorLesson["voiceDisplay"]>;
const sentencesIn = (text: string) => text.trim().split(/(?<=[.!?。！？؟])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u);
const caseStart = /^(?:(?:now|next|then|so|okay)[, ]+)*(?:suppose|imagine|consider|assume|given|let(?!['’]s|\s+(?:me|us)\b)|what if|angenommen|stell dir)\b/iu;
const changeCase = /^(?:(?:now|next|then|so|okay|and)[, ]+)*(?:change (?:one|a|the|just|only|that)\b|(?:try |let['’]s )?revers(?:e|ing) (?:it|this|the problem)\b|(?:try|take|for|in|here['’]s|here is) (?:a |an |the )?(?:different|new|another|next) (?:example|case|problem|exercise|one)\b|what if\b|was wäre wenn\b)/iu;
const drawingNotice = /^(?:(?:now|okay|so|yes|sure|and)[, ]+)*(?:(?:the |your |our |this )?(?:notebook|sketch|diagram|drawing|screen) (?:now |already )?(?:shows?|is (?:up|visible|ready|on))\b|(?:let me|i['’]ll|i will|i['’]ve) (?:draw|sketch|put|show|added|drawn)\b)/iu;

// Compare the setup, not the last numeric answer. This normalization
// affects page continuity only, never grading or cross-turn attribution.
function comparableSetup(text: string) {
  return text.replace(/(\d)[ ‐‑–-]*(?:N[·⋅ ]?m\b|newtons?[ ‐‑–-]+met(?:er|re)s?\b)/giu, "$1 torque")
    .replace(/(\d)[ ‐‑–-]*(?:N|newtons?)\b/giu, "$1 newtons")
    .replace(/(\d)[ ‐‑–-]*(?:m|met(?:er|re)s?)\b/giu, "$1 meters")
    .replace(/(\d)[ ‐‑–-]*(?:°|degrees?\b)/giu, "$1 degrees");
}

// Equal numbers do not imply equal geometry. Compare the public setups,
// never a learner's answer or an inferred coordinate from their page.
function comparableDrawing(text: string, nativeFlow = false) {
  const board = exerciseSketch(text, "comparison", "", nativeFlow);
  // An unspecified side can have the same silhouette as the right side.
  // The public beam descriptions preserve that distinction for a later
  // question about sign. For other diagrams compare all the stated facts.
  return board && (/\b(?:hinge|pivot|fulcrum)\b/iu.test(text) ? board : diagramRelations(text) ?? board);
}

function changedSetup(previous: string, candidate: string, declared = false) {
  if (compareExercise(comparableSetup(previous), comparableSetup(candidate)) === "conflict") return true;
  const drawing = comparableDrawing(candidate, declared);
  if (!declared && !drawing) return false;
  // A branch may be available only on explicit request. An inconsistent
  // replacement still retires the old figure, keeping its ink in history.
  return !isDeepStrictEqual(drawing, comparableDrawing(previous, declared));
}

// A complete placement or transfer can start with a name and contain
// no numerals. Keep all its clauses, including the first named endpoint.
function drawnSetup(lesson: TutorLesson, clauses: string[]) {
  return clauses.length > 0 && uses023Workspace(lesson.settings.voiceVersion) && lesson.current.board.kind === "prompt" &&
    !lesson.settings.sourceIDs.length && statedDiagram(clauses.join(" "));
}

// A pinned prompt can repeat the setup verbatim. Check the new words,
// without treating a repeated "now change…" as a second transition.
const probesReasoning = /\b(?:how (?:did you|you) (?:get|got|arrive at|reach|obtain)|why (?:did you|you) (?:choose|pick)|your (?:answer|result) of)\b/iu;
export function drawingQuestion(task: string, display: Display) {
  const text = display.question?.text;
  const prefix = display.givens;
  if (!text || text === task || !prefix && probesReasoning.test(text)) return;
  if (!prefix || !text.startsWith(prefix)) return text;
  const repeated = task.startsWith(prefix);
  const facts = !repeated && diagramRelations(task);
  return repeated || facts && isDeepStrictEqual(facts, diagramRelations(prefix))
    ? text.slice(prefix.length).trim() : text;
}

// A spoken case can start with a quotation or an ordinary statement.
// Recognize its boundary only when the entire public prompt was heard,
// never by filling in a matching question from the prepared material.
function completeExample(lesson: TutorLesson, speech: string) {
  const { current, resources, settings } = lesson;
  if (!uses022Teaching(settings.voiceVersion) || !resources || settings.sourceIDs.length ||
      current.board.kind !== "prompt" || current.board.progression) return;
  return resources.examples.find(({ prompt }) => prompt !== current.board.instructions &&
    prompt !== current.prompt.text && speech.endsWith(prompt) &&
    (speech.length === prompt.length || /[.!。！]\s+$/u.test(speech.slice(0, -prompt.length))));
}

// The setup, a proposed result and the question can each be a separate
// caption. Keep a short contiguous run for display only. Explanations
// before the setup are not givens, and a number in feedback is not a case.
function splitSetup(lesson: TutorLesson, prior: Display, prefix: string, speech: string) {
  const joined = prefix + " " + speech;
  if (completeExample(lesson, joined)) return joined;
  const clauses = sentencesIn(prefix);
  const first = clauses.findLastIndex(s => caseStart.test(s) || changeCase.test(s));
  if (first >= 0) return clauses.slice(first).join(" ") + " " + speech;
  // An ordinary declarative setup may have no "suppose" or "now".
  // Require changed data about a previously specified quantity.
  const declared = drawnSetup(lesson, clauses);
  const setup = declared ? 0 : clauses.findIndex(s => /^(?:a|an|ein|eine)\s/iu.test(s));
  if (setup < 0 || !uses022Teaching(lesson.settings.voiceVersion) ||
      lesson.current.board.kind !== "prompt") return;
  const candidate = clauses.slice(setup).join(" ");
  const previous = prior.page?.text ?? lesson.current.board.instructions;
  if (changedSetup(previous, candidate, declared)) {
    return candidate + " " + speech;
  }
}

// Never join across a learner turn, a completed question or a change
// of presentation. A caption cannot add a grading or history link.
function displaySpeech(lesson: TutorLesson, prior: Display, index: number, live: NonNullable<Message["live"]>) {
  const { history, current } = lesson;
  const message = history[index]!;
  if (live.uncertain) {
    const tail = questionAfterOverlap(lesson, history, message);
    if (tail) return tail.tail;
    if (!current.work.strokes.length) return interruptedQuestion(history, index, spokenTaskVersion(lesson))?.question;
    return;
  }
  if (live.currentQuestionAt !== undefined) return message.text.slice(live.currentQuestionAt);
  let speech = message.text;
  let prefix = "";
  let startMs = live.startMs;
  for (let i = index - 1; i >= 0 && i >= index - 6 && speech.length + prefix.length < 2000; i--) {
    const m = history[i]!;
    if (m.role !== "tutor" || !m.live || m.live.streamID !== live.streamID ||
        m.live.promptVersion !== live.promptVersion || m.live.blocked || m.live.withdrawn ||
        m.live.visual || m.live.uncertain || m.live.currentQuestionAt !== undefined || /[?？؟]|[…—–]$/u.test(m.text) ||
        m.live.endMs <= m.live.startMs || m.live.endMs > startMs || startMs - m.live.endMs > 3000) break;
    if (prefix || /[.!。！]$/u.test(m.text)) {
      if (sentencesIn(m.text).some(isSpokenTask) || invitesQuestions(m.text)) break;
      prefix = m.text + (prefix ? " " + prefix : "");
      if (prefix.length + speech.length > 2000) break;
      startMs = m.live.startMs;
      continue;
    }
    if (!/[?？؟]$/u.test(speech) || /^\p{Lu}/u.test(speech)) break;
    speech = m.text + " " + speech;
    startMs = m.live.startMs;
  }
  return prefix ? splitSetup(lesson, prior, prefix, speech) ?? speech : speech;
}

function boardSetup(lesson: TutorLesson) {
  if (lesson.current.instructionActive === false) return;
  const parts = sentencesIn(lesson.current.board.instructions);
  const question = parts.pop();
  if (question && isSpokenTask(question) && !parts.some(isSpokenTask)) return parts.join(" ");
}

// An invitation ends the question, not the conversation. A fresh
// response must follow a real learner question on this presentation.
// Never undo an unrelated retirement, a decline, or an interruption.
// The learner's words do not become a new assignment or trusted givens.
function afterInvitation(lesson: TutorLesson, prior: Display, index: number) {
  if (!prior.retired || !uses023Workspace(lesson.settings.voiceVersion)) return false;
  const { history, current } = lesson;
  const message = history[index]!;
  const live = message.live!;
  if (current.wrapped || current.board.progression || lesson.settings.sourceIDs.length ||
      lesson.suspended || lesson.detour || lesson.suggestion || lesson.spokenBoundary || "pendingGoal" in lesson ||
      current.draft.trim() || activeBoundary(lesson) || live.uncertain && !live.visualOnly) return false;
  const at = history.findIndex(m => m.version === prior.version && m.role === "tutor");
  if (at < 0 || at >= index || !invitesQuestions(history[at]!.text) || quotedInvitation(history[at]!.text)) return false;
  const exchange = history.slice(at,index+1);
  if (exchange.some(m => !m.live || m.live.streamID !== live.streamID || m.live.promptVersion !== prior.promptVersion ||
      m.live.withdrawn || m.live.blocked || m.live.visual || m.live.endedWithConnection ||
      hasSpokenClose(m.text) || sessionIntent(m.text) === "finish")) return false;
  const learner = exchange.findLast(m => m.role === "student");
  if (!learner?.live || declinedInvitation(learner.text) || sessionIntent(learner.text) ||
      learner.live.startMs < history[at]!.live!.endMs ||
      /\b(?:cancel|never mind|forget (?:it|that)|stop|don['’]?t (?:draw|show|sketch)|do not (?:draw|show|sketch))\b/iu.test(learner.text)) return false;
  if (learner === message) return !!live.requestedVisual;
  // A stale sheet can make a reply inadmissible for assessment. Only
  // a clear Tutor restatement may supply the next setup in that case.
  if (learner.live.endMs > live.startMs || live.uncertain ||
      learner.live.uncertain && !learner.live.clearSpeech && !live.requestedVisual) return false;
  return !!learner.live.requestedVisual || /[?？؟]/u.test(learner.text) ||
    /\b(?:what if|how (?:would|could|does|do)|explain|help|clarify|show me|was wäre|warum|erklär\w*)\b/iu.test(learner.text);
}

// A direction to use a feature already on the page can start with
// "imagine". A mental comparison still needs that reference. A new
// assignment, a replacement value or an unrelated scenario does not.
function usingVisibleReference(speech: string, setup: string, question: string) {
  if (!/^(?:(?:now|then|so|okay)[, ]+)*(?:imagine|picture|visuali[sz]e) \p{L}+ing\b/iu.test(setup)) return false;
  if (/\b(?:instead|replace|different|another|new (?:case|problem|setup)|this time)\b/iu.test(setup)) return false;
  const pointed = /\b(?:look at|point to|refer to|start(?:ing)? (?:from|at)|follow|use|using|(?:at|under|above|below|beside|next to) (?:that|this|the (?:first|last)))\b/iu;
  const surface = /\b(?:mark|row|column|cell|blank|label|line|dot|arrow|point|diagram|drawing|sketch|graph|table|grid|picture|notebook)\b/iu;
  return pointed.test(speech) && (surface.test(setup + " " + question) && /\b(?:this|that|these|those|first|last)\b/iu.test(question) ||
    /\b(?:that|the|this) same\b/iu.test(setup) && /\b(?:would|could|might)\b/iu.test(question));
}

// An explicit dismissal can be followed by a clarification, before
// any new quantities have been stated. Match the current subject or a
// reference to its picture, never a negative, a quote or a question.
function setsAside(sentence: string, previous: string) {
  const match = /^(?:(?:now|so|okay|then)[, ]+)*(?:(?:let['’]s|let us|we can|we['’]ll) )?(?:set|put|leave) (?:it|that|this|(?:the|that|this|our|your) ((?:[\p{L}-]+ ){0,3}[\p{L}-]+)) aside(?: for now)?[.!]$/iu.exec(sentence);
  if (!match) return false;
  const noun = match[1]?.toLowerCase().split(" ").at(-1);
  return !noun || /^(?:example|question|exercise|problem|drawing|sketch|picture|diagram|graph|table|grid|setup)$/u.test(noun) ||
    previous.toLowerCase().split(/[^\p{L}-]+/u).includes(noun);
}

// Compare only display premises. Scoring deliberately abstains on a
// prompt with several values for one unit, but a newly assigned value
// still makes the old diagram unsafe to display or attach.
function replacesSetup(previous: string, earlier: string, setup: string, question: string, added?: string) {
  // A caption can span the planning request and the question about
  // its result. Only the new words can introduce a further change.
  if (added !== undefined) {
    const parts = sentencesIn(added);
    question = parts.pop() ?? "";
    setup = parts.join(" ");
  }
  const change = /\b(?:changes?|increases?|decreases?|scales?|doubles?|triples?|halves?|stretches?|grows?|shrinks?)\b/iu;
  function scope(text: string) {
    if (!change.test(text)) return;
    if (/\b(?:only|just) (?:one|the|a|an|1)\b|\b\p{L}+ alone\b/iu.test(text)) return "single";
    if (/\b(?:both|all|every) (?!are\b|of\b)\p{L}+/iu.test(text)) return "all";
  }
  const oldScope = scope(earlier) ?? scope(previous);
  const scopeNow = scope(setup + " " + question);
  if (oldScope && scopeNow && oldScope !== scopeNow) return true;
  // A direction such as “move it to…” is itself an audible task.
  // Leave calculated results and feedback on the current sheet.
  const assignment = /\b(?:mov(?:e[sd]?|ing)|replac(?:e[sd]?|ing)|set|chang(?:e[sd]?|ing)|halves?|doubles?|triples?|increase|decrease|shift|slide|reduce|raise|lower|adjust|switch|verschiebe|ändere)\b/iu;
  const premises = assignment.test(question) ? setup + " " + question : setup;
  if (!assignment.test(premises) && !/\b(?:this time|instead|now (?!we\b|you\b|that\b|look\b|count\b)|keep|take|use|jetzt)\b/iu.test(premises)) return false;
  const factor = (text: string) => text.match(/\b(double|triple|halve|quadruple)s?\b/iu)?.[1]?.toLowerCase();
  const nextFactor = factor(premises);
  const oldFactor = factor(earlier) ?? factor(previous);
  if (nextFactor && oldFactor && nextFactor !== oldFactor) return true;
  const priorValues = diagramValues(previous);
  const units = new Set([...priorValues].map(n => n.match(/[\p{L}°%Ω].*$/u)?.[0]).filter(Boolean));
  for (const n of diagramValues(premises)) {
    if (!priorValues.has(n) && units.has(n.match(/[\p{L}°%Ω].*$/u)?.[0])) return true;
  }
  // An event count can move from a noun phrase to a repeated verb.
  const repetitions = diagramNumbers(premises).match(/\b(\d+) times\b/iu);
  return !!repetitions && !priorValues.has(repetitions[1]!);
}

// Only the turn being confirmed can replace the display. Replies, help,
// interrupted speech and reconnects do not go looking for an earlier task.
function confirmDisplay(lesson: TutorLesson, prior: Display, index: number, extending?: Message): Display {
  const { history, current } = lesson;
  const message = history[index]!, { live, version } = message;
  if (!live || live.promptVersion !== prior.promptVersion ||
      live.withdrawn || live.visual || live.blocked || version <= prior.promptVersion) return prior;
  const anchor = { boardID: prior.boardID, promptVersion: prior.promptVersion, version };
  const followup = afterInvitation(lesson, prior, index);
  const added = extending && live.phraseID === extending.live?.phraseID && message.text.startsWith(extending.text)
    ? message.text.slice(extending.text.length).trim() : undefined;
  if (message.role !== "tutor") {
    if (!followup || !live.requestedVisual) return prior;
    // A direct request gets a new surface. Keep student speech in the
    // request field only, separate from the public exercise.
    const text = (current.instructionActive !== false && current.board.instructions.trim()) || current.prompt.text;
    return { ...anchor, page: { version, phraseID: live.phraseID, text } };
  }
  const speech = displaySpeech(lesson, prior, index, live);
  if (!speech) return prior;
  if (invitesQuestions(speech) && !quotedInvitation(speech)) return { ...anchor, page: prior.page ?? null, retired: true };
  if (activeBoundary(lesson)) return prior;
  if (uses023Workspace(lesson.settings.voiceVersion) && trailingQuestion(speech)) return prior;
  const example = live.currentQuestionAt === undefined ? completeExample(lesson, speech) : undefined;
  // The orientation can precede an exact reading of the displayed task.
  // It must not be interpreted as givens for a new sheet of paper.
  if (!example && !prior.page && current.board.instructions.trim() &&
      speech.trim().endsWith(current.board.instructions.trim())) return anchor;
  const previous = prior.page?.text ?? current.board.instructions;
  const sentences = sentencesIn(example?.prompt ?? speech);
  const leaving = uses023Workspace(lesson.settings.voiceVersion) && current.board.kind === "prompt" && !live.uncertain && !example
    ? sentences.findLastIndex(s => setsAside(s, previous)) : -1;
  const dismissed = leaving >= 0 && (added === undefined || added.includes(sentences[leaving]!));
  if (leaving >= 0) sentences.splice(0, leaving + 1);
  while (sentences.length > 1 && aside.test(sentences.at(-1)!)) sentences.pop();
  let question = sentences.pop()?.trim();
  // A bare request for justification belongs to the question just asked.
  // Keep both on the paper only within the same confirmed utterance.
  const preceding = sentences.at(-1)?.trim();
  if (question && /^(?:why(?: not)?|warum|wieso)\?$/iu.test(question) && preceding?.endsWith("?") &&
      !live.uncertain && message.text.includes(preceding) && asksLearner(lesson, preceding)) {
    question = preceding + " " + question;
    sentences.pop();
  }
  // The narration of a failed drawing can contain repeated numbers and
  // a coaching question. It is not a new problem or a new sheet of paper.
  if (uses023Workspace(lesson.settings.voiceVersion) &&
      /\b(?:diagram|drawing|sketch|visual|picture) (?:still )?(?:didn['’]t|hasn['’]t|isn['’]t|did not|has not|is not|failed to|won['’]t)\b/iu.test(speech) &&
      !sentences.some(s => caseStart.test(s) || changeCase.test(s))) return prior;
  // Two cases can end with the identical request ("What is its
  // derivative?"). A fresh setup takes precedence over that match.
  const newCase = leaving >= 0 || !!example || sentences.some(s => (caseStart.test(s) || changeCase.test(s)) && !drawingNotice.test(s) &&
    !current.prompt.text.includes(s) && !current.board.instructions.includes(s)) ||
    !live.uncertain && live.currentQuestionAt === undefined && drawnSetup(lesson, sentences) &&
    !sentences.some(isSpokenTask) && changedSetup(previous, sentences.join(" "), true);
  if (!newCase && (restatesCurrentTask(lesson, message) || message.text.trim() === current.prompt.text.trim())) return anchor;
  if (!question || !asksLearner(lesson, question)) {
    // A fully spoken spatial setup is useful while the question is
    // still being asked. Keep it separate from an answerable question.
    // Only the confirmed, unreserved words can reach the notebook.
    if (!uses023Workspace(lesson.settings.voiceVersion) || live.uncertain || live.currentQuestionAt !== undefined ||
        current.board.kind !== "prompt" || current.wrapped || current.board.progression || lesson.settings.sourceIDs.length ||
        lesson.detour || lesson.suspended || lesson.suggestion || lesson.spokenBoundary || "pendingGoal" in lesson ||
        !/[.!。！]$/u.test(speech) || /[?？؟]/u.test(speech) || isReservedQuestion(lesson, speech) ||
        reservedCaptions(lesson, history, index)) return prior;
    if (leaving >= 0) {
      // The former sheet must not reappear if the next prompt arrives
      // separately. An empty transition has no content to draw from.
      const text = sentences.concat(question ?? "").join(" ").trim();
      return { ...anchor, page: { version, phraseID: live.phraseID, text, setupOnly: true },
        ...(!text && { retired: true }) };
    }
    if (followup && !aside.test(speech)) {
      return { ...anchor, page: { version, phraseID: live.phraseID, text: speech, setupOnly: true } };
    }
    const parts = sentencesIn(speech);
    if (parts.some(isSpokenTask)) return prior;
    const fresh = added === undefined ? parts : sentencesIn(added);
    const update = fresh.findLastIndex(s =>
      replacesSetup(previous, prior.question?.text ?? previous, s, ""));
    if (update >= 0 && !prior.retired) {
      const text = fresh.slice(update).join(" ");
      return { ...anchor, page: { version, phraseID: live.phraseID, text, setupOnly: true } };
    }
    const start = parts.findLastIndex(s => caseStart.test(s) || changeCase.test(s));
    if (start < 0) return prior;
    const text = parts.slice(start).join(" ");
    if (!changedSetup(previous, text) || !exerciseSketch(text, live.phraseID)) return prior;
    return { ...anchor, page: { version, phraseID: live.phraseID, text, setupOnly: true } };
  }
  // Idle saves can occur halfway through a question. The overlap path
  // above independently verifies an unpunctuated clean tail.
  if (!/[.!?。！？؟]$/u.test(question) && !live.cleanTail) return prior;
  if (live.currentQuestionAt === undefined && (reservedCaptions(lesson, history, index) ||
      isReservedQuestion(lesson, speech) || continuesSpokenTask(question) && followsReservedQuestion(lesson, history, index))) return prior;

  // An opening paraphrase is weaker than the already visible source task.
  if (!newCase && !prior.question && !prior.retired && !current.checkedConstruction &&
      compareExercise(current.prompt.text, question) !== "conflict" && !history.slice(0, index).some(m =>
      m.role === "student" && m.live?.promptVersion === prior.promptVersion && !m.live.withdrawn)) return prior;

  // Never bring forward a previous question embedded in the same caption.
  sentences.splice(0, sentences.findLastIndex(isSpokenTask) + 1);
  if (!example) {
    // A display receipt or feedback about an earlier answer isn't a new
    // premise. In particular it must not become the persistent question.
    while (sentences.length && (drawingNotice.test(sentences[0]!) ||
      /^(?:exactly|correct|right|yes|well done|good|nice|that['’]s right)\b/iu.test(sentences[0]!))) sentences.shift();
  }
  const setup = sentences.findLastIndex(s => caseStart.test(s) || changeCase.test(s) || /^(?:here is|now|next)\b/iu.test(s));
  const declared = drawnSetup(lesson, sentences);
  const start = example ? 0 : setup >= 0 ? setup : declared ? 0 : sentences.findIndex(s =>
    /^(?:a|an|if|for|in|take|use|at|wenn)\b/iu.test(s) ||
    /[\p{N}=+×÷√]/u.test(s) || spokenTokens(s).some(token => isNumberWord(token.value)));
  const setupWords = start >= 0 ? sentences.slice(start).join(" ") : "";
  const setupText = (uses023Workspace(lesson.settings.voiceVersion) && !example &&
    movedAttachment(previous, setupWords, question)) || setupWords;
  const probingAnswer = !setupText && probesReasoning.test(question);
  const currentTeaching = uses023Workspace(lesson.settings.voiceVersion);
  if (currentTeaching && leaving < 0 && !example && !prior.retired && usingVisibleReference(speech, setupText, question)) {
    // Preserve the actual public drawing as the reference, separately
    // from the question about a hypothetical change.
    return { ...anchor, page: prior.page ?? null, question: { text: writtenReaction(setupText + " " + question), sameCase: true },
      ...(prior.givens && { givens: prior.givens }) };
  }
  const changed = !probingAnswer && (changedSetup(previous, setupText + " " + question, declared) ||
    currentTeaching && replacesSetup(previous, prior.question?.text ?? previous, setupText, question, added));
  const startsPage = leaving >= 0 || prior.retired || !!example || changed || changeCase.test(question) ||
    (newCase || changeCase.test(setupText)) && !!setupText && !previous.includes(setupText);
  const continuing = !startsPage && start < 0 && continuesSpokenTask(question) && !prior.retired &&
    compareExercise(prior.question?.text ?? current.prompt.text, question) !== "conflict";
  const sameCase = !startsPage && (live.currentQuestionAt !== undefined || continuing && prior.question?.sameCase !== false);
  const givens = start >= 0 ? setupText
    : continuing ? prior.givens ?? (sameCase ? boardSetup(lesson) : undefined) : undefined;
  const text = writtenReaction(givens ? givens + " " + question : question);
  // A previously valid schematic can suggest a sign that was never
  // specified, or omit a second force introduced by the question. Keep
  // that sheet intact in history and do not redraw it under new work.
  if (!startsPage && !probingAnswer && current.board.kind === "prompt" && uses023Workspace(lesson.settings.voiceVersion) &&
      exerciseSketch(previous, "comparison", drawingQuestion(previous, prior)) &&
      !exerciseSketch(previous, "comparison", question)) {
    return { ...anchor, question: { text: question, sameCase: false },
      page: { version, phraseID: live.phraseID, text: question, reference: previous } };
  }
  // Revise the question without resetting a drawing already in use. A
  // genuinely different exercise, including a one-fact variation on the
  // same prepared board, gets its own paper and its own display receipt.
  let page = prior.page ?? null;
  const originalDrawing = uses023Workspace(lesson.settings.voiceVersion) && !changed && !!setupText &&
    !prior.retired && (!startsPage || text === previous) && comparableDrawing(previous, true);
  if (originalDrawing && isDeepStrictEqual(originalDrawing, comparableDrawing(text, true))) {
    // A repeat may be dictated with different units or punctuation.
    // Keep the existing identity for ink and use one coherent prompt
    // for the diagram so the repeat isn't read as a second set of data.
    if (page) page = { version: page.version, phraseID: page.phraseID, text: originalDrawing instanceof Set ? previous : text };
    else return anchor;
  } else if (page?.setupOnly && !changed && text.startsWith(page.text)) {
    page = { version: page.version, phraseID: page.phraseID, text };
  } else if (startsPage && (changed || prior.retired || dismissed || page?.phraseID !== live.phraseID)) {
    page = { version, phraseID: live.phraseID, text };
  } else if (page?.setupOnly) {
    // The setup can remain as a reference even after the learner
    // interrupted it. Do not join their words into the next question.
    page = { version: page.version, phraseID: page.phraseID, text: page.text };
  }
  return { ...anchor, page, question: { text, sameCase }, ...(givens && { givens }) };
}

// Older sessions have only the ordered transcript. Fold those once on
// upgrade, then retain a single decision apart from the bounded history.
export function voiceDisplay(lesson: TutorLesson): Display {
  const boardID = lesson.current.board.id, promptVersion = spokenTaskVersion(lesson);
  const saved = lesson.voiceDisplay;
  if (saved) return saved.boardID === boardID && saved.promptVersion === promptVersion
    ? saved : { boardID, promptVersion, version: promptVersion };
  return lesson.history.reduce<Display>((prior, _, i) => confirmDisplay(lesson, prior, i),
    { boardID, promptVersion, version: promptVersion });
}

export function updateVoiceDisplay(before: TutorLesson, next: TutorLesson, message: Message, previous?: Message) {
  const prior = voiceDisplay(before);
  const index = next.history.indexOf(message);
  const live = message.live;
  if (index < 0 || !live) return;
  // Stream order comes from the first appearance of each connection.
  // A late packet cannot revive an earlier stream or displace the new one.
  const streams = new Set(next.history.flatMap(m => m.live?.promptVersion === prior.promptVersion ? [m.live.streamID] : []));
  if ([...streams].at(-1) !== live.streamID) return;
  if (previous) {
    // Revisions keep their conversational position even though the save
    // version increases. A superseded phrase cannot take the floor again.
    const owner = before.history.findIndex(m => m.version === prior.version && m.role === "tutor");
    if (owner > before.history.indexOf(previous)) return;
  }
  const display = confirmDisplay(next, prior, index, previous);
  if (display === prior && prior.version === previous?.version) {
    // The correction invalidated the displayed question. Neither its
    // predecessor nor the original board is a new assignment.
    const clippedTail = uses023Workspace(next.settings.voiceVersion) && trailingQuestion(message.text);
    next.voiceDisplay = (!live.uncertain || clippedTail) && message.text.startsWith(previous.text)
      ? { ...prior, version: message.version }
      : { boardID: prior.boardID, promptVersion: prior.promptVersion, version: message.version, retired: true };
  } else {
    next.voiceDisplay = display;
  }
}

// A learner may echo the question, talk over a short hint and then give
// a clear answer. Recover only the later answer, never the overlapping
// words. Keep the interrupted hint available for assistance attribution.
export function resumedAnswer(lesson: TutorLesson, before: readonly Message[], active: ReturnType<typeof activeQuestion>,
  streamID: string, startMs: number, withInk: boolean, answer: string) {
  if (!active.uncertain || active.unattributed || active.reserved || lesson.spokenBoundary || !active.question.trim()) return null;
  const task = spokenTaskVersion(lesson);
  const anchor = before.findLastIndex(m => m.role === "tutor" && m.version === active.version);
  if (anchor < 0 || before.length - anchor > 10) return null;
  const prompt = before[anchor]!;
  const cleanQuestion = prompt.live?.cleanTail && prompt.live.cleanTail === active.question &&
    prompt.text.endsWith(active.question) && /[?？؟]$/u.test(active.question);
  if (prompt.live && (prompt.live.uncertain && !cleanQuestion || prompt.live.withdrawn || prompt.live.blocked || prompt.live.visual ||
      prompt.live.streamID !== streamID || prompt.live.promptVersion !== task)) return null;
  if (!prompt.live && (prompt.version !== task || lesson.spokenOpening && lesson.spokenOpening.streamID !== streamID)) return null;
  const between = before.slice(anchor + 1);
  const floor = prompt.live?.endMs ?? lesson.spokenOpening?.endMs ?? 0;
  if (between.some(m => !m.live || m.live.streamID !== streamID || m.live.promptVersion !== task ||
      m.live.withdrawn || m.live.blocked || m.live.visual || m.live.requestedVisual || m.live.startMs < floor ||
      m.live.endMs > startMs || m.live.startMs >= startMs || !m.live.endMs)) return null;
  // An overlap during a request to repeat givens can make the clarification
  // uncertain. It does not erase the next clean answer to the same question.
  // Never recover the interrupted answer, a different problem or a command.
  const clarification = /^(?:(?:and|so|sorry|wait|uh|um|okay|well)[,. ]+)*(?:(?:can|could|would) you (?:say|repeat|remind|read|give|clarify)|(?:what|which|where) (?:was|were|is|are|point|value|number|input|part)|(?:the |that ).{1,40} (?:was|is) what|(?:you(?:'re| are) (?:asking|saying)|do you mean)|(?:kannst du|was war|welche))\b/iu;
  const confirms = /^(?:yes|yeah|okay|right|correct|exactly|ja|genau)(?:[,.! ]+(?:yes|right|exactly|correct|genau))*[,.! ]*$/iu;
  // An aside on legibility can be split across both channels. A clean
  // restart after it can contain a complete answer. Never recover the
  // interleaved fragments, a switch, a substantive hint or the ink itself.
  const spoken = between.filter(m => m.role === "tutor");
  const interruptions = between.filter(m => m.role === "student");
  if ((withInk || lesson.current.board.kind === "activity") && spoken.length && spoken.length <= 5 &&
      interruptions.length && spoken.some(m => m.live?.uncertain) && between.at(-1)?.role === "tutor" &&
      startMs - between.at(-1)!.live!.endMs >= 350 && startMs - floor <= 75_000 &&
      spoken.every(m => !m.live?.requestedVisual && !isSpokenTask(m.text) && !isReservedQuestion(lesson, m.text) &&
        !/[?？؟\d=+<>]/u.test(m.text)) &&
      interruptions.every(m => m.text.length <= 220 && !/[?？؟=+<>]|\b(?:stop|finish|next|actually|instead|skip|hint|help|change|wait)\b/iu.test(m.text))) {
    const narration = interruptions.map(m => m.text).join(" ");
    const response = spoken.map(m => m.text).join(" ").replace(/[,.!。！\s]+/gu, " ").trim();
    const layout = /\b(?:draw\w*|sketch\w*|circles?|shapes?|symbols?|colou?rs?|bigger|smaller|large|label\w*|making|placing|grouping)\b/iu;
    const neutral = /^(?:(?:good|great|yes|okay|nice|right|sure|exactly) )?(?:(?:that|this|it|those|these)(?: will)? (?:makes?|keeps?) (?:the |those |these |both )?(?:\p{L}+ ){0,3}(?:easy|easier|clear|clearer|distinct)(?: to (?:tell apart|see|read|distinguish|follow|identify))?|(?:i can|we can) (?:see|follow|read) (?:that|it|them|your (?:drawing|sketch)|the (?:drawing|sketch))|take your time|keep going)$/iu;
    if (layout.test(narration) && (neutral.test(response) || confirms.test(response))) return { hint: false };
  }
  if (withInk) return null;
  // A cut-off restart can overlap a first attempt. Let a clear, separate
  // self-correction stand on its own if the tutor only repeated the subject
  // of the question. A completed predicate, new detail or new task closes
  // this path. Neither the old answer nor the overlap supplies evidence.
  const [attempt, reply] = between;
  if (between.length === 2 && attempt?.role === "student" && reply?.role === "tutor" &&
      attempt.live?.uncertain && reply.live?.uncertain && !attempt.live.continued &&
      reply.live.startMs > attempt.live.startMs && reply.live.startMs < attempt.live.endMs &&
      attempt.live.endMs - reply.live.startMs <= 800 && attempt.live.endMs <= reply.live.endMs &&
      reply.live.endMs - reply.live.startMs <= 1600 && startMs - reply.live.endMs <= 6000 &&
      !isReservedQuestion(lesson, reply.text) && !isSpokenTask(reply.text) &&
      !/[?？؟]|\b(?:skip|switch|move on|new question|stop|finish|next|instead)\b/iu.test(attempt.text + " " + answer) &&
      /^[.,…\s]*(?:wait|sorry|no|hold on|actually|i mean|let me correct|nein|warte|ich meine)\b/iu.test(answer)) {
    const subject = /^((?:\p{L}+ ){1,4})(?:do|does|did|is|are|was|were|has|have|will|would|can)[—–…-]+$/iu.exec(reply.text.trim())?.[1];
    const given = new Set(active.question.toLowerCase().match(/\p{L}+/gu));
    if (subject && subject.trim().toLowerCase().split(" ").every(word => given.has(word)) &&
        !/\b(?:not|never|no|actually|but|instead|wrong|correct)\b/iu.test(subject) &&
        /[\p{L}\p{N}]\s+[\p{L}\p{N}]+\s+[\p{L}\p{N}]+[.!。！]*$/u.test(answer.trim())) {
      return { hint: false };
    }
  }
  const clarifying = between.some(m => m.role === "student" && (clarification.test(m.text) ||
    /\b(?:is that what you(?:'re| are) (?:saying|asking)|do you mean)\s*[?.]*$/iu.test(m.text)));
  if (clarifying && between.at(-1)?.role === "tutor" && between.length <= 6 &&
      between.every((m, i) => {
        if (m.role === "student") return m.text.length <= 480 &&
          (clarification.test(m.text) || aside.test(m.text) || /\bis that what you(?:'re| are) (?:saying|asking)\s*[?.]*$/iu.test(m.text));
        if (m.text.length > 200 || isSpokenTask(m.text) || isReservedQuestion(lesson, m.text) ||
            /[?？؟]|\b(?:new|another|next|different|instead|skip|finish|stop)\b/iu.test(m.text)) return false;
        const prior = between[i - 1];
        return confirms.test(m.text) || (prior?.role === "student" && clarification.test(prior.text));
      })) return { hint: false };
  // A short explanation can be split into several captions when the
  // learner acknowledges it mid-sentence. Attribute the help to the
  // following answer, without grading the interleaved acknowledgments.
  if (spoken.length && spoken.length <= 5 && interruptions.length && spoken.some(m => m.live?.uncertain) &&
      between.at(-1)?.role === "tutor" && startMs - floor <= 30_000 &&
      spoken.every(m => m.text.length <= 160 && !isSpokenTask(m.text) && !isReservedQuestion(lesson, m.text) &&
        !/[?？؟]|\b(?:new|another|next|different|instead|skip|finish|stop|switch|change|move on)\b/iu.test(m.text))) {
    const first = interruptions[0]!;
    const help = /^(?:(?:well|sorry|uh|um|oh|okay)[,. ]+)*(?:i (?:don['’]?t know|can['’]?t tell|don['’]?t understand)|i['’]?m not sure|what do you mean|can i have a hint)\b/iu;
    const asking = first.text.length <= 200 && help.test(first.text) && !first.live?.uncertain &&
      !/\b(?:but|maybe|i think|my answer|i guess|stop|finish|next)\b/iu.test(first.text);
    const replies = interruptions.slice(asking ? 1 : 0);
    const words = replies.map(m => m.text).join(" ").replace(/[,.!。！\s]+/gu, " ").trim();
    if (replies.length && replies.every(m => m.live!.endMs - m.live!.startMs <= 1200) &&
        words.length <= 48 && /^(?:(?:yes|yeah|oh|okay|ok|got it|mhm|right|i see|ja|genau|alles klar)(?: |$))+$/iu.test(words)) {
      return { hint: true };
    }
  }
  if (before.length - anchor > 7) return null;
  let resumed: { hint: boolean } | null = null;
  for (const [index, m] of between.entries()) {
    const live = m.live!;
    if (m.role === "student") {
      // Only a hesitation, request for help or restarted question can be
      // passed over. A competing claim, correction or command stays open.
      if (m.text.length > 100 || !/^[?.…,\s]*(?:(?:well|um|uh|yeah|okay|so|hmm|also|ähm|ja)[\s,]*)*(?:(?:how (?:can|could|would) i(?: tell| know)?|what do you mean|i(?:'m| am) not sure|i don't know|can i have a hint|wie (?:soll|kann) ich(?: das erkennen)?|ich weiß nicht))?[?.,!…—\s]*$/iu.test(m.text)) return null;
      continue;
    }
    if (aside.test(m.text) && !live.uncertain && !/[?？؟]/u.test(m.text)) continue;
    const other = between[index - 1];
    if (resumed || !live.uncertain || live.endMs - live.startMs > 1600 || m.text.length > 96 ||
        /[?？؟\n]/u.test(m.text) || isSpokenTask(m.text) || isReservedQuestion(lesson, m.text) ||
        other?.role !== "student" || !other.live?.uncertain || other.live.startMs > live.startMs ||
        other.live.endMs <= live.startMs || other.live.endMs - live.startMs > 800) return null;
    const hint = interruptedHint.test(m.text.replaceAll("’", "'"));
    if (!hint && !aside.test(m.text)) return null;
    resumed = { hint };
  }
  return resumed;
}
