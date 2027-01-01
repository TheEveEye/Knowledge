import { and, eq, inArray, sql } from "drizzle-orm";
import type { LearningObjective } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import type { Transaction } from "./database.js";
import { entities, tutorLiveReviews, tutorSessions, tutorTurns } from "./schema.js";
import { tutorCatalog } from "./tutor-catalog.js";
import { learnerSummary, localizedAssessment, reviewLanguage } from "./tutor-language.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { attempts, type Attempt } from "./tutor-progress.js";
import { currentFindings, findingKind, intactSummary } from "./tutor-proficiency.js";

type Session = Pick<typeof tutorSessions.$inferSelect, "id" | "userId" | "subjectId"> & { finished?: boolean };
type Step = { id: string; next: string; topicID: string | null; title: string; pending: number; goal: LearningObjective | null;
  helped: string[] | null; topic: string | null; skipped: boolean };
export type RelatedGoal = { sessionID: string; topic: string; objective: LearningObjective; helped: string[] };
type Earlier = {
  sessionID: string; objectiveTitle: string; pending: number;
  demonstrated: number; assisted: number; revisit: number; developing: number;
};
export type GuidedRecap = Partial<Record<"demonstrated" | "assisted" | "revisit", { topic: string; detail: string }>>;
export type GoalRecap = { sessionID: string; topic: string; objective: string;
  kind: keyof GuidedRecap | "developing" | "pending" | "unassessed" | "skipped" | "unavailable";
  detail?: string; total?: number; singleTask?: boolean; evidence?: ReturnType<typeof reviewEvidence> };
type Summary = { title: string; steps: number; earlier: Earlier[]; recap?: GuidedRecap; currentTopic?: string;
  approved?: RelatedGoal[]; goals?: GoalRecap[] };
type Finding = { category: keyof GuidedRecap; reason: string; skill: string };

// Return only references. The original, owner-scoped work viewer supplies the evidence.
function reviewEvidence(items: Attempt[]) {
  return currentFindings(items).map(item => ({ sessionID: item.sessionID, version: item.version,
    criterionID: item.criterionID, kind: findingKind(item) ?? "unassessed", assisted: item.assisted }));
}

export function reviewedGoal(goal: LearningObjective, items: Attempt[]): Pick<GoalRecap, "kind" | "evidence" | "total" | "singleTask"> {
  const relevant = items.filter(e => goal.criteria.some(c => c.id === e.criterionID));
  const evidence = reviewEvidence(relevant);
  // Keep the earlier success in history. If later work exposes an open
  // part on that same task, represent that narrower finding in the recap.
  for (const item of evidence) {
    if (item.kind !== "demonstrated" && item.kind !== "assisted") continue;
    const latest = relevant.find(a => a.criterionID === item.criterionID && a.result !== "unclear");
    if (latest?.part && latest.sessionID === item.sessionID && latest.version > item.version) {
      item.kind = "developing";
      item.version = latest.version;
      item.assisted = latest.assisted;
    }
  }
  const kinds = new Set(evidence.map(e => e.kind));
  const complete = evidence.length === goal.criteria.length && !kinds.has("unassessed");
  const kind = kinds.has("revisit") ? "revisit" :
    kinds.has("developing") || !complete && (kinds.has("demonstrated") || kinds.has("assisted")) ? "developing" :
    kinds.has("assisted") ? "assisted" : kinds.has("demonstrated") ? "demonstrated" : "unassessed";
  const successes = relevant.filter(a => !a.assisted && (a.result === "met" || a.result === "understood"));
  const singleTask = kind === "demonstrated" && successes.every(a => a.opportunityID !== "unknown") &&
    new Set(successes.map(a => a.opportunityID)).size === 1;
  return { kind, evidence, total: goal.criteria.length, ...(singleTask && { singleTask }) };
}

