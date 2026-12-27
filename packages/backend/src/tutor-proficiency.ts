import type { LearningObjective } from "@knowledge/contracts";
import type { Attempt } from "./tutor-progress.js";

// Pilot scheduling threshold. A due check is an opportunity, never evidence
// that a learner has forgotten something. Elapsed time is measured in UTC.
const oneDay = 24 * 60 * 60 * 1000;
export const goalKey = (id: string, version: string) => id + "/" + version;

export function byObjective(history: Attempt[]) {
  return Map.groupBy(history, a => goalKey(a.objectiveID, a.objectiveVersion));
}

export function reference(item?: Attempt) {
  if (!item) return null;
  const { sessionID, version, observedAt, result, origin, assisted, caseKind } = item;
  return { sessionID, version, observedAt, result, origin, assisted, caseKind, hasSample: item.hasSample === true,
    ...(item.originalApplication && { originalApplication: true }),
    ...(item.thinking && { thinking: item.thinking }),
    support: item.assisted ? item.support ?? [] : [] };
}

// One exercise can span saved revisions and several turns. A later
// exercise in the same lesson must get its own decision.
function sameAttempt(a: Attempt, b: Attempt) {
  return a.sessionID === b.sessionID && a.episodeID === b.episodeID &&
    a.appliedToSessionID === b.appliedToSessionID;
}

// Choose the strongest still-valid evidence from this learning opportunity.
// Newer checks on another task and concrete contrary findings take priority.
// A shorter answer or a later explanation from Tutor does not erase success.
export function currentFinding(items: Attempt[]) {
  const first = items.find(a => a.result !== "unclear");
  if (!first) return;
  let best = first;
  for (const item of items) {
    if (item.result === "unclear") continue;
    if (!sameAttempt(first, item)) break;
    if (item.result === "developing") continue;
    if (item.result !== "understood" && item.result !== "met") {
      if (best.result === "developing") best = item;
      break;
    }
    if (best.result === "developing" || best.assisted && !item.assisted) best = item;
    if (!best.assisted) break;
  }
  return best;
}

// Input is newest first, scoped to one objective version. Use this same
// selection for a linked step, the last exercise and the detailed review.
export function currentFindings(items: Attempt[]) {
  return [...Map.groupBy(items, a => a.criterionID).values()].flatMap(group => currentFinding(group) ?? []);
}

// A single conversational sentence can summarize several criteria.
// Never reuse it for a surviving subset, or across different help levels.
export function intactSummary(item: Attempt, active: Attempt[], history: Attempt[]) {
  return item.origin !== "conversation" || history.every(other => other.origin !== "conversation" ||
    other.sessionID !== item.sessionID || other.version !== item.version ||
    other.appliedToSessionID !== item.appliedToSessionID || other.result === "developing" ||
    other.assisted === item.assisted && active.includes(other));
}

export function findingKind(item: Attempt) {
  if (item.result === "met" || item.result === "understood") return item.assisted ? "assisted" : "demonstrated";
  if (item.result === "developing") return "developing";
  if (item.hypothesis?.kind !== "slip" &&
      (item.result === "partial" || item.result === "contradicted" || item.result === "revisit")) return "revisit";
}

// Older sessions may have no task snapshot. They can support a statement
// about one outcome, but cannot prove two different applications.
function distinctCases(items: Attempt[]) {
  const identified = new Set(items.filter(a => a.hasSample).map(a => a.opportunityID));
  return identified.size || Number(items.length > 0);
}

type Next = "resolve" | "retention" | "independent" | "introduce" | "transfer" | "extend";

// Each list is newest first. Keep only the first unaided demonstration of
// each task. A later repeat cannot establish transfer or delayed use.
function freshEvidence(unaided: Attempt[], seen: Map<string, Attempt>, baseline?: Attempt) {
  const distinct = new Map<string, Attempt>();
  for (const item of unaided.toReversed()) {
    if (item.hasSample && !distinct.has(item.opportunityID)) distinct.set(item.opportunityID, item);
  }
  const first = baseline ?? distinct.values().next().value;
  const fresh = [...distinct.values()].filter(item => seen.get(item.opportunityID)?.episodeID === item.episodeID);
  const transfer = fresh.findLast(item => item.caseKind === "transfer");
  const delayed = first && fresh.findLast(item => item.opportunityID !== first.opportunityID &&
    Date.parse(seen.get(item.opportunityID)!.observedAt) - Date.parse(first.observedAt) >= oneDay);
  return { first, transfer, delayed };
}

