import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type WebSocket from "ws";
import { z } from "zod";
import type { AIService } from "./ai.js";
import type { Database } from "./database.js";
import { tutorRecordings as recordings, tutorRecordingCalls as calls, tutorRecordingParts as parts } from "./schema.js";
import { idleMediaMs, maxLifetimeMs, recordingBuffer } from "./tutor-recording-buffer.js";
import { uuid } from "./structured.js";
import { CallClock, emptyPart, partRange, recordingBinding, sealPart, type Recording } from "./tutor-recording-media.js";

export const recordingHandshake = z.strictObject({ recordingID: uuid, streamID: uuid });
export type RecordingHandshake = z.output<typeof recordingHandshake>;
export const recordingMarkers = recordingHandshake.extend({
  events: z.array(z.strictObject({
    kind: z.enum(["connected", "muted", "unmuted", "interrupted", "overlap", "ended", "board", "sharing", "stoppedSharing"]),
    elapsedMs: z.number().int().min(0).max(43_200_000),
  })).min(1).max(512),
});
const ms = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 43_200_000 ? n : undefined;
const callKey = (id: string, stream: string) => and(eq(calls.recordingId, id), eq(calls.streamId, stream));

// A fresh WebRTC admission gets a fresh stream. Never reattach blindly to a
// broken socket: Live replays three seconds of unnumbered microphone audio.
class Capture {
  private socket?: WebSocket;
  private clock = new CallClock();
  private buffer = emptyPart();
  private partSize = 0;
  private index = 0;
  private queued = 0;
  private tail = Promise.resolve();
  private finishing?: Promise<void>;
  private failed = false;
  private closed = false;
  private seen = new Set<string>();
  private readonly started = performance.now();
  private lastAudio = this.started;
  private lastFlush = this.started;
  private timer: NodeJS.Timeout;
  private stopTimer?: NodeJS.Timeout;

  constructor(private readonly db: Database, private readonly ai: AIService, readonly row: Recording,
    readonly stream: string, private readonly remaining: number, private readonly remove: () => void) {
    this.timer = setInterval(() => {
      if (Date.now() >= row.expiresAt.getTime()) { void this.stop("expired"); return; }
      if (!row.diagnosticAudio && performance.now() - this.lastAudio >= idleMediaMs) { void this.stop("interrupted"); return; }
      this.flush();
    }, row.diagnosticAudio ? 1000 : 4000);
    this.timer.unref();
  }

  async attach(sessionID: string) {
    const socket = await this.ai.tutorRecordingSocket(this.row.userId, sessionID);
    this.socket = socket;
    socket.on("error", () => { void this.stop("disconnected"); });
    socket.on("close", code => {
      void this.stop(this.closed || code === 1000 ? null : "disconnected");
    });
    if (this.finishing) { socket.terminate(); return false; }
    socket.on("message", data => {
      if (this.finishing || this.failed) return;
      try {
        this.receive(JSON.parse(data.toString()));
      } catch {
        void this.stop("invalidAudio");
      }
    });
    socket.once("open", () => {
      if (performance.now() - this.started > 3000) void this.stop("lateAttach");
    });
    return true;
  }

  private receive(event: Record<string, unknown>) {
    const elapsed = Math.round(performance.now() - this.started);
    const start = ms(event.start_ms), end = ms(event.end_ms);
    const type = event.type;
    if (type === "session.closed") {
      this.closed = true;
      void this.stop(null);
      return;
    }
    if (type === "session.input_audio.append" || type === "session.output_audio.delta") {
      const input = type === "session.input_audio.append", data = input ? event.audio : event.delta;
      if (data === "") return;
      if (typeof data !== "string") throw new Error("Missing audio");
      this.clock.append(this.buffer, input ? "learner" : "tutor", data, elapsed, start, end);
      this.lastAudio = performance.now();
      this.partSize += data.length;
      if (this.clock.durationMs > this.remaining) {
        void this.stop("oversize");
        return;
      }
    } else if (type === "session.input_transcript.delta" || type === "session.output_transcript.delta") {
      if (typeof event.delta !== "string" || !event.delta) return;
      if (typeof event.event_id === "string" && event.event_id) {
        if (this.seen.has(event.event_id)) return;
        this.seen.add(event.event_id);
        if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
      }
      if (start === undefined || end === undefined || end < start || event.delta.length > 24000) {
        this.buffer.events.push({ kind: "unusable transcript fragment", atMs: elapsed });
        return;
      }
      this.buffer.fragments.push({ role: type === "session.input_transcript.delta" ? "learner" : "tutor",
        startMs: Math.floor(start), endMs: Math.ceil(end), text: event.delta });
      this.partSize += event.delta.length;
    } else if (type === "session.started" || type === "session.input_audio.muted" || type === "session.input_audio.unmuted") {
      this.buffer.events.push({ kind: type, atMs: elapsed });
    }
    if (this.partSize >= 600_000) this.flush();
  }

