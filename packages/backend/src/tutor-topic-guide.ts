import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { LearningObjective } from "@knowledge/contracts";
import { DomainError, hash, ownedSubject } from "./core.js";
import type { Transaction } from "./database.js";
import { objectiveTopicConcepts } from "./objectives-worker.js";
import { entities } from "./schema.js";
import type { TutorStart } from "./tutor-lesson.js";

// Short teaching context only. The worker separately verifies the full
// rubric and the committed handoff for a cross-concept application.
export type EarlierIdea = { topic: string; focus: string };

export type GuidedTopic = {
  title: string;
  topicID: string | null;
  seedConceptID: string | null;
  visitedConceptIDs: string[];
  visitedTopicIDs?: string[];
  seenPassages?: string[];
  earlierPrompts: string[];
  steps: number;
  // Only the immediate successor is reserved. The outline constrains
  // replanning so exploring one idea doesn't become a tour of the folder.
  outline?: { id: string; version: string }[];
  outcome?: string;
  // Frozen on a new guided start. Older lessons keep their exercise-only brief.
  livePurpose?: { version: "topic-v1"; text: string };
  startTopic?: string;
  currentTopic?: string;
  earlierIdeas?: EarlierIdea[];
  // Server-only references. Never put session IDs in a model prompt.
  discussedSteps?: string[];
};

const active = (userID: string, subjectID: string) => and(eq(entities.userId, userID), eq(entities.subjectId, subjectID),
  sql`${entities.record}->>'isRetired' = 'false'`);
const name = sql<string | null>`${entities.record}->'fields'->>'name'`;
const topic = sql<string | null>`${entities.record}->'fields'->>'topicID'`;
const concept = sql<string>`${entities.record}->'fields'->>'conceptID'`;

function permitted(goal: LearningObjective, sourceIDs: readonly string[]) {
  return goal.criteria.length > 0 && goal.criteria.every(c => c.evidence.length > 0 &&
    (!sourceIDs.length || c.evidence.every(e => sourceIDs.includes(e.sourceID))));
}

// Different concepts can ask students to recall the same sentence. A
// heading is context, not a second fact. A new task that uses the same
// evidence at a different level (e.g. application) remains available.
function passages(goal: LearningObjective) {
  const keys = new Set<string>();
  for (const criterion of goal.criteria) for (const ref of criterion.evidence) {
    const text = ref.quote.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (text && !/[:：]$/u.test(text)) keys.add(hash([goal.dimension, text]));
  }
  return [...keys];
}

// A selected concept is a starting point, with its containing topic as
// the boundary. An explicit folder wins over the automatic placement.
// An unplaced concept stays narrow. Only a subject-wide choice has no seed
// and no topic.
export async function startGuidedTopic(tx: Transaction, userID: string, subjectID: string, input: TutorStart,
  goal: LearningObjective): Promise<GuidedTopic> {
  const subject = await ownedSubject(tx, userID, subjectID);
  const seed = input.conceptID;
  let topicID = input.topicID, title = subject.name;
  const unavailable = () => new DomainError("TUTOR_STALE", "The topic changed. Choose a starting point again.", 409);
  if (!permitted(goal, input.sourceIDs)) throw unavailable();
  if (seed) {
    const records = await tx.select({ kind: entities.kind, name, topic }).from(entities)
      .where(and(active(userID, subjectID), or(and(eq(entities.kind, "concept"), eq(entities.id, seed)),
        and(eq(entities.kind, "placement"), eq(concept, seed)))));
    const first = records.find(r => r.kind === "concept");
    if (!first || (goal.conceptID !== seed && !goal.conceptIDs.includes(seed))) throw unavailable();
    title = first.name?.trim() || goal.title;
    topicID ??= records.find(r => r.kind === "placement")?.topic ?? null;
  }
  if (topicID) {
    const members = await objectiveTopicConcepts(tx, userID, subjectID, topicID);
    if (!members || (seed && !members.has(seed)) ||
        (!members.has(goal.conceptID) && !goal.conceptIDs.some(id => members.has(id)))) throw unavailable();
    const [folder] = await tx.select({ name }).from(entities).where(and(active(userID, subjectID),
      eq(entities.kind, "topic"), eq(entities.id, topicID)));
    if (!folder?.name?.trim()) throw unavailable();
    title = folder.name.trim();
  }
  return { title, topicID, seedConceptID: seed, steps: 1, earlierPrompts: [], seenPassages: passages(goal),
    visitedConceptIDs: seed && seed !== goal.conceptID ? [seed, goal.conceptID] : [goal.conceptID] };
}

