import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { validateGeneratedBoard } from "../dist/tutor-board.js";
import { canvasPlan, canvasPlanner } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";

const goal = { title: "Use the drawing", criteria: [] };
const request = "Can you draw this in the notebook?";
const page = { mode: "create", title: "The setup", description: "", help: "givens" };
function draw(task, op, extra = {}) {
  const planner = canvasPlanner(task, request, goal);
  const draft = liveCanvasPlan(planner.quantities, [task, request]);
  const plan = draft.parse({ ...page, operations: [op], ...extra });
  assert.deepEqual(canvasPlan.parse(plan), plan);
  const { board, document } = planner.draw(plan);
  validateGeneratedBoard({ ...board, id: randomUUID() });
  return { document, scene: board.sketch.scene, caption: board.instructions };
}
const chart = (style, pairs) => ({
  action: "chart", style, xLabel: "Time", yLabel: "Volume", data: pairs.map(([x, y]) => ({ x, y })),
});
const water = "At 0 min we had 5 L. At 2 min we had 4 L. At 8 min we had 1 L. What is the rate?";
const data = [["0 min", "5 L"], ["2 min", "4 L"], ["8 min", "1 L"]];
const center = label => [label.x + label.width / 2, label.y + label.height / 2];
const textOf = label => label.lines.join(" ");

test("live plots project the measurements, including unequal intervals, and can be marked up later", () => {
  const { scene, document } = draw(water, chart("line", data));
  const points = scene.shapes.filter(o => o.kind === "point");
  assert.deepEqual(scene.shapes.find(o => o.kind === "path").xy, points.flatMap(o => o.xy));
  const [[x, y], [u, v], [a, b]] = points.map(o => o.xy);
  assert.equal(4 * (u - x), a - x);
  assert.equal(4 * (v - y), b - y);
  for (const [i, pair] of data.entries()) {
    const [time, volume] = pair.map(t => scene.labels.find(l => textOf(l) === t));
    assert.deepEqual([center(time)[0], center(volume)[1]], points[i].xy);
  }
  const plan = canvasPlan.parse({ ...page, mode: "edit", description: "Mark the last reading.",
    operations: [{ action: "circle", id: points.at(-1).id }] });
  const result = canvasPlanner(water, "Circle the last point.", goal, document).draw(plan).board.sketch.scene;
  assert.equal(result.id, scene.id);
  assert.equal(result.revision, scene.revision + 1);
  assert.deepEqual(result.shapes, scene.shapes);
  assert.equal(result.emphasis[0].id, points.at(-1).id);
});

test("repeated observations share tick labels without being connected in a scatter plot", () => {
  const pairs = [["2 min","1 L"], ["2 min","4 L"], ["8 min","4 L"]];
  const { scene } = draw(water, chart("scatter", pairs));
  assert.equal(scene.shapes.filter(s => s.kind === "point").length, 3);
  assert.equal(scene.shapes.some(s => s.kind === "path"), false);
  assert.equal(scene.labels.filter(l => textOf(l) === "4 L").length, 1);
  assert.equal(scene.labels.filter(l => textOf(l) === "2 min").length, 1);
});

test("prevent inconsistent scales, invented readings, dropped units and reordered line plots", () => {
  assert.throws(() => draw(water, chart("line", data.toReversed())), /increasing/);
  assert.throws(() => draw(water, chart("line", [...data, ["9 min","1 mL"]])), /consistent/);
  assert.throws(() => draw(water, chart("line", data.map(([x, y]) => [x,y[0]]))), /Keep stated/);
  assert.throws(() => draw(water, chart("line", [...data, ["9 min","0 L"]])), /Keep stated/);
});

test("a static caption can count actual plotted points without authorizing answers or new labels", () => {
  const op = chart("line", data);
  draw(water, op, { description: "A line through the three supplied time and volume readings." });
  for (const description of ["Four supplied readings.", "The vessel held 3 L.", "The team scored three points."]) {
    assert.throws(() => draw(water, op, { description }), /Keep stated/);
  }
  assert.throws(() => draw(water, { ...op, yLabel: "Three supplied readings" }), /Keep stated/);
  assert.throws(() => draw(water.split("What")[0] + "How many observations are given?", op,
    { description: "Three plotted observations." }), /Keep stated/);
});

test("positive, negative and zero values share a bar baseline with labels above or below the bars", () => {
  const values = [["Mar", "12"], ["Apr", "0"], ["May", "−6"]];
  const { scene } = draw("Monthly profit was Mar 12, Apr 0, May −6. What was the net change?",
    { ...chart("bars", values), xLabel: "Month", yLabel: "Profit" });
  const [a,b] = scene.shapes.filter(o => o.kind === "box").map(b => b.xy);
  assert.equal(a[3], b[1]);
  assert.ok(Math.abs((a[3] - a[1]) / (b[3] - b[1]) - 2) < 1e-8);
  const [top, zero, bottom] = values.map(([,v]) => scene.labels.find(l => textOf(l) === v));
  assert.ok(top.y + top.height < a[1] && bottom.y > b[3]);
  assert.ok(zero && center(zero)[1] < a[3]);
});

