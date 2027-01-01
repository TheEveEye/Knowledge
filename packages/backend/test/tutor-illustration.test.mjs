import { examples } from "./canvas-examples.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CredentialVault } from "../dist/ai.js";
import { designIllustration, illustrationAnchor, prepareIllustration, readIllustration, sealIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";
import { notebookTask } from "../dist/tutor-notebook.js";
import { courseEntry, prepareCourse } from "../dist/course.js";
import { originalCanvasResource } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";

// Each test file runs in a separate Node process. Never use a configured
// key or connection to exercise the actual client receipt format.
delete process.env.AI_ENCRYPTION_KEY_FILE;
process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const vault = new CredentialVault();
const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "automatic" };
const positions = "A is 4 m to the left of B. C is 3 m above B. What is the distance from A to C?";
const put = (id, kind, xy, label = "") => ({
  action: "put", object: { id, kind, xy, label, group: "", at: [], fill: false, ink: "primary" },
});
const plan = (...operations) => ({
  mode: "create", title: "Layout", description: "The layout.", help: "givens", operations,
});
const line = put("line", "line", [30, 200, 500, 200]);
const source = put("crop", "reference", [20, 20, 580, 380]);
const changed = { code: "TUTOR_VISUAL_CHANGED" };
const unavailable = { code: "TUTOR_FIGURE_UNAVAILABLE" };

// Script only inference. Use actual public tasks, display resolution,
// request anchoring, planner schema, retries, edits and receipt validation.
function call(task, ...responses) {
  const goal = { id: randomUUID(), version: 1, title: "Reasoning", criteria: [] };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = task;
  const lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.2.3" }, goal, opening);
  const streamID = randomUUID(), calls = [];
  let version = 1;
  const ai = { vault, async respond(user, _selection, kind, _instructions, [{ content }]) {
    assert.equal(user, owner.userId);
    assert.equal(kind, "tutor_visual");
    const response = responses[calls.length];
    assert.ok(response, "Unexpected inference");
    calls.push({ selection: _selection, payload: JSON.parse(typeof content === "string" ? content : content[0].text), image: content[1]?.image_url });
    return { requestID: randomUUID(), text: JSON.stringify(response) };
  } };
  function say(text, role = "student", flags = {}) {
    version++;
    const live = { streamID, phraseID: randomUUID(), promptVersion: 1, revision: 1,
      startMs: version * 2000, endMs: version * 2000 + 1400, ...flags };
    lesson.history.push({ action: "live", role, version, text, live });
    return { streamID: live.streamID, phraseID: live.phraseID, promptVersion: 1, revision: 1,
      boardID: opening.board.id, expectedVersion: version, operationID: randomUUID(),
      curveControls: true, activityControls: true, workspaceControls: true, stepControls: true, sketchControls: true };
  }
  const request = (text, flags) => say(text, "student", { requestedVisual: true, ...flags });
  const draw = (input, load) => designIllustration(ai, owner, lesson, input, new AbortController().signal, undefined, undefined, load);
  const preview = input => prepareIllustration(vault, owner, lesson, input);
  const seal = sheet => ({ reference: sealIllustration(vault, owner, lesson, streamID, sheet), work: sheet.work });
  const open = reference => readIllustration(vault, owner, lesson, streamID, reference);
  return { lesson, calls, say, request, draw, preview, seal, open };
}

test("a changed unit must be repaired before the sheet can be sealed and reused", async () => {
  for (const [given, wrong] of [["3 mA", "3 A"], ["3 kΩ", "3 Ω"], ["3 mmol", "3 mol"], ["3 K", "3 mK"]]) {
    const task = "The instrument reads " + given + ". What does this tell you?";
    const propose = text => plan(put("reading", "text", [220,190], text));
    const c = call(task, propose(wrong), propose(given));
    const { sheet } = await c.draw(c.request("Can you draw this reading on the notebook?"));
    assert.equal(c.calls.length, 2);
    assert.match(c.calls[1].payload.validationIssues[0], /units/);
    const verified = c.open(c.seal(sheet).reference);
    assert.deepEqual(verified.board.sketch.scene.labels.map(label => label.lines.join(" ")), [given]);
    const rejected = call(task, propose(wrong), propose(wrong));
    await assert.rejects(rejected.draw(rejected.request("Please draw this reading.")), { code: "INVALID_AI_RESPONSE" });
    assert.equal(rejected.calls.length, 2);
  }
});

