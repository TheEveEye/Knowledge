import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCanvas, canvasPlan, teachingDrawing } from "../dist/tutor-canvas.js";
import { illustrationAnchor } from "../dist/tutor-illustration.js";
import { extendsVisualRequest } from "../dist/tutor-live-focus.js";
import { diagramValues } from "../dist/tutor-sketch-values.js";

const put = (id, kind, xy, label = "", group = "") => ({
  action: "put", object: { id, kind, xy, label, group, at: [], fill: false, ink: "primary" },
});
const plan = (operations, mode = "create") => canvasPlan.parse({
  mode, title: "Demonstration", description: "Use the labeled points.", help: "givens", operations,
});
const reject = fn => assert.throws(fn, { code: "INVALID_TUTOR_BOARD" });

test("dependent objects follow a rotated vector, with no mutation of the earlier page", () => {
  const parent = applyCanvas(plan([
    put("base", "line", [100, 240, 400, 240]),
    put("direction", "ray", ["base.0", "base.1", 150, 30]),
    put("endpoint", "point", ["direction.2", "direction.3"]),
    put("angle", "angle", [100, 240, 400, 240, "direction.2", "direction.3"], "30°"),
  ]));
  const turn = put("direction", "ray", ["base.0", "base.1", 150, 90]);
  const saved = structuredClone(parent);
  reject(() => applyCanvas(plan([turn], "edit"), parent.document));
  const next = applyCanvas(plan([turn,
    put("angle", "angle", [100, 240, 400, 240, "direction.2", "direction.3"], "90°"),
    { action: "circle", id: "endpoint" },
  ], "edit"), parent.document);
  assert.deepEqual(saved, parent);
  assert.equal(next.scene.id, parent.scene.id);
  assert.equal(next.scene.revision, 2);
  assert.ok(Math.abs(next.scene.shapes.find(s => s.id === "endpoint").xy[1] - 90) < 0.001);
  assert.equal(next.scene.emphasis[0].id, "endpoint");
});

test("hidden objects stay off the public page and can be revealed together", () => {
  const first = applyCanvas(plan([
    put("stem", "path", [250, 40, 260, 100, 240, 210], "Stem"),
    put("leaf", "ellipse", [260, 65, 480, 155], "Leaf", "later"),
    put("root", "curve", [240, 210, 170, 260, 190, 320, 100, 360], "Root", "later"),
    { action: "hide", id: "later" },
  ]));
  assert.doesNotMatch(JSON.stringify(first.scene), /leaf|root|later/iu);
  const next = applyCanvas(plan([{ action: "reveal", id: "later" }], "edit"), first.document);
  assert.deepEqual(next.scene.shapes.map(s => s.id), ["stem", "leaf", "root"]);
  const last = applyCanvas(plan([{ action: "erase", id: "later" }], "edit"), next.document);
  assert.equal(last.document.objects.length, 1);
});

test("a comparison can leave the corner blank if both axes have headers", () => {
  const grid = rows => applyCanvas(plan([{ action: "grid", id: "history", rows }]));
  const headings = ["", "Habituation", "Extinction"];
  const setup = ["Earlier", "Repeated tone", "Tone with food"];
  const matrix = grid([headings, setup, ["Now", "Tone", "Tone alone"]]);
  assert.equal(matrix.scene.shapes.length, 9);
  assert.equal(matrix.scene.labels.length, 8);
  reject(() => grid([["", "", "Extinction"], setup]));
  reject(() => grid([headings, ["", "Tone", "Tone alone"]]));
  reject(() => applyCanvas(plan([{ action: "cell", id: "history", row: 1, column: 0, text: "" }], "edit"),
    matrix.document));
});

test("a crowded edge caption can wrap near its anchor without obscuring adjacent labels", () => {
  const bridge = put("bridge", "line", [365,150,535,150], "glass bridge");
  bridge.object.at = [450,133];
  const { scene } = applyCanvas(plan([
    put("heading", "text", [450,35], "Ground looks far below"), bridge,
    put("baby", "text", [365,105], "baby"), put("toy", "text", [535,105], "favorite puppet"),
  ]));
  const toy = scene.labels.find(l => l.id === "toy");
  assert.equal(toy.lines.join(" "), "favorite puppet");
  assert.ok(toy.x + toy.width <= 594 && toy.size >= 16);
  assert.ok(toy.y + toy.height < 150);
  for (const other of scene.labels.filter(l => l.id !== "toy")) {
    assert.ok(other.x + other.width <= toy.x || toy.x + toy.width <= other.x ||
      other.y + other.height <= toy.y || toy.y + toy.height <= other.y);
  }
});

