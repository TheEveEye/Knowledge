import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { z } from "zod";
import type { AIService } from "./ai.js";
import { DomainError, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorRecordings as jobs, tutorRecordingCalls as calls, tutorSessions } from "./schema.js";
import { readRuns, type FrozenReview } from "./tutor-audio-observer.js";
import { recordingBuffer } from "./tutor-recording-buffer.js";
import { runAudioReviews } from "./tutor-recording-worker.js";
import { RecordingCapture, type recordingMarkers } from "./tutor-recording-capture.js";
import { displayContext } from "./tutor-recording-context.js";
import { recordingBinding, renderTracks, wave, type Track } from "./tutor-recording-media.js";

const current = (userID: string, subjectID: string, root: string) => and(eq(jobs.userId, userID),
  eq(jobs.subjectId, subjectID), eq(jobs.sessionId, root), gt(jobs.expiresAt, new Date()));
const retention = 7 * 86_400_000;

export class TutorRecordings {
  readonly capture: RecordingCapture;
  constructor(private readonly db: Database, private readonly ai: AIService) {
    this.capture = new RecordingCapture(db, ai);
  }

  // Only this process can consume its transient recordings. Expiry is
  // independent of a slow review, a provider outage or an absent worker.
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
    await tx.insert(jobs).values({ userId, subjectId, sessionId, latestId: sessionId,
      captureOwner: recordingBuffer(this.db).owner, expiresAt: new Date(Date.now() + retention) });
  }

  async handoff(tx: Transaction, userID: string, subjectID: string, root: string, oldID: string, newID: string) {
    await tx.update(jobs).set({ latestId: newID, updatedAt: new Date() })
      .where(and(current(userID, subjectID, root), eq(jobs.status, "collecting"), eq(jobs.latestId, oldID)));
  }

  async summary(tx: Transaction, userID: string, subjectID: string, root: string) {
    const [row] = await tx.select({ id: jobs.id, status: jobs.status, expires: jobs.expiresAt, issue: jobs.issue,
      owner: jobs.captureOwner,
      interrupted: sql<boolean>`exists (select 1 from ${calls} c where c.recording_id = ${jobs.id} and c.issue is not null)` })
      .from(jobs).where(current(userID, subjectID, root));
    return row && { id: row.id, status: row.status, expiresAt: row.expires.toISOString(), problem: !!row.issue || row.interrupted,
      retainsAudio: row.owner === null,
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
    const retainsAudio = row.captureOwner === null;
    return {
      available: true, retainsAudio, id: row.id, status: row.status, revision: row.revision, issue: row.issue,
      createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
      streams: streams.map(s => ({ id: s.streamId, call: s.ordinal, durationMs: s.durationMs, issue: s.issue,
        startedAt: s.createdAt.toISOString(), endedAt: s.endedAt?.toISOString() ?? null,
        hasLearner: retainsAudio && s.inputBytes > 0, hasTutor: retainsAudio && s.outputBytes > 0 })),
      runs: readRuns(this.ai, row), ...(frozen && { context: displayContext(frozen.context) }),
    };
  }

  async playback(userID: string, id: string, recordingID: string, streamID: string, track: Track | "both", from: number, to: number) {
    const where = and(await this.scope(userID, id), eq(jobs.id, recordingID), isNull(jobs.captureOwner));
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
    const deleted = await this.db.delete(jobs).where(and(where, eq(jobs.id, recordingID))).returning({ id: jobs.id });
    if (deleted.length) await this.capture.revoke(recordingID);
    return { removed: true };
  }

  async replay(userID: string, id: string, recordingID: string, revision: number) {
    const where = await this.scope(userID, id);
    const [next] = await this.db.update(jobs).set({ status: "queued", issue: null, updatedAt: new Date(), revision: revision + 1 })
      .where(and(where, eq(jobs.id, recordingID), isNull(jobs.captureOwner), eq(jobs.revision, revision),
        inArray(jobs.status, ["complete", "failed"])))
      .returning({ revision: jobs.revision });
    if (!next) throw new DomainError("REVIEW_CHANGED", "Refresh this recording before requesting another review.", 409);
    return next;
  }

  async prune() {
    const removed = await this.db.delete(jobs).where(lte(jobs.expiresAt, new Date())).returning({ id: jobs.id });
    await Promise.all(removed.map(row => this.capture.revoke(row.id)));
  }
}