export function nextGuidedTopic(guide: GuidedTopic, goal: LearningObjective, prompt: string,
  currentTopic: string, discussed: LearningObjective | null, sessionID: string): GuidedTopic {
  const previous = prompt.trim().slice(0, 600).toWellFormed();
  const earlierIdeas = [...(guide.earlierIdeas ?? [])];
  const discussedSteps = [...(guide.discussedSteps ?? [])];
  const topic = guide.currentTopic ?? (guide.steps === 1 ? guide.startTopic : undefined);
  if (topic && discussed) {
    // A distinction in the earlier goal can make a later comparison worth
    // checking. Do not copy previous answers or a provisional finding.
    const distinction = discussed.criteria.find(c => c.evidence.length && c.meaning.length <= 210 &&
      /\b(?:rather than|distinguish|difference|contrast|compared with|instead of|unlike|whereas|unterscheide\w*|statt)\b/iu.test(c.meaning));
    earlierIdeas.push({ topic, focus: distinction?.meaning ?? discussed.title });
    discussedSteps.push(sessionID);
  }
  return { ...guide, steps: guide.steps + 1, currentTopic, earlierIdeas: earlierIdeas.slice(-3), discussedSteps: discussedSteps.slice(-3),
    visitedConceptIDs: [...new Set([...guide.visitedConceptIDs, goal.conceptID])],
    seenPassages: [...new Set([...(guide.seenPassages ?? []), ...passages(goal)])],
    earlierPrompts: [...guide.earlierPrompts, ...(previous ? [previous] : [])].slice(-6) };
}

// Recognize a single ordinal in an otherwise identical label. Numbers in
// formulas, dates, ranges, and unrelated labels are not a sequence.
function numbered(label: string) {
  const match = /^([\p{L}\p{M}][\p{L}\p{M} -]*?) (\d{1,3})( [\p{L}\p{M} -]+)?$/u.exec(label.toLowerCase());
  return match ? { family: match[1] + "#" + (match[3] ?? ""), value: Number(match[2]) } : null;
}

// Two different headings can carry the same claim. Preserve changes to
// quantities, conditions and symbols. Only remove the leading rubric verb.
function claims(goal: LearningObjective) {
  return goal.criteria.map(c => c.meaning.normalize("NFC").trim().replace(/\s+/gu, " ")
    .replace(/^(?:describes?|identif(?:y|ies)|states?|explains?|defines?|recognizes?) (?:that )?/iu, "")
    .replace(/[.。]$/u, ""));
}

// These are private teaching suggestions. Neither a shared heading nor
// a curriculum link can establish a factual claim or a learner's mastery.
const activities: Record<LearningObjective["dimension"], string> = {
  comprehension: "Recognize a distinguishing clue.",
  explanation: "Explain the idea in their own words.",
  application: "Use the idea in a changed case.",
  analysis: "Compare cases using a decisive detail.",
  evaluation: "Judge a claim against the evidence.",
  creation: "Construct a new example under a constraint.",
};

export function guidedBridge(from: LearningObjective, to: LearningObjective): string {
  const link = to.prerequisiteConceptIDs.includes(from.conceptID) ? "Build on the previous idea. " :
    from.conceptIDs.includes(to.conceptID) || to.conceptIDs.includes(from.conceptID) ? "Connect the two ideas. " : "";
  return link + activities[to.dimension];
}