  private flush() {
    if (this.failed || this.finishing) return;
    // Keep an open, muted connection alive under the stale-call check.
    // A server crash will stop this heartbeat within one interval.
    if (this.row.diagnosticAudio && !this.partSize && !this.buffer.events.length &&
        performance.now() - this.lastFlush < 15_000) return;
    this.lastFlush = performance.now();
    if (this.queued >= 6) { this.failed = true; void this.stop("storage"); return; }
    const batch = this.buffer;
    this.buffer = emptyPart();
    const part = this.index++;
    const { inputBytes, outputBytes, durationMs } = this.clock;
    this.partSize = 0;
    this.queued++;
    this.tail = this.tail.then(async () => {
      if (this.failed) return;
      const key = this.stream + "/" + part;
      const sealed = await sealPart(this.ai.vault, batch, recordingBinding(this.row, key));
      if (this.failed) { sealed.fill(0); return; }
      const archived = this.row.diagnosticAudio ? sealed.toString("base64") : undefined;
      if (archived) sealed.fill(0);
      else if (!recordingBuffer(this.db).put(this.row.id, key, sealed)) {
        sealed.fill(0);
        this.failed = true;
        void this.stop("storageLimit");
        return;
      }
      const keep = await this.db.transaction(async tx => {
        const [live] = await tx.select({ id: recordings.id }).from(recordings)
          .where(and(eq(recordings.id, this.row.id), eq(recordings.status, "collecting"), gt(recordings.expiresAt, new Date())))
          .for("share");
        if (!live) return false;
        const updated = await tx.update(calls).set({ chunks: part + 1, inputBytes, outputBytes, durationMs, updatedAt: new Date() })
          .where(and(callKey(this.row.id, this.stream), isNull(calls.endedAt))).returning({ id: calls.streamId });
        if (!updated.length) return false;
        // Commit the encrypted audio and its exact sample counts together.
        // Once committed, neither review errors nor restarts discard it.
        if (archived) await tx.insert(parts).values({ recordingId: this.row.id, streamId: this.stream,
          part, ...partRange(batch), sealed: archived });
        return true;
      });
      if (!keep) {
        this.failed = true;
        recordingBuffer(this.db).discard(this.row.id);
        void this.stop("revoked");
      }
    }).catch(() => {
      this.failed = true;
      void this.stop("storage");
    }).finally(() => { this.queued--; });
  }

  endRequested() {
    // Let final transcript and session.closed arrive after the phone drops
    // media. A sideband cannot keep a lesson active on its own.
    this.stopTimer ??= setTimeout(() => { void this.stop(null); }, 4000);
  }

  stop(issue: string | null): Promise<void> {
    if (this.finishing) return this.finishing;
    clearInterval(this.timer);
    clearTimeout(this.stopTimer);
    // Preserve the tail of an interrupted diagnostic call, but never write
    // more after deletion or a storage fault. Reconnects have their own track.
    if (issue && (!this.row.diagnosticAudio || issue === "revoked" || this.failed)) {
      this.failed = true;
      this.buffer = emptyPart();
      recordingBuffer(this.db).discard(this.row.id);
    } else this.flush();
    if (this.finishing) return this.finishing;
    this.finishing = this.tail.then(async () => {
      const empty = !this.clock.inputBytes && !this.clock.outputBytes;
      const reason = issue ?? (this.failed ? "storage" : empty ? "noAudio"
        : !this.clock.inputBytes || !this.clock.outputBytes ? "missingTrack" : null);
      if (reason) recordingBuffer(this.db).discard(this.row.id);
      await this.db.transaction(async tx => {
        if (reason && !this.row.diagnosticAudio) await tx.update(recordings).set({ status: reason === "oversize" ? "oversize" : "incomplete",
          issue: reason, updatedAt: new Date() }).where(and(eq(recordings.id, this.row.id), eq(recordings.status, "collecting")));
        await tx.update(calls).set({ endedAt: new Date(), updatedAt: new Date(),
          issue: sql<string | null>`coalesce(${calls.issue}, ${reason})` })
          .where(and(callKey(this.row.id, this.stream), isNull(calls.endedAt)));
      });
    }).catch(() => {
      // The worker recovers an abandoned write as incomplete, never retries a call.
      recordingBuffer(this.db).discard(this.row.id);
      process.stderr.write('{"event":"tutor_recording_close_failed"}\n');
    }).finally(this.remove);
    this.socket?.terminate();
    return this.finishing;
  }
}

export class RecordingCapture {
  private readonly active = new Map<string, Capture>();
  private closing = false;
  private sweeping = false;
  constructor(private readonly db: Database, private readonly ai: AIService) {}

