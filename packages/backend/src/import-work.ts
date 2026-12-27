import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { JSONObject } from "@knowledge/contracts";
import { DomainError, jsonObject } from "./core.js";
import type { ClaimedJob } from "./jobs.js";
import type { DraftState } from "./imports.js";

// Keep per-attempt attribution local to the worker. Parallel requests can have
// different batch IDs, validation results and wait times within the same job.
type Request = {
  requestID?: string;
  servedModel?: string;
  servedEffort?: string;
  duplicate?: boolean;
  inputBytes?: number;
  inputTokens?: number;
  outputTokens?: number;
  outputBytes?: number;
  validation?: "retry" | "rejected";
  validationCode?: string;
};
type Write = "transaction" | "report" | "checkpoint" | "completion";
type Stage = {
  firstMs: number;
  lastMs: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  reused: number;
};
type Run = {
  jobID: string;
  jobKind: string;
  jobAttempt: number;
  version: number;
  startedAt: number;
  started: number;
  queueMs: number;
  previous: JSONObject;
  totals: Record<string, number>;
  observations: Record<string, number>;
  stages: Map<string, Stage>;
  seen: Set<string>;
  outcome: "completed" | "yielded" | "interrupted" | "queued" | "blocked" | "failed";
  failure?: string;
  denied?: DomainError;
};
type Lease = Pick<ClaimedJob, "id" | "leaseId" | "userId"> & { controller: AbortController };
const context = new AsyncLocalStorage<{ lease: Lease; run?: Run; batchIndex?: number; batchAttempt?: number; request?: Request }>();
export function currentWorkerLease() { return context.getStore()?.lease; }
const elapsed = (start: number) => Math.round(performance.now() - start);
const failureCode = (error: unknown) => error instanceof DomainError ? error.code
  : error instanceof Error && error.name === "AbortError" ? "ABORTED" : "INTERNAL_ERROR";
function log(run: Run, event: string, fields: object) {
  process.stdout.write(JSON.stringify({ event, jobID: run.jobID, jobKind: run.jobKind, jobAttempt: run.jobAttempt, version: run.version, ...fields }) + "\n");
}
function add(run: Run, name: string, value = 1) {
  run.totals[name] = (run.totals[name] ?? 0) + value;
}
function stage(run: Run, kind: string) {
  const start = elapsed(run.started);
  if (!run.stages.has(kind)) run.stages.set(kind, { firstMs: start, lastMs: start, requests: 0, inputTokens: 0, outputTokens: 0, reused: 0 });
  return run.stages.get(kind)!;
}

export async function withWorkerJob(job: ClaimedJob, work: (controller: AbortController) => Promise<void>) {
  // Every worker task carries its lease, including Recall. Only import work
  // uses the request scheduler and telemetry. Never include a lease in logs.
  const lease = { id: job.id, leaseId: job.leaseId, userId: job.userId, controller: new AbortController() };
  if (!["import", "prepareCommit", "prepareObjectives"].includes(job.kind)) return context.run({ lease }, work, lease.controller);
  const previous = job.progress.importMetrics;
  const run: Run = {
    jobID: job.id, jobKind: job.kind, jobAttempt: job.attempts, version: job.version, startedAt: Date.now(), started: performance.now(),
    queueMs: job.queueMs ?? Math.max(0, job.updatedAt.getTime() - job.availableAt.getTime()),
    previous: previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {},
    totals: { requests: 0, inputTokens: 0, outputTokens: 0 }, observations: {}, stages: new Map(), seen: new Set(), outcome: "completed",
  };
  await context.run({ lease, run }, async () => {
    try { await work(lease.controller); }
    finally {
      // Model is a client-provided string. Keep unrecognized IDs out of
      // logs, requestID can still resolve the model in the usage ledger.
      const model = job.selection?.model;
      log(run, "import_run", {
        model: model && /^(?:gpt-\d(?:\.\d)?o?|o\d)(?:-(?:mini|nano|pro|codex|luna|terra))?(?:-\d{4}-\d{2}-\d{2})?$/.test(model) ? model : "other",
        startedAt: run.startedAt, queueMs: run.queueMs, activeMs: elapsed(run.started), totalMs: Date.now() - job.createdAt.getTime(),
        outcome: run.outcome, failure: run.failure, counts: run.totals, observations: run.observations, stages: Object.fromEntries(run.stages),
      });
    }
  });
}

export function recordImportExit(outcome: Run["outcome"], error?: unknown) {
  const run = context.getStore()?.run;
  if (!run) return;
  run.outcome = outcome;
  if (error) run.failure = failureCode(error);
}
/** Absolute observations must not accumulate on a retry. Counts describe
 * what survived review, never the correctness of an individual answer. */
