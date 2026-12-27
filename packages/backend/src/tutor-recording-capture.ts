import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type WebSocket from "ws";
import { z } from "zod";
import type { AIService } from "./ai.js";
import type { Database } from "./database.js";
import { tutorRecordings as recordings, tutorRecordingCalls as calls, tutorRecordingParts as parts } from "./schema.js";
import { uuid } from "./structured.js";
import { CallClock, emptyPart, recordingBinding, type Recording } from "./tutor-recording-media.js";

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
  private partStart = Infinity;
  private partEnd = 0;
  private partSize = 0;
  private index = 0;
  private queued = 0;
  private tail = Promise.resolve();
  private finishing?: Promise<void>;
  private failed = false;
  private closed = false;
  private seen = new Set<string>();
  private readonly started = performance.now();
  private timer: NodeJS.Timeout;
  private stopTimer?: NodeJS.Timeout;

  constructor(private readonly db: Database, private readonly ai: AIService, readonly row: Recording,
    readonly stream: string, private readonly remaining: number, private readonly remove: () => void) {
    this.timer = setInterval(() => {
      if (Date.now() >= row.expiresAt.getTime()) { void this.stop("expired"); return; }
      this.flush();
    }, 4000);
    this.timer.unref();
  }

  async attach(sessionID: string) {
    const socket = await this.ai.tutorRecordingSocket(this.row.userId, sessionID);
    this.socket = socket;
    socket.on("error", () => { void this.stop("disconnected"); });
    socket.on("close", code => {
      void this.stop(this.closed || code === 1000 ? null : "disconnected");
    });
    if (this.finishing) { socket.terminate(); return; }
    socket.on("message", data => {
      if (this.finishing || this.failed) return;
      try {
        this.receive(JSON.parse(data.toString()));
      } catch {
        void this.stop("invalidAudio");
      }
    });
    socket.once("open", () => {
      if (performance.now() - this.started > 3000) {
        this.buffer.events.push({ kind: "late attachment", atMs: 0 });
        void this.fail("lateAttach");
      }
    });
  }

  private async fail(issue: string) {
    try {
      await this.db.update(calls).set({ issue }).where(and(callKey(this.row.id, this.stream), isNull(calls.issue)));
    } catch { void this.stop("storage"); }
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
      const time = this.clock.append(this.buffer, input ? "learner" : "tutor", data, elapsed, start, end);
      this.partStart = Math.min(this.partStart, time.startMs);
      this.partEnd = Math.max(this.partEnd, time.endMs);
      this.partSize += data.length;
      if (this.clock.inputBytes + this.clock.outputBytes > this.remaining) {
        void this.stop("storageLimit");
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
    if (this.queued >= 6) { this.failed = true; void this.stop("storage"); return; }
    const batch = this.buffer;
    this.buffer = emptyPart();
    const part = this.index++;
    const { inputBytes, outputBytes, durationMs } = this.clock;
    const startMs = Number.isFinite(this.partStart) ? this.partStart : durationMs;
    const endMs = Math.max(startMs, this.partEnd);
    this.partSize = this.partEnd = 0;
    this.partStart = Infinity;
    this.queued++;
    this.tail = this.tail.then(async () => {
      if (this.failed) return;
      const sealed = this.ai.vault.seal(batch, recordingBinding(this.row, this.stream + "/" + part));
      const keep = await this.db.transaction(async tx => {
        const [live] = await tx.select({ id: recordings.id }).from(recordings)
          .where(and(eq(recordings.id, this.row.id), eq(recordings.status, "collecting"), gt(recordings.expiresAt, new Date())))
          .for("share");
        if (!live) return false;
        const updated = await tx.update(calls).set({ chunks: part + 1, inputBytes, outputBytes, durationMs, updatedAt: new Date() })
          .where(and(callKey(this.row.id, this.stream), isNull(calls.endedAt))).returning({ id: calls.streamId });
        if (!updated.length) return false;
        await tx.insert(parts).values({ recordingId: this.row.id, streamId: this.stream, part, startMs, endMs, sealed });
        return true;
      });
      if (!keep) void this.stop("revoked");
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
    this.flush();
    if (this.finishing) return this.finishing;
    this.finishing = this.tail.then(async () => {
      const empty = !this.clock.inputBytes && !this.clock.outputBytes;
      const reason = this.failed ? "storage" : issue ?? (empty ? "noAudio" : null);
      await this.db.update(calls).set({ endedAt: new Date(), updatedAt: new Date(),
        issue: sql<string | null>`coalesce(${calls.issue}, ${reason})` })
        .where(and(callKey(this.row.id, this.stream), isNull(calls.endedAt)));
    }).catch(() => {
      // The worker recovers an abandoned write as incomplete, never retries a call.
      process.stderr.write('{"event":"tutor_recording_close_failed"}\n');
    }).finally(this.remove);
    this.socket?.terminate();
    return this.finishing;
  }
}

export class RecordingCapture {
  private readonly active = new Map<string, Capture>();
  private closing = false;
  constructor(private readonly db: Database, private readonly ai: AIService) {}

  async connect(userId: string, subjectId: string, root: string, id: string, sessionID: string,
    request: RecordingHandshake | undefined) {
    const result = await this.db.transaction(async tx => {
      const [row] = await tx.select().from(recordings).where(and(eq(recordings.userId, userId),
        eq(recordings.subjectId, subjectId), eq(recordings.sessionId, root), eq(recordings.latestId, id),
        eq(recordings.status, "collecting"), gt(recordings.expiresAt, new Date()))).for("update");
      if (!row) return null;
      if (!request || row.id !== request.recordingID || this.closing) {
        await tx.update(recordings).set({ issue: "missingCall" }).where(eq(recordings.id, row.id));
        return null;
      }
      const previous = await tx.select({ stream: calls.streamId, input: calls.inputBytes, output: calls.outputBytes })
        .from(calls).where(eq(calls.recordingId, row.id));
      const remaining = 512 * 1024 * 1024 - previous.reduce((total, c) => total + c.input + c.output, 0);
      if (previous.some(c => c.stream === request.streamID)) {
        await tx.update(recordings).set({ issue: "missingCall" }).where(eq(recordings.id, row.id));
        return null;
      }
      if (remaining <= 0 || previous.length >= 64) {
        await tx.update(recordings).set({ issue: "storageLimit" }).where(eq(recordings.id, row.id));
        return null;
      }
      await tx.insert(calls).values({ recordingId: row.id, streamId: request.streamID, ordinal: previous.length + 1 });
      return { row, remaining, stream: request.streamID };
    });
    if (!result) return false;
    const { row, stream, remaining } = result;
    const key = row.id + "/" + stream;
    const capture = new Capture(this.db, this.ai, row, stream, remaining, () => { this.active.delete(key); });
    this.active.set(key, capture);
    try {
      if (this.closing) { await capture.stop("shutdown"); return false; }
      await capture.attach(sessionID);
      return true;
    } catch { await capture.stop("disconnected"); return false; }
  }

  end(id: string, stream: string) { this.active.get(id + "/" + stream)?.endRequested(); }

  async revoke(id: string) {
    await Promise.all([...this.active.values()].filter(c => c.row.id === id).map(c => c.stop("revoked")));
  }

  async close() {
    this.closing = true;
    await Promise.all([...this.active.values()].map(c => c.stop("shutdown")));
  }
}