test("originals require a pinned image, even for an otherwise drawable setup or a formula request", async () => {
  for (const text of [
    "Show me the original figure.", "Can I see the diagram from my notes?",
    "Show me the graph in the PDF.", "Can I see the map from the handout?",
    "Please show the textbook image with the formulas.", "Show the photo from the slides.",
    "Show me the original force diagram.", "Show me the original flowchart.",
    "Display the original graph without showing the answer.", "Show me the diagram in the lecture slides.",
    "Without showing me the answer can you show me the original graph?", "Show the figure from my chemistry notes.",
    "Show me the original graph, but don't show the solution.",
    "Show me the figure on page 6.", "Can you pull up the picture off slide 12?", "Show the graph in our source.",
    "Zeig mir bitte die Abbildung aus meinem Skript.", "Zeig mir den Graphen aus meinen Notizen.",
    "Zeig mir das Originaldiagramm.",
  ]) {
    const c = call(positions), input = c.request(text);
    let loads = 0;
    assert.equal(c.preview(input), undefined, text);
    await assert.rejects(c.draw(input, async () => { loads++; }), unavailable, text);
    assert.equal(loads, 1, text);
    assert.equal(c.calls.length, 0, text);
  }
  const c = call(positions), input = c.request("Show the diagram from my notes.");
  delete input.sketchControls;
  await assert.rejects(c.draw(input), unavailable);
});

test("withdrawn requests cannot fetch a source or generate a replacement drawing", async () => {
  for (const text of ["Please don't show the original diagram.", "Do not draw the figure from my notes.",
    "Can you show me the original diagram? Actually, cancel.", "Show me the figure from the worksheet. Stop."]) {
    const c = call(positions), input = c.request(text);
    assert.equal(c.preview(input), undefined);
    await assert.rejects(c.draw(input, async () => assert.fail("Cancelled source request")), { code: "TUTOR_VISUAL_UNAVAILABLE" });
    assert.equal(c.calls.length, 0);
  }
});

test("requests to create original diagrams and words in the setup do not load a course image", async () => {
  for (const text of ["Draw a diagram of a light source, a slit and a screen.",
    "Show a diagram of the source and detector.", "Sketch the source of the river on a map.",
    "Draw a map from the source to the mouth of a river.", "Draw a diagram comparing high and low notes on a staff.",
    "Can you draw a free-body diagram of a block that slides down a ramp?", "The object slides 10 m. Draw a diagram of the track.",
    "My block slides towards a stop. Draw a diagram.", "Draw a diagram of light rays from the source.",
    "Can you draw an original diagram of a star?", "Make an original illustration of the food chain.",
    "Draw a diagram without using the image from the textbook.", "Zeichne mir eine Karte von der Quelle bis zur Mündung."]) {
    const c = call("Where does the path begin?", plan(line));
    const { sheet } = await c.draw(c.request(text), async () => assert.fail("Unexpected course image request"));
    assert.equal(sheet.board.sketch.scene.shapes[0].kind, "line");
    assert.equal(c.calls[0].payload.referenceAvailable, false);
  }
});

