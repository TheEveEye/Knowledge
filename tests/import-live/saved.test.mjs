import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { read } from "./exchange.mjs";
import { readback } from "./saved.mjs";

function fixture(t) {
  const output = mkdtempSync(join(tmpdir(), "saved-"));
  t.after(() => rmSync(output, { recursive: true }));
  const file = join(output, "queries.json");
  function load(queries) {
    writeFileSync(file, JSON.stringify(queries));
    return readback(file, [{}, {}], output);
  }
  return { load, result: join(output, "readback-2.json") };
}

test("readback is opt-in and bounds input before import", t => {
  const { load } = fixture(t);
  assert.equal(readback(), undefined);
  for (const list of [[[]], [[], [" "]], [[], ["x".repeat(501)]], [[], Array(33).fill("a")], [[], [3]]])
    assert.throws(() => load(list));
  assert.throws(() => load("x".repeat(512 * 1024)), /bounded local file/);
});

const first = { id: "a", version: "v1", sourceIDs: ["old"], canDiscuss: false, task: null };
const second = { id: "b", version: "v2", sourceIDs: ["new", "old"], canDiscuss: true,
  task: { version: "task" }, preview: "A pear" };
const catalog = { revisionID: "r", items: [first, second] };
const snapshot = { subject: { revisionID: "r" }, materials: catalog.items, entries: [],
  sources: ["old", "new"].map(id => ({ id, status: "ready", digest: "unused" })), jobs: ["unused"] };
const stage = { subjectId: "s", index: 1, sourceID: "new" };

test("queries preserve server ranking and misses, opens use exact sources and eligible versions", async t => {
  const { load, result } = fixture(t);
  const probe = load([["unused"], ["pear & fig?", "missing"]]);
  const calls = [];
  async function api(url, payload) {
    switch (url) {
      case "/subjects/s/snapshot": return snapshot;
      case "/subjects/s/materials": return catalog;
      case "/subjects/s/materials?search=pear%20%26%20fig%3F": return { ...catalog, items: [second, first] };
      case "/subjects/s/materials?search=missing": return { ...catalog, items: [] };
      case "/subjects/s/materials/open": {
        calls.push(payload);
        const item = catalog.items.find(i => i.id === payload.items[0].id);
        const visibility = payload.intent === "study" ? "private" : "open";
        return { revisionID: "r", items: [{ item, parts: [{ sourceID: "old", visibility }], help: ["hint"] }] };
      }
      default: assert.fail(url);
    }
  }
  await probe({ ...stage, api });
  assert.deepEqual(calls, [
    { intent: "study", sourceIDs: ["old"], items: [{ id: "a", version: "v1" }] },
    { intent: "study", sourceIDs: ["new", "old"], items: [{ id: "b", version: "v2" }] },
    { intent: "tutor", sourceIDs: ["new", "old"], items: [{ id: "b", version: "v2" }] },
    { intent: "practice", sourceIDs: ["new", "old"], items: [{ id: "b", version: "v2", taskVersion: "task" }] },
  ]);
  const saved = read(result);
  assert.deepEqual(saved.probes.map(p => p.hits), [["b", "a"], []]);
  assert.deepEqual(saved.items, catalog.items);
  assert.deepEqual(saved.delivered.map(d => d.intent), calls.map(c => c.intent));
  assert.equal(saved.snapshotBytes, Buffer.byteLength(JSON.stringify(snapshot)));
  assert.equal(saved.listBytes, Buffer.byteLength(JSON.stringify(catalog)));
  assert.ok(!JSON.stringify(saved).includes("unused"));
});

test("inconsistent results fail without writing a successful readback", async t => {
  const { load, result } = fixture(t);
  const probe = load([[], ["pear"]]);
  const open = part => ({ revisionID: "r", items: [{ item: first, parts: [part], help: [] }] });
  for (const [responses, reason] of [
    [[{ ...snapshot, materials: [] }, catalog], /Snapshot/],
    [[snapshot, catalog, { ...catalog, revisionID: "changed" }], /changed/],
    [[snapshot, catalog, { ...catalog, items: [{ ...first, version: "stale" }] }], /stale/],
    [[snapshot, catalog, catalog, open({ sourceID: "other", visibility: "open" })], /scope/],
    [[snapshot, catalog, catalog, open({ sourceID: "old", visibility: "hint" })], /protected/],
  ]) {
    await assert.rejects(probe({ ...stage, api: async () => responses.shift() }), reason);
    assert.ok(!existsSync(result));
  }
});
