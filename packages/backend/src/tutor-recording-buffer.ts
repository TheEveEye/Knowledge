import { randomUUID } from "node:crypto";
import type { Database } from "./database.js";

// Each API instance owns its live media. Persist the random owner ID with
// the review, never the payload. A different process cannot resume the job.
type Part = { data: Buffer; expiresAt?: number; timer?: NodeJS.Timeout };
type Lesson = { bytes: number; parts: Map<string, Part>; openedAt: number; touchedAt: number };
const maxLessonBytes = 128 * 1024 * 1024;
const maxBufferedBytes = 256 * 1024 * 1024;
export const idleMediaMs = 5 * 60_000;
export const maxLifetimeMs = 30 * 60_000;

class RecordingBuffer {
  readonly owner = randomUUID();
  private readonly lessons = new Map<string, Lesson>();
  private bytes = 0;

  open(id: string) {
    const now = Date.now();
    const active = this.lessons.get(id);
    if (active) active.touchedAt = now;
    else this.lessons.set(id, { bytes: 0, parts: new Map(), openedAt: now, touchedAt: now });
  }

  put(id: string, key: string, sealed: string | Buffer, ttlMs?: number) {
    const lesson = this.lessons.get(id);
    if (!lesson || (ttlMs !== undefined && (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > maxLifetimeMs))) return false;
    const old = lesson.parts.get(key);
    const delta = Buffer.byteLength(sealed) - (old?.data.length ?? 0);
    if (lesson.bytes + delta > maxLessonBytes || this.bytes + delta > maxBufferedBytes) return false;
    if (old) this.release(id, key);
    const part: Part = { data: typeof sealed === "string" ? Buffer.from(sealed) : sealed };
    lesson.parts.set(key, part);
    if (ttlMs !== undefined) {
      part.expiresAt = Date.now() + ttlMs;
      part.timer = this.expiry(id, key, ttlMs);
    } else lesson.touchedAt = Date.now();
    lesson.bytes += part.data.length;
    this.bytes += part.data.length;
    return true;
  }

  // Capture only keys, never payloads, in the optional notebook timer.
  private expiry(id: string, key: string, ttlMs: number) {
    const timer = setTimeout(() => {
      if (this.lessons.get(id)?.parts.get(key)?.timer === timer) this.release(id, key);
    }, ttlMs);
    return timer.unref();
  }

  private part(id: string, key: string) {
    const part = this.lessons.get(id)?.parts.get(key);
    if (part?.expiresAt !== undefined && Date.now() >= part.expiresAt) {
      this.release(id, key);
      return;
    }
    return part;
  }

  get(id: string, key: string) { return this.part(id, key)?.data.toString(); }
  bytesFor(id: string, key: string) { return this.part(id, key)?.data; }
  keys(id: string) { return [...(this.lessons.get(id)?.parts.keys() ?? [])].filter(key => this.part(id, key)); }
  has(id: string) { return this.lessons.has(id); }
  ids() { return [...this.lessons.keys()]; }

  release(id: string, key: string) {
    const lesson = this.lessons.get(id), part = lesson?.parts.get(key);
    if (!lesson || !part) return;
    clearTimeout(part.timer);
    part.data.fill(0);
    lesson.parts.delete(key);
    lesson.bytes -= part.data.length;
    this.bytes -= part.data.length;
  }

  discard(id: string) {
    const lesson = this.lessons.get(id);
    if (!lesson) return;
    for (const key of lesson.parts.keys()) this.release(id, key);
    this.lessons.delete(id);
  }

  expired(id: string, now: number) {
    const lesson = this.lessons.get(id);
    return !!lesson && (now - lesson.touchedAt >= idleMediaMs || now - lesson.openedAt >= maxLifetimeMs);
  }
}

// The API pool, capture and observation loop share one instance. An isolated
// test server, a replacement server and the separate worker do not.
const buffers = new WeakMap<Database, RecordingBuffer>();
export function recordingBuffer(db: Database) {
  let buffer = buffers.get(db);
  if (!buffer) {
    buffer = new RecordingBuffer();
    buffers.set(db, buffer);
  }
  return buffer;
}
