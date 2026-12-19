import { and, eq, inArray, sql } from "drizzle-orm";
import type { LibraryEntity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { Database, Transaction } from "./database.js";
import { hash, invalidate, jsonArray, jsonObject, ownedSubject, requireValue, stringValue } from "./core.js";
import { importMetrics, recordImportReuse, withImportBatch, withImportStage } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { designObjectives, objectiveInputs, objectivePolicy, objectiveText, recordObjectives, sourceKey, type ObjectiveGroup, type ObjectiveHistory, type ObjectiveInput } from "./objectives-design.js";
import { entities, jobs, objectiveGroups, passages, recallMaterials, sources } from "./schema.js";
import { asJSON } from "./structured.js";

type Scope = Record<string, string>;
type StoredHistory = Pick<ObjectiveHistory, "parts" | "recheck"> & Partial<Pick<ObjectiveHistory, "identities">>;
const active = (job: ClaimedJob) => and(eq(entities.userId, job.userId), eq(entities.subjectId, job.subjectId),
  sql`${entities.record}->>'isRetired' = 'false'`);
const groupScope = (job: ClaimedJob) => and(eq(objectiveGroups.userId, job.userId), eq(objectiveGroups.subjectId, job.subjectId));

async function priority(tx: Transaction, job: ClaimedJob) {
  const topic = stringValue(job.input.topicID);
  if (!topic) return new Set<string>();
  const rows = await tx.select({ entry: entities.record }).from(entities)
    .where(and(active(job), inArray(entities.kind, ["topic", "placement"])));
  const parents = new Map(rows.filter(r => r.entry.kind === "topic").map(({ entry }) => [entry.id, stringValue(entry.fields.parentID)]));
  const high = new Set<string>();
  for (const { entry } of rows) if (entry.kind === "placement") {
    let id = stringValue(entry.fields.topicID);
    for (let depth = 0; id && depth < 3; depth++) {
      if (id === topic) { high.add(stringValue(entry.fields.conceptID)); break; }
      id = parents.get(id) ?? "";
    }
  }
  return high;
}

// Only fetch the scoped claims, their support and the passages they cite.
// The joins enforce both owner and subject even for IDs from stored JSON.
async function material(tx: Transaction, job: ClaimedJob, ids: string[], revisionID: string) {
  const rows = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), inArray(entities.kind, ["fact", "connection"]),
    inArray(sql<string>`coalesce(${entities.record}->'fields'->>'conceptID', ${entities.record}->'fields'->>'fromConceptID')`, ids)));
  const claims = new Map(rows.map(({ entry }) => [entry.id, entry]));
  const supporting = new Set(rows.flatMap(({ entry }) => jsonArray(entry.fields.supportingFactIDs).map(stringValue).filter(id => id && !claims.has(id))));
  if (supporting.size) {
    const facts = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), eq(entities.kind, "fact"),
      inArray(entities.id, [...supporting])));
    for (const { entry } of facts) claims.set(entry.id, entry);
  }
  const conceptIDs = new Set(ids), references = new Map<string, { source: string; segment: string }>();
  for (const { fields } of claims.values()) {
    for (const id of [fields.conceptID, fields.fromConceptID, fields.toConceptID]) if (typeof id === "string") conceptIDs.add(id);
  }
  const concepts = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), eq(entities.kind, "concept"),
    inArray(entities.id, [...conceptIDs])));
  const records: LibraryEntity[] = [...claims.values(), ...concepts.map(r => r.entry)];
  for (const { fields } of records) {
    const review = jsonObject(fields.inferenceReview ?? {});
    for (const raw of [...jsonArray(fields.evidence), ...jsonArray(review.evidence)]) {
      const ref = jsonObject(raw), source = stringValue(ref.sourceID), segment = stringValue(ref.segmentID);
      references.set(sourceKey(source, segment), { source, segment });
    }
  }
  const originals = new Map<string, string>();
  if (references.size) {
    const cited = await tx.select({ source: passages.sourceId, segment: passages.id, text: passages.text }).from(passages)
      .innerJoin(sources, and(eq(sources.userId, passages.userId), eq(sources.subjectId, passages.subjectId), eq(sources.id, passages.sourceId)))
      .where(and(eq(passages.userId, job.userId), eq(passages.subjectId, job.subjectId), eq(sources.status, "ready"),
        sql`(${passages.sourceId}::text, ${passages.id}) IN (SELECT source, segment FROM jsonb_to_recordset(${JSON.stringify([...references.values()])}::jsonb) AS refs(source text, segment text))`));
    for (const p of cited) originals.set(sourceKey(p.source, p.segment), objectiveText(p.text));
  }
  // Verified Recall plans, if available, are compact planning hints only.
  // Never read targets, histories, questions or grades, or wait for Recall.
  const hints = new Map<string, string[]>();
  if (claims.size) {
    const prepared = await tx.select({ id: recallMaterials.entityId,
      meanings: sql<string[]>`${recallMaterials.snapshot}->'learningPlan'->'essentialMeanings'`,
    }).from(recallMaterials).where(and(eq(recallMaterials.userId, job.userId), eq(recallMaterials.subjectId, job.subjectId),
      eq(recallMaterials.revisionId, revisionID), eq(recallMaterials.status, "ready"), inArray(recallMaterials.entityId, [...claims.keys()])));
    for (const p of prepared) if (Array.isArray(p.meanings)) hints.set(p.id, p.meanings.filter(x => typeof x === "string").slice(0, 3));
  }
  return { records, originals, hints };
}

