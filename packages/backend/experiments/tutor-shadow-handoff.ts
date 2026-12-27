// Offline comparison only. The caller supplies synthetic, already resolved
// snapshots. No storage reads, writes, model dispatch or changes to the lesson.
import { hash } from "../src/core.js";
import type { PracticeService } from "../src/practice.js";
import type { resourceEdition } from "../src/study-resources.js";
import { freshQuestion, leadingQuestion, preparedQuestion } from "../src/tutor-application.js";
import { checkRequestedInteraction } from "../src/tutor-board.js";
import { checkTeachingQuestion, requestedSkill, tutorCue, withLearnerHandoff } from "../src/tutor-conversation.js";
import { checkTurn, supportBefore, type TutorLesson, type TutorTurn } from "../src/tutor-lesson.js";
import { readTutorMaterial, standaloneQuestion, type TutorMaterial } from "../src/tutor-material.js";
import type { ReviewContext } from "../src/tutor-recording-context.js";
import { sessionIntent } from "../src/tutor-session-intent.js";
import type { TutorReply } from "../src/tutor-teaching.js";
import { teachingShadow, type Evidence, type EvidenceWindow, type Observation, type TeachingPlan } from "./tutor-teaching-shadow.js";
import { practiceParts, type PracticeRow } from "./tutor-practice-contrast.js";

export { changedEntry, practiceParts, prepareFieldCheck, priorWork } from "./tutor-practice-contrast.js";

type Step = {
  lesson: TutorLesson; lessonID: string; version: number; turn: TutorTurn;
  scope: TeachingPlan["scope"];
};
type Snapshot = Step & { ordinary: TutorReply };

type TextTurn = {
  userId: string; subjectId: string; sessionId: string; version: number;
  objectiveId: string; objectiveVersion: string;
  payload: { episodeID: string; helped: string[]; targets: string[];
    messages: TutorLesson["history"]; inputAction: string };
};
type Session = {
  id: string; userId: string; subjectId: string; version: number; state: TutorLesson; finished: boolean;
};
type SavedTurn = TextTurn & { boardId: string; action: string; createdAt: Date; payload: { move: string } };

// Read back a citation in a short, finished, single-prompt typed lesson.
// The observation points at a contribution. Its prose cannot decide who
// supplied a step. Keep uncited context and subsequent corrections visible.
// Requires the active journal and its own projection, supplied together.
export function inspectObservation(scope: TeachingPlan["scope"], session: Session,
  reply: TextTurn & { boardId: string; action: string; payload: { assistanceBefore: string[] } },
  context: ReviewContext, note: Observation) {
  const { objective, current, history, settings } = session.state;
  const { moments, goals, boards } = context;
  const { payload, version } = reply;
  const [goal] = goals;
  if (!session.finished || session.userId !== scope.userId || session.subjectId !== scope.subjectId ||
      reply.sessionId !== session.id || reply.userId !== scope.userId || reply.subjectId !== scope.subjectId ||
      hash(objective) !== scope.proof || objective.version !== scope.objectiveVersion ||
      reply.objectiveId !== objective.id || reply.objectiveVersion !== objective.version ||
      settings.sourceIDs.length || !["topic", "gaps"].includes(settings.mode) ||
      current.board.kind !== "prompt" || current.supportingGraph || current.board.progression ||
      current.board.id !== reply.boardId || current.episodeID !== payload.episodeID ||
      reply.action !== "answer" || payload.inputAction !== reply.action ||
      payload.targets.length !== 1 || payload.targets[0] !== scope.criterionID ||
      !objective.criteria.some(c => c.id === scope.criterionID) ||
      goals.length !== 1 || !goal || goal.id !== 1 || goal.candidateOnly || goal.version !== objective.version ||
      goal.title !== objective.title || goal.intent !== objective.teachingIntent || goal.question !== settings.question ||
      hash(goal.criteria) !== hash(objective.criteria.map(c => ({ meaning: c.meaning, excerpts: c.evidence.map(e => e.quote) }))) ||
      context.calls.length || context.warnings.length || note.audio.length ||
      note.goals.length !== 1 || note.goals[0] !== goal.id ||
      note.moments.some(id => !Number.isSafeInteger(id) || !moments[id - 1]) ||
      history.length !== moments.length || history[0]?.action !== "start" || history[0].version !== 1 ||
      history[0].role !== "tutor" || !history[0].text.endsWith(current.board.instructions) ||
      history.at(-1)?.version !== session.version - 1) return;
  const index = history.findIndex(m => m.version === version);
  if (index < 1 || history[index]?.role !== "student" || history[index + 1]?.role !== "tutor" ||
      history[index + 1]?.version !== version || !note.moments.includes(index + 1) ||
      hash(payload.messages) !== hash(history.slice(index, index + 2))) return;
  const refs = [];
  for (const [i, m] of moments.entries()) {
    const h = history[i]!, b = m.board && boards[m.board - 1];
    const tutor = h.role === "tutor";
    if (m.id !== i + 1 || m.goal !== goal.id || m.retired || m.uncertain || h.live || h.copiedFrom ||
        m.version !== h.version || m.text !== h.text || m.role !== (tutor ? "tutor" : "learner") ||
        m.kind !== (tutor ? "task or reply" : "submitted") ||
        !b || b.id !== m.board || hash(b.board) !== hash(current.board) || b.work.strokes.length) return;
    refs.push({ moment: m.id, version: m.version, role: m.role, cited: note.moments.includes(m.id) });
  }
  return { lessonID: session.id, revision: session.version, opportunityID: current.episodeID,
    before: refs.slice(0, index), learner: refs[index]!, after: refs[index + 1]!, later: refs.slice(index + 2),
    // These are journal annotations. An unmarked prompt can still give
    // away a step. A marked one can help with a different part of the task.
    markedHelpBefore: payload.assistanceBefore.includes(scope.criterionID),
    markedHelpAfter: payload.helped.includes(scope.criterionID) };
}

