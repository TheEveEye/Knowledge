import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { advanceLesson, newLesson } from "../dist/tutor-lesson.js";
import { teach } from "../dist/tutor-teaching.js";
import * as openings from "../dist/tutor-opening.js";
import { controlText, sessionArc } from "../dist/tutor-session-arc.js";
import { TutorService } from "../dist/tutor.js";

const goal = (title, meaning, quote) => ({
  id: "goal", version: "edition", conceptID: randomUUID(), title, teachingIntent: title,
  criteria: [{ id: "criterion", meaning, evidence: [{ sourceID: "notes", segmentID: "one", quote }] }],
});
const topic = (objective, material, restricted = false) => openings.topicOpening({
  previousEvidence: [], practice: "adaptive", scope: "required", restricted, activityControls: true,
}, objective, undefined, undefined, "", [], [], material, true);
const noCase = goal("Choose a sampling strategy", "Select an approach that fits the question.",
  "A count at a single site gives information about that location.");

test("a missing first task offers a concrete next action without asking for an unspecified main idea or awarding credit", () => {
  const reply = topic(noCase);
  assert.match(reply.text, /example/);
  assert.doesNotMatch(reply.text, /main idea|sampling strategy|location/);
  assert.deepEqual(reply.targetCriterionIDs, []);
  assert.deepEqual(reply.assessments, []);
  assert.deepEqual(reply.citations, []);
  const settings = { mode: "topic", question: "", sourceIDs: [], selection: { funding: "api", model: "test" } };
  const lesson = newLesson(settings, noCase, reply);
  const preview = (value, outdated = false) =>
    sessionArc(value, [], { version: 1, finished: false, outdated, finalGoal: true }).preview;
  assert.equal(openings.offerFirstCase(lesson), true);
  assert.equal(preview(lesson), undefined);
  lesson.material = { outcome: "Decide how to sample a changing population." };
  assert.equal(preview(lesson), lesson.material.outcome);
  assert.equal(preview(lesson, true), undefined);
  assert.equal(preview({ ...lesson, settings: { ...settings, sourceIDs: ["notes"] } }), undefined);
  for (const change of [
    { current: { ...lesson.current, draft: "I think" } }, { detour: "another" }, { suspended: lesson.current },
    { suggestion: {} }, { history: [...lesson.history, ...lesson.history] }, { pendingGoal: null },
    { settings: { ...settings, reading: { id: "one" } } }, { settings: { ...settings, mode: "problem" } },
    { current: { ...lesson.current, wrapped: true } }, { lastLiveVersion: 2 }, { spokenOpening: {} },
  ]) assert.equal(openings.offerFirstCase({ ...lesson, ...change }), false);
  const concrete = { ...noCase, openingActivity: { kind: "prompt", labels: [], points: [], criterionIndices: [0],
    prompt: "You can count trees on only two streets. How would you select streets to represent the city?" } };
  const ready = topic(concrete);
  assert.equal(ready.text, concrete.openingActivity.prompt);
  assert.deepEqual(ready.targetCriterionIDs, ["criterion"]);
  assert.equal(openings.offerFirstCase(newLesson(settings, concrete, ready)), false);
});

test("asking for status keeps the unattempted case choice, including after an explicit change of goal", () => {
  const settings = { mode: "topic", question: "", sourceIDs: [], selection: { funding: "api", model: "test" } };
  const reply = topic(noCase);
  const lesson = newLesson(settings, noCase, reply);
  lesson.liveRoot = randomUUID();
  lesson.material = { outcome: "Choose an approach to count migrating birds." };
  assert.equal(openings.offerFirstCase(lesson), true);
  const text = controlText(lesson, "status", [], true, lesson.current.prompt.text);
  assert.match(text, /migrating birds/);
  assert.doesNotMatch(text, /last part/i);
  const turn = { expectedVersion:1, action:"ask", message:"Where are we?", draft:"",
    boardID:lesson.current.board.id, work:lesson.current.work };
  const { next, observations } = advanceLesson(lesson, turn, { ...reply, board:null, text }, false, undefined, "status");
  assert.deepEqual(observations,[]);
  assert.equal(openings.offerFirstCase(next),true);
  assert.equal(openings.offerFirstCase({ ...next, history:[...next.history,{action:"live",role:"tutor",text:"A new task."}] }), false);
});

