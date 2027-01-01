import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { until } from "./peer.mjs";

// macOS built-in speech voices, no service. Generate the whole script before
// connecting. The student and tutor waveforms take opposite WebRTC paths.
export async function speech(role, words) {
  const path = join(tmpdir(), "line.wav");
  await promisify(execFile)("/usr/bin/say", ["-v", role === "student" ? "Samantha" : "Daniel",
    "-r", "215", "-o", path, "--data-format=LEI16@48000", words], { timeout: 60000 });
  const wav = readFileSync(path);
  for (let i = 12; i + 8 <= wav.length;) {
    const size = wav.readUInt32LE(i + 4);
    if (wav.toString("ascii", i, i + 4) === "data") {
      const pcm = wav.subarray(i + 8, i + 8 + size);
      assert.ok(pcm.length > 960 && pcm.length < 4800000);
      return { role, words, pcm };
    }
    i += 8 + size + size % 2;
  }
  throw Error("No PCM speech data");
}

export async function play(live, directory, clip, split = false, onFragment) {
  const { role, words, pcm } = clip;
  const learner = role === "student";
  if (!pcm) {
    // Preserve speech offsets and turn boundaries without waiting for playback.
    // The app still handles phrase publication, cancellation and writes itself.
    live.sent += 18;
  } else if (learner) {
    const before = live.incoming;
    const target = join(directory, "learner.pcm");
    writeFileSync(target + ".new", pcm);
    renameSync(target + ".new", target);
    await until("learner speech decoded at the peer", () => live.incoming > before + 2, 4000);
  } else {
    live.speech = pcm;
    live.position = 0;
  }
  const start = live.sent, end = start + (pcm ? Math.ceil(pcm.length / 960) : Math.max(30, words.length * 5));
  // Like a scripted transcription service, send timed fragments as packets
  // are delivered. The client must join and route them without our help.
  const at = split ? words.indexOf(" on my notebook") : -1;
  const fragments = Array.isArray(split) ? split : at > 0 ? [words.slice(0, at), words.slice(at)] : [words];
  assert.equal(fragments.join(""), words, "Caption fragments must match the synthetic speech");
  let previous = start, position = 0;
  const emitted = [];
  for (const delta of fragments) {
    position += delta.length;
    const finish = start + Math.round((end - start) * position / words.length);
    if (pcm) await until("audio clip", () => live.sent >= finish, 24000);
    else live.sent = finish;
    live.say(role, delta, previous * 10, finish * 10);
    emitted.push({ delta, start_ms: previous * 10, end_ms: finish * 10 });
    if (onFragment) await onFragment(emitted.length);
    previous = finish;
  }
  return emitted;
}

// Cross-check the rendered page, independently of the app's own visibility
// receipt. Ignore the toolbar, transcripts, prompt and audio controls.
export async function paperPixels(path, fraction = 0.46) {
  const image = await loadImage(path);
  const { width, height } = image;
  assert.ok(height > width, "Use a portrait iPad for this fixture");
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, Math.round(height * 0.145), width, Math.round(height * fraction)).data;
  return { width, height: pixels.length / (4 * width), pixels };
}

export async function checkPaper(path, expected) {
  const { pixels } = await paperPixels(path);
  let blue = 0, teal = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 75 && pixels[i + 2] > 185) {
      if (pixels[i + 2] - pixels[i + 1] > 45) blue++;
      else teal++;
    }
  }
  assert.ok(expected ? blue > 500 && teal > 500 : blue < 60 && teal < 60,
    "Notebook pixel check failed for " + path + " with " + blue + " blue and " + teal + " teal pixels");
  return { blue, teal };
}
