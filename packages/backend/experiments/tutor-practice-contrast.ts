// Offline, recomputed from synthetic Practice rows. No reads, writes or
// text generation. These functions never change a grade or choose a goal.
import { hash } from "../src/core.js";
import type { PracticeState } from "../src/practice-design.js";
import { evidenceFor, helpedFields } from "../src/practice-evidence.js";
import { describeDraft, exactMatches, taskKey, validateAssessment, validateDraft,
  validateExercise, type Solution } from "../src/practice-workspace.js";
import type { TutorLesson } from "../src/tutor-lesson.js";
import type { Attempt } from "../src/tutor-progress.js";
import type { Evidence, EvidenceWindow, TeachingPlan } from "./tutor-teaching-shadow.js";

type Scope = TeachingPlan["scope"];
type Goal = TutorLesson["objective"];
export type PracticeRow = {
  id: string; userId: string; subjectId: string; proof: string; status: string;
  objectiveId: string; objectiveVersion: string; createdAt: Date;
  taskKey: string; version: number; state: PracticeState; solution: Solution; evidence: Attempt[];
};

function practiceExercise(scope: Scope, goal: Goal, row: PracticeRow) {
  const { state, solution } = row;
  const { workspace } = state;
  const criterion = goal.criteria.find(c => c.id === scope.criterionID);
  if (row.userId !== scope.userId || row.subjectId !== scope.subjectId || row.proof !== scope.proof ||
      hash(goal) !== scope.proof || goal.version !== scope.objectiveVersion ||
      row.objectiveId !== goal.id || row.objectiveVersion !== goal.version ||
      state.sourceIDs.length || state.recallID || !row.id || !Number.isFinite(row.createdAt?.getTime()) ||
      !criterion || hash(state.criteria) !== hash([criterion.meaning]) || hash(state.materialIDs) !== hash(goal.materialIDs) ||
      hash(state.sources) !== hash([...new Map(criterion.evidence.map(e => [hash(e), e])).values()]) ||
      !workspace.fields.length || workspace.fields.some(f => f.kind !== "choice" && f.kind !== "number") ||
      solution.rules.some(r => r.key.length !== 1 || r.tolerance || goal.criteria[r.criterion]?.id !== scope.criterionID) ||
      taskKey(workspace) !== row.taskKey) return;
  try { validateExercise(goal, workspace, solution, new Set()); }
  catch { return; }
  // taskKey groups exposures. It omits field labels and option order.
  return hash([workspace, solution.rules.map(r => [r.criterion, r.key])]);
}

// Inspect the submitted parts together. A criterion-level summary can be
// identical for two different entries. No private draft, hint text, free
// response, answer key or model explanation belongs in the projection.
export function practiceParts(scope: Scope, goal: Goal, row: PracticeRow, now: number) {
  const { state, solution } = row;
  const { workspace } = state;
  const [submitted] = state.responses, [check] = submitted?.checks ?? [];
  const exercise = practiceExercise(scope, goal, row);
  if (!exercise || row.status !== "checked" || !Number.isFinite(now) ||
      state.responses.length !== 1 || submitted?.checks.length !== 1 || !check || !submitted.submittedAt ||
      hash(state.draft) !== hash(submitted.draft) ||
      !Number.isSafeInteger(row.version) || !Number.isSafeInteger(submitted.version) ||
      check.findings.some(f => f.result === "unclear")) return;
  const observedAt = Date.parse(submitted.submittedAt), assessed = Date.parse(submitted.assessedAt);
  if (!Number.isFinite(observedAt) || !Number.isFinite(assessed) ||
      observedAt < row.createdAt.getTime() || assessed < observedAt || assessed > now) return;
  // Practice records the number of submissions already made when help
  // was requested. A later explanation cannot have supplied the first answer.
  type Hint = { index: number; fields: number[] };
  const before: Hint[] = [], after: Hint[] = [];
  for (const [index, hint] of state.hints.entries()) {
    if (!hint.helped.length || hint.helped.some(i => !workspace.fields[i])) return;
    const ref = { index, fields: [...hint.helped] };
    if (hint.attempt === 0 && !hint.explanation && !hint.solved && !after.length) before.push(ref);
    else if (hint.attempt === 1 && hint.explanation) after.push(ref);
    else return;
  }
  // With one submission, Practice can only open sources after checking.
  // The checked version follows start, submit and check, plus any saves.
  const openedSourcesAfterCheck = !!state.sourcesOpened;
  if (submitted.version < 3 + before.length ||
      row.version < submitted.version + after.length + Number(openedSourcesAfterCheck)) return;
  try {
    validateDraft(workspace, submitted.draft);
    const atSubmission = { ...state, hints: state.hints.slice(0, before.length) };
    if (hash(submitted.helped) !== hash(helpedFields(atSubmission, solution))) return;
    const matches = exactMatches(workspace, solution, submitted.draft);
    validateAssessment(workspace, submitted.draft, matches, check);
    if (hash(row.evidence) !== hash(evidenceFor(row.id, goal, state, solution))) return;
    const parts = describeDraft(workspace, submitted.draft).map((part, i) => {
      const field = workspace.fields[i]!;
      return { ...part, field: i, unit: field.kind === "number" ? field.unit : "",
        matchesKey: matches[i] === true, markedHelped: submitted.helped.includes(i) };
    });
    return { id: row.id, revision: row.version, checkVersion: submitted.version, observedAt, assessed,
      exercise, parts, before, after, openedSourcesAfterCheck };
  } catch {
    return;
  }
}