test("automatic handoff reserves an exercise only, and the itinerary cannot name the answer to an earlier exercise", async () => {
  const settings = { mode: "topic", question: "", sourceIDs: [], selection: { funding: "api", model: "test" } };
  const common = { dimension:"application", conceptIDs:[], prerequisiteConceptIDs:[], materialIDs:[] };
  const initial = { ...common, ...goal("Identify a source of bias","Recognize convenience sampling.","Selection depends on who is nearby."),
    id:"start", openingActivity:{kind:"prompt", labels:[], points:[],criterionIndices:[0],
      prompt:"A student interviews only nearby friends. What sampling method is this?"} };
  const lesson = newLesson(settings,initial,topic(initial));
  const next = { ...common,...noCase,criteria:noCase.criteria.map(c=>({ ...c,
    evidence:c.evidence.map(e=>({ ...e, segmentID:"other" })) })) };
  const outline = [{ id:next.id,version:next.version }];
  lesson.guide = { title:"Survey design",steps:1,startTopic:"Survey bias",visitedConceptIDs:[initial.conceptID],
    earlierPrompts:[],seenPassages:[],outline };
  const db = {select:()=>({from:()=>({where:()=>[{ id:next.conceptID, name:"Convenience sampling" }]})})};
  const service = new TutorService(db,{});
  service.shortlist = async () => ({ data:{objectives:[next]},history:[] });
  service.initialExercise = async () => ({reply:topic(next)});
  await service.planNext(db,"learner","subject",lesson);
  assert.equal(lesson.guidedNext,undefined);
  assert.deepEqual(lesson.guide.outline,[]);
  lesson.guide.outline = outline;
  const concrete = { ...next, openingActivity:{...initial.openingActivity,prompt:"You can interview three classes. How would you select them?"} };
  service.initialExercise = async () => ({reply:topic(concrete)});
  await service.planNext(db,"learner","subject",lesson);
  assert.equal(lesson.guidedNext.guidedPrompt,concrete.openingActivity.prompt);
  lesson.guidedNext.outlook = [{ topic:"Private answer" }];
  lesson.material = { outcome:"Identify a source of bias in a survey." };
  const preview = sessionArc(lesson,[],{version:1,finished:false,outdated:false,finalGoal:false}).preview;
  assert.match(preview,/source of bias/i);
  const status = controlText(lesson,"status",[],false,lesson.current.prompt.text);
  assert.match(status,/1 of 2/);
  assert.doesNotMatch(preview + status,/convenience sampling|private answer/i);
});

test("a capability is not a checked activity or a license to echo its solution", () => {
  for (const [title, meaning, avoid, invite] of [
    ["La respuesta es lunes porque viene después del domingo", "Justificar la elección del día según el orden de la semana.", /lunes/i, /ejemplo/],
    ["Il faut choisir la première option", "Relier le choix d’un temps à la fonction d’un passage dans le récit.", /première option/, /exemple/],
    ["Use a table because the graph hides the total", "Select a representation for the data.", /table|hides/, /example/],
  ]) for (const restricted of [true,false]) {
    const reply = topic(goal(title, meaning, meaning), undefined, restricted);
    assert.doesNotMatch(reply.text, avoid);
    assert.match(reply.text, invite);
    assert.deepEqual(reply.targetCriterionIDs, []);
  }
});

