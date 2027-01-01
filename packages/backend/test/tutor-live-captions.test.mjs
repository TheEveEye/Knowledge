import assert from "node:assert/strict";
import test from "node:test";
import { canvasPlanner } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";

const page = { mode: "create", title: "Comparison", description: "", help: "givens" };
const planner = canvasPlanner("Compare the cases.", "Draw them.", { title: "Compare", criteria: [] });
const parse = (op, description = "") => liveCanvasPlan([], []).parse({ ...page, description, operations: [op] });

test("long parallel paths summarize the starting conditions and retain every step", () => {
  const paths = [
    ["A cold draft enters the room", "The dial detects the cooling", "A heating switch closes", "The room becomes warmer"],
    ["A warm wind enters the room", "The dial detects the warming", "A heating switch opens", "The room becomes cooler"],
    ["The door remains tightly shut", "The dial detects little change", "A heating switch stays open", "The room stays comfortable"],
  ];
  const plan = parse({ action: "flow", paths });
  assert.equal(plan.description, paths.map(p => p[0]).join(" | "));
  const { labels } = planner.draw(plan).board.sketch.scene;
  assert.deepEqual(labels.map(l => l.lines.join(" ")), paths.flat());
});

test("long grids preserve headers and keep checking cells omitted from the caption", () => {
  const rows = [
    ["Agent", "Forcing factor", "Consequence", "Possible response"],
    ["Hikers", "Erosion near trails", "Soil loss", "Signposted trails"],
    ["Farmers", "Damaged ground cover", "Poor harvest", "Protective crops"],
    ["Forest owners", "Removal of trees", "Lost shelter", "Plant more trees"],
    ["City dwellers", "Increasing runoff", "Water in roads", "Add rain gardens"],
    ["Fishers", "Stream siltation", "Fewer fish", "Restore river banks"],
  ];
  const grid = { action: "grid", id: "land", rows };
  const plan = parse(grid);
  assert.equal(plan.description, rows[0].join(" | "));
  assert.equal(planner.draw(plan).board.sketch.scene.labels.length, 24);
  assert.equal(parse(grid, "Changes on the land.").description, "Changes on the land.");
  assert.throws(() => parse(grid, "x".repeat(341)));
  rows[5][3] = "Plant 37 trees";
  assert.throws(() => planner.draw(parse(grid)), /Keep stated/);
  rows[5][3] = "https://example.org";
  assert.throws(() => parse(grid));
});

test("compact sketches and series fall back to their own title or axes without truncating labels", () => {
  const labels = Array.from({ length: 10 }, (_, i) => "Samples collected near observation site " + String.fromCharCode(65+i));
  const shapes = labels.map((label, i) => ({ kind: "text", ink: "primary", xy: [300, 30 + 37*i], label }));
  const sketch = parse({ action: "sketch", shapes });
  assert.equal(sketch.description, page.title);
  assert.deepEqual(planner.draw(sketch).board.sketch.scene.labels.map(l => l.lines.join(" ")), labels);
  const data = labels.slice(0, 8).map(x => ({ x: x.slice(-6), y: "20 millilitres per square centimetre" }));
  const chart = { action: "chart", style: "bars", xLabel: "Station", yLabel: "Volume", data };
  assert.equal(parse(chart).description, "Station | Volume");
  assert.equal(parse(chart, "Measurements by station.").description, "Measurements by station.");
});
