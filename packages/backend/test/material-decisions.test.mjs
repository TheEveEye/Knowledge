import assert from "node:assert/strict";
import { test } from "node:test";
import { materialCatalog } from "../dist/material-catalog.js";
import { loadMaterialEvidence } from "../dist/material-evidence.js";
import { entities, imports, sources } from "../dist/schema.js";

test("a concept citation cannot create a reading or undo an empty selection", async () => {
  const ids = ["empty", "authored", "incomplete"];
  const refs = ids.map(sourceID => ({ sourceID, segmentID: "line", quote: "A copper wire carries charge." }));
  const record = { kind: "concept", isRetired: false, fields: { evidence: refs } };
  const fields = { id: "item", sourceID: "incomplete", selected: true, role: "reading",
    parts: [{ ...refs[2], text: refs[2].quote, role: "reading", visibility: "open" }] };
  const tx = { select: columns => ({ from: table => ({ where() {
    if (table === sources) return { orderBy: () => ids.map(id => ({ id })) };
    if (table === imports) return [{ id: "empty" }];
    assert.equal(table, entities);
    return columns.record ? [{ record }, { record: { id: fields.id, kind: "material", isRetired: false, fields } }]
      : [{ sourceID: fields.sourceID, retired: false, item: fields }];
  } }) }) };
  const catalog = await materialCatalog(tx, "owner", "subject", true);
  assert.deepEqual(catalog.summaries, []);
  const permits = await loadMaterialEvidence(tx, { userId: "owner", subjectId: "subject" }, ids, ["line"]);
  for (const ref of refs) {
    assert.equal(catalog.mayQuote(ref), ref.sourceID === "authored");
    assert.equal(permits(ref.sourceID, ref.segmentID, ref.quote), ref.sourceID === "authored");
  }
});
