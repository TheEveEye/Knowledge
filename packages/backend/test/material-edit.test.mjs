import assert from "node:assert/strict";
import test from "node:test";
import { hash } from "../dist/core.js";
import { MaterialService } from "../dist/materials.js";
import { entities, operations, passages, revisions, sources, subjects } from "../dist/schema.js";

test("approving a shared line and correcting the task preserve both original readings in history", async () => {
  const reading = (id, order, text, role, links = []) => ({
    id, kind: "material", subjectID: "book", isRetired: false, redirectID: null, protectedFields: [],
    fields: { id, sourceID: "src", title: id, order, role: "question", selected: true, structure: 3, links,
      protectedFields: [], parts: [{ sourceID: "src", segmentID: id, text, visibility: "open",
        role: role === "given" ? "reading" : role, reading: { method: "text", role, parentID: null } }] },
  });
  const first = reading("first", 1, "The ribbon is 8 cm long.", "given");
  const task = reading("second", 2, "How many 2 cm peices?", "question", [
    { relation: "uses", targetID: first.id, origin: "inferred", onlySegments: true, segmentIDs: [first.id] },
  ]);
  const records = [first, task], original = structuredClone(records);
  const rows = new Map([
    [operations, []], [subjects, { 0: { id: "book", version: 1 }, for() { return this; } }], [sources, [{ id: "src" }]],
    [entities, records.map(record => ({ record }))],
    [passages, records.map(r => ({ sourceId: "src", id: r.id, text: r.fields.parts[0].text }))],
  ]);
  let revision;
  const tx = {
    execute() {},
    select: () => ({ from: table => ({ innerJoin() { return this; }, where: () => rows.get(table) }) }),
    insert: table => ({ values(value) {
      if (table === revisions) revision = value;
      return { onConflictDoNothing() {}, onConflictDoUpdate() {} };
    } }),
    update: () => ({ set: () => ({ where() {} }) }),
    delete: () => ({ where() {} }),
  };
  const service = new MaterialService({ transaction: run => run(tx) }, {});
  const text = "How many 2 cm pieces?";
  await assert.rejects(service.edit("reader", "book", "op", 1, { id: task.id,
    labels: [{ segmentID: task.id, include: false }] }), { code: "INVALID_EDIT" });
  await service.edit("reader", "book", "op", 1, { id: task.id, role: "assignment", approveGivens: true,
    links: [{ relation: "uses", targetID: first.id }], corrections: [{ segmentID: task.id, text }] });
  assert.deepEqual(records, original);
  assert.equal(revision.changes.length, 1);
  const [{ before, after }] = revision.changes;
  assert.deepEqual(before, original[1]);
  assert.equal(after.fields.links[0].origin, "learner");
  assert.equal(after.fields.parts[0].correction, text);
  assert.equal(after.fields.parts[0].role, "assignment");
  assert.deepEqual(revision.manifest, { "material/first": hash(first), "material/second": hash(after) });
});
