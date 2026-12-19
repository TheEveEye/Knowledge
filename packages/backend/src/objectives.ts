import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AISelection, EntityChange, JSONObject, LibraryEntity, SubjectObjectives } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { Database, Transaction } from "./database.js";
import { canonical, DomainError, invalidate, jsonArray, jsonObject, mutation, ownedSubject, requireValue, stringValue } from "./core.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { aiConnections, entities, jobs, objectiveGroups } from "./schema.js";
import { objectivePolicy, visibleObjectives, type ObjectivePart } from "./objectives-design.js";
import { prepareObjectives } from "./objectives-worker.js";

const groupScope = (userId: string, subjectID: string) => and(eq(objectiveGroups.userId, userId), eq(objectiveGroups.subjectId, subjectID));
const anchor = (r: LibraryEntity) => stringValue(r.kind === "connection" ? r.fields.fromConceptID : r.fields.conceptID);

function changedPremise({ before, after }: EntityChange) {
  if (!before || !after || before.isRetired !== after.isRetired || before.redirectID !== after.redirectID) return true;
  const fields = before.kind === "concept" ? ["name", "aliases", "explanation", "reviewNote"]
    : ["kind", "statement", "qualifications", "explanation", "conceptID", "fromConceptID", "toConceptID",
      "supportingFactIDs", "isInferred", "inferenceReview", "reviewNote"];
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
    eq(jobs.kind, "prepareObjectives"), eq(jobs.status, "queued"), eq(jobs.attempts, 0), eq(jobs.selection, selection)))
    .limit(1).for("update", { skipLocked: true });
  const merged = { ...jsonObject(pending?.input.scope ?? {}), ...scope };
  const input = { revisionID, scope: merged, topicID: topicID ?? pending?.input.topicID ?? null };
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
  return enqueue(tx, userId, subjectID, revisionID, selection, Object.fromEntries(rows.map(r => [r.id, revisionID])), null);
}

async function catalog(tx: Transaction, userId: string, subjectID: string, includeObjectives: boolean) {
  const entries = await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectID),
    eq(entities.kind, "concept"), sql`${entities.record}->>'isRetired' = 'false'`)).orderBy(entities.id);
  const saved = await tx.select({ id: objectiveGroups.conceptId, status: objectiveGroups.status,
    stamp: sql<string>`${objectiveGroups.data}->>'stamp'`,
    policy: sql<string>`${objectiveGroups.data}->>'policy'`,
    hidden: includeObjectives ? sql<JSONObject>`coalesce(${objectiveGroups.data}->'hidden', '{}'::jsonb)` : sql<JSONObject>`'{}'::jsonb`,
    parts: includeObjectives ? sql<ObjectivePart[]>`coalesce(${objectiveGroups.data}->'parts', '[]'::jsonb)` : sql<ObjectivePart[]>`'[]'::jsonb`,
  }).from(objectiveGroups).where(groupScope(userId, subjectID));
  const byID = new Map(saved.filter(row => row.policy === objectivePolicy).map(row => [row.id, row]));
  return entries.map(({ id }) => ({ id, row: byID.get(id) }));
}

export class ObjectiveService {
  constructor(readonly db: Database, readonly ai: AIService, readonly queue: JobQueue) {}

  async list(userId: string, subjectID: string): Promise<SubjectObjectives> {
    return this.db.transaction(async tx => {
      const subject = await ownedSubject(tx, userId, subjectID);
      const result: SubjectObjectives = { subjectID, revisionID: subject.revisionId, objectives: [], pendingConceptIDs: [], issueConceptIDs: [] };
      for (const { id, row } of await catalog(tx, userId, subjectID, true)) {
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

  async prepare(userId: string, subjectID: string, operationID: string, selection: AISelection, topicID: string | null) {
    return mutation(this.db, userId, operationID, { action: "prepareObjectives", subjectID, selection, topicID }, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true);
      if (topicID) requireValue((await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.userId, userId),
        eq(entities.subjectId, subjectID), eq(entities.id, topicID), eq(entities.kind, "topic"), sql`${entities.record}->>'isRetired' = 'false'`)))[0],
        "This topic is unavailable.");
      if (!await available(tx, userId, selection)) throw new DomainError("AI_DISCONNECTED", "Choose an active AI connection to prepare learning objectives.", 409);
      const candidates = (await catalog(tx, userId, subjectID, false))
        .filter(({ row }) => !row || row.status === "stale" || row.status === "needsReview");
      const active = await tx.select({ status: jobs.status, selection: jobs.selection, input: jobs.input }).from(jobs).where(and(eq(jobs.userId, userId),
        eq(jobs.subjectId, subjectID), eq(jobs.kind, "prepareObjectives"), inArray(jobs.status, ["queued", "running", "paused", "blocked"]))).for("update");
      if (active.some(job => {
        if (job.status === "queued" && canonical(job.selection) === canonical(selection)) return false;
        const scope = jsonObject(job.input.scope);
        return candidates.some(({ id, row }) => row && scope[id] === row.stamp);
      })) {
        throw new DomainError("OBJECTIVES_ACTIVE", "Finish or cancel the current objective preparation before starting another.", 409);
      }
      const ids = candidates.map(({ id }) => id);
      const stamp = randomUUID();
      await stampGroups(tx, userId, subjectID, ids, stamp, "manual");
      return enqueue(tx, userId, subjectID, subject.revisionId, selection, Object.fromEntries(ids.map(id => [id, stamp])), topicID);
    });
  }

  async generate(job: ClaimedJob, signal: AbortSignal) {
    await prepareObjectives(this.db, this.ai, this.queue, job, signal);
  }
}