function typedHelp(scope: TeachingPlan["scope"], lesson: TutorLesson, row: TextTurn) {
  const { payload, version: revision } = row;
  if (row.userId !== scope.userId || row.subjectId !== scope.subjectId ||
      hash(lesson.objective) !== scope.proof || lesson.settings.sourceIDs.length ||
      row.objectiveId !== lesson.objective.id || row.objectiveVersion !== scope.objectiveVersion ||
      !["hint", "explain", "answer", "ask"].includes(payload.inputAction) || !payload.episodeID ||
      payload.helped.length !== 1 || payload.helped[0] !== scope.criterionID ||
      !payload.targets.includes(scope.criterionID)) return;
  const messages = payload.messages.filter(m => m.role === "tutor" && !m.live && !m.copiedFrom &&
    m.version === revision && m.action === payload.inputAction);
  const [message] = messages;
  if (message && messages.length === 1 && lesson.history.some(m => m.version === revision &&
      m.role === "tutor" && !m.live && !m.copiedFrom && m.action === message.action && m.text === message.text)) return message;
}

// Project one still-active typed Tutor turn. Match only a known teaching
// sentence. Neither the student's words nor the remainder of the reply leaves
// this projection. An offered explanation is not proof of receipt or learning.
export function priorExplanation(plan: TeachingPlan, lesson: TutorLesson,
  row: TextTurn & { observedAt: number }): Evidence | undefined {
  const { scope } = plan;
  const { payload, sessionId: lessonID, version: revision, observedAt } = row;
  const message = typedHelp(scope, lesson, row);
  const board = [lesson.current.board, lesson.current.previous?.board]
    .find(b => b?.id === payload.episodeID && b.kind === "prompt");
  // A later contribution can change the interpretation of this exchange.
  // The source remains inspectable, but it no longer selects a variation.
  if (!message || !board || lesson.history.some(m => m.role === "student" && m.version > revision)) return;
  const offered = plan.choices.flatMap(c => {
    if (!c.alternative?.earlierExplanation) return [];
    // Even a well-formed follow-up can ask why the preceding claim is
    // false. Accept a longer reply only as a reviewed task-specific pair.
    const { earlierExplanation, earlierCheck } = c.alternative;
    const exactPair = earlierCheck?.task === board.instructions && neutralQuestion(earlierCheck.question) &&
      message.text === earlierExplanation + " " + earlierCheck.question;
    return message.text === earlierExplanation || exactPair ? [earlierExplanation] : [];
  });
  if (offered.length !== 1) return;
  const edition = lesson.resources?.edition;
  return { scope, lessonID, opportunityID: payload.episodeID, revision, observedAt, ...(edition && { edition }),
    task: board.instructions, offered: offered[0]! };
}

