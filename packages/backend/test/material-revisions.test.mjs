import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPassages } from "../dist/files.js";
import { assembleGuide, guideInput } from "../dist/study-guide.js";
import { materialEdit, preserveMaterial, reviseMaterial } from "../dist/material-reading.js";
import { materialCatalog } from "../dist/material-catalog.js";
import { publicReading } from "../dist/lesson-reading.js";
import { entities, sources } from "../dist/schema.js";

const corrected = "A tube holds ten beads.";
async function draft(needs = [2]) {
  const text = "A box holds three beads.\nA tube holds ten beeds.\nHow many beads fit in two tubes?";
  const input = guideInput("src", await extractPassages(Buffer.from(text), "markdown"));
  const section = (first, role, needs) => ({ first, role, title: "Beads", author: null, focus: null, checks: [], related: [], compare: [], needs });
  return assembleGuide(input, [{ sections: [section(1, "reading", []), section(3, "question", needs)] }]);
}

const records = items => items.filter(m => m.selected).map(m => ({
  id: m.id, kind: "material", subjectID: "book", isRetired: false, redirectID: null, protectedFields: m.protectedFields,
  fields: { ...m, sourceID: "src", importID: "i" },
}));
async function catalog(items) {
  const data = JSON.parse(JSON.stringify(records(items)));
  const tx = { select: () => ({ from: table => ({ where() {
    if (table === sources) return { orderBy: () => [{ id: "src", title: "Beads", kind: "markdown" }] };
    assert.equal(table, entities);
    return data.map(record => ({ record }));
  } }) }) };
  return materialCatalog(tx, "reader", "book", true);
}

test("a corrected line follows a guide dependency through review, splitting, Study and Tutor", async () => {
  const items = await draft(), [facts, task] = items;
  const segmentID = facts.parts[1].segmentID;
  reviseMaterial(items, materialEdit.parse({ id: task.id, links: [{ relation: "uses", targetID: facts.id }] }));
  reviseMaterial(items, { id: facts.id, corrections: [{ segmentID, text: corrected }] });
  reviseMaterial(items, { id: facts.id, splitAt: segmentID });
  const tube = items[1];
  assert.equal(tube.title, corrected);
  assert.ok(tube.protectedFields.includes("corrections"));
  assert.ok(!facts.protectedFields.includes("corrections"));
  assert.deepEqual(task.links, [{ relation: "uses", targetID: tube.id, segmentIDs: [segmentID], origin: "inferred" }]);
  const cat = await catalog(items), summary = cat.summaries.find(m => m.id === task.id);
  assert.ok(summary.lesson && summary.task);
  const [delivery] = cat.deliver({ items: [summary], sourceIDs: ["src"], intent: "study" });
  assert.equal(delivery.parts[0].text, "A tube holds ten beeds.");
  assert.deepEqual(publicReading(delivery).parts.map(p => p.text), [corrected, task.parts[0].text]);
});

test("a referent must still contain every required line in the open reading", async () => {
  for (const hidden of [false, true]) {
    const items = await draft([1, 2]), [facts, task] = items;
    if (hidden) facts.parts[1].visibility = "private";
    else facts.parts.splice(1);
    const summary = (await catalog(items)).summaries.find(m => m.id === task.id);
    assert.equal(summary.issue, "Required context is unavailable.");
    assert.ok(!summary.lesson && !summary.task && !summary.canDiscuss);
  }
});

test("several required lines survive splits, joins and reopening with saved boundaries", async () => {
  const items = await draft([1, 2]), [facts, task] = items;
  const ids = facts.parts.map(p => p.segmentID);
  const split = () => reviseMaterial(items, { id: facts.id, splitAt: ids[1] });
  split();
  const expected = items.slice(0, 2).map((m, i) => ({ relation: "uses", origin: "inferred", targetID: m.id, segmentIDs: [ids[i]] }));
  assert.deepEqual(task.links, expected);
  const reopened = preserveMaterial(await draft([1, 2]), records(items.slice(0, 2)), "src");
  assert.deepEqual(reopened.find(m => m.id === task.id).links, expected);
  reviseMaterial(items, { id: items[1].id, corrections: [{ segmentID: ids[1], text: corrected }] });
  reviseMaterial(items, { id: facts.id, join: items[1].id });
  assert.deepEqual(task.links, [{ ...expected[0], segmentIDs: ids }]);
  assert.ok(facts.protectedFields.includes("corrections"));
  split();
  assert.deepEqual(task.links, expected);
  assert.equal(items[1].parts[0].correction, corrected);
});

test("ambiguous and stale links require a new choice before a lesson or practice", async () => {
  for (const link of [{ relation: "continues" }, { relation: "uses" }, { relation: "uses", segmentIDs: ["gone"] }]) {
    const items = await draft(), [facts, task] = items;
    task.links = [{ ...link, targetID: facts.id, origin: "learner" }];
    reviseMaterial(items, { id: facts.id, splitAt: facts.parts[1].segmentID });
    reviseMaterial(items, { id: task.id, confirm: true });
    assert.ok(task.missingContext && task.issue);
    assert.deepEqual(task.links, []);
    const summary = (await catalog(items)).summaries.find(m => m.id === task.id);
    assert.ok(!summary.lesson && !summary.task);
    reviseMaterial(items, { id: task.id, links: [{ relation: link.relation, targetID: items[1].id }] });
    assert.ok(!task.missingContext && !task.issue);
  }
});

test("joining preserves versioned objectives and cannot discard a learner's role", async () => {
  const items = await draft(), [facts, task] = items;
  reviseMaterial(items, { id: task.id, role: "assignment", links: [
    { relation: "assesses", targetID: "a".repeat(64), targetVersion: "b".repeat(64) },
  ] });
  assert.throws(() => reviseMaterial(items, { id: facts.id, join: task.id }), { code: "INVALID_JOIN" });
  reviseMaterial(items, { id: facts.id, role: "assignment", join: task.id });
  assert.equal(facts.links[0].targetVersion, "b".repeat(64));
  reviseMaterial(items, { id: facts.id, splitAt: task.parts[0].segmentID });
  assert.ok(items[1].issue);
  assert.equal(items[1].role, "assignment");
});

test("an excluded corrected task can be selected again after its context was regrouped", async () => {
  const prior = await draft(), [facts, task] = prior;
  facts.selected = false;
  reviseMaterial(prior, { id: task.id, selected: false, corrections: [
    { segmentID: task.parts[0].segmentID, text: "How many beads fit in both tubes?" },
  ] });
  const next = await draft();
  reviseMaterial(next, { id: next[0].id, splitAt: facts.parts[1].segmentID });
  const reopened = preserveMaterial(next, [], "src", prior);
  assert.equal(reopened[2].links[0].targetID, reopened[1].id);
  assert.equal(reopened[2].parts[0].correction, "How many beads fit in both tubes?");
  assert.equal(task.links[0].targetID, facts.id);
});