export function recordFirstSection(job: ClaimedJob) {
  const run = context.getStore()?.run;
  if (!run || run.previous.firstCheckedMs !== undefined || run.observations.firstCheckedMs !== undefined) return;
  run.observations.firstCheckedMs = Math.max(0, Date.now() - job.createdAt.getTime());
}
export function recordDraftCounts(phase: "extracted" | "review" | "submitted", draft: DraftState) {
  const run = context.getStore()?.run;
  if (!run) return;
  const counts = { Concepts: 0, Facts: 0, ExplicitLinks: 0, InferredLinks: 0, SupportedLinks: 0, SelectedMerges: 0, EntryWarnings: 0,
    UncertainPassages: draft.coverage.filter(c => jsonObject(c).disposition === "uncertain").length,
    Passages: draft.coverage.length, SavedFactWarnings: (draft.existingFactReviews ?? []).filter(r => jsonObject(r).reviewed !== true).length };
  for (const e of draft.entries) {
    if (e.reviewReason) counts.EntryWarnings++;
    if (e.record.kind === "concept") { counts.Concepts++; if (e.selected && e.acceptMerge) counts.SelectedMerges++; }
    if (e.record.kind === "fact") counts.Facts++;
    if (e.record.kind !== "connection") continue;
    if (!e.record.fields.isInferred) counts.ExplicitLinks++;
    else {
      counts.InferredLinks++;
      if (jsonObject(e.record.fields.inferenceReview ?? {}).status === "supported") counts.SupportedLinks++;
    }
  }
  for (const [key, count] of Object.entries(counts)) run.observations[phase + key] = count;
}
export function withImportBatch<T>(batchIndex: number, work: () => Promise<T>, attempt = 1): Promise<T> {
  const current = context.getStore();
  return current ? context.run({ ...current, batchIndex, batchAttempt: attempt }, work) : work();
}
export async function withImportStage<T>(kind: string, work: () => Promise<T>): Promise<T> {
  const run = context.getStore()?.run;
  if (!run) return work();
  const group = stage(run, kind);
  try { return await work(); }
  finally { group.lastMs = elapsed(run.started); }
}
// External validation and requests for additional passages can cause an
// otherwise schema-valid response to be retried by the owning batch.
export function recordImportRetry(kind: string, reason: "validation" | "context", index?: number) {
  const current = context.getStore();
  if (!current?.run) return;
  add(current.run, reason === "validation" ? "validationRetries" : "contextRetries");
  log(current.run, "import_retry", { stage: kind, reason, batchIndex: index ?? current.batchIndex, batchAttempt: current.batchAttempt, atMs: elapsed(current.run.started) });
}

// These are quality decisions on a well-formed response, separate from
// schema retries. Never record the names, keys, passages or proposals.
export type ObjectiveRejection = "emptyPlan" | "invalidContext" | "unsupported" | "unassessable" | "prerequisite"
  | "criterion" | "unknownEvidence" | "duplicateCriterion" | "inferenceEvidence" | "incompleteCoverage" | "uncoveredMaterial";
export function recordObjectiveReview(reasons: ObjectiveRejection[], unresolved: number) {
  const current = context.getStore();
  if (!current?.run || !reasons.length) return;
  const counts: Partial<Record<ObjectiveRejection, number>> = {};
  for (const reason of reasons) counts[reason] = (counts[reason] ?? 0) + 1;
  log(current.run, "objective_review", { batchIndex: current.batchIndex, batchAttempt: current.batchAttempt, counts, unresolved });
}

// Count work on accepted proposals before publication and deduplication.
// The final count of distinct decisions comes from the published editions.
export function recordResourceReview(counts: {
  casesDrafted?: number; criteriaWithoutDraft?: number; casesVerified?: number;
  criteriaConsidered: number; casesProposed: number; casesReviewed: number; casesPromoted: number;
  casesPrepared: number; criteriaWithPractice: number; laterCriteriaWithPractice: number;
}) {
  const run = context.getStore()?.run;
  if (!run) return;
  for (const [field, count] of Object.entries(counts)) add(run, field, count);
}

export function recordImportReuse(kind: string, count = 1, index?: number) {
  const current = context.getStore();
  if (!current?.run || !count) return;
  const run = current.run;
  add(run, "reused", count);
  const group = stage(run, kind);
  group.reused += count;
  group.lastMs = elapsed(run.started);
  log(run, "import_reuse", { stage: kind, count, batchIndex: index ?? current.batchIndex, atMs: group.lastMs });
}
export function recordImportWrite(kind: Write, started: number) {
  const current = context.getStore();
  if (!current?.run) return;
  const run = current.run, { batchIndex } = current;
  const durationMs = elapsed(started);
  add(run, kind + "Count");
  add(run, kind + "Ms", durationMs);
  if (kind === "checkpoint") log(run, "import_checkpoint", { batchIndex, durationMs, atMs: elapsed(run.started) });
}

// Small, numeric snapshots of the last persisted work. Full overlapping stage
// timings stay in the structured worker log, outside library refresh payloads.
export function importMetrics(): { importMetrics?: JSONObject } {
  const run = context.getStore()?.run;
  if (!run) return {};
  const totals: JSONObject = {};
  for (const [key, count] of Object.entries(run.previous)) if (typeof count === "number") totals[key] = count;
  for (const [k,v] of Object.entries({ ...run.totals, queueMs: run.queueMs, activeMs: elapsed(run.started) })) {
    const previous = run.previous[k];
    totals[k] = (typeof previous === "number" ? previous : 0) + v;
  }
  return { importMetrics: { ...totals, ...run.observations } };
}