// Alternative to rereading a conversation. Both the original opening and
// the offered line must be recoverable from the currently authorized edition.
// No solutions, learner words or reply text in the link.
type Edition = Pick<ReturnType<typeof resourceEdition>,
  "userId" | "subjectId" | "revisionId" | "proof" | "version" | "resource">;
type Material = Pick<TutorLesson, "objective" | "resources">;
type Active = Pick<EvidenceWindow, "active" | "since" | "now">;
function preparedHelp(scope: TeachingPlan["scope"], { objective, resources }: Material, edition?: Edition) {
  const { criterionID, proof } = scope;
  const opening = objective.openingActivity;
  if (!edition || edition.userId !== scope.userId || edition.subjectId !== scope.subjectId ||
      edition.revisionId !== scope.revisionId || edition.proof !== proof || hash(objective) !== proof ||
      resources?.mode !== "study" || resources.proof !== proof || resources.edition !== edition.version ||
      !edition.version || !opening || opening.kind !== "prompt" || opening.criterionIndices.length !== 1 ||
      objective.criteria[opening.criterionIndices[0]!]?.id !== criterionID) return;
  const study = edition.resource;
  if (study.version !== edition.version || study.objectiveID !== objective.id ||
      study.objectiveVersion !== objective.version || objective.version !== scope.objectiveVersion ||
      study.conceptID !== objective.conceptID) return;
  const tasks = study.tasks.filter(t => t.role === "opening" && t.prompt === opening.prompt &&
    t.criterionIDs.length === 1 && t.criterionIDs[0] === criterionID &&
    t.representations.length === 1 && t.representations[0] === "prompt");
  const guides = study.guides?.filter(g => g.criterionID === criterionID);
  const offered = guides ? guides[0]?.explanation : objective.criteria.length === 1 && study.explanation;
  if (tasks.length !== 1 || !tasks[0]?.version || !offered || guides && guides.length !== 1 ||
      !resources.aids.some(a => a.criterionID === criterionID && a.explanation === offered)) return;
  return { task: opening.prompt, offered, edition: study.version, taskVersion: tasks[0].version };
}

// Only an actual typed reply on the opening, immediately before finishing.
// An available guide or a suggestion in a request proves neither of these.
export function referenceExplanation(scope: TeachingPlan["scope"], session: Session, reply: SavedTurn, edition: Edition) {
  const lesson = session.state, { current } = lesson;
  const aid = preparedHelp(scope, lesson, edition);
  if (!aid || !session.finished || session.id !== reply.sessionId || session.userId !== scope.userId ||
      session.subjectId !== scope.subjectId || session.version !== reply.version + 1 ||
      lesson.settings.mode !== "topic" || lesson.lastLiveVersion || lesson.spokenOpening ||
      current.board.id !== reply.boardId || current.board.kind !== "prompt" || current.board.instructions !== aid.task ||
      current.episodeID !== reply.payload.episodeID || reply.action !== reply.payload.inputAction ||
      current.prompt.version !== reply.version || !["ask", "explain"].includes(reply.action)) return;
  const message = typedHelp(scope, lesson, reply);
  const observedAt = reply.createdAt?.getTime();
  if (!message || message.text !== current.prompt.text || !Number.isFinite(observedAt)) return;
  // A declarative explanation may hand the original question back.
  // The entire reply must be reproducible from the two approved texts.
  const repeatedOpening = message.text === aid.offered + " " + aid.task;
  if (!repeatedOpening && message.text !== aid.offered) return;
  const ref = { lessonID: session.id, opportunityID: current.episodeID, revision: reply.version,
    observedAt, criterionID: scope.criterionID, edition: aid.edition, taskVersion: aid.taskVersion, repeatedOpening };
  return Object.freeze({ ...ref, binding: hash([scope, ref, aid]) });
}

