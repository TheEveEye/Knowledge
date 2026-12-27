import { and, eq, sql } from "drizzle-orm";
import { objectiveDimensions, type Evidence, type JSONObject, type LearningObjective, type ObjectiveActivity } from "@knowledge/contracts";
import { DomainError, hash, invalidate, jsonArray, jsonObject, ownedSubject, requireValue, stringValue } from "./core.js";
import type { Transaction } from "./database.js";
import { objectiveInputs, objectivePolicy, objectiveText, usableActivity, type ObjectivePart } from "./objectives-design.js";
import { objectiveMaterial } from "./objectives-worker.js";
import { objectiveGroups } from "./schema.js";
import { publishResources, type ResourceDraft } from "./study-resources.js";
import { readTutorMaterial, solutionHidden, type TutorMaterial } from "./tutor-material.js";
import { openingBoard } from "./tutor-board.js";
import { asJSON } from "./structured.js";

/** Private authoring boundary. The author supplies the judgment and the
 * exercises. Evidence, ownership, activity capabilities and versions are
 * resolved here, never by trusting precomputed approval flags in an upload. */
export interface ReviewedSkill {
  key: string;
  conceptID: string;
  title: string;
  dimension: LearningObjective["dimension"];
  teachingIntent: string;
  demonstrationForms: string[];
  prerequisiteConceptIDs: string[];
  criteria: { meaning: string; claimIDs: string[] }[];
  material: ResourceDraft;
  teaching?: TutorMaterial;
}

const invalid = (reason: string): never => { throw new DomainError("INVALID_CURRICULUM", reason); };
const unique = (values: string[]) => [...new Set(values)].sort();

