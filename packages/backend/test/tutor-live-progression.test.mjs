import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hash } from "../dist/core.js";
import { prepareCourse } from "../dist/course.js";
import { newLesson, tutorStartSchema } from "../dist/tutor-lesson.js";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { lessonNotes, openingNotes } from "../dist/tutor-live-notes.js";
import { topicOpening } from "../dist/tutor-opening.js";
import { teachingNeed } from "../dist/tutor-live-focus.js";
import { adviserRequest, askAdviser, currentAdvice } from "../dist/tutor-live-adviser.js";
import { coursePlan, teachingBrief, liveTeachingPlan } from "../dist/tutor-planning.js";
import { sessionArc } from "../dist/tutor-session-arc.js";

const settings = tutorStartSchema.parse({
  operationID: randomUUID(), topicID: randomUUID(), conceptID: null, objectiveID: null, gapCriterionID: null,
  mode: "topic", guidedTopic: true, scope: "further", practice: "adaptive", feedback: "direct", sourceIDs: [],
  voiceVersion: "0.5.2", selection: { funding: "chatgpt", connectionID: randomUUID(), model: "gpt-6.1-terra", reasoning: "medium" },
  question: "", workspaceControls: true, activityControls: true,
});
const { goals } = prepareCourse(randomUUID());
const cliff = goals.find(goal => goal.courseKey === "3.2.B");
const sessionID = randomUUID(), streamID = randomUUID();
function start(goal = cliff, repeat = false) {
  const lesson = newLesson(settings, goal, topicOpening({
    ...settings, courseVisit: { returnCase: 1 }, previousEvidence: [], restricted: false,
  }, goal, repeat ? coursePlan(goal).firstEncounter.question : undefined));
  lesson.resources = { mode: "study", proof: hash(goal), aids: [], examples: [] };
  return lesson;
}
function say(lesson, role, text, flags = {}) {
  const version = lesson.history.at(-1).version + 1;
  lesson.lastLiveVersion = version;
  lesson.history.push({ role, text, version, action: "live", live: {
    streamID, phraseID: randomUUID(), revision: 1, promptVersion: 1, uncertain: false,
    startMs: version * 2000, endMs: version * 2000 + 1500, ...flags,
  } });
}
const notes = (lesson, closing = false) => lessonNotes({ lesson }, sessionID, [], null, null, undefined, undefined, closing);

test("0.5.2 shares the investigation and complete exercise from the opening on every course task", () => {
  for (const goal of goals) for (const repeat of [false, true]) {
    const lesson = start(goal, repeat);
    const plan = teachingBrief(lesson);
    const full = notes(lesson);
    assert.equal(full.record, "[]");
    assert.equal(liveTeachingPlan(lesson).exercise.possibleTransfer, plan.afterHelp);
    for (const brief of [openingNotes(lesson), full.focus]) {
      assert.ok(brief.includes(plan.teacher.independentUse));
      assert.ok(brief.includes(plan.investigation) && brief.includes(plan.extend));
      assert.ok(goal.criteria.every(c => brief.includes(c.meaning)));
      assert.ok(brief.includes(JSON.stringify(liveTeachingPlan(lesson))));
    }
    const without = { ...lesson, selection: { ...lesson.selection, funding:"api", connectionID:null } };
    assert.equal(openingNotes(without), openingNotes(lesson));
  }
});

test("asking for help never releases a private case or locks the next move in 0.5.2", () => {
  const lesson = start();
  lesson.guide = { topicID: settings.topicID };
  lesson.preparation = { code: cliff.courseKey, learner: "Explore this prediction.", investigation: "Compare accounts.",
    afterHelp: "Private changed case.", extend: "Try a stronger comparison.", returnCase: 1, from: randomUUID() };
  say(lesson, "tutor", "What pattern would separate the two accounts?");
  const plan = liveTeachingPlan(lesson);
  assert.equal(plan.exercise.possibleTransfer, lesson.preparation.afterHelp);
  for (const text of ["No clue.", "I'm stuck.", "I don't know.", "Could you explain that?", "Just give me a hint."]) {
    say(lesson, "student", text);
    assert.equal(teachingNeed(lesson), undefined, text);
    assert.equal(notes(lesson).record, "[]");
    assert.deepEqual(liveTeachingPlan(lesson), plan);
  }
  const previous = { ...lesson, settings: { ...lesson.settings, voiceVersion:"0.5.1" } };
  assert.ok(openingNotes(previous).includes(plan.exercise.possibleTransfer));
  assert.equal(notes(previous).record, "[]");
});

const captionInput = lesson => ({
  receiptToken: randomUUID(), boardID: lesson.current.board.id, streamID, promptVersion: 1,
  captions: [{role:"student", text:"I would compare two groups."}], recent: ["Use a fresh comparison."],
});