// An in-memory consistency check only. Authorization and withdrawal come
// from the active source set, never from possession of this reference.
export function readExplanationReference(scope: TeachingPlan["scope"], current: Material,
  reference: ReturnType<typeof referenceExplanation>, edition: Edition | undefined,
  window: Active | null): Evidence | undefined {
  if (!reference || !window) return;
  const { binding, ...ref } = reference;
  const { lessonID, opportunityID, revision, observedAt } = ref;
  const active = window.active.get(opportunityID);
  if (active?.lessonID !== lessonID || active.revision !== revision || !Number.isFinite(observedAt) ||
      !Number.isFinite(window.since) || !Number.isFinite(window.now) ||
      observedAt < window.since || observedAt > window.now) return;
  const aid = preparedHelp(scope, current, edition);
  if (aid && hash([scope, ref, aid]) === binding) {
    return { scope, lessonID, opportunityID, revision, observedAt, edition: aid.edition, task: aid.task, offered: aid.offered };
  }
}

// A learner pressing Explain already chose help. Compare two ways of
// teaching one step without interpreting the learner's reason or sending
// past work. An independent author reviews both texts for this exercise
// and any remaining case, excluding claims about the learner or their
// history. Do not construct this approval from a generated study page.
// A null reserve explicitly describes a one-application edition. Losing a
// planned check must never turn a two-case review into a one-case review.
type ReviewedPair = {
  edition: string; criterionID: string; taskVersion: string; reserveVersion: string | null;
  original: string; replacement: string;
};
type ExplanationContext = {
  scope: TeachingPlan["scope"]; reference: ReturnType<typeof referenceExplanation>;
  edition?: Edition; window: Active | null; approved?: ReviewedPair;
};
type TextHelp = (lesson: TutorLesson) => { material: TutorMaterial; applications: string[] } | undefined;
export function inspectExplanationRequest(session: Session & { createdAt: Date }, turn: TutorTurn,
  context: ExplanationContext, textHelp: TextHelp) {
  const { scope, reference, edition, window, approved } = context;
  const { state: lesson, id, version } = session;
  const { objective, current, settings, resources, history } = lesson;
  const last = history.at(-1);
  if (!reference || !edition || !approved || window?.active.size !== 1 || session.finished ||
      id === reference.lessonID || !(reference.observedAt < session.createdAt?.getTime()) ||
      session.userId !== scope.userId || session.subjectId !== scope.subjectId ||
      !resources || settings.mode !== "topic" || settings.question || settings.sourceIDs.length || settings.continueFrom ||
      objective.criteria.length !== 1 || current.targetCriterionIDs?.length !== 1 ||
      current.targetCriterionIDs[0] !== scope.criterionID || current.assistedCriterionIDs.length ||
      turn.expectedVersion !== version || turn.action !== "explain" || turn.boardID !== current.board.id ||
      turn.message || turn.draft || current.draft || turn.work.strokes.length || turn.liveAssistance ||
      hash(turn.work) !== hash(current.work) || lesson.spokenOpening || lesson.lastLiveVersion ||
      current.probed || current.instructionActive === false || current.board.kind !== "prompt" ||
      current.prompt.text !== current.board.instructions || current.prompt.version !== version ||
      last?.role !== "tutor" || last.live || last.copiedFrom || last.version !== version || last.text !== current.prompt.text) return;
  try { checkTurn(lesson, turn); }
  catch { return; }
  const previous = readExplanationReference(scope, lesson, reference, edition, window);
  const help = textHelp(lesson);
  const reserve = help?.applications[0];
  if (!previous || !("offered" in previous) || !help || help.material.explanation !== previous.offered ||
      help.material.application !== (reserve ?? "") || approved.original !== previous.offered ||
      approved.criterionID !== scope.criterionID || approved.edition !== edition.version) return;
  const tasks = edition.resource.tasks.filter(t => t.role === "application" && t.criterionIDs.includes(scope.criterionID));
  const matches = (prompt: string, key: string) => key && tasks.some(t => t.version === key && t.prompt === prompt &&
    t.criterionIDs.length === 1 && t.representations.length === 1 && t.representations[0] === "prompt") &&
    resources.examples.some(e => e.criterionID === scope.criterionID && e.role === "application" &&
      e.prompt === prompt && e.version === key);
  if (!matches(current.board.instructions, approved.taskVersion)) return;
  if (approved.reserveVersion === null) {
    if (tasks.length !== 1 || help.applications.length) return;
  } else if (tasks.length !== 2 || help.applications.length !== 1 || !reserve ||
      approved.taskVersion === approved.reserveVersion || !matches(reserve, approved.reserveVersion)) return;
  const text = approved.replacement;
  if (!text || text === previous.offered ||
      text !== edition.resource.explanation || history.some(m => m.text.includes(text)) ||
      (reserve && !freshQuestion([text], reserve)) ||
      (help.material.evaluation && !freshQuestion([text], help.material.evaluation)) ||
      readTutorMaterial({ ...help.material, explanation: text }, objective)?.explanation !== text) return;
  // A study explanation can be declarative. Pair it only with the current
  // task and keep the handoff the same across the two scripted replies.
  // Both must fit even the brief explanation path.
  try {
    const complete = (line: string) => withLearnerHandoff(line, false, undefined, current.board.instructions);
    const ordinaryReply = complete(previous.offered), alternateReply = complete(text);
    if (ordinaryReply.length > 360 || alternateReply.length > 360 ||
        ordinaryReply.slice(previous.offered.length) !== alternateReply.slice(text.length)) return;
    checkRequestedInteraction(current.board, ordinaryReply);
    checkRequestedInteraction(current.board, alternateReply);
    return { lessonID: id, version, ordinary: previous.offered, text, checkAfterHelp: reserve,
      ordinaryReply, alternateReply };
  } catch { return; }
}

