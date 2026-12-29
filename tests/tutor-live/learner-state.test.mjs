import assert from "node:assert/strict";
import test from "node:test";
import { createLearnerState, learnerObservation } from "./learner-state.mjs";
import { courses } from "./courses.mjs";

const start = () => createLearnerState(courses.scale.profile, "paired");
const turn = (index, words) => ({ index, role: "learner", action: "say", words });
const evidence = (source, quote) => ({ source, quote });

test("paired profiles stay isolated and private state survives JSON round trips", () => {
  const a = start(), b = start();
  assert.deepEqual(a.prompt(), b.prompt());
  const original = a.snapshot();
  a.record(turn(2, "I figured only the width changes"), {
    evidence: evidence("learner", "only the width changes"), misconception: "Height stays fixed",
    confidence: "down", attention: "down", goal: "Check the height",
  });
  a.record({ ...turn(4, "I see two more rows, so height changes too"), seen: "frames/4.png" }, {
    evidence: evidence("screen", "two more rows"), knowledge: "Height changes too",
    misconception: "Unsure if height always changes", memory: "Two extra rows", confidence: "up",
  });
  const { current, trajectory } = JSON.parse(JSON.stringify(a.snapshot()));
  assert.equal(trajectory[0].state.misconception, "Height stays fixed");
  assert.equal(trajectory[1].frame, "frames/4.png");
  assert.equal(current.goal, "Check the height");
  assert.deepEqual(current.knowledge, ["Height changes too"]);
  assert.equal(current.memory[0].note, "Two extra rows");
  assert.equal(current.attention, original.current.attention - 1);
  assert.equal(current.confidence, original.current.confidence);
  assert.deepEqual(b.snapshot(), original);
  a.prompt().state.knowledge.push("tamper");
  a.snapshot().current.memory.length = 0;
  assert.deepEqual(a.prompt().state, current);
  assert.ok(!JSON.stringify(a.prompt()).includes(courses.scale.resource.openingAnswer));
});

test("missing screens, invented speech, old evidence and duplicate turns cannot change state", () => {
  const a = start(), before = a.prompt().state;
  a.record(turn(2, "I see a box"), { evidence: evidence("screen", "a box"), memory: "box" });
  a.record(turn(4, "What?"), { evidence: evidence("learner", "a box"), knowledge: "box" });
  a.record({ index: 6, role: "learner", action: "wait", transcript: [
    { role: "tutor", words: "Count the rows" }, { role: "learner", words: "What?" },
  ] }, { evidence: evidence("tutor", "Count the rows"), attention: "up" });
  a.record({ index: 8, role: "learner", action: "finish" });
  assert.throws(() => a.record(turn(8, "Again")));
  assert.throws(() => a.record({ role: "tutor", index: 9 }));
  assert.deepEqual(a.prompt().state, before);
  assert.deepEqual(a.snapshot().trajectory.map(t => t.status), ["unsupported", "unsupported", "unsupported", "unreported"]);
});

test("tutor exposure can become a memory without overwriting a learner belief", () => {
  const a = start();
  const transcript = [{ role: "tutor", words: "Count the rows" }];
  a.record({ index: 2, role: "learner", action: "wait", transcript }, {
    evidence: evidence("tutor", "Count the rows"), knowledge: "I understand now",
    misconception: "resolved", goal: "finish", memory: "Asked to count rows",
  });
  const { current, initial, trajectory } = a.snapshot();
  assert.equal(trajectory[0].status, "partial");
  assert.deepEqual(current, { ...initial, memory: [{ index: 2, source: "tutor", note: "Asked to count rows" }] });
});

test("attention constrains working memory, changes are bounded and extra inputs rejected", () => {
  const a = start();
  for (let i = 1; i <= 10; i++) {
    a.record(turn(i, "Counting row " + i), {
      evidence: evidence("learner", "Counting row " + i), confidence: "up", attention: "down", memory: "row " + i,
    });
  }
  const { state } = a.prompt();
  assert.equal(state.attention, 1);
  assert.equal(state.confidence, 5);
  assert.deepEqual(state.memory.map(m => m.note), ["row 10"]);
  const ref = evidence("learner", "counting");
  for (const bad of [{}, { evidence: ref }, { evidence: ref, confidence: 99 }, { evidence: ref, memory: "x".repeat(241) },
    { evidence: ref, memory: "rows", score: 1 }]) assert.equal(learnerObservation.safeParse(bad).success, false);
});
