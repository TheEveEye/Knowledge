import assert from "node:assert/strict";
import test from "node:test";
import { canvasPlanner } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";
import { diagramGrounding } from "../dist/tutor-sketch-values.js";

test("equal-width and equal-height describe subdivisions without licensing comparisons or new numbers", () => {
  const allowed = diagramGrounding("A rug has 10 strips of equal width. The first 4 are blue. What fraction is blue?");
  assert.ok(allowed("A rug divided into 10 equal-width strips, with the first 4 shaded blue."));
  assert.ok(diagramGrounding("A board has 4 rows.")("4 equal-height rows"));
  assert.equal(allowed("10 equal-length strips"), false);
  assert.equal(allowed("11 equal-width strips"), false);
  assert.ok(diagramGrounding("The layers have the same width. Which is thickest?")("Equal-width layers."));
  assert.equal(allowed("A and B have equal width."), false);
  assert.equal(allowed("10 equal-width strips. The answer is 4."), false);
  assert.equal(diagramGrounding("A board has 4 rows. Are the rows equal?")("4 equal-height rows"), false);
});

test("a crowded box keeps the caption near its edge without moving the drawing", () => {
  const task = "A speaker moves toward a listener on its right.";
  const planner = canvasPlanner(task, "Sketch the wavefronts.", { title: "Sound", criteria: [] });
  const shapes = [
    { kind: "box", xy: [260,175,310,225], label: "Speaker", ink: "primary" },
    { kind: "arrow", xy: [310,160,400,160], label: "", ink: "orange" },
    ...[205,340,370,400].map(x => ({ kind: "line", xy: [x,110,x,290], label: "", ink: "blue" })),
  ];
  const plan = liveCanvasPlan(planner.quantities, [task]).parse({
    mode: "create", title: "Sound", description: "Motion to the right.", help: "givens",
    operations: [{ action: "sketch", shapes }],
  });
  const { scene } = planner.draw(plan).board.sketch;
  assert.deepEqual(scene.shapes.map(s => s.xy), shapes.map(s => s.xy));
  const [label] = scene.labels;
  assert.deepEqual(label.lines, ["Speaker"]);
  const center = label.x + label.width / 2;
  assert.ok(center >= 260 && center <= 310);
  assert.ok(label.x > 205 && label.x + label.width < 340);
  assert.ok(label.y > 225 && label.y <= 240);
});