async function snapshot(db: Database, job: ClaimedJob, scope: Scope) {
  const { ids, previous, records, originals, hints, issues, current } = await db.transaction(async tx => {
    const subject = await ownedSubject(tx, job.userId, job.subjectId);
    const rows = await tx.select({ conceptId: objectiveGroups.conceptId, status: objectiveGroups.status,
      stamp: sql<string>`${objectiveGroups.data}->>'stamp'`, policy: sql<string>`${objectiveGroups.data}->>'policy'`,
      jobID: sql<string>`${objectiveGroups.data}->>'jobID'`,
      data: sql<StoredHistory | null>`CASE WHEN ${objectiveGroups.status} IN ('ready', 'empty') THEN NULL ELSE ${objectiveGroups.data} END`,
    }).from(objectiveGroups).where(and(groupScope(job), inArray(objectiveGroups.conceptId, Object.keys(scope))));
    const ids: string[] = [], previous = new Map<string, ObjectiveHistory>();
    let issues = 0, current = 0;
    for (const row of rows) {
      if (row.stamp !== scope[row.conceptId]) continue;
      current++;
      const resuming = row.jobID === job.id;
      if (row.policy === objectivePolicy) {
        if (row.status === "ready" || row.status === "empty") continue;
        if (resuming && row.status === "needsReview") { issues++; continue; }
        if (row.data) previous.set(row.conceptId, { ...row.data, resuming, identities: row.data.identities ?? {} });
      }
      ids.push(row.conceptId);
    }
    if (!ids.length) return { ids, previous, records: [], originals: new Map<string, string>(), hints: new Map<string, string[]>(), issues, current };
    const high = await priority(tx, job);
    ids.sort((a,b) => Number(high.has(b)) - Number(high.has(a)) || a.localeCompare(b));
    return { ids, previous, ...await material(tx, job, ids, subject.revisionId), issues, current };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  // Release the database connection before hashing and packing the evidence.
  return { groups: objectiveInputs(ids, records, originals, previous), hints, issues, current };
}

interface Work { group: ObjectiveGroup; input: ObjectiveInput | null }
function batches(groups: ObjectiveGroup[]) {
  const result: Work[][] = [];
  let batch: Work[] = [], bytes = 0;
  for (const group of groups) for (const input of group.parts.length ? group.parts : [null]) {
    const size = input ? Buffer.byteLength(JSON.stringify(input.data)) : 0;
    if (batch.length && (batch.length >= 5 || bytes + size > 48_000)) {
      result.push(batch); batch = []; bytes = 0;
    }
    batch.push({ group, input }); bytes += size;
  }
  if (batch.length) result.push(batch);
  return result;
}

/** Approved parts are the durable checkpoint. A retry or cooperative yield
 * resumes missing parts only. A superseded stamp can never publish a goal. */
export async function prepareObjectives(db: Database, ai: AIService, queue: JobQueue, job: ClaimedJob, signal: AbortSignal) {
  const selection = requireValue(job.selection), scope = jsonObject(job.input.scope) as Scope;
  const total = Object.keys(scope).length;
  const state = await withImportStage("objectives_sources", () => snapshot(db, job, scope));
  const work = batches(state.groups), remaining = new Map(state.groups.map(g => [g.conceptID, Math.max(g.parts.length, 1)]));
  const obsolete = new Set<string>();
  const offset = Number(job.checkpoint.batches ?? 0);
  let issues = state.issues, completed = total - state.groups.length, superseded = total - state.current;
  const progress = () => ({ stage: "preparingObjectives", completed, total, issues, superseded });
  recordImportReuse("objectives_plan", state.groups.reduce((n, g) => n + g.accepted.length, completed - superseded));
  if (work.length) await queue.report(job, progress());
  for (let start = 0; start < work.length;) {
    signal.throwIfAborted();
    // Keep the first response independent of a slower second batch. The shared
    // provider limiter also bounds requests across different users and jobs.
    const wave = work.slice(start, start + (start ? 2 : 1));
    const ids = [...new Set(wave.flat().map(w => w.group.conceptID))];
    const currentGroups = () => queue.fenced(job, async tx => {
      const current = await tx.select({ id: objectiveGroups.conceptId, stamp: sql<string>`${objectiveGroups.data}->>'stamp'` })
        .from(objectiveGroups).where(and(groupScope(job), inArray(objectiveGroups.conceptId, ids)));
      return new Set(current.filter(row => row.stamp === scope[row.id]).map(row => row.id));
    });
    const live = await currentGroups();
    const markObsolete = (id: string) => {
      if (!obsolete.has(id)) { obsolete.add(id); superseded++; completed++; }
    };
    for (const id of ids) if (!live.has(id)) markObsolete(id);
    const results = await Promise.allSettled(wave.map((batch, index) => withImportBatch(offset + start + index, async () => {
      const entries = batch.filter(w => live.has(w.group.conceptID));
      const inputs = entries.flatMap(w => w.input ? [w.input] : []);
      const parts = inputs.length ? await designObjectives(ai, job.userId, selection, inputs, signal, state.hints, currentGroups) : [];
      return { entries, parts };
    })));
    signal.throwIfAborted();
    const changed = new Set<ObjectiveGroup>();
    for (const result of results) if (result.status === "fulfilled") {
      let next = 0;
      for (const { group, input } of result.value.entries) {
        if (input) recordObjectives(group, requireValue(result.value.parts[next++]));
        remaining.set(group.conceptID, remaining.get(group.conceptID)! - 1);
        changed.add(group);
      }
    }
    start += wave.length;
    await queue.fenced(job, async (tx, current) => {
      let published = false;
      for (const group of changed) {
        const id = group.conceptID, stamp = scope[id]!, done = remaining.get(id) === 0;
        const issue = group.issue || group.recheck.size > 0 || group.accepted.some(p => p.unresolved.length);
        const status = !done ? "stale" : issue ? "needsReview" : group.accepted.some(p => p.objectives.length) ? "ready" : "empty";
        const data = { stamp, policy: objectivePolicy, jobID: job.id, parts: asJSON(group.accepted), recheck: [...group.recheck],
          ...(done ? {} : { identities: group.identities }) };
        const saved = await tx.update(objectiveGroups).set({ status, data, updatedAt: new Date(),
          signature: hash([objectivePolicy, id, group.accepted.map(p => p.signature).sort()]),
        }).where(and(groupScope(job), eq(objectiveGroups.conceptId, id), sql`${objectiveGroups.data}->>'stamp' = ${stamp}`))
          .returning({ id: objectiveGroups.conceptId });
        if (!saved.length) markObsolete(id);
        else {
          published = true;
          if (done) { completed++; if (issue) issues++; }
        }
      }
      const version = current.version + 1;
      await tx.update(jobs).set({ progress: { ...current.progress, ...progress(), ...importMetrics() },
        checkpoint: { batches: offset + start }, version, updatedAt: new Date() }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, "objectiveProgress", job.subjectId, version);
      if (published) await invalidate(tx, job.userId, "objectives", job.subjectId, version);
    }, "checkpoint");
    // A provider error must not discard the sibling batch's checked results.
    for (const result of results) if (result.status === "rejected") throw result.reason;
    if (start < work.length && await queue.yieldToForeground(job)) return;
  }
  signal.throwIfAborted();
  await queue.complete(job, async tx => {
    if (!work.length) await tx.update(jobs).set({ progress: { ...job.progress, ...progress() } }).where(eq(jobs.id, job.id));
  });
}
