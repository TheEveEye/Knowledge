import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { AIService } from "./ai.js";
import { DomainError, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorRecordings as jobs, tutorRecordingCalls as calls, tutorSessions, tutorLessonProfiles as profiles } from "./schema.js";
import { readRuns, type FrozenReview } from "./tutor-audio-observer.js";
import { recordingBuffer } from "./tutor-recording-buffer.js";
import { runAudioReviews } from "./tutor-recording-worker.js";
import { RecordingCapture, type recordingMarkers } from "./tutor-recording-capture.js";
import { displayContext } from "./tutor-recording-context.js";
import { recordingBinding, renderTracks, wave, type Track } from "./tutor-recording-media.js";

const current = (userID: string, subjectID: string, root: string) => and(eq(jobs.userId, userID),
  eq(jobs.subjectId, subjectID), eq(jobs.sessionId, root), gt(jobs.expiresAt, new Date()));
const retention = 7 * 86_400_000;
// Keep expiry comparisons uniform, including for previously captured visits.
// Only an explicitly configured development account may enroll durable audio.
const noExpiry = new Date("9999-12-31T00:00:00.000Z");
const replayable = or(isNull(jobs.captureOwner), eq(jobs.diagnosticAudio, true));

export function diagnosticAudioReview(userID: string) {
  return !!userID && userID === process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER;
}

export class TutorRecordings {
  readonly capture: RecordingCapture;
  constructor(private readonly db: Database, private readonly ai: AIService) {
    this.capture = new RecordingCapture(db, ai);
  }

  // The same loop can claim finished diagnostic recordings after a restart.
  async run(signal: AbortSignal) {
    const timer = setInterval(() => {
      void this.capture.sweep().catch(() => {
        process.stderr.write('{"event":"tutor_recording_sweep_failed"}\n');
      });
    }, 15_000);
    timer.unref();
    try { await runAudioReviews(this.db, this.ai, signal, recordingBuffer(this.db).owner); }
    finally { clearInterval(timer); }
  }

  async enroll(tx: Transaction, userId: string, subjectId: string, sessionId: string) {
    const diagnosticAudio = diagnosticAudioReview(userId);
    await tx.insert(jobs).values({ userId, subjectId, sessionId, latestId: sessionId,
      captureOwner: recordingBuffer(this.db).owner, diagnosticAudio,
      expiresAt: diagnosticAudio ? noExpiry : new Date(Date.now() + retention) });
  }

  async handoff(tx: Transaction, userID: string, subjectID: string, root: string, oldID: string, newID: string) {
    await tx.update(jobs).set({ latestId: newID, updatedAt: new Date() })
      .where(and(current(userID, subjectID, root), eq(jobs.status, "collecting"), eq(jobs.latestId, oldID)));
  }

  // A text start may reserve a recording ID in case voice is enabled later.
  // Serialize with the first connection. Only an unused reservation can
  // lapse at Finish, so a purely typed visit gets its written assessment.
  async releaseUnused(tx: Transaction, userID: string, subjectID: string, root: string, latest: string) {
    const [reserved] = await tx.select({ id: jobs.id }).from(jobs)
      .where(and(current(userID, subjectID, root), eq(jobs.latestId, latest),
        eq(jobs.status, "collecting"), eq(jobs.diagnosticAudio, true))).for("update");
    if (!reserved) return false;
    const [unused] = await tx.delete(jobs).where(and(eq(jobs.id, reserved.id),
      sql`not exists (select 1 from ${calls} c where c.recording_id = ${jobs.id})`))
      .returning({ id: jobs.id });
    return !!unused;
  }

  async summary(tx: Transaction, userID: string, subjectID: string, root: string) {
    const [row] = await tx.select({ id: jobs.id, status: jobs.status, expires: jobs.expiresAt, issue: jobs.issue,
      owner: jobs.captureOwner, diagnosticAudioReview: jobs.diagnosticAudio,
      interrupted: sql<boolean>`exists (select 1 from ${calls} c where c.recording_id = ${jobs.id} and c.issue is not null)` })
      .from(jobs).where(current(userID, subjectID, root));
    return row && { id: row.id, status: row.status, expiresAt: row.expires.toISOString(), problem: !!row.issue || row.interrupted,
      diagnosticAudioReview: row.diagnosticAudioReview, retainsAudio: row.diagnosticAudioReview || row.owner === null,
      ...(row.status === "collecting" && row.owner === recordingBuffer(this.db).owner && { notebookReview: true }) };
  }

  // Resolve the authenticated session on the server. No client can nominate a
  // different account, root, linked objective or provider session.
  private async scope(userID: string, id: string) {
    const [session] = await this.db.select({ subject: tutorSessions.subjectId,
      root: sql<string>`coalesce(${tutorSessions.state}->>'liveRoot', ${tutorSessions.id}::text)` })
      .from(tutorSessions).where(and(eq(tutorSessions.userId, userID), eq(tutorSessions.id, id)));
    const owned = requireValue(session);
    return current(userID, owned.subject, owned.root);
  }

