import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { designIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";

const observation = "The sample started at 8 °C and cooled to 4 °C.";
const request = "Can you draw a bar chart for those readings?";
const bars = { action: "chart", style: "bars", xLabel: "Sample", yLabel: "Temperature",
  data: [{ x: "A", y: "8 °C" }, { x: "B", y: "4 °C" }] };

// Keep the real spoken-page selection and agenda. Mock just the visual model.
async function trial({ prior = [], trigger = ["student", request, { requestedVisual: true }],
  delegated = false, table = false, expected = false, wrongUnit = false }) {
  const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
  const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "low" };
  const goal = { id: randomUUID(), title: "Measurements", version: 1, criteria: [] };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = "How could we tell if a sample cooled?";
  const lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.6.0" }, goal, opening);
  if (table) {
    Object.assign(lesson.current.board, { kind: "table", instructions: "Compare the readings.",
      columns: ["Sample", "Temperature"], rows: [["A", "8 °C"], ["B", "4 °C"]] });
    lesson.current.work.cells = [["A", "99 °C"], ["B", "77 °C"]];
  }
  const calls = [], streamID = randomUUID();
  const ai = { async respond(_, settings, kind, policy, [{ content }]) {
    assert.equal(kind, "tutor_visual");
    const operation = wrongUnit && !calls.length
      ? { ...bars, data: bars.data.map(d => ({ ...d, y: d.y.replace("°C", "°F") })) }
      : expected ? bars : { action: "flow", paths: [["Sample", "Reading"]] };
    calls.push(JSON.parse(content));
    return { requestID: randomUUID(), text: JSON.stringify({ mode: "create", title: "Measurements",
      description: "", help: "givens", operations: [operation] }) };
  } };
  let version = 1, turn;
  for (const [role, text, flags] of [...prior, trigger]) {
    turn = { streamID, phraseID: randomUUID(), promptVersion: 1, revision: 1 };
    version++;
    lesson.history.push({ role, text, version, action: "live", live: { ...turn, startMs: version * 2000,
      endMs: version * 2000 + 1400, ...flags } });
  }
  await designIllustration(ai, owner, lesson, { ...turn, operationID: randomUUID(), boardID: opening.board.id,
    expectedVersion: version, sketchControls: true, workspaceControls: true, delegated }, new AbortController().signal);
  assert.equal(calls.length, wrongUnit ? 2 : 1);
  assert.deepEqual(calls[0].quantities, expected ? ["8°c", "4°c"] : []);
  return calls[0];
}

test("the immediate Tutor observation grounds a requested or delegated drawing and keeps the units", async () => {
  const prior = [["tutor", observation]];
  await trial({ prior, expected: true, wrongUnit: true });
  await trial({ prior, trigger: ["tutor", "I'll draw the readings."], delegated: true, expected: true });
});

test("only public table readings can be redrawn, independently of learner work", async () => {
  const payload = await trial({ table: true, expected: true });
  assert.doesNotMatch(JSON.stringify(payload), /99|77/u);
});

test("a measurement cannot cross intervening turns, uncertainty, speculation or an echoed guess", async () => {
  for (const prior of [
    [["tutor", observation], ["student", "Okay."]],
    [["tutor", observation, { withdrawn: true }]],
    [["tutor", observation, { uncertain: true }]],
    [["tutor", observation, { streamID: randomUUID() }]],
    [["tutor", observation, { endMs: 6500 }]],
    [["tutor", "Suppose the sample started at 8 °C and cooled to 4 °C."]],
    [["tutor", "The sample started at 8 °C so the answer is 4 °C."]],
    [["student", "Maybe 8 °C and 4 °C?"], ["tutor", observation]],
  ]) await trial({ prior });
  const setup = await trial({ prior: [["tutor", observation]], trigger: ["student", "I need to understand the setup."],
    delegated: true });
  assert.deepEqual(setup.conversation, []);
});
