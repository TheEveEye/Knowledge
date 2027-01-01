import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { CredentialVault } from "./ai.js";
import type { Database } from "./database.js";
import { DomainError } from "./core.js";
import { operations, tutorRecordingCalls as calls, tutorRecordings as jobs, tutorSessions, tutorTurns } from "./schema.js";
import { uuid } from "./structured.js";
import { recordingBuffer } from "./tutor-recording-buffer.js";
import type { ReviewContext } from "./tutor-recording-context.js";
import { marks, recordingBinding, type Recording, type RecordedCall } from "./tutor-recording-media.js";

const slot = "image/notebook";
const unavailable = () => new DomainError("NOTEBOOK_UNAVAILABLE", "Notebook review is unavailable.", 409);
const maxBytes = 110 * 1024;
const page = z.strictObject({
  sessionID: uuid, streamID: uuid, questionVersion: z.number().int().positive(),
  elapsedMs: z.number().int().min(0).max(43_200_000),
  jpeg: z.base64().min(100).max(4 * Math.ceil(maxBytes / 3)).refine(value => {
    const bytes = Buffer.from(value, "base64");
    if (bytes.length > maxBytes || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return false;
    // Only the small, bounded baseline/progressive JPEGs from the notebook
    // renderer. Check dimensions before accepting a compressed payload.
    for (let i = 2; i + 10 < bytes.length && bytes[i] === 255;) {
      const marker = bytes[i + 1], size = bytes.readUInt16BE(i + 2);
      if (size < 2 || i + 2 + size > bytes.length || marker === 218) return false;
      if (marker === 192 || marker === 194) {
        const height = bytes.readUInt16BE(i + 5), width = bytes.readUInt16BE(i + 7);
        return size >= 11 && height > 0 && width > 0 && height <= 1600 && width <= 1600;
      }
      i += size + 2;
    }
    return false;
  }),
});
const submission = z.strictObject({
  recordingID: uuid, operationID: uuid, expectedVersion: z.number().int().positive(),
  consent: z.literal("shared-notebook-review-v1"), pages: z.array(page).min(1).max(6),
});
type Staged = z.output<typeof submission> & { sessionID: string; receivedMs: number };

// The Finish mutation and its receipt must never contain page data. This
// separate, authenticated preflight writes only to the active media buffer.
export async function stageNotebookReview(db: Database, vault: CredentialVault, userId: string, sessionID: string, body: unknown) {
  const input = submission.parse(body), buffer = recordingBuffer(db);
  const streams = await db.select({
    id: jobs.id, userId: jobs.userId, subjectId: jobs.subjectId, sessionId: jobs.sessionId, stream: calls.streamId,
    diagnosticAudio: jobs.diagnosticAudio,
    receivedMs: sql<number>`floor(extract(epoch from statement_timestamp()) * 1000)::float8`,
  }).from(jobs).innerJoin(tutorSessions, and(eq(tutorSessions.id, jobs.latestId), eq(tutorSessions.userId, jobs.userId),
    eq(tutorSessions.subjectId, jobs.subjectId))).innerJoin(calls, eq(calls.recordingId, jobs.id))
    .where(and(eq(jobs.id, input.recordingID), eq(jobs.userId, userId), eq(jobs.latestId, sessionID),
      eq(jobs.captureOwner, buffer.owner), eq(jobs.status, "collecting"), isNull(jobs.issue), isNull(calls.issue),
      gt(jobs.expiresAt, new Date()), eq(tutorSessions.version, input.expectedVersion), eq(tutorSessions.finished, false)));
  const row = streams[0];
  if (!row || !input.pages.every(p => streams.some(s => s.stream === p.streamID))) throw unavailable();
  const earlier = [...new Set(input.pages.map(p => p.sessionID).filter(id => id !== sessionID && id !== row.sessionId))];
  if (earlier.length) {
    const linked = await db.select({ id: tutorSessions.id }).from(tutorSessions)
      .where(and(eq(tutorSessions.userId, userId), eq(tutorSessions.subjectId, row.subjectId),
        inArray(tutorSessions.id, earlier), eq(tutorSessions.finished, true),
        sql`${tutorSessions.state}->>'liveRoot' = ${row.sessionId}`));
    if (linked.length !== earlier.length) throw unavailable();
  }
  // Diagnostic audio lives in the database. Only the optional pages need
  // transient space here, and they expire even if the review is never run.
  if (row.diagnosticAudio && !buffer.has(row.id)) buffer.open(row.id);
  if (!buffer.has(row.id) || buffer.expired(row.id, Date.now()) ||
      !buffer.put(row.id, slot, vault.seal({ ...input, sessionID, receivedMs: row.receivedMs }, recordingBinding(row, slot)), 90_000)) {
    throw unavailable();
  }
  return { staged: true };
}

// Consume at most once. Another device finishing the same lesson, an
// interrupted handoff, or an old request arriving late must not release ink.
async function consume(db: Database, vault: CredentialVault, row: Recording) {
  const buffer = recordingBuffer(db);
  if (row.captureOwner !== buffer.owner || row.frozen) return;
  const sealed = buffer.get(row.id, slot);
  if (!sealed) return;
  buffer.release(row.id, slot);
  const packet = vault.open<Staged>(sealed, recordingBinding(row, slot));
  if (packet.sessionID !== row.latestId || packet.recordingID !== row.id || packet.consent !== "shared-notebook-review-v1") return;
  const version = packet.expectedVersion + 1;
  const [receipt] = await db.select({ response: operations.response, startedAt: operations.createdAt })
    .from(operations).innerJoin(tutorTurns, and(eq(tutorTurns.userId, operations.userId),
      eq(tutorTurns.subjectId, operations.subjectId), eq(tutorTurns.sessionId, row.latestId),
      eq(tutorTurns.version, version), eq(tutorTurns.action, "finish"), sql`${operations.createdAt} <= ${tutorTurns.createdAt}`))
    .where(and(eq(operations.id, packet.operationID), eq(operations.userId, row.userId), eq(operations.subjectId, row.subjectId)));
  if (receipt?.response?.sessionID !== row.latestId || receipt.response.version !== version) return;
  const delay = receipt.startedAt.getTime() - packet.receivedMs;
  if (delay >= 0 && delay <= 30_000) return packet.pages;
}

export async function notebookEvidence(db: Database, vault: CredentialVault, row: Recording,
  streams: RecordedCall[], context: ReviewContext, goals: Map<string, number>) {
  const pages = await consume(db, vault, row);
  if (!pages) return [];
  return pages.flatMap(p => {
    const call = streams.find(c => c.streamId === p.streamID), goal = goals.get(p.sessionID);
    if (!goal || !call || call.issue || p.elapsedMs > call.durationMs) return [];
    const phone = marks(vault, row, call);
    const state = phone.findLast(m => m.elapsedMs <= p.elapsedMs &&
      ["connected", "sharing", "stoppedSharing", "ended"].includes(m.kind));
    if (state?.kind !== "sharing" || !phone.some(m => m.kind === "connected" && m.elapsedMs <= p.elapsedMs) ||
        !phone.some(m => m.kind === "ended" && m.elapsedMs >= p.elapsedMs)) return [];
    const prompt = context.moments.find(m => m.role === "tutor" && m.goal === goal && m.version === p.questionVersion &&
      !m.retired && !m.uncertain && (m.call === undefined || m.call === call.ordinal));
    if (!prompt || prompt.startMs !== undefined && prompt.startMs > p.elapsedMs) return [];
    // A settled render can trail a task change. An answer already linked
    // to a newer question or goal supersedes the older screen association.
    if (context.moments.some(m => !m.retired && !m.uncertain && m.call === call.ordinal &&
      m.startMs !== undefined && m.startMs <= p.elapsedMs && (m.goal > goal ||
        m.goal === goal && m.questionVersion !== undefined && m.questionVersion > p.questionVersion))) return [];
    return [{ goal, call: call.ordinal, startMs: p.elapsedMs, questionMoment: prompt.id, jpeg: p.jpeg }];
  });
}
