import assert from "node:assert/strict";
import test from "node:test";
import { canvasPlanner } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";
import { boardRejectionReason } from "../dist/tutor-visual-diagnostics.js";

const task = "A current flows through a 4 m channel.";
const goal = { title: "Currents", criteria: [] };
const planner = canvasPlanner(task, "Sketch the current.", goal);
const sketch = shapes => liveCanvasPlan(planner.quantities, [task]).parse({
  mode: "create", title: "Channel", description: "Current direction.", help: "givens",
  operations: [{ action: "sketch", shapes }],
});
const lines = Array.from({ length: 13 }, (_, i) =>
  ({ kind: "line", xy: [10, 110 + i * 15, 590, 110 + i * 15], label: "", ink: "primary" }));

test("a compact sketch repair identifies the crowded mark and retains the quantity correction", () => {
  const arrow = { kind: "arrow", label: "Flow", xy: [180, 200, 405, 200], ink: "blue" };
  const plan = sketch([arrow, ...lines, { kind: "text", label: "Distance 7 m", xy: [200, 35], ink: "primary" }]);
  assert.throws(() => planner.draw(plan), error => {
    assert.equal(boardRejectionReason(error.message), "BOARD_LABEL_COLLISION");
    assert.match(error.message, /mark0/);
    assert.match(error.message, /"kind":"arrow","label":"Flow","xy":\[180,200,405,200\]/);
    assert.match(error.message, /separate text/);
    assert.match(error.message, /Unsupported forms include 7m/);
    assert.doesNotMatch(error.message, /Distance/);
    return true;
  });
});

test("an edit that crowds an inherited label never echoes that label in the repair", () => {
  const { document } = planner.draw(sketch([{ kind: "text", label: "Prior label", xy: [300, 200], ink: "blue" }]));
  const edit = sketch(lines);
  edit.mode = "edit";
  for (const op of edit.operations) op.object.id = "new_" + op.object.id;
  const next = canvasPlanner(task, "Add the channel lines.", goal, document);
  assert.throws(() => next.draw(edit), { message: "Space out the labels around mark0" });
});