test("0.6.1 keeps a fresh investigation with Live even if the adviser passes", async () => {
  const lesson = start(goals.find(g => g.courseKey === "3.2.D"));
  const voiceVersion = "0.6.1";
  lesson.settings = {...lesson.settings,voiceVersion};
  lesson.preparation = { code:"3.2.D", learner:"They suggested hearing. The teacher supplied movement.",
    investigation:"What else could delay a step?", afterHelp:"How would you isolate foot movement in braking?",
    extend:"Could two dancers change in opposite directions?", returnCase:1, from:randomUUID() };
  const input = captionInput(lesson);
  assert.ok(currentAdvice(lesson,input));
  assert.ok(!currentAdvice(lesson,{...input,captions:[...input.captions,{role:"tutor",text:"Already speaking."}]}));
  const plan = liveTeachingPlan(lesson);
  assert.equal(plan.investigation,lesson.preparation.investigation);
  assert.equal(plan.exercise.possibleTransfer,lesson.preparation.afterHelp);
  assert.match(plan.exercise.whenTeaching,/invent that kind of move themselves/);
  for (const opening of [true,false]) {
    const brief = opening ? openingNotes(lesson) : notes(lesson).focus;
    const live = tutorLiveSession({natural:true,mode:"topic",language:"en",voiceVersion,opening,resuming:!opening,brief});
    assert.ok(brief.includes(JSON.stringify(plan)));
    assert.match(live.instructions,/same reply with one manageable decision/);
    assert.match(live.instructions,/invent it in a different situation/);
    assert.match(live.instructions,/Skip the invitation for a requested stop/);
    assert.doesNotMatch(live.instructions,/Reserve designing studies|foot movement/);
  }
  const ai = { async respond(owner,model,kind,instructions,messages) {
    assert.equal(kind,"tutor_live_adviser");
    assert.equal(model.reasoning,"low");
    assert.match(instructions,/Never direct the lesson/);
    assert.match(instructions,/ignore the fragment/);
    assert.match(instructions,/Leave the key choice and answer out/);
    assert.ok(messages[0].content.includes(JSON.stringify(plan)));
    return {text:"PASS"};
  }};
  assert.equal(await askAdviser(ai,randomUUID(),lesson,input,AbortSignal.timeout(1000),async()=>{}),null);
  assert.deepEqual(liveTeachingPlan(lesson),plan);
});

test("0.6.0 gives both teachers the same idea to explain and keeps the learner handoff", async () => {
  const lesson = start(goals.find(g=>g.courseKey==="3.3.A"));
  lesson.settings = {...lesson.settings,voiceVersion:"0.6.0"};
  const input = captionInput(lesson);
  assert.ok(currentAdvice(lesson,input));
  assert.ok(!currentAdvice(lesson,{...input,captions:[...input.captions,{role:"tutor",text:"A new reply."}]}));
  const plan = JSON.stringify(liveTeachingPlan(lesson));
  for (const opening of [true,false]) {
    const {instructions} = tutorLiveSession({natural:true,mode:"topic",language:"en",voiceVersion:"0.6.0",opening});
    assert.match(instructions,/Teach the subject/);
    assert.match(instructions,/from memory/);
    assert.match(instructions,/Reserve designing studies/);
    assert.match(instructions,/Never turn objectives or dimensions into a checklist/);
    assert.match(instructions,/Keep the closing invitation out of a reply giving help/);
    assert.match(instructions,/Skip the invitation for a requested stop/);
    assert.doesNotMatch(instructions,/possibleTransfer|supply a comparison/);
  }
  assert.ok(openingNotes(lesson).includes(plan));
  const ai = { async respond(owner,model,kind,instructions,messages) {
    assert.equal(kind,"tutor_live_adviser");
    assert.deepEqual(model,{funding:"chatgpt",connectionID:settings.selection.connectionID,model:"gpt-6.3-astra",reasoning:"low"});
    assert.ok(messages[0].content.includes(plan));
    assert.match(instructions,/already started replying/);
    assert.match(instructions,/explanation of the missing mechanism/);
    return {text:"PASS"};
  }};
  assert.equal(await askAdviser(ai,randomUUID(),lesson,input,AbortSignal.timeout(1000),async()=>{}),null);
});

test("0.5.3 preserves the teaching plan and advises only on a learner-ending snapshot", async () => {
  const prior = start(goals.find(g => g.courseKey === "3.3.A"), true);
  const lesson = { ...prior, settings: { ...prior.settings, voiceVersion:"0.5.3" } };
  const teacher = voiceVersion => tutorLiveSession({ natural:true, mode:"topic", language:"en", voiceVersion, guided:true });
  assert.equal(teacher("0.5.3").instructions, teacher("0.5.2").instructions);
  assert.deepEqual(liveTeachingPlan(lesson), liveTeachingPlan(prior));
  assert.equal(openingNotes(lesson), openingNotes(prior));
  assert.equal(notes(lesson).focus, notes(prior).focus);
  const input = captionInput(lesson);
  const reply = {...input, captions:[...input.captions,{role:"tutor",text:"A new reply."}]};
  assert.ok(currentAdvice(prior, reply));
  assert.ok(!currentAdvice(lesson, reply));
  const ai = { async respond(owner,model,kind,instructions,messages) {
    assert.equal(kind,"tutor_live_adviser");
    assert.deepEqual(model,{funding:"chatgpt",connectionID:settings.selection.connectionID,model:"gpt-6.3-astra",reasoning:"low"});
    assert.doesNotMatch(instructions,/Every 15 seconds/);
    assert.match(instructions,/already started replying/);
    assert.ok(messages[0].content.includes(JSON.stringify(liveTeachingPlan(lesson))));
    return {text:"Ask who else could have been invited."};
  }};
  assert.equal(await askAdviser(ai,randomUUID(),lesson,input,AbortSignal.timeout(1000),async()=>{}),
    "Ask who else could have been invited.");
});

