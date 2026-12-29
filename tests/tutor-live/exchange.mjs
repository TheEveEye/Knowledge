// A bounded, local file exchange. A role sees one scoped packet and may
// commit one answer to that packet. The simulator never invokes a model.
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inkAction } from "./ink.mjs";
import { learnerObservation } from "./learner-state.mjs";
import { z } from "zod";

export const roles = /^(?:tutor-[12]|learner|planner-[12]|grader-[12]|evaluator(?:-[12])?|adjudicator)$/;
const runName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const utterance = z.string().trim().min(1).max(1700);
const decision = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("say"), words: utterance }),
  z.strictObject({ action: z.literal("delegate"), words: utterance.optional() }),
  z.strictObject({ action: z.literal("wait") }),
]);
const reaction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("say"), words: utterance }),
  z.strictObject({ action: z.literal("finish") }),
  z.strictObject({ action: z.literal("wait") }),
]);

const activeReaction = z.discriminatedUnion("action",
  [...reaction.options,...inkAction.options].map(option=>option.extend({observation:learnerObservation.optional()})));

export function runFolder(run) {
  assert.match(run, runName);
  return resolve(".data/outputs/tutor-live", run);
}

function check(role, value, input) {
  if (role.startsWith("tutor-")) return decision.parse(value);
  if (role === "learner") {
    if (!input?.state) return reaction.parse(value);
    const parsed = activeReaction.parse(value);
    assert.ok(input.inkFormat || ["say","finish","wait"].includes(parsed.action), "This session has no editable notebook");
    return parsed;
  }
  // Production parsing and repair must see the actual proposal, even
  // if it is invalid. No automatic rewriting of plans or observations.
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return value;
}

function read(path) { return JSON.parse(readFileSync(path, "utf8")); }

// Publish complete files only. A second writer cannot replace an answer.
export function write(path, value) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try { linkSync(temp, path); } finally { unlinkSync(temp); }
}

export function inbox(root, role) {
  assert.match(role, roles);
  return join(root, "inbox", role);
}

export function createExchange(root) {
  const counts = new Map();
  function end(role) {
    const dir = inbox(root, role);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!existsSync(join(dir, "closed.json"))) write(join(dir, "closed.json"), { closed: true });
  }
  async function ask(role, input, { signal, timeout = 900_000 } = {}) {
    const dir = inbox(root, role);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    assert.ok(!existsSync(join(dir, "closed.json")), "Role already closed");
    const id = (counts.get(role) ?? 0) + 1;
    counts.set(role, id);
    const stem = join(dir, String(id).padStart(3, "0"));
    signal?.throwIfAborted();
    const expires = Date.now() + timeout;
    write(stem + ".input.json", { id, role, input, expires });
    console.log("Awaiting", role, id, "in", dir);
    try {
      while (Date.now() < expires) {
        signal?.throwIfAborted();
        if (existsSync(stem + ".output.json")) {
          const response = read(stem + ".output.json");
          assert.equal(response.id, id);
          return check(role, response.value, input);
        }
        await delay(120, undefined, { signal });
      }
      throw Error("No local response for " + role + " #" + id);
    } catch (error) {
      end(role);
      throw error;
    }
  }
  return { ask, end, counts };
}

export async function next(root, role, wait) {
  const dir = inbox(root, role);
  const end = Date.now() + wait;
  do {
    const stopped = join(root,"stopped.json");
    if (existsSync(join(dir,"closed.json")) || existsSync(join(root,"failed.json")) ||
        (existsSync(stopped) && (role !== "evaluator" || !read(stopped).completed))) return { closed:true };
    if (existsSync(dir)) {
      for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith(".input.json") || existsSync(join(dir, name.replace(".input.", ".output.")))) continue;
        const packet = read(join(dir, name));
        if (packet.expires <= Date.now()) return { closed:true };
        return packet;
      }
    }
    if (wait) await delay(300);
  } while (Date.now() < end);
  return { waiting: true };
}

export async function submit(root, role, id, value) {
  const current = await next(root, role, 0);
  assert.equal(current.id, id, "Packet expired, already answered or out of order");
  if (role === "learner" && current.input.kind === "transfer") {
    const { checkProbe } = await import("./panel.mjs");
    checkProbe(value);
  } else if (role === "evaluator-1" || role === "evaluator-2" || role === "adjudicator") {
    const { checkPanel } = await import("./panel.mjs");
    checkPanel(value,current.input);
  } else if (role === "evaluator" && current.input.kind === "session") {
    const { checkQuality } = await import("./quality.mjs");
    checkQuality(value, current.input);
  } else if (role === "evaluator") {
    const { checkEvidence } = await import("./assessment.mjs");
    checkEvidence(value, current.input.examples);
  }
  const checked = check(role,value,current.input);
  assert.equal((await next(root,role,0)).id,id,"Packet expired or already answered");
  write(join(inbox(root, role), String(id).padStart(3, "0") + ".output.json"), { id, value:checked });
}
