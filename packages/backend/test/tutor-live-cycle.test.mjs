import assert from "node:assert/strict";
import test from "node:test";
import { applyCanvas, canvasPlan } from "../dist/tutor-canvas.js";
import { cycle, cyclePlan } from "../dist/tutor-live-cycle.js";

test("each stage connects to its successor and the last leads back to the first", () => {
  for (const steps of [
    ["Observe", "Respond", "Check outcome"],
    ["Evaporation", "Condensation", "Precipitation", "Collection"],
    ["Cue appears", "Anticipation", "Routine", "Reward", "Association strengthens"],
    ["Water evaporates", "Air rises", "Clouds form", "Rain falls", "Surface runoff", "Lake refills"],
  ]) {
    const layout = cyclePlan(cycle.parse({ action: "cycle", steps }).steps);
    const plan = canvasPlan.parse({ mode: "create", title: "Cycle", help: "hint", ...layout });
    const { scene } = applyCanvas(plan);
    assert.deepEqual(plan.description.split(" → "), [...steps, steps[0]]);
    const boxes = scene.shapes.filter(s => s.kind === "box");
    const arrows = scene.shapes.filter(s => s.kind === "arrow");
    assert.equal(boxes.length, steps.length);
    assert.equal(arrows.length, steps.length);
    const clearance = ([x,y,a,b], u, v) => Math.max(x-u, u-a, y-v, v-b);
    for (const [i, box] of boxes.entries()) {
      const label = scene.labels.find(l => l.id === box.id);
      assert.equal(label.lines.join(" "), steps[i]);
      assert.ok(clearance(box.xy, label.x, label.y) < 0);
      assert.ok(clearance(box.xy, label.x + label.width, label.y + label.height) < 0);
      const [x,y,a,b] = arrows[i].xy;
      assert.equal(clearance(box.xy, x, y), 6);
      assert.equal(clearance(boxes[(i + 1) % steps.length].xy, a, b), 6);
      assert.ok(Math.hypot(a-x, b-y) >= 18);
    }
  }
});

test("reject ambiguous, repeated or excessive cycle stages", () => {
  for (const steps of [["A","B"], ["A","B","C","a"], ["A","B",""], ["A","B","C","D","E","F","G"],
    ["A","B","C".repeat(39)], ["A","B","C\nD"]]) {
    assert.equal(cycle.safeParse({ action: "cycle", steps }).success, false);
  }
});
