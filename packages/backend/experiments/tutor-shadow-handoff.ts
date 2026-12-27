// Offline comparison only. The caller supplies synthetic, already resolved
// snapshots. No storage reads, writes, model dispatch or changes to the lesson.
import { hash } from "../src/core.js";
import type { PracticeService } from "../src/practice.js";
import { freshQuestion, leadingQuestion, preparedQuestion } from "../src/tutor-application.js";
import { checkTeachingQuestion, requestedSkill, tutorCue } from "../src/tutor-conversation.js";
import { checkTurn, supportBefore, type TutorLesson, type TutorTurn } from "../src/tutor-lesson.js";
import { readTutorMaterial, standaloneQuestion } from "../src/tutor-material.js";
import type { ReviewContext } from "../src/tutor-recording-context.js";
import { sessionIntent } from "../src/tutor-session-intent.js";
import type { TutorReply } from "../src/tutor-teaching.js";
import { teachingShadow, type Evidence, type EvidenceWindow, type Observation, type TeachingPlan } from "./tutor-teaching-shadow.js";
import { practiceParts, type PracticeRow } from "./tutor-practice-contrast.js";

export { changedEntry, practiceParts, prepareFieldCheck, priorWork } from "./tutor-practice-contrast.js";

type Snapshot = {
  lesson: TutorLesson; lessonID: string; version: number; turn: TutorTurn;
  scope: TeachingPlan["scope"]; ordinary: TutorReply;
};

type TextTurn = {
  userId: string; subjectId: string; sessionId: string; version: number;
  objectiveId: string; objectiveVersion: string;
  payload: { episodeID: string; helped: string[]; targets: string[];
    messages: TutorLesson["history"]; inputAction: string };
};

// Read back a citation in a short, finished, single-prompt typed lesson.
// The observation points at a contribution. Its prose cannot decide who
// supplied a step. Keep uncited context and subsequent corrections visible.
// Requires the active journal and its own projection, supplied together.
export function inspectObservation(scope: TeachingPlan["scope"],
  session: { id: string; userId: string; subjectId: string; version: number; finished: boolean; state: TutorLesson },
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
    const text = c.alternative?.earlierExplanation;
    return text && (message.text === text || (message.text.startsWith(text + " ") &&
      neutralQuestion(message.text.slice(text.length + 1)))) ? [text] : [];
  });
  if (offered.length !== 1) return;
  return { scope, lessonID, opportunityID: payload.episodeID, revision, observedAt,
    task: board.instructions, offered: offered[0]! };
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
  const point = { scope, lessonID, version, prompt: current.board.instructions,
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

type SavedTurn = TextTurn & { boardId: string; action: string; createdAt: Date; payload: { move: string } };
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
function directStart(snapshot: Snapshot, session: { version: number; finished: boolean },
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

// The lesson can be paused on this reply or finished immediately afterwards.
// Neither the recap nor a Practice receipt proves display or understanding.
export function inspectPracticeHandoff(snapshot: Snapshot, plan: TeachingPlan, window: EvidenceWindow | null,
  observed: {
    session: { id: string; userId: string; subjectId: string; version: number; state: TutorLesson; finished: boolean };
    reply: SavedTurn; finish?: SavedTurn; selection?: PracticeSelection;
    linked: readonly PracticeRow[];
    now: number;
  }) {
  const decision = inspectTeachingStep(snapshot, plan, window);
  const variation = decision?.suggestions.vary;
  const source = variation?.from[0];
  if (!window || !decision || !variation || !source) return;
  const { scope, lessonID, version, lesson, turn } = snapshot;
  const { session, reply, finish, selection, linked, now } = observed;
  const { current } = session.state;
  const { payload } = reply;
  if (session.id !== lessonID || session.userId !== scope.userId || session.subjectId !== scope.subjectId ||
      reply.version !== version + 1 || reply.sessionId !== lessonID || session.finished !== !!finish ||
      session.version !== reply.version + Number(session.finished) ||
      reply.boardId !== decision.boardID || current.board.id !== reply.boardId || current.board.instructions !== plan.prompt ||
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
  if (payload.messages.length !== 2 || answer?.role !== "student" || answer.live || answer.action !== turn.action ||
      answer.version !== reply.version || answer.text !== turn.message ||
      hash(session.state.history.slice(-2)) !== hash(payload.messages)) return;
  const saved = typedHelp(scope, session.state, reply);
  if (!saved || saved.text !== current.prompt.text ||
      (saved.text !== variation.text && saved.text !== decision.ordinary)) return;

  const [row] = linked;
  // A retry can return a task requested before this explanation even
  // when both the refreshed view and the task commit come afterwards.
  const requested = selection?.operation?.createdAt;
  if (!row || linked.length !== 1 || row.state.lessonID !== lessonID || !Number.isFinite(now) ||
      !selection?.view || !selection.input || !requested ||
      !(window.now < reply.createdAt.getTime() && (finish ?? reply).createdAt < requested && requested <= row.createdAt) ||
      !directStart(snapshot, session, row, selection)) return;
  const work = practiceParts(scope, lesson.objective, row, now);
  const earlier = window.items.find(r => "offered" in r && r.lessonID === source.lessonID &&
    r.opportunityID === source.opportunityID && r.revision === source.revision && hash(r.scope) === hash(scope));
  if (!work || work.observedAt < row.createdAt.getTime() || !earlier) return;
  const previous = [earlier.task, ...lessonQuestions(lesson), saved.text];
  const { scenario, prompt } = row.state.workspace;
  if (!freshQuestion(previous, prompt) || (scenario && !freshQuestion(previous, scenario))) return;

  // Wording alone cannot establish that the deciding step is new. Keep
  // each entry and the timing of help, even when only one step was asked.
  return { source, lessonID, version: reply.version, changed: saved.text === variation.text, work };
}
