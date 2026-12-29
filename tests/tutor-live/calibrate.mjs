// Local, single-file projection of TutorDiagnostics.read. Keep all raw strings
// inside this module. Never dump a parser exception, role packet or source path.
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dynamicsConfig, planTurn } from "./dynamics.mjs";

const speech = kind => kind === "student" || kind === "tutor";
const actions = new Set(["delegation","interruption","connection","request","prepared","presented",
  "edit","board","discarded","error","submitted","response","decision","marker","delivery"]);
const channels = new Set(["handshake","plan","option","guidance","response","instruction"]);
const states = new Set(["connected","held","sent","failed","accepted","rejected","output","unconfirmed"]);
const ms = n => Number.isSafeInteger(n) && n >= 0;
const round = n => Math.round(n / 10) * 10;
const ratio = (a,b) => b ? Number((a / b).toFixed(4)) : null;
function check(ok) {
  if (!ok) throw Error("Invalid calibration input");
}
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b) => a-b), i = Math.floor(sorted.length / 2);
  return Math.round((sorted[i] + sorted[Math.floor((sorted.length-1)/2)]) / 2);
}
const words = text => text.trim().split(/\s+/u).filter(Boolean).length;

// Matching is by arrival order, never by sorting unrelated media clocks.
// Delta text may split a single word, so concatenate before counting.
function project(events) {
  const streams = new Map(), replay = [];
  let burst, ignored = 0, last = events[0]?.at;
  function flush() {
    if (!burst) return;
    const { text, position, ...turn } = burst;
    if (text.trim()) replay.splice(position,0,{ ...turn, words:words(text), question:/[?？]/u.test(text) });
    burst = undefined;
  }
  for (const { kind, at, streamID, startMs, endMs, text, delivery } of events) {
    check(ms(at) && at >= last && at-events[0].at <= 7*86400000 && typeof kind === "string" &&
      typeof text === "string" && text.length <= 6000);
    last = at;
    if (!speech(kind) && !actions.has(kind)) { ignored++; continue; }
    check(streamID == null || typeof streamID === "string");
    if (streamID && !streams.has(streamID)) streams.set(streamID, streams.size+1);
    const stream = streams.get(streamID) ?? null;
    const offsetMs = round(at-events[0].at);
    if (!speech(kind)) {
      if (["connection","delegation","interruption"].includes(kind)) flush();
      const event = { kind, offsetMs, stream };
      if (kind === "delivery") {
        check(channels.has(delivery?.channel) && states.has(delivery?.state));
        event.channel = delivery.channel;
        event.state = delivery.state;
      }
      replay.push(event);
      continue;
    }
    const timed = stream && ms(startMs) && ms(endMs) && endMs > startMs && endMs <= 86400000;
    const start = timed ? round(startMs) : null, end = timed ? round(endMs) : null;
    if (burst && burst.kind === kind && burst.stream === stream && timed && burst.endMs !== null &&
        start >= burst.startMs && start-burst.endMs <= 1500) {
      burst.text += text;
      burst.endMs = Math.max(end,burst.endMs);
      burst.packets++;
    } else {
      flush();
      burst = { kind, offsetMs, stream, startMs:start, endMs:end, text, packets:1, position:replay.length };
    }
  }
  flush();
  check(replay.some(e => speech(e.kind)));
  return { replay, ignored };
}

function synthetic(lesson) {
  check(Array.isArray(lesson?.turns) && lesson.turns.length <= 1000);
  const events = [];
  for (const t of lesson.turns) {
    check(["tutor","learner"].includes(t.role) && ["say","delegate","wait","finish","ink","erase","clear","undo","redo","share","unshare"].includes(t.action));
    const kind = t.role === "learner" ? "student" : "tutor";
    const text = t.dynamics?.heard ?? t.words;
    if (text && t.dynamics?.packets) {
      for (const p of t.dynamics.packets) {
        if (!p.dropped && !p.retransmission) events.push({ kind, at:t.index, streamID:"synthetic",
          startMs:p.start_ms, endMs:p.end_ms, text:p.delta });
      }
    } else if (text) {
      check(typeof text === "string");
      const { startMs, endMs } = t.dynamics ?? t;
      events.push({ kind, at:t.index, streamID:"synthetic", startMs, endMs, text });
    }
    if (t.action === "delegate") events.push({ kind:"delegation", at:t.index, text:"" });
  }
  return project(events).replay;
}

