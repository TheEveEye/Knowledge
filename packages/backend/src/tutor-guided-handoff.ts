import { correctionToSpeech, requestedSkill, tutorCue } from "./tutor-conversation.js";
import type { SpokenDelivery as Delivery, TopicBoundary, TutorLesson } from "./tutor-lesson.js";
import { hash } from "./core.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { matchesLine } from "./tutor-plot.js";
import { matchGroups } from "./tutor-activity.js";
import { reviewLanguage } from "./tutor-language.js";
import { isMathWord, spokenTokens as words } from "./tutor-spoken-math.js";
import { announcedStep, equivalentStart, naturalLead, presentationCue, sequencedStart, suffixStart } from "./tutor-transition-language.js";
import { hasSpokenClose } from "./tutor-closing.js";
import { uses022Teaching, usesLiveTeacher } from "./tutor-version.js";
import { conversationRepair, helpRequest, teachingNeed } from "./tutor-live-focus.js";
import { compareExercise } from "./tutor-exercise.js";
import { isSpokenTask } from "./tutor-spoken-task.js";
import { proposesTask, sessionIntent } from "./tutor-session-intent.js";

type Step = NonNullable<ReturnType<typeof reservedStep>>;
type Message = TutorLesson["history"][number];
type LiveMessage = Message & { live: NonNullable<Message["live"]> };

// A prepared case is part of the current objective, not another completed
// lesson. Its short spoken bridge carries no future givens or solution.
export function reservedStep(lesson: TutorLesson) {
  const { current, objective, guide } = lesson;
  const opening = current.boardCases?.[0];
  if (!guide || !opening?.board || current.wrapped || lesson.detour || lesson.suspended || lesson.suggestion ||
      opening.objectiveID !== objective.id) return lesson.guidedNext;
  return {
    objectiveID: objective.id, objectiveVersion: objective.version,
    topic: guide.currentTopic ?? guide.startTopic ?? guide.title,
    guidedPrompt: ({
      en: "Let’s look at the next graph.", de: "Schauen wir uns den nächsten Graphen an.",
      fr: "Regardons le graphique suivant.", it: "Vediamo il prossimo grafico.",
      es: "Veamos la siguiente gráfica.", pt: "Vamos ver o próximo gráfico.",
    })[reviewLanguage({ objective }) ?? "en"], opening,
  };
}

// Each verified opening already has a unique server-assigned board ID.
// The same offer must survive journal writes, autosaves and rereads. A
// restored question, another case on the same goal or a new plan must not.
export function transitionID(lesson: TutorLesson): string | undefined {
  const next = reservedStep(lesson);
  if (!lesson.guide || !next?.opening.board) return;
  return hash(["tutor-transition-v1", lesson.objective.id, lesson.objective.version, lesson.current.episodeID,
    lesson.current.board.id, spokenTaskVersion(lesson), next.objectiveID, next.objectiveVersion, next.opening.board.id]);
}

export function activeBoundary(lesson: TutorLesson) {
  const pending = lesson.spokenBoundary;
  if (!pending || pending.promptVersion !== spokenTaskVersion(lesson)) return;
  if (pending.transitionID && pending.transitionID !== transitionID(lesson)) return;
  // A stored proposal may predate the distinction between an ambiguous
  // question and an actual move. Recheck only an intact, unconfirmed
  // anchor. Missing captions can never disprove a previous handoff.
  if (!pending.delivery && uses022Teaching(lesson.settings.voiceVersion) && pending.phraseIDs.length) {
    const start = lesson.history.findIndex(m => m.live?.streamID === pending.streamID &&
      m.live.phraseID === pending.phraseIDs[0]);
    if (start >= 0) {
      const parts = lesson.history.slice(start, start + pending.phraseIDs.length);
      if (parts.length === pending.phraseIDs.length && parts.every((m, i) => m.role === "tutor" &&
          m.live?.streamID === pending.streamID && m.live.promptVersion === pending.promptVersion &&
          m.live.phraseID === pending.phraseIDs[i] && !m.live.blocked && !m.live.withdrawn && !m.live.visual) &&
          reservationMatch(lesson, parts.map(m => m.text).join(" ")) === "overlap") return;
    }
  }
  return pending;
}

// Only an authenticated, still-matching construction can take the place
// of a spoken turn. A later learner utterance takes priority over it.
export function constructionTurn(lesson: TutorLesson, stream: string, before: number) {
  const { current, history } = lesson;
  const student = history.findLast(m => m.role === "student");
  const offered = student?.live, response = history.find(m => m.version === before);
  if (student && student.version < before && offered?.presentedGroups && offered.streamID === stream &&
      offered.promptVersion === spokenTaskVersion(lesson) && !offered.withdrawn && !offered.blocked && !offered.visual &&
      current.work.activity && !current.work.strokes.length && current.instructionActive !== false &&
      current.lastShared?.version === student.version && offered.presentedGroups === hash(current.work.activity) &&
      matchGroups(current.board.ui, current.work.activity, current.groupCheck)) {
    // A very short confirmation can share the last packet. Never
    // consume a learner turn that started after the tutor's reply.
    if (response?.live && (response.live.startMs < offered.startMs ||
        (offered.endMs > response.live.startMs && (offered.endMs - response.live.startMs > 300 ||
          !acknowledgment.test(response.text.trim()))))) return null;
    return student.version;
  }
  const saved = current.checkedConstruction;
  if (!saved || saved.streamID !== stream || saved.promptVersion !== spokenTaskVersion(lesson) ||
      saved.version <= saved.promptVersion || saved.version >= before || !current.lineCheck ||
      current.work.strokes.length || !matchesLine(current.lineCheck, current.work.points) ||
      history.some(m => m.role === "student" && m.version > saved.version)) return null;
  return saved.version;
}