  async inspect(userID: string, id: string) {
    const where = await this.scope(userID, id);
    const [row] = await this.db.select().from(jobs).where(where);
    if (!row) return { available: false };
    const streams = await this.db.select().from(calls).where(eq(calls.recordingId, row.id)).orderBy(asc(calls.ordinal));
    const frozen = row.frozen && this.ai.vault.open<Pick<FrozenReview, "context">>(row.frozen, recordingBinding(row, "input"));
    const retainsAudio = row.diagnosticAudio || row.captureOwner === null;
    return {
      available: true, retainsAudio, diagnosticAudioReview: row.diagnosticAudio,
      id: row.id, status: row.status, revision: row.revision, issue: row.issue,
      createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
      streams: streams.map(s => ({ id: s.streamId, call: s.ordinal, durationMs: s.durationMs, issue: s.issue,
        startedAt: s.createdAt.toISOString(), endedAt: s.endedAt?.toISOString() ?? null,
        hasLearner: retainsAudio && s.inputBytes > 0, hasTutor: retainsAudio && s.outputBytes > 0 })),
      runs: readRuns(this.ai, row), ...(frozen && { context: displayContext(frozen.context) }),
    };
  }

  async playback(userID: string, id: string, recordingID: string, streamID: string, track: Track | "both", from: number, to: number) {
    const where = and(await this.scope(userID, id), eq(jobs.id, recordingID), replayable);
    const row = requireValue((await this.db.select().from(jobs).where(where))[0]);
    const call = requireValue((await this.db.select().from(calls).where(and(eq(calls.recordingId, row.id),
      eq(calls.streamId, streamID))))[0]);
    if (to <= from || to - from > 90_000 || to > call.durationMs || !call.endedAt) {
      throw new DomainError("INVALID_CLIP", "Choose a clip of up to 90 seconds from a closed call.", 400);
    }
    const audio = await renderTracks(this.db, this.ai.vault, row, call, { from, to });
    requireValue((await this.db.select({ id: jobs.id }).from(jobs).where(and(where, gt(jobs.expiresAt, new Date()))))[0]);
    return wave(audio, track);
  }

  async mark(userID: string, id: string, input: z.output<typeof recordingMarkers>) {
    const where = await this.scope(userID, id);
    const ok = await this.db.transaction(async tx => {
      const [row] = await tx.select({ id: jobs.id, userId: jobs.userId, subjectId: jobs.subjectId, sessionId: jobs.sessionId })
        .from(jobs).where(and(where, eq(jobs.id, input.recordingID), eq(jobs.status, "collecting"))).for("share");
      if (!row) return false;
      const markers = this.ai.vault.seal(input.events, recordingBinding(row, input.streamID + "/markers"));
      const updated = await tx.update(calls).set({ markers })
        .where(and(eq(calls.recordingId, row.id), eq(calls.streamId, input.streamID))).returning({ id: calls.streamId });
      return !!updated.length;
    });
    if (ok && input.events.at(-1)?.kind === "ended") this.capture.end(input.recordingID, input.streamID);
    return { accepted: ok };
  }

  async remove(userID: string, id: string, recordingID: string) {
    const where = await this.scope(userID, id);
    const deleted = await this.db.transaction(async tx => {
      const [row] = await tx.delete(jobs).where(and(where, eq(jobs.id, recordingID)))
        .returning({ subject: jobs.subjectId, visit: jobs.latestId });
      if (!row) return false;
      // Explicit deletion withdraws the educational evidence too. Normal
      // expiry of the temporary review below leaves the lesson notes intact.
      const owned = and(eq(profiles.userId,userID),eq(profiles.subjectId,row.subject));
      const [removed] = await tx.delete(profiles).where(and(owned,eq(profiles.reviewId,recordingID),
        eq(profiles.sessionId,row.visit))).returning({ id:profiles.sessionId });
      if (removed) await tx.update(profiles).set({result:null,status:"observed"}).where(and(owned,
        sql`${profiles.result}->'sources' @> ${JSON.stringify([{id:removed.id}])}::jsonb`));
      return true;
    });
    if (deleted) await this.capture.revoke(recordingID);
    return { removed: true };
  }

  async replay(userID: string, id: string, recordingID: string, revision: number) {
    const where = await this.scope(userID, id);
    const [next] = await this.db.update(jobs).set({ status: "queued", issue: null, updatedAt: new Date(), revision: revision + 1 })
      .where(and(where, eq(jobs.id, recordingID), replayable, eq(jobs.revision, revision),
        inArray(jobs.status, ["complete", "failed"])))
      .returning({ revision: jobs.revision });
    if (!next) throw new DomainError("REVIEW_CHANGED", "Refresh this recording before requesting another review.", 409);
    return next;
  }

  async prune() {
    const removed = await this.db.delete(jobs).where(and(eq(jobs.diagnosticAudio, false),
      lte(jobs.expiresAt, new Date()))).returning({ id: jobs.id });
    await Promise.all(removed.map(row => this.capture.revoke(row.id)));
  }
}
