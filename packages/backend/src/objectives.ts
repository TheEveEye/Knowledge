import { randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { AISelection, EntityChange, JSONObject, LibraryEntity, MaterialDraft, SubjectObjectives } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { Database, Transaction } from "./database.js";
import { canonical, DomainError, invalidate, jsonArray, jsonObject, mutation, ownedSubject, requireValue, stringValue } from "./core.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { aiConnections, entities, jobs, objectiveGroups } from "./schema.js";
import { activityTargets, refreshActivities } from "./objectives-activity-worker.js";
import { canCitePart } from "./material-evidence.js";
import { objectivePolicy, sourceKey, visibleObjectives, type ObjectivePart } from "./objectives-design.js";
import { objectiveTopicConcepts, prepareObjectives } from "./objectives-worker.js";
import { selectionSchema, uuid } from "./structured.js";
import { tutorSelection } from "./tutor-model.js";

const groupScope = (userId: string, subjectID: string) => and(eq(objectiveGroups.userId, userId), eq(objectiveGroups.subjectId, subjectID));
const ordinaryPreparation = sql`${jobs.input}->>'purpose' IS NULL`;
// Pin the design when queuing work, including retries on another worker.
// Earlier jobs have no design field and retain the original schema.
const grouped = (process.env.KNOWLEDGE_OBJECTIVE_DESIGN ?? "criteria") === "criteria";
const anchor = (r: LibraryEntity) => stringValue(r.kind === "connection" ? r.fields.fromConceptID : r.fields.conceptID);

function changedPremise({ before, after }: EntityChange) {
  if (!before || !after || before.isRetired !== after.isRetired || before.redirectID !== after.redirectID) return true;
  const fields = before.kind === "concept" ? ["name", "aliases", "explanation", "reviewNote"]
    : ["kind", "statement", "qualifications", "explanation", "conceptID", "fromConceptID", "toConceptID",
      "supportingFactIDs", "curriculumConceptIDs", "isInferred", "inferenceReview", "reviewNote"];
  if (fields.some(k => canonical(before.fields[k] ?? null) !== canonical(after.fields[k] ?? null))) return true;
  const now = new Set(jsonArray(after.fields.evidence).map(canonical));
  return jsonArray(before.fields.evidence).some(ref => !now.has(canonical(ref)));
}

// Each stamp authorizes work on one group as it stood at a revision or a
// deliberate manual request. An in-flight job cannot replace a newer result.
async function stampGroups(tx: Transaction, userId: string, subjectId: string, ids: string[], stamp: string,
  mode: "invalidate" | "missing" | "manual", changedMaterial?: Map<string, Set<string>>) {
  for (let i = 0; i < ids.length; i += 250) {
    const insert = tx.insert(objectiveGroups).values(ids.slice(i, i + 250).map(conceptId => ({
      userId, subjectId, conceptId, status: "stale", signature: "",
      data: { stamp, ...(changedMaterial ? { hidden: Object.fromEntries([...changedMaterial.get(conceptId)!].map(id => [id, true])) } : {}) },
    })));
    await insert.onConflictDoUpdate({
      target: [objectiveGroups.userId, objectiveGroups.subjectId, objectiveGroups.conceptId],
      // An extra citation leaves approved criteria in place. Unfinished groups
      // must require this revision's authorization before sending new quotes.
      ...(mode === "missing" ? { setWhere: inArray(objectiveGroups.status, ["stale", "needsReview"]) } : {}),
      set: {
        ...(mode === "manual" ? {} : { status: "stale" }),
        data: mode === "invalidate"
          ? sql`(${objectiveGroups.data} - 'jobID') || excluded.data || jsonb_build_object('hidden', coalesce(${objectiveGroups.data}->'hidden', '{}'::jsonb) || (excluded.data->'hidden'))`
          : sql`(${objectiveGroups.data} - 'jobID') || excluded.data`,
        updatedAt: new Date(),
      },
    });
  }
}

/** Called under the same subject lock as edits, imports and undo. Only mark
 * dependencies here. Source loading and all model work happen after commit. */
export async function invalidateObjectives(tx: Transaction, userId: string, subjectID: string, revisionID: string,
  before: LibraryEntity[], after: LibraryEntity[], changes: EntityChange[]) {
  const changed = new Set<string>(), touched = new Set<string>();
  // A correction or withdrawal can leave a claim's own JSON unchanged.
  // Restamp the dependencies in this transaction so even a running worker
  // cannot finish an earlier proof. Renaming a reading has no such effect.
  const withdrawn = new Set<string>();
  for (const { before: prior, after: next } of changes) {
    if (prior?.kind !== "material" || prior.isRetired) continue;
    const old = prior.fields as unknown as MaterialDraft;
    const current = next && !next.isRetired ? next.fields as unknown as MaterialDraft : undefined;
    const remaining = new Set(current?.parts.filter(p => canCitePart(p, current)).map(p => sourceKey(p.sourceID, p.segmentID)));
    for (const part of old.parts) {
      const key = sourceKey(part.sourceID, part.segmentID);
      if (canCitePart(part, old) && !remaining.has(key)) withdrawn.add(key);
    }
  }
  if (withdrawn.size) for (const r of before) {
    if (r.isRetired || !["concept", "fact", "connection"].includes(r.kind)) continue;
    const refs = [...jsonArray(r.fields.evidence), ...jsonArray(jsonObject(r.fields.inferenceReview ?? {}).evidence)];
    if (refs.map(jsonObject).some(ref => withdrawn.has(sourceKey(stringValue(ref.sourceID), stringValue(ref.segmentID))))) {
      changed.add(r.id);
      touched.add(r.id);
    }
  }
  for (const change of changes) {
    const record = (change.after ?? change.before)!;
    if (!["concept", "fact", "connection"].includes(record.kind)) continue;
    if (changedPremise(change)) { changed.add(record.id); touched.add(record.id); }
    else if (canonical(change.before?.fields.evidence ?? []) !== canonical(change.after?.fields.evidence ?? [])) touched.add(record.id);
  }
  if (!touched.size) return;
  const affected = new Map<string, Set<string>>(), missing = new Set<string>(), active = new Set<string>();
  for (const records of [before, after]) {
    const changedFacts = new Set<string>(), touchedFacts = new Set<string>();
    for (const r of records) if (!r.isRetired) {
      if (r.kind === "concept") {
        if (records === after) active.add(r.id);
        if (changed.has(r.id)) {
          if (!affected.has(r.id)) affected.set(r.id, new Set());
          affected.get(r.id)!.add(r.id);
        } else if (touched.has(r.id)) missing.add(r.id);
      }
      if (r.kind !== "fact") continue;
      if (changed.has(r.id) || changed.has(anchor(r))) changedFacts.add(r.id);
      if (touched.has(r.id) || touched.has(anchor(r))) touchedFacts.add(r.id);
    }
    for (const r of records) {
      if (r.isRetired || (r.kind !== "fact" && r.kind !== "connection")) continue;
      const id = anchor(r);
      for (const extra of jsonArray(r.fields.curriculumConceptIDs).map(stringValue)) {
        if (changed.has(extra) || changedFacts.has(r.id)) {
          if (!affected.has(extra)) affected.set(extra, new Set());
          affected.get(extra)!.add(r.id);
        } else if (touched.has(extra) || touchedFacts.has(r.id)) missing.add(extra);
      }
      if (changed.has(id) || changed.has(r.id) || (r.kind === "connection" && (changed.has(stringValue(r.fields.toConceptID))
        || jsonArray(r.fields.supportingFactIDs).some(key => changedFacts.has(stringValue(key)))))) {
        if (!affected.has(id)) affected.set(id, new Set());
        affected.get(id)!.add(r.id);
      } else if (touched.has(id) || touched.has(r.id) || (r.kind === "connection" && (touched.has(stringValue(r.fields.toConceptID))
        || jsonArray(r.fields.supportingFactIDs).some(key => touchedFacts.has(stringValue(key)))))) missing.add(id);
    }
  }
  const removed = [...affected.keys()].filter(id => !active.has(id));
  if (removed.length) await tx.delete(objectiveGroups).where(and(groupScope(userId, subjectID), inArray(objectiveGroups.conceptId, removed)));
  await stampGroups(tx, userId, subjectID, [...affected.keys()].filter(id => active.has(id)), revisionID, "invalidate", affected);
  await stampGroups(tx, userId, subjectID, [...missing].filter(id => active.has(id) && !affected.has(id)), revisionID, "missing");
}

async function available(tx: Transaction, userId: string, selection: AISelection) {
  if (selection.funding === "api") return selection.connectionID === null;
  if (selection.funding !== "chatgpt" || !selection.connectionID) return false;
  // This is a preflight only. AI admission rechecks activity on every request.
  // Disconnect acquires the connection before jobs, so never lock in reverse.
  const rows = await tx.select({ id: aiConnections.id }).from(aiConnections)
    .where(and(eq(aiConnections.userId, userId), eq(aiConnections.id, selection.connectionID), eq(aiConnections.status, "active")));
  return rows.length === 1;
}

async function enqueue(tx: Transaction, userId: string, subjectId: string, revisionID: string, selection: AISelection,
  scope: JSONObject, topicID: string | null) {
  // Only fold into work that has not been claimed, with the exact same
  // allowance, connection, model and reasoning selection.
  const [pending] = await tx.select().from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.subjectId, subjectId),
    eq(jobs.kind, "prepareObjectives"), ordinaryPreparation, eq(jobs.status, "queued"), eq(jobs.attempts, 0), eq(jobs.selection, selection),
    grouped ? sql`${jobs.input}->>'design' = 'criteria'` : sql`${jobs.input}->>'design' IS NULL`))
    .limit(1).for("update", { skipLocked: true });
  const merged = { ...jsonObject(pending?.input.scope ?? {}), ...scope };
  const input = { revisionID, scope: merged, topicID: topicID ?? pending?.input.topicID ?? null,
    ...(grouped && { design: "criteria" }) };
  const progress = { ...pending?.progress, stage: "preparingObjectives", total: Object.keys(merged).length };
  const job = pending
    ? requireValue((await tx.update(jobs).set({ input, progress, version: pending.version + 1, updatedAt: new Date() })
        .where(eq(jobs.id, pending.id)).returning())[0])
    : requireValue((await tx.insert(jobs).values({ userId, subjectId, kind: "prepareObjectives", input, progress,
        selection, aiConnectionId: selection.connectionID }).returning())[0]);
  await invalidate(tx, userId, "jobs", subjectId, job.version);
  return { jobID: job.id };
}

