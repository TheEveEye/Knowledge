// Offline experiment. Nothing from this file is loaded by the lesson service.
import type { StudyTask } from "@knowledge/contracts";
import { hash } from "../src/core.js";
import type { resourceEdition } from "../src/study-resources.js";
import { applicationQuestions, freshQuestion, preparedQuestion } from "../src/tutor-application.js";
import { solutionHidden } from "../src/tutor-material.js";
import { topicOpening } from "../src/tutor-opening.js";

type Start = Parameters<typeof topicOpening>;
type Edition = ReturnType<typeof resourceEdition>;
type Scope = { userId: string; subjectId: string; revisionId: string };
type Binding = Scope & { proof: string; edition: string; criterionID: string };

// Private content annotations, prepared independently of the learner. Each column
// predicts a concrete response under one possible reading of these particular
// problems. The columns have no meaning outside this set of equivalent openings.
type Case = {
  scenario: string;
  predictions: ReadonlyMap<string, string>;
};
type Alternatives = {
  binding: Binding;
  // Only genuinely interchangeable tasks are annotated. A reviewed application
  // can be a peer, but its role alone does not establish comparable difficulty.
  byTaskVersion: ReadonlyMap<string, Case>;
  // Earlier problems may have been follow-ups outside today's opening pool.
  byExerciseKey: ReadonlyMap<string, Case & { prompt: string; answer: string }>;
};

// A proposed extraction from an active observation. Never send its text, its
// interpretation or an answer key to the next tutor. Ordinal references are
// lesson-local and only meaningful with the original opportunity and revision.
type Link = {
  opportunityID: string; revision: number; moment: number; response: string;
};

// Trusted input would have to come from a complete, currently authorized window
// of work, independent of the observer. No speech or snapshot establishes this
// ordering. Only an explicit learner commitment before help is eligible.
type Opportunity = {
  binding: Binding; lessonID: string; opportunityID: string; revision: number;
  // The exercise key groups similar exposures. Bind the exact wording as well.
  observedAt: number; exerciseKey: string; promptProof: string;
  work: {
    moment: number; response: string; fromLearner: boolean; confirmedTask: boolean;
    commitOrder: number; firstHelpOrder: number | "none" | "unknown";
    referenceVisible: boolean | "unknown";
  } | null;
  link: Link | null;
};

export type OpeningWindow = {
  edition: Edition; alternatives: Alternatives;
  // Authoritative current references, scoped to this criterion and time window.
  // A stale event alone must never reintroduce a deleted or corrected note.
  active: ReadonlyMap<string, number>;
  since: number; now: number; opportunities: readonly Opportunity[];
};

// This trial accepts independently prepared option keys or canonical decimal
// values. It cannot establish equivalence between free-form answers. Decline
// ambiguous encodings (for example 4 and 4.0) instead of counting a contrast.
function usableKey(value: string | undefined) {
  if (!value || value !== value.trim().normalize("NFC")) return false;
  const number = Number(value);
  return Number.isNaN(number) || Number.isFinite(number) && String(number) === value;
}

function comparable(item: Case, columns: string[]) {
  return item.predictions.size === columns.length &&
    columns.every(k => usableKey(item.predictions.get(k)));
}

function committedResponse(event: Opportunity) {
  const { work, link } = event;
  if (!work?.fromLearner || !work.confirmedTask || work.referenceVisible !== false ||
      !Number.isSafeInteger(work.moment) || work.moment <= 0 ||
      !Number.isSafeInteger(work.commitOrder) || work.commitOrder <= 0) return;
  const help = work.firstHelpOrder;
  if (help !== "none" && (help === "unknown" || !Number.isSafeInteger(help) || help <= work.commitOrder)) return;
  if (link?.opportunityID === event.opportunityID && link.revision === event.revision &&
      link.moment === work.moment && link.response === work.response && usableKey(work.response)) return work.response;
}