test("advice is bounded and scoped to the current course task, stream and connection", () => {
  const lesson = start();
  const input = adviserRequest.parse(captionInput(lesson));
  assert.ok(currentAdvice(lesson, input));
  for (const patch of [{voiceVersion:"0.5.1"}, {sourceIDs:[randomUUID()]}, {mode:"problem"}]) {
    assert.ok(!currentAdvice({...lesson,settings:{...lesson.settings,...patch}},input));
  }
  assert.ok(!currentAdvice({...lesson,selection:{funding:"api",connectionID:null}},input));
  for (const patch of [{promptVersion:2}, {boardID:randomUUID()}]) assert.ok(!currentAdvice(lesson,{...input,...patch}));
  for (const patch of [{audio:"data"}, {captions:[]}, {captions:[{role:"system",text:"answer"}]},
    {captions:[...input.captions,{role:"tutor",text:"x".repeat(12000)}]}, {recent:Array(4).fill("a")}]) {
    assert.ok(!adviserRequest.safeParse({...input,...patch}).success);
  }
  say(lesson,"student","Maybe the texture?");
  assert.ok(currentAdvice(lesson,input));
  assert.ok(!currentAdvice(lesson,{...input,streamID:randomUUID()}));
  assert.ok(!currentAdvice({...lesson,spokenBoundary:{streamID, promptVersion:1, phraseIDs:[]}},input));
  lesson.history.at(-1).live.withdrawn = true;
  assert.ok(!currentAdvice(lesson,input));
});

test("the private adviser uses the same opening plan and ignores passes or duplicate advice", async () => {
  const lesson = start();
  const input = captionInput(lesson);
  const old = structuredClone(lesson);
  for (const text of ["PASS", " PASS. ", "", input.recent[0], "x".repeat(481), "Ask what would change."]) {
    const ai = { async respond(owner,model,kind,instructions,messages) {
      assert.equal(kind,"tutor_live_adviser");
      assert.deepEqual(model,{funding:"chatgpt",connectionID:settings.selection.connectionID,model:"gpt-6.3-astra",reasoning:"low"});
      assert.match(instructions,/No grade/);
      assert.ok(messages[0].content.includes(JSON.stringify(liveTeachingPlan(lesson))));
      assert.ok(messages[0].content.includes(input.recent[0]));
      return {text};
    }};
    assert.equal(await askAdviser(ai,randomUUID(),lesson,input,AbortSignal.timeout(1000),async()=>{}),
      text.startsWith("Ask") ? text : null);
  }
  assert.deepEqual(lesson,old);
});

test("0.5.2 equips Live before any updates and still permits an immediate requested stop", () => {
  const live = (voiceVersion, extra = {}) => tutorLiveSession({
    natural: true, mode: "topic", language: "en", voiceVersion, guided: true, ...extra,
  });
  for (const voiceVersion of ["0.5.1", "0.5.2", "0.5.3"]) for (const opening of [true, false]) {
    const { instructions } = live(voiceVersion, { opening, resuming: !opening });
    assert.match(instructions, /Accept a clear short answer/);
    assert.match(instructions, /what they expect to happen before judging/);
    assert.match(instructions, /same reply with one manageable decision/);
    assert.match(instructions, /Keep the closing invitation out of a reply giving help/);
    assert.match(instructions, /Skip the invitation for a requested stop/);
    assert.match(instructions, /Never turn objectives or dimensions into a checklist/);
  }
  for (const extra of [{ mode: "problem" }, { mode: "gaps" }, { readingLesson: true }]) {
    assert.equal(live("0.5.2", extra).instructions, live("0.5.0", extra).instructions);
  }
  const lesson = start();
  say(lesson, "student", "No clue.");
  for (const voiceVersion of ["0.4.2", "0.5.0"]) {
    const control = { ...lesson, settings: { ...settings, voiceVersion } };
    assert.equal(notes(control).record, "[]");
    assert.equal(openingNotes(control).includes(coursePlan(cliff).prepared.afterHelp), voiceVersion === "0.5.0");
    assert.doesNotMatch(live(voiceVersion).instructions, /same reply with one manageable decision/);
  }
  say(lesson, "student", "Stop the lesson.");
  assert.equal(notes(lesson).record, "[]");
  say(lesson, "tutor", "We'll stop here for today.");
  const arc = sessionArc(lesson, [], { version: lesson.lastLiveVersion, finished: false, outdated: false, finalGoal: true });
  assert.equal(arc.closeVersion, lesson.lastLiveVersion);
});