test("a substitute or hidden source needs repair and a later edit must verify the same crop", async () => {
  const image = Buffer.from("synthetic crop");
  for (const invalid of [plan(line), plan(line, source, { action: "hide", id: "crop" })]) {
    const c = call("Where is the river mouth?", invalid, plan(source));
    const { sheet } = await c.draw(c.request("Show me the original map."), async () => image);
    assert.deepEqual(sheet.board.sketch.scene.shapes.map(s => s.kind), ["reference"]);
    assert.equal(c.calls.length, 2);
    assert.match(c.calls[1].payload.validationIssues[0], /original figure/u);
    for (const { image: url } of c.calls) assert.equal(url, "data:image/jpeg;base64," + image.toString("base64"));
    const parent = c.seal(sheet);
    assert.equal(c.open(parent.reference).document, undefined);
    assert.ok(!JSON.stringify(c.open(parent.reference)).includes(image.toString("base64")));
    const edit = { ...c.request("Circle the river mouth."), parent };
    await assert.rejects(c.draw(edit, async () => Buffer.from("different crop")), changed);
    await assert.rejects(c.draw(edit, async () => undefined), changed);
    assert.equal(c.calls.length, 2);
  }
});

test("a no-answer qualification keeps the exact local givens without accepting a cancellation", async () => {
  for (const text of ["Draw this without showing me the answer.", "Draw that. Please don't solve it for me.",
    "Can you sketch it without giving me the answer?", "Please don’t tell me the solution. Draw the setup."]) {
    const c = call(positions), input = c.request(text);
    const preview = c.open(c.preview(input));
    const { sheet, origin } = await c.draw(input);
    assert.equal(origin, "Prepared visual", text);
    assert.deepEqual(sheet.board.sketch.marks, preview.board.sketch.marks);
    assert.deepEqual(sheet.board.sketch.marks.filter(m => m.kind === "measure").map(m => m.label).sort(), ["3 m", "4 m"]);
    assert.equal(sheet.suppliedCriterionIDs, undefined);
  }
  for (const text of ["Please don't draw it.", "Draw that. Actually, cancel.", "Draw that. Stop.", "My answer is 5 m. Draw that."]) {
    const c = call(positions), input = c.request(text);
    assert.equal(c.preview(input), undefined);
    await assert.rejects(c.draw(input), { code: "TUTOR_VISUAL_UNAVAILABLE" });
  }
});

test("a spoken variation supplies the native graph and reaction, including the fast preview", async () => {
  for (const [task, spoken, request, check] of [
    ["Consider f(x) = x^2. What is its derivative?", "Consider f(x) = x^3. What is its derivative?", "Show the graph.",
      board => assert.deepEqual(board.plot.curves[0].coefficients, [0, 0, 0, 1])],
    ["For H2 + O2 → H2O, what coefficients balance this?", "Suppose we have N2 + H2 → NH3. What coefficients balance it?",
      "Show the interactive balance for the reaction.", board => assert.deepEqual(board.columns, ["N₂", "H₂", "→ NH₃"])],
  ]) {
    const c = call(task);
    c.say(spoken, "tutor");
    const input = c.request(request);
    const preview = c.preview(input);
    check(c.open(preview).board);
    check((await c.draw(input)).sheet.board);
    assert.equal(c.lesson.current.prompt.text, task);
    c.say("Suppose the ball reaches 5 m at 2 s. What is its speed?", "tutor");
    assert.throws(() => c.open(preview), changed);
  }
});

test("generated visuals receive the new case without displaced instructions, givens or learner work", async () => {
  const previous = "Consider f(x) = x^2. What is its derivative?";
  const spoken = "Suppose the ball reaches 5 m at 2 s. What is its speed?";
  const table = { board: { kind: "table", title: "Measure", instructions: "Compare the readings.",
    columns: ["Time", "Height"], rows: [["2 s", "5 m"]] }, pointer: null };
  for (const [request, result] of [["Show an editable table.", table], ["Draw a diagram.", plan(line)]]) {
    const c = call(previous, result);
    c.say("The previous graph had a vertex.", "tutor");
    c.say(spoken, "tutor");
    const input = c.request(request);
    assert.equal(notebookTask(c.lesson), spoken);
    assert.equal(c.preview(input), undefined);
    assert.equal((await c.draw(input)).origin, "Generated visual");
    assert.equal(c.calls[0].payload.exercise, spoken);
    assert.doesNotMatch(JSON.stringify(c.calls[0].payload), /x\^2|vertex/u);
  }
  const c = call(previous);
  c.say(spoken, "tutor");
  const input = c.request("Show the graph.");
  c.lesson.selection = { ...selection, funding: "api", connectionID: null };
  assert.equal(c.preview(input), undefined);
  await assert.rejects(c.draw(input), { code: "TUTOR_VISUAL_CONNECTION" });
});

