import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { AISelection, JSONObject, Job } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { DomainError, invalidate, mutation, ownedSubject, requireValue } from "./core.js";
import { currentWorkerLease, importMetrics, recordImportExit, recordImportWrite } from "./import-work.js";
import { imports, jobs, sources, workerHeartbeats } from "./schema.js";
import { tutorSelection } from "./tutor-model.js";

export type ClaimedJob = typeof jobs.$inferSelect & { leaseId: string; queueMs?: number };
// The job heartbeat may be a few seconds behind a pause, cancellation or
// change of funding. Serialize admission with those writes, without holding
// the lock during a provider request or serializing parallel readers.
export async function guardWorkerAdmission(tx: Transaction, userId: string) {
  const lease = currentWorkerLease();
  if (!lease) return;
  const active = lease.userId === userId && (await tx.select({ expiresAt: jobs.leaseExpiresAt }).from(jobs)
    .where(and(eq(jobs.id, lease.id), eq(jobs.userId, userId), eq(jobs.leaseId, lease.leaseId), eq(jobs.status, "running"))).for("share"))[0];
  if (!active || !active.expiresAt || active.expiresAt <= new Date()) {
    const error = new DomainError("LEASE_LOST", "Processing ownership changed.", 409);
    lease.controller.abort(error);
    throw error;
  }
}
const runnable = (now: Date) => and(lt(jobs.availableAt, now),
  or(eq(jobs.status, "queued"), and(eq(jobs.status, "running"), or(isNull(jobs.leaseExpiresAt), lt(jobs.leaseExpiresAt, now)))));
const progressResource = (job: ClaimedJob) => job.kind === "import" || job.kind === "prepareCommit" ? "importProgress"
  : job.kind === "prepareObjectives" ? "objectiveProgress" : "jobs";
function finalMetrics() {
  const metrics = importMetrics();
  // Completion callbacks can write their own terminal progress (e.g. review
  // required). Merge into that row, never the pre-callback copy.
  return metrics.importMetrics ? { progress: sql`${jobs.progress} || ${JSON.stringify(metrics)}::jsonb` } : {};
}
type JobRow = typeof jobs.$inferSelect;
const preparingSource = (job: JobRow) => job.kind === "extract" ||
  (job.kind === "import" && job.progress.stage === "preparingSource" && !job.checkpoint.batchPlan);