// Prefer observing the untouched draft. A planner offering the same guide
// twice need not produce the same reply twice. Never splice the alternative
// into the original reply or reuse its citations or support annotations.
export function inspectRepeatedExplanation(session: Session & { createdAt: Date }, turn: TutorTurn,
  context: ExplanationContext, textHelp: TextHelp, ordinary: TutorReply) {
  const { objective } = session.state;
  const [criterion] = objective.criteria;
  if (!criterion || ordinary.objectiveID !== objective.id || ordinary.move !== "stay" ||
      ordinary.caseKind !== "practice" || ordinary.supplemental || ordinary.board || ordinary.edit ||
      ordinary.supportingGraph || ordinary.lineCheck || ordinary.constructionCriterionIDs?.length ||
      ordinary.boardCases || ordinary.groupCheck || ordinary.pointer || ordinary.probeCriterionID ||
      ordinary.requestedPractice || ordinary.suggestion || ordinary.recognition || ordinary.assessments.length ||
      ordinary.targetCriterionIDs.length || ordinary.boardEvidenceCriterionIDs.length ||
      ordinary.helpedCriterionIDs.length !== 1 || ordinary.helpedCriterionIDs[0] !== criterion.id ||
      !ordinary.citations.length || ordinary.citations.some(c => !criterion.evidence.some(e => hash(e) === hash(c)))) return;
  const pair = inspectExplanationRequest(session, turn, context, textHelp);
  if (pair && ordinary.text === pair.ordinaryReply) {
    return { lessonID: session.id, version: session.version, ordinary: ordinary.text,
      alternative: pair.alternateReply, checkAfterHelp: pair.checkAfterHelp };
  }
}

function lessonQuestions(lesson: TutorLesson) {
  return [...(lesson.earlierTasks ?? []), ...(lesson.guide?.earlierPrompts ?? []),
    lesson.current.board.instructions, lesson.current.prompt.text, ...lesson.history.filter(m => m.role === "tutor").map(m => m.text)];
}

// A probe must be acceptable on the original turn. In particular a
// correction followed by a question is already help, not a neutral check.
function neutralQuestion(text: string) {
  try { checkTeachingQuestion(text, true, false); }
  catch { return false; }
  return standaloneQuestion(text) && !leadingQuestion(text);
}

