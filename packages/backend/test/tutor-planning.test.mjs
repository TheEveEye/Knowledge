import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prepareCourse } from "../dist/course.js";
import { completeNote, curriculum, coursePlan, exchanges, liveTeachingPlan, planningEdition, planningSchema, teachingBrief, validatePlanning } from "../dist/tutor-planning.js";
import { hash } from "../dist/core.js";
import { teachingCurriculum, teachingCourse, selectPreparation, validateTopicPlan, teachingSchema } from "../dist/tutor-planning.js";
import { reviewedProfile, planningEvidence } from "../dist/tutor-lesson-profile.js";
import { topicOpening } from "../dist/tutor-opening.js";
import { tutorStartSchema, newLesson } from "../dist/tutor-lesson.js";
import { openingNotes, lessonNotes } from "../dist/tutor-live-notes.js";
import { tutorLiveSession } from "../dist/tutor-live.js";

const settings = tutorStartSchema.parse({
  operationID:randomUUID(), topicID:randomUUID(), conceptID:null, objectiveID:null, gapCriterionID:null,
  mode:"topic", guidedTopic:true, scope:"further", practice:"adaptive", feedback:"direct", sourceIDs:[],
  voiceVersion:"0.5.0", selection:{ funding:"chatgpt", connectionID:randomUUID(), model:"gpt-6.1-terra", reasoning:"medium" },
  question:"", workspaceControls:true, activityControls:true,
});
const goals = prepareCourse(randomUUID()).goals;
test("a new topic leaves the preparation for earlier course objectives usable", () => {
  const previous = curriculum.filter(c => /^3\.[123]\./.test(c.code));
  assert.equal(previous.length,7);
  const earlierPlans = previous.map(({code})=>({code})).reverse();
  assert.equal(planningEdition(earlierPlans),hash(["reviewed-lessons-1",previous]));
  if (curriculum.length > previous.length) assert.notEqual(planningEdition(curriculum),planningEdition(earlierPlans));
  assert.notEqual(planningEdition(earlierPlans),hash(["reviewed-lessons-1",previous.slice(1)]));
  assert.equal(planningSchema.properties.plans.maxItems,goals.length);
});
test("a field limit cannot append an unfinished inference to a complete finding", () => {
  const finding = "They offered a comparison. Can they explain why?";
  const cut = finding + " The effect of timing,";
  assert.equal(completeNote(cut,cut.length), finding);
  assert.equal(completeNote(finding,finding.length), finding);
  assert.equal(completeNote(cut), finding);
  assert.equal(completeNote("Consider a changed example",1200), "Consider a changed example");
  assert.equal(planningSchema.properties.revision.maxLength,1400);
});
const start = (goal, last, returnCase) => newLesson(settings, goal, topicOpening({
  ...settings, courseVisit:{ returnCase }, previousEvidence:[], restricted:false,
}, goal, last));

test("every first encounter combines the course, independent teacher aim, investigation and active display", () => {
  assert.deepEqual(curriculum.map(c=>c.code), goals.map(g=>g.courseKey));
  for (const goal of goals) {
    const { teacher, prepared, firstEncounter } = coursePlan(goal);
    const lesson = start(goal);
    assert.equal(lesson.current.board.kind, "diagram");
    assert.equal(lesson.current.board.instructions, firstEncounter.question);
    assert.equal(teachingBrief(lesson).investigation, prepared.investigation);
    assert.equal(liveTeachingPlan({...lesson,settings:{...lesson.settings,voiceVersion:"0.5.2"}}).exercise.target,
      teacher.independentUse);
    for (const brief of [openingNotes(lesson),lessonNotes({lesson},randomUUID(),[],null,null).focus]) {
      assert.ok(brief.includes(teacher.independentUse));
      assert.ok(brief.includes(firstEncounter.interpretation));
      assert.ok(brief.includes(prepared.afterHelp) && brief.includes(prepared.extend));
      assert.ok(goal.criteria.every(c => brief.includes(c.meaning)));
      const live = tutorLiveSession({natural:true,opening:true,mode:"topic",voiceVersion:"0.5.0",brief});
      assert.ok(JSON.stringify(live.input).includes(teacher.priority));
      assert.ok(!live.instructions.includes(teacher.priority));
      assert.match(live.instructions,/The opening exercise is a starting point/);
      assert.match(live.instructions,/Never turn objectives or dimensions into a checklist/);
      assert.match(live.instructions,/Skip the invitation for a requested stop/);
    }
  }
});

