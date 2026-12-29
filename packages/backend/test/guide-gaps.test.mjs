import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "../dist/core.js";
import { materialCatalog } from "../dist/material-catalog.js";
import { resolveReading } from "../dist/lesson-sources.js";
import { entities, sources } from "../dist/schema.js";
import { readingGoal, startReading } from "../dist/source-lesson.js";
import { assembleGuide, checkGuide, guideInput, guideInstructions, guideWindows } from "../dist/study-guide.js";
import { planGuide } from "../dist/study-guide-worker.js";

const paragraph = (page, text, role = "body") => ({ id: "p" + page + "-s1", page, section: null, text,
  reading: { method: "layout", role, parentID: null } });
const original = page => ({ id: "original-" + page, page, section: null, text: "Page " + page,
  reading: { method: "layout", role: "figure", parentID: null, region: [0,0,1000,1000],
    uncertainty: "Open the original page to inspect it." } });
const section = (first, role = "reading") => ({ first, role, title: "Consider the evidence", author: null,
  focus: null, checks: [], needs: [], compare: [], related: [] });

function fixture(source, scope) {
  const calls = [], job = { selection: {}, checkpoint: {} };
  const ai = { async respond(_owner, _selection, kind, instructions, [payload]) {
    assert.equal(kind, "study_guide");
    const window = JSON.parse(payload.content);
    calls.push({ instructions, window });
    return { text: JSON.stringify({ sections: [section(window.lines[0].n)] }) };
  } };
  const queue = { report: async () => {}, checkpoint: async (_, checkpoint) => { job.checkpoint = checkpoint; } };
  return { calls, job, run: () => planGuide(ai, queue, job, "src", source, new AbortController().signal, scope) };
}

test("unreadable pages remain separate originals while both complete readings still open in Tutor", async () => {
  const f = fixture([original(1), paragraph(2, "Heat moves from hot to cold."), original(3),
    paragraph(4, "Pressure falls with altitude."), original(5)]);
  const items = await f.run();
  assert.deepEqual(items.map(m => m.role), ["original","reading","original","reading","original"]);
  assert.deepEqual(f.calls.map(c => c.window.lines.map(l => l.page)), [[2],[4]]);
  assert.ok(f.calls.every(c => !c.window.neighbors.length));
  assert.throws(() => checkGuide(f.calls[0].window, { sections: [{ ...section(1), needs: [2] }] }),
    { code: "INVALID_GUIDE" });
  assert.deepEqual(await f.run(), items);
  assert.equal(f.calls.length, 2);

  const db = { select: () => ({ from: table => ({ where: () => {
    if (table === sources) return { orderBy: () => [{ id: "src", kind: "pdf" }] };
    assert.equal(table, entities);
    return items.map(m => ({ record: { id: m.id, kind: "material", isRetired: false, fields: { ...m, sourceID: "src" } } }));
  } }) }) };
  const catalog = await materialCatalog(db, "owner", "subject", true);
  for (const [i, summary] of catalog.summaries.entries()) {
    const choice = { id: summary.id, version: summary.version };
    if (summary.role === "original") {
      assert.ok(!summary.lesson && !summary.canDiscuss && !summary.task);
      assert.deepEqual(summary.pages, [i + 1]);
      assert.throws(() => catalog.deliver({ intent: "tutor", items: [choice], sourceIDs: ["src"] }),
        { code: "MATERIAL_UNAVAILABLE" });
      const [study] = catalog.deliver({ intent: "study", items: [choice], sourceIDs: ["src"] });
      assert.equal(study.parts[0].segmentID, "original-" + (i + 1));
      await assert.rejects(resolveReading(db, "owner", "subject", choice), { code: "TUTOR_STALE" });
    } else {
      const reading = await resolveReading(db, "owner", "subject", choice);
      assert.ok(startReading(reading, readingGoal(reading)).text.includes(items[i].parts[0].text));
    }
  }
});

test("an unreadable PDF range preserves physical page numbers and actionable issues without model calls", async () => {
  const f = fixture([original(7), original(8)], { first: 7, last: 8, total: 14 });
  const items = await f.run();
  assert.deepEqual(f.calls, []);
  assert.deepEqual(items.map(m => m.title), ["Page 7", "Page 8"]);
  assert.ok(items.every(m => m.selected && m.role === "original" && m.parts.length === 1 &&
    m.issue.includes("Open the original") && m.parts[0].concern === m.issue));
});

test("a range keeps its leading continuation private after a blank opening page", async () => {
  const f = fixture([original(7), paragraph(8, "2. SECRET"), paragraph(9, "Temperature", "heading"),
    paragraph(10, "A thermometer measures temperature.")], { first: 7, last: 10, total: 14 });
  const items = await f.run();
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].instructions, /7–10 of 14/);
  assert.deepEqual(f.calls[0].window.lines.map(l => l.page), [9, 10]);
  assert.doesNotMatch(JSON.stringify(f.calls), /SECRET/);
  assert.equal(items[0].role, "original");
  assert.ok(items[1].startsMidSection && !items[1].selected);
  assert.equal(items[2].role, "reading");
});

test("a gap cannot carry an old heading or pair an apparent solution with an earlier question", () => {
  const input = guideInput("src", [paragraph(1, "Methods", "heading"), paragraph(2, "1. What changed?"),
    original(3), paragraph(4, "A new observation."), paragraph(5, "1. SECRET", "solution")]);
  const windows = guideWindows(input);
  assert.doesNotMatch(JSON.stringify(windows[1]), /Methods|SECRET/);
  const items = assembleGuide(input, [{ sections: [section(1, "question")] }, { sections: [section(3)] }]);
  assert.doesNotMatch(JSON.stringify(items.filter(m => m.selected)), /SECRET/);
  assert.equal(items.at(-1).parts[0].visibility, "answer");
});

test("an uninterrupted reading retains the established request and checkpoint identity", async () => {
  const source = [paragraph(1, "Heat moves from hot to cold.")];
  const windows = [{ lines: [{ n: 1, text: source[0].text, page: 1, kind: "body" }], neighbors: [] }];
  const guide = { sections: [section(1)] }, signature = hash([hash(["src", guideInstructions, windows]), 0, guide]);
  const f = fixture(source);
  f.job.checkpoint = { guideSections: { 0: { guide, signature } } };
  assert.equal((await f.run()).length, 1);
  assert.deepEqual(f.calls, []);
});
