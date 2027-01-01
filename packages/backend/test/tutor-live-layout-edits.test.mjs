import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { CredentialVault } from "../dist/ai.js";
import { designIllustration, readIllustration, sealIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";

delete process.env.AI_ENCRYPTION_KEY_FILE;
process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");

// Only inference is scripted. Each follow-up has the receipt and work a
// client actually sends, without access to the private canvas document.
function notebook(task) {
  const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
  const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "medium" };
  const goal = { id: randomUUID(), title: "Interpret evidence", version: 1, criteria: [] };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = task;
  const lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.6.0" }, goal, opening);
  const vault = new CredentialVault(), streamID = randomUUID(), calls = [];
  let version = 1, parent;
  const read = ({ reference }) => readIllustration(vault, owner, lesson, streamID, reference).board.sketch.scene;
  async function draw(text, ...plans) {
    const ai = { vault, async respond(_, settings, kind, _instructions, [{ content }]) {
      assert.equal(kind, "tutor_visual");
      calls.push({ effort: settings.reasoning, ...JSON.parse(content) });
      assert.ok(plans.length, "Unexpected inference");
      return { requestID: randomUUID(), text: JSON.stringify(plans.shift()) };
    } };
    const turn = { streamID, phraseID: randomUUID(), promptVersion: 1, revision: 1 };
    version++;
    lesson.history.push({ action: "live", role: "student", version, text, live: {
      ...turn, requestedVisual: true, startMs: version * 2000, endMs: version * 2000 + 1400,
    } });
    const { sheet } = await designIllustration(ai, owner, lesson, {
      ...turn, boardID: opening.board.id, expectedVersion: version, operationID: randomUUID(),
      sketchControls: true, workspaceControls: true, parent,
    }, new AbortController().signal);
    parent = { reference: sealIllustration(vault, owner, lesson, streamID, sheet), work: sheet.work };
    return parent;
  }
  return { calls, draw, read };
}

test("a live chart edit repairs an invented measurement without replacing the plotted data", async () => {
  const { calls, draw, read } = notebook("At 0 s the height is 6 m. At 2 s it is 3 m. How fast does it fall?");
  const original = await draw("Can you draw a line chart for the readings?", {
    mode: "create", title: "Height", description: "", help: "givens",
    operations: [{ action: "chart", style: "line", xLabel: "Time", yLabel: "Height",
      data: [{ x: "0 s", y: "6 m" }, { x: "2 s", y: "3 m" }] }],
  });
  const before = read(original);
  const last = before.shapes.filter(o => o.kind === "point").at(-1);
  const mark = description => ({ mode: "edit", title: "Height", description, help: "givens",
    operations: [{ action: "circle", id: last.id }] });
  const revised = await draw("Circle the last point on the chart.", mark("Height 3 km."), mark("Height 3 m."));
  assert.deepEqual(calls.map(c => c.effort), ["low", "medium", "medium"]);
  assert.deepEqual(calls[1].parent.find(o => o.id === last.id).xy, last.xy);
  assert.match(calls[2].validationIssues[0], /units/);
  const after = read(revised);
  assert.equal(after.id, before.id);
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.help, "givens");
  assert.deepEqual(after.shapes, before.shapes);
  assert.deepEqual(after.labels, before.labels);
  assert.equal(after.emphasis[0].id, last.id);
  assert.deepEqual(read(original), before);
});

test("a follow-up preserves a passage and its hint even without target criteria", async () => {
  const { draw, read } = notebook("The wind whispered through the trees. How does the writer create mood?");
  const original = await draw("Show the sentence and underline its verb.", {
    mode: "create", title: "Word choice", description: "", help: "givens",
    operations: [{ action: "annotate", excerpts: [{ text: "The wind whispered through the trees", focus: "whispered" }] }],
  });
  const before = read(original);
  assert.equal(before.help, "hint");
  const subject = before.labels.find(l => l.lines.join(" ") === "The wind");
  const revised = await draw("Highlight the subject of that sentence.", {
    mode: "edit", title: "Word choice", description: "The subject is marked.", help: "givens",
    operations: [{ action: "highlight", id: subject.id }],
  });
  const after = read(revised);
  assert.equal(after.help, "hint");
  assert.deepEqual(after.labels, before.labels);
  assert.equal(after.emphasis[0].id, subject.id);
  assert.equal(after.emphasis[0].style, "highlight");
  assert.equal(read(original).emphasis[0].style, "underline");
});