// One worker-wide queue. Waiting for a slot must not claim an AI allowance,
// open a provider connection or hold a database transaction. An aborted
// waiter is removed immediately and cannot consume the next available slot.
const waiters = new Map<() => void, number>();
let occupied = 0, limit = 4;
export function configureImportConcurrency(value: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 8) throw new Error("Invalid IMPORT_AI_CONCURRENCY");
  limit = value;
}
async function acquire(signal: AbortSignal, saving: boolean) {
  signal.throwIfAborted();
  if (occupied < limit) { occupied++; return; }
  await new Promise<void>((resolve, reject) => {
    const grant = () => { signal.removeEventListener("abort", cancel); resolve(); };
    const cancel = () => { waiters.delete(grant); reject(signal.reason); };
    // Let a save overtake recent work without starving older requests.
    waiters.set(grant, performance.now() - (saving ? 15_000 : 0));
    signal.addEventListener("abort", cancel, { once: true });
  });
}
function release() {
  let next: (() => void) | undefined, first = Infinity;
  for (const [grant, priority] of waiters) if (priority < first) { first = priority; next = grant; }
  if (!next) { occupied--; return; }
  waiters.delete(next);
  next();
}

export async function withImportRequest<T>(kind: string, signal: AbortSignal, background: boolean, attempt: number, work: () => Promise<T>): Promise<T> {
  const current = context.getStore();
  if (!current?.run || !background) return work();
  const run = current.run, { batchIndex, batchAttempt } = current;
  const request: Request = {}, group = stage(run, kind);
  const start = performance.now(), startedAt = Date.now();
  let acquired = false, admittedAt: number | undefined, failure: string | undefined;
  try {
    // Keep extraction's existing parallel start. Recall and interactive calls
    // have no import run and never queue behind import work.
    if (run.denied) throw run.denied;
    if (kind !== "extraction") { await acquire(signal, run.jobKind === "prepareCommit"); acquired = true; }
    signal.throwIfAborted();
    if (run.denied) throw run.denied;
    admittedAt = performance.now();
    return await context.run({ ...current, request }, work);
  } catch (error) {
    failure = failureCode(error);
    if (error instanceof DomainError && ["AI_UNAUTHORIZED", "AI_LIMIT", "AI_DISCONNECTED", "LEASE_LOST"].includes(error.code)) run.denied = error;
    throw error;
  } finally {
    if (acquired) release();
    const durationMs = elapsed(start), waitMs = admittedAt === undefined ? durationMs : Math.round(admittedAt - start);
    const outcome = failure ? signal.aborted ? "cancelled" : "failed" : request.validation ?? "completed";
    if (request.requestID) { group.requests++; add(run, "requests"); }
    group.lastMs = elapsed(run.started);
    group.inputTokens += request.inputTokens ?? 0;
    group.outputTokens += request.outputTokens ?? 0;
    add(run, "inputTokens", request.inputTokens ?? 0);
    add(run, "outputTokens", request.outputTokens ?? 0);
    add(run, "slotWaitMs", waitMs);
    add(run, outcome);
    if (request.validation === "retry") add(run, "validationRetries");
    if (request.duplicate) add(run, "repeatedPayloads");
    log(run, "import_request", { stage: kind, batchIndex, batchAttempt, attempt, startedAt, durationMs, waitMs, outcome, failure, ...request });
  }
}

export function recordImportRequest(id: string) {
  const request = context.getStore()?.request;
  if (request) request.requestID = id;
}
export function recordServedSettings(completed: JSONObject) {
  const request = context.getStore()?.request;
  if (!request) return;
  const model = completed.model, reasoning = completed.reasoning;
  if (typeof model === "string" && /^[a-z0-9._-]{1,120}$/i.test(model)) request.servedModel = model;
  if (reasoning && typeof reasoning === "object" && !Array.isArray(reasoning)
      && typeof reasoning.effort === "string" && /^[a-z]{1,12}$/.test(reasoning.effort)) request.servedEffort = reasoning.effort;
}
export function recordImportPayload(encoded: string) {
  const current = context.getStore();
  if (!current?.request || !current.run) return;
  // Detect byte-identical submissions in this run without retaining the
  // request, a content fingerprint or the response in logs or progress.
  const key = createHash("sha256").update(encoded).digest("hex");
  current.request.duplicate = current.run.seen.has(key);
  current.run.seen.add(key);
  current.request.inputBytes = Buffer.byteLength(encoded);
}
export function recordImportUsage(inputTokens: number, outputTokens: number, text: string) {
  const request = context.getStore()?.request;
  if (request) Object.assign(request, { inputTokens, outputTokens, outputBytes: Buffer.byteLength(text) });
}
export function recordImportRejection(code: string, retry: boolean) {
  const request = context.getStore()?.request;
  if (request) Object.assign(request, { validationCode: code, validation: retry ? "retry" : "rejected" });
}
