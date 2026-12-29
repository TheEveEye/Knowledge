import assert from "node:assert/strict";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { write } from "../tutor-live/exchange.mjs";
import { read } from "./exchange.mjs";

const checks = z.array(z.array(z.string().trim().min(1).max(500)).max(32)).max(32);
const size = value => Buffer.byteLength(JSON.stringify(value));

// Keep queries separate from the import manifest, processor requests and replay digest.
export function readback(file, files, output) {
  if (file === undefined) return;
  const queries = checks.parse(read(file, 512 * 1024));
  assert.equal(queries.length, files.length, "Supply one query list per source, in order");
  return async ({ api, subjectId, index, sourceID }) => {
    const base = "/subjects/" + subjectId, root = base + "/materials";
    const started = performance.now();
    const snapshot = await api(base + "/snapshot");
    const fetched = performance.now();
    const catalog = await api(root);
    const listed = performance.now();
    const { items, revisionID } = catalog;
    assert.equal(snapshot.subject.revisionID, revisionID);
    assert.ok(isDeepStrictEqual(snapshot.materials, items), "Snapshot and material list disagree");
    const sources = snapshot.sources.map(({ id, title, kind, status }) => ({ id, title, kind, status }));
    const ready = new Set(sources.filter(s => s.status === "ready").map(s => s.id));
    assert.ok(ready.has(sourceID), "Saved source missing from snapshot");

    const versions = new Map(items.map(item => [item.id, item.version]));
    const probes = [];
    for (const query of queries[index]) {
      const start = performance.now();
      const response = await api(root + "?search=" + encodeURIComponent(query));
      const ms = performance.now() - start;
      assert.equal(response.revisionID, revisionID);
      const hits = response.items.map(({ id, version }) => {
        assert.equal(versions.get(id), version, "Search hit missing or stale");
        return id;
      });
      probes.push({ query, hits, ms });
    }

    const delivered = [];
    for (const { id, version, sourceIDs, canDiscuss, task } of items) {
      // Required context can come from an earlier file. Use exactly the advertised scope.
      assert.ok(sourceIDs.length && sourceIDs.every(source => ready.has(source)), "Unavailable material source");
      for (const intent of ["study", "tutor", "practice"]) {
        if ((intent === "tutor" && !canDiscuss) || (intent === "practice" && !task)) continue;
        const choice = intent === "practice" ? { id, version, taskVersion: task.version } : { id, version };
        const start = performance.now();
        const response = await api(root + "/open", { sourceIDs, intent, items: [choice] });
        const ms = performance.now() - start;
        assert.equal(response.revisionID, revisionID);
        assert.equal(response.items.length, 1);
        const [{ item, parts, help }] = response.items;
        assert.equal(item.id, id);
        assert.equal(item.version, version);
        assert.deepEqual(item.sourceIDs, sourceIDs);
        for (const part of parts) {
          assert.ok(sourceIDs.includes(part.sourceID), "Part outside material scope");
          assert.ok(part.visibility === "open" || (intent === "study" && part.visibility === "private"),
            "Unexpected protected part before help");
        }
        delivered.push({ id, intent, ms, item, parts, help });
      }
    }
    write(join(output, "readback-" + (index + 1) + ".json"), {
      revisionID, sourceID, items, entries: snapshot.entries, sources,
      snapshotMs: fetched - started, snapshotBytes: size(snapshot), listMs: listed - fetched, listBytes: size(catalog),
      probes, delivered, totalMs: performance.now() - started,
    });
  };
}
