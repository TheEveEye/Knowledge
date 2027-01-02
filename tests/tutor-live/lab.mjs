import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { dynamicsConfig } from "./dynamics.mjs";

// A research condition is separate from the actual Live policy. It never
// changes tools, provider settings, the learner profile or public course.
export const strategies = Object.freeze({
  standard: undefined,
  contrast: "When useful, invite the learner to distinguish a pair of related cases that differ in one important way. Leave the reasoning to them. Follow all session instructions.",
  faded: "When help is needed, offer the smallest useful cue and fade it on the next attempt. Follow all session instructions.",
  handback: "Before explaining, identify what the student is missing and what they could work out once you supply it. Teach the missing part. Leave the next inference to them.",
});

export const labConfig = z.strictObject({
  includeEditSpeech:z.boolean().optional(),
  strategy:z.enum(Object.keys(strategies)), seed:z.uint32(),
  dynamics:z.unknown().transform(value => {
    assert.ok(value && typeof value === "object","Missing timing profile");
    return dynamicsConfig(value);
  }),
});

export function cadence(replay) {
  const speech = replay.filter(t=>["student","tutor"].includes(t.kind)).slice(0,65);
  const clamp = (x,min,max)=>Math.round(Math.max(min,Math.min(x,max)));
  return speech.map((t,i)=>{
    const prior = speech[i-1];
    const timed = Number.isSafeInteger(t.startMs) && Number.isSafeInteger(t.endMs) && t.endMs > t.startMs;
    const transition = timed && t.stream && t.stream === prior?.stream &&
      Number.isSafeInteger(prior.endMs) && prior.startMs <= t.startMs;
    return {role:t.kind,packetWords:clamp(t.words/t.packets,1,50),
      ...(timed && {wpm:clamp(t.words * 60000/(t.endMs-t.startMs),40,400)}),
      ...(transition && {gap:clamp(t.startMs-prior.endMs,-10000,10000)})};
  });
}

export function labConditions(values) {
  const arms = (values.strategies ?? "standard").split(",");
  assert.ok(new Set(arms).size === arms.length && arms.every(name=>Object.hasOwn(strategies,name)),
    "Choose distinct strategies from " + Object.keys(strategies).join(", "));
  let timing = values.timing ?? "clean";
  if (timing === "clean") timing = {overlapRate:0,pauseRate:0,jitterMs:0,speed:0};
  else if (!["natural","disrupted"].includes(timing)) {
    const raw = readFileSync(timing,"utf8");
    assert.ok(Buffer.byteLength(raw) <= 8_000_000,"Calibration file too large");
    const parsed = JSON.parse(raw);
    timing = parsed.dynamics ?? parsed;
    if (values.cadence) timing = {...timing,cadence:cadence(parsed.replay)};
    assert.ok(timing && typeof timing === "object");
  }
  const config = dynamicsConfig(timing);
  assert.ok(!values.cadence || config.cadence,"Use --cadence with --timing PROFILE.json");
  const seed = Number(values.seed ?? config.seed);
  const speed = Number(values.speed ?? (values.timing ? config.speed : 0));
  return arms.map(strategy => labConfig.parse({strategy,seed,includeEditSpeech:true,dynamics:{...config,seed,speed}}));
}
