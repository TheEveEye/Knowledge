import { and, eq, inArray, sql } from "drizzle-orm";
import type { JSONObject, LearningObjective } from "@knowledge/contracts";
import { DomainError, hash, jsonArray, normalizeName, ownedSubject, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { currentCourseGoal } from "./course.js";
import { objectiveCatalog } from "./objectives.js";
import { objectiveInputs, objectiveText, visibleObjectives, type ObjectiveHistory } from "./objectives-design.js";
import { objectiveMaterial, objectiveTopicConcepts } from "./objectives-worker.js";
import { entities, sources } from "./schema.js";
import type { planGoals } from "./tutor-progress.js";

interface TutorScope {
  topicID: string | null;
  conceptID: string | null;
  sourceIDs: string[];
  query: string;
  objectiveID?: string | null;
  // An internal guided session can exclude exercises already offered in
  // the same run. Never accept this list as part of the public query.
  visited?: ReadonlySet<string>;
  visitedConcepts?: ReadonlySet<string>;
  following?: LearningObjective;
  objectiveIDs?: ReadonlySet<string>;
}

const operations = new Map<string, string>();
for (const action of ["define", "describe", "explain", "state", "compare", "relate", "use", "outline", "name",
  "list", "place", "select", "solve", "connect", "identify", "predict", "estimate", "illustrate", "compute",
  "calculate", "recognize", "rank", "show", "interpret", "evaluate", "summarize", "summarise", "analyze",
  "analyse", "determine", "demonstrate", "give", "provide", "discuss", "distinguish", "contrast", "classify",
  "justify", "apply", "specify", "qualify", "verify", "study"]) {
  const thirdPerson = action.endsWith("y") ? action.slice(0, -1) + "ies" : action + (/(?:s|sh)$/u.test(action) ? "es" : "s");
  operations.set(action, action);
  operations.set(thirdPerson, action);
}

// A trail identifies the actual exercise, independently of the import that
// produced it. Some extractions describe the same criterion as an imperative
// and others use a third-person verb. Keep the operation, concept, dimension,
// quantities, negations and every other part of the task distinct.
function taskWording(value: string) {
  const phrase = objectiveText(value).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
  return phrase.replace(/^[a-z]+(?= )/iu, verb => operations.get(verb.toLowerCase()) ?? verb);
}

function priorTopicStep(goal: LearningObjective) {
  const normalize = (s: string) => objectiveText(s).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
  return hash([goal.conceptID, goal.dimension, normalize(goal.title), goal.criteria.map(c => normalize(c.meaning)).sort()]);
}

export function topicStep(goal: LearningObjective) {
  return hash([goal.conceptID, goal.dimension, taskWording(goal.title), goal.criteria.map(c => taskWording(c.meaning)).sort()]);
}

function relevance(query: string) {
  const words = (value: string) => normalizeName(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...new Set(words(query))].slice(0, 40);
  return (value: string) => {
    if (!terms.length) return 0;
    const found = new Set(words(value));
    return terms.reduce((sum, term) => sum + (found.has(term) ? Math.min(8, term.length) : 0), 0);
  };
}

type Order = ReturnType<typeof planGoals>;
type Candidate = { goal: LearningObjective; rank: number } & ReturnType<Order>;

/** When the learner continues a broad topic, prefer a useful connection
 * to what they just did. A shared folder or link is never mastery or
 * proof of a prerequisite. It only breaks ties between eligible goals. */
async function relatedConcepts(tx: Transaction, userID: string, subjectID: string, goal: LearningObjective) {
  const rows = await tx.select({ kind: entities.kind,
    topic: sql<string>`${entities.record}->'fields'->>'topicID'`,
    concept: sql<string>`${entities.record}->'fields'->>'conceptID'`,
    from: sql<string>`${entities.record}->'fields'->>'fromConceptID'`,
    to: sql<string>`${entities.record}->'fields'->>'toConceptID'`,
  }).from(entities).where(and(eq(entities.userId, userID), eq(entities.subjectId, subjectID),
    inArray(entities.kind, ["placement", "connection"]), sql`${entities.record}->>'isRetired' = 'false'`,
    sql`coalesce(${entities.record}->'fields'->>'reviewNote', '') = ''`));
  const adjacent = new Map<string, number>();
  const folders = new Set(rows.filter(r => r.kind === "placement" && r.concept === goal.conceptID).map(r => r.topic));
  for (const r of rows) {
    if (r.kind === "placement" && r.topic && folders.has(r.topic) && r.concept) adjacent.set(r.concept, 1);
  }
  for (const r of rows) {
    if (r.kind !== "connection") continue;
    if (r.from === goal.conceptID) adjacent.set(r.to, 2);
    if (r.to === goal.conceptID) adjacent.set(r.from, 2);
  }
  for (const id of goal.conceptIDs) adjacent.set(id, 3);
  adjacent.set(goal.conceptID, 4);
  return adjacent;
}

/** Recheck just the selected objective on a live turn. At launch use learner
 * evidence to break relevance ties before taking the bounded shortlist.
 * The catalog also verifies the goals behind explicit gap suggestions. */
export async function tutorCatalog(db: Database | Transaction, userID: string, subjectID: string, scope: TutorScope,
  mode: "catalog" | "start" | "selected", order?: Order): Promise<{ revisionID: string; objectives: LearningObjective[]; pendingConceptIDs: string[]; missingSources?: boolean }> {
  const read = async (tx: Transaction) => {
    const subject = await ownedSubject(tx, userID, subjectID);
    const objectives: LearningObjective[] = [], pendingConceptIDs: string[] = [];
    const result = { revisionID: subject.revisionId, objectives, pendingConceptIDs };
    if (scope.objectiveIDs?.size === 0) return result;
    const members = scope.topicID
      ? requireValue(await objectiveTopicConcepts(tx, userID, subjectID, scope.topicID), "This topic is unavailable.") : null;
    if (scope.conceptID) {
      const [concept] = await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.userId, userID),
        eq(entities.subjectId, subjectID), eq(entities.id, scope.conceptID), eq(entities.kind, "concept"),
        sql`${entities.record}->>'isRetired' = 'false'`));
      if (!concept || (members && !members.has(concept.id))) throw new DomainError("NOT_FOUND", "This concept is unavailable.", 404);
    }
    const selected = new Set(scope.sourceIDs);
    const ready = await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, userID),
      eq(sources.subjectId, subjectID), eq(sources.status, "ready"), eq(sources.archived, false),
      selected.size ? inArray(sources.id, [...selected]) : undefined));
    if (selected.size && ready.length !== selected.size) throw new DomainError("NOT_FOUND", "A selected source is unavailable.", 404);
    const permitted = new Set(ready.map(source => source.id));
    if (!permitted.size) return { ...result, missingSources: true };
    if (mode === "selected" && !scope.objectiveID) return result;

    const catalog = await objectiveCatalog(tx, userID, subjectID, "tutor", undefined, mode === "selected" ? scope.objectiveID! : scope.objectiveIDs);
    const inScope = (id: string) => scope.conceptID ? id === scope.conceptID : !members || members.has(id);
    const score = relevance(scope.query);
    const labels = new Map(catalog.map(({ id, label }) => [id, score(label)]));
    const history = new Map<string, ObjectiveHistory & { hidden: JSONObject }>();
    const pending: string[] = [], candidates: Candidate[] = [];
    for (const { id, row } of catalog) {
      if (mode === "catalog" && !scope.objectiveIDs && inScope(id) && (!row || row.status === "stale" || row.status === "needsReview")) pending.push(id);
      if (!row) continue;
      history.set(id, { parts: row.parts, recheck: row.recheck, resuming: false, identities: {}, hidden: row.hidden });
      for (const goal of visibleObjectives(row.parts, row.hidden)) {
        if ((mode === "selected" && goal.id !== scope.objectiveID) || (scope.objectiveIDs && !scope.objectiveIDs.has(goal.id))) continue;
        // A shared objective is visible on each participating concept. Only
        // its owning concept can be requested for additional preparation.
        if (goal.conceptID !== id || (!inScope(id) && !goal.conceptIDs.some(inScope))) continue;
        if (scope.visitedConcepts && (!inScope(id) || scope.visitedConcepts.has(id))) continue;
        if (scope.visited && (scope.visited.has(topicStep(goal)) || scope.visited.has(priorTopicStep(goal)))) continue;
        if (!goal.criteria.length || !goal.criteria.every(c => c.evidence.length && c.evidence.every(ref => permitted.has(ref.sourceID)))) continue;
        const label = Math.max(labels.get(id) ?? 0, ...goal.conceptIDs.map(key => labels.get(key) ?? 0));
        const rank = 4 * label + 3 * score(goal.title) + score(goal.teachingIntent) +
          score(goal.criteria.map(c => c.meaning).join(" ")) + Number(inScope(id));
        candidates.push({ goal, rank, ...(order?.(goal) ?? { stage: 0, unassessed: true, distance: 0, gapOrder: undefined }) });
      }
    }
    const following = scope.following;
    const adjacent = following && !scope.objectiveIDs && !scope.sourceIDs.length
      ? await relatedConcepts(tx, userID, subjectID, following) : null;
    const affinity = (g: LearningObjective) => !adjacent || !following ? 0 :
      g.prerequisiteConceptIDs.includes(following.conceptID) ? 5 : adjacent.get(g.conceptID) ?? 0;
    // When the learner deliberately chooses a concept again, merely
    // opening a lesson is no reason to skip its core in favor of a detail.
    // Once there is evidence, space equally useful goals by recency.
    const breadth = (g: LearningObjective) => !scope.conceptID || g.conceptID !== scope.conceptID
      ? 0 : Math.min(g.criteria.length, 3);
    candidates.sort((a,b) => Number(b.goal.id === scope.objectiveID) - Number(a.goal.id === scope.objectiveID)
      || (scope.visitedConcepts ? affinity(b.goal) - affinity(a.goal) : 0)
      || b.rank - a.rank || a.stage - b.stage
      || (b.unassessed ? breadth(b.goal) : 0) - (a.unassessed ? breadth(a.goal) : 0)
      || b.distance - a.distance
      || affinity(b.goal) - affinity(a.goal)
      || breadth(b.goal) - breadth(a.goal)
      || a.goal.title.localeCompare(b.goal.title) || a.goal.id.localeCompare(b.goal.id));
    pending.sort((a,b) => labels.get(b)! - labels.get(a)! || a.localeCompare(b));

    // A prepared unit can have more than eight objectives. Let the lesson
    // planner rank all verified candidates before picking a starting point.
    const preparedUnit = scope.topicID && !scope.conceptID && !scope.query && !scope.sourceIDs.length &&
      candidates.every(c => c.goal.courseKey);
    const limit = mode === "selected" ? 1 : mode === "start" && !scope.visitedConcepts && !preparedUnit ? 8 : 24;
    const blocked = mode === "catalog" ? candidates.filter(c => c.gapOrder !== undefined).sort((a,b) => a.gapOrder! - b.gapOrder!) : [];
    const checkedGaps: LearningObjective[] = [];
    const included = new Set<string>();
    // Load only the leading candidates and their dependencies. Continue past
    // obsolete proofs or unpreparable concepts until the view is filled.
    for (let i = 0, j = 0, k = 0; ; ) {
      const goals = objectives.length < limit ? candidates.slice(i, i + limit + 8) : [];
      const missing = pendingConceptIDs.length < 8 ? pending.slice(j, j + 12) : [];
      const gaps = checkedGaps.length < 10 ? blocked.slice(k, k + 10) : [];
      if (!goals.length && !missing.length && !gaps.length) break;
      i += goals.length;
      j += missing.length;
      k += gaps.length;
      const batch = [...goals, ...gaps];
      const ids = [...new Set(batch.flatMap(({ goal }) => goal.courseKey ? goal.conceptIDs : [goal.conceptID]).concat(missing))];
      const { records, originals } = await objectiveMaterial(tx, { userId: userID, subjectId: subjectID }, ids, { sourceIDs: [...permitted] });
      // objectiveMaterial has already checked each cited concept witness
      // against its approved reading. An uncited group label is usable only
      // when the learner has not restricted the source list.
      const supported = new Set(records.filter(r => r.kind === "concept" &&
        (!selected.size || jsonArray(r.fields.evidence).length)).map(r => r.id));
      const approved = new Set<string>(), preparable = new Set<string>();
      const concepts = new Map(records.filter(r => supported.has(r.id)).map(r => [r.id,r]));
      for (const { goal } of batch) {
        if (goal.courseKey && currentCourseGoal(goal,subjectID,concepts)) approved.add(hash(goal));
      }
      for (const group of objectiveInputs(ids, records, originals, history)) {
        const hidden = history.get(group.conceptID)?.hidden ?? {};
        for (const goal of visibleObjectives(group.accepted, hidden)) {
          if (goal.conceptIDs.every(id => supported.has(id))) approved.add(hash(goal));
        }
        // Undo can restore the exact checked material. A preparation job can
        // then republish its still-hidden proof without another model request.
        const restored = group.accepted.some(part => part.objectives.some(goal =>
          goal.materialIDs.some(id => hidden[id]) && goal.conceptIDs.every(id => supported.has(id))));
        if ((group.parts.length || restored) && (!selected.size || !group.issue) &&
          group.parts.every(part => [...part.concepts.values()].every(id => supported.has(id)))) preparable.add(group.conceptID);
      }
      // Reject a mixed proof as a whole, even if a subset still checked out.
      for (const { goal } of goals) {
        if (objectives.length >= limit || !approved.has(hash(goal))) continue;
        const key = topicStep(goal);
        // Only collapse choices for a guided start. Keep explicitly linked
        // goals, gap reviews and their original proofs addressable by ID.
        if (mode === "start" && !scope.objectiveID && included.has(key)) continue;
        included.add(key);
        objectives.push(goal);
      }
      for (const { goal } of gaps) if (checkedGaps.length < 10 && approved.has(hash(goal))) checkedGaps.push(goal);
      for (const id of missing) if (pendingConceptIDs.length < 8 && preparable.has(id)) pendingConceptIDs.push(id);
    }
    // Keep the first 24 choices in relevance order. Additional checked goals
    // are used only to resolve gap links, never sent to the teaching model.
    for (const goal of checkedGaps) if (!objectives.includes(goal)) objectives.push(goal);
    return result;
  };
  // A turn commit already holds a subject lock. Keep the final evidence
  // check in the same transaction as the observations it authorizes.
  return "rollback" in db ? read(db) : db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
}
