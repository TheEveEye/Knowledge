import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { authoredConnection, courseEntry, courseIDFor, courseObjectiveID, currentCourseGoal, prepareCourse } from "../dist/course.js";
import { hash } from "../dist/core.js";
import { describeWork, validateWork } from "../dist/tutor-board.js";
import { newLesson, tutorStartSchema } from "../dist/tutor-lesson.js";
import { topicOpening } from "../dist/tutor-opening.js";
import { openingNotes, lessonNotes } from "../dist/tutor-live-notes.js";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { voiceProtocol } from "../dist/tutor-version.js";

const initial = ["3.1.A", "3.1.B", "3.2.A", "3.2.B", "3.2.C", "3.2.D", "3.3.A"];
const additional = ["3.4.A", "3.5.A", "3.5.B", "3.6.A", "3.7.A", "3.8.A", "3.9.A", "3.9.B"];

for (const [course, title, unit, count, codes] of [
  ["ap-psychology", "AP Psychology", 3, 9, [...initial, ...additional]],
  ["ap-physics-2", "AP Physics 2", 9, 6, ["9.1.A", "9.1.B", "9.2.A", "9.3.A", "9.4.A", "9.4.B", "9.5.A", "9.5.B", "9.6.A"]],
]) test(title + " creates separate subjects with traceable objectives and no uploaded facts", () => {
  const subjectID = randomUUID();
  const { records, goals, passages, document } = prepareCourse(subjectID, [], course);
  const byID = new Map(records.map(r => [r.id, r]));
  assert.equal(prepareCourse(randomUUID(), [], course).records.some(r => byID.has(r.id)), false);
  assert.deepEqual(prepareCourse(subjectID, records).records, []);
  assert.ok(document.startsWith("# " + title + " · Knowledge course notes"));
  assert.ok(document.includes(title + " Course and Exam Description, Unit " + unit + "."));
  assert.equal(records.some(r => r.kind === "fact"), false);
  assert.deepEqual(goals.map(g => g.courseKey), codes);
  assert.equal(new Set(passages.map(p => p.id)).size,passages.length);
  const topics = records.filter(r => r.kind === "topic");
  assert.equal(topics.length,count + 1);
  assert.deepEqual(topics.slice(1).map(t => t.fields.sortOrder),Array.from({ length: count }, (_, i) => i));
  assert.ok(topics.slice(1).every(t => t.fields.parentID === topics[0].id && t.fields.courseID === course));
  const partial = prepareCourse(subjectID, topics.filter(t => t !== topics[1]));
  const missing = partial.records.filter(r => r.kind === "topic");
  assert.deepEqual(missing.map(t => t.fields), [topics[1].fields]);
  const concepts = records.filter(r => r.kind === "concept");
  assert.deepEqual(new Set(goals.flatMap(g => g.conceptIDs)), new Set(concepts.map(r => r.id)));
  for (const { fields } of records.filter(r => r.kind === "connection")) {
    assert.ok(authoredConnection(fields));
    assert.equal(fields.courseID, course);
    assert.equal(authoredConnection({...fields, courseID:undefined}), false);
    assert.ok(byID.has(fields.fromConceptID) && byID.has(fields.toConceptID));
  }
  for (const goal of goals) {
    const topic = topics.find(r => r.fields.name === courseEntry(goal).topic.topic);
    assert.equal(goal.id,courseObjectiveID(subjectID,goal.courseKey));
    assert.equal(courseIDFor(goal.courseKey),course);
    assert.equal(goal.id,hash([subjectID,course,goal.courseKey]));
    assert.ok(goal.criteria.every(c => c.evidence.length));
    const { spec } = courseEntry(goal);
    assert.equal(new Set(spec.concepts).size, spec.concepts.length);
    assert.ok(spec.criteria.every(c => c.support.every(key => spec.concepts.includes(key))),goal.courseKey);
    for (const conceptID of goal.conceptIDs) {
      assert.equal(records.find(r => r.kind === "placement" && r.fields.conceptID === conceptID).fields.topicID,topic.id);
    }
    for (const ref of goal.criteria.flatMap(c => c.evidence)) {
      assert.equal(passages.find(p => p.id === ref.segmentID).text, ref.quote);
      assert.ok(document.includes(ref.quote));
    }
    assert.ok(currentCourseGoal(goal,subjectID,byID));
    assert.equal(currentCourseGoal(goal,randomUUID(),byID),false);
    assert.equal(currentCourseGoal({...goal,title:"Changed"},subjectID,byID),false);
    const changed = structuredClone(byID);
    changed.get(goal.conceptIDs.at(-1)).fields.evidence = [];
    assert.equal(currentCourseGoal(goal,subjectID,changed),false);
  }
});