// Before any attempt, an author proposes a concrete response under one
// alternative reading of this problem. Use the actual Practice comparison,
// including decimal equivalence and choice order. A collision makes even
// an exact answer uninformative for this particular distinction.
export function prepareFieldCheck(scope: Scope, goal: Goal,
  initial: PracticeRow, field: number, prediction: string) {
  const { state, solution, id } = initial;
  const { workspace, lessonID } = state;
  const exercise = practiceExercise(scope, goal, initial);
  if (!exercise || !Number.isSafeInteger(field) || !workspace.fields[field] ||
      initial.version !== 1 || initial.status !== "working" || initial.evidence.length ||
      state.responses.length || state.hints.length || state.sourcesOpened || state.draft.some(a => a.length)) return;
  const draft = solution.rules.map((r, i) => i === field ? [prediction] : r.key);
  try { validateDraft(workspace, draft); }
  catch { return; }
  const proposed = describeDraft(workspace, draft)[field]!;
  const wouldMatchKey = exactMatches(workspace, solution, draft)[field] === true;
  const binding = hash(scope), created = initial.createdAt.getTime();

  // Pass the currently authorized row on every inspection. Keeping a
  // previous answer or a withdrawn judgment here would defeat correction.
  function inspect(current: Scope, objective: Goal,
    row: PracticeRow | undefined, now: number) {
    if (!row || row.id !== id || row.state.lessonID !== lessonID || row.createdAt?.getTime() !== created ||
        hash(current) !== binding) return;
    const work = practiceParts(current, objective, row, now);
    if (!work || work.exercise !== exercise) return;
    const rules = row.solution.rules.map((r, i) => i === field ? { ...r, key: [prediction] } : r);
    const matches = exactMatches(row.state.workspace, { ...row.solution, rules }, row.state.responses[0]!.draft);
    return { work, entry: work.parts[field]!, matchesPrediction: matches[field] === true };
  }
  return Object.freeze({ id, exercise, field, proposed: Object.freeze(proposed), wouldMatchKey, inspect });
}

type Check = NonNullable<ReturnType<typeof prepareFieldCheck>>;
type FieldRef = { id: string; revision: number; field: number };

