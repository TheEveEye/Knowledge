// Own every simulator we touch. Build once, keep device/port pairs
// isolated, and always wait for all active workers before cleanup.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { availableParallelism } from "node:os";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { readOptions, lanes, scenarios } from "./options.mjs";
import { runFolder, write } from "./exchange.mjs";
import { inspectLesson } from "./quality.mjs";
import { report } from "./report.mjs";

const options = readOptions(process.argv.slice(2));
if (options.help) {
  console.log([
    "npm run test:tutor-live -- --session CASE[,CASE] --run NAME [--jobs 1..4] [--turns 2..20] [--phone] [--port FIRST] [--config FILE]",
    "Add --lab [--strategies standard,contrast,faded] [--timing clean|natural|disrupted|PROFILE] [--cadence] [--seed N] [--speed 0..100] for independent probes and judges.",
    "Use --list or --validate CASE[,CASE] with optional --config FILE to check the cases.",
    "For an imported lab case, pass --imports DIR containing its pinned local replay manifest.",
    "A session waits for independent Codex roles. Read tests/tutor-live/README.md for the coordinator prompt.",
    "node tests/tutor-live/status.mjs NAME",
    "node tests/tutor-live/role.mjs SLOT ROLE brief",
    "node tests/tutor-live/compare.mjs NEW-REPORT NAME [NAME ...]",
    "For technical replay only, use --replay SLOT --run NEW-NAME. No roles or teaching scores.",
    "Scripted checks use --all or space-separated check names. Add --audio only for a separate media check.",
  ].join("\n"));
  process.exit(0);
}
if (options.list) {
  console.log("Scripted", scenarios.join(" "));
  console.log("Single session", Object.keys(options.catalog).join(" "));
  process.exit(0);
}
function validate(cases) {
  const unique = [...new Map(cases.map(item => [item.id,item])).values()];
  execFileSync("bash",["tests/tutor-live/local.sh","--validate"], {
    stdio:["pipe","inherit","inherit"], input:JSON.stringify(unique),
    env:{ HOME:process.env.HOME, PATH:process.env.PATH, REHEARSAL_IMPORTS:options.imports },
  });
}
function buildBackend() {
  execFileSync("npm",["run","build"],{stdio:"inherit"});
}
if (options.validate) {
  buildBackend();
  validate(options.validate);
  process.exit(0);
}
const { run, root, port, jobs, audio, course, condition, turns, sessions, replay } = options;
const pool = lanes(options);
const build = resolve(".data/rehearsal-build");
const ocr = join(build,"CheckRecovery");
const results = [];
const start = performance.now();
const elapsed = () => Math.round(performance.now()-start);
const timing = { checksMs:0, buildMs:0, devicesMs:0, workersMs:0, teardownMs:0 };
const slots = new Set();
const git = (...args) => spawnSync("git",args,{encoding:"utf8"}).stdout?.trim();
const revision = git("rev-parse","--short=12","HEAD");
const modified = !!git("status","--porcelain","--","tests/tutor-live","tests/import-live","packages","apps","package*.json");
const stamp = { revision, modified, node:process.version, started:new Date().toISOString() };
function failSlot(slot,reason) {
  if (!slots.delete(slot)) return;
  write(join(runFolder(slot),"failed.json"), { failed:true,reason });
}
const active = new Set();
const cancel = new AbortController();
const created = new Set();
let stopping = false;
function stop() {
  stopping = true;
  cancel.abort();
  for (const p of active) {
    // Signal only the local.sh group that this worker launched. The shell
    // removes its own Unix-socket cluster on exit.
    try { process.kill(-p.pid, "SIGTERM"); } catch {}
  }
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

function preflight() {
  const inventory = spawnSync("pgrep", ["-lx", "xcodebuild"], { encoding:"utf8" });
  assert.equal(inventory.status, 1, "Check active builds before using Xcode. " + inventory.stdout);
}
function simulator(...args) {
  preflight();
  return execFileSync("xcrun", ["simctl", ...args], { encoding:"utf8", timeout:120_000 }).trim();
}
// Cold boot may leave hundreds of runnable processes after bootstatus.
// Read counts only. Avoid the trailing load average, which can stay
// elevated for minutes after cleanup. Jobs is a concurrency ceiling.
async function roomForMore() {
  const limit = Math.max(32,4*availableParallelism());
  const until = elapsed()+30_000;
  do {
    const sample = spawnSync("ps",["-axo","state="],{encoding:"utf8",timeout:5_000});
    if (sample.status !== 0) return false;
    const running = sample.stdout.match(/^[ \t]*R/gmu)?.length ?? 0;
    if (running <= limit) return true;
    if (stopping || elapsed() >= until) return false;
    await delay(1_000);
  } while (!stopping);
  return false;
}

function create(type) {
  const device = simulator("create", "Tutor " + run, "com.apple.CoreSimulator.SimDeviceType." + type);
  assert.match(device,/^[A-F0-9-]{36}$/u);
  created.add(device);
  return device;
}
function destroy(device) {
  if (!created.has(device)) return;
  try { simulator("shutdown",device); } catch {}
  simulator("delete",device);
  created.delete(device);
}
function compile(device) {
  const args = ["-project","apps/ios/Knowledge.xcodeproj","-scheme","Knowledge Local","-configuration","Debug",
    "-destination","platform=iOS Simulator,id=" + device, "-derivedDataPath",build,
    "-disableAutomaticPackageResolution","SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG TUTOR_REHEARSAL",
    "PRODUCT_BUNDLE_IDENTIFIER=dev.kiwiapps.Knowledge.Rehearsal","build"];
  const wrapper = process.env.AXBUILD;
  if (wrapper) {
    assert.ok(wrapper.startsWith("/"), "AXBUILD must be an absolute path");
    accessSync(wrapper, constants.X_OK);
    execFileSync(wrapper, ["--help"], { stdio:"ignore" });
    preflight();
    execFileSync(wrapper, ["xcodebuild", ...args], { stdio:"inherit" });
  } else {
    preflight();
    const log = join(root,"build.log");
    const handle = openSync(log,"wx");
    try {
      console.log("Building the simulator app. Log",log);
      execFileSync("xcodebuild", args, { stdio:["ignore",handle,handle] });
    } catch (error) {
      console.error(readFileSync(log,"utf8").split("\n").slice(-40).join("\n"));
      throw error;
    } finally { closeSync(handle); }
  }
  if (options.names.some(n => ["phone-rejected","phone-retry","board-followup"].includes(n))) {
    preflight();
    execFileSync("xcrun", ["swiftc","tests/tutor-live/CheckRecovery.swift","-o",ocr], { stdio:"inherit" });
  }
}

function local(device, name, index) {
  const args = replay ? ["--replay",replay] : sessions ? ["--session"] : course ? ["--teach",course,condition] : [name];
  return new Promise((ok,fail) => {
    const child = spawn("bash", ["tests/tutor-live/local.sh",device,...args], {
      detached:true, stdio:["ignore","inherit","inherit"],
      env:{ HOME:process.env.HOME, PATH:process.env.PATH, REHEARSAL_IMPORTS:options.imports, REHEARSAL_PORT:String(port+index),
        REHEARSAL_LANE:sessions ? name : run, REHEARSAL_AUDIO:audio ? "1" : "0", REHEARSAL_TURNS:String(turns) },
    });
    active.add(child);
    child.once("error", fail);
    child.once("close", (code,signal) => {
      active.delete(child);
      if (code === 0) ok();
      else fail(Error("Local session exited " + (signal ?? code)));
    });
  });
}

function recovery(name) {
  const check = (status,file) => execFileSync(ocr,[status,join(root,file + ".png")],
    { encoding:"utf8",timeout:120_000 }).trim();
  if (name === "board-followup") return [check("followup",name)];
  if (name === "phone-rejected") return [check("failed",name)];
  if (name === "phone-retry") return [check("failed",name + "-before"),check("recovered",name)];
}

async function worker({ queue,type,device }, index) {
  for (const name of queue) {
    if (stopping) return;
    const outcome = { name, type, scenario:sessions?.[name]?.id, passed:false, startMs:elapsed() };
    results.push(outcome);
    try {
      console.log("Running",name,"on",type,"port",port+index);
      await local(device,name,index);
      if (!sessions) outcome.recovery = recovery(name);
      const folder = sessions ? runFolder(name) : root;
      const report = JSON.parse(readFileSync(join(folder, (sessions || course ? "result" : name) + ".json")));
      assert.equal(report.network.blocked,0);
      if (replay) {
        assert.ok(report.finished && report.mode === "replay" && report.source === replay);
        assert.equal(JSON.parse(readFileSync(join(folder,"replay.json"))).matched,true);
        console.log("PASS technical replay of",replay,"including its observed failures. No teaching evaluation.");
      } else if (sessions) {
        assert.ok(report.finished && report.mode === "single");
        const judgment = sessions[name].lab
          ? JSON.parse(readFileSync(join(folder,"quality.json"),"utf8"))
          : await inspectLesson(folder,cancel.signal);
        console.log("PASS",name,"independent evaluation",judgment.findings.length,"findings");
      } else if (course) assert.ok(report.reports.length === 2 && report.reports.every(v => v.finished));
      else assert.ok(report.finished && report.shutdownReceived && report.transport === (audio ? "webrtc" : "transcript"));
      outcome.passed = true;
    } catch (error) {
      if (sessions) failSlot(name,stopping ? "interrupted" : "session or evaluation failed");
      outcome.failure = error.message;
      console.error("FAILED",name,error.message);
    }
    outcome.ms = elapsed() - outcome.startMs;
  }
}

mkdirSync(dirname(root),{recursive:true});
mkdirSync(root,{mode:0o700});
console.log("Tutor run",root);
let built = false;
try {
  if (sessions) {
    for (const [slot,spec] of Object.entries(sessions)) {
      const folder = runFolder(slot);
      if (folder !== root) mkdirSync(folder,{mode:0o700});
      slots.add(slot);
      const device = pool.find(lane => lane.queue.includes(slot)).type;
      write(join(folder,"scenario.json"),{ ...spec, device, build:stamp, batch:run, replay });
      console.log("Session",slot,"uses",spec.id);
    }
    write(join(root,"batch.json"),{ slots:options.names, jobs, turns, build:stamp });
  }
  for (let i=0; i<Math.min(jobs,pool.length); i++) {
    const probe = spawnSync("lsof",["-nP","-iTCP:"+(port+i),"-sTCP:LISTEN"]);
    assert.equal(probe.status,1,"Use a free loopback port with --port");
  }
  buildBackend();
  if (sessions) validate(Object.values(sessions).map(({id,course})=>({id,course})));
  execFileSync(process.execPath,["--test","packages/backend/test/tutor-*.test.mjs","tests/tutor-live/offline.test.mjs",
    "tests/tutor-live/exchange.test.mjs","tests/tutor-live/audit.test.mjs",
    ...["panel","dynamics","calibrate","curriculum","ink","learner-state","report","lab","imported"].map(n=>"tests/tutor-live/"+n+".test.mjs")],{stdio:"inherit"});
  if (audio) {
    // Probe in an isolated child. Do not retain native peer threads in
    // the scheduler, which has to exit on its own after all runs finish.
    execFileSync(process.execPath, ["--input-type=module","-e","import '@roamhq/wrtc'; process.exit(0)"],
      { cwd:resolve("tests/tutor-live"), stdio:"inherit", env:{ PATH:process.env.PATH } });
  }
  timing.checksMs = elapsed();
  await setImmediate();
  while (pool.length && !stopping) {
    const batch = pool.splice(0,jobs);
    const preparing = elapsed();
    // Build once against a fresh, shut-down destination. Concurrent
    // first boots can starve the compiler and the simulator services.
    if (!built) {
      batch[0].device = create(batch[0].type);
      const compiling = elapsed();
      try { compile(batch[0].device); }
      finally { timing.buildMs = elapsed() - compiling; }
      built = true;
      await setImmediate();
    }
    // Limit cold starts, independently of lesson concurrency. Let a
    // pending interrupt reach the cleanup handler between simctl calls.
    for (let i=0; i<batch.length && !stopping; i+=2) {
      if (i && !await roomForMore()) {
        pool.unshift(...batch.splice(i));
        if (!stopping) console.log("Host busy. Limiting this batch to",batch.length,"workers and queuing the rest.");
        break;
      }
      const pair = batch.slice(i,i+2);
      for (const lane of pair) {
        if (stopping) break;
        lane.device ??= create(lane.type);
        console.log("Booting",lane.type,lane.device);
        simulator("boot",lane.device);
        await setImmediate();
      }
      for (const lane of pair) {
        if (stopping) break;
        simulator("bootstatus",lane.device);
        await setImmediate();
        if (stopping) break;
        simulator("install",lane.device,join(build,"Build/Products/Debug-iphonesimulator/Knowledge.app"));
        await setImmediate();
      }
    }
    timing.devicesMs = elapsed() - timing.checksMs - timing.buildMs - timing.workersMs - timing.teardownMs;
    if (stopping) break;
    console.log("Starting",batch.length,"workers after",elapsed()-preparing,"ms of batch setup");
    const running = elapsed();
    const statuses = await Promise.allSettled(batch.map(worker));
    const done = elapsed();
    timing.workersMs += done - running;
    for (const lane of batch) if (lane.device) destroy(lane.device);
    timing.teardownMs += elapsed() - done;
    for (const status of statuses) if (status.status === "rejected") throw status.reason;
  }
} finally {
  const complete = !stopping && results.length === options.names.length && results.every(r => r.passed);
  try {
    for (const slot of slots) if (!results.some(r => r.name === slot && r.passed)) {
      failSlot(slot,stopping ? "interrupted" : "setup failed");
    }
    write(join(root,"run.json"), { run, audio, jobs, course, condition, replay, interrupted:stopping,
      build:stamp, timing, expected:options.names, complete, results });
  } finally {
    const errors = [];
    for (const device of created) {
      try { destroy(device); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors,"Failed to remove rehearsal devices");
  }
}
const passed = results.filter(r => r.passed).length;
console.log(passed + "/" + options.names.length, "passed in",root);
console.log("Wall time by phase",timing);
if (stopping || passed !== options.names.length) process.exitCode = 1;
else if (sessions && !replay) await report(options.names, join(root,"report.html"));