test("only unattempted graded voice orientations ask for an example in place of a placeholder", () => {
  const context = { natural: true, mode: "topic", language: "en", voiceVersion: "0.2.3",
    opening: true, firstCase: true, board: { kind: "prompt", instructions: "COURSE WORDING" } };
  const instruction = changes => tutorLiveSession({ ...context, ...changes }).input
    .filter(x => x.role === "developer").map(x => x.content[0].text).join(" ");
  assert.match(instruction(), /short.*case/);
  assert.doesNotMatch(instruction(), /COURSE WORDING/);
  const resume = instruction({ opening:false, resuming:true });
  assert.match(resume,/hypothetical case/);
  assert.doesNotMatch(resume,/Greet them/);
  assert.match(instruction({ opening:false, resuming:true, firstCase:false }),/unfinished exchange/);
  for (const change of [{ firstCase: false }, { opening: false, resuming: false }, { mode: "problem" },
    { readingLesson: true, readingOpening: "question" }]) assert.doesNotMatch(instruction(change), /short.*case/);
});

async function requestProblem(task, conflict = false) {
  const settings = { mode: "topic", question: "", sourceIDs: [], selection: { funding: "api", model: "test" } };
  const lesson = newLesson(settings, noCase, topic(noCase));
  const { board, work } = lesson.current;
  const context = { objectives: [{ ...noCase, demonstrationForms: ["verbal"] }],
    mode: "topic", question: "", message: "", action: "next", scope: "further", feedback: "direct", practice: "adaptive",
    restricted: false, activityControls: true, workspaceControls: true, board, work, detour: null, targetCriterionIDs: [],
    currentPrompt: board.instructions, history: lesson.history, assistedCriterionIDs: [], previousEvidence: [] };
  const calls = [];
  const ai = { respond: async (owner, selection, kind, instructions, messages, schema) => {
    calls.push({ kind, schema });
    const body = { targetIndices: [0], boardEvidenceIndices: [], partialBoardIndices: [], pointer: null,
      board: { kind: "prompt" }, caseKind: "practice", text: task, helpedIndices: [], citationIndices: [0], supplemental: true };
    if (conflict && calls.length === 1) Object.assign(body.board, { instructions: "A conflicting version.", title: "Hidden details" });
    return { text: JSON.stringify(body) };
  } };
  const reply = await teach(ai, randomUUID(), settings.selection, context, new AbortController().signal);
  assert.equal(calls.length, conflict ? 2 : 1);
  assert.equal(calls[0].kind, "tutor_turn");
  assert.equal(reply.text, task);
  assert.equal(reply.board.instructions, task);
  assert.deepEqual(reply.targetCriterionIDs, ["criterion"]);
  const turn = { expectedVersion: 1, action: "next", message: "", draft: "", boardID: board.id, work };
  const { next, observations } = advanceLesson(lesson, turn, reply);
  assert.equal(next.current.prompt.version, 2);
  assert.equal(next.history.at(-1).text, task);
  assert.equal(next.current.prompt.text, task);
  assert.equal(next.current.board.instructions, task);
  assert.deepEqual(observations, []);
  assert.equal(openings.offerFirstCase(next), false);
}

test("a requested verbal problem has one complete wording in the model schema, board and conversation", async () => {
  await requestProblem("Suppose you can visit three sites along a river. How would you choose sites to represent the entire river?", true);
});

test("a requested case may include a final direction to justify a choice or use a given", async () => {
  await requestProblem("Only three river sites fit your budget. Which sites would you sample? Explain how you chose them.");
  await requestProblem("How much time should you allow per site? Use a rate of 3.5 samples per hour.");
  for (const task of [
    "Which sample would you select? How does that change the mean?",
    "Does that make sense? Explain how you chose them.",
    "Which sample is closer? The first one is correct.",
    "Which sample is closer? Explain why. The first is closer.",
    "Which sample is closer? Now name three independent rivers.",
    "The best sample is upstream. What is the best sample? Explain your choice.",
  ]) await assert.rejects(requestProblem(task), error => error.code === "INVALID_AI_RESPONSE");
});
