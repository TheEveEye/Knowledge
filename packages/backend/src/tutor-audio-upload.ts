import { randomUUID } from "node:crypto";
import type { JSONObject, JSONValue } from "@knowledge/contracts";

// Keep PCM out of the serializable fields. Reading an attachment normally
// still yields the same data URL, but the network path encodes it in blocks.
const samples = new WeakMap<object, Buffer>();

function audioSamples(part: object) {
  const pcm = samples.get(part);
  if (!pcm) throw new Error("Audio has already been released.");
  return pcm;
}

function attachment(marker?: string): JSONObject {
  return {
    type: "input_audio",
    get audio_url(): string {
      return "data:audio/pcm;base64," + (marker ?? audioSamples(this).toString("base64"));
    },
    format: { type: "audio/pcm", sample_rate: 24000 },
  };
}

export function audioInput(pcm: Buffer) {
  const part = attachment();
  samples.set(part, pcm);
  return part;
}

export function releaseAudio(content: JSONValue[]) {
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    samples.get(part)?.fill(0);
    samples.delete(part);
  }
}

export function audioBody(body: JSONObject) {
  // JSON.stringify escapes the entire envelope, including untrusted text.
  // Only base64 bytes, which require no JSON escaping, replace the markers.
  const marker = randomUUID();
  const tracks: JSONObject[] = [];
  let audioBytes = 0;
  const json = JSON.stringify(body, (_key, value: JSONValue) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const pcm = samples.get(value);
    if (!pcm) return value;
    tracks.push(value);
    audioBytes += 4 * Math.ceil(pcm.length / 3);
    return attachment(marker);
  });
  const chunks = json.split(marker);
  if (chunks.length !== tracks.length + 1) throw new Error("Ambiguous audio boundary.");
  const length = chunks.reduce((n, s) => n + Buffer.byteLength(s), audioBytes);
  function* parts() {
    // Multiples of three leave padding exclusively on the final block.
    const blockSize = 48 * 1024;
    for (let i = 0; i < chunks.length; i++) {
      yield Buffer.from(chunks[i]!);
      const track = tracks[i];
      if (!track) continue;
      const pcm = audioSamples(track);
      for (let j = 0; j < pcm.length; j += blockSize) {
        yield Buffer.from(pcm.toString("base64", j, j + blockSize));
      }
    }
  }
  const bytes = parts();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = bytes.next();
      if (part.done) {
        releaseAudio(tracks);
        controller.close();
      } else controller.enqueue(part.value);
    },
    cancel() {
      bytes.return();
      releaseAudio(tracks);
    },
  }, { highWaterMark: 0 });
  return { stream, length };
}
