import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { courses } from "./courses.mjs";
import { runFolder } from "./exchange.mjs";

const base = ["valid","repair","rejected","retry","delegate"];
export const scenarios = base.concat(readdirSync(new URL("./cases/", import.meta.url)).sort()
  .filter(name => /^[a-z0-9-]+\.mjs$/u.test(name)).map(name => name.slice(0,-4)));

export function readOptions(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    all: { type:"boolean" }, audio: { type:"boolean" }, jobs: { type:"string" }, list: { type:"boolean" },
    run: { type:"string" }, teach: { type:"string" }, port: { type:"string" }, turns: { type:"string" },
  } });
  if (values.list) return { list:true };
  const jobs = Number(values.jobs ?? 1), port = Number(values.port ?? 18088), turns = Number(values.turns ?? 8);
  assert.ok(Number.isInteger(jobs) && jobs >= 1 && jobs <= 8, "Use --jobs 1 to 8");
  assert.ok(Number.isInteger(port) && port >= 1024 && port + jobs <= 65536, "Use a free loopback port");
  const audio = values.audio ?? false;
  const course = values.teach;
  const run = values.run ?? "run-" + Date.now();
  const root = runFolder(run);
  let names;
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
    assert.ok(!audio || names.every(name => base.includes(name) || name.startsWith("phone-")),
      "Use --audio with the original five or phone cases");
  }
  return { audio, jobs, port, turns, run, root, names, course, condition:course ? positionals[0] : undefined };
}

// Cases in a lane share an installed app, never a lesson, user, peer or
// database. A single worker handles the two screen sizes successively.
export function lanes({ names, jobs }) {
  const phone = names.filter(n => n.startsWith("phone-"));
  const pad = names.filter(n => !n.startsWith("phone-"));
  function split(list, type, count) {
    const active = Math.min(count, list.length);
    return Array.from({ length:active }, (_,i) => ({ type, queue:list.filter((_,k) => k % active === i) }));
  }
  const phones = phone.length ? Math.min(phone.length, Math.max(1, Math.round(jobs * phone.length / names.length))) : 0;
  const pads = Math.max(1, jobs - phones);
  return [...split(pad, "iPad-Pro-11-inch-M5-12GB", pads), ...split(phone, "iPhone-16-Pro", phones)];
}