export function displayBeforeAsking(lesson: TutorLesson, next: Step) {
  // Keep the prepared notation on screen. Spoken numbers can drop the
  // parentheses in a coordinate or the grouping in a formula.
  return lesson.current.board.kind !== "prompt" || next.opening.board?.kind !== "prompt" ||
    /[\p{N}+−=×÷^%√±≤≥′$]|\\[(\[]/u.test(next.guidedPrompt);
}

// A transition to a word problem can be announced before any of the new
// givens. Only the server can install that task. Live can also ask the full
// verified question directly, in which case it must not be repeated.
export function presentationBridge(lesson: TutorLesson) {
  const next = reservedStep(lesson);
  if (!lesson.guide || !next?.opening.board) return null;
  if (next.opening.board.kind !== "prompt") return next.guidedPrompt;
  return ({
    en: "Let’s try the next question.", de: "Kommen wir zur nächsten Frage.",
    es: "Pasemos a la siguiente pregunta.", fr: "Passons à la question suivante.",
    it: "Passiamo alla prossima domanda.", pt: "Vamos à próxima pergunta.",
  })[reviewLanguage({ objective: lesson.objective }) ?? "en"];
}

const permission = /\b(?:(?:you |^)(?:want to|want another)|would you like|do you want|shall we|should we|ready to|ready for|would you prefer|sollen wir|willst du|möchtest du|bereit für)\b/iu;
// A negative or a conditional in completed feedback is quite ordinary.
// Be stricter about a clause that directly introduces the planned words.
const reference = /\b(?:quot(?:e|ed|ing)|example (?:of (?:a |the )?)?question|(?:repeat|read|paraphrase) (?:the |that |your )?(?:question|prompt)|(?:earlier|original|previous|hypothetical|sample|possible) (?:question|prompt)|(?:question|prompt) for (?:later|tomorrow|next time)|(?:might|could|would|going to|won['’]t|don['’]t|not) (?:have |be )?(?:ask|asked|asking|say)|frage lautet)\b/iu;
const indirect = /\b(?:might|could|would|won['’]t|don['’]t|not|instead|later|tomorrow|next time|example of|repeat|question (?:is|was|says)|you (?:asked|said)|später|stattdessen|nicht)\b/iu;
const leadIn = /(?:^|[.!。！]\s*)(?:(?:yes|right|good|exactly|correct|okay|ok|so|genau)[, ]+)?(?:yes|right|good|exactly|correct|okay|ok|so|now|(?:and )?next(?: up| in (?:this|the) topic)?|and now|moving on|genau|jetzt|als nächstes)[, ]*$/iu;
const mention = /(?:\b(?:for (?:example|instance)|hypothetically|imagine (?:me|us|someone) asking|you (?:asked|said)|question (?:was|says|(?:might|could|would) be)|ein beispiel)\b[.,:：—– ]*|["'‘“«‹])$/iu;

function taskStart(speech: string, target: ReturnType<typeof words>) {
  return suffixStart(speech, words(speech), target, 2);
}

// Common wording in orientation questions cannot identify a subject.
// Ignore it only when weighing a loose match, never in delivery checks.
const questionFrame = new Set((
  "how what why when where who which would could can do did does you your we i it this that these those " +
  "is are was were in of for to from about and or with on by as at own words main key idea point example " +
  "explain describe tell me say put give think"
).split(" "));

// Detection has no authority to advance. A paraphrase, altered quantity,
// interrupted bridge or a promise to show a board can only suspend credit.
// Compare ordered word pairs so ordinary shared subject vocabulary alone
// cannot retire the current question.
function possibleTransition(lesson: TutorLesson, next: Step, speech: string): boolean | "overlap" {
  const tail = speech.trim().slice(-1600);
  const normalized = (s: string) => words(s).map(t => t.value);
  const spoken = normalized(tail);
  const topic = normalized(next.topic).join(" ");
  const line = spoken.join(" ");
  if (topic.length >= 3 && next.objectiveID !== lesson.objective.id &&
      ["now for ", "next up ", "moving on to ", "lets turn to ", "now lets look at ", "now on to ", "next is "]
        .some(intro => (" " + line + " ").includes(" " + intro + topic + " "))) return true;
  const target = normalized(next.guidedPrompt);
  if (target.length < 4 || spoken.length < 3) return false;
  const pairs = (tokens: string[]) => new Set(tokens.slice(1).map((token, i) => tokens[i] + " " + token));
  const distinctive = pairs(target);
  const current = pairs(normalized(lesson.current.prompt.text));
  for (const pair of current) distinctive.delete(pair);
  // For a short quantitative question, even one wrong value can change
  // most of its pairs. Check for one changed or dropped token, never to
  // navigate. Require phrasing specific to the next task.
  if (target.length <= 12 && target.some(isMathWord) &&
      distinctive.size >= 2 && /[?？؟]\s*$/u.test(tail)) {
    for (const length of [target.length - 1, target.length, target.length + 1]) {
      if (spoken.length < length) continue;
      const suffix = spoken.slice(-length);
      let left = 0, right = 0;
      while (left < length && suffix[left] === target[left]) left++;
      while (right < length - left && suffix.at(-1 - right) === target.at(-1 - right)) right++;
      if (left + right >= Math.max(target.length, length) - 1 &&
          [...pairs(suffix)].some(p => distinctive.has(p))) return true;
    }
  }
  if (distinctive.size < 4) return false;
  const heard = pairs(spoken);
  const matched = [...distinctive].filter(pair => heard.has(pair));
  if (matched.length < Math.max(4, Math.ceil(distinctive.size * 0.62)) ||
      !/[?？؟]/u.test(tail) && matched.length < Math.ceil(distinctive.size * 0.8)) return false;
  // An optional route can share a question frame with an ordinary
  // follow-up, even after the route has been released. Protect that reply
  // without opening a lasting move. Keep altered givens and boards held.
  if (uses022Teaching(lesson.settings.voiceVersion) && next.opening.board?.kind === "prompt" &&
      !target.some(isMathWord) && matched.every(pair => pair.split(" ").every(word => questionFrame.has(word)))) {
    return "overlap";
  }
  return true;
}

function directPresentation(text: string, lesson: TutorLesson) {
  const guide = lesson.guide;
  const cue = presentationCue(text, guide ? [
    guide.currentTopic ?? "", guide.startTopic ?? "", guide.title, lesson.guidedNext?.topic ?? "",
    ...(guide.earlierIdeas ?? []).map(idea => idea.topic), ...(lesson.guidedNext?.outlook ?? []).map(idea => idea.topic),
  ] : []);
  return cue && directIntroduction(text.slice(0, cue.start).trim(), "") ? cue : null;
}

// An explicit restatement of the actual task can recover a conversation
// without switching objectives. Neither a generic "back to it" nor the
// start of a new connection clears an unresolved boundary.
export function restatesCurrentTask(lesson: TutorLesson, message: Message) {
  const live = message.live;
  if (message.role !== "tutor" || !live || live.uncertain || live.blocked || live.visual || live.withdrawn ||
      live.promptVersion !== spokenTaskVersion(lesson) || live.endMs <= live.startMs) return false;
  const prompt = lesson.current.prompt.text.trim();
  const target = words(prompt);
  return target.length >= 4 && deliveredTail(message.text, target, /[?？؟]$/u.test(prompt)) !== null;
}

/** Exclusion only. A complete reserved task can be heard while the app
 * cannot switch (e.g. unsaved work). Do not grade its answer on the old
 * goal. Only deliveredGuidedQuestion can authorize a spoken transition. */
export function isReservedQuestion(lesson: TutorLesson, question: string) {
  return !!reservationMatch(lesson, question);
}

function reservationMatch(lesson: TutorLesson, question: string) {
  const step = reservedStep(lesson);
  const planned = step?.guidedPrompt;
  if (!lesson.guide || !planned || planned.length > 1000) return false;
  const target = words(planned);
  if (taskStart(lesson.current.prompt.text, target) !== null ||
      taskStart(lesson.current.board.instructions, target) !== null) return false;
  if (directPresentation(question, lesson)) return true;
  // A named board contains no successor question or givens to recover
  // from a fragment. Do not spend its repair on topic overlap or a quote.
  if (step.opening.board && step.opening.board.kind !== "prompt" && !/[?？؟]/u.test(question)) {
    return deliveredTail(question, target, false) !== null;
  }
  if (taskStart(question, target) !== null ||
      uses022Teaching(lesson.settings.voiceVersion) && sequencedStart(question, planned) !== null ||
      /[?？؟]\s*$/u.test(planned) && equivalentStart(question, target) !== null) return true;
  const bridge = presentationBridge(lesson);
  if (bridge && bridge !== planned && taskStart(question, words(bridge)) !== null) return true;
  // A transcript revision can extend the original question with a hint
  // or a new wording in the same phrase. Preserve the exclusion only.
  return (/[?？؟]\s*$/u.test(planned) && question.split(/(?<=[?？؟])/u).some(clause =>
    /[?？؟]$/u.test(clause) && deliveredTail(clause, target, true) !== null)) ||
    possibleTransition(lesson, step, question);
}

// A confirmed delivery lives on the reserved step, independently of the
// journal's latest version. A blocked UI or a following learner turn can
// defer consumption without losing the recording of what was actually said.
export function confirmedStep(lesson: TutorLesson) {
  if (teachingNeed(lesson)) return;
  const pending = activeBoundary(lesson);
  const delivery = pending?.delivery, last = lesson.history.at(-1);
  if (!pending?.transitionID || !delivery || !last?.live || last.live.streamID !== pending.streamID ||
      last.live.promptVersion !== pending.promptVersion || last.live.visual || last.live.withdrawn ||
      (last.live.uncertain && last.version !== delivery.version && !last.live.heldForTransition) ||
      lesson.current.draft.trim() || lesson.suspended || lesson.detour || lesson.suggestion ||
      "pendingGoal" in lesson || lesson.settings.sourceIDs.length || !lesson.settings.guidedTopic) return;
  if (last.version !== delivery.version && (last.live.endMs < delivery.endMs ||
      (last.role === "student" && (!last.live.heldForTransition || blocksTransition(last.text, delivery.question))))) return;
  return { ...delivery, streamID: pending.streamID, transitionID: pending.transitionID };
}

// Read and commit use the same delivery. A reservation is an option, never
// permission to install its board. Legacy phones can only claim the current
// version. A later receipt needs the exact stored transition and revision.
export function guidedTurn(lesson: TutorLesson, version: number) {
  const step = reservedStep(lesson);
  if (!lesson.guide || !step) return;
  const { objectiveID, objectiveVersion, topic, guidedPrompt, opening } = step;
  const boundary = activeBoundary(lesson);
  const confirmed = confirmedStep(lesson);
  const spoken = confirmed ?? deliveredGuidedQuestion(lesson, version, step)?.delivery ?? null;
  const delivery = confirmed && { streamID: confirmed.streamID, phraseID: confirmed.phraseID,
    revision: confirmed.revision, version: confirmed.version, endMs: confirmed.endMs };
  const offer = { objectiveID, objectiveVersion, topic, question: guidedPrompt, guidedPrompt, automatic: true,
    withinGoal: objectiveID === lesson.objective.id, bridge: presentationBridge(lesson),
    transitionID: transitionID(lesson), delivery,
    requiresBoard: opening.board?.kind !== "prompt" || spoken?.present === true,
    spokenVersion: confirmed?.version ?? (spoken ? version : null) };
  return { step, boundary, confirmed, spoken, offer };
}

// Offer a choice only while the same reservation is unresolved. A tap
// starts a fresh presentation. It cannot certify what Live said or unlock
// answers from before the choice.
export function canResolveTransition(lesson: TutorLesson, turn: ReturnType<typeof guidedTurn>) {
  const { current, settings, history } = lesson;
  const learner = history.findLast(m => m.role === "student");
  return !!turn?.boundary?.transitionID && !turn.spoken && !turn.boundary.delivery &&
    uses022Teaching(settings.voiceVersion) && settings.guidedTopic && settings.mode === "topic" &&
    !settings.sourceIDs.length && !lesson.suspended && !lesson.detour && !lesson.suggestion &&
    !("pendingGoal" in lesson) && !current.draft.trim() && !current.wrapped &&
    (!learner || !stopsTransition(learner.text));
}

// A later confirmation cannot retroactively repair a changed premise. Only
// a question that independently preserves the reserved task can anchor
// held evidence. A generic announcement carries no givens.
export function heldQuestion(lesson: TutorLesson, question: string) {
  const step = reservedStep(lesson);
  if (!step || step.objectiveID === lesson.objective.id || step.opening.board?.kind !== "prompt" ||
      !/[?？؟]\s*$/u.test(step.guidedPrompt) || !/[?？؟]\s*$/u.test(question)) return null;
  // A held reply may arrive before the display commits. Reuse an
  // already verified reading only for the very same spoken question.
  const delivery = activeBoundary(lesson)?.delivery;
  if (delivery && !delivery.present && question.endsWith(delivery.question) &&
      lesson.history.some(m => m.version === delivery.version && m.text === question) &&
      sequencedStart(delivery.question, step.guidedPrompt) === 0) return delivery.question;
  return deliveredTail(question, words(step.guidedPrompt), true, step.topic, true);
}

// A revision may contain an announcement followed by a question about
// the work still on screen. Never use words from the announcement itself
// to bind an answer, or treat a different spoken exercise as this one.
function currentFollowUp(lesson: TutorLesson, message: Message, prior: TopicBoundary | undefined) {
  const { text, live } = message;
  const step = reservedStep(lesson);
  if (!step || !live || live.uncertain || live.endMs <= live.startMs || !isSpokenTask(text) ||
      lesson.history.at(-1) !== message) return;
  let start = 0;
  const bridge = words(presentationBridge(lesson) ?? "");
  let offset = 0;
  for (const end of text.matchAll(/[.!。！]\s+/gu)) {
    const clause = text.slice(offset, end.index + 1);
    offset = end.index + end[0].length;
    if (directPresentation(clause, lesson) || taskStart(clause, bridge) !== null) start = offset;
  }
  // An actually delivered successor question owns its answers. Only a
  // presentation announcement can be superseded by a follow-up this way.
  if (!start && (!prior || prior.streamID !== live.streamID ||
      !prior.delivery?.present && step.opening.board?.kind === "prompt")) return;
  const question = text.slice(start);
  if (!isSpokenTask(question) || isReservedQuestion(lesson, question) || permission.test(question)) return;
  if (compareExercise(lesson.current.prompt.text, question) !== "conflict") return start;
}

// The speaker can interrupt an announcement without consenting to either
// exercise. Only a clear reference authorizes drawing. A vague reference
// between two tasks gets a choice, not a guessed graph or a graded reply.
export function interruptMove(lesson: TutorLesson, text: string, visual: boolean, previous: boolean) {
  const pending = activeBoundary(lesson);
  const vague = pending && !previous &&
    /^(?:(?:please|can you|could you|would you|will you|can we|could we|let me) )*(?:show(?: me)?|see|draw|plot|visuali[sz]e|display)(?: (?:it|this|that|the))?(?: (?:graph|one|plot|diagram|board|question))?(?: please)?[.!?… ]*$/iu.test(text.trim());
  const followUp = pending && (!pending.delivery || pending.delivery.present) && /[?？؟]$/u.test(text) && !proposesTask(text, lesson.current.prompt.text) &&
    tutorCue(text, null, false, false) !== "next";
  if (!followUp && !vague && !visual && !previous && !helpRequest(text) && !conversationRepair(text) &&
      !stopsTransition(text) && !sessionIntent(text)) return;
  delete lesson.spokenBoundary;
  return vague ? "clarify" : "stay";
}

// Recompute the proposal in conversational order. Only a verified delivery
// can be committed. A later question can always return to this exercise.
export function trackSpokenBoundary(lesson: TutorLesson, message: Message, previous?: Message) {
  const live = message.live, next = reservedStep(lesson), id = transitionID(lesson);
  if (!live || !lesson.guide || !next || !id) return;
  const task = spokenTaskVersion(lesson);
  const prior = activeBoundary(lesson);
  if (teachingNeed(lesson)) {
    delete lesson.spokenBoundary;
    return;
  }
  if (!prior) delete lesson.spokenBoundary;
  if (live.promptVersion !== task || live.visual || live.withdrawn || live.blocked && !live.heldForTransition ||
      message.role === "student" && (prior?.streamID !== live.streamID || stopsTransition(message.text))) {
    if (prior) {
      delete prior.delivery;
      prior.mayRepair = false;
    }
    return;
  }
  if (message.role === "student") return;
  const revised = prior?.phraseIDs.includes(live.phraseID) || prior?.delivery?.phraseID === live.phraseID;
  if (revised && previous && prior?.delivery && prior.streamID === live.streamID &&
      prior.delivery.phraseID !== live.phraseID) {
    // Recheck the exchange in spoken order. A revision changes the journal
    // version of a premise, but the final phrase still anchors the delivery.
    const end = lesson.history.findIndex(m => m.version === prior.delivery!.version);
    const index = lesson.history.indexOf(message);
    if (index >= 0 && index < end) {
      const history = lesson.history.slice(0, end + 1);
      history[index] = { ...message, version: previous.version };
      const version = prior.delivery.version;
      const verified = deliveredGuidedQuestion({ ...lesson, history, lastLiveVersion: version }, version, next);
      if (verified && verified.delivery.present === prior.delivery.present) {
        prior.phraseIDs = verified.phraseIDs;
        prior.delivery = { ...prior.delivery, ...verified.delivery };
        return;
      }
    }
  }
  if (revised) delete lesson.spokenBoundary;
  const resumed = currentFollowUp(lesson, message, prior);
  if (resumed !== undefined) live.currentQuestionAt = resumed;
  if (resumed !== undefined || restatesCurrentTask(lesson, message) && lesson.history.at(-1) === message) {
    delete lesson.spokenBoundary;
    return;
  }
  const match = deliveredGuidedQuestion(lesson, message.version, next);
  const delivered = match?.delivery;
  if (prior && !revised && prior.streamID === live.streamID && prior.delivery) {
    // A verified, fully spoken task supersedes an earlier announcement
    // if the phone was still unable to commit. Do not speak it twice.
    if (!prior.delivery.present || !delivered || delivered.present || next.opening.board?.kind !== "prompt") return;
  }
  let pending = !revised && prior?.streamID === live.streamID ? prior : undefined;
  if (!pending) {
    if (prior && !revised && lesson.history.at(-1) !== message) return;
    const phraseIDs = match?.phraseIDs ?? announcementPhrases(lesson, message, live.streamID, task, revised ? prior : undefined);
    if (!phraseIDs) return;
    pending = { streamID: live.streamID, promptVersion: task, phraseIDs };
  }
  if (pending.anchorVersion === undefined) {
    const index = lesson.history.findIndex(m => !!m.live && pending.phraseIDs.includes(m.live.phraseID));
    const first = lesson.history[index];
    if (!first?.live) return;
    const eligible = (m: Message | undefined): m is LiveMessage => !!m?.live && m.live.streamID === live.streamID &&
      m.live.promptVersion === task && !m.live.visual && !m.live.withdrawn && !m.live.blocked;
    const clean = lesson.history.slice(index, lesson.history.indexOf(message) + 1).every(m =>
      eligible(m) && !m.live.uncertain && !permission.test(m.text) && !reference.test(m.text) && !mention.test(m.text));
    pending.transitionID = id;
    pending.anchorVersion = message.version;
    pending.anchorEndMs = live.endMs;
    pending.mayRepair = !!(clean && eligible(first) && (learnerBefore(lesson.history, index - 1, first, eligible) ||
      constructionTurn(lesson, live.streamID, first.version) !== null));
    pending.repairVersion = revised && prior?.repairVersion ? prior.repairVersion : message.version;
  }
  if (match) {
    pending.phraseIDs = match.phraseIDs;
    pending.delivery = { ...match.delivery, version: message.version, phraseID: live.phraseID,
      revision: live.revision, endMs: live.endMs };
  }
  lesson.spokenBoundary = pending;
}

// A revision may complete the first part of a multi-phrase announcement.
// Locate the evidence without modifying the current proposal.
function announcementPhrases(lesson: TutorLesson, message: Message, stream: string, task: number, prior?: TopicBoundary) {
  const index = lesson.history.indexOf(message);
  if (index < 0) return;
  let end = index;
  while (end + 1 < lesson.history.length && prior?.phraseIDs.includes(lesson.history[end + 1]!.live?.phraseID ?? "")) end++;
  let text = "";
  const phraseIDs: string[] = [];
  for (let i = end; i >= 0; i--) {
    const part = lesson.history[i]!;
    if (part.role !== "tutor" || part.live?.streamID !== stream || part.live.promptVersion !== task ||
        part.live.blocked || part.live.withdrawn) break;
    text = text ? part.text + " " + text : part.text;
    phraseIDs.unshift(part.live.phraseID);
    if (reservationMatch(lesson, text) === true) return phraseIDs;
    if (text.length > 2000) break;
  }
}

function directIntroduction(prefix: string, topic: string) {
  const introduction = prefix.split(/[.!。！]/u).at(-1) ?? "";
  if (/[?？؟]/u.test(prefix) || mention.test(prefix) || permission.test(prefix) ||
      reference.test(prefix) || indirect.test(introduction)) return false;
  // A feedback sentence can precede a task. A clause that just mentions
  // the planned words ("I was going to ask ...") cannot introduce it.
  return !prefix || /[.!。！:：—–]$/u.test(prefix) || leadIn.test(prefix) ||
    !!topic && naturalLead(introduction, topic);
}

function deliveredTail(speech: string, target: ReturnType<typeof words>, question: boolean,
  topic = "", flexible = false, visual = false) {
  const exact = taskStart(speech, target);
  const start = exact ?? (!flexible ? null : question ? equivalentStart(speech, target) : announcedStep(speech, topic, visual));
  if (start === null || !directIntroduction(speech.slice(0, start).trim(), question ? topic : "")) return null;
  const task = speech.slice(start).trim();
  if ((!question && /[?？؟]/u.test(task)) || /[?？؟.!]["'’”»›]$/u.test(task) ||
      (exact === null && /["“”«»]/u.test(task))) return null;
  return task;
}

const aside = /^(?:ok|okay|mm?[- ]?hmm?|uh[- ]?huh|alles klar)[.!。！]*$/iu;
const acknowledgment = /^(?:exactly|correct|yes|right|okay|ok|ja|genau)(?:[.!,:;—–。！\s]|$)/iu;
const fragment = /^(?:and|or|but|so|because|that|then|like|um|uh|yes|yeah|yep|sure|exactly|right|well|hello|hi|ja|genau|und|also|aber|(?:laugh|chuckle|cough)s?)[.,!。！]*$/iu;
// Only a complete request pauses progression. “Until you stop repeating it”
// is an answer. Silence and a trailing acknowledgment leave a pause intact.
const pause = /^(?:(?:well|ok|okay|please|can you|could you|just|bitte)[, ]+)*(?:(?:pause|wait|stop|hold on|hold up|hang on)(?:[, ]+(?:wait|hold on|please))*|let me (?:think|finish|work|try)(?: (?:it|this|that|first|for a moment))?|(?:give me|i need|can i have) (?:a little |some |more |a |one |another |\d+ )*(?:time|bits?|seconds?|moments?|minutes?|sec)|(?:one|a) (?:moment|minute|second|sec)|warte|einen moment|gib mir (?:einen moment|etwas zeit)|lass mich (?:überlegen|nachdenken))(?: (?:please|bitte|to (?:think|finish|work|try)(?: (?:it|this|that|it out|on this))?))*[.!?。！？… ,]*$/iu;
const stay = /\b(?:stay here|(?:keep|stay|stick) (?:working )?(?:on|with) (?:this|that|the same)|(?:don't|do not|not) (?:want to )?(?:move on|go on|go to|continue|change|switch|ask|leave|skip)|not (?:yet|ready|done)|before (?:we|you) (?:move|go) on|nicht weiter|noch nicht)\b/iu;
const taskBoundary = /[?？؟]|^(?:how (?:can|could|would|do|does|did)|what (?:is|are|can|would|does|do|did)|why (?:do|does|did|is|would)|which|who|where|tell me|can you|could you|would you|was ist|wie|warum|welche)\b/iu;

// A later acknowledgment must not resurrect a move the learner refused
// or corrected, even if the original announcement remains in history.
export function stopsTransition(text: string) {
  const value = text.trim().replace(/[’‘]/gu, "'");
  return sessionIntent(value) === "finish" || correctionToSpeech(value) !== null || pause.test(value) || stay.test(value) ||
    /^(?:(?:please|actually|sorry)[, ]+)*(?:no|nope|no,? (?:thanks|thank you)|no more|not now|don't|cancel that|nein)(?:[, ]+please)?[.!?。！？]*$/iu.test(value);
}

function blocksTransition(text: string, question: string) {
  const value = text.trim().replace(/[’‘]/gu, "'");
  const cue = tutorCue(value, null, false, false);
  return stopsTransition(value) || sessionIntent(value) !== null || !!requestedSkill(value) || (cue !== null && cue !== "stretch") ||
    /^(?:thanks|thank you|all good|got it|danke)[.!。！]*$/iu.test(value) ||
    /\b(?:end the (?:session|call)|mute|hang up|stop sharing|aufhören)\b/iu.test(value) ||
    (cue !== "stretch" && !proposesTask(value, question) &&
      /^(?:please |can you |could you |would you )*(?:show|explain|help|draw|verify|look up|give me|tell me|check my|open|start|finish|repeat|skip|continue|i said|i meant to say)\b/iu.test(value));
}

// A learner can check the answer on the same board after Live has already
// said goodbye. Use only visible work, never the private line or a model's
// suggested correction. No new exercise or speech request is needed.
export function checkCurrentWork(lesson: TutorLesson) {
  const { current } = lesson;
  const line = current.checkedConstruction && current.lineCheck && current.board.plot &&
    matchesLine(current.lineCheck, current.work.points);
  const language = reviewLanguage(lesson) ?? "en";
  const anchor = line ? current.board.plot?.motion.findIndex(m => m === "fixed") : undefined;
  const point = anchor !== undefined ? current.work.points[anchor] : undefined;
  if (point && language === "en" && current.constructionCriterionIDs?.length) {
    return `How does the y-value from your line equation at x = ${point.x} compare with the fixed point?`;
  }
  return ({
    en: "How could you check your answer against the original question?",
    de: "Wie könntest du deine Antwort anhand der ursprünglichen Aufgabe überprüfen?",
    es: "¿Cómo podrías comprobar tu respuesta con el enunciado original?",
    fr: "Comment pourrais-tu vérifier ta réponse à partir de la question de départ ?",
    it: "Come potresti verificare la tua risposta rispetto alla domanda iniziale?",
    pt: "Como podes verificar a tua resposta com base na pergunta inicial?",
  })[language];
}

// A cue is scoped to the saved utterance, not to an assessment arriving
// later. Only the exact prepared task/bridge can change the lesson. A
// question already on the floor gets silent context, never a second voice.
export function liveRepair(lesson: TutorLesson, version: number, canAdvance: boolean) {
  const { current, history, settings } = lesson, boundary = activeBoundary(lesson);
  const last = history.at(-1), live = last?.live, task = spokenTaskVersion(lesson);
  if (!lesson.guide || !settings.guidedTopic || settings.sourceIDs.length || settings.mode !== "topic" ||
      lesson.detour || lesson.suspended || lesson.suggestion || "pendingGoal" in lesson ||
      current.draft.trim() || current.wrapped || !last || last.version !== version || !live ||
      live.promptVersion !== task || live.visual || live.withdrawn || live.endMs <= live.startMs) return null;
  if (boundary && (boundary.delivery || boundary.repairVersion !== undefined && boundary.repairVersion !== version)) return null;
  if (!boundary && restatesCurrentTask(lesson, last)) return null;
  const introduced = boundary && boundary.streamID === live.streamID && boundary.phraseIDs.includes(live.phraseID);
  // An announcement can straddle caption packets. Reconstruct only the
  // exact contiguous phrases which introduced this unresolved boundary.
  const parts = history.slice(-(introduced ? boundary.phraseIDs.length : 1));
  if (introduced && (parts.length !== boundary.phraseIDs.length || parts.some((m, i) =>
    m.role !== "tutor" || !m.live || m.live.phraseID !== boundary.phraseIDs[i] || m.live.streamID !== live.streamID ||
    m.live.promptVersion !== task || m.live.uncertain || m.live.blocked || m.live.withdrawn || m.live.visual ||
    i > 0 && parts[i - 1]!.live!.endMs > m.live.startMs))) return null;
  const speech = parts.map(m => m.text).join(" ");
  const need = teachingNeed(lesson);
  const next = reservedStep(lesson);
  const unfinished = (!!need || !!next && !usesLiveTeacher(settings.voiceVersion)) && last.role === "tutor" && hasSpokenClose(speech);
  const cue = last.role === "tutor" ? directPresentation(speech, lesson) : null;
  if (!next && !need && !cue?.board) return null;
  const learner = history.findLast(m => m.role === "student" && m.live?.streamID === live.streamID &&
    m.live.promptVersion === task);
  if (learner && (stopsTransition(learner.text) || learner.live?.visual || learner.live?.withdrawn ||
      learner.live?.blocked && !learner.live.heldForTransition)) return null;
  const premature = need && last.role === "tutor" && reservationMatch(lesson, speech) === true;
  if (!introduced && !unfinished && !cue && !premature && !(boundary && last.role === "student" && live.heldForTransition)) return null;
  if (last.role === "tutor" && (live.uncertain || live.blocked || permission.test(speech) ||
      reference.test(speech) || mention.test(speech) || (learner?.live && learner.live.endMs > parts[0]!.live!.startMs))) return null;
  const planned = presentationBridge(lesson);
  const announcement = (introduced || premature) && planned && deliveredTail(speech, words(planned), false) !== null;
  const canRepair = !need && canAdvance && (!boundary || boundary.streamID === live.streamID && boundary.mayRepair !== false);
  // Give the missing question, not another announcement of the question.
  // Only actual speech that passes matchDelivery can commit the reservation.
  // A failed board announcement cannot authorize a different display.
  const question = canRepair && next?.opening.board?.kind === "prompt" && current.board.kind === "prompt" &&
    /[?？؟]\s*$/u.test(next.guidedPrompt) && !/[?？؟]/u.test(speech) && !isSpokenTask(speech)
    ? next.guidedPrompt : null;
  const bridge = question ?? (canRepair && !announcement ? planned : null);
  const currentTask = (need?.question || current.prompt.text).trim();
  const onScreen = unfinished && need?.kind === "verify" && !boundary && !/[?？؟]/u.test(speech) &&
    !isSpokenTask(speech) && !need.followedUp;
  if (!bridge && !onScreen && (!currentTask || currentTask.length > 1000)) return null;
  return {
    version, streamID: live.streamID, promptVersion: task, boardID: current.board.id,
    transitionID: need ? hash(["teaching", current.board.id, task, need.version]) : transitionID(lesson) ?? null,
    reason: need?.kind ?? (question ? "question" : unfinished ? "earlyClose" : cue?.board ? "board" : "transition"),
    speak: !onScreen && last.role === "tutor" && !/[?？؟]/u.test(speech) && !isSpokenTask(speech) && Boolean(cue || unfinished || announcement),
    ...(onScreen && { learnerCheck: checkCurrentWork(lesson) }),
    bridge, current: bridge || onScreen ? null : currentTask,
  };
}

// Only an independently verified new question or presentation cue can
// consume the earlier participation decision. No message-count expiry.
function beforeRepair(lesson: TutorLesson, part: LiveMessage, cursor: number,
  eligible: (m: Message | undefined) => m is LiveMessage) {
  const boundary = activeBoundary(lesson);
  if (!boundary || boundary.streamID !== part.live.streamID || boundary.promptVersion !== part.live.promptVersion ||
      boundary.phraseIDs.includes(part.live.phraseID) || boundary.delivery && !boundary.delivery.present) return false;
  const { history } = lesson;
  if (boundary.transitionID) {
    if (!boundary.mayRepair || boundary.anchorEndMs === undefined || part.live.startMs < boundary.anchorEndMs) return false;
    const recent = history.slice(0, cursor + 1).findLast(m => m.role === "student");
    if (recent && recent.version > (boundary.anchorVersion ?? 0) && (!recent.live?.heldForTransition ||
        recent.live.streamID !== boundary.streamID || recent.live.endMs > part.live.startMs ||
        stopsTransition(recent.text))) return false;
    return true;
  }
  // Legacy anchors have no stored decision. Only use one if the complete
  // intervening history is still available.
  const index = history.findLastIndex(m => !!m.live && boundary.phraseIDs.includes(m.live.phraseID));
  const original = history[index];
  if (index < 0 || index > cursor || !eligible(original) || original.live.uncertain ||
      original.role !== "tutor" || original.live.endMs > part.live.startMs) return false;
  for (const m of history.slice(index + 1, cursor + 1)) {
    if (!m.live || m.live.streamID !== boundary.streamID || m.live.promptVersion !== boundary.promptVersion ||
        m.live.visual || m.live.withdrawn || m.live.endMs > part.live.startMs) return false;
    if (m.role === "student" ? !m.live.heldForTransition || blocksTransition(m.text, original.text)
        : m.live.uncertain || permission.test(m.text) || reference.test(m.text)) return false;
  }
  return learnerBefore(history, index - 1, original, eligible) ||
    constructionTurn(lesson, part.live.streamID, original.version) !== null;
}

// The history is already bounded. Look back through the tutor's feedback
// to the learner's response, stopping at an earlier task or stream boundary.
// Feedback and pauses can take any length of time. Only actual overlap
// matters for deciding which speaker was already talking.
function learnerBefore(history: Message[], cursor: number, part: LiveMessage,
  eligible: (m: Message | undefined) => m is LiveMessage) {
  const replies: string[] = [];
  let contribution = false;
  // An imperative can be a learner-designed check when that was the
  // actual assignment. Never borrow a prompt from an older stream or task.
  let question = "";
  for (let i = cursor; i >= 0; i--) {
    const m = history[i];
    if (!eligible(m) || m.live.uncertain) break;
    if (m.role === "tutor" && taskBoundary.test(m.text)) { question = m.text; break; }
  }
  for (let i = cursor; i >= 0; i--) {
    const m = history[i];
    if (!eligible(m)) break;
    if (m.role === "tutor") {
      const text = m.text.trim();
      if (taskBoundary.test(text) || (contribution && !aside.test(text))) break;
      if (permission.test(text) || reference.test(text) || mention.test(text)) return false;
      continue;
    }
    // Never use a student's new speech as the trigger for a question
    // already underway. Only an overlapping lead-in can precede a clean
    // tail. Older clients also allow a brief “Correct” across a last word.
    const crossing = m.live.endMs - part.live.startMs;
    if (crossing > 0 && (m.live.endMs >= part.live.endMs || m.live.startMs > part.live.startMs ||
        (!part.live.cleanTail && (crossing > 600 || !acknowledgment.test(part.text.trim()))))) return false;
    const value = m.text.replace(/\[(?:(?:laugh|chuckl|cough|murmur|sigh)(?:e|es|s|ing|ter)?|mouth noise|noise|inaudible|silence)\s*(?:\]|$)/giu, " ").trim();
    // Older, completed pauses do not survive a fresh substantive answer.
    // Refusals, corrections and requests to stay still stop the move.
    if (pause.test(value) && contribution) break;
    if (blocksTransition(value, question)) return false;
    replies.unshift(value);
    if (!/[\p{L}\p{N}]/u.test(value) || aside.test(value) || fragment.test(value)) continue;
    contribution = true;
  }
  // A pause, correction or tool request can itself span several fragments.
  return contribution && !blocksTransition(replies.join(" "), question);
}

// Live can finish explaining an unanswered exercise, then ask the next
// question. Confirm the earlier spoken task and uninterrupted timeline.
// Neither silence nor the explanation constitutes learner evidence.
function followsUnansweredTask(lesson: TutorLesson, cursor: number, part: LiveMessage,
  eligible: (m: Message | undefined) => m is LiveMessage) {
  const task = spokenTaskVersion(lesson);
  let before = part.live.startMs;
  for (let i = cursor; i >= 0; i--) {
    const m = lesson.history[i]!;
    if (!m.live) {
      return task === 1 && m.version === task && m.role === "tutor" && m.action === "start" &&
        lesson.spokenOpening?.streamID === part.live.streamID && lesson.spokenOpening.endMs <= before;
    }
    if (m.role !== "tutor" || !eligible(m) || m.live.uncertain || m.live.endMs > before ||
        permission.test(m.text) || reference.test(m.text) || isReservedQuestion(lesson, m.text)) return false;
    if (taskBoundary.test(m.text.trim())) return /[?？؟]$/u.test(m.text.trim());
    before = m.live.startMs;
  }
  return false;
}

// Keep the tutor's actual introduction with the question it preceded.
// Never copy a learner turn, a different task or the uncertain part of
// overlapping audio into the next opportunity. This text is context only.
function spokenLead(history: Message[], cursor: number, part: LiveMessage, speech: string, question: string,
  eligible: (m: Message | undefined) => m is LiveMessage) {
  const clean = part.live.uncertain ? part.live.cleanTail?.trim() : part.text.trim();
  if (!clean || !speech.endsWith(question)) return "";
  const from = part.text.trim().length - clean.length;
  const to = speech.length - question.length;
  let lead = from < to ? speech.slice(from, to).trim() : "";
  let before = part.live.startMs;
  for (let i = cursor; !part.live.uncertain && i >= 0 && i > cursor - 3 && lead.length < 640; i--) {
    const prior = history[i];
    if (!eligible(prior) || prior.role !== "tutor" || prior.live.uncertain ||
        prior.live.endMs > before || before - prior.live.endMs > 3000 || taskBoundary.test(prior.text.trim())) break;
    lead = (prior.text.trim() + " " + lead).trim();
    before = prior.live.startMs;
  }
  // Preserve qualifiers by keeping whole sentences nearest the question.
  const sentences = lead.split(/(?<=[.!。！])\s+|\n+/u).slice(-3);
  while (sentences.length && sentences.join(" ").length > 720) sentences.shift();
  return sentences.join(" ");
}

/** Match only the reserved activity in the latest exchange. This uses
 * conversation order and task identity, never an assessment or a grade. */
function deliveredGuidedQuestion(lesson: TutorLesson, version: number, step: Step) {
  if (teachingNeed(lesson)) return null;
  const planned = step.guidedPrompt;
  const delivered = matchDelivery(lesson, version, step, planned);
  if (delivered) return delivered;
  const bridge = presentationBridge(lesson);
  if (!bridge || bridge === planned) return null;
  return matchDelivery(lesson, version, step, bridge, true);
}

// An altered reading needs a neutral introduction. Do not silently drop
// a condition or a changed given immediately before the matched suffix.
function sequencedQuestion(speech: string, planned: string, topic: string) {
  const start = sequencedStart(speech, planned);
  if (start === null) return null;
  const prefix = speech.slice(0, start).trim();
  if (!directIntroduction(prefix, topic)) return null;
  if (!prefix) return speech.slice(start);
  const clauses = prefix.replace(/[.!。！:：—–]+$/u, "").split(/[.!。！]/u);
  const intro = clauses.pop()!.trim();
  const connection = /^(?:now |next )?(?:connect|relate|link) (?:it|this|that) to (.+)$/iu.exec(intro);
  const named = connection?.[1]?.toLowerCase() === topic.toLowerCase();
  if (!named && !leadIn.test(intro) && !naturalLead(intro, topic)) return null;
  if (clauses.length) {
    // Completed feedback may accompany an explicit bridge to the new
    // topic. A separate instruction or revised given is not feedback.
    const feedback = clauses.join(".").trim();
    if (!named || !acknowledgment.test(feedback) || indirect.test(feedback) ||
        /\p{N}|\b(?:cancel|skip|ignore|wait|stop|never|unless|if|except|answer|question)\b/iu.test(feedback)) return null;
    const givens = new Set(words(planned.slice(0, planned.lastIndexOf("."))).map(t => t.value));
    if (words(feedback).some(t => t.value.length > 2 && givens.has(t.value))) return null;
  }
  return speech.slice(start);
}

function matchDelivery(lesson: TutorLesson, version: number, guidedNext: Step, planned: string, presentation = false):
  { delivery: Delivery; phraseIDs: string[] } | null {
  const { current, settings, history } = lesson;
  if (!lesson.guide || !settings.guidedTopic ||
      settings.mode !== "topic" || settings.sourceIDs.length || lesson.suspended || lesson.detour || lesson.suggestion ||
      "pendingGoal" in lesson || current.draft.trim() ||
      lesson.lastLiveVersion !== version || !planned.trim() || planned.length > 1000 ||
      permission.test(planned)) return null;
  const last = history.at(-1);
  if (!last?.live || last.version !== version || last.role !== "tutor" || last.live.endMs <= last.live.startMs) return null;
  const task = spokenTaskVersion(lesson), stream = last.live.streamID;
  const eligible = (m: Message | undefined): m is LiveMessage =>
    !!m?.live && m.action === "live" && m.version > task && m.version <= version && !m.live.visual && !m.live.blocked &&
    !m.live.withdrawn && m.live.promptVersion === task && m.live.streamID === stream;
  const target = words(planned);
  if (target.length < 2) return null;
  const question = /[?？؟]\s*$/u.test(planned);
  if (deliveredTail(current.prompt.text, target, question) || deliveredTail(current.board.instructions, target, question)) return null;
  const sequence = question && !presentation && guidedNext.opening.board?.kind === "prompt" &&
    uses022Teaching(settings.voiceVersion) && /\bthen\b/iu.test(planned);
  if (sequence && (sequencedStart(current.prompt.text, planned) !== null ||
      sequencedStart(current.board.instructions, planned) !== null)) return null;
  let speech = "";
  let cursor = history.length - 1;
  // A scenario can span multiple adjacent phrases. A pause is harmless
  // while all the words still match. Never splice across another task,
  // an overlapping fragment or a substantive learner contribution.
  while (cursor >= 0) {
    const part = history[cursor--];
    if (!eligible(part) || part.role !== "tutor") return null;
    const text = part.text.trim();
    const suffix = speech ? " " + speech : "";
    speech = text + suffix;
    const released = !!part.live.releasedTransitionID && part.live.releasedTransitionID === transitionID(lesson);
    // Two graphs on one objective have the same topic. Naming that topic
    // again cannot distinguish a new board from continued discussion.
    const topic = guidedNext.objectiveID === lesson.objective.id ? "" : guidedNext.topic;
    // A prompt can be an imperative. A generic announcement may request
    // its presentation, but can never count as speaking the prompt itself.
    const visual = guidedNext.opening.board?.kind !== "prompt";
    const delivered = deliveredTail(speech, target, question, topic,
      released && (question || visual || presentation), visual) ??
      // Read adjacent tutor captions together. A pause must not strip
      // "ignore this example" from the front of a reordered question.
      (sequence && released && history[cursor]?.role !== "tutor" &&
        history.slice(cursor + 1).every(m => m.role !== "tutor" ||
          !m.live?.uncertain && m.live?.releasedTransitionID === part.live.releasedTransitionID)
        ? sequencedQuestion(speech, planned, topic) : null);
    if (part.live.uncertain) {
      // Check the whole original first, including any quoted or hypothetical
      // preface. A clean suffix may rescue only a COMPLETE delivered task.
      const clean = part.live.cleanTail?.trim();
      if (!delivered || !clean || !text.endsWith(clean) || !(clean + suffix).endsWith(delivered)) return null;
    }
    if (delivered) {
      // Only a confirmed construction on this exact task can stand in for
      // spoken participation. Never treat ink or an autosave as an answer.
      const boardReply = constructionTurn(lesson, stream, part.version) !== null;
      const answered = boardReply || learnerBefore(history, cursor, part, eligible) ||
        beforeRepair(lesson, part, cursor, eligible);
      // Only a complete, unambiguous question can move the task without
      // an intervening reply. In particular, never infer a board change.
      if (!answered && (guidedNext.opening.board?.kind !== "prompt" || !question || !/[?？؟]$/u.test(delivered) ||
          history.slice(cursor + 1).some(m => m.live?.uncertain) || !followsUnansweredTask(lesson, cursor, part, eligible))) return null;
      const phraseIDs = history.slice(cursor + 1).filter(m => m.role === "tutor").map(m => m.live!.phraseID);
      return { phraseIDs, delivery: { question: delivered, lead: spokenLead(history, cursor, part, speech, delivered, eligible),
        unanswered: !answered, ...(presentation && { present: true }) } };
    }
    const tail = words(speech);
    const suffixMatches = tail.length < target.length &&
      tail.every((word, i) => word.value === target[target.length - tail.length + i]!.value);
    // A paraphrased closing clause can have a different word count.
    // A join only extends the candidate. The complete ordered question,
    // including the givens in earlier fragments, must still match above.
    if (!tail.length || !suffixMatches && !(released && question && speech.length < 2000 &&
        tail.length <= target.length + 8 && /[?？؟]\s*$/u.test(speech))) return null;
    let before = history[cursor];
    if (!eligible(before)) return null;
    if (before.live.endMs > part.live.startMs) return null;
    if (before.role === "student") {
      if (before.live.uncertain || !aside.test(before.text.trim())) return null;
      const ack = before;
      before = history[--cursor];
      if (!eligible(before) || before.role !== "tutor" || before.live.endMs > ack.live.startMs) return null;
    }
    if (/[?？؟]\s*$/u.test(before.text)) return null;
  }
  return null;
}
