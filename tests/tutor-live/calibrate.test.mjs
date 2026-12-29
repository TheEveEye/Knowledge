import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { calibrate, demonstration, rehearse } from "./calibrate.mjs";
import { dynamicsConfig, planTurn } from "./dynamics.mjs";

test("project caption deltas and actions without identifiers, private payloads or wall clock", () => {
  const d = demonstration(), secret = "PRIVATE-CONTENT";
  d.events.splice(1,0,{ ...d.events[0], kind:"delivery", delivery:{
    channel:"response",state:"sent",id:secret,digest:secret },trace:{ secret }, text:secret });
  d.events.push({...d.events.at(-1),kind:secret,text:secret});
  const r = calibrate(d,{ consent:true });
  for (const token of [secret,d.sessionID,d.events[0].streamID,"Which","170000000"]) {
    assert.ok(!JSON.stringify(r).includes(token));
  }
  assert.equal(r.ignored,1);
  assert.equal(r.replay[0].packets,2);
  assert.equal(r.replay[0].words,4);
  assert.equal(r.replay[1].state,"sent");
  assert.equal(r.metrics.tutorQuestionRate,1);
  assert.equal(r.metrics.studentGapMs,800);
  assert.equal(r.metrics.studentOverlapRate,0.5);
  assert.equal(r.metrics.studentOverlapMs,200);
  assert.equal(r.metrics.delegationsPerSpeech,0.25);
  assert.equal(dynamicsConfig(r.dynamics).student.wpm,157);
  assert.deepEqual(rehearse(r),rehearse(r));
  assert.deepEqual(rehearse(r).map(e => e.kind),["tutor","student","delegation","tutor","student"]);
});

test("exclude invalid durations and cross-stream transitions, clamp supported controls", () => {
  const d = demonstration();
  d.events[2].streamID = "second";
  d.events.at(-1).endMs = 1;
  d.events[4].endMs = 3610;
  const r = calibrate(d,{ consent:true, speed:2 });
  assert.equal(r.metrics.studentTimed,1);
  assert.equal(r.metrics.studentOverlapRate,null);
  assert.equal(r.metrics.tutorGapMs,null);
  assert.equal(r.dynamics.tutor.wpm,400);
  assert.equal(r.dynamics.speed,2);
  assert.equal(r.replay.at(-1).startMs,null);
});

test("compare delivered captions from the live scheduler and baseline lesson, never private words", () => {
  const d = demonstration();
  const turns = [
    {index:1,role:"tutor",action:"say",words:"hidden"},
    {index:2,role:"learner",action:"say",words:"hidden"},
    {index:3,role:"tutor",action:"delegate"},
    {index:4,role:"tutor",action:"say",words:"hidden"},
    {index:5,role:"learner",action:"say",words:"hidden"},
    {index:6,role:"learner",action:"finish"},
  ];
  const compare = () => calibrate(d,{ consent:true, lesson:{turns} }).comparison;
  assert.equal(compare().actionAgreement,1);
  assert.equal(compare().differences.studentWpm,null);
  const config = dynamicsConfig({ wpm:120, overlapRate:0, gapMs:100, repeatRate:1, packetWords:1, pauseRate:0 });
  let sent = 0;
  for (const t of turns.filter(t => t.words)) {
    t.dynamics = planTurn(sent,{ index:t.index, role:t.role==="learner" ? "student":"tutor",words:"secret caption" },config);
    sent = t.dynamics.nextSent;
  }
  const c = compare();
  assert.equal(c.differences.studentGapMs,-700);
  assert.equal(c.simulated.studentMedianWords,2);
  assert.equal(c.differences.tutorQuestionRate,-1);
  assert.doesNotMatch(JSON.stringify(c),/hidden|secret/);
  turns.splice(2,1);
  assert.equal(compare().differences.delegations,-1);
  assert.equal(compare().actionAgreement,0.4);
});

test("fail closed on unsupported input", () => {
  const d = demonstration();
  assert.throws(() => calibrate(d));
  assert.throws(() => calibrate(d,{ consent:true, speed:-1 }));
  assert.throws(() => calibrate({...d,events:[]},{consent:true}));
  assert.throws(() => calibrate({...d,status:{traceVersion:2}},{consent:true}));
  d.events.reverse();
  assert.throws(() => calibrate(d,{consent:true}));
});

test("local CLI requires consent, exclusive private output and redacted errors", t => {
  const dir = mkdtempSync(join(tmpdir(),"calibrate-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,"secret.json"), out = join(dir,"new.json");
  const run = (...args) => spawnSync(process.execPath,[fileURLToPath(new URL("./calibrate.mjs",import.meta.url)),
    ...args,"--out",out],{encoding:"utf8"});
  writeFileSync(path,"secret invalid JSON");
  const error = run("--consent","--diagnostics",path);
  assert.notEqual(error.status,0);
  assert.doesNotMatch(error.stdout+error.stderr,/secret/);
  writeFileSync(path,JSON.stringify(demonstration()));
  symlinkSync(path,path+".link");
  assert.notEqual(run("--consent","--diagnostics",path+".link").status,0);
  assert.notEqual(run("--diagnostics",path).status,0);
  assert.notEqual(run("--demo","--diagnostics",path).status,0);
  assert.equal(run("--consent","--diagnostics",path).status,0);
  assert.equal(statSync(out).mode & 0o777,0o600);
  assert.notEqual(run("--demo").status,0);
  assert.equal(JSON.parse(readFileSync(out,"utf8")).source,"diagnostics");
});
