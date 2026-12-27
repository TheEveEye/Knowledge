// Offline comparison only. The caller supplies synthetic, already resolved
// snapshots. No storage reads, writes, model dispatch or changes to the lesson.
import { hash } from "../src/core.js";
import type { PracticeState } from "../src/practice-design.js";
import { evidenceFor } from "../src/practice-evidence.js";
import { exactMatches, taskKey, type Solution } from "../src/practice-workspace.js";
import { freshQuestion, leadingQuestion, preparedQuestion } from "../src/tutor-application.js";
import { supportBefore, type TutorLesson, type TutorTurn } from "../src/tutor-lesson.js";
import { readTutorMaterial, standaloneQuestion } from "../src/tutor-material.js";
import type { Attempt } from "../src/tutor-progress.js";
import { sessionIntent } from "../src/tutor-session-intent.js";
import type { TutorReply } from "../src/tutor-teaching.js";
import { teachingShadow, type Evidence, type EvidenceWindow, type TeachingPlan } from "./tutor-teaching-shadow.js";

type PracticeRow = {
  id: string; userId: string; subjectId: string; proof: string; status: string;
  objectiveId: string; objectiveVersion: string;
  taskKey: string; version: number; state: PracticeState; solution: Solution; evidence: Attempt[];
};

// Only project a final checked response. A mismatch between copies disqualifies
// the row. A successful exact check cannot establish what reasoning produced it.
export function priorWork(scope: TeachingPlan["scope"], goal: TutorLesson["objective"],
  row: PracticeRow, now: number): Evidence | undefined {
  const { state, solution } = row;
  const { workspace } = state;
  const [submitted] = state.responses, [field] = workspace.fields, [rule] = solution.rules;
  if (row.userId !== scope.userId || row.subjectId !== scope.subjectId || row.proof !== scope.proof ||
      hash(goal) !== scope.proof || goal.version !== scope.objectiveVersion || row.status !== "checked" ||
      row.objectiveId !== goal.id || row.objectiveVersion !== goal.version ||
      state.sourceIDs.length || state.sourcesOpened || state.hints.length || state.lessonID || state.recallID ||
      state.responses.length !== 1 || submitted?.checks.length !== 1 || submitted.helped.length ||
      hash(state.draft) !== hash(submitted.draft) ||
      !submitted.submittedAt || workspace.fields.length !== 1 || !field ||
      (field.kind !== "choice" && field.kind !== "number") || !rule || solution.rules.length !== 1 ||
      rule.key.length !== 1 || rule.tolerance || goal.criteria[rule.criterion]?.id !== scope.criterionID ||
      !solution.fullCriteria.includes(rule.criterion) || taskKey(workspace) !== row.taskKey) return;
  const observedAt = Date.parse(submitted.submittedAt), assessed = Date.parse(submitted.assessedAt);
  if (!Number.isFinite(observedAt) || !Number.isFinite(assessed) || assessed < observedAt || assessed > now) return;
  const [finding] = evidenceFor(row.id, goal, state, solution);
  if (!finding || finding.assisted || !["contradicted", "met"].includes(finding.result) ||
      hash(row.evidence) !== hash([finding]) ||
      exactMatches(workspace, solution, submitted.draft)[0] !== (finding.result === "met")) return;
  const decode = (v: string) => field.kind === "choice" ? field.options[Number(v)] :
    (Number.isFinite(Number(v)) && String(Number(v)) === v ? v : undefined);
  const answer = decode(submitted.draft[0]?.[0] ?? ""), key = decode(rule.key[0]!);
  if (!answer || !key) return;
  return { scope, lessonID: row.id, opportunityID: finding.opportunityID, revision: row.version,
    observedAt, task: workspace.prompt, checked: { taskKey: row.taskKey, answer, key } };
}

type Snapshot = {
  lesson: TutorLesson; lessonID: string; version: number; turn: TutorTurn;
  scope: TeachingPlan["scope"]; ordinary: TutorReply;
};