// Inspect one possible change on request. The caller supplies the complete
// active series, oldest first, reviewed for the same specific distinction.
// Similar field names cannot establish that relationship. Never add a
// reminder to a lesson, replay a previous error or infer the method used.
// An earlier solution can fit a new question too. Flag that ambiguity
// without assuming a key was shown or treating a binary choice as progress.
export function changedEntry(scope: Scope, goal: Goal, series: readonly Check[],
  active: ReadonlyMap<string, PracticeRow>, { since, now }: Pick<EvidenceWindow, "since" | "now">) {
  const last = series.at(-1);
  if (!last || series.length < 2 || active.size !== series.length || last.wouldMatchKey ||
      !Number.isFinite(since) || since > now) return;
  const latest = active.get(last.id);
  const current = last.inspect(scope, goal, latest, now);
  if (!latest || !current?.entry.matchesKey || current.matchesPrediction || current.work.before.length) return;

  const { workspace } = latest.state;
  const target = workspace.fields[last.field]!;
  const tasks = new Set([latest.taskKey]), lessons = new Set([latest.state.lessonID]);
  // Two tasks can be open at once. The second answer may already be
  // entered before the first is checked, regardless of submission order.
  let until = latest.createdAt.getTime();
  const earlierKeysThatFit: FieldRef[] = [];
  let earlier: FieldRef | undefined;
  for (let i = series.length - 2; i >= 0; i--) {
    const trial = series[i]!, row = active.get(trial.id);
    const prior = trial.inspect(scope, goal, row, now);
    if (!row || !prior || prior.work.observedAt < since || prior.work.assessed >= until || tasks.has(row.taskKey) ||
        (row.state.lessonID && lessons.has(row.state.lessonID))) return;
    until = row.createdAt.getTime();
    tasks.add(row.taskKey);
    lessons.add(row.state.lessonID);
    const field = row.state.workspace.fields[trial.field]!;
    if (field.kind !== target.kind || field.label !== target.label || prior.entry.unit !== current.entry.unit) return;
    const ref = { id: row.id, revision: row.version, field: trial.field };
    const key = row.solution.rules[trial.field]!.key;

    // A repeat may earn the new key merely because the question changed.
    // Compare option text, never positions. Reuse Practice's decimal rules.
    if (field.kind === "choice" && target.kind === "choice") {
      if (hash(field.options.toSorted()) !== hash(target.options.toSorted()) ||
          prior.entry.answer === current.entry.answer) return;
      if (field.options[Number(key[0])] === current.entry.answer) earlierKeysThatFit.push(ref);
    } else {
      const fits = (value: string[]) => exactMatches(workspace, latest.solution,
        latest.solution.rules.map((r, j) => j === last.field ? value : r.key))[last.field];
      if (fits(row.state.responses[0]!.draft[trial.field]!)) return;
      if (fits(key)) earlierKeysThatFit.push(ref);
    }

    // Allow only the first clear counterexample in this series, directly
    // after a checked entry that fit the competing prediction.
    if (!trial.wouldMatchKey && !prior.work.before.length && prior.entry.matchesKey) return;
    if (i === series.length - 2) {
      if (trial.wouldMatchKey || !prior.matchesPrediction || prior.work.before.length) return;
      earlier = ref;
    }
  }
  if (earlier) return { earlier, id: latest.id, revision: latest.version, entry: current.entry, earlierKeysThatFit };
}

// The original selector uses only a literal value from a complete, single
// field, separate from a Tutor lesson. A factual inspection can be broader.
export function priorWork(scope: Scope, goal: Goal, row: PracticeRow, now: number): Evidence | undefined {
  const { state, solution } = row;
  const { workspace } = state;
  const [submitted] = state.responses, [field] = workspace.fields, [rule] = solution.rules;
  if (state.lessonID || !submitted || workspace.fields.length !== 1 || !field || !rule ||
      state.hints.length || state.sourcesOpened || !solution.fullCriteria.includes(rule.criterion)) return;
  const work = practiceParts(scope, goal, row, now);
  const [finding] = row.evidence;
  if (!work || !finding || finding.assisted || !["contradicted", "met"].includes(finding.result) ||
      work.parts[0]!.matchesKey !== (finding.result === "met")) return;
  const decode = (v: string) => field.kind === "choice" ? field.options[Number(v)] :
    (Number.isFinite(Number(v)) && String(Number(v)) === v ? v : undefined);
  const answer = decode(submitted.draft[0]?.[0] ?? ""), key = decode(rule.key[0]!);
  if (!answer || !key) return;
  return { scope, lessonID: row.id, opportunityID: finding.opportunityID, revision: row.version,
    observedAt: work.observedAt, task: workspace.prompt, checked: { exercise: work.exercise, answer, key } };
}
