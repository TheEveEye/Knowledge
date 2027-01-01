import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { AIService } from "./ai.js";
import { DomainError } from "./core.js";
import type { Database } from "./database.js";
import { tutorRecordings as jobs, tutorRecordingCalls as calls, tutorLessonProfiles as profiles, tutorSessions } from "./schema.js";
import { observeAudio, prepareAudioReview, startRun, type AudioRun } from "./tutor-audio-observer.js";
import { releaseAudio } from "./tutor-audio-upload.js";
import { recordingBinding, type Recording } from "./tutor-recording-media.js";
import { idleMediaMs, recordingBuffer } from "./tutor-recording-buffer.js";

type Claimed = Recording & { leaseId: string; timeoutMs: number };
const owned = (job: Claimed) => and(eq(jobs.id, job.id), eq(jobs.userId, job.userId),
  eq(jobs.revision, job.revision), eq(jobs.leaseId, job.leaseId), gt(jobs.expiresAt, new Date()), gt(jobs.leaseUntil, new Date()));
const released = { leaseId: null, leaseUntil: null };

async function recover(db: Database) {
  const now = new Date();
  const stale = new Date(now.getTime() - 45_000);
  // A crashed API must not leave the lesson queued forever. A sideband
  // with no clean end cannot be used for automatic inference.
  await db.update(calls).set({ issue: "interrupted", endedAt: now })
    .where(and(isNull(calls.endedAt), or(lt(calls.updatedAt, stale),
      sql`exists (select 1 from ${jobs} r join ${tutorSessions} s on s.id = r.latest_id
        where r.id = ${calls.recordingId} and s.finished and s.updated_at < ${stale.toISOString()})`)));
  // Neither a crash nor a lost delivery acknowledgement permits another
  // dispatch. A retained recording can be replayed manually.
  await db.update(jobs).set({ ...released, updatedAt: now, issue: sql`coalesce(${jobs.issue}, 'interrupted')`,
    status: sql`case when ${jobs.issue} is null then 'failed' else 'incomplete' end` })
    .where(and(inArray(jobs.status, ["preparing", "assessing"]), lt(jobs.leaseUntil, now)));
  // A process exit loses transient media. Diagnostic calls are durable
  // across both idle periods and restarts, including between reconnects.
  const idle = new Date(now.getTime() - idleMediaMs);
  await db.update(jobs).set({ status: "incomplete", issue: "interrupted", updatedAt: now })
    .where(and(isNotNull(jobs.captureOwner), eq(jobs.diagnosticAudio, false), eq(jobs.status, "collecting"), lt(jobs.updatedAt, idle),
      sql`not exists (select 1 from ${calls} c where c.recording_id = ${jobs.id} and c.updated_at >= ${idle.toISOString()})`));
}

async function claim(db: Database, owner: string | null): Promise<Claimed | undefined> {
  const now = new Date();
  return db.transaction(async tx => {
    const [row] = await tx.select().from(jobs)
      .where(and(owner === null ? isNull(jobs.captureOwner) : or(eq(jobs.captureOwner, owner), eq(jobs.diagnosticAudio, true)),
        gt(jobs.expiresAt, now), inArray(jobs.status, ["collecting", "queued"]),
        sql`exists (select 1 from ${tutorSessions} s where s.id = ${jobs.latestId} and s.user_id = ${jobs.userId}
          and s.subject_id = ${jobs.subjectId} and s.finished and s.updated_at < now() - interval '5 seconds')`,
        sql`not exists (select 1 from ${calls} c where c.recording_id = ${jobs.id} and c.ended_at is null)`))
      .orderBy(asc(jobs.updatedAt)).limit(1).for("update", { skipLocked: true });
    if (!row) return;
    const leaseId = randomUUID();
    const [{ duration } = { duration: 0 }] = await tx.select({ duration: sql<number>`coalesce(sum(${calls.durationMs}), 0)::float8` })
      .from(calls).where(eq(calls.recordingId, row.id));
    const timeoutMs = Math.max(1, Math.ceil(duration / 600_000)) * 240_000 + 80_000;
    await tx.update(jobs).set({ leaseId, status: "preparing", updatedAt: now, leaseUntil: new Date(now.getTime() + timeoutMs + 40_000) })
      .where(eq(jobs.id, row.id));
    return { ...row, leaseId, timeoutMs };
  });
}

function failure(error: unknown, dispatched: boolean) {
  if (error instanceof DomainError) {
    switch (error.code) {
      case "AI_UNAUTHORIZED": return "authorization";
      case "AI_LIMIT": return "allowance";
      case "AI_VALIDATION": case "AI_SCHEMA_INVALID": return "providerInput";
      case "TUTOR_RECORDING_INCOMPLETE": return "unreadable";
      case "INVALID_AI_RESPONSE": case "AI_REFUSED": case "INCOMPLETE_AI_RESPONSE": return "response";
    }
  }
  return dispatched ? "provider" : "preparation";
}

