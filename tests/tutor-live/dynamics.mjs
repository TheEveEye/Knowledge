import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const ms = z.int().min(0).max(10_000), rate = z.number().min(0).max(1);
const voice = z.strictObject({
  wpm:z.int().min(40).max(400), packetWords:z.int().min(1).max(50),
  gapMs:ms, waitMs:ms, pauseMs:ms, pauseRate:rate, hesitateRate:rate,
  correctionRate:rate, overlapMs:ms, overlapRate:rate, degradeRate:rate,
  latencyMs:ms, jitterMs:ms, delayRate:rate, delayMs:ms, dropRate:rate,
  repeatRate:rate, repeatMs:ms, outageRate:rate, outageMs:ms,
});
const settings = voice.extend({
  cadence:z.array(z.strictObject({role:z.enum(["student","tutor"]),wpm:voice.shape.wpm.optional(),
    packetWords:voice.shape.packetWords,gap:z.int().min(-10000).max(10000).optional()})).min(1).max(65).optional(),
  seed:z.uint32(), speed:z.union([z.literal(0),z.number().min(0.1).max(100)]),
  student:voice.partial().optional(), tutor:voice.partial().optional(),
});
const natural = {
  seed:1, speed:1, wpm:165, packetWords:3, gapMs:320, waitMs:2000,
  pauseMs:350, pauseRate:0.18, hesitateRate:0, correctionRate:0,
  overlapMs:180, overlapRate:0.1, degradeRate:0, latencyMs:80, jitterMs:40,
  delayRate:0, delayMs:600, dropRate:0, repeatRate:0, repeatMs:1200,
  outageRate:0, outageMs:1400,
};
const disrupted = {
  ...natural, delayRate:0.18, repeatRate:0.15, outageRate:0.25,
  student:{ hesitateRate:0.15, correctionRate:0.12, degradeRate:0.06, dropRate:0.04 },
};

export function dynamicsConfig(raw = process.env.REHEARSAL_DYNAMICS) {
  if (raw === undefined || raw === "off") return undefined;
  if (raw === "natural" || raw === "disrupted") return settings.parse(raw === "natural" ? natural : disrupted);
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  return settings.parse({ ...natural, ...settings.partial().parse(data) });
}

