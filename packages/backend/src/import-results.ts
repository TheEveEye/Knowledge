import { and, eq, sql } from "drizzle-orm";
import type { JSONObject, JSONValue, SourcePassage } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { DomainError, hash, invalidate, jsonArray, jsonObject, requireValue } from "./core.js";
import type { DraftEntry } from "./imports.js";
import { importMetrics } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { importBatchResults as results, imports, jobs } from "./schema.js";

type Batch = { index: number; required: SourcePassage[] };
type Owner = { userId: string; subjectId: string; importId: string };
const owned = (o: Owner) => and(eq(results.userId, o.userId), eq(results.subjectId, o.subjectId), eq(results.importId, o.importId));
const digest = (batch: Batch, data: JSONObject) => hash({ index: batch.index, required: batch.required, data });

/** Legacy jobs already own their accepted results inline. Never reinterpret
 * their passage ranges or ask the provider to repeat an accepted batch. */
export async function restoreBatches(db: Database, job: ClaimedJob, batches: Batch[]): Promise<JSONObject> {
  const found = { ...jsonObject(job.checkpoint.batches ?? {}) };
  const signatures = jsonObject(job.checkpoint.acceptedBatches ?? {});
  if (!Object.keys(signatures).length) return found;
  const records = await db.select().from(results).where(owned({ ...job, importId: requireValue(job.importId) }));
  for (const r of records) {
    const batch = batches[r.batchIndex];
    if (!batch || r.signature !== signatures[String(r.batchIndex)] || r.signature !== digest(batch, r.data)) {
      throw new DomainError("INVALID_CHECKPOINT", "An accepted section no longer matches the original passages. The saved results were kept.");
    }
    found[String(r.batchIndex)] = r.data;
  }
  if (Object.keys(signatures).some(key => !found[key])) throw new DomainError("INVALID_CHECKPOINT", "An accepted section is unavailable. The remaining work was kept.");
  return found;
}

/** Publish the result, its recovery marker and the progress row atomically.
 * The job lease and the subject lock also fence pause, discard and deletion. */
export async function acceptBatch(queue: JobQueue, job: ClaimedJob, batch: Batch, data: JSONObject, checkpoint: JSONObject, progress: JSONObject) {
  const signature = digest(batch, data), key = String(batch.index);
  const markers = await queue.fenced(job, async (tx, current) => {
    // A previous COMMIT may have succeeded even if the acknowledgement
    // failed to reach this worker. Never overwrite another durable marker.
    const updated = { ...jsonObject(current.checkpoint.acceptedBatches ?? {}), [key]: signature };
    await tx.insert(results).values({ userId: job.userId, subjectId: job.subjectId, importId: requireValue(job.importId),
      batchIndex: batch.index, data, signature });
    await tx.update(jobs).set({ checkpoint: { ...checkpoint, acceptedBatches: updated }, progress: { ...current.progress, ...progress, ...importMetrics() },
      version: current.version + 1, updatedAt: new Date() }).where(eq(jobs.id, current.id));
    await invalidate(tx, current.userId, "importProgress", current.subjectId, current.version + 1);
    return updated;
  }, "checkpoint");
  checkpoint.acceptedBatches = markers;
}

/** Once published for review the versioned draft replaces the provisional sections. */
export async function finishBatches(tx: Transaction, job: ClaimedJob) {
  await tx.delete(results).where(owned({ userId: job.userId, subjectId: job.subjectId, importId: requireValue(job.importId) }));
  // Completed jobs appear in every subject snapshot. Drop the historical
  // stream and section samples once the reviewed draft owns the content.
  await tx.update(jobs).set({ checkpoint: {}, progress: { stage: "review", ...importMetrics() } }).where(eq(jobs.id, job.id));
}

/** Read one accepted section only. Neither model previews nor pending repair
 * results are consulted. A source recheck must not expose an earlier draft. */
export async function readImportBatch(db: Database, userId: string, importID: string, index: number): Promise<{ index: number; entries: DraftEntry[]; coverage: JSONValue[] }> {
  if (!Number.isSafeInteger(index) || index < 0) throw new DomainError("INVALID_BATCH", "Choose an available section.");
  const key = String(index);
  const row = requireValue((await db.select({ data: results.data, signature: results.signature,
    marker: sql<string | null>`${jobs.checkpoint}->'acceptedBatches'->>${key}::text`,
    legacy: sql<JSONObject | null>`${jobs.checkpoint}->'batches'->${key}::text`,
  }).from(imports).innerJoin(jobs, and(eq(jobs.importId, imports.id), eq(jobs.userId, imports.userId), eq(jobs.subjectId, imports.subjectId)))
    .leftJoin(results, and(eq(results.userId, imports.userId), eq(results.subjectId, imports.subjectId), eq(results.importId, imports.id), eq(results.batchIndex, index)))
    .where(and(eq(imports.userId, userId), eq(imports.id, importID), eq(imports.status, "processing"),
      eq(jobs.kind, "import"), sql`${jobs.status} <> 'completed'`,
      sql`${jobs.input}->>'inputVersion' = ${imports.version}::text`,
      sql`${jobs.input}->>'recheck' IS DISTINCT FROM 'true'`)).limit(1))[0], "This draft is no longer processing.");
  const data = requireValue(row.marker ? row.marker === row.signature ? row.data : null : row.legacy, "This section is not ready.");
  return { index, entries: jsonArray(data.entries) as unknown as DraftEntry[], coverage: jsonArray(data.coverage) };
}