// Conversation can move the lesson on. It cannot confer a formal mark.
// Only two checked responses can establish formal retention. A later
// conversational demonstration can build on either kind of earlier work.
function criterionState(criterionID: string, history: Attempt[], now: number) {
  const latest = history[0];
  const meaningful = history.filter(a => a.result !== "unclear");
  const last = currentFinding(meaningful);
  const parts: { covered: string; open: string; assisted: boolean; summary: string; version: number; sessionID: string }[] = [];
  if (last?.result === "developing") {
    for (const a of meaningful) {
      if (a.result !== "developing" || !sameAttempt(a, last)) break;
      if (!a.part || parts.some(p => p.covered === a.part?.covered)) continue;
      parts.push({ ...a.part, assisted: a.assisted, summary: a.reason, version: a.version, sessionID: a.sessionID });
    }
  }
  const met = meaningful.filter(a => (a.origin === "submission" || a.origin === "practice") && a.result === "met");
  const unaided = met.filter(a => !a.assisted);
  const helped = met.filter(a => a.assisted);
  const conversational = meaningful.filter(a => a.origin === "conversation" && a.result === "understood");
  const unaidedDiscussion = conversational.filter(a => !a.assisted);
  const allUnaided = meaningful.filter(a => (a.result === "met" || a.result === "understood") && !a.assisted);
  const seen = new Map<string, Attempt>();
  for (const item of meaningful) if (item.hasSample) seen.set(item.opportunityID, item);
  const independent = distinctCases(unaided), supported = distinctCases(helped), discussed = distinctCases(conversational);
  const practice = freshEvidence(allUnaided, seen);
  const formal = freshEvidence(unaided, seen), discussion = freshEvidence(unaidedDiscussion, seen, practice.first);
  const due = !practice.delayed && practice.first && now - Date.parse(practice.first.observedAt) >= oneDay;
  const revisit = !!last && findingKind(last) === "revisit";
  const next: Next = revisit ? "resolve" : parts.length ? "independent"
    : last?.result === "missing" || last?.assisted ? "independent"
    : due ? "retention"
    : !last ? "introduce"
    : !allUnaided.length ? "independent"
    : !practice.transfer || distinctCases(allUnaided) < 2 ? "transfer" : "extend";

  const best = formal.delayed ?? formal.transfer ?? unaided[0] ?? discussion.delayed ?? discussion.transfer ??
    unaidedDiscussion[0] ?? helped[0] ?? conversational[0];
  const comparison = best ?? latest;
  const earlier = comparison && meaningful.find(item => item.hasSample && comparison.hasSample &&
    item.opportunityID !== comparison.opportunityID && item.observedAt < comparison.observedAt &&
    (item.assisted || item.blocking || item.result === "met" || item.result === "understood"));
  return {
    criterionID, opportunities: distinctCases(meaningful), independent, supported, discussed, parts,
    discussedIndependently: distinctCases(unaidedDiscussion), discussedWithHelp: distinctCases(conversational.filter(a => a.assisted)),
    discussedTransfer: Boolean(discussion.transfer), discussedRetention: Boolean(discussion.delayed),
    transfer: Boolean(formal.transfer), retention: Boolean(formal.delayed), revisit, lastObservedAt: latest?.observedAt ?? null,
    // History links retain the actual last turn. Coaching follows the
    // strongest active finding within this opportunity.
    latest: reference(latest), current: reference(last), best: reference(best), earlier: reference(earlier), next,
  };
}

const priority = ["resolve", "retention", "independent", "introduce", "transfer", "extend"];

/** Evidence dimensions are deliberately nonexclusive. A criterion can have
 * a successful earlier demonstration and a more recent unresolved obstacle.
 * The explicit match protects callers passing a whole subject's history. */
export function objectiveState(history: Attempt[], objective: LearningObjective, now = Date.now()) {
  const attempts = history.filter(a => a.objectiveID === objective.id && a.objectiveVersion === objective.version);
  const bySkill = Map.groupBy(attempts, a => a.criterionID);
  const criteria = objective.criteria.map(c => criterionState(c.id, bySkill.get(c.id) ?? [], now));
  const focus = [...criteria].sort((a, b) => priority.indexOf(a.next) - priority.indexOf(b.next) ||
    (a.lastObservedAt ?? "").localeCompare(b.lastObservedAt ?? ""))[0];
  return {
    objectiveID: objective.id, objectiveVersion: objective.version, dimension: objective.dimension,
    total: criteria.length,
    independent: criteria.filter(c => c.independent > 0).length,
    supported: criteria.filter(c => c.supported > 0).length,
    discussed: criteria.filter(c => c.discussed > 0).length,
    developing: criteria.filter(c => c.parts.length > 0).length,
    discussedIndependently: criteria.filter(c => c.discussedIndependently > 0).length,
    discussedWithHelp: criteria.filter(c => c.discussedWithHelp > 0).length,
    discussedTransfer: criteria.filter(c => c.discussedTransfer).length,
    discussedRetention: criteria.filter(c => c.discussedRetention).length,
    consistent: criteria.filter(c => c.independent >= 2).length,
    transferred: criteria.filter(c => c.transfer).length,
    retained: criteria.filter(c => c.retention).length,
    revisit: criteria.filter(c => c.revisit).length,
    lastObservedAt: criteria.flatMap(c => c.lastObservedAt ? [c.lastObservedAt] : []).sort().at(-1) ?? null,
    next: focus?.next ?? "introduce", nextCriterionID: focus?.criterionID ?? null, criteria,
  };
}

export function summaryForGoal(history: Attempt[], objective: LearningObjective, now = Date.now()) {
  const { criteria: _criteria, ...summary } = objectiveState(history, objective, now);
  return summary;
}

export function goalSummaries(history: Attempt[], objectives: LearningObjective[]) {
  const indexed = byObjective(history), now = Date.now();
  return objectives.map(goal => summaryForGoal(indexed.get(goalKey(goal.id, goal.version)) ?? [], goal, now));
}
