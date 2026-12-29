import { randomUUID as fresh } from "node:crypto";
import assert from "node:assert/strict";
import { z } from "zod";

// imports.js allocates concept and fact IDs at extraction. Production later
// sorts equal-position evidence by UUID, which changes positional model keys.
// Record the actual ID stream during initial analysis. Replay it in that
// analysis scope only. Auth, ownership, leases and other operations stay fresh.
let active;
export function issuedIDs() { return active?.ids.length ?? 0; }

export function randomUUID() {
  if (!active) return fresh();
  const id = active.saved ? active.saved[active.ids.length] : fresh();
  assert.ok(id, "Unexpected import identifier");
  active.ids.push(id);
  return id;
}

export async function collectIDs(saved, work) {
  assert.ok(!active, "One active import per lab process");
  if (saved) {
    z.array(z.uuidv4()).parse(saved);
    assert.equal(new Set(saved).size, saved.length);
  }
  const ids = [];
  active = { ids, saved };
  try {
    await work();
    if (saved) assert.equal(ids.length, saved.length, "Unused import identifiers");
    return ids;
  } finally { active = undefined; }
}