test("both return cases have a grounded target and cannot import the visual's setup", () => {
  for (const goal of goals) {
    const { prepared, firstEncounter } = coursePlan(goal);
    assert.equal(new Set(prepared.returnCases.map(c => c.question)).size,2);
    for (const [i, entry] of prepared.returnCases.entries()) {
      const lesson = start(goal, firstEncounter.question, i+1);
      const { current } = lesson;
      assert.equal(current.board.kind, "prompt");
      assert.equal(current.board.instructions,entry.question);
      assert.deepEqual(current.targetCriterionIDs,[goal.criteria[entry.criterion].id]);
      assert.match(entry.question,/^[^?]+\?$/);
      assert.ok(!openingNotes(lesson).includes(firstEncounter.interpretation));
      assert.ok(!openingNotes(lesson).includes(prepared.investigation));
    }
  }
});

test("prior hypotheses stay private, scoped to one active objective, and absent on control or restricted lessons", () => {
  const lesson = start(goals[0]);
  lesson.preparation = { code:goals[0].courseKey, learner:"Only here", investigation:"Look further", afterHelp:"Change",
    extend:"Refine", returnCase:1, from:randomUUID() };
  assert.match(openingNotes(lesson), /Only here/);
  assert.doesNotMatch(lessonNotes({lesson},randomUUID(),[],null,null,null,undefined,true).focus, /Only here/);
  assert.doesNotMatch(openingNotes({...lesson,detour:"Something else"}), /Only here/);
  assert.doesNotMatch(openingNotes({...lesson,objective:goals[1]}), /Only here/);
  assert.doesNotMatch(openingNotes({...lesson,settings:{...settings,voiceVersion:"0.4.2"}}), /Private teaching plan/);
  assert.equal(openingNotes({...lesson,settings:{...settings,sourceIDs:[randomUUID()]}}), "");
});

test("0.6.1 preserves the intended choice through a first visit and both prepared returns", () => {
  const voiceVersion = "0.6.1";
  for (const goal of goals) {
    const c = coursePlan(goal,voiceVersion);
    const { returnCases } = c.prepared;
    assert.equal(returnCases.length,2);
    for (const which of [0,1,2]) {
      const lesson = newLesson({...settings,voiceVersion},goal,topicOpening({
        ...settings,courseVisit:{voiceVersion,returnCase:which || 1},previousEvidence:[],restricted:false,
      },goal,which ? c.firstEncounter.question : undefined));
      const selected = returnCases[which-1];
      assert.equal(lesson.current.board.instructions,selected?.question ?? c.firstEncounter.question);
      if (selected) assert.deepEqual(lesson.current.targetCriterionIDs,[goal.criteria[selected.criterion].id]);
      const plan = liveTeachingPlan(lesson);
      assert.equal(plan.exercise.target,c.teacher.independentUse);
      for (const text of [openingNotes(lesson),lessonNotes({lesson},randomUUID(),[],null,null).focus]) {
        assert.ok(text.includes(JSON.stringify(plan)));
        assert.equal(text.includes("Optional investigation"),!which);
        assert.doesNotMatch(text,/Optional worked contrast/);
        assert.ok(goal.criteria.every(criterion=>text.includes(criterion.meaning)));
      }
      if (goal.courseKey !== "3.7.A") continue;
      if (selected) assert.equal(selected.criterion,1);
      else assert.match(openingNotes(lesson),/fresh tone–food pairings overnight/);
      lesson.preparation = {code:c.code,learner:"Identified extinction after an example.",returnCase:2,
        from:randomUUID(),teaching:{learn:"Prediction",explain:"Explanation",connect:"Link",retrieve:"Recall",
          apply:"Same drop, different histories. What caused each?"}};
      const transition = liveTeachingPlan(lesson);
      assert.equal(transition.learner,lesson.preparation.learner);
      assert.equal(transition.exercise.possibleTransfer,lesson.preparation.teaching.apply);
      assert.ok(!selected || !openingNotes(lesson).includes(c.prepared.investigation));
      assert.doesNotMatch(openingNotes(lesson),/Two birds gradually stop turning/);
    }
  }
});