// Project one still-active typed Tutor turn. Match only a known teaching
// sentence. Neither the student's words nor the remainder of the reply leaves
// this projection. An offered explanation is not proof of receipt or learning.
export function priorExplanation(plan: TeachingPlan, lesson: TutorLesson, row: {
  userId: string; subjectId: string; sessionId: string; version: number; observedAt: number;
  objectiveId: string; objectiveVersion: string;
  payload: { episodeID: string; helped: string[]; targets: string[];
    messages: TutorLesson["history"]; inputAction: string };
}): Evidence | undefined {
  const { scope } = plan;
  const { payload, sessionId: lessonID, version: revision, observedAt } = row;
  if (row.userId !== scope.userId || row.subjectId !== scope.subjectId ||
      hash(lesson.objective) !== scope.proof || lesson.settings.sourceIDs.length ||
      row.objectiveId !== lesson.objective.id || row.objectiveVersion !== scope.objectiveVersion ||
      !["hint", "explain", "answer"].includes(payload.inputAction) || !payload.episodeID ||
      payload.helped.length !== 1 || payload.helped[0] !== scope.criterionID ||
      !payload.targets.includes(scope.criterionID)) return;
  const messages = payload.messages.filter(m => m.role === "tutor" && !m.live && !m.copiedFrom &&
    m.version === revision && m.action === payload.inputAction);
  const [message] = messages;
  if (!message || messages.length !== 1 || !lesson.history.some(m => m.version === revision &&
      m.role === "tutor" && !m.live && m.text === message.text)) return;
  const offered = plan.choices.flatMap(c => {
    const text = c.alternative?.earlierExplanation;
    return text && (message.text === text || message.text.startsWith(text + " ")) ? [text] : [];
  });
  if (offered.length !== 1) return;
  return { scope, lessonID, opportunityID: payload.episodeID, revision, observedAt,
    task: payload.episodeID, offered: offered[0]! };
}

// Compare at the exact incoming turn. Keep the ordinary reply, its citations,
// the support trace and any reserved follow-up completely outside the selector.
export function inspectTeachingStep(snapshot: Snapshot, plan: TeachingPlan, window: EvidenceWindow | null) {
  const { lesson, lessonID, version, turn, ordinary, scope } = snapshot;
  const { objective, current, settings, resources } = lesson;
  const criterion = objective.criteria.find(c => c.id === scope.criterionID);
  if (!criterion || scope.proof !== hash(objective) || scope.objectiveVersion !== objective.version ||
      turn.expectedVersion !== version || current.board.id !== turn.boardID || current.board.kind !== "prompt" ||
      current.targetCriterionIDs?.length !== 1 || current.targetCriterionIDs[0] !== criterion.id ||
      settings.mode !== "topic" || settings.sourceIDs.length || lesson.suspended || lesson.detour ||
      current.wrapped || lesson.spokenBoundary || "pendingGoal" in lesson ||
      ordinary.objectiveID !== objective.id || resources && resources.proof !== scope.proof) return;

  const prior = [...(lesson.earlierTasks ?? []), ...(lesson.guide?.earlierPrompts ?? []),
    current.board.instructions, current.prompt.text, ...lesson.history.filter(m => m.role === "tutor").map(m => m.text)];
  // An unsubmitted draft is private. Its presence is sufficient to abstain.
  const available = turn.action === "answer" && !turn.liveAssistance && !sessionIntent(turn.message) &&
    !turn.draft.trim() && !current.draft.trim() && !lesson.suggestion && !lesson.declined.includes(criterion.id) &&
    !turn.work.strokes.length && hash(turn.work) === hash(current.work) &&
    !ordinary.assessments.length && !ordinary.recognition && !ordinary.board && !ordinary.suggestion;
  const canAsk = available && !current.probed && ordinary.move === "probe" &&
    ordinary.probeCriterionID === criterion.id && !ordinary.helpedCriterionIDs.length &&
    !supportBefore(lesson, turn).includes(criterion.id);
  const alreadyTeaching = available && current.probedCriterionID === criterion.id && ordinary.move === "stay" &&
    ordinary.helpedCriterionIDs.length === 1 && ordinary.helpedCriterionIDs[0] === criterion.id;
  const point = { scope, lessonID, version, prompt: current.board.instructions,
    learner: turn.message, ordinary: ordinary.text, canAsk, alreadyTeaching };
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
    const valid = alreadyTeaching ? text.length <= 350 :
      text.length <= 210 && standaloneQuestion(text) && !leadingQuestion(text);
    if (!valid || !freshQuestion(prior, text) ||
        (checkAfterHelp && !freshQuestion([text], checkAfterHelp))) {
      candidate.text = ordinary.text;
      candidate.from = [];
    }
  }
  return { lessonID, version, boardID: turn.boardID, ordinary: ordinary.text, suggestions, checkAfterHelp };
}
