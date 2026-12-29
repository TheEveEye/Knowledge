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

async function exercises(needs = [2]) {
  const text = [
    "1. Original pattern", "The ribbon is 8 cm long.", "How many 2 cm pieces will fit?",
    "2. Larger pattern", "The machine doubles each length.", "How long is the new ribbon?",
    "3. A square", "The sample is a square with sides of 3 cm.", "How does the machine change its area?",
    "# Answers", "1. SECRET-ONE", "2. SECRET-TWO", "3. SECRET-THREE",
  ].join("\n");
  const input = guideInput("src", await extractPassages(Buffer.from(text), "markdown"));
  const section = (first, needs) => ({ first, role: "question", title: "Pattern " + first, author: null, focus: null,
    checks: [], related: [], compare: [], needs });
  return assembleGuide(input, [{ sections: [section(1, []), section(4, needs), section(7, [5])] }]);
}

test("shared givens travel one hop without admitting another exercise, answer or prerequisite", async () => {
  const items = await exercises(), [first, second, third] = items;
  assert.equal(items.length, 3);
  const given = first.parts[1];
  reviseMaterial(items, materialEdit.parse({ id: second.id, links: [{ relation: "uses", targetID: first.id }] }));
  assert.deepEqual(second.links, [{ relation: "uses", targetID: first.id, segmentIDs: [given.segmentID],
    origin: "inferred", onlySegments: true }]);
  for (const task of [second, third]) {
    reviseMaterial(items, { id: task.id, confirm: true });
    const pending = await catalog(items), row = pending.summaries.find(m => m.id === task.id);
    assert.match(row.issue, /shared information/);
    assert.ok(!row.lesson && !row.canDiscuss && !row.task);
    const [delivery] = pending.deliver({ items: [row], sourceIDs: ["src"], intent: "study" });
    assert.ok(!delivery.parts.some(p => p.context));
    reviseMaterial(items, materialEdit.parse({ id: task.id, approveGivens: true }));
  }
  const cat = await catalog(items);
  assert.ok(!cat.mayQuote(given));
  for (const [task, before] of [[second, first], [third, second]]) {
    const summary = cat.summaries.find(m => m.id === task.id);
    assert.ok(summary.lesson && summary.task);
    for (const intent of ["study", "practice", "tutor"]) {
      const [delivery] = cat.deliver({ items: [{ id: task.id, version: summary.version, taskVersion: summary.task.version }],
        sourceIDs: ["src"], intent });
      assert.deepEqual(delivery.parts.filter(p => p.context).map(p => p.text), [before.parts[1].text]);
      assert.doesNotMatch(JSON.stringify(delivery), /SECRET|How many 2 cm/);
      if (intent === "tutor") assert.equal(publicReading(delivery).parts[0].text, before.parts[1].text);
      if (intent === "study") {
        const [opened] = cat.deliver({ items: [summary], sourceIDs: ["src"], intent }, ["answer"]);
        assert.deepEqual(opened.parts.filter(p => p.visibility === "answer").map(p => p.text), [task.parts.at(-1).text]);
      }
    }
  }
});

test("do not widen a shared line after a changed role, edit, exclusion, reordering or failed check", async () => {
  const initial = await exercises();
  reviseMaterial(initial, { id: initial[1].id, approveGivens: true });
  for (const change of [
    (a,p) => { p.visibility = "private"; }, (a,p) => { p.correction = "Some other reading."; },
    (a,p) => { p.reading.method = "vision"; }, (a,p) => { p.concern = "uncertain"; },
    (a,p) => { p.reading.marks = "response"; }, (a,p) => { p.text += " Explain your reasoning."; },
    (a,p) => { p.reading.role = "instruction"; }, (a,p) => { p.reading.parentID = "elsewhere"; },
    (a,p) => { p.text = "Which one? Discuss."; }, (a,p) => { p.text = "Answer: something."; },
    a => { a.role = "solution"; }, a => { a.selected = false; }, a => { a.order = 99; },
    a => { a.parts[2].correction = "I got 4."; }, a => { a.parts[0].text = "1. Solve 2x = 8"; },
    (a,p,b) => { b.links[0].segmentIDs = []; }, (a,p,b) => { delete b.links[0].onlySegments; },
  ]) {
    const items = structuredClone(initial), [a,b] = items;
    change(a,a.parts[1],b);
    reviseMaterial(items, { id:b.id, confirm:true });
    const row = (await catalog(items)).summaries.find(m => m.id === b.id);
    assert.equal(row.issue, "Required context is unavailable.", String(change));
    assert.ok(!row.lesson && !row.canDiscuss && !row.task);
  }
  for (const line of [1,3,8]) {
    const items = await exercises([line]), [, item] = items;
    assert.equal(item.issue, "Check the required context.");
    assert.deepEqual(item.links, []);
    reviseMaterial(items, { id:item.id,confirm:true });
    const read = async () => (await catalog(items)).summaries.find(m => m.id === item.id);
    const blocked = await read();
    assert.equal(blocked.contextStatus,"missing");
    assert.ok(!blocked.lesson && !blocked.canDiscuss && !blocked.task);
    // The learner can reject a mistaken inferred requirement explicitly.
    const complete = materialEdit.parse({ id:item.id,contextComplete:true });
    reviseMaterial(items,complete);
    assert.ok((await read()).lesson);
    assert.deepEqual(item.links,[]);
    assert.throws(() => reviseMaterial(items,complete),{ code:"INVALID_EDIT" });
  }
});

test("replacing or removing a proposed excerpt does not authorize another whole task as context", async () => {
  for (const relation of ["uses","continues"]) for (const role of ["question","reading"]) {
    const items = await exercises(), [first, second] = items;
    first.role = role;
    reviseMaterial(items, { id: second.id, links: [] });
    reviseMaterial(items, { id: second.id, links: [{ targetID:first.id, relation }] });
    assert.throws(() => reviseMaterial(items, { id:second.id, approveGivens:true }), { code:"INVALID_EDIT" });
    const cat = await catalog(items), row = cat.summaries.find(m => m.id === second.id);
    assert.ok(!row.task && !row.canDiscuss && !row.lesson);
    assert.equal(row.issue, "Required context is unavailable.");
    assert.ok(!cat.deliver({items:[row], sourceIDs:["src"], intent:"study"})[0].parts.some(p => p.context));
  }
});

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