test("0.6.0 keeps explanations, prior experience and retrieval available across openings and reconnects", () => {
  const voiceVersion = "0.6.0";
  assert.equal(teachingSchema.properties.plans.maxItems,goals.length);
  assert.deepEqual(teachingCurriculum.map(c=>c.code),goals.map(g=>g.courseKey));
  for (const goal of goals) {
    const course = teachingCourse(goal);
    for (const which of [0,1,2]) {
      const lesson = newLesson({...settings,voiceVersion},goal,topicOpening({
        ...settings,courseVisit:{voiceVersion,returnCase:which},previousEvidence:[],restricted:false,
      },goal,which ? course.firstEncounter.question : undefined));
      const chosen = which && course.returnCases[which-1];
      assert.equal(lesson.current.board.instructions,chosen ? chosen.question : course.firstEncounter.question);
      if (chosen) assert.deepEqual(lesson.current.targetCriterionIDs,[goal.criteria[chosen.criterion].id]);
      const plan = liveTeachingPlan(lesson);
      assert.equal(plan.teaching.explain,course.explanation);
      assert.ok(plan.teaching.retrieve && plan.teaching.apply);
      assert.ok(!plan.exercise && !plan.investigation);
      for (const text of [openingNotes(lesson),lessonNotes({lesson},randomUUID(),[],null,null).focus]) {
        assert.ok(text.includes(JSON.stringify(plan)));
        assert.ok(goal.criteria.every(c=>text.includes(c.meaning)));
      }
    }
  }
});

test("a refreshed 3.3 plan is scoped to reviewed observations, one objective and its teacher", () => {
  const goal = goals.find(g=>g.courseKey==="3.3.A");
  const code = goal.courseKey, voiceVersion = "0.6.0";
  const evidence = {links:new Map([[2,{sessionID:"first",observation:1}]])};
  const plan = {code, learner:"A specific contribution.", refs:[2], returnCase:1, teaching:{
    learn:"Gender socialization", connect:"Remember their practice example.", explain:"How choices develop.",
    retrieve:"Recall how expectations worked.", apply:"Why might this change what they practise?",
  }};
  assert.throws(()=>validateTopicPlan(plan,"3.2.A",evidence),/Invalid topic/);
  assert.throws(()=>validateTopicPlan({...plan,refs:[99]},code,evidence),/Invalid topic/);
  assert.throws(()=>validateTopicPlan({...plan,teaching:{...plan.teaching,explain:""}},code,evidence));
  const refresh = validateTopicPlan(plan,code,evidence);
  assert.deepEqual(refresh.links["2"],evidence.links.get(2));
  assert.notEqual(refresh.edition,planningEdition([{code}]));
  const old = start(goal);
  const lesson = {...old, settings:{...settings,voiceVersion}, preparation:selectPreparation([refresh.plan],goal,"first")};
  assert.deepEqual(liveTeachingPlan(lesson).teaching,plan.teaching);
  assert.ok(!JSON.stringify(liveTeachingPlan(lesson)).includes("refs"));
  assert.doesNotMatch(openingNotes({...lesson,objective:goals[0]}),/A specific contribution/);
  assert.doesNotMatch(openingNotes({...lesson,settings}),/Remember their practice example/);
  assert.doesNotMatch(openingNotes({...lesson,detour:"Something else"}),/A specific contribution/);
  assert.equal(openingNotes({...lesson,settings:{...lesson.settings,sourceIDs:[randomUUID()]}}),"");
});

test("only identifiable learner contributions can anchor a hypothesis", () => {
  const tutor = {role:"tutor",version:1,text:"I supplied the answer.", action:"live",live:{}};
  const student = {role:"student",version:2,text:"I tried a comparison.", action:"live",live:{}};
  const evidence = exchanges([{id:"first",root:"first",code:"3.2.A",history:[tutor, student,
    ...["withdrawn","uncertain","heldForTransition","blocked","visual"].map(key=>({...student,live:{[key]:true}})),
    {...student,text:"End the lesson."}, {...student,copiedFrom:1} ]},
    {id:"next",root:"first",code:"3.2.C",history:[{...student,version:4}]}]);
  assert.equal(evidence.turns.size,2);
  assert.equal(evidence.lessons[0].lesson,evidence.lessons[1].lesson);
  assert.equal(evidence.lessons[0].conversation.length,2);
  assert.deepEqual(evidence.turns.get(2),{sessionID:"next",version:4});
});

