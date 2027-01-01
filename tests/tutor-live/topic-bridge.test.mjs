// Run with bash tests/tutor-live/local.sh --topic-bridge-test. AI transports are offline stubs.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { eq } from "drizzle-orm";
import { connectDatabase, CredentialVault, entities, LibraryService, TutorService,
  tutorAdviserSchema, tutorCatalogSchema, tutorRecordings, tutorLessonProfiles, tutorStartSchema, tutorTurnSchema, user } from "@knowledge/backend";
import { liveEventSchema } from "../../packages/backend/dist/tutor-live-history.js";
import { lessonContext } from "../../packages/backend/dist/tutor-recording-context.js";
import { assertOffline } from "./offline.mjs";

process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const { db, pool } = connectDatabase();
const owner = randomUUID(), selection = { funding:"chatgpt", connectionID:randomUUID(), model:"gpt-6.1-terra", reasoning:"medium" };
const signal = () => AbortSignal.timeout(10000);
let peers = 0;
const socket = new EventEmitter();
socket.terminate = () => {};
const tutor = new TutorService(db, {
  vault: new CredentialVault(),
  async tutorRecordingSocket() { return socket; },
  async createTutorVoiceSession() {
    peers++;
    return { sessionID:"fixture", contextBytes:1000, model:"fixture" };
  },
  async respond(id, model, kind, _instructions, input, _schema, _signal, _background, _delta, _tools, recheck) {
    await recheck();
    assert.equal(id, owner);
    assert.equal(kind, "tutor_live_adviser");
    assert.deepEqual(model, { ...selection, model:"gpt-6.3-astra", reasoning:"low" });
    assert.match(input[0].content, /gender/i);
    return { text:"Ask what evidence would distinguish opportunity from interest." };
  },
});
tutor.recordings.capture.connect = async () => false;
try {
  await db.insert(user).values({ id:owner, email:owner + "@example.test", name:"Topic test" });
  const subjectID = (await new LibraryService(db).create(owner, randomUUID(), randomUUID(), "ap-psychology")).subject.id;
  const records = await db.select().from(entities).where(eq(entities.subjectId, subjectID));
  const folder = number => records.find(r => r.kind === "topic" && r.record.fields.name.startsWith(number + " "))?.id;
  const catalog = number => tutor.catalog(owner, subjectID, tutorCatalogSchema.parse({
    topicID:folder(number), conceptID:null, sourceIDs:[], objectiveID:null, query:"",
  }));
  const original = (await catalog("3.2")).objectives.find(g => g.courseKey === "3.2.C");
  const present = async receipt => tutor.presentation(owner, receipt.sessionID);
  function change(view, options) {
    return { operationID:randomUUID(), expectedVersion:view.version, boardID:view.board.id,
      objectiveID:view.liveGoal.objectiveID, objectiveVersion:view.liveGoal.objectiveVersion, diagnostics:false, ...options };
  }
  async function terminal(options = {}, number = "3.2") {
    const input = tutorStartSchema.parse({ topicID:folder(number), conceptID:null, sourceIDs:[], objectiveID:number === "3.2" ? original.id : null,
      operationID:randomUUID(), selection, mode:"topic", question:"", gapCriterionID:null, voiceVersion:"0.5.3",
      scope:"further", feedback:"direct", practice:"adaptive", guidedTopic:true, activityControls:true,
      workspaceControls:true, curveControls:true, ...options });
    const first = await tutor.start(owner, subjectID, input, signal());
    let view = await present(first);
    // The existing within-topic path takes priority. Reach its final exercise.
    const steps = [first.sessionID];
    while (view.liveGoal?.automatic) {
      assert.equal(view.settings.topicID, input.topicID);
      assert.ok(view.objective.courseKey.startsWith(number + "."));
      assert.ok(steps.length < 5);
      const next = await tutor.advanceTopic(owner, steps.at(-1), change(view, { guidedSkip:true }), signal());
      steps.push(next.sessionID);
      view = await present(next);
    }
    return { steps, view };
  }
  assert.equal((await terminal({scope:"required"})).view.liveGoal, null);
  assert.equal((await terminal({voiceVersion:"0.5.1"})).view.liveGoal, null);
  const unit = await terminal({topicID:folder("Unit 3")});
  assert.equal(unit.view.liveGoal?.automatic, false);
  const start = await terminal({audioReview:true});
  const { steps } = start;
  let { view } = start;
  const invitation = view.liveGoal;
  assert.equal(invitation?.automatic, false);
  assert.equal(invitation.objectiveID, unit.view.liveGoal.objectiveID);
  assert.equal(invitation.transitionID, undefined);
  assert.equal(view.liveTaskPending, false);
  assert.match(view.livePlan.transition, /Wait for acceptance/);
  assert.ok(view.livePlan.transition.includes(invitation.question));
  assert.doesNotMatch(view.livePlan.focus, /gender expectations/);
  const origin = steps.at(-1);
  const voice = await tutor.voice(owner, origin, view.version, "fixture", signal(), true, true, undefined, "local", true);
  let streamID = randomUUID(), clock = 0;
  async function speak(role, text, uncertain = false) {
    const sessionID = steps.at(-1);
    clock += 5000;
    await tutor.recordSpeech(owner, sessionID, liveEventSchema.parse({
      operationID:randomUUID(), expectedVersion:view.version, receiptToken:voice.receiptToken, phraseID:randomUUID(),
      streamID, revision:1, role, text, origin:"speech", boardID:view.board.id, promptVersion:1,
      startMs:clock, endMs:clock + 3000, uncertain, visual:false, liveAssistance:false,
    }));
    view = await tutor.presentation(owner, sessionID);
  }
  const rejected = async (options = { liveVersion:view.version }) => {
    await assert.rejects(tutor.advanceTopic(owner, origin, change(view, options), signal()), {code:"TUTOR_OFFER_EXPIRED"});
  };
  await rejected({ guidedSkip:true });
  await speak("tutor", "Does the evidence rule that out?");
  await speak("student", "Yes.");
  await rejected();
  await speak("student", "Skip this.");
  await rejected();
  await speak("tutor", invitation.question);
  await speak("student", "No, let's stay here.");
  await rejected();
  assert.equal(view.livePlan.transition, null);
  await speak("tutor", invitation.question);
  await speak("student", "Yes", true);
  await rejected();
  await speak("tutor", invitation.question);
  streamID = randomUUID();
  await speak("student", "Yes.");
  await rejected();
  await speak("tutor", "What else could explain the change?");
  await speak("student", "Practice could change performance, so I would compare people with equal practice.");
  await speak("tutor", "That would address experience. " + invitation.question);
  assert.equal(view.liveFocus, null);
  await speak("student", "Yes please.");
  await rejected({ liveVersion:view.version - 1 });
  // An archived destination must invalidate an offer without closing the current visit.
  const destination = records.find(r => r.id === folder("3.3"));
  const replace = record => db.update(entities).set({ record }).where(eq(entities.id, destination.id));
  await replace({ ...destination.record, isRetired:true });
  await rejected();
  await replace(destination.record);
  const request = change(view, { liveVersion:view.version });
  const next = await tutor.advanceTopic(owner, origin, request, signal());
  assert.deepEqual(await tutor.advanceTopic(owner, origin, request, signal()), next);
  steps.push(next.sessionID);
  view = await present(next);
  assert.equal(view.objective.courseKey, "3.3.A");
  assert.equal(view.settings.topicID, folder("3.3"));
  assert.match(view.guidedTopic.title, /^3\.3 /);
  assert.deepEqual(view.guidedTopic.earlier.map(s => s.sessionID), steps.slice(0,-1));
  assert.equal(view.liveAdviser, true);
  assert.equal(view.liveGoal.topic, "cognitive development");
  assert.equal(view.liveGoal.automatic, false);
  assert.match(view.livePlan.focus, /Private teaching plan/);
  assert.match(view.livePlan.focus, /gender/i);
  assert.equal(view.board.kind, "diagram");
  await speak("tutor", view.board.instructions);
  await speak("student", "The invitation could change how often they get to practice.");
  const advice = await tutor.advise(owner, next.sessionID, tutorAdviserSchema.parse({
    streamID, receiptToken:voice.receiptToken, boardID:view.board.id, promptVersion:1,
    captions:[{role:"student", text:"The invitation could change how often they get to practice."}], recent:[],
  }), signal());
  assert.match(advice.note, /opportunity/);
  await speak("student", "Let's finish the lesson.");
  assert.equal(view.liveGoal, null);
  await tutor.turn(owner, next.sessionID, tutorTurnSchema.parse({ operationID:randomUUID(), expectedVersion:view.version,
    boardID:view.board.id, work:view.work, draft:"", action:"finish" }), signal());
  view = await present(next);
  assert.deepEqual(view.sessionArc.goals.map(g => g.sessionID), steps);
  assert.notEqual(view.sessionArc.goals.at(-2).kind, "unavailable");
  const profiles = await db.select().from(tutorLessonProfiles);
  assert.equal(profiles.length, 1);
  assert.deepEqual(profiles[0].members.map(m => m.id), steps);
  assert.equal(profiles[0].members.at(-1).code,"3.3.A");
  assert.match(profiles[0].members.at(-2).code,/^3\.2\./);
  const [recording] = await db.select().from(tutorRecordings);
  assert.equal(recording.sessionId, steps[0]);
  assert.equal(recording.latestId, next.sessionID);
  assert.equal(profiles[0].reviewId, recording.id);
  const review = await lessonContext(db, recording, [{ streamId:streamID, ordinal:1 }]);
  assert.equal(review.goals.length, steps.length);
  assert.match(review.goals.at(-2).topic, /^3\.2 /);
  assert.match(review.goals.at(-1).topic, /^3\.3 /);
  assert.equal(review.moments.find(m => m.text.startsWith("Practice could change")).goal, steps.length - 1);
  assert.equal(review.moments.find(m => m.text.startsWith("The invitation could change")).goal, steps.length);
  for (const number of ["3.2","3.3"]) {
    assert.deepEqual((await catalog(number)).sessions.filter(s => steps.includes(s.id)).map(s => s.id), [next.sessionID]);
  }
  for (let topic = 1; topic <= 9; topic++) {
    const number = "3." + topic, adjacent = "3." + (topic + 1);
    if (topic === 2) continue;
    assert.ok(folder(number), number);
    const {view} = await terminal({}, number);
    if (topic === 9) {
      assert.equal(view.liveGoal, null);
      continue;
    }
    assert.equal(view.liveGoal?.automatic, false, number);
    assert.ok(view.livePlan.transition.includes(view.liveGoal.question));
    assert.ok((await catalog(adjacent)).objectives.some(g => g.id === view.liveGoal.objectiveID));
  }
  assert.equal(peers, 1);
  // A diagnostic lesson can begin on the keyboard. Its reservation must
  // not absorb a written assessment or require a peer just to finish.
  await assert.rejects(terminal({audioReview:"onVoice"}, "3.4"), { code:"TUTOR_STALE" });
  process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER = owner;
  delete tutor.recordings.capture.connect; // restore real capture, with the local socket above
  for (const useVoice of [false, true]) {
    const visit = await terminal({audioReview:"onVoice"}, "3.4");
    const id = visit.steps.at(-1), page = visit.view;
    assert.ok(page.audioReview.diagnosticAudioReview);
    const recordingID = page.audioReview.id, streamID = randomUUID();
    const samples = randomBytes(4800);
    if (useVoice) {
      const peer = await tutor.voice(owner, id, page.version, "fixture", signal(), false, true, undefined,
        "focused", true, false, undefined, { recordingID, streamID });
      assert.ok(peer.recordingAttached);
      socket.emit("message", JSON.stringify({ type:"session.input_audio.append", audio:samples.toString("base64") }));
      socket.emit("message", JSON.stringify({ type:"session.output_audio.delta", start_ms:0, end_ms:100, delta:samples.toString("base64") }));
      await tutor.recordings.capture.active.get(recordingID + "/" + streamID).stop(null);
    }
    await tutor.turn(owner, id, tutorTurnSchema.parse({ operationID:randomUUID(), expectedVersion:page.version,
      boardID:page.board.id, work:page.work, draft:"", action:"finish" }), signal());
    const [plan] = await db.select().from(tutorLessonProfiles).where(eq(tutorLessonProfiles.sessionId,id));
    assert.equal(plan.reviewId, useVoice ? recordingID : null);
    assert.equal((await tutor.recordings.inspect(owner, id)).available, useVoice);
    if (useVoice) {
      const clip = await tutor.recordings.playback(owner, id, recordingID, streamID, "learner", 0, 100);
      assert.ok(clip.subarray(44).equals(samples));
    }
  }
  assert.equal(peers, 2);
  delete process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER;
  assertOffline();
  console.log("Passed all eight optional Unit 3 connections, decline, skip, scope, stale speech, one Live peer, linked review and course planning.");
} finally {
  await pool.end();
}