function measure(replay) {
  const order = replay.filter(e => speech(e.kind) || e.kind === "delegation").map(e => e.kind);
  const metrics = { delegations:order.filter(k => k === "delegation").length };
  metrics.delegationsPerSpeech = ratio(metrics.delegations,order.length-metrics.delegations);
  const dynamics = {};
  const turns = replay.filter(e => speech(e.kind));
  for (const role of ["student","tutor"]) {
    const spans = [], gaps = [], overlaps = [], rates = [], packetSizes = [];
    for (const [i,e] of turns.entries()) {
      if (e.kind !== role) continue;
      spans.push(e);
      packetSizes.push(e.words/e.packets);
      if (e.startMs === null || e.endMs <= e.startMs) continue;
      rates.push(e.words * 60000 / (e.endMs-e.startMs));
      const prev = turns[i-1];
      if (!prev || prev.stream !== e.stream || prev.kind === role || prev.endMs === null ||
          prev.startMs > e.startMs) continue;
      const gap = e.startMs-prev.endMs;
      if (gap < 0) overlaps.push(-gap);
      else gaps.push(gap);
    }
    const summary = {
      turns:spans.length, timed:rates.length, medianWords:median(spans.map(e => e.words)),
      questionRate:ratio(spans.filter(e => e.question).length,spans.length),
      wpm:median(rates), gapMs:median(gaps), overlapMs:median(overlaps),
      transitions:gaps.length+overlaps.length, overlapRate:ratio(overlaps.length,gaps.length+overlaps.length),
    };
    for (const [key,value] of Object.entries(summary)) {
      metrics[role + key[0].toUpperCase()+key.slice(1)] = value;
    }
    const profile = {};
    for (const [key,low,high] of [["wpm",40,400],["gapMs",0,10000],["overlapMs",0,10000],
      ["overlapRate",0,1],["packetWords",1,50]]) {
      const n = key === "packetWords" ? median(packetSizes) : summary[key];
      if (n !== null) profile[key] = Math.min(high,Math.max(low,n));
    }
    if (spans.length) dynamics[role] = profile;
  }
  return { metrics, order, dynamics };
}

export function calibrate(input, { consent, lesson, speed = 0 } = {}) {
  check(consent === true && input?.status?.traceVersion === 1 && typeof input.sessionID === "string" &&
    Array.isArray(input.events) && input.events.length <= 30000 &&
    (speed === 0 || (Number.isFinite(speed) && speed >= 0.1 && speed <= 100)));
  const { replay, ignored } = project(input.events);
  const { metrics, order, dynamics } = measure(replay);
  const result = { version:1, ignored, replay, metrics, dynamics:{ speed, pauseRate:0, overlapRate:0, ...dynamics } };
  if (lesson !== undefined) {
    const simulated = measure(synthetic(lesson));
    const differences = {};
    for (const [key,value] of Object.entries(metrics)) {
      const other = simulated.metrics[key];
      differences[key] = other === null || value === null ? null : Number((other-value).toFixed(4));
    }
    const count = Math.max(order.length,simulated.order.length);
    const matches = order.filter((kind,i) => kind === simulated.order[i]).length;
    result.comparison = { simulated:simulated.metrics, differences, observedOrder:order,
      simulatedOrder:simulated.order, actionAgreement:ratio(matches,count) };
  }
  return result;
}

// Virtual, content-free playback through the same scheduler as dynamic
// lessons. This probes timing only. Delegations are markers, never executed.
export function rehearse({ replay, dynamics }) {
  const config = dynamicsConfig(dynamics);
  let sent = 0;
  return replay.flatMap((e,i) => {
    if (e.kind === "delegation") return [{ kind:"delegation", atMs:sent*10 }];
    if (!speech(e.kind)) return [];
    const count = Math.min(e.words,850);
    const plan = planTurn(sent,{ index:i+1, role:e.kind, words:"x ".repeat(count).trim() },config);
    sent = plan.nextSent;
    return [{ kind:e.kind, words:count, startMs:plan.startMs, endMs:plan.endMs,
      packets:plan.packets.length, truncated:count !== e.words }];
  });
}

export function demonstration() {
  const streamID = "00000000-0000-4000-8000-000000000001";
  const events = [
    ["tutor",0,650,"Which side"], ["tutor",650,1500," is longer?"],
    ["student",2300,3100,"The left."], ["delegation",3200,null,"Handoff"],
    ["tutor",3600,4500,"Why?"], ["student",4300,5400,"It reaches farther."],
  ].map(([kind,startMs,endMs,text]) => ({ kind, text, version:1, boardID:null, streamID,
    startMs, endMs, at:1700000000000 + (endMs ?? startMs) }));
  return { status:{traceVersion:1}, sessionID:"00000000-0000-4000-8000-000000000002", events };
}

function read(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.size <= 16*1024*1024);
    return JSON.parse(readFileSync(fd,"utf8"));
  } finally { closeSync(fd); }
}

function main() {
  const string = {type:"string"}, boolean = {type:"boolean"};
  const { values:v } = parseArgs({options:{diagnostics:string, consent:boolean, demo:boolean,
    out:string, speed:string, lesson:string}});
  check(v.out && (v.demo ? !v.diagnostics && !v.consent : v.consent && v.diagnostics));
  const repo = realpathSync(new URL("../../",import.meta.url));
  const path = resolve(v.out);
  const parent = relative(repo,realpathSync(dirname(path)));
  check(parent === ".." || parent.startsWith("../") || parent === ".data" || parent.startsWith(".data/"));
  const result = calibrate(v.demo ? demonstration() : read(v.diagnostics),
    { consent:true, lesson:v.lesson === undefined ? undefined : read(v.lesson), speed:Number(v.speed ?? 0) });
  writeFileSync(path,JSON.stringify({ source:v.demo ? "demo" : "diagnostics", ...result,
    rehearsal:rehearse(result) },null,2)+"\n",
    {flag:"wx",mode:0o600});
}
if (import.meta.main) {
  try { main(); }
  catch {
    console.error("Calibration failed. Check consent, input shape and a new private output path. See CALIBRATION.md.");
    process.exitCode = 1;
  }
}
