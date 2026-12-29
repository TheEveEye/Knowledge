// Own every simulator we touch. Build once, keep device/port pairs
// isolated, and always wait for all active workers before cleanup.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readOptions, lanes, scenarios } from "./options.mjs";
import { courses } from "./courses.mjs";
import { write } from "./exchange.mjs";

const options = readOptions(process.argv.slice(2));
if (options.list) {
  console.log("Scripted", scenarios.join(" "));
  console.log("Teaching", Object.keys(courses).join(" "), "(current or review)");
  process.exit(0);
}
const { run, root, port, jobs, audio, course, condition, turns } = options;
const pool = lanes(options);
const build = resolve(".data/rehearsal-build");
const ocr = join(build,"CheckRecovery");
const results = [];
const active = new Set();
const created = new Set();
let stopping = false;
function stop() {
  stopping = true;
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
function create(type) {
  const device = simulator("create", "Tutor " + run, "com.apple.CoreSimulator.SimDeviceType." + type);
  assert.match(device,/^[A-F0-9-]{36}$/u);
  created.add(device);
  return device;
}
function boot(device) {
  simulator("boot",device);
  simulator("bootstatus",device);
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
  const args = course ? ["--teach",course,condition] : [name];
  return new Promise((ok,fail) => {
    const child = spawn("bash", ["tests/tutor-live/local.sh",device,...args], {
      detached:true, stdio:["ignore","inherit","inherit"],
      env:{ HOME:process.env.HOME, PATH:process.env.PATH, REHEARSAL_PORT:String(port+index),
        REHEARSAL_LANE:run, REHEARSAL_AUDIO:audio ? "1" : "0", REHEARSAL_TURNS:String(turns) },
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
    const start = Date.now();
    const outcome = { name, type, passed:false };
    results.push(outcome);
    try {
      console.log("Running",name,"on",type,"port",port+index);
      await local(device,name,index);
      outcome.recovery = recovery(name);
      const report = JSON.parse(readFileSync(join(root, (course ? "result" : name) + ".json")));
      assert.equal(report.network.blocked,0);
      if (course) assert.ok(report.reports.length === 2 && report.reports.every(v => v.finished));
      else assert.ok(report.finished && report.shutdownReceived && report.transport === (audio ? "webrtc" : "transcript"));
      outcome.passed = true;
    } catch (error) {
      outcome.failure = error.message;
      console.error("FAILED",name,error.message);
    }
    outcome.ms = Date.now() - start;
  }
}

mkdirSync(dirname(root),{recursive:true});
mkdirSync(root,{mode:0o700});
console.log("Tutor run",root);
for (let i=0; i<Math.min(jobs,pool.length); i++) {
  const probe = spawnSync("lsof",["-nP","-iTCP:"+(port+i),"-sTCP:LISTEN"]);
  assert.equal(probe.status,1,"Use a free loopback port with --port");
}
execFileSync("npm",["run","build"],{stdio:"inherit"});
execFileSync(process.execPath,["--test","packages/backend/test/tutor-*.test.mjs","tests/tutor-live/offline.test.mjs",
  "tests/tutor-live/exchange.test.mjs"],{stdio:"inherit"});
if (audio) {
  // Audio dependencies are installed separately. No installs on the
  // default transcript path or during a test run.
  await import("@roamhq/wrtc");
}
let built = false;
try {
  while (pool.length && !stopping) {
    const batch = pool.splice(0,jobs);
    for (const lane of batch) {
      if (stopping) break;
      lane.device = create(lane.type);
      boot(lane.device);
      if (!built) { compile(lane.device); built = true; }
      simulator("install",lane.device,join(build,"Build/Products/Debug-iphonesimulator/Knowledge.app"));
    }
    const statuses = await Promise.allSettled(batch.map(worker));
    for (const lane of batch) destroy(lane.device);
    for (const status of statuses) if (status.status === "rejected") throw status.reason;
  }
} finally {
  write(join(root,"run.json"), { run, audio, jobs, course, condition, interrupted:stopping, results });
  for (const device of created) destroy(device);
}
const passed = results.filter(r => r.passed).length;
console.log(passed + "/" + options.names.length, "passed in",root);
if (stopping || passed !== options.names.length) process.exitCode = 1;