// Deliberately internal. Only new groups stamped by the current transaction's
// library revision can be initialized. A regeneration cannot replace an
// authored curriculum, and a learner-facing command cannot approve itself.
export async function publishReviewedCurriculum(tx: Transaction, owner: { userId: string; subjectId: string },
  revisionID: string, skills: ReviewedSkill[]) {
  const { userId, subjectId } = owner;
  const subject = await ownedSubject(tx, userId, subjectId, true);
  if (subject.revisionId !== revisionID || !skills.length || new Set(skills.map(s => s.key)).size !== skills.length) {
    invalid("Choose unique skills on the current subject revision.");
  }
  const ids = unique(skills.map(s => s.conceptID));
  const skillIDs = new Set(skills.map(s => hash(["authored", subjectId, s.key])));
  const { records, originals } = await objectiveMaterial(tx, owner, ids, { revisionID });
  const byID = new Map(records.map(r => [r.id, r]));
  const groups = objectiveInputs(ids, records, originals, new Map());
  const resources = new Map<LearningObjective, ResourceDraft>();
  for (const group of groups) {
    const { conceptID } = group;
    const topic = requireValue(byID.get(conceptID));
    const units = Object.assign({}, ...group.parts.map(p => p.units)) as ObjectivePart["units"];
    const bindings = Object.assign({}, ...group.parts.map(p => p.bindings)) as ObjectivePart["bindings"];
    const teaching: JSONObject = {};
    const objectives: LearningObjective[] = [];
    for (const skill of skills.filter(s => s.conceptID === conceptID)) {
      if (!skill.key.trim() || !skill.title.trim() || !objectiveDimensions.includes(skill.dimension) ||
          !skill.criteria.length || !skill.demonstrationForms.length || skill.material.origin !== "authored") invalid("Incomplete authored capability.");
      const id = hash(["authored", subjectId, skill.key]);
      const { requirement, prerequisiteObjectiveIDs, backgroundClaimIDs, relatedConceptIDs } = skill.material;
      if (requirement && (requirement.authorID !== userId || !requirement.rationale.trim())) invalid("Unknown curriculum author or missing rationale.");
      if (prerequisiteObjectiveIDs?.some(key => key === id || !skillIDs.has(key)) ||
          backgroundClaimIDs?.some(key => byID.get(key)?.kind !== "fact") ||
          relatedConceptIDs?.some(key => byID.get(key)?.kind !== "concept")) invalid("Unknown curriculum reference.");
      const materialIDs = unique(skill.criteria.flatMap(c => c.claimIDs));
      const conceptIDs = unique([conceptID, ...materialIDs.map(key => stringValue(byID.get(key)?.fields.conceptID))]);
      const criteria = skill.criteria.map(c => {
        if (!c.meaning.trim() || !c.claimIDs.length) invalid("Every criterion needs an observable decision and its support.");
        const evidence = new Map<string, Evidence>();
        for (const claim of c.claimIDs) {
          const fact = requireValue(byID.get(claim));
          if (fact.kind !== "fact" || !units[claim] || !bindings[claim]?.length) invalid("An authored claim is not available in this group.");
          for (const raw of jsonArray(fact.fields.evidence)) {
            const ref = jsonObject(raw) as unknown as Evidence;
            evidence.set(hash(ref), ref);
          }
        }
        if (!evidence.size) invalid("No checked evidence for a criterion.");
        return { id: hash([id, objectiveText(c.meaning)]), meaning: c.meaning, evidence: [...evidence.values()] };
      });
      if (new Set(criteria.map(c => c.id)).size !== criteria.length) invalid("Duplicate criterion.");
      const prerequisiteConceptIDs = unique(skill.prerequisiteConceptIDs);
      if (prerequisiteConceptIDs.some(p => p === conceptID || byID.get(p)?.kind !== "concept")) invalid("Unknown prerequisite.");
      const version = hash([id, skill.dimension, prerequisiteConceptIDs, criteria.map(c => c.id).sort(),
        prerequisiteObjectiveIDs ?? [], requirement?.method ?? null]);
      const goal: LearningObjective = { id, version, conceptID, conceptIDs, materialIDs, prerequisiteConceptIDs, criteria,
        title: skill.title, dimension: skill.dimension, teachingIntent: skill.teachingIntent, demonstrationForms: skill.demonstrationForms };
      const label = stringValue(topic.fields.name);
      for (const exercise of skill.material.tasks) {
        if (!exercise.prompt.trim() || !exercise.answer.trim() || !exercise.indices.length ||
          exercise.indices.some(i => !Number.isInteger(i) || !criteria[i])) invalid("Incomplete authored exercise.");
        if (goal.openingActivity || !exercise.representations.includes("prompt")) continue;
        const task: ObjectiveActivity = { kind: "prompt", labels: [], points: [], criterionIndices: [exercise.indices[0]!], prompt: exercise.prompt };
        if (usableActivity(task, criteria, label, goal) && solutionHidden(exercise.answer, label, task.prompt)) {
          openingBoard(task);
          goal.openingActivity = task;
        }
      }
      const note = readTutorMaterial(skill.teaching, goal);
      if (note) {
        if (note.application === goal.openingActivity?.prompt) note.application = "";
        if (note.evaluation === goal.openingActivity?.prompt) note.evaluation = "";
        teaching[hash(goal)] = asJSON(note);
      }
      objectives.push(goal);
      resources.set(goal, skill.material);
    }
    const part: ObjectivePart = { units, bindings, objectives, unresolved: [], signature: hash([units, bindings]) };
    const data = { policy: objectivePolicy, stamp: revisionID, authoring: "reviewed", parts: asJSON([part]), teaching, recheck: [] };
    const published = await tx.update(objectiveGroups).set({ status: "ready", data,
      signature: hash([objectivePolicy, conceptID, [part.signature]]), updatedAt: new Date() })
      .where(and(eq(objectiveGroups.userId, userId), eq(objectiveGroups.subjectId, subjectId), eq(objectiveGroups.conceptId, conceptID),
        eq(objectiveGroups.status, "stale"), sql`${objectiveGroups.data}->>'stamp' = ${revisionID}`,
        sql`${objectiveGroups.data}->'parts' IS NULL`)).returning({ id: objectiveGroups.conceptId });
    if (!published.length) invalid("Only a new, unprepared curriculum can be initialized.");
  }
  await publishResources(tx, owner, resources);
  await invalidate(tx, userId, "objectives", subjectId, subject.version);
  return { skills: resources.size, openings: [...resources.keys()].filter(g => g.openingActivity).length };
}
