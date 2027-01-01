import { and, asc, eq, gt, lt } from "drizzle-orm";
import { setImmediate } from "node:timers/promises";
import { promisify } from "node:util";
import { deflateRaw, inflateRaw } from "node:zlib";
import type { CredentialVault } from "./ai.js";
import { DomainError } from "./core.js";
import type { Database } from "./database.js";
import { tutorRecordingParts as parts, type tutorRecordings, type tutorRecordingCalls } from "./schema.js";
import { maxLifetimeMs, recordingBuffer } from "./tutor-recording-buffer.js";

export type Recording = typeof tutorRecordings.$inferSelect;
export type RecordedCall = typeof tutorRecordingCalls.$inferSelect;
export type Mark = { kind: string; elapsedMs: number };
export type Fragment = { role: "learner" | "tutor"; startMs: number; endMs: number; text: string };
export type RecordingEvent = { kind: string; atMs: number; lengthMs?: number };
export type Track = "learner" | "tutor";
export type Frame = { track: Track; sample: number; receivedMs: number; data: string; endMs?: number };
export type CapturePart = { frames: Frame[]; fragments: Fragment[]; events: RecordingEvent[] };

export const samplesPerMs = 24;
export const bytesPerMs = samplesPerMs * 2;
export const recordingBinding = (row: Pick<Recording, "id" | "userId" | "subjectId" | "sessionId">, purpose: string) =>
  ["tutor-recording-v1", row.userId, row.subjectId, row.sessionId, row.id, purpose].join("/");

export function marks(vault: CredentialVault, row: Recording, call: RecordedCall): Mark[] {
  return call.markers ? vault.open<Mark[]>(call.markers, recordingBinding(row, call.streamId + "/markers")) : [];
}

export function emptyPart(): CapturePart {
  return { frames: [], fragments: [], events: [] };
}

// Lossless packing before encryption avoids keeping base64 inside base64.
// One bounded batch at a time, off the live request path.
const pack = promisify(deflateRaw), unpack = promisify(inflateRaw);
const partLimit = 12 * 1024 * 1024;
export async function sealPart(vault: CredentialVault, batch: CapturePart, binding: string) {
  const source = Buffer.from(JSON.stringify(batch));
  try {
    if (source.length > partLimit) throw captureError();
    const data = await pack(source, { level: 2 });
    try { return vault.sealBytes(data, binding); }
    finally { data.fill(0); }
  } finally { source.fill(0); }
}

async function openPart(vault: CredentialVault, sealed: Buffer, binding: string) {
  const data = vault.openBytes(sealed, binding);
  try {
    const source = await unpack(data, { maxOutputLength: partLimit });
    try { return JSON.parse(source.toString()) as CapturePart; }
    finally { source.fill(0); }
  } finally { data.fill(0); }
}

export function captureError() {
  return new DomainError("TUTOR_RECORDING_INCOMPLETE", "Part of this recording is missing or unreadable.", 409);
}

// Preserve the received mono PCM. Live timestamps output, but does not timestamp
// the microphone. Count its samples and retain receipt offsets separately.
// A discontinuity in transport time is only a warning, never proof of a pause.
export class CallClock {
  private nextInput = 0;
  private nextOutput = 0;
  private inputAnchor: number | undefined;
  inputBytes = 0;
  outputBytes = 0;
  durationMs = 0;

  append(part: CapturePart, track: Track, data: string, receivedMs: number, startMs?: number, endMs?: number) {
    if (!data || data.length > 4_000_000 || /[^A-Za-z0-9+/=]/.test(data)) throw captureError();
    const length = Buffer.byteLength(data, "base64");
    if (length % 2 !== 0 || !length) throw captureError();
    let sample: number;
    if (track === "learner") {
      this.inputAnchor ??= receivedMs;
      const gap = Math.round(receivedMs - this.inputAnchor - this.nextInput / samplesPerMs);
      if (gap > 750) {
        part.events.push({ kind: "microphone timing gap (estimated)", atMs: Math.round(this.nextInput / samplesPerMs), lengthMs: gap });
        this.nextInput += gap * samplesPerMs;
      }
      sample = this.nextInput;
      this.nextInput += length / 2;
      this.inputBytes += length;
    } else {
      if (startMs === undefined || endMs === undefined || endMs < startMs) throw captureError();
      sample = Math.round(startMs * samplesPerMs);
      if (sample < this.nextOutput - samplesPerMs) {
        part.events.push({ kind: "overlapping output frames", atMs: Math.round(startMs) });
      }
      this.nextOutput = Math.max(this.nextOutput, sample + length / 2);
      this.outputBytes += length;
    }
    const until = Math.ceil((sample + length / 2) / samplesPerMs);
    this.durationMs = Math.max(this.durationMs, until);
    part.frames.push({ track, sample, receivedMs, data, ...(endMs !== undefined && { endMs }) });
    return { startMs: Math.floor(sample / samplesPerMs), endMs: until };
  }
}