  async connect(userId: string, subjectId: string, root: string, id: string, sessionID: string,
    request: RecordingHandshake | undefined) {
    const buffer = recordingBuffer(this.db);
    const result = await this.db.transaction(async tx => {
      const [row] = await tx.select().from(recordings).where(and(eq(recordings.userId, userId),
        eq(recordings.subjectId, subjectId), eq(recordings.sessionId, root), eq(recordings.latestId, id),
        eq(recordings.status, "collecting"), gt(recordings.expiresAt, new Date()))).for("update");
      if (!row) return null;
      const decline = async (issue: string) => {
        await tx.update(recordings).set({ issue, updatedAt: new Date(), status: issue === "oversize" ? "oversize" : "incomplete" })
          .where(eq(recordings.id, row.id));
        return { revoke: row.id };
      };
      if (this.closing || (!row.diagnosticAudio && row.captureOwner !== buffer.owner)) return decline("interrupted");
      if (row.diagnosticAudio && row.captureOwner !== buffer.owner) {
        await tx.update(recordings).set({ captureOwner: buffer.owner }).where(eq(recordings.id, row.id));
        row.captureOwner = buffer.owner;
      }
      if (!request || row.id !== request.recordingID) return decline("missingCall");
      const previous = await tx.select({ stream: calls.streamId, duration: calls.durationMs })
        .from(calls).where(eq(calls.recordingId, row.id));
      // Capture the complete visit. The observer limits individual
      // requests after Finish, once it knows where exchanges end.
      const remaining = row.diagnosticAudio ? 43_200_000 : maxLifetimeMs - previous.reduce((total, c) => total + c.duration, 0);
      if (previous.some(c => c.stream === request.streamID)) return decline("missingCall");
      if (remaining <= 0) return decline("oversize");
      if (previous.length >= 64) return decline("storageLimit");
      if (!row.diagnosticAudio && previous.length && !buffer.has(row.id)) return decline("interrupted");
      await tx.insert(calls).values({ recordingId: row.id, streamId: request.streamID, ordinal: previous.length + 1 });
      return { row, remaining, stream: request.streamID };
    });
    if (!result) return false;
    if ("revoke" in result) { await this.revoke(result.revoke); return false; }
    const { row, stream, remaining } = result;
    if (!row.diagnosticAudio) buffer.open(row.id);
    const key = row.id + "/" + stream;
    const capture = new Capture(this.db, this.ai, row, stream, remaining, () => { this.active.delete(key); });
    this.active.set(key, capture);
    try {
      if (this.closing) { await capture.stop("shutdown"); return false; }
      return await capture.attach(sessionID);
    } catch { await capture.stop("disconnected"); return false; }
  }

  end(id: string, stream: string) { this.active.get(id + "/" + stream)?.endRequested(); }

  async revoke(id: string) {
    recordingBuffer(this.db).discard(id);
    await Promise.all([...this.active.values()].filter(c => c.row.id === id).map(c => c.stop("revoked")));
  }

  // Memory expiry is enforced even during a database outage. Subject and
  // account deletion can also cascade without calling the recording route.
  async sweep() {
    const buffer = recordingBuffer(this.db), ids = buffer.ids();
    if (!ids.length) return;
    const now = Date.now(), expired = ids.filter(id => buffer.expired(id, now));
    for (const id of expired) buffer.discard(id);
    for (const capture of this.active.values()) {
      if (!capture.row.diagnosticAudio && expired.includes(capture.row.id)) void capture.stop("interrupted");
    }
    // A previous database check can still be waiting for a connection.
    // Only the database portion may wait. Memory disposal must always run.
    if (this.sweeping) return;
    this.sweeping = true;
    try { await this.reconcile(ids, expired, buffer.owner); }
    finally { this.sweeping = false; }
  }

  private async reconcile(ids: string[], expired: string[], owner: string) {
    if (expired.length) await this.db.update(recordings).set({ status: "incomplete", issue: "interrupted", updatedAt: new Date() })
      .where(and(inArray(recordings.id, expired), eq(recordings.diagnosticAudio, false),
        eq(recordings.status, "collecting"), eq(recordings.captureOwner, owner)));
    const rows = await this.db.select({ id: recordings.id }).from(recordings).where(and(inArray(recordings.id, ids),
      eq(recordings.captureOwner, owner), gt(recordings.expiresAt, new Date()), inArray(recordings.status, ["collecting", "preparing"])));
    const live = new Set(rows.map(r => r.id));
    await Promise.all(ids.filter(id => !live.has(id)).map(id => this.revoke(id)));
  }

  async close() {
    this.closing = true;
    const buffer = recordingBuffer(this.db);
    for (const id of buffer.ids()) buffer.discard(id);
    await Promise.all([...this.active.values()].map(c => c.stop("shutdown")));
    await this.db.update(recordings).set({ status: "incomplete", issue: "shutdown", updatedAt: new Date() })
      .where(and(eq(recordings.status, "collecting"), eq(recordings.diagnosticAudio, false), eq(recordings.captureOwner, buffer.owner)))
      .catch(() => { process.stderr.write('{"event":"tutor_recording_close_failed"}\n'); });
  }
}