test("a delegated setup survives the learner completing a thought across a brief tutor reply", async () => {
  const c = call(positions, plan(line));
  const input = { ...c.say("I would need the exact setup, but I assume um", "student",
    { startMs: 33000, endMs: 38600 }), delegated: true };
  const { sheet } = await c.draw(input);
  const sealed = c.seal(sheet);
  c.say("Fair question.", "tutor", { startMs: 39000, endMs: 39200 });
  c.say("doesn’t erase the evidence.", "student", { startMs: 40000, endMs: 41000 });
  c.say("Yeah.", "tutor", { startMs: 40600, endMs: 40800 });
  assert.equal(illustrationAnchor(c.lesson, input).version, input.expectedVersion);
  assert.equal(c.open(sealed.reference).board.id, sheet.board.id);
  assert.throws(() => illustrationAnchor(c.lesson, { ...input, delegated: false }), changed);
  c.say("What if C is below B instead?", "tutor");
  assert.throws(() => illustrationAnchor(c.lesson, input), changed);
});

test("clear speech after overlap permits only a public setup sketch and remains uncertain for assessment", async () => {
  const c = call(positions, plan(line));
  c.say("What if I put B at 17 m?", "student", { uncertain: true, startMs: 66000, endMs: 67600 });
  c.say("Mm-hm,", "tutor", { uncertain: true, startMs: 67200, endMs: 67600 });
  const input = { ...c.say("On both sides? Let me understand the setup. Maybe 23 m?", "student",
    { uncertain: true, clearSpeech: true, startMs: 67600, endMs: 72800 }), delegated: true };
  const before = structuredClone(c.lesson.history);
  const { sheet } = await c.draw(input, () => assert.fail("Unexpected course image request"));
  const [{ payload }] = c.calls;
  assert.equal(payload.exercise, positions);
  assert.deepEqual(payload.conversation, []);
  assert.equal(payload.parent, undefined);
  assert.equal(payload.referenceAvailable, false);
  assert.doesNotMatch(JSON.stringify(payload), /17|23|both sides|Mm-hm/);
  assert.equal(c.open(c.seal(sheet).reference).board.sketch.scene.help, "givens");
  assert.deepEqual(c.lesson.history, before);
  for (const flags of [{ delegated: false }, { parent: c.seal(sheet) }, { advanceLine: true },
    { revision: 2 }, { streamID: randomUUID() }, { boardID: randomUUID() }]) {
    await assert.rejects(c.draw({ ...input, ...flags }), changed);
  }
  assert.equal(c.calls.length, 1);
});

test("the caption can use the labels of a fully labeled setup without allowing unstated measurements", async () => {
  const task = "A child stands at the end of a bridge. A toy is across the bridge. What is between them?";
  const draft = label => ({ ...plan(put("child", "text", [66,100], "Child"),
    put("bridge", "line", [115,100,450,100], label), put("toy", "text", [520,100], "Toy")),
    description: "A child stands at one end of the bridge." });
  const c = call(task, draft("Bridge 7 m"), draft("Bridge"));
  const { sheet } = await c.draw({ ...c.say("Let me understand the setup."), delegated: true });
  assert.equal(c.calls.length, 2);
  assert.match(c.calls[1].payload.validationIssues[0], /7m/);
  assert.equal(sheet.board.instructions, "Child. Bridge. Toy");
});

test("a delegated setup cannot supply a hint or edit, even with clear speech", async () => {
  for (const extra of [{ help: "hint" }, { help: "example" }, { mode: "edit" }]) {
    const c = call(positions, { ...plan(line), ...extra }, plan(line));
    const input = { ...c.say("I don't understand the setup."), delegated: true };
    const { sheet } = await c.draw(input);
    assert.equal(c.calls.length, 2);
    assert.equal(sheet.board.sketch.scene.help, "givens");
    assert.equal(sheet.suppliedCriterionIDs, undefined);
  }
});