// Each decision has an independent random stream. Scheduling jitter, a
// different simulator lane and consumption by earlier turns cannot affect it.
function randomStream(seed, index, role) {
  let state = seed ^ Math.imul(index, 0x9e3779b9) ^ (role === "student" ? 0x85ebca6b : 0);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// sent counts 10 ms media frames. start_ms/end_ms are absolute caption
// offsets; atMs is a delivery deadline relative to this decision. Responses
// are sequential, so overlap means a late caption timed over prior speech.
export function planTurn(sent, { role, words, index, history = [] }, config) {
  assert.ok(Number.isSafeInteger(sent) && sent >= 0);
  assert.ok(Number.isSafeInteger(index) && index >= 1 && ["student","tutor"].includes(role));
  const c = { ...config, ...config[role] };
  const random = randomStream(c.seed,index,role);
  const events = [], packets = [];
  const base = sent * 10;
  if (words === undefined) {
    return { events:[{ type:"wait", atMs:0, durationMs:c.waitMs }], packets, heard:"",
      durationMs:c.waitMs, nextSent:sent + Math.ceil(c.waitMs / 10) };
  }
  assert.ok(typeof words === "string" && words.trim() && words.length <= 1701);
  const tokens = words.match(/\s*\S+/gu);
  // Match only the observed speaker prefix. No original text or action
  // is played back or used to select the next speaker.
  if (config.cadence) {
    const roles = history.filter(t=>t.words).map(t=>t.role === "learner" ? "student" : t.role);
    const step = config.cadence[roles.length];
    const matched = step?.role === role && roles.every((r,i)=>config.cadence[i]?.role === r);
    if (matched) {
      c.wpm = step.wpm ?? c.wpm;
      c.packetWords = step.packetWords;
      if (step.gap !== undefined) {
        c.overlapRate = Number(step.gap < 0);
        c.overlapMs = Math.max(-step.gap,0);
        c.gapMs = Math.max(step.gap,0);
      }
    }
    events.push({type:matched ? "cadence" : "fallback",atMs:0,position:roles.length+1});
  }
  const beat = Math.round(60000 / c.wpm);
  const overlap = random() < c.overlapRate ? Math.min(c.overlapMs,base,beat * tokens.length - 10) : 0;
  let clock = overlap ? -overlap : c.gapMs;
  if (overlap) events.push({ type:"overlap", atMs:0, durationMs:overlap });
  let lastDelivery = 0;
  for (let i=0; i<tokens.length; i+=c.packetWords) {
    if (i && random() < c.pauseRate) {
      events.push({ type:"pause", atMs:clock, durationMs:c.pauseMs });
      clock += c.pauseMs;
    }
    const chunk = tokens.slice(i,i+c.packetWords);
    const start_ms = base + clock;
    const id = packets.length + 1;
    const prefix = [];
    if (random() < c.hesitateRate) {
      prefix.push("um…");
      events.push({ type:"hesitation", packet:id, atMs:clock });
    }
    const restart = random() < c.correctionRate;
    if (random() < c.degradeRate) {
      const k = Math.floor(random() * chunk.length);
      chunk[k] = chunk[k].replace(/\S+/u,"[inaudible]");
      events.push({ type:"degradation", packet:id, atMs:clock+(prefix.length+Number(restart)+k)*beat, word:i+k });
    }
    // Echo a false start without supplying a new answer, truncating a
    // number, or disclosing a word removed by caption degradation.
    if (restart) {
      events.push({ type:"restart", packet:id, atMs:clock + prefix.length * beat });
      const word = chunk[0].trim();
      const stem = word.match(/^(\p{L}{2})\p{L}{2,}$/u)?.[1] ?? word;
      prefix.push(stem + "—");
    }
    const delta = chunk.join("").replace(/^\s*/u, gap => prefix.length ? gap + prefix.join(" ") + " " : gap);
    clock += beat * (chunk.length + prefix.length);
    const delayMs = random() < c.delayRate ? c.delayMs : 0;
    const latencyMs = c.latencyMs + Math.floor(random() * (c.jitterMs + 1));
    // An ordered channel holds subsequent deltas behind a late packet.
    const atMs = Math.max(lastDelivery,clock + latencyMs + delayMs);
    const dropped = random() < c.dropRate;
    packets.push({ id, delta, start_ms, end_ms:base+clock, atMs, latencyMs, delayMs, dropped,
      repeat:!dropped && random() < c.repeatRate });
    if (!dropped) lastDelivery = atMs;
  }
  const delivered = packets.filter(p => !p.dropped);
  if (random() < c.outageRate && c.outageMs) {
    const start = Math.max(0, (delivered[0] ?? packets[0]).atMs - 1);
    const end = start + c.outageMs;
    events.push({ type:"disconnect", atMs:start }, { type:"resume", atMs:end });
    for (const p of delivered) p.atMs = Math.max(end,p.atMs);
    lastDelivery = Math.max(lastDelivery,end);
  }
  for (const p of delivered) {
    if (p.repeat) packets.push({ ...p, atMs:p.atMs+c.repeatMs, retransmission:true });
  }
  packets.sort((a,b) => a.atMs-b.atMs);
  events.sort((a,b) => a.atMs-b.atMs);
  const durationMs = Math.max(clock,lastDelivery,packets.at(-1).atMs);
  return {
    startMs:delivered[0]?.start_ms, endMs:delivered.at(-1)?.end_ms,
    heard:delivered.map(p => p.delta).join(""), events, packets, durationMs,
    nextSent:Math.ceil((base+clock)/10),
  };
}

export async function playTurn(live, turn, config) {
  const plan = planTurn(live.sent,turn,config);
  const schedule = [
    ...plan.events.filter(e => ["disconnect","resume"].includes(e.type)),
    ...plan.packets.filter(p => !p.dropped),
    { type:"end", atMs:plan.durationMs },
  ].sort((a,b) => a.atMs-b.atMs);
  const start = performance.now();
  let paused = false;
  try {
    for (const item of schedule) {
      if (config.speed) {
        const remaining = start + item.atMs/config.speed - performance.now();
        if (remaining > 0) await sleep(Math.ceil(remaining));
      }
      if (item.type === "disconnect") {
        live.pauseTransport();
        paused = true;
      } else if (item.type === "resume") {
        paused = false;
        live.resumeTransport();
      } else if (item.delta) {
        live.say(turn.role,item.delta,item.start_ms,item.end_ms);
      }
      if (item.type !== "end") item.elapsedMs = Math.round(performance.now()-start);
    }
    live.sent = plan.nextSent;
    return { ...plan, elapsedMs:Math.round(performance.now()-start) };
  } finally {
    if (paused) live.resumeTransport();
  }
}
