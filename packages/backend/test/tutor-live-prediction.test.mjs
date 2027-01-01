import assert from "node:assert/strict";
import { test } from "node:test";
import { tutorLiveSession } from "../dist/tutor-live.js";

// Check the policy and evidence actually sent to Live. Model choices need
// a separate teaching run.
const session = overrides => tutorLiveSession({
  voiceVersion: "0.2.3", natural: true, mode: "topic", language: "en",
  ...overrides,
});

test("a learner's reversal after the closing invitation still gets a first try", () => {
  const history = [
    { role: "student", text: "More predators would reduce the prey population." },
    { role: "tutor", text: "Anything you'd like to clear up before we finish?" },
    { role: "student", text: "What if the predators disappeared? I'm unsure what happens then." },
  ];
  const { instructions, input } = session({ resuming: true, history });
  assert.match(instructions, /reversal or new application .*fresh case.*closing question/);
  assert.match(instructions, /ask for one prediction and wait.*deciding step and result out of both words and visuals/);
  assert.deepEqual(input.filter(m => m.role !== "developer").slice(-3).map(m => m.content[0].text),
    history.map(m => m.text));
  assert.doesNotMatch(instructions, /predators/);
});

test("first tries leave room for partial work, requested explanations and limited hints", () => {
  const { instructions } = session({ mode: "problem", language: "de" });
  assert.match(instructions, /Build on a partial attempt at this case/);
  assert.match(instructions, /already offered a prediction, respond to it/);
  assert.match(instructions, /explicit requests for an explanation or worked answer directly/);
  assert.match(instructions, /For a hint, give just one and pause/);
});

test("drawing in the background does not require Live to stop teaching", () => {
  const { instructions } = session({ illustrations: true, sketchControls: true });
  assert.match(instructions, /continue teaching in words while the drawing is prepared/);
  assert.match(instructions, /Wait for confirmation before referring to anything drawn/);
  assert.doesNotMatch(instructions, /delegate once and pause|wait only for .*workspace changes/i);
});

test("changed givens retire the old picture as a reference until a matching display is confirmed", () => {
  for (const sketchControls of [true, false]) {
    const { instructions } = session({ illustrations: true, sketchControls });
    assert.match(instructions, /state the change and set the old picture aside/);
    assert.match(instructions, /edit or replacement with the new givens and wait for confirmation before asking/);
    assert.match(instructions, /If a drawing fails, acknowledge it, keep the same problem/);
  }
  assert.doesNotMatch(session({ sketchControls: true }).instructions, /request an edit/);
  assert.doesNotMatch(session({ voiceVersion: "0.2.2", illustrations: true }).instructions,
    /ask for one prediction|request an edit/);
});
