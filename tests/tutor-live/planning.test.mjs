// Run with bash tests/tutor-live/local.sh --planning-test. Both AI transports
// are deterministic stubs. The course, session, handoff and worker are real.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { connectDatabase, CredentialVault, entities, LibraryService, TutorService,
  tutorAdviserSchema, tutorCatalogSchema, tutorRecordings, tutorLessonProfiles, tutorSessions, tutorStartSchema, tutorTurnSchema, user } from "@knowledge/backend";
import { tutorLiveSession } from "../../packages/backend/dist/tutor-live.js";
import { liveEventSchema } from "../../packages/backend/dist/tutor-live-history.js";
import { processPlanning, preparedVisit } from "../../packages/backend/dist/tutor-planning-worker.js";
import { curriculum as course, investigationCurriculum, orientedCurriculum, plannerFor, teachingCurriculum, validateTopicPlan } from "../../packages/backend/dist/tutor-planning.js";
import { recordingBinding } from "../../packages/backend/dist/tutor-recording-media.js";
import { profileBinding } from "../../packages/backend/dist/tutor-lesson-profile.js";
import { assertOffline } from "./offline.mjs";

process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const { db, pool } = connectDatabase();
const owner = randomUUID(), library = new LibraryService(db);
const selection = { funding:"chatgpt", connectionID: randomUUID(), model:"gpt-6.1-terra", reasoning:"medium" };
const signal = () => AbortSignal.timeout(10000);
let handshake, written = 0, requests = 0, lastEvidence, reviewedVisit, missing = false, changeDuringReview;
let adviceCalls = 0, adviceResponse;
const participation = "The learner asked who had an invitation before inferring interest from participation.";
const recovered = "The learner identified when a delay occurred but could not yet identify its cause.";
const teaching = {
  learn:"Understand the process.", connect:"Build on an earlier observation.",
  explain:"Encouragement can change how often someone practises.", retrieve:"How did that work?",
  apply:"If everyone can join next term, what could still be different?",
};
const ai = {
  vault: new CredentialVault(),
  async createTutorVoiceSession(id, _sdp, context) {
    assert.equal(id, owner);
    handshake = tutorLiveSession(context);
    return { sessionID:"fixture", contextBytes:1000, model:"fixture" };
  },
  async respond(id, model, kind, _instructions, input, schema, _signal, background, _delta, _tools, recheck) {
    await recheck();
    assert.equal(id, owner);
    if (kind === "tutor_live_adviser") {
      adviceCalls++;
      assert.deepEqual(model, { ...selection, model:"gpt-6.3-astra", reasoning:"low" });
      assert.equal(background, false);
      assert.match(input[0].content, /Working note 1 for 3.2.B/);
      assert.match(input[0].content, /"possibleTransfer":"Change one condition."/);
      assert.match(input[0].content, /student: I would compare two groups/);
      return {text:await adviceResponse()};
    }
    if (kind === "tutor_written_observation") {
      assert.deepEqual(model, { ...selection, model:"gpt-6.3-astra", reasoning:"low" });
      const lessons = JSON.parse(input[0].content);
      assert.equal(new Set(lessons.map(l=>l.lesson)).size,1);
      const student = lessons.at(-1).conversation.find(t => t.role === "student");
      assert.ok(student.text.includes("predict") && student.ref);
      assert.doesNotMatch(input[0].content,/uncertain phrase/);
      written++;
      const observation = student.text.includes("invitations") ? participation : "Proposed a directional prediction.";
      return {text:JSON.stringify({observations:[{title:"Predicting",observation,refs:[student.ref]}]})};
    }
    assert.deepEqual(model, { ...selection, model:"gpt-6.3-astra", reasoning:"xhigh" });
    assert.equal(kind, "tutor_planning");
    assert.ok(schema.properties.plans);
    assert.equal(background, true);
    const { history, curriculum, prior, reviewedVisit: assessment } = JSON.parse(input[0].content);
    assert.equal(schema.properties.plans.maxItems, curriculum.length);
    reviewedVisit = history[assessment - 1];
    assert.equal(reviewedVisit.lesson,assessment);
    lastEvidence = history;
    assert.doesNotMatch(JSON.stringify(history),/uncertain phrase|shallow side|I predict|conversation|hidden caption|moments|startMs|sessionID/);
    const student = history.at(-1).observations.at(-1);
    assert.ok(student.observation && student.ref);
    if (curriculum[0].code === "9.1.A") {
      assert.equal(prior, undefined);
      assert.equal(history.length, 1);
      assert.deepEqual(student.linkedCodes,["9.2.A"]);
      assert.match(_instructions,/AP Physics 2/);
      assert.doesNotMatch(_instructions,/psycholog/i);
      assert.deepEqual(curriculum,plannerFor("9.2.A","0.6.2").curriculum);
      const refs = [student.ref];
      return {text:JSON.stringify({observations:[{finding:"Predicted a pressure.",refs}],
        revision:"New physics evidence.",understanding:"The learner reasoned about gas pressure.",
        plans:curriculum.map(c=>({code:c.code,learner:"Physics note " + c.code,refs,returnCase:1,
          investigation:"Compare two gases.", afterHelp:"Change one condition.",extend:"Consider another constraint."}))})};
    }
    if (++requests === 2) assert.equal(prior.understanding, "Working idea 1");
    if (changeDuringReview) await changeDuringReview();
    const refs = [missing ? 99999 : student.ref];
    if (schema.properties.plans.items.properties.teaching) {
      assert.deepEqual(curriculum,teachingCurriculum);
      assert.match(_instructions,/teach(es)? psychology/);
      assert.doesNotMatch(_instructions,/Give a concise investigation/);
      assert.ok(prior.understanding);
      return {text:JSON.stringify({observations:[{finding:"Explained a mechanism.",refs}],
        revision:"New independent example.",understanding:"The learner predicted a change.",
        plans:curriculum.map(c=>({code:c.code,learner:"Updated understanding of " + c.code,refs,returnCase:2,
          teaching:{...teaching,explain:c.explanation}}))})};
    }
    if (_instructions.includes("A previous visit can still leave a new skill")) assert.deepEqual(curriculum,orientedCurriculum);
    else if (_instructions.includes("preserve that same decision")) assert.deepEqual(curriculum,investigationCurriculum);
    else assert.deepEqual(curriculum,course);
    const plans = curriculum.map(c => ({ code:c.code, learner:"Working note " + requests + " for " + c.code,
      refs, returnCase:2, investigation:"Probe the proposed comparison.", afterHelp:"Change one condition.",
      extend:"Have them design a test." })).sort((a,b) => Number(b.code === "3.2.B") - Number(a.code === "3.2.B"));
    // Test the evidence reaching the next teacher, with deterministic judgments.
    const observations = history.flatMap(v => v.observations);
    const applied = observations.find(o => o.observation === participation);
    const earlier = observations.find(o => o.observation === recovered);
    const radio = plans.find(p => p.code === "3.3.A");
    if (applied) {
      assert.deepEqual(applied.linkedCodes,["3.3.A"]);
      radio.learner = earlier ? "They checked access. Revisit limits on causal claims." : "They checked access in the club.";
      radio.refs = earlier ? [earlier.ref, applied.ref] : [applied.ref];
    } else {
      radio.learner = "New topic. Test whether their earlier predictions help here.";
    }
    return { text:JSON.stringify({ observations:[{finding:"Predicted a pattern.",refs}], understanding:"Working idea " + requests,
      revision:"The original possibility needs revisiting.", plans }) };
  },
};
const tutor = new TutorService(db, ai);
// No media in this fixture. Use the actual encrypted review boundary after the call closes.
tutor.recordings.capture.connect = async () => false;
try {
  await db.insert(user).values({ id:owner, email:owner + "@example.test", name:"Planning test" });
  const create = async () => (await library.create(owner, randomUUID(), randomUUID(), "ap-psychology")).subject.id;
  const subjectId = await create();
  const current = (subject = subjectId, account = selection, userId = owner) =>
    preparedVisit(db, { userId, subjectId:subject }, account);
  const records = await db.select().from(entities).where(eq(entities.subjectId,subjectId));
  const topicID = records.find(r => r.kind === "topic" && r.record.fields.name.startsWith("3.2 ")).id;
  const scope = { topicID, conceptID:null, sourceIDs:[], objectiveID:null, query:"" };
  const goals = (await tutor.catalog(owner, subjectId, tutorCatalogSchema.parse(scope))).objectives;
  const start = async (code, voiceVersion = "0.5.1", funding = selection, audioReview = undefined) => {
    const selected = code && course.find(c => c.code === code);
    const id = selected ? records.find(r => r.kind === "topic" && r.record.fields.name === selected.topic).id : topicID;
    const {query, ...target} = { ...scope, topicID:id };
    const options = id === topicID ? goals : (await tutor.catalog(owner, subjectId, tutorCatalogSchema.parse({...target,query}))).objectives;
    const input = tutorStartSchema.parse({ ...target, ...(audioReview && {audioReview}), objectiveID:code ? options.find(g => g.courseKey === code).id : null,
      operationID:randomUUID(), selection:funding, mode:"topic", question:query, gapCriterionID:null, voiceVersion,
      scope:"further", feedback:"direct", practice:"adaptive", guidedTopic:true, activityControls:true,
      workspaceControls:true, curveControls:true });
    const receipt = await tutor.start(owner, subjectId, input, signal());
    return open(receipt);
  };
  async function open({sessionID, version}) {
    const view = await tutor.presentation(owner, sessionID);
    const voice = await tutor.voice(owner, sessionID, version, "fixture", signal(), true, true, undefined, "local", true);
    const text = JSON.stringify(handshake.input);
    let at = version;
    const streamID = randomUUID();
    async function speak(role, text, uncertain = false) {
      const result = await tutor.recordSpeech(owner, sessionID, liveEventSchema.parse({
        operationID:randomUUID(), expectedVersion:at, receiptToken:voice.receiptToken, phraseID:randomUUID(),
        streamID, revision:1, role, text, origin:"speech", boardID:view.board.id, promptVersion:1,
        startMs:at * 5000, endMs:at * 5000 + 3000, uncertain, visual:false, liveAssistance:false,
      }));
      assert.equal(result.version, ++at);
    }
    const finish = async (answer = "I predict they would cross more often on the shallow side because they can see the drop.") => {
      await speak("tutor", view.board.instructions);
      await speak("student", "uncertain phrase", true);
      await speak("student", answer);
      const reconnect = await tutor.voice(owner, sessionID, at, "fixture", signal(), false, true, undefined, "local", true, true);
      assert.equal(reconnect.teacherVersion, view.settings.teacherVersion);
      const turn = tutorTurnSchema.parse({ operationID:randomUUID(), expectedVersion:at, boardID:view.board.id,
        work:view.work, draft:"", action:"finish" });
      const result = await tutor.turn(owner, sessionID, turn, signal());
      assert.deepEqual(await tutor.turn(owner, sessionID, turn, signal()), result);
    };
    const advice = (changes = {}, cancel = signal()) => tutor.advise(owner, sessionID, tutorAdviserSchema.parse({
      streamID, receiptToken:voice.receiptToken, boardID:view.board.id, promptVersion:view.history.findLast(m=>m.role==="tutor" && !m.live).version,
      captions:[{role:"student", text:"I would compare two groups."}], recent:[], ...changes,
    }), cancel);
    return { sessionID, view, text, finish, advice };
  }
  const planRows = () => db.select().from(tutorLessonProfiles);
  const run = () => processPlanning(db, ai, signal());
  const cold = await start("3.2.B");
  assert.equal(cold.view.board.kind, "diagram");
  assert.match(cold.text, /Private teaching plan/);
  assert.match(cold.text, /Learning objectives/);
  assert.match(cold.text, /No verified personal brief/);
  assert.equal((await planRows()).length, 0);
  assert.equal(requests, 0);
  await cold.finish();
  assert.equal((await planRows()).length, 1);
  assert.equal(requests, 0);
  assert.equal((await start("3.2.B")).view.board.kind, "prompt");
  assert.equal(requests, 0);
  assert.deepEqual((await Promise.all([run(),run()])).sort(), [false,true]);
  assert.equal(requests, 1);
  const result = (await planRows())[0];
  assert.equal(result.status, "ready");
  assert.equal(written,1);
  assert.doesNotMatch(result.observations,/directional/);
  assert.equal(ai.vault.open(result.observations,profileBinding(result)).observations[0].evidence[0].version,4);
  assert.equal(result.result.links["1"].observation, 1);
  assert.equal(result.result.links["1"].sessionID, cold.sessionID);
  assert.equal(await current(await create()), undefined);
  assert.equal(await current(subjectId, {...selection,connectionID:randomUUID()}), undefined);
  assert.equal(await current(subjectId, selection, randomUUID()), undefined);
  assert.ok((await current()).from === cold.sessionID);
  const personalized = await start(undefined,"0.5.3");
  assert.equal(personalized.view.liveAdviser,true);
  assert.equal(personalized.view.settings.teacherVersion,"0.5.3");
  assert.match(personalized.text,/possibleTransfer/);
  assert.equal(cold.view.liveAdviser,false);
  const { advice } = personalized;
  assert.deepEqual(await advice({boardID:randomUUID()}),{note:null});
  assert.deepEqual(await advice({captions:[{role:"tutor",text:"Already replying."}]}),{note:null});
  await assert.rejects(advice({receiptToken:randomUUID()}));
  assert.equal(adviceCalls,0);
  const entered = Promise.withResolvers(), response = Promise.withResolvers();
  adviceResponse = () => { entered.resolve(); return response.promise; };
  const waiting = advice();
  await Promise.race([entered.promise, waiting.then(() => assert.fail("adviser was skipped"))]);
  assert.deepEqual(await advice(),{note:null});
  assert.equal(adviceCalls,1);
  response.resolve("Let them choose what to hold steady.");
  assert.deepEqual(await waiting,{note:"Let them choose what to hold steady."});
  adviceResponse = () => "PASS";
  assert.deepEqual(await advice(), {note:null});
  const abort = new AbortController();
  adviceResponse = () => { abort.abort(); return "Late note."; };
  await assert.rejects(advice({},abort.signal), {name:"AbortError"});
  assert.equal(adviceCalls,3);
  assert.equal((await tutor.presentation(owner,personalized.sessionID)).version,personalized.view.version);
  assert.equal((await planRows()).length,1);
  assert.equal(personalized.view.objective.courseKey, "3.2.B");
  assert.match(personalized.view.board.instructions, /bumpy lawn/);
  assert.match(personalized.text, /Working note 1 for 3.2.B/);
  assert.doesNotMatch(personalized.text, /Working note 1 for 3.2.A|Working idea 1|Predicted a pattern/);
  assert.match(personalized.view.livePlan.focus, /Working note 1 for 3.2.B/);
  const manual = await start("3.2.C");
  assert.equal(manual.view.objective.courseKey, "3.2.C");
  assert.match(manual.text, /Working note 1 for 3.2.C/);
  const goal = manual.view.liveGoal;
  const next = await open(await tutor.advanceTopic(owner, manual.sessionID, {
    operationID:randomUUID(), expectedVersion:1, boardID:manual.view.board.id, objectiveID:goal.objectiveID,
    objectiveVersion:goal.objectiveVersion, diagnostics:false, guidedSkip:true }, signal()));
  assert.ok(next.view.livePlan.focus.includes("Working note 1 for " + next.view.objective.courseKey));
  assert.equal(await run(), false);
  await personalized.finish();
  assert.ok(JSON.stringify(handshake.input).includes("Working note 1 for 3.2.B"));
  assert.match((await current()).plans[0].learner, /Earlier evidence only/);
  assert.notEqual((await current()).plans[0].code, "3.2.B");
  assert.equal(await run(), true);
  assert.equal((await current()).plans[0].learner, "Working note 2 for 3.2.B");
  assert.match((await tutor.presentation(owner,manual.sessionID)).settings.teacherVersion, /0.5.1/);
  assert.match((await tutor.presentation(owner,next.sessionID)).livePlan.focus, /Working note 1/);
  const control = await start("3.2.D", "0.4.2");
  assert.doesNotMatch(control.text, /Private teaching plan|Working note/);
  await control.finish();
  assert.equal(await run(), false);
  const api = await start("3.2.D","0.5.2",{...selection, funding:"api",connectionID:null});
  assert.doesNotMatch(api.text, /Working note/);
  assert.equal(api.view.liveAdviser,false);
  assert.deepEqual(await api.advice(),{note:null});
  assert.equal(adviceCalls,3);
  await api.finish();
  assert.equal(await run(), false);
  const reviewFor = async lesson => (await db.select().from(tutorRecordings).where(eq(tutorRecordings.sessionId,lesson.sessionID)))[0];
  const recorded = await start("3.2.B","0.5.2",selection,true);
  await recorded.finish();
  assert.equal(await run(),false);
  assert.equal((await planRows()).find(j => j.sessionId === recorded.sessionID).attempts,0);
  assert.match((await current()).plans[0].learner,/Earlier evidence only/);
  const review = await reviewFor(recorded);
  const testsBefore = written;
  const context = {goals:[{id:1}],moments:[{id:1,role:"learner",goal:1,version:3,uncertain:true,text:"hidden caption"}]};
  const observation = "The learner proposed comparing hesitation. The tutor supplied the control and closed before a second try.";
  const completed = {revision:review.revision,dispatched:true,observations:[{title:"Attribution",observation,moments:[1],goals:[1],audio:[]}]};
  await db.update(tutorRecordings).set({status:"complete",frozen:ai.vault.seal({context},recordingBinding(review,"input")),
    runs:[ai.vault.seal(completed,recordingBinding(review,"run/0"))]}).where(eq(tutorRecordings.id,review.id));
  assert.equal(await run(),true);
  assert.equal(written,testsBefore);
  assert.equal(lastEvidence.at(-1).observations[0].observation,observation);
  const stored = (await planRows()).find(j => j.sessionId === recorded.sessionID);
  assert.equal(stored.status,"ready");
  assert.equal(ai.vault.open(stored.observations,profileBinding(stored)).observations[0].evidence[0].version,3);
  assert.equal((await current()).from,recorded.sessionID);
  const later = await start("3.2.C");
  await later.finish();
  await run();
  assert.equal((await current()).from,later.sessionID);
  await tutor.recordings.remove(owner,recorded.sessionID,review.id);
  assert.ok(!(await planRows()).some(j => j.sessionId === recorded.sessionID));
  assert.equal((await planRows()).find(j => j.sessionId === later.sessionID).result,null);
  assert.equal((await current()).from,personalized.sessionID);
  const disabled = await start("3.2.A","0.5.1",selection,true);
  await tutor.recordings.remove(owner,disabled.sessionID,(await reviewFor(disabled)).id);
  await disabled.finish();
  assert.equal(await run(),false);
  const interrupted = await start("3.2.D","0.5.1",selection,true);
  await interrupted.finish();
  await db.update(tutorRecordings).set({status:"failed",issue:"interrupted"}).where(eq(tutorRecordings.sessionId,interrupted.sessionID));
  assert.equal(await run(),true);
  assert.equal((await planRows()).find(j => j.sessionId === interrupted.sessionID).observations,null);
  assert.equal(written,testsBefore+1);
  const race = await start("3.2.A");
  await race.finish();
  changeDuringReview = () => db.update(tutorSessions).set({version:500}).where(eq(tutorSessions.id, cold.sessionID));
  await run();
  assert.equal((await planRows()).find(j => j.sessionId === race.sessionID).status, "superseded");
  assert.equal(await current(), undefined);
  changeDuringReview = undefined;
  missing = true;
  const broken = await start("3.2.B");
  await broken.finish();
  await run();
  assert.equal((await planRows()).find(j => j.sessionId === broken.sessionID).status, "queued");
  assert.equal(await current(), undefined);
  assert.match((await start("3.2.C")).text, /No verified personal brief/);
  const beforeRetry = written;
  await db.update(tutorLessonProfiles).set({availableAt:new Date(0)}).where(eq(tutorLessonProfiles.sessionId,broken.sessionID));
  missing = false;
  await run();
  assert.equal((await current()).from,broken.sessionID);
  assert.equal(written,beforeRetry);
  assert.doesNotMatch(JSON.stringify(lastEvidence),/hesitation/);
  const pending = await start("3.2.A","0.5.1",selection,true);
  await pending.finish();
  const inFlight = await reviewFor(pending);
  const following = await start("3.2.D");
  await following.finish();
  assert.equal(await run(),false);
  assert.equal(written,beforeRetry);
  await db.update(tutorRecordings).set({status:"complete",frozen:ai.vault.seal({context},recordingBinding(inFlight,"input")),
    runs:[ai.vault.seal(completed,recordingBinding(inFlight,"run/0"))]}).where(eq(tutorRecordings.id,inFlight.id));
  assert.equal(await run(),true);
  assert.equal((await current()).from,pending.sessionID);
  await db.update(tutorRecordings).set({expiresAt:new Date(0)}).where(eq(tutorRecordings.id,inFlight.id));
  await tutor.recordings.prune();
  assert.equal(await reviewFor(pending),undefined);
  assert.equal(await run(),true);
  assert.equal((await current()).from,following.sessionID);
  assert.equal(lastEvidence.at(-2).observations[0].observation,observation);
  const linked = await start("3.2.C");
  const linkedGoal = linked.view.liveGoal;
  const terminal = await open(await tutor.advanceTopic(owner,linked.sessionID,{
    operationID:randomUUID(), expectedVersion:1, boardID:linked.view.board.id, objectiveID:linkedGoal.objectiveID,
    objectiveVersion:linkedGoal.objectiveVersion, diagnostics:false, guidedSkip:true },signal()));
  await terminal.finish();
  assert.equal(await run(),true);
  assert.deepEqual((await planRows()).find(j => j.sessionId === terminal.sessionID).members.map(m=>m.id),
    [linked.sessionID,terminal.sessionID]);
  assert.equal(lastEvidence.at(-1).codes.length,2);
  assert.equal((await current()).from,terminal.sessionID);

  const firstOperant = await start("3.8.A","0.6.2");
  assert.equal(firstOperant.view.settings.teacherVersion,"0.6.2");
  assert.equal(firstOperant.view.board.kind, "prompt");
  assert.match(firstOperant.text,/Opening context/);
  assert.match(firstOperant.text,/Do not assume prior familiarity/);
  assert.match(firstOperant.text,/In operant conditioning/);
  assert.match(firstOperant.text,/Pip the dog/);
  assert.doesNotMatch(firstOperant.text,/early taps count toward eight/);
  await firstOperant.finish("I predict the dog will press more often at the second feeder because pressing earns a meal.");
  assert.equal(await run(),true);
  const visited = await preparedVisit(db,{userId:owner,subjectId},selection,"0.6.2");
  assert.equal(visited.reviewed.has("3.8.A"),true);
  assert.equal(visited.reviewed.has("3.9.B"),false);
  const nextOperant = await start("3.8.A","0.6.2");
  assert.match(nextOperant.text,/prior work documented/);
  assert.doesNotMatch(nextOperant.view.board.instructions,/Pip the dog/);

  // Fill the curriculum before revisiting a topic. A first-visit quota
  // must never hide the latest visit once there are 12+ different goals.
  for (const { code } of course.filter(c => !c.code.startsWith("3.2.") && c.code !== "3.3.A")) {
    const task = await start(code,"0.5.2");
    await task.finish("I predict the outcome may change. That alone would not tell me why.");
    assert.equal(await run(),true);
    assert.equal((await current()).from,task.sessionID);
  }
  const firstRadio = await start("3.3.A","0.5.2");
  assert.equal(firstRadio.view.board.kind,"diagram");
  assert.match(firstRadio.text,/New topic. Test whether their earlier predictions help here/);
  await firstRadio.finish("Before I predict which group is more interested, how many invitations did each get?");
  await run();
  assert.equal((await current()).from,firstRadio.sessionID);
  assert.equal((await current()).plans.length,course.length);
  assert.ok((await current()).plans.find(p => p.code === "3.3.A").learner.includes("checked access"));
  const recent = await start("3.2.B","0.5.2");
  await recent.finish();
  await run();
  assert.equal((await current()).from,recent.sessionID);
  assert.deepEqual(lastEvidence.at(-1).codes,["3.2.B"]);
  assert.equal(lastEvidence.flatMap(v => v.codes).includes("3.3.A"),true);

  // A manual retry completed after newer sessions. The audio worker
  // requeues the original visit. Its interpretation must include both.
  const failedReview = await reviewFor(interrupted);
  const lastWeek = new Date(Date.now() - 7 * 86_400_000);
  await db.update(tutorSessions).set({createdAt:lastWeek}).where(eq(tutorSessions.id,interrupted.sessionID));
  const retried = { ...completed, revision:failedReview.revision + 1,
    observations:[{...completed.observations[0],observation:recovered}] };
  await db.update(tutorRecordings).set({status:"complete",issue:null,revision:retried.revision,
    frozen:ai.vault.seal({context},recordingBinding(failedReview,"input")),
    runs:[ai.vault.seal(retried,recordingBinding(failedReview,"run/0"))]}).where(eq(tutorRecordings.id,failedReview.id));
  await db.update(tutorLessonProfiles).set({status:"queued",attempts:0,availableAt:new Date(0)})
    .where(eq(tutorLessonProfiles.sessionId,interrupted.sessionID));
  const writtenBeforeReplay = written;
  assert.equal(await run(),true);
  assert.equal(written,writtenBeforeReplay);
  assert.equal((await current()).from,interrupted.sessionID);
  assert.deepEqual(lastEvidence.at(-1).codes,["3.2.B"]);
  assert.equal(reviewedVisit.observations[0].observation,recovered);
  assert.deepEqual(reviewedVisit.observations[0].linkedCodes,["3.2.D"]);
  assert.equal(reviewedVisit.day,lastWeek.toISOString().slice(0,10));
  assert.ok(reviewedVisit.day < lastEvidence.at(-1).day);
  const revised = (await planRows()).find(j => j.sessionId === interrupted.sessionID).result;
  const radioPlan = revised.plans.find(p => p.code === "3.3.A");
  assert.deepEqual(radioPlan.refs.map(ref => revised.links[ref].sessionID),[interrupted.sessionID,firstRadio.sessionID]);
  const returnRadio = await start("3.3.A","0.5.3");
  assert.equal(returnRadio.view.board.kind,"prompt");
  assert.match(returnRadio.text,/They checked access. Revisit limits on causal claims/);
  assert.doesNotMatch(returnRadio.text,/Earlier evidence only|hidden caption|Working idea/);
  const evidence = {
    links:new Map(radioPlan.refs.map(ref=>[ref,revised.links[ref]])),
  };
  const topicRefreshes = {
    "3.3.A":validateTopicPlan({code:radioPlan.code,refs:radioPlan.refs,returnCase:1,
      learner:"Plan from both reviewed sessions.",teaching},radioPlan.code,evidence),
    "3.7.A":validateTopicPlan({code:"3.7.A",refs:radioPlan.refs,returnCase:2,
      learner:"Connect to earlier predictions.",teaching:{...teaching,apply:"What did the new cue predict?"}},"3.7.A",evidence),
  };
  await db.update(tutorLessonProfiles).set({result:{...revised,topicRefreshes}})
    .where(eq(tutorLessonProfiles.sessionId,interrupted.sessionID));
  assert.deepEqual((await current()).plans,revised.plans);
  const before = requests;
  const conditioning = await start("3.7.A","0.6.0");
  assert.match(conditioning.text,/Connect to earlier predictions/);
  assert.ok(conditioning.text.includes(topicRefreshes["3.7.A"].plan.teaching.apply));
  assert.doesNotMatch(conditioning.text,/Plan from both reviewed sessions/);
  const updated = await start("3.3.A","0.6.0");
  assert.equal(requests,before);
  assert.equal(updated.view.settings.teacherVersion,"0.6.0");
  assert.equal(updated.view.board.instructions,teachingCurriculum.find(c=>c.code==="3.3.A").returnCases[0].question);
  assert.match(updated.text,/Plan from both reviewed sessions/);
  assert.ok(updated.text.includes(teaching.apply));
  assert.doesNotMatch(updated.text,/possibleTransfer|investigation|Have them design a test|Connect to earlier predictions/);
  await updated.finish("I predict praise could build confidence through practice.");
  assert.equal(await run(),true);
  const updatedVisit = await current();
  assert.equal(updatedVisit.from,updated.sessionID);
  assert.equal(updatedVisit.plans.length,course.length);
  const refreshed = await start("3.3.A","0.6.0");
  assert.match(refreshed.text,/Updated understanding of 3.3.A/);
  assert.doesNotMatch(refreshed.text,/Plan from both reviewed sessions/);
  assert.equal(refreshed.view.board.instructions,teachingCurriculum.find(c=>c.code==="3.3.A").returnCases[1].question);
  const beforeInvestigation = requests;
  const investigation = await start("3.7.A","0.6.1");
  assert.equal(requests,beforeInvestigation);
  assert.equal(investigation.view.settings.teacherVersion,"0.6.1");
  assert.match(investigation.text,/Updated understanding of 3.7.A/);
  assert.ok(investigation.text.includes(teaching.apply));
  assert.match(investigation.text,/possibleTransfer/);
  assert.doesNotMatch(investigation.text,/Optional worked contrast/);
  await investigation.finish("I predict the sound that used to signal food would matter.");
  assert.equal(await run(),true);
  assert.equal(requests,beforeInvestigation+1);
  const prepared = await current();
  assert.equal(prepared.from,investigation.sessionID);
  assert.equal(prepared.plans.length,course.length);
  const nextInvestigation = await start("3.2.D","0.6.1");
  assert.match(nextInvestigation.text,/Working note .* for 3.2.D/);
  assert.match(nextInvestigation.text,/possibleTransfer/);

  // The same account can study a different course. A physics visit must
  // produce only physics plans and leave the psychology review in place.
  const other = (await library.create(owner, randomUUID(), randomUUID(), "ap-physics-2")).subject.id;
  const installed = await db.select().from(entities).where(eq(entities.subjectId,other));
  const gas = installed.find(r => r.kind === "topic" && r.record.fields.name.startsWith("9.2 "));
  const input = tutorStartSchema.parse({ operationID:randomUUID(), selection, mode:"topic", guidedTopic:true,
    conceptID:null, topicID:gas.id, sourceIDs:[], objectiveID:null, gapCriterionID:null, question:"",
    voiceVersion:"0.6.2", scope:"further", feedback:"direct", practice:"adaptive", workspaceControls:true,
    activityControls:true, curveControls:true });
  const firstGas = await open(await tutor.start(owner, other, input, signal()));
  assert.equal(firstGas.view.objective.courseKey, "9.2.A");
  assert.equal(firstGas.view.board.kind, "diagram");
  assert.equal(firstGas.view.liveGoal.automatic, false);
  assert.match(firstGas.view.liveGoal.question,/thermal equilibrium/i);
  assert.match(firstGas.text,/Opening context/);
  assert.doesNotMatch(firstGas.text,/conditioned response|operant conditioning|3.8.A/i);
  await firstGas.finish("I predict the pressure increases if the gas is heated at constant volume.");
  assert.equal(await run(),true);
  const physics = await preparedVisit(db,{userId:owner,subjectId:other},selection,"0.6.2");
  assert.deepEqual([...physics.reviewed],["9.2.A"]);
  assert.equal(physics.plans.length,9);
  assert.equal((await current()).from,investigation.sessionID);
  const retryGas = await open(await tutor.start(owner, other, {...input,operationID:randomUUID()}, signal()));
  assert.match(retryGas.text,/Physics note 9.2.A/);
  assert.match(retryGas.text,/prior work documented/);
  assertOffline();
  console.log("Passed cold start, replay, guided move, reconnect, revision, isolation, controls, stale and invalid evidence, assessment gating, overlap, withdrawal, cross-topic transfer and late recovery across", course.length, "objectives");
} finally {
  await pool.end();
}