function teachingReply(text: string) {
  try { checkTeachingQuestion(text, false, true); }
  catch { return false; }
  return text.length <= 350 && standaloneQuestion(text);
}

// Compare at the exact incoming turn. Keep the ordinary reply, its citations,
// the support trace and any reserved follow-up completely outside the selector.
export function inspectTeachingStep(snapshot: Snapshot, plan: TeachingPlan, window: EvidenceWindow | null) {
  const { lesson, lessonID, version, turn, ordinary, scope } = snapshot;
  const { objective, current, settings, resources } = lesson;
  const criterion = objective.criteria.find(c => c.id === scope.criterionID);
  const gap = settings.mode === "gaps" && settings.gapCriterionID === scope.criterionID;
  try { checkTurn(lesson, turn); }
  catch { return; }
  if (!criterion || scope.proof !== hash(objective) || scope.objectiveVersion !== objective.version ||
      turn.expectedVersion !== version || current.board.id !== turn.boardID || current.board.kind !== "prompt" ||
      current.targetCriterionIDs?.length !== 1 || current.targetCriterionIDs[0] !== criterion.id ||
      (settings.mode !== "topic" && !gap) || settings.sourceIDs.length || lesson.suspended || lesson.detour ||
      current.supportingGraph || current.board.progression || turn.interruptedVoice || turn.undoCorrection ||
      current.wrapped || lesson.spokenBoundary || "pendingGoal" in lesson ||
      ordinary.objectiveID !== objective.id || resources && resources.proof !== scope.proof) return;

  const prior = lessonQuestions(lesson);
  // A probe replaces the active question but leaves the original board in
  // place. Require the exact typed prompt in history in either phase.
  const last = lesson.history.at(-1);
  const confirmed = last?.role === "tutor" && !last.live && !last.copiedFrom &&
    last.version === current.prompt.version && last.version <= version && last.text === current.prompt.text;
  // Send and Check answer can both submit an answer to a text prompt.
  // The exact message can have autosaved. Never use any other draft.
  const available = confirmed && (turn.action === "answer" || turn.action === "ask") &&
    !turn.liveAssistance && !lesson.lastLiveVersion && !lesson.spokenOpening &&
    !sessionIntent(turn.message) && !requestedSkill(turn.message) && !tutorCue(turn.message, null, false, false) &&
    !turn.draft && (!current.draft || current.draft === turn.message) && !lesson.suggestion && !lesson.declined.includes(criterion.id) &&
    !turn.work.strokes.length && hash(turn.work) === hash(current.work) &&
    !ordinary.assessments.length && !ordinary.recognition && !ordinary.board && !ordinary.suggestion &&
    !ordinary.pointer && !ordinary.edit && !ordinary.requestedPractice;
  const canAsk = available && !gap && current.instructionActive !== false &&
    current.prompt.text.trim().endsWith(current.board.instructions.trim()) && !current.probed && ordinary.move === "probe" &&
    ordinary.probeCriterionID === criterion.id && !ordinary.helpedCriterionIDs.length && neutralQuestion(ordinary.text) &&
    !supportBefore(lesson, turn).includes(criterion.id);
  const alreadyTeaching = available && current.instructionActive === false && current.probed === true &&
    current.probedCriterionID === criterion.id && ordinary.move === "stay" &&
    ordinary.helpedCriterionIDs.length === 1 && ordinary.helpedCriterionIDs[0] === criterion.id &&
    neutralQuestion(current.prompt.text) && !supportBefore(lesson, turn).includes(criterion.id);
  const point = { scope, lessonID, version, prompt: current.board.instructions, ...(resources?.edition && { edition: resources.edition }),
    question: current.prompt.text, learner: turn.message, ordinary: ordinary.text, canAsk, alreadyTeaching };
  // Only offer the same-criterion application already eligible in this lesson.
  // Never repurpose a later evaluation as a post-help exercise.
  const examples = resources?.examples.filter(e => e.criterionID === criterion.id && e.role === "application") ?? [];
  const materials = resources ? examples.map(e => readTutorMaterial({
    criterionIndices: [objective.criteria.indexOf(criterion)], outcome: "", application: e.prompt,
    explanation: "", misconception: "", evaluation: "", connection: "",
  }, objective)) : [lesson.material];
  const checkAfterHelp = materials.map(m => preparedQuestion(objective, criterion, m,
    [...prior, ordinary.text], false)).find(Boolean);
  const suggestions = teachingShadow(plan, point, window);
  for (const candidate of Object.values(suggestions)) {
    if (!candidate.from.length) continue;
    const text = candidate.text;
    const valid = alreadyTeaching ? teachingReply(text) : neutralQuestion(text);
    if (!valid || !freshQuestion(prior, text) ||
        (checkAfterHelp && !freshQuestion([text], checkAfterHelp))) {
      candidate.text = ordinary.text;
      candidate.from = [];
    }
  }
  return { lessonID, version, boardID: turn.boardID, ordinary: ordinary.text, suggestions, checkAfterHelp };
}

