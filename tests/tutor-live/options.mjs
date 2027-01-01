import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { courses } from "./courses.mjs";
import { runFolder } from "./exchange.mjs";
import { readScenarios } from "./scenario.mjs";
import { labConditions } from "./lab.mjs";
import { loadReplay } from "./replay.mjs";

const base = ["valid","repair","rejected","retry","delegate"];
export const scenarios = base.concat(readdirSync(new URL("./cases/", import.meta.url)).sort()
  .filter(name => /^[a-z0-9-]+\.mjs$/u.test(name)).map(name => name.slice(0,-4)));

export function readOptions(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    help: { type:"boolean" }, all: { type:"boolean" }, audio: { type:"boolean" }, jobs: { type:"string" }, list: { type:"boolean" },
    cadence:{type:"boolean"}, lab:{ type:"boolean" }, strategies:{type:"string"}, timing:{ type:"string" }, seed:{ type:"string" }, speed:{ type:"string" },
    imports: { type:"string" }, session: { type:"string" }, replay: { type:"string" }, config: { type:"string" }, phone: { type:"boolean" }, validate: { type:"string" },
    run: { type:"string" }, teach: { type:"string" }, port: { type:"string" }, turns: { type:"string" },
  } });
  function imports(cases) {
    if (!cases.some(c=>c.course.import)) return {};
    assert.ok((values.lab || values.replay) && values.imports,
      "Imported courses require --lab and --imports DIR. Repeat --imports DIR for replay.");
    return { imports:resolve(values.imports) };
  }
  const custom = ["strategies","timing","seed","speed","cadence"].some(k=>values[k] !== undefined);
  assert.ok(!custom || values.lab && values.session,"Use lab options with --lab --session");
  assert.ok(!values.lab || values.session || values.validate || values.list, "Use --lab with single sessions or validation");
  if (values.help) return { help:true };
  if (values.list) return { list:true, catalog:readScenarios(values.config) };
  if (values.validate != null) {
    assert.ok(!positionals.length && Object.keys(values).every(key => ["validate","config","lab","imports"].includes(key)),
      "Use --validate CASE[,CASE] with optional --config");
    const catalog = readScenarios(values.config,values.lab);
    const ids = values.validate.split(",");
    assert.ok(ids.length <= 64 && ids.every(id => Object.hasOwn(catalog,id)), "See --list for scenarios");
    if (values.lab) assert.ok(ids.every(id=>catalog[id].resource.transfer),"Missing transfer exercise");
    const validate = [...new Set(ids)].map(id => ({ id, course:catalog[id] }));
    return { validate,...imports(validate) };
  }
  const jobs = Number(values.jobs ?? 1), port = Number(values.port ?? 18088), turns = Number(values.turns ?? 8);
  assert.ok(Number.isInteger(jobs) && jobs >= 1 && jobs <= 4, "Use --jobs 1 to 4");
  assert.ok(Number.isInteger(port) && port >= 1024 && port + jobs <= 65536, "Use a free loopback port");
  const audio = values.audio ?? false;
  const course = values.teach;
  const run = values.run ?? "run-" + Date.now();
  const root = runFolder(run);
  let names;
  if (values.replay != null) {
    assert.ok(values.run && !positionals.length && Object.keys(values).every(key=>["run","replay","port","imports"].includes(key)),
      "Use --replay SLOT --run NEW-NAME with optional --port");
    const baseline = loadReplay(values.replay);
    return { audio:false,jobs:1,port,turns:baseline.turns,run,root,replay:baseline.slot,
      sessions:{ [run]:baseline.spec },...imports([baseline.spec]),names:[run],phone:baseline.phone };
  }
  if (values.session != null) {
    assert.ok(!audio && !values.all && !course && !positionals.length && values.run && run.length <= 59,
      "Use --session CASE[,CASE] --run NAME with optional --config, --turns, --jobs or --phone");
    assert.ok(Number.isInteger(turns) && turns >= 2 && turns <= 20, "Use --turns 2 to 20");
    const catalog = readScenarios(values.config,values.lab);
    const arms = values.lab ? labConditions(values) : [undefined];
    const ids = values.session.split(",").flatMap(id=>arms.map(()=>id));
    assert.ok(ids.length <= 64 && ids.every(id => Object.hasOwn(catalog,id)), "See --list for scenarios");
    const sessions = Object.fromEntries(ids.map((id,i) => {
      const slot = ids.length === 1 ? run : run + "-" + String(i+1).padStart(2,"0");
      const lab = arms[i % arms.length];
      if (lab) assert.ok(catalog[id].resource.transfer, "Lab scenarios require a withheld transfer exercise");
      return [slot,{ id, course:catalog[id], ...(lab && { lab }) }];
    }));
    return { audio, jobs, port, turns, run, root, sessions, ...imports(Object.values(sessions)), names:Object.keys(sessions), phone:!!values.phone };
  }
  assert.ok(!values.config && !values.phone, "Use --config and --phone with --session");
  if (course != null) {
    assert.ok(Object.hasOwn(courses, course) && positionals.length === 1 && ["current","review"].includes(positionals[0]) &&
      !values.all && !audio && jobs === 1 && values.run, "Use --teach COURSE current|review --run NAME");
    assert.ok(Number.isInteger(turns) && turns >= 2 && turns <= 20, "Use --turns 2 to 20");
    names = [course];
  } else {
    assert.ok(!values.turns && !(values.all && positionals.length));
    names = values.all ? scenarios : positionals.length ? positionals : base;
    assert.ok(new Set(names).size === names.length && names.every(name => scenarios.includes(name)),
      "Use --list to see available scenarios. Each case can run once per named run.");
    // Fragment timing and follow-up event injection assume a synthetic clock.
    const needsText = ["phone-graph-ink", "phone-graph-controls", "phone-path-controls", "phone-forecast"];
    assert.ok(!audio || names.every(name => base.includes(name) || name.startsWith("phone-") && !needsText.includes(name)),
      "Use --audio with the original five or noninteractive phone cases");
  }
  return { audio, jobs, port, turns, run, root, names, course, condition:course ? positionals[0] : undefined };
}

// Cases in a lane share an installed app, never a lesson, user, peer or
// database. A single worker handles the two screen sizes successively.
export function lanes({ names, jobs, sessions, phone:usePhone }) {
  const onPhone = n => sessions ? !!usePhone : n.startsWith("phone-");
  const phone = names.filter(onPhone);
  const pad = names.filter(n => !onPhone(n));
  function split(list, type, count) {
    const active = Math.min(count, list.length);
    return Array.from({ length:active }, (_,i) => ({ type, queue:list.filter((_,k) => k % active === i) }));
  }
  const phones = phone.length ? Math.min(phone.length, Math.max(1, Math.round(jobs * phone.length / names.length))) : 0;
  const pads = Math.max(1, jobs - phones);
  return [...split(pad, "iPad-Pro-11-inch-M5-12GB", pads), ...split(phone, "iPhone-16-Pro", phones)];
}
