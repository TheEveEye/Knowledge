import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { setTimeout as delay } from "node:timers/promises";
import { AIService } from "./ai.js";
import { DomainError, requireValue, stringValue } from "./core.js";
import { connectDatabase } from "./database.js";
import { extractPassages, FileStore, prepareImportSource, storePassages } from "./files.js";
import { ImportService } from "./imports.js";
import { configureImportConcurrency, recordImportExit, withWorkerJob } from "./import-work.js";
import { JobQueue, type ClaimedJob } from "./jobs.js";
import { RecallService } from "./recall.js";
import { ObjectiveService } from "./objectives.js";
import { sources } from "./schema.js";
import { LibraryService } from "./library.js";
import { runLiveReviews } from "./tutor-live-worker.js";
import { runAudioReviews } from "./tutor-recording-worker.js";
import { runPlanning } from "./tutor-planning-worker.js";

export async function runWorker(signal: AbortSignal) {
  configureImportConcurrency(Number(process.env.IMPORT_AI_CONCURRENCY ?? 4));
  const { db, pool } = connectDatabase(), id = randomUUID(), concurrency = Number(process.env.WORKER_CONCURRENCY ?? 2);
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Invalid WORKER_CONCURRENCY");
  const queue = new JobQueue(db, concurrency), files = new FileStore(), ai = new AIService(db, pool), importer = new ImportService(db, ai, queue), recall = new RecallService(db, ai, queue);
  const running = new Map<string, Promise<void>>(); let lastCleanup = 0, lastHeartbeat = 0;
  async function processJob(job: ClaimedJob, controller: AbortController) {
    const combined = AbortSignal.any([signal, controller.signal]); let beating = false;
    const heartbeat = setInterval(() => { if (beating) return; beating = true; void queue.heartbeat(job).catch(error => controller.abort(error instanceof DomainError ? error : undefined)).finally(() => { beating = false; }); }, 15_000);
    try {
      if (job.kind === "extract") {
        const source = requireValue((await db.select().from(sources).where(and(eq(sources.userId, job.userId), eq(sources.subjectId, job.subjectId), eq(sources.id, stringValue(job.input.sourceID)))))[0]);
        const extracted = await extractPassages(await files.bytes(source), source.kind, combined); combined.throwIfAborted();
        await queue.complete(job, tx => storePassages(tx, job.userId, job.subjectId, source.id, extracted));
      } else if (job.kind === "import") {
        const prepared = await prepareImportSource(db, queue, files, job, combined, ai);
        combined.throwIfAborted();
        await importer.process(prepared, combined);
      }
      else if (job.kind === "prepareCommit") await importer.commit(job, combined);
      else if (job.kind === "prepareRecall") await recall.generate(job, combined);
      else if (job.kind === "prepareObjectives") await new ObjectiveService(db, ai, queue).generate(job, combined);
      else if (job.kind === "prepareUndo") await new LibraryService(db).processUndo(job, queue);
      else throw new DomainError("UNKNOWN_JOB", "This job requires a newer worker.");
    } catch (error) {
      const lost = controller.signal.reason instanceof DomainError && controller.signal.reason.code === "LEASE_LOST";
      recordImportExit(combined.aborted || error instanceof DomainError && error.code === "LEASE_LOST" ? "interrupted" : "failed", lost ? controller.signal.reason : error);
      if (!signal.aborted && !lost) {
        try { await queue.fail(job, error); } catch { processError("Could not checkpoint interrupted job"); }
      }
    } finally { clearInterval(heartbeat); running.delete(job.leaseId); }
  }
  const shutdown = new AbortController();
  const reviews = runLiveReviews(db, ai, AbortSignal.any([signal, shutdown.signal]));
  const audio = runAudioReviews(db, ai, AbortSignal.any([signal, shutdown.signal]));
  const planning = runPlanning(db, ai, AbortSignal.any([signal, shutdown.signal]));
  try {
    while (!signal.aborted) {
      if (Date.now() - lastHeartbeat > 10_000) { await queue.workerHeartbeat(id); lastHeartbeat = Date.now(); }
      if (Date.now() - lastCleanup > 300_000 && !running.size) { await files.cleanup(db); lastCleanup = Date.now(); }
      while (!signal.aborted && running.size < concurrency) {
        const job = await queue.claim(); if (!job) break;
        const promise = withWorkerJob(job, controller => processJob(job, controller)); running.set(job.leaseId, promise);
      }
      await delay(1000, undefined, { signal }).catch(() => {});
    }
  } finally {
    shutdown.abort();
    const leases = [...running.keys()]; await Promise.allSettled([reviews, audio, planning, ...running.values()]); await queue.shutdown(leases); await pool.end();
  }
}
function processError(message: string) { process.stderr.write(message + "\n"); }