async function setPreparationError(tx: Transaction, job: JobRow, error: string | null) {
  // Read the current fenced checkpoint: the original claim can predate a successful
  // parse and a later model failure must never mark a ready source as unreadable.
  const sourceID = job.input.sourceID;
  if (!preparingSource(job) || typeof sourceID !== "string") return;
  const changed = await tx.update(sources).set({ status: error === null ? "uploaded" : "failed", error })
    .where(and(eq(sources.userId, job.userId), eq(sources.subjectId, job.subjectId), eq(sources.id, sourceID),
      error === null ? eq(sources.status, "failed") : inArray(sources.status, ["uploaded", "failed"]))).returning({ id: sources.id });
  if (changed.length) await invalidate(tx, job.userId, "sources", job.subjectId, 1);
}
const initialImport = (job: JobRow) => job.kind === "import" && !!job.importId && job.input.importID === job.importId && job.input.recheck !== true;
function differentSelection(a: AISelection, b: AISelection) {
  return a.funding !== b.funding || a.connectionID?.toLowerCase() !== b.connectionID?.toLowerCase() || a.model !== b.model || a.reasoning !== b.reasoning;
}
// The subject and job are already locked. Never revive work for a different
// draft version, replace another active operation, or discard accepted batches.
async function controlImport(tx: Transaction, job: JobRow, status: Job["status"], changedSelection: AISelection | null) {
  const owned = and(eq(imports.id, requireValue(job.importId)), eq(imports.userId, job.userId), eq(imports.subjectId, job.subjectId));
  const draft = requireValue((await tx.select({ id: imports.id, version: imports.version, status: imports.status, sourceId: imports.sourceId })
    .from(imports).where(owned).for("update"))[0]);
  if (draft.status === "saved") throw new DomainError("IMPORT_SAVED", "This import has already been saved.", 409);
  if (job.kind !== "import" && job.kind !== "prepareCommit") return;
  const recheck = job.kind === "import" && job.input.recheck === true;
  if (status !== "queued" && !(status === "cancelled" && recheck)) return;
  if (job.input.inputVersion !== draft.version || draft.status !== (job.kind === "prepareCommit" ? "review" : "processing")) {
    throw new DomainError("VERSION_CONFLICT", "The draft changed. Refresh it before continuing.", 409);
  }
  if (status === "cancelled") {
    // A recheck has not published its edits yet. Restore the original draft.
    await tx.update(imports).set({ status: "review", version: draft.version + 1, updatedAt: new Date() }).where(owned);
    await invalidate(tx, job.userId, "imports", job.subjectId, draft.version + 1);
    return;
  }
  const competing = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.userId, job.userId), eq(jobs.subjectId, job.subjectId),
    eq(jobs.importId, draft.id), ne(jobs.id, job.id), inArray(jobs.status, ["queued", "running", "paused", "blocked"]))).limit(1);
  if (competing.length) throw new DomainError("JOB_ACTIVE", "Another operation is already using this draft.", 409);
  if (job.status === "cancelled") {
    // A new upload can be cancelled before it has passages. Existing-source
    // imports have no sourceID in their job input and require a ready source.
    const source = (await tx.select({ status: sources.status }).from(sources).where(and(eq(sources.userId, job.userId),
      eq(sources.subjectId, job.subjectId), eq(sources.id, draft.sourceId))).for("share"))[0];
    if (!source || (job.input.sourceID !== undefined && job.input.sourceID !== draft.sourceId)
      || (preparingSource(job) ? job.input.sourceID !== draft.sourceId || !["uploaded", "failed"].includes(source.status) : source.status !== "ready")) {
      throw new DomainError("SOURCE_NOT_READY", "The original source is unavailable. Refresh this import before continuing.", 409);
    }
  }
  if (changedSelection && !recheck) {
    // The same version still describes the same draft. A new funding/model
    // choice never carries a prior grant for automatic objective preparation.
    await tx.update(imports).set({ selection: changedSelection, aiConnectionId: changedSelection.connectionID,
      checkpoint: sql`${imports.checkpoint} || '{"objectiveSelection":null}'::jsonb`, updatedAt: new Date() }).where(owned);
    await invalidate(tx, job.userId, "imports", job.subjectId, draft.version);
  }
}
export const jobDisplayColumns = { id: jobs.id, subjectId: jobs.subjectId, importId: jobs.importId,
  input: sql<JSONObject>`jsonb_build_object('sourceID', ${jobs.input}->'sourceID', 'recheck', ${jobs.input}->'recheck')`, kind: jobs.kind, status: jobs.status,
  version: jobs.version, progress: jobs.progress, error: jobs.error, selection: jobs.selection, createdAt: jobs.createdAt, updatedAt: jobs.updatedAt };
type DisplayJob = Pick<typeof jobs.$inferSelect, keyof typeof jobDisplayColumns>;
export const jobDTO = (j: DisplayJob): Job => ({ id: j.id, subjectID: j.subjectId, importID: j.importId, sourceID: typeof j.input.sourceID === "string" ? j.input.sourceID : null,
  isRecheck: j.kind === "import" && j.input.recheck === true, kind: j.kind as Job["kind"], status: j.status as Job["status"],
  version: j.version, progress: j.progress, error: j.error, selection: j.selection, createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString() });
// The library can show every active draft without fetching source text or batch previews.
export const draftProgress = sql<JSONObject>`jsonb_strip_nulls(jsonb_build_object(
  'stage', ${jobs.progress}->'stage', 'phase', ${jobs.progress}->'phase',
  'completed', ${jobs.progress}->'completed', 'total', ${jobs.progress}->'total'))`;