// The ordinary lesson chooses the goal, skill, representation and level. The
// experiment can only exchange one short, unassessed opening for a peer.
export function observationOpening(start: Start, scope: Scope, window: OpeningWindow | null) {
  const ordinary = topicOpening(...start);
  const [context, goal, last, , topic, worked = [], opened = [], material, curves] = start;
  const [criterionID] = ordinary.targetCriterionIDs;
  const state = context.proficiency;
  if (!window || !criterionID || ordinary.targetCriterionIDs.length !== 1 ||
      ordinary.board?.kind !== "prompt" || ordinary.supplemental || context.restricted ||
      context.action !== "start" || context.mode !== "topic" || context.question || context.message || context.followUp ||
      context.practice !== "adaptive" || context.detour || context.gap || context.gapCriterionID || context.guidedTopic ||
      !state || state.objectiveID !== goal.id || state.objectiveVersion !== goal.version ||
      state.next !== "introduce" || state.nextCriterionID !== criterionID ||
      state.criteria.some(c => c.criterionID === criterionID && c.latest) ||
      context.previousEvidence.some(e => e.objectiveID === goal.id && e.criterionID === criterionID)) return ordinary;

  const { edition, alternatives, since, now, active } = window;
  const { resource } = edition;
  const binding: Binding = { ...scope, proof: hash(goal), edition: resource.version, criterionID };
  const scopeKey = hash(binding);
  if (edition.userId !== scope.userId || edition.subjectId !== scope.subjectId ||
      edition.revisionId !== scope.revisionId || edition.proof !== binding.proof ||
      (context.scope === "required" && resource.requirement?.scope === "optional") ||
      resource.objectiveID !== goal.id || resource.objectiveVersion !== goal.version ||
      hash(alternatives.binding) !== scopeKey || !Number.isFinite(since) ||
      !Number.isFinite(now) || since > now) return ordinary;

  const index = goal.criteria.findIndex(c => c.id === criterionID);
  if (index < 0) return ordinary;
  const application = applicationQuestions(goal, goal.criteria[index]!, material, topic)?.application;
  const tasks = resource.tasks.filter(t =>
    (t.role === "opening" || t.role === "application" && t.prompt === application) &&
    t.representations.length === 1 && t.representations[0] === "prompt" &&
    t.criterionIDs.length === 1 && t.criterionIDs[0] === criterionID);
  function annotated(task: StudyTask) {
    const item = alternatives.byTaskVersion.get(task.version);
    const key = edition.solutions[task.version];
    const answer = key && typeof key === "object" && !Array.isArray(key) && key.answer;
    if (item?.scenario && typeof answer === "string" && usableKey(answer)) return { ...item, answer };
  }
  const matches = tasks.filter(t => t.prompt === ordinary.text);
  const base = matches.length === 1 && annotated(matches[0]!);
  if (!base || new Set(tasks.map(t => t.prompt)).size !== tasks.length) return ordinary;

  // Count reconnects and repeated reviews once. A disagreement on an active
  // revision, even if inconvenient to the proposal, invalidates the shortcut.
  const seen = new Map<string, string>(), lessons = new Set<string>(), cases = new Set<string>();
  const prior = [...worked, ...opened, ...(context.earlierTasks ?? []), ...(last ? [last] : [])];
  const columns = [...base.predictions.keys()];
  if (columns.length < 2 || !comparable(base, columns)) return ordinary;
  let possible = columns;
  for (const event of window.opportunities) {
    if (hash(event.binding) !== scopeKey || event.observedAt < since ||
        active.get(event.opportunityID) !== event.revision) continue;
    if (!Number.isFinite(event.observedAt) || event.observedAt > now ||
        !event.lessonID || !event.opportunityID || !Number.isSafeInteger(event.revision) || event.revision < 1) return ordinary;
    const existing = seen.get(event.opportunityID), fingerprint = hash(event);
    if (existing && existing !== fingerprint) return ordinary;
    if (existing) continue;
    seen.set(event.opportunityID, fingerprint);
    const response = committedResponse(event);
    const item = alternatives.byExerciseKey.get(event.exerciseKey);
    if (!item?.scenario || !item.prompt.trim() || hash(item.prompt) !== event.promptProof || !usableKey(item.answer) ||
        !comparable(item, columns) || !response || response === item.answer) return ordinary;
    possible = possible.filter(k => item.predictions.get(k) === response);
    if (possible.length < 2) return ordinary;
    lessons.add(event.lessonID);
    cases.add(item.scenario);
    prior.push(item.prompt);
  }
  if (seen.size !== active.size || lessons.size < 2 || cases.size < 2) return ordinary;

  // Require a genuine improvement. A correct answer must also differ from each
  // predicted response. A right answer by coincidence would leave us guessing.
  function separates(item: Case & { answer: string }) {
    const responses = possible.map(k => item.predictions.get(k));
    return new Set([item.answer, ...responses]).size === possible.length + 1;
  }
  if (separates(base)) return ordinary;
  // After help the learner may want to try the same skill independently.
  // A displaced opening is not automatically usable as that follow-up.
  const followUp = (prompt: string) =>
    preparedQuestion(goal, goal.criteria[index]!, material, [...prior, prompt], false, topic);
  const reserved = followUp(ordinary.text);
  for (const task of tasks) {
    const item = annotated(task);
    if (!item || cases.has(item.scenario) || !comparable(item, columns) || !separates(item) ||
        !solutionHidden(item.answer, topic ?? "", goal.title, material?.outcome ?? "", task.prompt) ||
        !freshQuestion(prior, task.prompt) || (reserved && !followUp(task.prompt))) continue;
    const reply = topicOpening(context, goal, last, {
      kind: "prompt", prompt: task.prompt, labels: [], points: [], criterionIndices: [index],
    }, topic, worked, opened, material, curves);
    if (reply.text === task.prompt && reply.board?.kind === "prompt" &&
        reply.board.instructions === task.prompt && reply.targetCriterionIDs.length === 1 &&
        reply.targetCriterionIDs[0] === criterionID && !reply.supplemental) {
      // The refresh slot preserves the planner's validation, but an added
      // example still needs its original attribution.
      return task.role === "application" ? { ...reply, supplemental: true } : reply;
    }
  }
  return ordinary;
}