/** An explicit selection on this import is the only authorization for automatic
 * preparation. A disconnected provider leaves changed goals available on demand. */
export async function enqueueImportObjectives(tx: Transaction, userId: string, subjectID: string, revisionID: string, selection: AISelection) {
  const rows = await tx.select({ id: objectiveGroups.conceptId }).from(objectiveGroups)
    .where(and(groupScope(userId, subjectID), eq(objectiveGroups.status, "stale"), sql`${objectiveGroups.data}->>'stamp' = ${revisionID}`));
  if (!rows.length || !await available(tx, userId, selection)) return;
  return enqueue(tx, userId, subjectID, revisionID, tutorSelection(selection), Object.fromEntries(rows.map(r => [r.id, revisionID])), null);
}

export async function objectiveCatalog(tx: Transaction, userId: string, subjectID: string,
  mode: "prepare" | "list" | "tutor", conceptIDs?: string[], objectives?: string | ReadonlySet<string>) {
  // A bounded guided lesson only needs the groups containing its approved
  // steps. Keep the existing single-goal lookup for direct session reads.
  const ids = typeof objectives === "string" ? [objectives] : objectives && [...objectives];
  if (ids?.length === 0) return [];
  const rows = await tx.select({ id: entities.id, status: objectiveGroups.status,
    stamp: sql<string>`${objectiveGroups.data}->>'stamp'`,
    policy: sql<string>`${objectiveGroups.data}->>'policy'`,
    hidden: mode !== "prepare" ? sql<JSONObject>`coalesce(${objectiveGroups.data}->'hidden', '{}'::jsonb)` : sql<JSONObject>`'{}'::jsonb`,
    parts: mode !== "prepare" ? sql<ObjectivePart[]>`coalesce(${objectiveGroups.data}->'parts', '[]'::jsonb)` : sql<ObjectivePart[]>`'[]'::jsonb`,
    recheck: mode === "tutor" ? sql<string[]>`coalesce(${objectiveGroups.data}->'recheck', '[]'::jsonb)` : sql<string[]>`'[]'::jsonb`,
    label: mode === "tutor" ? sql<string>`concat_ws(' ', ${entities.record}->'fields'->>'name', ${entities.record}->'fields'->>'aliases')` : sql<string>`''`,
  }).from(entities).leftJoin(objectiveGroups, and(groupScope(userId, subjectID), eq(objectiveGroups.conceptId, entities.id)))
    .where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectID), eq(entities.kind, "concept"),
      sql`${entities.record}->>'isRetired' = 'false'`, conceptIDs && inArray(entities.id, conceptIDs),
      ids && or(...ids.map(id => sql`${objectiveGroups.data} @> ${JSON.stringify({ parts: [{ objectives: [{ id }] }] })}::jsonb`))))
    .orderBy(entities.id);
  return rows.map(({ id, label, stamp, ...row }) => {
    // A group stamped for the first time has no published policy yet, but
    // the stamp still protects the queued or running work from replacement.
    return { id, label, stamp, row: row.policy === objectivePolicy ? row : undefined };
  });
}

