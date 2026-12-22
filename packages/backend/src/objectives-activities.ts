import { z } from "zod";
import type { AISelection, LearningObjective, ObjectiveActivity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash } from "./core.js";
import { activityCheck, activityCheckInstructions, activityInstructions, checkedActivity,
  objectiveText, generatedActivity, usableActivity } from "./objectives-design.js";
import { structured } from "./structured.js";
import { materialInstructions, materialReviewInstructions, readTutorMaterial, reviewedTeaching,
  teachingCheck, teachingDraft, type TutorMaterial } from "./tutor-material.js";

const scope = "Use each approved goal’s own criterion indices and quotations. Only visibleTopic is shown. The title is private.\n";
const plan = scope + activityInstructions + materialInstructions;

const review = scope + `
Return activityCheck null without an opening. Mark supported only for faithful claims, qualifications
and comparisons. A hypothetical setting may illustrate a supported idea. Mark clear only for a task
answerable on the actual board after hearing it once. Mark aligned only if a short response or action
demonstrates the indicated criterion without extra knowledge, hidden categories or exact phrasing.`
  + activityCheckInstructions + materialReviewInstructions;
const draft = z.strictObject({ openingActivity: generatedActivity.nullable(), teaching: teachingDraft });
const verdict = z.strictObject({
  activityCheck: activityCheck.extend({ supported: z.boolean(), clear: z.boolean(), aligned: z.boolean() }).nullable(),
  teachingCheck: teachingCheck.nullable(),
});
export type PreparedActivity = { opening?: ObjectiveActivity; teaching?: TutorMaterial };

// Send whole quotations only, starting with the citations shown at launch.
// Keep original indices even if a large criterion won't fit. Reserve space
// in the 48 KB batch for the exercise and the structured response checks.
function material(goal: LearningObjective, visibleTopic: string) {
  const criteria: { index: number; meaning: string; quotes: string[] }[] = [];
  const data = { title: goal.title, visibleTopic, dimension: goal.dimension, criteria };
  for (const [index, criterion] of goal.criteria.entries()) {
    const quote = criterion.evidence[0]?.quote;
    if (!quote?.trim()) continue;
    criteria.push({ index, meaning: criterion.meaning, quotes: [quote] });
    if (Buffer.byteLength(JSON.stringify(data)) > 5_000) criteria.pop();
  }
  for (const { index, quotes } of criteria) {
    for (const { quote } of goal.criteria[index]!.evidence.slice(1)) {
      if (quotes.includes(quote)) continue;
      quotes.push(quote);
      if (Buffer.byteLength(JSON.stringify(data)) > 5_000) { quotes.pop(); break; }
    }
  }
  return data;
}

function standalone(task: ObjectiveActivity, goal: LearningObjective, data: ReturnType<typeof material>) {
  if (!usableActivity(task, goal.criteria, data.visibleTopic, goal)) return false;
  if (!task.criterionIndices.every(i => data.criteria.some(c => c.index === i))) return false;
  if (task.cases?.some(example => !data.criteria.some(c => c.index === example.criterionIndex))) return false;
  if (task.kind === "passage") {
    const quotes = data.criteria.filter(c => task.criterionIndices.includes(c.index)).flatMap(c => c.quotes).map(objectiveText);
    if (!task.labels.every(label => quotes.some(quote => quote.includes(objectiveText(label))))) return false;
  }
  return true;
}

/** Refresh exercises and explanations independently of objective identity and
 * learner history. A rejected exercise need not discard good teaching choices. */
export async function prepareActivities(ai: AIService, userID: string, selection: AISelection,
  goals: LearningObjective[], signal: AbortSignal, current: () => Promise<boolean>,
  labels?: ReadonlyMap<string, string>): Promise<Map<string, PreparedActivity>> {
  const accepted = new Map<string, PreparedActivity>();
  signal.throwIfAborted();
  if (goals.length > 6) return accepted;
  const items = goals.map((goal, i) => ({ key: "g" + i, goal, data: material(goal, labels?.get(goal.conceptID) ?? "") }))
    .filter(i => i.data.criteria.length);
  if (!items.length) return accepted;
  try {
    const proposals = await structured(ai, userID, selection, "objectives_plan", plan,
      { groups: Object.fromEntries(items.map(i => [i.key, i.data])) },
      z.strictObject(Object.fromEntries(items.map(i => [i.key, draft]))), signal, true, 2);
    const candidates = items.flatMap(({ key, goal, data }) => {
      const proposal = proposals[key];
      if (!proposal) return [];
      const task = proposal.openingActivity;
      const choices = readTutorMaterial(proposal.teaching, goal);
      const input = { ...data, openingActivity: task && standalone(task, goal, data) ? task : null,
        teaching: choices && data.criteria.some(c => c.index === choices.criterionIndices[0]) ? choices : null };
      // Keep all original quotations and leave room for the group keys.
      if (input.openingActivity && Buffer.byteLength(JSON.stringify({ ...data, task })) > 7_000) input.openingActivity = null;
      if (Buffer.byteLength(JSON.stringify(input)) > 7_800) input.teaching = null;
      return input.openingActivity || input.teaching ? [{ key, goal, input }] : [];
    });
    signal.throwIfAborted();
    if (!candidates.length || !await current()) return accepted;
    const decisions = await structured(ai, userID, selection, "objectives_verify", review,
      { groups: Object.fromEntries(candidates.map(i => [i.key, i.input])) },
      z.strictObject(Object.fromEntries(candidates.map(i => [i.key, verdict]))), signal, true, 2);
    for (const { key, goal, input } of candidates) {
      const result = decisions[key];
      if (!result) continue;
      const check = result.activityCheck, prepared: PreparedActivity = {};
      if (input.openingActivity && check?.supported && check.clear && check.aligned &&
          checkedActivity(input.openingActivity, check, input.visibleTopic)) prepared.opening = input.openingActivity;
      const choices = reviewedTeaching(input.teaching, result.teachingCheck, goal, input.visibleTopic,
        prepared.opening?.prompt ?? goal.openingActivity?.prompt, prepared.opening ? check?.answer : undefined);
      if (choices) prepared.teaching = choices;
      if (prepared.opening || prepared.teaching) accepted.set(hash(goal), prepared);
    }
  } catch (error) {
    signal.throwIfAborted();
    // A malformed optional batch leaves all existing openings untouched.
    if (!(error instanceof DomainError) || error.code !== "INVALID_AI_RESPONSE") throw error;
  }
  return accepted;
}