export function rangeFor(call: RecordedCall) {
  return and(eq(parts.recordingId, call.recordingId), eq(parts.streamId, call.streamId));
}

// Incoming and outgoing speech arrive independently. A batch can cover
// earlier samples than the previous batch's end, even after a silent gap.
export function partRange(batch: CapturePart) {
  let startMs = Infinity, endMs = 0;
  for (const frame of batch.frames) {
    startMs = Math.min(startMs, Math.floor(frame.sample / samplesPerMs));
    endMs = Math.max(endMs, Math.ceil((frame.sample * 2 + Buffer.byteLength(frame.data, "base64")) / bytesPerMs));
  }
  return { startMs: endMs ? startMs : 0, endMs };
}

export async function* readParts(db: Database, vault: CredentialVault, row: Recording, call: RecordedCall,
  window?: { from: number; to: number }) {
  if (row.captureOwner !== null && !row.diagnosticAudio) {
    const buffer = recordingBuffer(db);
    if (window || row.captureOwner !== buffer.owner || row.id !== call.recordingId) throw captureError();
    for (let i = 0; i < call.chunks; i++) {
      const key = call.streamId + "/" + i;
      const sealed = buffer.bytesFor(row.id, key);
      if (!sealed) throw captureError();
      let batch: CapturePart;
      try { batch = await openPart(vault, sealed, recordingBinding(row, key)); }
      catch { throw captureError(); }
      finally { buffer.release(row.id, key); }
      yield batch;
      // Short reconnects can each have fewer than four chunks. Yield at
      // call boundaries too so a long chain cannot monopolize the API.
      if ((i + 1) % 4 === 0 || i + 1 === call.chunks) await setImmediate();
    }
    return;
  }
  // Bound memory for long recordings, even when they are too long for inference.
  let last = -1;
  for (;;) {
    const rows = await db.select({ index: parts.part, sealed: parts.sealed }).from(parts)
      .where(and(rangeFor(call), gt(parts.part, last),
        window && lt(parts.startMs, window.to), window && gt(parts.endMs, window.from)))
      .orderBy(asc(parts.part)).limit(6);
    for (const { index, sealed } of rows) {
      if (!window && index !== last + 1) throw captureError();
      last = index;
      try {
        const binding = recordingBinding(row, call.streamId + "/" + index);
        yield row.diagnosticAudio ? await openPart(vault, Buffer.from(sealed, "base64"), binding)
          : vault.open<CapturePart>(sealed, binding);
      } catch { throw captureError(); }
    }
    if (rows.length < 6) break;
  }
  if (!window && last + 1 !== call.chunks) throw captureError();
}

// Playback and inference share an exact mapping from evidence time to PCM.
// Keep gaps silent, never concatenate the two speakers or shift an interruption.
export async function renderTracks(db: Database, vault: CredentialVault, row: Recording, call: RecordedCall,
  window?: { from: number; to: number }) {
  const from = window?.from ?? 0, to = window?.to ?? call.durationMs;
  if (to <= from || to > call.durationMs || to - from > maxLifetimeMs) throw captureError();
  const learner = Buffer.alloc((to - from) * bytesPerMs), tutor = Buffer.alloc(learner.length);
  let input = 0, output = 0;
  const fragments: Fragment[] = [], events: RecordingEvent[] = [];
  for await (const part of readParts(db, vault, row, call, window)) {
    fragments.push(...part.fragments);
    events.push(...part.events);
    for (const frame of part.frames) {
      const pcm = Buffer.from(frame.data, "base64"), offset = frame.sample * 2 - from * bytesPerMs;
      if (frame.track === "learner") input += pcm.length;
      else output += pcm.length;
      if (offset >= learner.length || offset + pcm.length <= 0) continue;
      pcm.copy(frame.track === "learner" ? learner : tutor, Math.max(offset, 0), Math.max(-offset, 0));
    }
  }
  if (!window && (input !== call.inputBytes || output !== call.outputBytes)) throw captureError();
  return { learner, tutor, fragments, events };
}

export function wave(tracks: { learner: Buffer; tutor: Buffer }, mode: Track | "both") {
  const { learner, tutor } = tracks;
  const pcm = mode === "tutor" ? tutor : learner;
  // Paired playback is mono for speakers and assistive listening devices.
  // Each original is also independently playable at its received level.
  if (mode === "both") {
    for (let i = 0; i < pcm.length; i += 2) {
      pcm.writeInt16LE((learner.readInt16LE(i) + tutor.readInt16LE(i)) >> 1, i);
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(samplesPerMs * 1000, 24);
  header.writeUInt32LE(bytesPerMs * 1000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
