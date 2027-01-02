// bash tests/tutor-live/local.sh --resources-test
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { createApp } from "../../apps/api/dist/app.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";
import * as t from "../../packages/backend/dist/schema.js";
import { JobQueue } from "../../packages/backend/dist/jobs.js";
import { objectiveMaterial, prepareObjectives } from "../../packages/backend/dist/objectives-worker.js";
import { sketchFigures } from "../../packages/backend/dist/tutor-sketch-figures.js";
import { subjectStudy } from "../../packages/backend/dist/study-resources.js";
import { CredentialVault, LibraryService, TutorService, tutorStartSchema } from "@knowledge/backend";
import { topics, courseEntry } from "../../packages/backend/dist/course.js";
import { tutorCatalog } from "../../packages/backend/dist/tutor-catalog.js";
import { tutorLiveSession } from "../../packages/backend/dist/tutor-live.js";
import { coursePlan } from "../../packages/backend/dist/tutor-planning.js";
import { courses } from "./courses.mjs";
import { makeFixture } from "./fixture.mjs";
import { textOffer as sdp } from "./peer.mjs";
import { nextLesson } from "./resources.mjs";

const local = /^\/tmp\/tutor-live\.[A-Za-z0-9]+$/u.test(process.env.DB_HOST);
test("Study supplies the guided lesson without leaking a key or the transfer exercise",
  { skip: !local && "Use local.sh --resources-test with the disposable database" }, async suite => {
    const { assertOffline, networkAudit, setLocalResponder } = await import("./offline.mjs");
    assert.equal(process.env.DB_USER, "knowledge_api");
    const origin = process.env.AUTH_BASE_URL;
    Object.assign(process.env, {
      EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
      AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      OPENAI_API_KEY: "local-only", CHATGPT_SELF_HOSTED_ENABLED: "true", AI_API_DAILY_REQUEST_LIMIT: "2",
    });
    const handshakes = [];
    setLocalResponder(async (url, opts) => {
      assert.equal(url, "https://api.openai.com/v1/live/sessions");
      const { session, transport } = JSON.parse(opts.body);
      assert.equal(transport.sdp, sdp);
      handshakes.push(session);
      return Response.json({ session: { id: randomUUID() }, transport: { type: "webrtc", sdp } });
    });
    const config = loadConfig();
    const { db, pool } = createDatabase(config);
    const app = createApp(config);
    suite.after(async () => { await app.close(); await pool.end(); });
    const sessions = f => db.select().from(t.tutorSessions).where(eq(t.tutorSessions.id, f.sessionId));
    const journal = f => db.select().from(t.tutorTurns).where(eq(t.tutorTurns.sessionId, f.sessionId)).orderBy(t.tutorTurns.version);
    const editions = f => db.select().from(t.studyResources).where(eq(t.studyResources.subjectId, f.subjectId));

    for (const [name, { lesson, resource, profile, criteria }] of Object.entries(courses)) await suite.test(name, async () => {
      const { application, transfer } = resource;
      const warning = "This reading covers one case. Check which assumptions apply to a new case.";
      const first = await makeFixture(app, db, lesson, { email: name + "@example.test", resource: { ...resource, warning } });
      const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin },
        payload: { email: first.email, password: first.password } });
      assert.equal(login.statusCode, 200);
      const headers = { origin, authorization: "Bearer " + login.headers["set-auth-token"] };
      function checkVisible(f, ...items) {
        const text = JSON.stringify(items);
        for (const secret of [resource.openingAnswer, application.answer, transfer.answer,
          ...Object.values(profile), ...criteria, ...(f === first ? [transfer.prompt] : [])]) {
          assert.ok(!text.includes(secret), "No solution, learner profile, rubric or future case belongs in the brief");
        }
      }
      async function request(f, path = "", payload) {
        const response = await app.inject({ method: payload ? "POST" : "GET",
          url: "/api/v1/tutor/sessions/" + f.sessionId + path, headers, payload });
        assert.equal(response.statusCode, 200, path);
        const body = response.json();
        checkVisible(f, body);
        return body;
      }
      async function admit(f, prompt) {
        const page = await request(f);
        assert.equal(page.board.instructions, prompt);
        const voice = await request(f, "/voice?dialogue=live&opening=live&workspace=live&notebook=sketch&plan=focused",
          { expectedVersion: 1, sdp, dcid: page.liveChannelID });
        const live = handshakes.at(-1);
        assert.ok(JSON.stringify(live.input).includes(prompt));
        assert.ok(voice.openingPlan.focus.includes(lesson.meaning));
        const { courseSources } = JSON.parse(live.input[0].content[0].text);
        assert.equal(courseSources.readings[0].parts[0].text, lesson.quote);
        assert.equal(courseSources.readings[0].issue, warning);
        const [{ state }] = await sessions(f);
        assert.equal(state.sourcePin.proof, courseSources.proof);
        assert.equal(state.guide.topicID, state.settings.topicID);
        assert.equal(state.resources.aids[0].origin, "study");
        const study = await subjectStudy(db, f.userId, f.subjectId, state.objective.conceptID);
        const [edition] = study.resources;
        assert.equal(edition.version, f.edition);
        assert.equal(edition.tasks.find(t => t.version === f.taskVersion).prompt, prompt);
        checkVisible(f, f, live, state, study);
        return { page, voice, state };
      }

      const { page, voice, state } = await admit(first, lesson.prompt);
      const streamID = randomUUID();
      let version = 1;
      async function speak(role, text) {
        const startMs = version * 4000;
        const receipt = await request(first, "/live-events", { operationID: randomUUID(), expectedVersion: version,
          receiptToken: voice.receiptToken, phraseID: randomUUID(), streamID, revision: 1, role, text, origin: "speech",
          boardID: page.board.id, promptVersion: 1, startMs, endMs: startMs + 2500,
          uncertain: false, visual: false, liveAssistance: false });
        assert.equal(receipt.version, ++version);
      }
      const aid = async () => JSON.parse((await request(first)).livePlan.record).availableResource;
      await speak("tutor", lesson.prompt);
      await speak("student", "Can you explain that to me?");
      assert.equal((await aid()).explanation, resource.explanation);
      await speak("tutor", resource.explanation);
      assert.equal((await aid()).optionalCase, application.prompt);
      await speak("student", "Can I try a different example?");
      await speak("tutor", application.prompt);
      await speak("student", "Please finish the lesson now.");
      const current = await request(first);
      await request(first, "/turns", { operationID: randomUUID(), action: "finish",
        expectedVersion: version, boardID: current.board.id, work: current.work });
      const [before] = await sessions(first), turns = await journal(first);
      assert.ok(before.finished);
      checkVisible(first, before, turns);
      const [initial] = await editions(first);
      assert.equal(initial.solutions[first.taskVersion].answer, resource.openingAnswer);
      assert.equal(Object.keys(initial.solutions).length, 2);
      for (const secret of Object.values(transfer)) assert.ok(!JSON.stringify(initial).includes(secret));
      await assert.rejects(nextLesson(db, first, { ...lesson, prompt: application.prompt }), /held-out/);
      await assert.rejects(nextLesson(db, { ...first }, { ...lesson, prompt: application.prompt }), /original fixture/);
      assert.deepEqual(await editions(first), [initial]);

      const second = await nextLesson(db, first, { ...lesson, prompt: transfer.prompt });
      for (const key of ["userId", "subjectId", "objectiveID", "criterionID"]) assert.equal(second[key], first[key]);
      for (const key of ["sessionId", "taskVersion", "edition"]) assert.notEqual(second[key], first[key]);
      const follow = await admit(second, transfer.prompt);
      assert.deepEqual(follow.state.objective, state.objective);
      assert.deepEqual(follow.state.sourcePin, state.sourcePin);
      assert.equal(follow.state.guide.topicID, state.guide.topicID);
      assert.ok(follow.state.resources.examples.some(e => e.version === second.taskVersion));
      assert.ok(!follow.state.resources.examples.some(e => e.prompt === application.prompt), "Respect spoken exposure");
      assert.ok(!follow.state.history.some(m => m.role === "student"), "No invented or copied learner turns");
      const published = await editions(second);
      assert.equal(published.length, 2);
      assert.deepEqual(published.find(e => e.version === first.edition), initial);
      assert.equal(published.find(e => e.version === second.edition).solutions[second.taskVersion].answer, transfer.answer);
      assert.deepEqual(await sessions(first), [before]);
      assert.deepEqual(await journal(first), turns);

      // Change only the approved reading. The goal and immutable original
      // still contain the old quote, so matching their hashes is insufficient.
      const owner = { userId: second.userId, subjectId: second.subjectId };
      const witness = state.objective.criteria[0].evidence[0];
      const [{ version: subjectVersion, revisionId }] = await db.select().from(t.subjects).where(eq(t.subjects.id, second.subjectId));
      const originals = () => db.transaction(async tx =>
        (await objectiveMaterial(tx, owner, [state.objective.conceptID], { revisionID: revisionId })).originals);
      assert.equal((await originals()).size, 1);
      if (name === "scale") await db.transaction(async tx => {
        const sourceId = witness.sourceID;
        // A nearby passage can have perfectly legible text while being
        // explicitly excluded by the reviewer. Apply the same decision to
        // neighboring prose, ancestry and sketch descriptions.
        const loc = and(eq(t.passages.userId, owner.userId), eq(t.passages.subjectId, owner.subjectId),
          eq(t.passages.sourceId, sourceId), eq(t.passages.id, witness.segmentID));
        await tx.update(t.passages).set({ ordinal: 3, page: 1, section: "Excluded heading" }).where(loc);
        const row = { ...owner, sourceId, page: 1, section: "Excluded heading" };
        await tx.insert(t.passages).values([
          { ...row, id: "omitted", ordinal: 1, text: "Excluded text", reading: { method: "text", role: "body", parentID: null } },
          { ...row, id: "picture", ordinal: 2, text: "Area counts unit squares in a scaled copy.",
            reading: { method: "vision", role: "figure", parentID: null } },
        ]);
        const context = async () => {
          const material = await objectiveMaterial(tx, owner, [state.objective.conceptID], { revisionID: revisionId });
          assert.equal(material.context.size, 1);
          return [...material.context.values()][0];
        };
        assert.deepEqual((await context()).previous, []);
        assert.equal((await context()).section, null);
        const sketch = { ...state, settings: { ...state.settings, scope: "further" } };
        assert.deepEqual(await sketchFigures(tx, owner, sketch), []);
        await tx.update(t.passages).set({ reading: { method: "text", role: "body", parentID: "omitted" } }).where(loc);
        assert.equal((await context()).parent, null);
      });
      const materialID = state.sourcePin.items[0].id;
      const change = name === "lever" ? { archived: true } :
        { edit: { id: materialID, ...(name === "scale" ? { role: "solution" } :
          { corrections: [{ segmentID: witness.segmentID, text: "A corrected reading." }] }) } };
      const endpoint = change.archived ? "sources/" + witness.sourceID : "materials";
      const edit = () => app.inject({ method: "PATCH", headers,
        url: "/api/v1/subjects/" + second.subjectId + "/" + endpoint,
        payload: { operationID: randomUUID(), expectedVersion: subjectVersion, ...change } });
      let changed;
      if (change.archived) {
        // Archive between source preparation and dispatch. The subject
        // changes without modifying the group's own claim stamp.
        const match = eq(t.objectiveGroups.subjectId, second.subjectId);
        const [prior] = await db.select().from(t.objectiveGroups).where(match);
        await db.update(t.objectiveGroups).set({ status: "stale", data: { ...prior.data, stamp: revisionId } }).where(match);
        // claim() requires a strictly earlier timestamp, even if the
        // insert and claim happen in the same millisecond.
        const [queued] = await db.insert(t.jobs).values({ ...owner, kind: "prepareObjectives", selection: state.selection,
          availableAt: new Date(Date.now() - 1000),
          input: { revisionID: revisionId, scope: { [prior.conceptId]: revisionId } } }).returning();
        const queue = new JobQueue(db);
        const report = queue.report.bind(queue);
        queue.report = async (...args) => { await report(...args); changed = await edit(); };
        const job = await queue.claim();
        assert.ok(job);
        assert.equal(job.id, queued.id);
        await prepareObjectives(db, { respond() { assert.fail("Unexpected model request"); } }, queue, job, new AbortController().signal);
        const [done] = await db.select().from(t.jobs).where(eq(t.jobs.id, job.id));
        assert.equal(done.progress.superseded, 1);
        assert.equal(done.status, "completed");
      } else changed = await edit();
      assert.equal(changed.statusCode, 200, changed.body);
      assert.equal((await originals()).size, 0);
      if (!change.archived) {
        const [group] = await db.select().from(t.objectiveGroups).where(eq(t.objectiveGroups.subjectId, second.subjectId));
        assert.equal(group.status, "stale");
        assert.equal(group.data.stamp, changed.json().revisionID);
      }
      const stale = await request(second);
      assert.equal(stale.outdated, true);
      assert.equal(stale.livePlan, null);
      assert.equal(stale.liveBrief, null);
      assert.deepEqual(stale.objective.criteria[0].evidence, []);
      assert.ok(stale.history.every(message => !message.citations.length));
      assert.deepEqual(stale.history.map(m => m.text), follow.page.history.map(m => m.text));
      const retry = await app.inject({ method: "POST", headers,
        url: "/api/v1/tutor/sessions/" + second.sessionId + "/voice?dialogue=live&plan=focused",
        payload: { expectedVersion: 1, sdp, dcid: follow.page.liveChannelID } });
      assert.equal(retry.statusCode, 409, retry.body);
      assert.equal(retry.json().code, "TUTOR_STALE");
      assert.deepEqual(await journal(first), turns);
    });
    await suite.test("an assessed skill opens only from its current section and objective", async () => {
      const { lesson, resource } = courses.scale;
      const remoteAddress = "127.0.0.2";
      const f = await makeFixture(app, db, lesson, { email: "skill@example.test", resource, remoteAddress });
      const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin }, remoteAddress,
        payload: { email: f.email, password: f.password } });
      assert.equal(login.statusCode, 200);
      const headers = { origin, authorization: "Bearer " + login.headers["set-auth-token"] };
      const subject = "/api/v1/subjects/" + f.subjectId;
      const { items } = (await app.inject({ url: subject + "/materials", headers })).json();
      const selected = items.find(row => row.editable && row.objectives.some(g => g.id === f.objectiveID));
      const skill = { id: selected.id, version: selected.version, objectiveVersion: f.objectiveVersion };
      const [{ state }] = await sessions(f);
      const start = request => app.inject({ method: "POST", url: subject + "/tutor/sessions", headers, payload: {
        topicID: null, conceptID: null, objectiveID: f.objectiveID, sourceIDs: [], mode: "topic",
        selection: state.selection, question: "", gapCriterionID: null, scope: "required",
        practice: "adaptive", feedback: "supportive", operationID: randomUUID(), skill: request,
      } });
      for (const mismatch of [{ id: randomUUID() }, { version: "f".repeat(64) }, { objectiveVersion: "e".repeat(64) }]) {
        const rejected = await start({ ...skill, ...mismatch });
        assert.equal(rejected.statusCode, 409, rejected.body);
        assert.equal(rejected.json().code, "TUTOR_STALE");
      }
      const opened = await start(skill);
      assert.equal(opened.statusCode, 200, opened.body);
      const [{ state: result }] = await sessions({ ...f, sessionId: opened.json().sessionID });
      assert.equal(result.objective.id, f.objectiveID);
      assert.equal(result.objective.version, f.objectiveVersion);
      assert.ok(result.sourcePin.items.some(p => p.id === skill.id && p.version === skill.version));
      assert.equal(result.guide, undefined);
      assert.equal(result.settings.skill, undefined);
    });
    await suite.test("a whole prepared unit keeps every objective eligible and starts each lesson with its own exercise", async () => {
      const owner = randomUUID();
      await db.insert(t.user).values({ id: owner, email: owner + "@example.test", name: "Course fixture" });
      const { subject } = await new LibraryService(db).create(owner, randomUUID(), "Psychology", "ap-psychology");
      const stored = await db.select().from(t.entities).where(eq(t.entities.subjectId, subject.id));
      const unit = stored.find(row => row.kind === "topic" && row.record.fields.parentID === null);
      const scope = { topicID: unit.id, conceptID: null, objectiveID: null, sourceIDs: [], query: "" };
      const { objectives } = await tutorCatalog(db, owner, subject.id, scope, "start");
      const expected = topics.flatMap(topic => topic.objectives.map(o => o.code));
      assert.deepEqual(objectives.map(goal => goal.courseKey).sort(), expected);
      let handoff;
      const tutor = new TutorService(db, {
        vault: new CredentialVault(),
        async createTutorVoiceSession(_owner, _sdp, context) {
          handoff = tutorLiveSession(context);
          return { sessionID: "fixture", contextBytes: 1000, model: "fixture" };
        },
      });
      const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "gpt-6.1-terra", reasoning: "medium" };
      for (const goal of objectives) {
        const { topic, spec } = courseEntry(goal);
        const { prepared, teacher } = coursePlan(goal);
        const topicID = stored.find(row => row.kind === "topic" && row.record.fields.name === topic.topic).id;
        const input = tutorStartSchema.parse({ operationID: randomUUID(), topicID, conceptID: null, objectiveID: goal.id,
          sourceIDs: [], mode: "topic", question: "", gapCriterionID: null, selection, voiceVersion: "0.5.2",
          scope: "further", feedback: "direct", practice: "adaptive", guidedTopic: true,
          activityControls: true, workspaceControls: true, curveControls: true });
        const start = await tutor.start(owner, subject.id, input, AbortSignal.timeout(10000));
        const view = await tutor.presentation(owner, start.sessionID);
        assert.equal(view.objective.courseKey, goal.courseKey);
        assert.equal(view.board.instructions, spec.visual.plan.description);
        assert.equal(view.liveAdviser, true);
        await tutor.voice(owner, start.sessionID, start.version, "fixture", AbortSignal.timeout(10000),
          true, true, undefined, "local", true);
        const context = handoff.input.flatMap(m => m.content.map(c => c.text)).join("\n");
        const plan = JSON.parse(context.split("\n").find(s => s.startsWith("Private teaching plan ")).slice("Private teaching plan ".length));
        assert.equal(plan.teacher.independentUse, teacher.independentUse);
        assert.equal(plan.exercise.target, teacher.independentUse);
        assert.equal(plan.exercise.possibleTransfer, prepared.afterHelp);
        assert.ok(context.includes(spec.reference.boardInterpretation), goal.courseKey);
        assert.ok(!JSON.stringify(view.board).includes(spec.reference.boardInterpretation));
      }
    });
    await suite.test("AP Physics 2 installs alongside Psychology and every Unit 9 objective launches through the API", async () => {
      const remoteAddress = "127.0.0.3";
      const { email, password } = await makeFixture(app, db, courses.scale.lesson, { email: "physics@example.test", remoteAddress });
      const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin }, remoteAddress,
        payload: { email, password } });
      assert.equal(login.statusCode, 200);
      const headers = { origin, authorization: "Bearer " + login.headers["set-auth-token"] };
      async function request(path, payload, expected = 200) {
        const reply = await app.inject({ method: payload ? "POST" : "GET", url: "/api/v1/" + path, headers, payload, remoteAddress });
        assert.equal(reply.statusCode, expected, reply.body);
        return reply.json();
      }
      await request("subjects", { operationID: randomUUID(), name: "Unknown", course: "ap-physics-3" }, 400);
      const psych = await request("subjects", { operationID: randomUUID(), name: "Psychology", course: "ap-psychology" });
      const existing = "subjects/" + psych.subject.id + "/snapshot";
      const before = await request(existing);
      const physics = { operationID: randomUUID(), name: "My thermodynamics", course: "ap-physics-2" };
      const { subject } = await request("subjects", physics);
      assert.equal(subject.name, physics.name);
      assert.equal((await request("subjects", physics)).subject.id, subject.id);
      const root = "subjects/" + subject.id;
      const { entries, sources } = await request(root + "/snapshot");
      assert.deepEqual(sources.map(s => s.title), ["Knowledge · AP Physics 2 course notes"]);
      const unit = entries.find(r => r.kind === "topic" && r.fields.parentID === null);
      assert.equal(unit.fields.name, "Unit 9 · Thermodynamics");
      const published = entries.filter(r => r.kind === "topic" && r.fields.parentID === unit.id);
      assert.equal(published.length, 6);
      assert.ok(published.every(r => r.fields.courseID === physics.course));
      const catalog = topicID => request(root + "/tutor/catalog", { topicID, conceptID: null, objectiveID: null, sourceIDs: [], query: "" });
      const { objectives } = await catalog(unit.id);
      assert.deepEqual(objectives.map(g => g.courseKey).sort(),
        ["9.1.A", "9.1.B", "9.2.A", "9.3.A", "9.4.A", "9.4.B", "9.5.A", "9.5.B", "9.6.A"]);
      const selection = { funding: "chatgpt", connectionID: randomUUID(), model: "gpt-6.1-terra", reasoning: "medium" };
      async function launch(topicID, objectiveID) {
        const start = await request(root + "/tutor/sessions", { operationID: randomUUID(), topicID,
          conceptID: null, objectiveID, sourceIDs: [], mode: "topic", question: "", gapCriterionID: null,
          selection, voiceVersion: "0.6.2", scope: "further", feedback: "direct", practice: "adaptive",
          guidedTopic: true, activityControls: true, workspaceControls: true, curveControls: true });
        const view = await request("tutor/sessions/" + start.sessionID);
        assert.equal(view.outdated, false);
        assert.equal(view.liveAdviser, true);
        assert.equal(view.liveIllustrations, true);
        assert.ok(view.objective.criteria.every(c => c.evidence.length && c.evidence.every(e => e.sourceID === sources[0].id)));
        return view.objective.courseKey;
      }
      for (const { id: topicID, fields } of published) {
        const goals = (await catalog(topicID)).objectives;
        const expected = objectives.filter(g => courseEntry(g).topic.topic === fields.name);
        assert.deepEqual(goals.map(g => g.id).sort(), expected.map(g => g.id).sort());
        // The iOS topic shortcut leaves the initial objective to the lesson planner.
        const first = await launch(topicID, null);
        assert.ok(goals.some(g => g.courseKey === first));
        for (const goal of goals.filter(g => g.courseKey !== first)) {
          assert.equal(await launch(topicID, goal.id), goal.courseKey);
        }
      }
      const after = await request(existing);
      assert.deepEqual(after.subject, before.subject);
      assert.deepEqual(after.entries, before.entries);
      assert.deepEqual(after.sources, before.sources);
    });
    assertOffline();
    assert.equal(networkAudit().livePosts, Object.keys(courses).length * 2);
    assert.equal(networkAudit().responsePosts, 0);
  });
