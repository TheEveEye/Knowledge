import test from "node:test";
import assert from "node:assert/strict";
import { proposeLinks } from "../dist/material-reading.js";

const reading = (id, title = "Plate tectonics", text = "Plate tectonics explains mountain formation.", sourceID = "draft") => ({
  id, title, role: "reading", links: [], selected: true, protectedFields: [],
  parts: [{ sourceID, segmentID: id, role: "reading", text, visibility: "open" }],
});
const saved = (item, sourceID = "saved") => ({
  kind: "material", id: item.id, isRetired: false,
  fields: { ...item, sourceID, parts: item.parts.map(p => ({ ...p, sourceID })) },
});
const suggestion = targetID => ({ targetID, relation: "possibleMatch", origin: "inferred" });

test("distant readings and earlier imports surface as suggestions, leaving alternate accounts intact", () => {
  const local = reading("early");
  const old = saved({ ...reading("old", "Opposing view", "The author rejects plate tectonics."), role: "account" });
  const prior = structuredClone(old);
  const recent = reading("recent", "Earthquake patterns", "Plate tectonics predicts major seismic activity.");
  const others = Array.from({ length: 60 }, (_, i) => reading("row" + i, "Exercise", "Read the passage carefully."));
  const items = [local, ...others, recent];
  proposeLinks(items, [old]);
  assert.deepEqual(recent.links, [suggestion("early")]);
  // The earlier account and the final note do not emphasize this phrase in either title.
  assert.deepEqual(local.links, [suggestion("old")]);
  assert.deepEqual(old, prior);
  assert.ok(others.every(x => !x.links.length));
  const result = structuredClone(items);
  proposeLinks(items, [old]);
  assert.deepEqual(items, result);
});

test("differently titled duplicates and Unicode phrases match across imports without relying on titles alone", () => {
  const text = "Each instrument enters in sequence until the entire orchestra plays the final refrain together in unison.";
  const a = reading("a", "Orchestration", text);
  const b = reading("b", "Érosion côtière", "L’érosion côtière transforme progressivement les falaises.");
  const c = reading("c", "Érosion côtière", "Beach sediment can include shells.");
  proposeLinks([a, b, c], [
    saved(reading("song", "Final movement", text.replace("entire ", "entire\n"))),
    saved(reading("coast", "La falaise", "Une forte érosion côtière menace le village.".normalize("NFD")), "another"),
  ]);
  assert.deepEqual(a.links, [suggestion("song")]);
  assert.deepEqual(b.links, [suggestion("coast")]);
  assert.deepEqual(c.links, []);
});

test("neither endpoint can recruit protected, uncertain, edited or unselected material", () => {
  const base = reading("first");
  const parts = [{ role: "question" }, { visibility: "private" }, { visibility: "hint" }, { visibility: "answer" },
    { text: "Plate tectonics. Answer: B" }, { reading: { role: "annotation" } }, { reading: { role: "body", uncertainty: "blur" } },
    { correction: "Continental drift" }, { concern: "unclear" }, { context: true }, { addition: "generated" }];
  for (const change of [{ role: "solution" }, { role: "assignment" }, { selected: false }, { issue: "check" },
    { missingContext: true }, ...parts.map(p => ({ parts: [...base.parts, { ...base.parts[0], ...p }] }))]) {
    const withheld = { ...base, ...change };
    const recent = reading("recent");
    proposeLinks([recent], [saved(withheld)]);
    proposeLinks([withheld], [saved(recent)]);
    assert.deepEqual(recent.links, []);
    assert.deepEqual(withheld.links, []);
  }
});

test("reimports, existing relationships, learner decisions and inactive records are respected", () => {
  const other = saved(reading("old"));
  const existing = { targetID: "old", relation: "disputes", origin: "learner" };
  for (const [item, records] of [
    [reading("new"), [other, saved(reading("kept"), "draft")]],
    [reading("old"), [other]],
    [reading("new"), [{ ...other, isRetired: true }]],
    [{ ...reading("new"), priorVersion: "saved" }, [other]],
    [{ ...reading("new"), protectedFields: ["links"] }, [other]],
    [{ ...reading("new"), links: [existing] }, [other]],
  ]) {
    const before = structuredClone(item);
    proposeLinks([item], records);
    assert.deepEqual(item, before);
  }
});

test("stable ties are bounded and repeated templates do not flood a large subject", () => {
  const records = ["c", "b", "a"].map(id => saved(reading(id), id));
  const left = reading("left"), right = reading("right");
  proposeLinks([left], records);
  proposeLinks([right], [...records].reverse());
  assert.deepEqual(left.links, [suggestion("a"), suggestion("b")]);
  assert.deepEqual(right.links, left.links);
  const many = Array.from({ length: 5000 }, (_, i) => reading(String(i)));
  proposeLinks(many, []);
  assert.ok(many.every(x => !x.links.length));
});

test("template headings, generic phrases and a repeated single keyword are insufficient", () => {
  const rows = [
    reading("first", "Learning objectives", "Learning objectives: measure the mass of a solid."),
    reading("second", "Learning objectives", "Learning objectives: trace the origins of the republic."),
    reading("third", "Long-term planning", "Long-term planning helps with retirement."),
    reading("fourth", "Long-term erosion", "Long-term erosion affects mountain slopes."),
    reading("fifth", "Planning", "Planning, planning, planning."),
  ];
  proposeLinks(rows, []);
  assert.ok(rows.every(x => !x.links.length));
});
