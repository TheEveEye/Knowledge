import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { designIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";

function request(text, respond) {
  const goal = { id: randomUUID(), title: "Measurements", version: 1, criteria: [] };
  const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "medium" };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = "At 1 min we collected 3 L. At 2 min we collected 5 L. What changed?";
  const lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.6.0" }, goal, opening);
  const turn = { streamID: randomUUID(), phraseID: randomUUID(), promptVersion: 1, revision: 1 };
  lesson.history.push({ action: "live", role: "student", version: 2, text,
    live: { ...turn, requestedVisual: true, startMs: 2000, endMs: 3500 } });
  const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
  return designIllustration({ respond }, owner, lesson, {
    ...turn, boardID: opening.board.id, expectedVersion: 2, operationID: randomUUID(),
    sketchControls: true, activityControls: true, workspaceControls: true, curveControls: true, stepControls: true,
  }, new AbortController().signal);
}

test("bar graph and scatter plot requests can use measured chart layouts", async () => {
  for (const [name, style, kind] of [["bar graph", "bars", "box"], ["scatter plot", "scatter", "point"]]) {
    let calls = 0;
    const result = await request("Show me a " + name + " of these readings.", async (_, selection) => {
      calls++;
      assert.equal(selection.reasoning, "low");
      return { requestID: randomUUID(), text: JSON.stringify({
        mode: "create", title: "Volume", description: "", help: "givens",
        operations: [{ action: "chart", style, xLabel: "Time", yLabel: "Volume",
          data: [{ x: "1 min", y: "3 L" }, { x: "2 min", y: "5 L" }] }],
      }) };
    });
    assert.equal(calls, 1);
    assert.equal(result.sheet.board.sketch.scene.shapes.filter(o => o.kind === kind).length, 2);
  }
});

test("box plots and scale drawings use diagram geometry even when the learner mentions a fraction", async () => {
  for (const text of ["Can you turn those numbers into a horizontal box plot?",
    "Show me a box-and-whisker plot.", "Can I see the layers drawn to scale? Let me figure out the fraction.",
    "Show the strip to scale and let me find the fraction."]) {
    const stop = new Error("Inspected the drawing schema");
    await assert.rejects(request(text, async (_, selection, kind, policy, input, schema) => {
      assert.equal(selection.reasoning, "low");
      assert.ok(schema.properties.operations);
      throw stop;
    }), error => error === stop);
  }
});

test("a request for written steps involving a scale drawing stays a walkthrough", async () => {
  const stop = new Error("Inspected the steps schema");
  await assert.rejects(request("Show me step by step how to calculate a fraction from a scale drawing.",
    async (_, selection, kind, policy, input, schema) => {
      assert.ok(schema.properties.lines);
      throw stop;
    }), error => error === stop);
});

test("editable plots, interactive graphs and functions retain their specialized routes", async () => {
  for (const text of ["Show me an editable scatter plot.", "Draw an interactive bar graph.",
    "Show me an interactive box plot.", "Show me a graph of the function."]) {
    const stop = new Error("Inspected the native board schema");
    await assert.rejects(request(text, async (_, selection, kind, policy, input, schema) => {
      assert.equal(selection.reasoning, "medium");
      assert.ok(schema.properties.board);
      throw stop;
    }), error => error === stop);
  }
  const result = await request("Draw the graph of y = x squared.", () => assert.fail("Expected a local function plot"));
  assert.equal(result.sheet.board.kind, "graph");
});