type PracticeSelection = {
  view: { id: string; version: number; subjectID: string; finished: boolean; outdated: boolean;
    nextPractice: { sessionID: string; objectiveID: string; objectiveVersion: string; criterionID: string } | null };
  input: Parameters<PracticeService["start"]>[2];
  operation: { id: string; userId: string; subjectId: string | null; fingerprint: string; createdAt: Date;
    response: { sessionID?: unknown; version?: unknown; resourceDeleted?: unknown } | null };
};

// The request is available in this synthetic replay, not reconstructible
// from Practice history. A variation can inherit lessonID. Match the exact
// direct request and its committed receipt, never just adjacent timestamps.
function directStart(snapshot: Step, session: { version: number; finished: boolean },
  row: PracticeRow, selection: PracticeSelection) {
  const { view, input, operation } = selection;
  const { lessonID, lesson, scope } = snapshot;
  const next = view.nextPractice;
  return view.id === lessonID && view.version === session.version && view.subjectID === scope.subjectId &&
    view.finished === session.finished && !view.outdated &&
    (!next || (view.finished && next.sessionID === lessonID && next.objectiveID === lesson.objective.id &&
      next.objectiveVersion === scope.objectiveVersion && next.criterionID === scope.criterionID)) &&
    input.lessonID === lessonID && !input.previousID && !input.revisitAt && input.criterionID === next?.criterionID &&
    input.objectiveID === lesson.objective.id && input.objectiveVersion === scope.objectiveVersion &&
    operation.userId === scope.userId && operation.subjectId === scope.subjectId && operation.id === input.operationID &&
    operation.fingerprint === hash({ resource: "practiceStart", subjectID: scope.subjectId, input }) &&
    operation.response?.sessionID === row.id && operation.response.version === 1 && !operation.response.resourceDeleted;
}

type PracticeFollowUp = {
  session: Session;
  reply: SavedTurn; finish?: SavedTurn; selection?: PracticeSelection;
  linked: readonly PracticeRow[];
  now: number;
};

// Follow a teaching step after an answer, or a request for help with no
// answer at all. In both paths compare the complete saved reply, even if a
// different reply was suggested. An unused suggestion earns no attribution.
export function inspectPracticeHandoff(snapshot: Snapshot, plan: TeachingPlan, window: EvidenceWindow | null,
  observed: PracticeFollowUp) {
  const decision = inspectTeachingStep(snapshot, plan, window);
  const variation = decision?.suggestions.vary;
  const source = variation?.from[0];
  if (!window || !decision || !variation || !source) return;
  const earlier = window.items.find(r => "offered" in r && r.lessonID === source.lessonID &&
    r.opportunityID === source.opportunityID && r.revision === source.revision && hash(r.scope) === hash(snapshot.scope));
  if (earlier) return follow(snapshot, earlier, window.now, decision.ordinary, variation.text, observed);
}