test("a cell update preserves the other cells and the immutable source grid", () => {
  const first = applyCanvas(plan([{ action: "grid", id: "verbs",
    rows: [["Subject", "Verb"], ["Nous", "?"], ["Vous", "parlez"]] }]));
  const patch = { action: "cell", id: "verbs", row: 1, column: 1, text: "parlons" };
  const second = applyCanvas(plan([patch, { action: "underline", id: "verbs.1.1" }], "edit"), first.document);
  assert.equal(second.scene.emphasis[0].id, "verbs.1.1");
  assert.ok(second.scene.emphasis[0].width < 290);
  reject(() => applyCanvas(plan([{ action: "circle", id: "verbs.6.1" }], "edit"), first.document));
  assert.equal(first.document.objects[0].rows[1][1], "?");
  assert.deepEqual(second.scene.labels.map(l => l.lines.join(" ")), ["Subject", "Verb", "Nous", "parlons", "Vous", "parlez"]);
  reject(() => applyCanvas(plan([{ ...patch, column: 9 }], "edit"), second.document));
});

test("a reference cannot invent or switch its pinned figure", () => {
  const image = plan([put("map", "reference", [10, 10, 550, 360])]);
  reject(() => applyCanvas(image));
  const first = applyCanvas(image, undefined, "original");
  const focus = plan([{ action: "highlight", id: "map" }], "edit");
  reject(() => applyCanvas(focus, first.document, "other"));
  assert.equal(applyCanvas(focus, first.document, "original").scene.sourceHash, "original");
});

test("bounds, cycles, missing coordinates and invalid text fail closed", () => {
  reject(() => applyCanvas(plan([put("mark", "point", [601, 50])])));
  reject(() => applyCanvas(plan([put("mark", "point", ["mark.1", 50])])));
  reject(() => applyCanvas(plan([put("mark", "point", ["missing.1", 50])])));
  reject(() => applyCanvas(plan([put("edge", "path", [5, 5, 10])])));
  assert.throws(() => plan([put("label", "text", [40, 40], "<script>")]));
  assert.throws(() => plan([put("ref", "text", [90, 130], "https://example.invalid")]));
});

test("a known quantity cannot be reassigned to the unknown or silently converted", () => {
  const task = "The incident angle is 35 degrees. What is the reflection angle?";
  const goal = { title: "Optics", criteria: [] };
  const draw = label => teachingDrawing(plan([put("value", "text", [200, 200], label)]), task, "Sketch it", goal);
  assert.equal(draw("Incident 35°").board.kind, "diagram");
  reject(() => draw("Reflection 35°"));
  reject(() => draw("Incident 35 m"));
  reject(() => draw("Incident 45°"));
  const copied = plan([put("given", "equation", [260, 145], "f = 200 Hz")]);
  assert.equal(teachingDrawing(copied, "Use f = 200 Hz. What is the period?", "Draw this", goal)
    .board.sketch.scene.labels[0].lines.length, 1);
  assert.deepEqual(diagramValues("a 12-newton force"), diagramValues("12 N"));
  assert.notDeepEqual(diagramValues("−12 N"), diagramValues("12 N"));
});

test("an overlapping acknowledgment preserves the request without clearing uncertainty", () => {
  const task = { streamID: "call", promptVersion: 1 };
  const caption = { ...task, phraseID: "request", revision: 3, startMs: 100, endMs: 2500,
    requestedVisual: true, visualOnly: true, uncertain: true,
    visualAnchor: { length: 20, receipts: [{ version: 2, revision: 1 }, { version: 3, revision: 2 }] } };
  const request = { role: "student", version: 4, text: "Draw the pathway on the screen.", live: caption };
  const reply = { role: "tutor", version: 5, text: "Sure.", live: {
    ...task, phraseID: "response", revision: 1, startMs: 2400, endMs: 2750, uncertain: true } };
  const lesson = {
    settings: { sourceIDs: [] },
    current: { board: { id: "board" }, draft: "", prompt: { version: 1 } },
    history: [request, reply],
  };
  const input = { ...task, boardID: "board", phraseID: "request", expectedVersion: 2, revision: 1 };
  const changed = { code: "TUTOR_VISUAL_CHANGED" };
  assert.equal(illustrationAnchor(lesson, input), request);
  assert.equal(illustrationAnchor(lesson, { ...input, expectedVersion: 3, revision: 2 }), request);
  assert.ok(caption.uncertain);
  assert.throws(() => illustrationAnchor(lesson, { ...input, revision: 2 }), changed);
  assert.throws(() => illustrationAnchor(lesson, { ...input, streamID: "another" }), changed);
  reply.text = "Sure?";
  assert.throws(() => illustrationAnchor(lesson, input), changed);
  reply.text = "Sure.";
  caption.visualOutcome = "shown";
  assert.throws(() => illustrationAnchor(lesson, input), changed);
});

test("only visual continuations keep an earlier request alive", () => {
  for (const tail of ["screen?", " comparing the two.", " please", " because it helps me"]) {
    assert.equal(extendsVisualRequest(tail), true, tail);
  }
  for (const tail of [" actually wait", "but change it", " because I meant 20°", " instead draw another one"]) {
    assert.equal(extendsVisualRequest(tail), false, tail);
  }
});
