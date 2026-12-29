import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DomainError } from "../dist/core.js";
import { structured } from "../dist/structured.js";
import { generatedBoardSchema, validateGeneratedBoard } from "../dist/tutor-board.js";
import { applyCanvas, canvasPlan, teachingDrawing } from "../dist/tutor-canvas.js";
import { designIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";
import { overviewDraft } from "../dist/tutor-overview.js";
import { firstStep, reference, referenceSheet, walkthrough } from "../dist/tutor-progressive.js";

const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "automatic" };
const put = (id, kind, xy, label = "", at = []) => ({
  action: "put", object: { id, kind, xy, label, group: "", at, fill: false, ink: "primary" },
});
const plan = (...operations) => ({
  mode: "create", title: "Optics", description: "The incident ray.", help: "givens", operations,
});

// Stub only the provider. Keep the actual schema, transformations, retry and
// log writer, including the attachment path used for a course illustration.
function script(t, ...responses) {
  const calls = [], lines = [];
  t.mock.method(process.stderr, "write", chunk => { lines.push(String(chunk)); return true; });
  return {
    calls,
    async respond(_user, _selection, kind, _policy, [{ content }]) {
      const requestID = randomUUID(), response = responses[calls.length];
      assert.ok(response, "Unexpected model request");
      const input = JSON.parse(typeof content === "string" ? content : content[0].text);
      calls.push({ requestID, kind, input, image: Array.isArray(content) ? content[1].image_url : undefined });
      return { requestID, text: typeof response === "string" ? response : JSON.stringify(response) };
    },
    check(...reasons) {
      assert.equal(calls.length, responses.length);
      assert.equal(lines.length, reasons.length);
      for (const [i, reasonCode] of reasons.entries()) {
        const { requestID, kind } = calls[i], event = JSON.parse(lines[i]);
        assert.match(kind, /^tutor_(?:visual|turn)$/u);
        assert.ok(Number.isInteger(event.elapsedMs) && event.elapsedMs >= 0);
        // Check the whole event. Object IDs, Zod paths, text, passages,
        // policy, student identifiers and image bytes must all stay out.
        assert.deepEqual(event, { event: "ai_validation_rejected", kind, requestID, attempt: i + 1,
          reasonCode, elapsedMs: event.elapsedMs });
      }
    },
  };
}

function illustrate(ai, image) {
  const goal = { id: "goal", title: "Optics", criteria: [] };
  const reply = problemOpening(goal, false, null);
  reply.text = reply.board.instructions = "The incident angle is 35 degrees. What is the reflection angle?";
  const lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.2.3" }, goal, reply);
  const live = { streamID: randomUUID(), phraseID: randomUUID(), revision: 1, promptVersion: 1 };
  const text = image ? "Show me the diagram from my notes." : "Draw a diagram of the ray on the notebook.";
  lesson.history.push({ action: "live", role: "student", version: 2, text, live: { ...live, requestedVisual: true } });
  return designIllustration(ai, { userId: "private-user" }, lesson,
    { ...live, boardID: reply.board.id, expectedVersion: 2, sketchControls: true },
    new AbortController().signal, undefined, undefined, async () => image);
}

test("a repaired course illustration logs only the failed geometry category", async t => {
  const image = Buffer.from("private course image");
  const ai = script(t, plan(put("privateFigure", "reference", [10, 10, 801, 380])),
    plan(put("privateFigure", "reference", [10, 10, 580, 380])));
  const { sheet } = await illustrate(ai, image);
  assert.equal(sheet.board.sketch.scene.shapes[0].kind, "reference");
  ai.check("BOARD_BOUNDS");
  assert.deepEqual(ai.calls[0].input.validationIssues, []);
  assert.match(ai.calls[1].input.validationIssues[0], /privateFigure/u);
  for (const call of ai.calls) assert.equal(call.image, "data:image/jpeg;base64," + image.toString("base64"));
});

test("two failed visual attempts report separate causes without exposing the repair text", async t => {
  const ai = script(t, plan(put("privateValue", "text", [210, 170], "Incident 45°")),
    plan(put("privateRay", "line", [100, 100, "privateRay.0", 120])));
  await assert.rejects(illustrate(ai), { code: "INVALID_AI_RESPONSE" });
  ai.check("BOARD_GROUNDING", "BOARD_COORDINATE_CYCLE");
});

test("a request for clarification still exits without retry or validation rejection", async t => {
  const ai = script(t, { ...plan(), mode: "clarify" });
  await assert.rejects(illustrate(ai), { code: "TUTOR_VISUAL_UNAVAILABLE" });
  ai.check();
});

const drawing = canvasPlan.transform(p => applyCanvas(p));
const typed = generatedBoardSchema.transform(board => {
  validateGeneratedBoard(board);
  return board;
});
const header = { title: "Private", instructions: "Compare the observations." };
const row = { note: 0, name: "Melting", distinction: "Solid to liquid",
  example: { situation: "Ice warms up.", observation: "The ice becomes liquid." } };