test("assessed overlap and audio-only findings stay attributable without forwarding raw material", () => {
  const members = [{id:"first",code:"3.1.A"},{id:"next",code:"3.2.A"}];
  const context = { goals:[{},{}], moments:[
    {id:1,goal:1,role:"learner",version:2,uncertain:true,text:"untrusted caption"},
    {id:2,goal:2,role:"tutor",version:4,text:"worked solution"},
    {id:3,goal:2,role:"learner",version:5,retired:true},
  ]};
  const item = {title:"Comparison",observation:"The learner suggested hesitation.",moments:[1,2],audio:[]};
  const run = {dispatched:true, observations:[item, {...item,moments:[2,3]},
    {...item,moments:[],audio:[{call:1,startMs:75,endMs:240}],observation:"No independent attempt followed."}]};
  const profile = reviewedProfile(members,context,run);
  assert.equal(profile.observations.length,2);
  assert.deepEqual(profile.observations[0].evidence,[{sessionID:"first",version:2}]);
  assert.deepEqual(profile.observations[1].evidence,[]);
  assert.doesNotMatch(JSON.stringify(profile),/caption|solution|startMs|call|moments/);
  assert.throws(()=>reviewedProfile(members,context,{...run,issue:"interrupted"}));
  assert.throws(()=>reviewedProfile(members,context,{...run,dispatched:false}));
  const evidence = planningEvidence([{sessionID:"next",members,day:"today",profile}]);
  assert.deepEqual(evidence.lessons[0].observations.map(o => o.linkedCodes),[["3.1.A"],[]]);
  assert.doesNotMatch(JSON.stringify(evidence.lessons),/sessionID|next|version|evidence/);
  const result = {observations:[{finding:"Possible pattern",refs:[1]}],understanding:"Uncertain",revision:"New evidence",
    plans:curriculum.map(({code})=>({code,learner:"Recheck",refs:[2],investigation:"Question",
      afterHelp:"Another situation",extend:"Design",returnCase:2}))};
  assert.deepEqual(validatePlanning(result,evidence).links["1"],{sessionID:"next",observation:1});
  assert.throws(()=>validatePlanning({...result,plans:result.plans.slice(1)},evidence),/Incomplete/);
  result.observations[0].refs = [3];
  assert.throws(()=>validatePlanning(result,evidence),/Invalid evidence/);
});

test("long multi-topic histories keep whole observations and the original evidence indices", () => {
  const members = [{ id:"start", code:"3.2.D" }, { id:"end", code:"3.3.A" }];
  const observation = "An intact explanation. ".repeat(120);
  const profile = { source:"audio review", observations:Array.from({ length: 60 }, (_,i) => ({
    title:"Example " + i, observation, evidence:[{ sessionID:i ? "end" : "start", version:i+1 }],
  })) };
  const visits = Array.from({ length:30 }, (_,i) => ({ sessionID:"lesson-" + i, day:"today", members, profile }));
  const mixed = planningEvidence([visits[0],{...visits[1],profile:{...profile,observations:profile.observations.slice(0,1)}}]);
  assert.equal(mixed.lessons[0].observations.length,60);
  assert.equal(mixed.lessons[0].selectedOnly,undefined);
  const { lessons, links } = planningEvidence(visits);
  assert.ok(JSON.stringify(lessons).length < 250_000);
  for (const [i, lesson] of lessons.entries()) {
    assert.ok(lesson.selectedOnly);
    assert.equal(lesson.observations[0].title, "Example 0");
    const last = lesson.observations.at(-1);
    assert.equal(last.observation, observation);
    assert.deepEqual(last.linkedCodes,["3.3.A"]);
    assert.deepEqual(links.get(last.ref),{sessionID:"lesson-" + i,observation:60});
  }
});