// The catalog has already verified the evidence and ranked the bounded
// shortlist by learner need. The outline records the relationship to the
// original idea. Each boundary still needs a fresh proof and activity.
export async function guidedPath(tx: Transaction, userID: string, subjectID: string, guide: GuidedTopic,
  current: LearningObjective, candidates: LearningObjective[], sourceIDs: readonly string[] = []): Promise<LearningObjective[]> {
  if (guide.seedConceptID && !guide.topicID) return [];
  const members = guide.topicID ? await objectiveTopicConcepts(tx, userID, subjectID, guide.topicID) : null;
  if (guide.topicID && (!members || !members.has(current.conceptID) && !current.conceptIDs.some(id => members.has(id)))) return [];
  const visited = new Set(guide.visitedConceptIDs);
  const seen = new Set(guide.seenPassages);
  const covered = new Map<LearningObjective["dimension"], { meanings: Set<string>; materials: Set<string> }>();
  const describe = (goal: LearningObjective) => ({ goal, meanings: claims(goal), keys: passages(goal) });
  type Candidate = ReturnType<typeof describe>;
  function remember({ goal, meanings, keys }: Candidate) {
    visited.add(goal.conceptID);
    for (const key of keys) seen.add(key);
    const level = covered.get(goal.dimension) ?? { meanings: new Set<string>(), materials: new Set<string>() };
    for (const meaning of meanings) level.meanings.add(meaning);
    for (const id of goal.materialIDs) level.materials.add(id);
    covered.set(goal.dimension, level);
  }
  function fresh({ goal, meanings, keys }: Candidate) {
    if (visited.has(goal.conceptID) || (keys.length > 0 && keys.every(key => seen.has(key)))) return false;
    const level = covered.get(goal.dimension);
    return !level || (!meanings.every(value => level.meanings.has(value)) &&
      (!goal.materialIDs.length || !goal.materialIDs.every(id => level.materials.has(id))));
  }
  remember(describe(current));
  const eligible = candidates.filter(goal => goal.id !== current.id && !visited.has(goal.conceptID) &&
    (!members || members.has(goal.conceptID)) && permitted(goal, sourceIDs)).map(describe).filter(fresh);
  if (!eligible.length) return [];
  const path: LearningObjective[] = [];
  if (guide.outline) {
    // Two components of the original idea needn't be adjacent to each
    // other. Don't lose the second just because the first is now current.
    // Drop stale or repeated goals without filling the gap with a tangent.
    for (const { id, version } of guide.outline) {
      const step = eligible.find(item => item.goal.id === id && item.goal.version === version);
      if (!step || !fresh(step)) continue;
      path.push(step.goal);
      remember(step);
    }
    return path;
  }

  // Fetch the induced subgraph once. Even in a very large subject only
  // links between the current concept and shortlist members, or between
  // those members, can affect this path.
  const nodes = [...new Set([current.conceptID, ...eligible.map(c => c.goal.conceptID)])];
  const ids = [...new Set([...visited, ...nodes])];
  const from = sql<string>`${entities.record}->'fields'->>'fromConceptID'`;
  const to = sql<string>`${entities.record}->'fields'->>'toConceptID'`;
  const rows = await tx.select({ id: entities.id, kind: entities.kind, concept, name, topic, from, to,
    relation: sql<string>`${entities.record}->'fields'->>'kind'` }).from(entities)
    .where(and(active(userID, subjectID), sql`coalesce(${entities.record}->'fields'->>'reviewNote', '') = ''`,
      or(and(eq(entities.kind, "concept"), inArray(entities.id, ids)),
        and(eq(entities.kind, "placement"), inArray(concept, ids)),
        sourceIDs.length ? undefined : and(eq(entities.kind, "connection"),
          inArray(from, nodes), inArray(to, nodes),
          sql`coalesce(${entities.record}->'fields'->>'isInferred','false') = 'false'`))));
  const names = new Map<string, string>(), folders = new Map<string, string>(), linked = new Set<string>();
  const components = new Set<string>();
  for (const row of rows) {
    if (row.kind === "concept" && row.name) names.set(row.id, row.name.normalize("NFC").trim().replace(/\s+/gu, " "));
    if (row.kind === "placement" && row.topic) folders.set(row.concept, row.topic);
    if (row.kind === "connection") {
      linked.add(row.from + "/" + row.to);
      linked.add(row.to + "/" + row.from);
      if (row.relation === "partOf") components.add(row.from + "/" + row.to);
    }
  }
  const usedNames = new Set([...visited].map(id => names.get(id)));
  const connects = (a: LearningObjective, b: LearningObjective) =>
    linked.has(a.conceptID + "/" + b.conceptID) || a.conceptIDs.includes(b.conceptID) ||
    b.conceptIDs.includes(a.conceptID) || b.prerequisiteConceptIDs.includes(a.conceptID);
  while (path.length < 3) {
    const previous = path.at(-1) ?? current;
    const family = numbered(names.get(previous.conceptID) ?? "");
    const folder = folders.get(previous.conceptID);
    let best: Candidate | null = null, bestPriority = -1, bestSharesEvidence = false;
    for (const item of eligible) {
      const { goal } = item, label = names.get(goal.conceptID);
      if (!label || usedNames.has(label) || !fresh(item)) continue;
      const candidate = numbered(label);
      const distance = family && candidate?.family === family.family ? candidate.value - family.value : null;
      const nearby = Boolean(folder && folders.get(goal.conceptID) === folder);
      const connected = connects(previous, goal);
      // Prefer a goal that actually teaches the connection to the
      // starting idea over a different fact filed under a nearby heading.
      // Graph edges guide selection only. They are never sent as evidence.
      const buildsOn = goal.prerequisiteConceptIDs.includes(previous.conceptID);
      const addressesRoot = goal.conceptIDs.includes(current.conceptID);
      const component = components.has(goal.conceptID + "/" + current.conceptID);
      const priority = nearby && distance === 1 ? 10 : nearby && distance === -1 ? 9 :
        buildsOn ? 8 : addressesRoot && component ? 7 : addressesRoot ? 6 :
        goal.conceptIDs.includes(previous.conceptID) ? 5 : component ? 4 :
        connected && nearby ? 3 : connected ? 2 : nearby ? 1 : 0;
      // One comparison from the same folder can provide a useful contrast.
      // Extend the outline further only where there is an actual link, a
      // shared objective or an ordered sequence. An unrelated sibling does
      // not become necessary merely because more material is available.
      if (priority < 2 && (!nearby || path.length > 0) && !connects(current, goal) &&
          !path.some(step => connects(step, goal))) continue;
      // The same relationship may be extracted under both headings with
      // a secondary quote on just one of them. Within a single concept
      // prefer a different claim. A new level of reasoning has distinct
      // passage keys, so a transfer opportunity remains available.
      const sharesEvidence = item.keys.some(key => seen.has(key));
      if (priority > bestPriority || (priority === bestPriority && best?.goal.conceptID === goal.conceptID &&
          bestSharesEvidence && !sharesEvidence)) {
        bestPriority = priority;
        bestSharesEvidence = sharesEvidence;
        best = item;
      }
    }
    if (!best) break;
    path.push(best.goal);
    remember(best);
    usedNames.add(names.get(best.goal.conceptID));
  }
  return path;
}