test("a setup delegation cannot recover ambiguous speech, cancellations or changes to the task", async () => {
  for (const text of ["Please don't draw the setup.", "Explain the setup without a diagram.",
    "I need the setup. Never mind.", "Show the original diagram of the setup from my notes."]) {
    const c = call(positions);
    const input = c.say(text, "student", { uncertain: true, clearSpeech: true });
    await assert.rejects(c.draw({ ...input, delegated: true }), changed);
  }
  for (const flags of [{ clearSpeech: undefined }, { blocked: true }, { withdrawn: true }, { visual: true },
    { requestedVisual: true }, { endedWithConnection: true }, { visualOutcome: "cancelled" }]) {
    const c = call(positions);
    const input = c.say("Let me understand the setup.", "student", { uncertain: true, clearSpeech: true, ...flags });
    await assert.rejects(c.draw({ ...input, delegated: true }), changed);
  }
  for (const text of ["Actually, cancel that.", "Use 9 m.", "I meant a different setup.", "Show a graph.",
    "Let's finish the lesson.", "Can we do this another way?"]) {
    const c = call(positions);
    const input = { ...c.say("I need to know the layout."), delegated: true };
    c.say(text);
    assert.throws(() => illustrationAnchor(c.lesson, input), changed, text);
  }
});

test("a newer notebook request or closed page retires an in-flight caption", async () => {
  for (const [text, flags] of [["I'll draw a different example instead.", { requestedVisual: true }],
    ["Do you have any other questions?", {}]]) {
    const c = call(positions), input = c.request("Draw the setup.");
    c.say(text, "tutor", flags);
    assert.throws(() => illustrationAnchor(c.lesson, input), changed);
    assert.equal(c.preview(input), undefined);
    await assert.rejects(c.draw(input), changed);
  }
});

test("the first canvas repair addresses both crowded labels and unsupported example quantities", async () => {
  const draft = plan(...Array.from({ length: 5 }, (_, i) =>
    put("row" + i, "text", [300, 180], "Length of ribbon 9")));
  draft.help = "example";
  draft.description = "Ribbons cut to 7 cm.";
  const fixed = plan(put("strip", "box", [100, 120, 400, 180], "9 cm"));
  const c = call("A ribbon measures 9 cm. How can you divide it?", draft, fixed);
  c.say("Maybe 17 cm?");
  const { sheet } = await c.draw(c.request("Can you draw this on the notebook?"));
  assert.deepEqual(c.calls[0].payload.quantities, ["9cm"]);
  assert.equal(c.calls.length, 2);
  const [issue] = c.calls[1].payload.validationIssues;
  assert.match(issue, /Space out the labels/);
  assert.match(issue, /7cm, 9\b/);
  assert.deepEqual(sheet.board.sketch.scene.labels[0].lines, ["9 cm"]);
});

test("a compact Live explanation produces editable, accessible paths with no extra model call", async () => {
  const paths = [["Bell and food", "Salivation"], ["Bell alone", "?"]];
  const c = call("A bell always rings just before dinner. What could it predict?",
    { ...plan({ action: "flow", paths }), description: "", help: "hint" },
    { ...plan({ action: "highlight", id: "path1_step1" }), mode: "edit" });
  const { sheet } = await c.draw(c.request("Could you draw a flowchart of the cues?"));
  assert.equal(c.calls.length, 1);
  assert.deepEqual(c.calls[0].selection, { ...c.lesson.selection, reasoning: "low" });
  const parent = c.seal(sheet);
  const { board } = c.open(parent.reference);
  assert.equal(board.instructions, "Bell and food → Salivation. Bell alone → ?");
  assert.equal(board.sketch.scene.help, "hint");
  assert.equal(board.sketch.scene.shapes.length, 6);
  assert.deepEqual(board.sketch.scene.labels.map(l => l.lines.join(" ")), paths.flat());
  const { sheet: edited } = await c.draw({ ...c.request("Mark where the response would go."), parent });
  assert.deepEqual(c.calls[1].selection, c.lesson.selection);
  assert.equal(edited.board.sketch.scene.emphasis[0].id, "path1_step1");
  assert.equal(edited.board.sketch.scene.revision, 2);
  assert.equal(board.sketch.scene.emphasis.length, 0);
});