// A count is meaningful only within one stage and phase. Carry the
// accepted extraction previews, never the previous phase's denominator.
function progressUpdate(job: JobRow, update: JSONObject) {
  const previous = job.progress;
  if ((job.kind === "import" || job.kind === "prepareCommit") && update.stage &&
      (update.stage !== previous.stage || update.phase !== previous.phase)) {
    const { phase: _phase, completed: _done, total: _total, ...rest } = previous;
    return { ...rest, ...update };
  }
  return { ...previous, ...update };
}
export class JobQueue {
  constructor(readonly db: Database, readonly limit = 2) {}
  async claim(): Promise<ClaimedJob | null> {
    return this.db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(782115904)`);
      const active = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.status, "running"), gt(jobs.leaseExpiresAt, new Date())));
      if (active.length >= this.limit) return null;
      // Boost saves and imports, but allow old preparation work to age past
      // newer requests. availableAt still enforces the full retry backoff.
      const priority = sql`${jobs.availableAt} - CASE ${jobs.kind}
        WHEN 'prepareCommit' THEN interval '2 minutes'
        WHEN 'prepareRecall' THEN interval '0 seconds'
        WHEN 'prepareObjectives' THEN interval '15 seconds'
        ELSE interval '1 minute' END`;
      const row = (await tx.select().from(jobs).where(runnable(new Date()))
        .orderBy(asc(priority), asc(jobs.id)).limit(1).for("update", { skipLocked: true }))[0];
      if (!row) return null;
      if (row.attempts >= 5) {
        await tx.update(jobs).set({ status: "failed", error: "Processing was interrupted repeatedly. Retry to continue from saved progress.", leaseId: null, leaseExpiresAt: null, version: row.version + 1 }).where(eq(jobs.id, row.id));
        await setPreparationError(tx, row, "Source preparation was interrupted. Retry processing.");
        await invalidate(tx, row.userId, "jobs", row.subjectId, row.version + 1); return null;
      }
      const claimed = requireValue((await tx.update(jobs).set({ status: "running", leaseId: randomUUID(), leaseExpiresAt: new Date(Date.now() + 60_000), attempts: row.attempts + 1, updatedAt: new Date(), version: row.version + 1 }).where(eq(jobs.id, row.id)).returning())[0]);
      await invalidate(tx, row.userId, "jobs", row.subjectId, claimed.version);
      const due = row.status === "running" && row.leaseExpiresAt ? row.leaseExpiresAt : row.availableAt;
      return { ...claimed, leaseId: requireValue(claimed.leaseId), queueMs: Math.max(0, claimed.updatedAt.getTime() - due.getTime()) };
    });
  }
  async heartbeat(job: ClaimedJob) {
    const result = await this.db.update(jobs).set({ leaseExpiresAt: new Date(Date.now() + 60_000) }).where(and(eq(jobs.id, job.id), eq(jobs.leaseId, job.leaseId), eq(jobs.status, "running"), gt(jobs.leaseExpiresAt, new Date()))).returning({ id: jobs.id });
    if (!result.length) throw new DomainError("LEASE_LOST", "Processing ownership changed.", 409);
  }
  async fenced<T>(job: ClaimedJob, work: (tx: Transaction, current: typeof jobs.$inferSelect) => Promise<T>,
    kind: "transaction" | "checkpoint" | "report" | "completion" = "transaction"): Promise<T> {
    const started = performance.now();
    const result = await this.db.transaction(async tx => {
      // Subject deletion and all result commits use the same row lock.
      await ownedSubject(tx, job.userId, job.subjectId, true);
      const row = requireValue((await tx.select().from(jobs).where(and(eq(jobs.id, job.id), eq(jobs.userId, job.userId))).for("update"))[0]);
      if (row.leaseId !== job.leaseId || row.status !== "running" || !row.leaseExpiresAt || row.leaseExpiresAt <= new Date()) throw new DomainError("LEASE_LOST", "Processing ownership changed.", 409);
      return work(tx, row);
    });
    recordImportWrite(kind, started);
    return result;
  }
  async checkpoint(job: ClaimedJob, checkpoint: JSONObject, progress: JSONObject) {
    await this.fenced(job, async (tx, current) => {
      await tx.update(jobs).set({ checkpoint, progress: { ...progressUpdate(current,progress), ...importMetrics() }, updatedAt: new Date(), version: current.version + 1 }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, progressResource(job), job.subjectId, current.version + 1);
    }, "checkpoint");
  }
  async report(job: ClaimedJob, progress: JSONObject) {
    await this.fenced(job, async (tx, current) => {
      // Display-only stream updates do not invalidate a user's Pause/Resume version.
      await tx.update(jobs).set({ progress: progressUpdate(current,progress), updatedAt: new Date() }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, progressResource(job), job.subjectId, current.version);
    }, "report");
  }
  async complete(job: ClaimedJob, work: (tx: Transaction) => Promise<void>) {
    await this.fenced(job, async (tx, current) => {
      await work(tx);
      await tx.update(jobs).set({ status: "completed", error: null, leaseId: null, leaseExpiresAt: null, updatedAt: new Date(), version: current.version + 1, ...finalMetrics() }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, "jobs", job.subjectId, current.version + 1);
    }, "completion");
  }
  async foregroundWaiting(read: Database | Transaction = this.db, yielding = "prepareRecall") {
    // Let the other preparation mode make progress even with a single slot.
    // Give objectives a head start, then share capacity between long jobs.
    const other = yielding === "prepareRecall" ? eq(jobs.kind, "prepareObjectives")
      : and(eq(jobs.kind, "prepareRecall"), sql`${jobs.availableAt} < now() - interval '30 seconds'`);
    const ready = await read.select({ id: jobs.id }).from(jobs).where(and(runnable(new Date()),
      or(inArray(jobs.kind, ["prepareCommit", "prepareUndo", "import", "extract"]), other),
      sql`(SELECT count(*) FROM ${jobs} AS active WHERE active.status = 'running' AND active.lease_expires_at > now()) >= ${this.limit}`)).limit(1);
    return ready.length > 0;
  }
  // Call only after all concurrent work has drained and published its results.
  // A cooperative yield preserves its checkpoint and never consumes a retry.
  async yieldToForeground(job: ClaimedJob, checkpoint?: JSONObject) {
    if (!["prepareRecall", "prepareObjectives"].includes(job.kind) || !await this.foregroundWaiting(this.db, job.kind)) return false;
    const yielded = await this.fenced(job, async (tx, current) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(782115904)`);
      // Another worker may already have yielded or picked up the waiting job.
      if (!await this.foregroundWaiting(tx, job.kind)) return false;
      await tx.update(jobs).set({ status: "queued", attempts: Math.max(0, current.attempts - 1), leaseId: null, leaseExpiresAt: null,
        ...(checkpoint ? { checkpoint } : {}),
        availableAt: new Date(), updatedAt: new Date(), version: current.version + 1, ...finalMetrics() }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, "jobs", job.subjectId, current.version + 1);
      return true;
    });
    if (yielded) recordImportExit("yielded");
    return yielded;
  }
  async fail(job: ClaimedJob, error: unknown) {
    if (error instanceof DomainError && error.code === "LEASE_LOST") return;
    const transient = !(error instanceof DomainError) || ["PROVIDER_UNAVAILABLE", "AI_BUSY", "HEAD_CHANGED"].includes(error.code);
    const busy = error instanceof DomainError && error.code === "AI_BUSY";
    const status = transient && (busy || job.attempts < 5) ? "queued" : error instanceof DomainError && ["AI_UNAUTHORIZED", "AI_LIMIT", "AI_DISCONNECTED"].includes(error.code) ? "blocked" : "failed";
    await this.fenced(job, async (tx, current) => {
      await tx.update(jobs).set({ status, error: error instanceof DomainError ? error.message : "Processing is temporarily unavailable.", ...(busy ? { attempts: Math.max(0, current.attempts - 1) } : {}), leaseId: null, leaseExpiresAt: null, availableAt: new Date(Date.now() + (busy ? 3000 : Math.min(300_000, 5000 * 2 ** job.attempts))), updatedAt: new Date(), version: current.version + 1, ...finalMetrics() }).where(eq(jobs.id, job.id));
      if (status === "failed") await setPreparationError(tx, current, error instanceof DomainError ? error.message : "Source preparation failed. Retry processing.");
      await invalidate(tx, job.userId, "jobs", job.subjectId, current.version + 1);
    }).then(() => recordImportExit(status, error)).catch(e => {
      if (!(e instanceof DomainError && ["LEASE_LOST", "NOT_FOUND"].includes(e.code))) throw e;
      recordImportExit("interrupted", e);
    });
  }
  async control(userId: string, jobID: string, operationID: string, version: number, action: "pause" | "resume" | "retry" | "cancel", selection: AISelection | null = null) {
    return mutation(this.db, userId, operationID, { action: "job:" + action, jobID, version, selection }, async tx => {
      const initial = requireValue((await tx.select().from(jobs).where(and(eq(jobs.id, jobID), eq(jobs.userId, userId))))[0]);
      await ownedSubject(tx, userId, initial.subjectId, true);
      const job = requireValue((await tx.select().from(jobs).where(and(eq(jobs.id, jobID), eq(jobs.userId, userId))).for("update"))[0]);
      if (job.version !== version) throw new DomainError("VERSION_CONFLICT", "This operation’s status changed. Refresh and try again.", 409);
      const retrying = action === "retry" || action === "resume";
      const recovering = job.status === "cancelled" && retrying && initialImport(job);
      if (job.status === "completed" || job.status === "cancelled" && !recovering) throw new DomainError("JOB_FINISHED", "This operation has finished.", 409);
      if (selection && (!retrying || !job.selection || !recovering && !["paused", "blocked", "failed"].includes(job.status))) throw new DomainError("INVALID_JOB_CONTROL", "Pause this AI operation before explicitly changing its funding or model.", 409);
      const status = action === "pause" ? "paused" : action === "cancel" ? "cancelled" : "queued";
      const requested = job.kind === "prepareObjectives" && retrying && job.selection
        ? tutorSelection(selection ?? job.selection) : selection;
      const changed = requested && job.selection && differentSelection(requested, job.selection) ? requested : null;
      if (job.importId) await controlImport(tx, job, status, changed);
      await tx.update(jobs).set({ status, ...(changed ? { selection: changed, aiConnectionId: changed.connectionID } : {}),
        ...(changed && (initialImport(job) || job.kind === "prepareCommit") ? { input: { ...job.input, objectiveSelection: null } } : {}),
        leaseId: null, leaseExpiresAt: null, attempts: 0, error: null, availableAt: new Date(), version: version + 1, updatedAt: new Date() }).where(eq(jobs.id, jobID));
      if (status === "cancelled") await setPreparationError(tx, job, "Source preparation was cancelled.");
      if (status === "queued") await setPreparationError(tx, job, null);
      await invalidate(tx, userId, "jobs", job.subjectId, version + 1); return { version: version + 1, status };
    });
  }
  async shutdown(ids: string[]) {
    if (ids.length) await this.db.update(jobs).set({ status: "queued", leaseId: null, leaseExpiresAt: null }).where(and(inArray(jobs.leaseId, ids), eq(jobs.status, "running")));
  }
  async workerHeartbeat(id: string) { await this.db.insert(workerHeartbeats).values({ id, revision: process.env.APP_REVISION ?? "development" }).onConflictDoUpdate({ target: workerHeartbeats.id, set: { updatedAt: new Date() } }); }
}