export class ObjectiveService {
  constructor(readonly db: Database, readonly ai: AIService, readonly queue: JobQueue) {}

  async list(userId: string, subjectID: string): Promise<SubjectObjectives> {
    return this.db.transaction(async tx => {
      const subject = await ownedSubject(tx, userId, subjectID);
      const result: SubjectObjectives = { subjectID, revisionID: subject.revisionId, objectives: [], pendingConceptIDs: [], issueConceptIDs: [] };
      for (const { id, row } of await objectiveCatalog(tx, userId, subjectID, "list")) {
        if (!row || row.status === "stale") result.pendingConceptIDs.push(id);
        if (!row) continue;
        if (row.status === "needsReview") result.issueConceptIDs.push(id);
        // A new claim in the same concept should not take existing checked
        // objectives offline. Hide only goals that depend on changed material.
        result.objectives.push(...visibleObjectives(row.parts, row.hidden));
      }
      return result;
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }

  async prepare(userId: string, subjectID: string, operationID: string, selection: AISelection, topicID: string | null, conceptIDs?: string[]) {
    if (conceptIDs && (!conceptIDs.length || conceptIDs.length > 12)) {
      throw new DomainError("INVALID_REQUEST", "Choose between 1 and 12 concepts.");
    }
    // Keep the original operation fingerprint for existing subject-wide clients.
    const scope = conceptIDs && [...new Set(conceptIDs)].sort();
    const input = { action: "prepareObjectives", subjectID, selection, topicID, ...(scope && { conceptIDs: scope }) };
    const effective = tutorSelection(selection);
    return mutation(this.db, userId, operationID, input, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true);
      if (topicID) {
        const members = requireValue(await objectiveTopicConcepts(tx, userId, subjectID, topicID), "This topic is unavailable.");
        if (scope?.some(id => !members.has(id))) throw new DomainError("NOT_FOUND", "A selected concept is unavailable in this topic.", 404);
      }
      if (!await available(tx, userId, selection)) throw new DomainError("AI_DISCONNECTED", "Choose an active AI connection to prepare learning objectives.", 409);
      const entries = await objectiveCatalog(tx, userId, subjectID, "prepare", scope);
      if (scope && entries.length !== scope.length) throw new DomainError("NOT_FOUND", "A selected concept is unavailable.", 404);
      const candidates = entries.filter(({ row }) => !row || row.status === "stale" || row.status === "needsReview");
      if (scope && !candidates.length) return { jobID: null };
      const active = await tx.select({ status: jobs.status, attempts: jobs.attempts, selection: jobs.selection, input: jobs.input }).from(jobs).where(and(eq(jobs.userId, userId),
        eq(jobs.subjectId, subjectID), eq(jobs.kind, "prepareObjectives"), ordinaryPreparation,
        inArray(jobs.status, ["queued", "running", "paused", "blocked"]))).for("update");
      if (active.some(job => {
        if (job.status === "queued" && job.attempts === 0 && canonical(job.selection) === canonical(effective) &&
            job.input.design === (grouped ? "criteria" : undefined)) return false;
        const jobScope = jsonObject(job.input.scope);
        return candidates.some(({ id, stamp }) => stamp && jobScope[id] === stamp);
      })) {
        throw new DomainError("OBJECTIVES_ACTIVE", "Finish or cancel the current objective preparation before starting another.", 409);
      }
      const ids = candidates.map(({ id }) => id);
      const stamp = randomUUID();
      await stampGroups(tx, userId, subjectID, ids, stamp, "manual");
      return enqueue(tx, userId, subjectID, subject.revisionId, effective, Object.fromEntries(ids.map(id => [id, stamp])), topicID);
    });
  }

