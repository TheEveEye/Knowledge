// bash tests/tutor-live/local.sh --resources-test
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../../apps/api/dist/app.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";
import * as t from "../../packages/backend/dist/schema.js";
import { subjectStudy } from "../../packages/backend/dist/study-resources.js";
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
    });
    assertOffline();
    assert.equal(networkAudit().livePosts, Object.keys(courses).length * 2);
    assert.equal(networkAudit().responsePosts, 0);
  });