async function publish(db: Database, ai: AIService, row: Claimed, run: AudioRun, status: string) {
  run.elapsedMs = Math.max(0, Date.now() - Date.parse(run.startedAt));
  const result = ai.vault.seal(run, recordingBinding(row, "run/" + row.runs.length));
  await db.transaction(async tx => {
    const [published] = await tx.update(jobs).set({ ...released, status, issue: run.issue ?? null, updatedAt: new Date(),
      runs: [...row.runs, result] }).where(owned(row)).returning({ id: jobs.id });
    // A successful retry can fill an assessment gap. Never replace valid
    // findings or create a second visit just because a review was replayed.
    if (published && row.diagnosticAudio && row.revision > 1 && status === "complete") {
      await tx.update(profiles).set({ status: "queued", attempts: 0, availableAt: new Date() })
        .where(and(eq(profiles.userId, row.userId), eq(profiles.subjectId, row.subjectId),
          eq(profiles.sessionId, row.latestId), eq(profiles.reviewId, row.id), isNull(profiles.observations),
          inArray(profiles.status, ["superseded", "failed"])));
    }
  });
}

async function processRecording(db: Database, ai: AIService, row: Claimed, shutdown: AbortSignal) {
  const run = startRun(row);
  const revoked = new AbortController();
  const signal = AbortSignal.any([shutdown, revoked.signal, AbortSignal.timeout(row.timeoutMs)]);
  let prepared: Awaited<ReturnType<typeof prepareAudioReview>> | undefined;
  let checking = false;
  const guard = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const [current] = await db.select({ id: jobs.id }).from(jobs).where(owned(row));
      if (!current) revoked.abort();
    } catch { revoked.abort(); } finally { checking = false; }
  }, 2000);
  try {
    const streams = await db.select().from(calls).where(eq(calls.recordingId, row.id)).orderBy(asc(calls.ordinal));
    prepared = await prepareAudioReview(db, ai, row, streams, signal);
    const { frozen, problem, packets } = prepared;
    if (row.captureOwner) recordingBuffer(db).discard(row.id);
    run.inputDigest = frozen.digest;
    run.model = frozen.selection.model;
    run.effort = frozen.selection.reasoning;
    run.policy = frozen.version;
    signal.throwIfAborted();
    const [ready] = await db.update(jobs).set({ updatedAt: new Date(),
      // The review UI needs the cited context only. Omit the replay input,
      // instruction text and individual track hashes for transient captures.
      ...(!row.frozen && { frozen: ai.vault.seal(row.captureOwner ? { context: frozen.context } : frozen,
        recordingBinding(row, "input")) }),
      ...(!problem && { status: "assessing" }) }).where(owned(row)).returning({ id: jobs.id });
    if (!ready) return;
    if (problem) {
      run.issue = problem;
      await publish(db, ai, row, run, problem === "oversize" ? "oversize" : "incomplete");
      return;
    }
    await observeAudio(ai, row.userId, frozen, packets, run, signal, async () => {
      const [current] = await db.select({ id: jobs.id }).from(jobs).where(owned(row));
      if (!current) revoked.abort();
      signal.throwIfAborted();
      run.dispatched = true;
    });
    signal.throwIfAborted();
  } catch (error) {
    run.issue = row.issue ?? (signal.aborted ? "interrupted" : failure(error, run.dispatched));
    if (error instanceof SyntaxError || error instanceof Error && error.name === "ZodError") run.issue = "response";
  } finally {
    clearInterval(guard);
    // Admission, revocation or shutdown can stop a review before upload.
    for (const packet of prepared?.packets ?? []) releaseAudio(packet.content);
    if (row.captureOwner) recordingBuffer(db).discard(row.id);
  }
  await publish(db, ai, row, run, row.issue ? "incomplete" : run.issue ? "failed" : "complete");
}

// One lesson at a time per process. A restarted API can pick up a closed
// diagnostic visit. Transient recordings stay with their original process.
export async function runAudioReviews(db: Database, ai: AIService, signal: AbortSignal, owner: string | null = null) {
  let recoveredAt = 0;
  while (!signal.aborted) {
    try {
      if (Date.now() - recoveredAt >= 15_000) {
        await recover(db);
        recoveredAt = Date.now();
      }
      if (signal.aborted) return;
      const row = await claim(db, owner);
      if (row) { await processRecording(db, ai, row, signal); continue; }
    } catch {
      process.stderr.write('{"event":"tutor_audio_review_unavailable"}\n');
    }
    await delay(3000, undefined, { signal }).catch(() => {});
  }
}
