import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prepareCourse, physicsCourseID } from "../dist/course.js";
import { newLesson, tutorStartSchema } from "../dist/tutor-lesson.js";
import { topicOpening } from "../dist/tutor-opening.js";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { courseIntroduction, coursePlan, liveTeachingPlan, plannerFor, selectPreparation, validatePlanning } from "../dist/tutor-planning.js";
import { advisesOnHandoff } from "../dist/tutor-version.js";

const psychology = prepareCourse(randomUUID()).goals;
const physics = prepareCourse(randomUUID(), [], physicsCourseID).goals;
const settings = tutorStartSchema.parse({
  operationID: randomUUID(), topicID: randomUUID(), conceptID: null, objectiveID: null, gapCriterionID: null,
  mode: "topic", guidedTopic: true, scope: "further", practice: "adaptive", feedback: "direct", sourceIDs: [],
  voiceVersion: "0.6.2", selection: { funding: "chatgpt", connectionID: randomUUID(), model: "gpt-6.1-terra", reasoning: "medium" },
  question: "", workspaceControls: true, activityControls: true,
});
function start(goal, previous, preparation, voiceVersion = "0.6.2") {
  const opening = topicOpening({ ...settings, courseVisit: {
    voiceVersion, returnCase: preparation?.returnCase, reviewed: preparation?.reviewed,
  }, previousEvidence: [], restricted: false }, goal, previous);
  return { ...newLesson({ ...settings, voiceVersion }, goal, opening), preparation, introducePrerequisite: true };
}

test("0.6.2 changes only the closing sentence of the ongoing 0.6.1 voice policy", () => {
  for (const opening of [true, false]) for (const illustrations of [true, false]) {
    const session = voiceVersion => tutorLiveSession({ voiceVersion, opening, natural: true, mode: "topic", guided: true,
      illustrations, workspaceControls: true, brief: "Topic test", introducePrerequisite: true, resuming: !opening });
    const old = session("0.6.1"), current = session("0.6.2");
    assert.match(current.instructions, /connect one thing they actually did to the wider topic/);
    assert.equal(current.instructions.replace(/\nOnly at a natural close,[^\n]*/, ""), old.instructions);
    if (opening) {
      assert.match(JSON.stringify(current.input), /Name the course topic/);
      assert.match(JSON.stringify(current.input), /one concrete starting fact/);
    } else assert.deepEqual(current.input, old.input);
  }
  for (const mode of ["problem", "question"]) {
    const session = voiceVersion => tutorLiveSession({ voiceVersion, natural: true, mode, opening: true });
    assert.deepEqual(session("0.6.2"), session("0.6.1"));
  }
  assert.equal(advisesOnHandoff("0.6.2"), true);
  const familiar = psychology.find(g => g.courseKey === "3.7.A");
  assert.deepEqual(liveTeachingPlan(start(familiar)), liveTeachingPlan(start(familiar, undefined, undefined, "0.6.1")));
});

test("a prepared plan for an untouched 3.8 starts with an action, a later visit can use the graph", () => {
  const goal = psychology.find(g => g.courseKey === "3.8.A");
  const plans = [{ code: goal.courseKey, refs: [1], returnCase: 1, learner: "Recent learner evidence",
    investigation: "Old arcade graph.", afterHelp: "A timed game.", extend: "Another timed game." }];
  const untouched = selectPreparation(plans, goal, "prior", new Set(["3.7.A"]));
  const first = start(goal, undefined, untouched);
  assert.equal(first.current.board.kind, "prompt");
  assert.match(first.current.board.instructions, /Pip/);
  assert.deepEqual(first.current.targetCriterionIDs, [goal.criteria[0].id]);
  assert.match(courseIntroduction(first).foundation, /operant conditioning/);
  assert.doesNotMatch(JSON.stringify(liveTeachingPlan(first)), /arcade|timed game|eight taps/);
  const previous = start(goal, undefined, undefined, "0.6.1");
  assert.equal(previous.current.board.kind, "diagram");
  assert.equal(courseIntroduction(previous), undefined);
  const reviewed = selectPreparation(plans, goal, "prior", new Set([goal.courseKey]));
  const later = start(goal, first.current.board.instructions, reviewed);
  assert.equal(later.current.board.kind, "diagram");
  assert.match(courseIntroduction(later).setup, /player/);
  assert.match(liveTeachingPlan(later).investigation, /eight taps/);
  const retry = start(goal, previous.current.board.instructions, reviewed);
  assert.match(retry.current.board.instructions, /replay the same night/);
  assert.match(courseIntroduction(retry).prior, /documented/);
  assert.equal(courseIntroduction(retry).foundation, undefined);
  assert.equal(liveTeachingPlan(retry).learner, plans[0].learner);
  const other = psychology.find(g => g.courseKey === "3.7.A");
  const retried = start(other, coursePlan(other).firstEncounter.question);
  assert.doesNotMatch(retried.current.board.instructions, /spontaneous recovery/i);
  assert.match(retried.current.board.instructions, /feeding log/);
});

test("both courses have scoped plans and opening facts, independently of a named learner", () => {
  for (const goals of [psychology, physics]) {
    const code = goals[0].courseKey;
    const { curriculum, schema, instructions } = plannerFor(code, "0.6.2");
    assert.deepEqual(curriculum.map(c => c.code), goals.map(g => g.courseKey));
    assert.deepEqual(schema.properties.plans.items.properties.code.enum, goals.map(g => g.courseKey));
    assert.match(instructions, /new idea/);
    if (goals === physics) {
      assert.doesNotMatch(instructions, /psycholog/i);
      assert.match(instructions, /AP Physics 2/);
    } else assert.doesNotMatch(instructions, /AP Physics/);
    for (const goal of goals) {
      const first = start(goal);
      assert.ok(courseIntroduction(first).foundation?.length > 15);
      assert.equal(courseIntroduction({ ...first, introducePrerequisite: false }).foundation, undefined);
      assert.equal(first.current.board.instructions, coursePlan(goal, "0.6.2").firstEncounter.question);
    }
    const result = { observations: [{ finding: "Reviewed work.", refs: [1] }], understanding: "Partial.", revision: "New.",
      plans: curriculum.map(c => ({ code: c.code, refs: [1], returnCase: 1, learner: "Check.", investigation: "Try.",
        afterHelp: "Vary.", extend: "Extend." })) };
    const evidence = { links: new Map([[1, { version: 1 }]]) };
    assert.equal(validatePlanning(result, evidence, "0.6.2", code).plans.length, goals.length);
    assert.throws(() => validatePlanning(result, evidence, "0.6.2", goals === physics ? "3.8.A" : "9.1.A"));
  }
});