for (const [code, response, schema = drawing] of [
  ["BOARD_COORDINATE_REFERENCE", plan(put("mark", "point", ["privateID.1", 50]))],
  ["BOARD_COORDINATE_COUNT", plan(put("mark", "path", [5, 5, 10]))],
  ["BOARD_GEOMETRY", plan(put("box", "box", [200, 200, 100, 100]))],
  ["BOARD_ANGLE", plan(put("angle", "angle", [100, 100, 100, 200, 200, 100], "30°"))],
  ["BOARD_LABEL_FIT", plan(put("privateText", "text", [100, 100], "W".repeat(90)))],
  ["BOARD_LABEL_POSITION", plan(put("mark", "point", [100, 100], "Private", [700, 80]))],
  ["BOARD_LABEL_COLLISION", plan(...Array.from({ length: 20 }, (_, i) =>
    put("privateText" + i, "text", [300, 200], "W".repeat(20))))],
  ["BOARD_TEXT", plan(put("blank", "text", [100, 100]))],
  ["BOARD_TABLE", plan({ action: "grid", id: "privateTable", rows: [["A", "B"], ["x", "y", "z"]] })],
  ["BOARD_POINTER", plan({ action: "circle", id: "privateTable.2.0" })],
  ["BOARD_EDIT", { ...plan(put("mark", "point", [80, 60])), mode: "edit" }],
  ["BOARD_SOURCE", plan(put("figure", "reference", [10, 10, 400, 300]))],
  ["BOARD_CONTENT", plan()],
  ["BOARD_SIZE", plan(...Array.from({ length: 7 }, (_, i) => [
    put("point" + i, "point", [40 + i * 60, 100]), { action: "highlight", id: "point" + i },
  ]).flat())],
  ["BOARD_POLICY", plan(put("note", "text", [200, 200], "Medical recommendations")),
    canvasPlan.transform(p => teachingDrawing(p, "Compare the claims.", "Show a diagram.", { title: "Evidence" }))],
  ["BOARD_GRAPH", { ...header, kind: "graph", axes: { xMin: 0, xMax: 10, yMin: 0, yMax: 10, step: 1 },
    points: [{ x: 11, y: 1, movable: false, label: "A" }], edges: [], showSlopes: false, plot: null }, typed],
  ["BOARD_LINKS", { ...header, kind: "diagram", items: [{ label: "A", detail: "" }], edges: [{ from: 0, to: 0 }] }, typed],
  ["BOARD_ACTIVITY", { ...header, kind: "workspace", workspace: { scenario: null, figure: null,
    fields: [{ kind: "choice", label: "Choose", options: ["private", "private"] }] } }, typed],
  ["BOARD_OVERVIEW", { table: { title: "Phase changes", caption: "Compare transitions.", rows: [row, row],
    columns: { name: "Process", distinction: "Change", example: "Example" } }, helpedIndices: [] },
    overviewDraft([{ concept: "Melting", passages: [] }])],
  ["BOARD_STEPS", { title: "Readings", kind: "steps",
    lines: [{ label: "Read", detail: "Read the scales.", question: "Missing question.", field: "Reading" }] },
    walkthrough.transform(firstStep)],
  ["WRONG_TARGET", { title: "Readings", kind: "steps", caption: "The scales.",
    items: [{ label: "Read", detail: "Read the scales." }], helpedIndices: [1] },
    reference.transform(p => referenceSheet(p, ["target"]))],
  ["UNSUPPORTED_ACTIVITY", { ...header, kind: "prompt", instructions: "Draw a diagram." }, typed],
  ["SCHEMA_MISMATCH", { ...plan(put("mark", "point", [100, 100])), privateField: "private value" }],
  ["INVALID_JSON", "private malformed output"],
]) {
  test("visual planner classifies " + code, async t => {
    const ai = script(t, response);
    await assert.rejects(structured(ai, "private-user", selection, "tutor_visual", "private policy",
      { request: "private input" }, schema, new AbortController().signal, false, 1), { code: "INVALID_AI_RESPONSE" });
    ai.check(code);
  });
}

test("typed boards share safe categories, unknown repairs fall back to INVALID_BOARD", async t => {
  const table = { kind: "table", title: "Private", instructions: "Compare forms.",
    columns: ["Subject", "Verb"], rows: [["Nous"]] };
  const ai = script(t, table, { ...table, rows: [["Nous", "parlons"]] });
  const check = board => {
    validateGeneratedBoard(board);
    throw new DomainError("INVALID_TUTOR_BOARD", "Arbitrary message\n" + JSON.stringify(board));
  };
  await assert.rejects(structured(ai, "private-user", selection, "tutor_turn", "private policy", {},
    generatedBoardSchema, new AbortController().signal, false, 2, undefined, check), { code: "INVALID_AI_RESPONSE" });
  ai.check("BOARD_TABLE", "INVALID_BOARD");
});