test("compact layouts keep the existing shape, legibility and quantity checks", async () => {
  const flow = label => ({ action: "flow", paths: [["Start", label]] });
  for (const label of [" ", "Cue\n", "https://example.com", "\u202emirrored"]) {
    assert.throws(() => liveCanvasPlan([], []).parse(plan(flow(label))));
  }
  assert.throws(() => liveCanvasPlan([], []).parse(plan(flow("Cue"), line)), /flow alone/);
  assert.throws(() => liveCanvasPlan([], []).parse({ ...plan(flow("Cue")), mode: "edit" }), /flow alone/);
  const c = call("A crate weighs 9 kg. Where does it go?",
    { ...plan(flow("40 kg")), description: "" }, { ...plan(flow("9 kg")), description: "" });
  const { sheet } = await c.draw(c.request("Please draw the sequence."));
  assert.equal(c.calls.length, 2);
  assert.match(c.calls[1].payload.validationIssues[0], /40kg/);
  assert.equal(sheet.board.instructions, "Start → 9 kg");
});

test("a Live table can use numbers visible on the course diagram only after their reveal", async () => {
  const goal = prepareCourse(randomUUID()).goals.find(g => g.courseKey === "3.2.B");
  const visual = courseEntry(goal).spec.visual.plan;
  const { board } = originalCanvasResource(visual, visual.description, goal);
  const counts = (shallow, deep) => ({ ...plan({ action: "grid", id: "counts",
    rows: [["Side", "Crossings"], ["Shallow", shallow], ["Deep", deep]] }), description: "" });
  for (const revealed of [false, true]) {
    const c = call(board.instructions, counts("9", "2"), counts("?", "?"));
    const { current } = c.lesson;
    current.board = { ...board, id: current.board.id };
    current.work.canvas = [Number(revealed)];
    const { sheet } = await c.draw(c.request("Can you put the crossing counts into a table?"));
    const { payload } = c.calls[0];
    assert.equal(payload.originalBoard.labels.includes("9 of 10 crossed"), revealed);
    for (const n of ["9", "2"]) assert.equal(payload.quantities.includes(n), revealed);
    assert.equal(c.calls.length, revealed ? 1 : 2);
    assert.equal(sheet.board.instructions, revealed
      ? "Side | Crossings. Shallow | 9. Deep | 2" : "Side | Crossings. Shallow | ?. Deep | ?");
  }
});

test("prediction graph uses the canvas planner and preserves the student's state across a Live edit", async () => {
  const example = examples[2];
  const c = call(example.description, { ...plan(), ...example },
    { ...plan(put("guide", "dashed", [60,184,540,184])), mode: "edit" });
  const request = c.request("Draw an interactive forgetting curve where I can predict the missing observation.");
  assert.equal(c.preview(request), undefined);
  const { sheet } = await c.draw(request);
  assert.deepEqual(c.calls[0].selection, c.lesson.selection);
  assert.deepEqual(sheet.work.canvas, [-1,0,1]);
  const parent = c.seal(sheet);
  parent.work = { ...parent.work, canvas:[22,1,2] };
  const input = { ...c.request("Add a horizontal guide to this drawing."), parent };
  const { sheet: edited } = await c.draw(input);
  assert.deepEqual(edited.work.canvas, [22,1,2]);
  assert.equal(edited.board.sketch.scene.revision, 2);
  assert.equal(edited.board.sketch.scene.shapes[0].id, "guide");
  assert.deepEqual(sheet.work.canvas, [-1,0,1]);
});
