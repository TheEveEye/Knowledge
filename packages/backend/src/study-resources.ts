import { and, desc, eq, inArray } from "drizzle-orm";
import type { CriterionGuide, JSONObject, LearningObjective, StudyResource, StudyTask, SubjectStudy } from "@knowledge/contracts";
import { hash, ownedSubject } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { sources, studyResources } from "./schema.js";
import { objectiveCatalog } from "./objectives.js";
import { visibleObjectives, type ObjectivePart } from "./objectives-design.js";

type Owner = { userId: string; subjectId: string };
export type ResourceDraft = Pick<StudyResource, "origin" | "explanation" | "alternatives" | "insufficient" | "workedSteps" | "connection" | "contrast" | "table"
  | "prerequisiteObjectiveIDs" | "backgroundClaimIDs" | "relatedConceptIDs" | "requirement">
  & { guides?: (Omit<CriterionGuide, "criterionID"> & { index: number })[];
    tasks: { role: StudyTask["role"]; prompt: string; answer: string; indices: number[];
    change?: string; representations: string[]; hint?: string; probe?: JSONObject }[] };

// An exercise slot and its contents have separate identities. Even a changed
// answer key creates a new edition. Private fields never enter a public DTO.
export function resourceEdition(owner: Owner, revisionId: string, goal: LearningObjective, draft: ResourceDraft) {
  const { tasks: items, guides, ...shared } = draft;
  // IDs are finalized by recordObjectives. Never persist an array position
  // as the link between a checked aid and a criterion.
  const body = { ...shared, ...(guides && { guides: guides.flatMap(({ index, ...guide }) => {
    const criterion = goal.criteria[index];
    return criterion ? [{ ...guide, criterionID: criterion.id }] : [];
  }) }) };
  const id = hash(["resource", owner.subjectId, goal.id]), proof = hash(goal);
  const solutions: JSONObject = {}, tasks: StudyTask[] = [];
  const slots = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const { indices, answer, hint, probe, ...description } = item;
    const criterionIDs = indices.map(i => goal.criteria[i]?.id).filter((key): key is string => !!key);
    if (!answer.trim() || !item.prompt.trim() || !criterionIDs.length || criterionIDs.length !== indices.length) continue;
    // Keep historical slot keys for older editions. In a grouped objective
    // adding an example to one skill must not renumber the other skills.
    const slot = hash([id, item.role, criterionIDs]);
    const taskID = guides ? hash([slot, slots.get(slot) ?? 0])
      : hash([id, item.role, items.slice(0, index).filter(t => t.role === item.role).length]);
    slots.set(slot, (slots.get(slot) ?? 0) + 1);
    const key = { answer, hint: hint ?? "", ...(probe ? { probe } : {}) };
    const version = hash([taskID, goal.version, criterionIDs, description, key]);
    tasks.push({ id: taskID, version, ...description, criterionIDs });
    solutions[version] = key;
  }
  const version = hash([id, proof, body, tasks]);
  const resource: StudyResource = { ...body, tasks, id, version, conceptID: goal.conceptID, objectiveID: goal.id, objectiveVersion: goal.version };
  return { userId: owner.userId, subjectId: owner.subjectId, revisionId, conceptId: goal.conceptID,
    id, version, proof, requirement: goal, resource, solutions };
}

export async function publishResources(tx: Transaction, owner: Owner, drafts: Map<LearningObjective, ResourceDraft>,
  completed: ObjectivePart[][] = []) {
  // visibleObjectives keeps the first requirement and adds evidence to it.
  // Publish its checked edition under the resulting exact proof too. Do this
  // after checkpointing so the first part can belong to a previous worker.
  const merged = new Map<string, LearningObjective>();
  for (const parts of completed) {
    const originals = Map.groupBy(parts.flatMap(p => p.objectives), g => g.version);
    if (![...originals.values()].some(list => list.length > 1)) continue;
    for (const goal of visibleObjectives(parts, {})) {
      const list = originals.get(goal.version)!;
      if (list.length > 1 && hash(list[0]) !== hash(goal)) merged.set(hash(list[0]), goal);
    }
  }
  if (!drafts.size && !merged.size) return;
  const subject = await ownedSubject(tx, owner.userId, owner.subjectId);
  const rows = [...drafts].map(([goal, draft]) => resourceEdition(owner, subject.revisionId, goal, draft));
  for (let i = 0; i < rows.length; i += 100) {
    await tx.insert(studyResources).values(rows.slice(i, i + 100)).onConflictDoNothing();
  }
  if (!merged.size) return;
  const proofs = [...merged.keys(), ...[...merged.values()].map(hash)];
  const originals = await tx.select().from(studyResources).where(and(eq(studyResources.userId, owner.userId),
    eq(studyResources.subjectId, owner.subjectId), inArray(studyResources.proof, proofs)))
    .orderBy(desc(studyResources.createdAt), desc(studyResources.version));
  const latest = new Map(originals.reverse().map(row => [row.proof, row]));
  for (const [source, goal] of merged) {
    const row = latest.get(source), proof = hash(goal);
    if (!row || latest.has(proof) || row.resource.origin !== "generated" || row.resource.requirement ||
        row.resource.objectiveID !== goal.id || row.resource.objectiveVersion !== goal.version) continue;
    const version = hash([row.version, proof]);
    await tx.insert(studyResources).values({ userId: owner.userId, subjectId: owner.subjectId,
      revisionId: subject.revisionId, conceptId: goal.conceptID, id: row.id, proof, version, requirement: goal,
      resource: { ...row.resource, version }, solutions: row.solutions }).onConflictDoNothing();
  }
}

// Never serve an edition just because it is the most recent. Require a live,
// unhidden proof, all cited originals and the current criterion version.
export function subjectStudy(db: Database, userId: string, subjectID: string, conceptID: string): Promise<SubjectStudy> {
  return db.transaction(async tx => {
    const { revisionId: revisionID } = await ownedSubject(tx, userId, subjectID);
    const groups = await objectiveCatalog(tx, userId, subjectID, "list", [conceptID]);
    const available = new Set((await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, userId),
      eq(sources.subjectId, subjectID), eq(sources.archived, false), eq(sources.status, "ready")))).map(s => s.id));
    const goals = groups.flatMap(({ row }) => row ? visibleObjectives(row.parts, row.hidden) : [])
      .filter(goal => goal.criteria.every(c => c.evidence.length && c.evidence.every(e => available.has(e.sourceID))));
    if (!goals.length) return { revisionID, resources: [] };
    const rows = await tx.select({ proof: studyResources.proof, resource: studyResources.resource }).from(studyResources)
      .where(and(eq(studyResources.userId, userId), eq(studyResources.subjectId, subjectID), eq(studyResources.conceptId, conceptID),
        inArray(studyResources.proof, goals.map(hash)))).orderBy(desc(studyResources.createdAt), desc(studyResources.version));
    const latest = new Map<string, StudyResource>();
    for (const { resource, proof } of rows) if (!latest.has(proof)) latest.set(proof, resource);
    const resources = goals.flatMap(goal => {
      const current = latest.get(hash(goal));
      if (!current) return [];
      const { title, criteria, demonstrationForms } = goal;
      return [{ ...current, title, criteria, demonstrationForms }];
    });
    return { revisionID, resources };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