  // Explicit maintenance operation only. No import, session or ordinary
  // preparation can authorize or merge into this separate AI request.
  async prepareActivities(userId: string, subjectID: string, operationID: string, selection: AISelection,
    conceptIDs: string[], fillMissing = false) {
    const parsed = uuid.array().min(1).max(64).safeParse(conceptIDs);
    const choice = selectionSchema.safeParse(selection);
    if (!parsed.success || !choice.success) throw new DomainError("INVALID_REQUEST", "Choose an AI connection and 1 to 64 concepts.");
    const ids = [...new Set(parsed.data)].sort();
    const options = fillMissing ? { fillMissing: true } : {};
    return mutation(this.db, userId, operationID, { action: "prepareActivities", subjectID, selection: choice.data,
      conceptIDs: ids, ...options }, async tx => {
      const { revisionId: revisionID } = await ownedSubject(tx, userId, subjectID, true);
      if (!await available(tx, userId, choice.data)) throw new DomainError("AI_DISCONNECTED", "Choose an active AI connection.", 409);
      const goals = await activityTargets(tx, userId, subjectID, ids);
      const scope = Object.fromEntries(goals.map(g => [g.conceptID, g.stamp]));
      if (ids.some(id => !scope[id])) throw new DomainError("OBJECTIVES_NOT_READY", "Each selected concept needs a current verified objective.", 409);
      const active = await tx.select({ input: jobs.input }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.subjectId, subjectID),
        eq(jobs.kind, "prepareObjectives"), inArray(jobs.status, ["queued", "running", "paused", "blocked"])));
      if (active.some(({ input }) => {
        if (input.purpose === "activities" && input.revisionID !== revisionID) return false;
        const other = jsonObject(input.scope);
        return ids.some(id => other[id] === scope[id]);
      })) throw new DomainError("OBJECTIVES_ACTIVE", "Finish or cancel preparation for these concepts first.", 409);
      const targets = goals.filter(g => !fillMissing || !g.hasOpening || !g.hasTeaching)
        .map(({ conceptID, key, prior }) => ({ conceptID, key, prior }));
      if (!targets.length) return { jobID: null };
      const input = { purpose: "activities", revisionID, scope, targets, ...options };
      const progress = { stage: "preparingObjectives", purpose: "activities", completed: 0, total: targets.length };
      const job = requireValue((await tx.insert(jobs).values({ userId, subjectId: subjectID, kind: "prepareObjectives", input, progress,
        selection: tutorSelection(choice.data), aiConnectionId: choice.data.connectionID }).returning({ id: jobs.id, version: jobs.version }))[0]);
      await invalidate(tx, userId, "jobs", subjectID, job.version);
      return { jobID: job.id };
    });
  }

  async generate(job: ClaimedJob, signal: AbortSignal) {
    // Resumed work can have been enqueued by an older release.
    const selected = { ...job, selection: tutorSelection(requireValue(job.selection)) };
    if (job.input.purpose === "activities") return refreshActivities(this.ai, this.queue, selected, signal);
    await prepareObjectives(this.db, this.ai, this.queue, selected, signal);
  }
}
