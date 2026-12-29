import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { CredentialVault } from "../dist/ai.js";
import { designIllustration, illustrationAnchor, readIllustration, sealIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";
import { updateVoiceDisplay, voiceDisplay } from "../dist/tutor-live-question.js";
import { notebookTask } from "../dist/tutor-notebook.js";

delete process.env.AI_ENCRYPTION_KEY_FILE;
process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const vault = new CredentialVault();
const changed = { code: "TUTOR_VISUAL_CHANGED" };
const invitation = "Anything you'd like to clear up before we finish?";
const followup = "What if the time between clicks is 5 s? I can't picture how to count the gaps.";
const delegation = "Let's put the clicks along a line with a 5 s gap between adjacent clicks.";

// Capture the same incremental display updates as captureLive. Only the
// planner response is scripted. Receipts cross the real page boundary.
function session() {
  const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
  const goal = { id: randomUUID(), version: 1, title: "Intervals", criteria: [] };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = "Clicks are 2 s apart. How long do four clicks take?";
  const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "scripted", reasoning: "automatic" };
  let lesson = newLesson({ selection, sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.2.3" }, goal, opening);
  const streamID = randomUUID(), calls = [];
  let version = 1;
  function say(role, text, flags = {}) {
    version++;
    const live = { streamID, phraseID: randomUUID(), promptVersion: 1, revision: 1, uncertain: false,
      startMs: version * 3000, endMs: version * 3000 + 2400, ...flags };
    const message = { role, text, action: "live", version, citations: [], supplemental: false, live };
    const next = { ...lesson, lastLiveVersion: version, history: [...lesson.history, message] };
    if (role === "tutor" || live.requestedVisual && lesson.voiceDisplay?.retired) updateVoiceDisplay(lesson, next, message);
    lesson = next;
    return { streamID, phraseID: live.phraseID, promptVersion: 1, revision: 1, boardID: opening.board.id,
      expectedVersion: version, operationID: randomUUID(), sketchControls: true, delegated: true };
  }
  const delegate = text => say("tutor", text, { requestedVisual: true });
  async function draw(input, label) {
    const ai = { vault, async respond(_user, _selection, kind, _instructions, [{ content }]) {
      assert.equal(kind, "tutor_visual");
      calls.push(JSON.parse(typeof content === "string" ? content : content[0].text));
      const object = { id: "gap", kind: "text", label, xy: [220, 190], group: "", at: [], fill: false, ink: "primary" };
      return { requestID: randomUUID(), text: JSON.stringify({ mode: "create", title: "Interval",
        description: "Time between clicks.", help: "givens", operations: [{ action: "put", object }] }) };
    } };
    const { sheet } = await designIllustration(ai, owner, lesson, input, new AbortController().signal);
    return { reference: sealIllustration(vault, owner, lesson, streamID, sheet), work: sheet.work };
  }
  const read = ({ reference, work }) => readIllustration(vault, owner, lesson, streamID, reference, work);
  const anchor = input => illustrationAnchor(lesson, input);
  return { say, delegate, draw, read, anchor, calls, get lesson() { return lesson; } };
}

for (const previous of [false, true]) {
  test(`a learner follow-up after the invitation gets fresh givens ${previous ? "after a prior drawing" : "without a parent"}`, async () => {
    const c = session();
    const first = c.delegate("I'll mark the gap of 2 s between clicks.");
    const parent = previous && await c.draw(first, "2 s");
    if (parent) c.read(parent);
    c.say("tutor", invitation);
    assert.equal(notebookTask(c.lesson), "");
    // An expired displayed illustration makes the learner turn uncertain
    // for assessment. The Tutor independently states the new givens.
    c.say("student", followup, { uncertain: previous });
    const request = c.delegate(delegation);
    assert.equal(c.anchor(request).text, delegation);
    assert.throws(() => c.anchor(first), changed);
    assert.match(notebookTask(c.lesson), /5 s/);
    assert.doesNotMatch(notebookTask(c.lesson), /2 s/);
    if (parent) {
      assert.throws(() => c.read(parent), changed);
      await assert.rejects(c.draw({ ...request, parent }, "5 s"), changed);
    }
    const result = c.read(await c.draw(request, "5 s"));
    assert.equal(c.calls.length, previous ? 2 : 1);
    assert.equal(c.calls.at(-1).parent, undefined);
    assert.match(c.calls.at(-1).exercise, /5 s/);
    assert.deepEqual(result.board.sketch.scene.labels.map(l => l.lines.join(" ")), ["5 s"]);
    assert.equal(c.lesson.history.at(-2).live.uncertain, previous);
  });
}

test("an explicit learner request can open a fresh sheet without turning their guess into a given", async () => {
  const c = session();
  const old = await c.draw(c.delegate("Let's mark the interval."), "2 s");
  c.say("tutor", invitation);
  const request = c.say("student", "Can you draw the clicks? I think there's a 7 s pause.", { requestedVisual: true });
  assert.equal(voiceDisplay(c.lesson).version, request.expectedVersion);
  assert.equal(voiceDisplay(c.lesson).question, undefined);
  assert.doesNotMatch(notebookTask(c.lesson), /7 s/);
  assert.throws(() => c.read(old), changed);
  assert.equal(c.anchor(request).role, "student");
  await assert.rejects(c.draw({ ...request, delegated: false }, "7 s"), { code: "TUTOR_VISUAL_UNAVAILABLE" });
  assert.equal(c.calls.length, 1);
  const retry = c.say("student", "Can you draw the clicks?", { requestedVisual: true });
  const fresh = c.read(await c.draw({ ...retry, delegated: false }, "2 s"));
  assert.equal(fresh.board.sketch.scene.labels[0].lines.join(" "), "2 s");
  assert.doesNotMatch(c.calls.at(-1).exercise, /7 s/);
});

test("incomplete or interrupted exchanges cannot authorize a new sheet", async () => {
  for (const flags of [{ blocked: true }, { withdrawn: true }, { endedWithConnection: true },
    { streamID: randomUUID() }, { startMs: 2000 }, { promptVersion: 0 }]) {
    const c = session();
    c.say("tutor", invitation);
    c.say("student", followup, flags);
    const request = c.delegate(delegation);
    assert.equal(voiceDisplay(c.lesson).retired, true);
    await assert.rejects(c.draw(request, "5 s"), changed);
    assert.equal(c.calls.length, 0);
  }
});

test("no learner question, a cancellation or a finish cannot revive the retired task", async () => {
  for (const reply of [null, "No thanks, let's finish.", "Never mind, don't draw anything."]) {
    const c = session();
    c.say("tutor", invitation);
    if (reply) c.say("student", reply);
    const request = c.delegate(delegation);
    assert.equal(voiceDisplay(c.lesson).retired, true);
    await assert.rejects(c.draw(request, "5 s"), changed);
    assert.equal(c.calls.length, 0);
  }
});

test("a later cancellation or a new invitation invalidates the follow-up before planning", async () => {
  for (const [role, text] of [["student", "Cancel that drawing."], ["tutor", "Do you have any other questions?"]]) {
    const c = session();
    c.say("tutor", invitation);
    c.say("student", followup);
    const request = c.delegate(delegation);
    assert.equal(c.anchor(request).text, delegation);
    c.say(role, text);
    await assert.rejects(c.draw(request, "5 s"), changed);
    assert.equal(c.calls.length, 0);
  }
});