export function inspectExplanationHandoff(session: Session & { createdAt: Date }, turn: TutorTurn,
  context: ExplanationContext, textHelp: TextHelp, observed: PracticeFollowUp) {
  const decision = inspectExplanationRequest(session, turn, context, textHelp);
  const { scope, window, reference, edition } = context;
  if (!decision || !window) return;
  const earlier = readExplanationReference(scope, session.state, reference, edition, window);
  if (!earlier) return;
  return follow({ lesson: session.state, lessonID: session.id, version: session.version, turn, scope },
    earlier, window.now, decision.ordinaryReply, decision.alternateReply, observed);
}

// The lesson can be paused on this reply or finished immediately afterwards.
// Neither the recap nor a Practice receipt proves display or understanding.
function follow(snapshot: Step, earlier: Evidence, cutoff: number, ordinary: string, alternate: string,
  observed: PracticeFollowUp) {
  const { scope, lessonID, version, lesson, turn } = snapshot;
  const { session, reply, finish, selection, linked, now } = observed;
  const { current } = session.state;
  const { payload } = reply;
  // Advancing a text turn can make an absent pointer explicitly null.
  // An actual pointer could supply a cue outside the matched reply.
  const { pointer: before, ...task } = lesson.current.board;
  const { pointer: after, ...shown } = current.board;
  if (session.id !== lessonID || session.userId !== scope.userId || session.subjectId !== scope.subjectId ||
      reply.version !== version + 1 || reply.sessionId !== lessonID || session.finished !== !!finish ||
      session.version !== reply.version + Number(session.finished) ||
      reply.boardId !== turn.boardID || before || after || hash(task) !== hash(shown) ||
      session.state.resources?.edition !== lesson.resources?.edition ||
      payload.episodeID !== lesson.current.episodeID || current.episodeID !== payload.episodeID ||
      current.prompt.version !== reply.version || !current.assistedCriterionIDs.includes(scope.criterionID) ||
      reply.action !== turn.action || payload.inputAction !== turn.action || payload.move !== "stay") return;
  if (finish && (finish.sessionId !== lessonID || finish.version !== session.version ||
      finish.userId !== scope.userId || finish.subjectId !== scope.subjectId ||
      finish.boardId !== reply.boardId || finish.payload.episodeID !== payload.episodeID ||
      finish.objectiveId !== reply.objectiveId || finish.objectiveVersion !== reply.objectiveVersion ||
      finish.action !== "finish" || finish.payload.inputAction !== "finish" || finish.payload.move !== "finish" ||
      finish.payload.messages.length || finish.payload.helped.length || finish.createdAt < reply.createdAt)) return;
  const [answer] = payload.messages;
  if (turn.action === "explain" ? payload.messages.length !== 1 :
      payload.messages.length !== 2 || answer?.role !== "student" || answer.live || answer.action !== turn.action ||
      answer.version !== reply.version || answer.text !== turn.message) return;
  if (hash(session.state.history) !== hash([...lesson.history, ...payload.messages])) return;
  const saved = typedHelp(scope, session.state, reply);
  if (!saved || saved.text !== current.prompt.text || (saved.text !== alternate && saved.text !== ordinary)) return;

  const [row] = linked;
  // A retry can return a task requested before this explanation even
  // when both the refreshed view and the task commit come afterwards.
  const requested = selection?.operation?.createdAt;
  if (!row || linked.length !== 1 || row.state.lessonID !== lessonID || !Number.isFinite(now) ||
      !selection?.view || !selection.input || !requested ||
      !(cutoff < reply.createdAt.getTime() && (finish ?? reply).createdAt < requested && requested <= row.createdAt) ||
      !directStart(snapshot, session, row, selection)) return;
  const work = practiceParts(scope, lesson.objective, row, now);
  if (!work || work.observedAt < row.createdAt.getTime()) return;
  const previous = [earlier.task, ...lessonQuestions(lesson), saved.text];
  const { scenario, prompt } = row.state.workspace;
  if (!freshQuestion(previous, prompt) || (scenario && !freshQuestion(previous, scenario))) return;

  // Wording alone cannot establish that the deciding step is new. Keep
  // each entry and the timing of help, even when only one step was asked.
  const source = { lessonID: earlier.lessonID, opportunityID: earlier.opportunityID, revision: earlier.revision };
  return { source, lessonID, version: reply.version, changed: saved.text === alternate, work };
}