test("partition counts are stated givens, with no numerical solution introduced", () => {
  const task = "A tile has 8 equal pieces and 3 are blue. What fraction is blue?";
  const op = { action: "strip", parts: 8, shaded: 3, ink: "blue" };
  const { scene, caption } = draw(task, op, { description: "A tile in 8 equal pieces, 3 blue." });
  assert.doesNotMatch(caption, /3\/8/);
  assert.equal(scene.shapes.length, 8);
  assert.equal(scene.shapes.filter(o => o.fill).length, 3);
  assert.ok(scene.shapes.every(o => o.xy[2] - o.xy[0] === 66));
  assert.equal(draw("Show 3/8 with paper.", op).caption, "3/8");
  assert.throws(() => draw(task, { ...op, parts: 9 }), /given partition/);
  assert.throws(() => draw(task, { ...op, shaded: 9 }), /given partition/);
  assert.throws(() => draw(task, op, { description: "The pieces equal the total." }), /Keep stated/);
  assert.throws(() => draw("There are 8 pieces with 3 blue. Are these pieces equal?", op,
    { description: "8 equal pieces." }), /Keep stated/);
});

test("signed jumps preserve the start, every unit interval and a blank landing", () => {
  const jump = { action: "jump", start: "−4 °C", change: "6 °C", direction: "right" };
  const task = "The thermometer shows −4 °C. It rises by 6 °C. What does it read?";
  const { scene } = draw(task, jump);
  const ticks = scene.shapes.filter(s => s.kind === "line").map(s => s.xy[0]);
  assert.equal(ticks.length, 7);
  assert.ok(ticks.slice(1).every((x,i) => x - ticks[i] === 75));
  assert.deepEqual(scene.labels.map(textOf), ["6 °C","−4 °C","?"]);
  const left = draw("Move from 2 by −4.", { ...jump, start: "2", change: "−4", direction: "left" });
  const arrow = left.scene.shapes.find(o => o.id === "jump");
  assert.ok(arrow.xy[2] < arrow.xy[0]);
  assert.throws(() => draw(task, { ...jump, change: "6 m" }), /consistent/);
  assert.throws(() => draw(task, { ...jump, change: "−6 °C" }), /direction/);
  assert.throws(() => draw(task, { ...jump, change: "6.5 °C" }), /whole units/);
});

test("annotations stay verbatim, underline complete spans and count as help", () => {
  const task = "The writer calls the harbor a mirror. The sea looks as smooth as glass. Compare.";
  const excerpts = [{ text: "the harbor a mirror", focus: "a mirror" },
    { text: "The sea looks as smooth as glass", focus: "as smooth as glass" }];
  const annotate = excerpts => ({ action: "annotate", excerpts });
  const { scene, caption } = draw(task, annotate(excerpts));
  assert.equal(caption, excerpts.map(e => e.text).join(" · "));
  assert.equal(scene.help, "hint");
  assert.deepEqual(scene.emphasis.map(e => textOf(scene.labels.find(l => l.id === e.id))), excerpts.map(e => e.focus));
  assert.ok(scene.emphasis.every(e => e.style === "underline"));
  assert.throws(() => draw(task, annotate([{ text: "the harbor a lake", focus: "a lake" }])), /verbatim/);
  assert.throws(() => draw(task, annotate([{ ...excerpts[1], focus: "as" }])), /unique/);
});

test("compact sketches use the ordinary stroke checks and cannot smuggle an edit, reference or unsupported text", () => {
  const op = { action: "sketch", shapes: [
    { kind: "line", xy: [80,320,520,320], ink: "blue", label: "Surface" },
    { kind: "arrow", xy: [120,100,295,320], ink: "orange", label: "Incident" },
  ] };
  const task = "Light arrives at a flat surface.";
  assert.equal(draw(task, op).scene.shapes.length, 2);
  assert.throws(() => draw(task, op, { mode: "edit" }), /single layout/);
  assert.throws(() => draw(task, op, { operations: [op,op] }), /single layout/);
  for (const patch of [{ xy: [-3,0,90,90] }, { kind: "reference" }, { label: "https://example.org" },
    { label: "80°" }, { xy: [50,70,80] }]) {
    assert.throws(() => draw(task, { ...op, shapes: [{ ...op.shapes[0], ...patch }] }));
  }
});
