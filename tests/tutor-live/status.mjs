// Coordinator view. No prompts, profiles, grader text or participant replies.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { inbox, runFolder } from "./exchange.mjs";

const names = process.argv.slice(2);
assert.ok(names.length, "Use node tests/tutor-live/status.mjs RUN [RUN ...]");
for (const name of names) {
  const parent = runFolder(name);
  assert.ok(existsSync(parent), "Run has not started yet");
  const batch = join(parent,"batch.json");
  const slots = existsSync(batch) ? JSON.parse(readFileSync(batch)).slots :
    existsSync(join(parent,"scenario.json")) ? [name] :
    readdirSync(dirname(parent)).filter(d => d.startsWith(name + "-") && /^\d\d$/u.test(d.slice(name.length+1)));
  for (const slot of slots.sort()) {
    const root = runFolder(slot);
    const exists = file => existsSync(join(root,file));
    const replay = exists("scenario.json") && JSON.parse(readFileSync(join(root,"scenario.json"))).replay;
    const turns = exists("result.json") ? JSON.parse(readFileSync(join(root,"result.json"))).turns :
      exists("turns") ? readdirSync(join(root,"turns")).filter(n => n.endsWith(".json")).length : 0;
    const pending = [];
    for (const role of ["learner","tutor-1","planner-1","evaluator","evaluator-1","evaluator-2","adjudicator"]) {
      const directory = inbox(root,role);
      if (!existsSync(directory) || existsSync(join(directory,"closed.json"))) continue;
      const files = readdirSync(directory);
      for (const file of files) {
        if (file.endsWith(".input.json") && !files.includes(file.replace(".input.",".output."))) {
          pending.push(role + " #" + Number(file.split(".")[0]));
        }
      }
    }
    const label = exists("failed.json") ? "failed · " + JSON.parse(readFileSync(join(root,"failed.json"))).reason :
      replay ? "technical replay of " + replay + (exists("replay.json") ?
        (JSON.parse(readFileSync(join(root,"replay.json"))).matched ? " · matched" : " · diverged") : "") :
      exists("quality.json") ? "evaluated" : exists("failure-1.json") ||
      exists("stopped.json") && !exists("result.json") ? "failed" : pending.length ?
      "awaiting " + pending.join(", ") : exists("result.json") ? "closed, pending evaluation" :
      exists("inbox") ? "processing" : "queued or starting";
    console.log(slot, turns, "turns ·",label);
  }
}