async function approvedSteps(tx: Transaction, row: Session, lesson: TutorLesson, steps: Step[]) {
  const { conceptID, sourceIDs } = lesson.settings;
  const approved = new Set<Step>();
  // Verify the full proof under each step's original scope, including
  // earlier topics the learner chose to leave during this visit.
  for (const [topicID, group] of Map.groupBy(steps, s => s.topicID)) {
    const objectiveIDs = new Set(group.flatMap(s => s.goal ? [s.goal.id] : []));
    if (!objectiveIDs.size) continue;
    const { objectives } = await tutorCatalog(tx, row.userId, row.subjectId,
      { topicID, conceptID, sourceIDs, objectiveIDs, query: "" }, "catalog").catch(error => {
      if (error instanceof DomainError && error.code === "NOT_FOUND") return { objectives: [] };
      throw error;
    });
    const proofs = new Set(objectives.map(hash));
    for (const step of group) if (step.goal && proofs.has(hash(step.goal))) approved.add(step);
  }
  return steps.flatMap(step => step.goal && approved.has(step) && !step.skipped ?
    [{ sessionID: step.id, topic: step.topic || step.title, objective: step.goal, helped: step.helped ?? [] }] : []);
}

function earlierRecap(lesson: TutorLesson,
  steps: { goal: LearningObjective; findings: Finding[] }[], labels: Map<string, string>): GuidedRecap | undefined {
  const language = reviewLanguage(lesson);
  // General language fallbacks belong on individual checks. They don't
  // identify which earlier idea the learner actually used.
  const generic = new Set(["met", "partial", "contradicted"].map(result =>
    localizedAssessment({ criterionID: "", result, reason: "", alternative: "" }, lesson.objective, language).reason));
  const recap: GuidedRecap = {};
  for (const { goal, findings } of steps) {
    for (const { category, reason, skill } of findings) {
      // Anchor the takeaway in the first demonstrated idea. For an open
      // point or supported result, prefer a more recent step.
      if ((category === "demonstrated" && recap.demonstrated) || !goal.criteria.some(c => c.id === skill)) continue;
      const line = reason.trim().replace(/\s+/gu, " ");
      const detail = language === "en" ? learnerSummary(line) : line;
      if (!line || line.length > 240 || /[“”"«»<>@?？؟\u0000-\u001f]|https?:\/\/|(?:^|\s)['‘].+['’](?:[\s,.!]|$)/iu.test(line) ||
          line === goal.title || generic.has(line) || Object.values(recap).some(item => item.detail === detail)) continue;
      if (language && reviewLanguage({ objective: goal, answer: line }) !== language) continue;
      recap[category] = { topic: labels.get(goal.conceptID) || goal.title, detail };
    }
  }
  return Object.keys(recap).length ? recap : undefined;
}

// A shared title or a root ID alone cannot join two lessons. Follow the
// actual committed handoff and require the successor to agree on its scope.
const root = sql`coalesce(${tutorSessions.state}->>'liveRoot', ${tutorSessions.id}::text)`;
const handoff = sql`
  from ${tutorTurns} link
  join ${tutorSessions} successor on successor.user_id = link.user_id and successor.subject_id = link.subject_id
    and successor.id = case when link.payload->>'nextSessionID' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then (link.payload->>'nextSessionID')::uuid end
  where ${tutorSessions.finished} and link.action = 'finish'
    and link.user_id = ${tutorSessions.userId} and link.subject_id = ${tutorSessions.subjectId}
    and link.session_id = ${tutorSessions.id} and link.version <= ${tutorSessions.version}
    and link.objective_id = ${tutorSessions.objectiveId} and link.objective_version = ${tutorSessions.objectiveVersion}
    and successor.state->>'liveRoot' = ${root}
    and successor.state#>>'{settings,mode}' = 'topic' and ${tutorSessions.state}#>>'{settings,mode}' = 'topic'
    and successor.state#>'{settings,sourceIDs}' = ${tutorSessions.state}#>'{settings,sourceIDs}'
    and (successor.state#>'{guide,topicID}' = ${tutorSessions.state}#>'{guide,topicID}'
      or (link.payload->>'move' = 'advance'
        and link.payload->>'acceptedTopicID' = ${tutorSessions.state}#>>'{courseInvitation,topicID}'
        and successor.state#>>'{guide,topicID}' = link.payload->>'acceptedTopicID'
        and successor.objective_id = ${tutorSessions.state}#>>'{courseInvitation,offer,objectiveID}'
        and successor.objective_version = ${tutorSessions.state}#>>'{courseInvitation,offer,objectiveVersion}'))
    and successor.state#>'{guide,seedConceptID}' = ${tutorSessions.state}#>'{guide,seedConceptID}'
    and (successor.state#>>'{guide,steps}')::int = (${tutorSessions.state}#>>'{guide,steps}')::int + 1`;

// A missing successor must never make the only reachable recap disappear.
export const recentGuidedLesson = sql<boolean>`not exists (select 1 ${handoff})`;

async function linkedSteps(tx: Transaction, row: Session, lesson: TutorLesson, withGoals: boolean): Promise<Step[]> {
  const { guide } = lesson;
  if (!guide || !lesson.liveRoot || guide.steps <= 1) return [];

  // Follow links from the root to this particular step. A later challenge
  // can change updatedAt on an old step without changing the order.
  const links = await tx.execute<Step>(sql`
    select ${tutorSessions.id} as id, edge.next, ${tutorSessions.state}#>>'{objective,title}' as title,
      ${tutorSessions.state}#>>'{guide,topicID}' as "topicID",
      edge.skipped, ${withGoals ? sql`${tutorSessions.state}#>'{current,assistedCriterionIDs}'` : sql`null`} as helped,
      coalesce(${tutorSessions.state}#>>'{guide,currentTopic}', ${tutorSessions.state}#>>'{guide,startTopic}') as topic,
      ${withGoals ? sql`case when ${tutorSessions.state}#>>'{objective,id}' = ${tutorSessions.objectiveId}
        and ${tutorSessions.state}#>>'{objective,version}' = ${tutorSessions.objectiveVersion}
        then ${tutorSessions.state}->'objective' end` : sql`null`} as goal,
      ${row.finished ? sql`(select count(*)::int from ${tutorLiveReviews} pending
       where pending.user_id = ${tutorSessions.userId} and pending.subject_id = ${tutorSessions.subjectId}
         and pending.session_id = ${tutorSessions.id} and pending.status in ('queued','running'))` : sql`0`} as pending
    from ${tutorSessions}
    cross join lateral (select successor.id as next, link.payload->>'move' is not distinct from 'skip' as skipped ${handoff}) edge
    where ${tutorSessions.userId} = ${row.userId} and ${tutorSessions.subjectId} = ${row.subjectId}
      and ${root} = ${lesson.liveRoot} and (${tutorSessions.state}#>>'{guide,steps}')::int < ${guide.steps}
    limit ${guide.steps}`);
  const byID = new Map(links.rows.map(link => [link.id, link]));
  if (byID.size !== links.rows.length || byID.size !== guide.steps - 1) return [];
  const steps: Step[] = [];
  let id = lesson.liveRoot;
  while (id !== row.id) {
    const step = byID.get(id);
    if (!step) return [];
    byID.delete(id);
    steps.push(step);
    id = step.next;
  }
  return byID.size ? [] : steps;
}

// An earlier idea in the plan is not a rubric. Only approved goals on
// the actual chain of completed handoffs may receive new evidence.
export async function relatedGoals(tx: Transaction, row: Session, lesson: TutorLesson): Promise<RelatedGoal[]> {
  const ids = lesson.guide?.discussedSteps?.slice(-3);
  if (!ids?.length || lesson.settings.mode !== "topic" || lesson.settings.sourceIDs.length) return [];
  const steps = await linkedSteps(tx, row, lesson, true);
  return approvedSteps(tx, row, lesson, steps.filter(s => ids.includes(s.id) && s.goal?.id !== lesson.objective.id));
}

export async function guidedSessionSummary(tx: Transaction, row: Session, lesson: TutorLesson,
  includeRecap = false): Promise<Summary | null> {
  const { guide } = lesson;
  if (!guide) return null;
  const steps = await linkedSteps(tx, row, lesson, includeRecap);
  const earlier: Earlier[] = steps.map(s => ({ sessionID: s.id, objectiveTitle: s.title,
    pending: s.pending, demonstrated: 0, assisted: 0, revisit: 0, developing: 0 }));
  const summary: Summary = { title: guide.title, steps: guide.steps, earlier };
  if (!earlier.length) return summary;
  // Practice uses approved objectives even when a background review is
  // pending. Only the finished recap waits for those findings.
  const approved = includeRecap ? await approvedSteps(tx, row, lesson, steps.slice(-24)) : [];
  if (includeRecap) summary.approved = approved;
  const goals = new Map(approved.map(s => [s.sessionID, s.objective]));
  // A handoff closes an individual step. Wait for the end of the whole
  // lesson before including voice findings in its linked recap.
  const history = await attempts(tx, row.userId, { subjectID: row.subjectId, sourceIDs: lesson.settings.sourceIDs,
    ...(row.finished && { voiceReviews: "recap" as const }),
    linked: { earlier: earlier.map(s => s.sessionID), current: row.id,
      ...(includeRecap && { goals: approved.map(s => s.objective) }) } });
  const grouped = Map.groupBy(history, a => a.appliedToSessionID ?? a.sessionID);
  const candidates: { goal: LearningObjective; findings: Finding[] }[] = [];
  for (const step of earlier) {
    const goal = goals.get(step.sessionID);
    if (includeRecap && (!goal || step.pending)) continue;
    const items = grouped.get(step.sessionID) ?? [];
    const findings: Finding[] = [];
    const active = currentFindings(items);
    for (const item of active) {
      const category = findingKind(item);
      if (!category || goal && !goal.criteria.some(c => c.id === item.criterionID)) continue;
      step[category]++;
      if (!goal || category === "developing" || !item.reason || !intactSummary(item, active, items)) continue;
      findings.push({ category, reason: item.reason, skill: item.criterionID });
    }
    if (goal && findings.length) candidates.push({ goal, findings });
  }
  if (includeRecap) {
    const ids = [...new Set([lesson.objective.conceptID, ...approved.map(item => item.objective.conceptID)])];
    const records = await tx.select({ id: entities.id, name: sql<string>`${entities.record}#>>'{fields,name}'` })
      .from(entities).where(and(eq(entities.userId, row.userId), eq(entities.subjectId, row.subjectId),
        inArray(entities.id, ids), eq(entities.kind, "concept"), sql`${entities.record}->>'isRetired' = 'false'`));
    const labels = new Map(records.map(item => [item.id, item.name?.trim().replace(/\s+/gu, " ").slice(0, 100).toWellFormed()]));
    summary.currentTopic = labels.get(lesson.objective.conceptID) || lesson.objective.title;
    const recap = earlierRecap(lesson, candidates, labels);
    if (recap) summary.recap = recap;
    // Keep an entry even when no assessment survived. Recheck proof,
    // exclusions and pending work on each read. A visit is not a pass.
    summary.goals = earlier.map((step, index): GoalRecap => {
      const goal = goals.get(step.sessionID);
      const topic = goal && labels.get(goal.conceptID) || steps[index]?.topic || step.objectiveTitle;
      const base = { sessionID: step.sessionID, topic, objective: step.objectiveTitle };
      if (steps[index]?.skipped) return { ...base, kind: "skipped" };
      if (step.pending) return { ...base, kind: "pending" };
      if (!goal) return { ...base, kind: "unavailable" };
      const status = reviewedGoal(goal, grouped.get(step.sessionID) ?? []);
      const findings = candidates.find(c => c.goal === goal)?.findings ?? [];
      const notes = earlierRecap(lesson, [{ goal, findings }], labels);
      const detail = (status.kind === "revisit" && notes?.revisit?.detail) ||
        notes?.demonstrated?.detail || notes?.assisted?.detail || notes?.revisit?.detail;
      return { ...base, ...status, ...(detail && { detail }) };
    });
  }
  return summary;
}