test("a physics publication cannot change a Psychology subject or relabel its evidence", () => {
  const subjectID = randomUUID();
  const psychology = prepareCourse(subjectID);
  const physics = prepareCourse(randomUUID(), [], "ap-physics-2");
  assert.throws(() => prepareCourse(subjectID, psychology.records, "ap-physics-2"), { code: "INVALID_COURSE" });
  assert.equal(courseIDFor("9.1.unpublished"), undefined);
  assert.equal(courseEntry({ courseKey: "9.1.unpublished" }), undefined);
  const psychologyNotes = new Set(psychology.passages.map(p => p.text));
  assert.ok(physics.passages.every(p => !psychologyNotes.has(p.text)));
  const other = new Map(physics.records.map(r => [r.id, r]));
  assert.equal(currentCourseGoal(psychology.goals[0], subjectID, other), false);
  for (const link of psychology.records.filter(r => r.kind === "connection")) {
    assert.equal(authoredConnection({ ...link.fields, courseID: "ap-physics-2" }), false);
  }
});

test("publishing missing topics reuses the unit and creates only the new source and objectives", () => {
  const subjectID = randomUUID();
  const original = prepareCourse(subjectID);
  const [unit,first,second,third] = original.records.filter(r => r.kind === "topic");
  const afterFirst = prepareCourse(subjectID,[unit,first]);
  assert.deepEqual(afterFirst.goals.map(g => g.courseKey),[...initial.slice(2),...additional]);
  const earlier = [unit,first,second,third];
  const addition = prepareCourse(subjectID,earlier);
  const addedTopics = addition.records.filter(r => r.kind === "topic");
  assert.deepEqual(addedTopics.map(t => t.fields.sortOrder),[3,4,5,6,7,8]);
  assert.ok(addedTopics.every(t => t.fields.parentID === unit.id));
  assert.notEqual(addition.sourceID,original.sourceID);
  assert.ok(addition.passages.every(p => /^3\.[4-9]\//.test(p.id)));
  assert.ok(earlier.slice(1).every(t => !addition.document.includes(t.fields.name)));
  assert.deepEqual(addition.goals.map(g => g.courseKey),additional);
  assert.ok(addition.goals.every(g => g.criteria.every(c => c.evidence.every(e => e.sourceID === addition.sourceID))));
  const repeat = prepareCourse(subjectID,[...earlier,...addition.records]);
  assert.deepEqual([repeat.records,repeat.passages,repeat.goals],[[],[],[]]);
});

test("the radio club reveal adds access counts without changing the original participants", () => {
  const goal = prepareCourse(randomUUID()).goals.find(g => g.courseKey === "3.3.A");
  const settings = { mode:"topic", scope:"further", practice:"adaptive", sourceIDs:[], voiceVersion:"0.5.1",
    selection:{ funding:"api",connectionID:null }, question:"", workspaceControls:true,activityControls:true };
  const lesson = newLesson(settings,goal,topicOpening({...settings,previousEvidence:[],restricted:false},goal));
  const {board,work} = lesson.current;
  const {spec} = courseEntry(goal);
  const ops = spec.visual.plan.operations;
  const items = Object.fromEntries(ops.filter(o=>o.object).map(o=>[o.object.id,o.object]));
  const width = id => items[id].xy[2]-items[id].xy[0];
  assert.deepEqual(describeWork(board,work).canvas.visibleLayers,[]);
  const reveal = describeWork(board,{...work,canvas:[1]}).canvas.visibleLayers;
  for (const [group,ran,invited] of [["girls",12,16],["boys",6,8]]) {
    for (const [column,n] of [["Ran",ran],["Invited",invited]]) {
      const bar = group + column;
      assert.equal(Number(items[bar+"Count"].label),n);
      assert.equal(width(bar)/width(group+"Scale"),n/20);
      assert.equal(reveal.includes(bar),column==="Invited");
      assert.equal(reveal.includes(bar+"Count"),column==="Invited");
    }
  }
  assert.ok(!JSON.stringify(board).includes("75%"));
  assert.ok(openingNotes(lesson).includes(spec.reference.boardInterpretation));
  assert.match(openingNotes(lesson), /Never request personal disclosures/);
});

test("prepared lessons open on interactive boards and carry private notes through Live handoffs", () => {
  for (const goal of prepareCourse(randomUUID()).goals) {
    const { spec } = courseEntry(goal);
    const settings = { mode:"topic", scope:"required", practice:"adaptive", sourceIDs:[], voiceVersion:"0.2.3",
      selection:{ funding:"api",connectionID:null }, question:"", workspaceControls:true,activityControls:true };
    const reply = topicOpening({...settings,previousEvidence:[],restricted:false},goal);
    assert.ok(reply.targetCriterionIDs.length && reply.citations.length);
    assert.equal(reply.board.kind,"diagram");
    assert.ok(!JSON.stringify(reply.board).includes(spec.visual.notes));
    const lesson = newLesson(settings,goal,reply);
    const {board,work} = lesson.current;
    assert.deepEqual(reply.targetCriterionIDs,spec.visualTargets.map(i => goal.criteria[i].id));
    assert.ok(reply.citations.every(c => c.sourceID === goal.criteria[0].evidence[0].sourceID));
    assert.deepEqual(work.canvas,[0]);
    const changed = {...work,canvas:[1]};
    validateWork(board,changed);
    assert.notDeepEqual(describeWork(board,work).canvas.visibleLayers,describeWork(board,changed).canvas.visibleLayers);
    const brief = openingNotes(lesson);
    const session = tutorLiveSession({natural:true,opening:true,shortOpening:true,voiceVersion:"0.2.3",
      brief,board:describeWork(board,work)});
    assert.ok(JSON.stringify(session.input).includes(spec.visual.data));
    assert.ok(lessonNotes({lesson},randomUUID(),[],null,null).focus.includes(spec.resource.example));
    lesson.settings.sourceIDs = [randomUUID()];
    assert.equal(openingNotes(lesson),"");
  }
});

test("Tutor 0.4.0 keeps the lesson purpose and whole concept map across course launches and reconnects", () => {
  for (const goal of prepareCourse(randomUUID()).goals) {
    const { spec, topic } = courseEntry(goal);
    const settings = { mode:"topic", scope:"further", practice:"adaptive", sourceIDs:[], voiceVersion:"0.4.0",
      selection:{ funding:"api",connectionID:null }, question:"", workspaceControls:true,activityControls:true };
    const reply = topicOpening({...settings,previousEvidence:[],restricted:false},goal);
    const lesson = newLesson(settings,goal,reply);
    const {board,work} = lesson.current;
    const full = lessonNotes({lesson},randomUUID(),[],null,null).focus;
    const task = JSON.parse(full.split("\n")[0].slice("Task notes ".length));
    assert.equal(task.lessonPurpose,spec.lessonPurpose);
    assert.deepEqual(task.concepts,topic.concepts.filter(c => spec.concepts.includes(c.id)).map(c => c.title));
    assert.ok(task.startingExercise && spec.lessonPurpose);
    for (const opening of [true,false]) {
      const session = tutorLiveSession({natural:true,opening,resuming:!opening,shortOpening:opening,
        voiceVersion:"0.4.0",mode:"topic",guided:true,brief:opening ? openingNotes(lesson) : full,board:describeWork(board,work)});
      assert.match(session.instructions,/Agreement alone leaves that open/);
      assert.match(session.instructions,/even without a prepared follow-up/);
      assert.ok(JSON.stringify(session.input).includes(spec.lessonPurpose));
      assert.ok(JSON.stringify(session.input).includes(spec.visual.data));
    }
    lesson.settings.voiceVersion = "0.2.3";
    assert.ok(!openingNotes(lesson).includes(spec.lessonPurpose));
  }
});

test("0.4.1 keeps every course lesson grounded without supplying a sequence of questions", () => {
  for (const goal of prepareCourse(randomUUID()).goals) {
    const { spec, topic } = courseEntry(goal);
    const settings = { mode:"topic", scope:"further", practice:"adaptive", sourceIDs:[], voiceVersion:"0.4.1",
      selection:{ funding:"api",connectionID:null }, question:"", workspaceControls:true,activityControls:true };
    const context = {...settings,previousEvidence:[],restricted:false};
    for (const repeat of [false,true]) {
      const reply = topicOpening(context, goal, repeat ? spec.visual.plan.description : undefined);
      const lesson = newLesson(settings,goal,reply);
      const {board,work} = lesson.current;
      assert.equal(board.kind,repeat ? "prompt" : "diagram");
      const full = lessonNotes({lesson},randomUUID(),[],null,null);
      assert.equal(full.record,"[]");
      assert.equal(full.transition,null);
      for (const brief of [openingNotes(lesson),full.focus]) {
        assert.ok(brief.includes(spec.lessonPurpose));
        assert.ok(brief.includes(spec.resource.example) && brief.includes(spec.resource.solution));
        assert.ok(brief.includes(spec.reference.situation) && brief.includes(spec.reference.variation));
        assert.equal(brief.includes(spec.visual.data),!repeat);
        assert.equal(brief.includes(spec.reference.boardInterpretation),!repeat);
        assert.doesNotMatch(brief,/^Skill \d+ |^(probe|transfer|solution) — |Follow up by asking|Ask how testing/m);
        for (const c of topic.concepts.filter(c => spec.concepts.includes(c.id))) {
          assert.equal(brief.split(c.description).length,2,"each original passage should appear once");
        }
        for (const link of topic.connections.filter(c => spec.concepts.includes(c.from))) {
          assert.ok(brief.includes(link.explanation));
        }
      }
      const session = tutorLiveSession({natural:true,opening:true,shortOpening:true,firstCase:repeat,
        mode:"topic",voiceVersion:settings.voiceVersion,brief:openingNotes(lesson),board:describeWork(board,work)});
      assert.ok(JSON.stringify(session.input).includes(spec.lessonPurpose));
      assert.match(session.instructions,/invite them to share an everyday activity or interest/);
      assert.ok(!session.instructions.includes(spec.lessonPurpose));
      assert.ok(!JSON.stringify(board).includes(spec.resource.solution));
      lesson.settings.voiceVersion = "0.4.0";
      assert.ok(openingNotes(lesson).includes(spec.resource.probe));
      lesson.settings.voiceVersion = "0.4.1";
      lesson.settings.sourceIDs = [randomUUID()];
      assert.equal(openingNotes(lesson),"");
      assert.equal(lessonNotes({lesson},randomUUID(),[],null,null).focus,"");
    }
  }
});

test("0.4.1 changes ordinary Topic teaching only, preserving the workspace and spoken closing", () => {
  const live = (voiceVersion, extra = {}) => tutorLiveSession({
    voiceVersion, natural:true, mode:"topic", guided:true, illustrations:true, sketchControls:true,
    language:"en", ...extra,
  }).instructions;
  assert.deepEqual(voiceProtocol("0.4.1"),{voiceVersion:"0.2.2",teacherVersion:"0.4.1"});
  const policy = live("0.4.1");
  assert.ok(policy.length < live("0.4.0").length);
  assert.match(policy,/replace a prepared question/);
  assert.match(policy,/explore why it fits/);
  assert.match(policy,/topic is sensitive, offer a fictional case/);
  assert.match(policy,/Never press for personal details/);
  assert.match(policy,/different context without the clue/);
  assert.doesNotMatch(live("0.4.0"),/invite them to share an everyday activity/);
  assert.match(policy,/continue teaching in words while the drawing is prepared/);
  assert.match(policy,/Skip the invitation for a requested stop/);
  for (const other of [{mode:"problem"},{mode:"gaps"},{readingLesson:true}]) {
    assert.equal(live("0.4.1",other), live("0.4.0",other));
  }
});

test("0.4.2 gives Live the current learning objectives on first and repeat openings, handoffs and reconnects", () => {
  const settings = tutorStartSchema.parse({
    operationID:randomUUID(), topicID:randomUUID(), conceptID:null, objectiveID:null, gapCriterionID:null,
    mode:"topic", guidedTopic:true, scope:"further", practice:"adaptive", feedback:"direct", sourceIDs:[],
    voiceVersion:"0.4.2", selection:{ funding:"api", connectionID:null, model:"gpt-6.1-terra", reasoning:"medium" },
    question:"", workspaceControls:true, activityControls:true,
  });
  assert.deepEqual(voiceProtocol(settings.voiceVersion), {voiceVersion:"0.2.2",teacherVersion:"0.4.2"});
  for (const goal of prepareCourse(randomUUID()).goals) {
    const { spec } = courseEntry(goal);
    for (const repeat of [false,true]) {
      const reply = topicOpening({...settings, previousEvidence:[], restricted:false}, goal,
        repeat ? spec.visual.plan.description : undefined);
      const lesson = newLesson(settings,goal,reply);
      const { board, work } = lesson.current;
      const full = lessonNotes({lesson},randomUUID(),[],null,null);
      assert.equal(board.kind,repeat ? "prompt" : "diagram");
      for (const opening of [true,false]) {
        const brief = opening ? openingNotes(lesson) : full.focus;
        const session = tutorLiveSession({natural:true,opening,shortOpening:opening,resuming:!opening,
          firstCase:repeat,mode:"topic",guided:true,voiceVersion:settings.voiceVersion,brief,board:describeWork(board,work)});
        const input = session.input.flatMap(m => m.content.map(c => c.text)).join("\n");
        const objectives = input.split("\n").filter(l => l.startsWith("Learning objectives "));
        assert.equal(objectives.length,1,goal.courseKey);
        assert.deepEqual(JSON.parse(objectives[0].slice("Learning objectives ".length)),
          Object.fromEntries(goal.criteria.map((c,i) => ["skill " + (i+1),c.meaning])));
        assert.ok(input.includes(spec.lessonPurpose) && input.includes(spec.resource.solution));
        assert.equal(input.includes(spec.reference.boardInterpretation),!repeat);
        assert.doesNotMatch(input,/^(probe|transfer) — /m);
        assert.match(session.instructions,/The opening exercise is a starting point/);
        for (const { meaning } of goal.criteria) {
          assert.ok(!session.instructions.includes(meaning) && !JSON.stringify(board).includes(meaning));
        }
      }
      lesson.settings = {...settings,sourceIDs:[randomUUID()]};
      assert.equal(openingNotes(lesson),"");
      assert.equal(lessonNotes({lesson},randomUUID(),[],null,null).focus,"");
    }
  }
});

test("0.4.2 retains 0.4.0 progression and 0.4.1 personalization with optional dimensions of understanding", () => {
  const live = (voiceVersion, extra = {}) => tutorLiveSession({
    voiceVersion, natural:true, mode:"topic", guided:true, illustrations:true, sketchControls:true,
    language:"en", ...extra,
  }).instructions;
  const policy = live("0.4.2");
  const progression = live("0.4.0").match(/Lead the lesson toward independent understanding[\s\S]*?or they want to stop\./)[0];
  assert.ok(policy.includes(progression));
  assert.match(policy,/Before inviting final questions, consider what remains uncertain/);
  assert.match(policy,/invite them to share an everyday activity or interest/);
  assert.match(policy,/Never press for personal details/);
  assert.match(policy,/consider what they worked out themselves and what you or the display supplied/i);
  for (const dimension of ["comprehension","explanation","application","analysis","evaluation","creation"]) {
    assert.ok(policy.includes(dimension + " ("));
  }
  assert.match(policy,/where useful, creation/);
  assert.match(policy,/Never turn objectives or dimensions into a checklist or a fixed sequence/);
  assert.match(policy,/continue teaching in words while the drawing is prepared/);
  assert.match(policy,/Skip the invitation for a requested stop/);
  for (const other of [{mode:"problem"},{mode:"gaps"},{readingLesson:true}]) {
    assert.equal(live("0.4.2",other), live("0.4.1",other));
  }
});
