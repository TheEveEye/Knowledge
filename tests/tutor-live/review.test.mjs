// bash tests/tutor-live/local.sh --review-test
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as tables from "../../packages/backend/dist/schema.js";
import { newLesson, problemOpening } from "../../packages/backend/dist/tutor-lesson.js";
import { reviewLesson } from "./review.mjs";

const local = /^\/tmp\/tutor-live\.[A-Za-z0-9]+$/u.test(process.env.DB_HOST);
test("the rehearsal reviews only the finished journal and keeps the learner's evidence separate from grades",
  { skip: !local && "Use local.sh --review-test with the disposable database" }, async t => {
    const { networkAudit, assertOffline } = await import("./offline.mjs");
    const pool = new pg.Pool({ host: process.env.DB_HOST, user: process.env.DB_USER, database: process.env.DB_NAME });
    t.after(() => pool.end());
    const db = drizzle(pool, { schema: tables });
    const owner = { userId: randomUUID(), subjectId: randomUUID() };
    const sessionId = randomUUID(), previous = randomUUID(), streamID = randomUUID(), phraseID = randomUUID();
    const fixture = { ...owner, sessionId, hiddenProfile: "private-profile" };
    const conceptID = randomUUID(), title = "Optics", meaning = "Identify the reference line for an angle of incidence.";
    const goal = { id: "goal", version: "private-version", title, teachingIntent: meaning,
      conceptID, conceptIDs: [conceptID], prerequisiteConceptIDs: [],
      criteria: [{ id: "reference", meaning, evidence: [{ quote: "Measure from the normal." }] }] };
    const reply = problemOpening(goal, false, null);
    reply.board.instructions = reply.text = "Which line will you measure from?";
    const state = newLesson({ mode: "topic", question: "", sourceIDs: [], voiceVersion: "0.2.3",
      selection: { funding: "chatgpt", model: "fixture", reasoning: "automatic", connectionID: randomUUID() } }, goal, reply);
    state.current.draft = "private-draft";
    state.resources = { aids: [], examples: [{ answer: "private-key" }] };
    const session = { ...owner, objectiveId: goal.id, objectiveVersion: goal.version, state };
    const turn = { ...owner, sessionId, objectiveId: goal.id, objectiveVersion: goal.version, boardId: reply.board.id };
    const finish = { ...turn, action: "finish", version: 6, payload: { messages: [] } };
    function caption(version, role, text, extras = {}) {
      // These captions span much longer than the actual test run.
      const live = { streamID, phraseID: randomUUID(), promptVersion: 1, revision: 1,
        startMs: version * 500_000, endMs: version * 500_000 + 900, ...extras };
      return { ...turn, version, action: "live", observations: [{ evidence: "private-grade" }],
        payload: { streamID, inputAction: "voice", questionID: 2, messages: [{ version, role, text, live }],
          ...(role === "student" && { speech: { contextVersions: [], question: reply.text } }) } };
    }

    await db.insert(tables.user).values({ id: owner.userId, name: "Synthetic", email: "review@example.test" });
    await db.insert(tables.subjects).values({ userId: owner.userId, id: owner.subjectId, name: title,
      normalizedName: "optics", version: 1, revisionId: randomUUID() });
    await db.insert(tables.entities).values({ ...owner, id: conceptID, kind: "concept", record: { fields: { name: title } } });
    await db.insert(tables.tutorSessions).values([{ ...session, id: previous, finished: true, version: 6 },
      { ...session, id: sessionId, version: 5 }]);
    await db.insert(tables.tutorTurns).values([
      { ...turn, sessionId: previous, version: 1, action: "start", payload: { messages: [{ role: "student", text: "private-prior" }] } },
      { ...finish, sessionId: previous },
      { ...turn, version: 1, action: "start", payload: { messages: state.history, board: reply.board } },
      caption(2, "tutor", reply.text),
      caption(3, "student", "The mirror face.", { phraseID }),
      caption(4, "student", "I meant the normal.", { phraseID, revision: 2 }),
      caption(5, "student", "Forty degrees?", { uncertain: true }),
    ]);

    let exchanges = 0;
    const run = (response, target = fixture) => reviewLesson({ db, pool, fixture: target, exchange: async (role, packet) => {
      exchanges++;
      assert.equal(role, "grader");
      assert.deepEqual(Object.keys(packet).sort(), ["context", "instructions", "schema"]);
      assert.match(packet.instructions, /No grades/u);
      assert.match(packet.instructions, /audio as \[\]/u);
      assert.ok(packet.schema.properties.observations);
      const { context } = packet;
      const encoded = JSON.stringify(context);
      for (const value of ["private-", owner.userId, sessionId, streamID, phraseID, "startMs", "endMs"]) {
        assert.ok(!encoded.includes(value));
      }
      assert.deepEqual(context.calls, []);
      assert.equal(context.moments[2].retired, true);
      assert.equal(context.moments[3].precedingQuestionMoment, 2);
      assert.equal(context.moments[4].uncertain, true);
      // A role cannot change the evidence used to verify its own output.
      context.moments[2].retired = false;
      return response;
    } });
    await assert.rejects(run({ observations: [] }), /finished synthetic lesson/u);
    await db.update(tables.tutorSessions).set({ finished: true, version: 6 }).where(eq(tables.tutorSessions.id, sessionId));
    await db.insert(tables.tutorTurns).values(finish);
    await assert.rejects(run({}, { ...fixture, userId: randomUUID() }), /finished synthetic lesson/u);
    assert.equal(exchanges, 0);

    const observation = { title: "Reference line", observation: "The learner specified the normal.",
      moments: [2, 4], goals: [1], audio: [] };
    const mixed = await run({ observations: [observation, { ...observation, moments: [5] },
      { ...observation, moments: [3] }, { ...observation, moments: [2] }, { ...observation, moments: [99] },
      { ...observation, goals: [2] }, { ...observation, audio: [{ call: 1, startMs: 1, endMs: 2 }] }] });
    assert.equal(mixed.status, "complete");
    assert.equal(mixed.withheld, 5);
    assert.equal(mixed.observations.length, 2);
    assert.equal(mixed.evidence.moments[2].retired, true);
    assert.deepEqual(mixed.carry.map(o => o.moments), [[2, 4]]);
    assert.doesNotMatch(JSON.stringify(mixed), /private-/u);
    const unmatched = await run({ observations: [{ ...observation, moments: [2] }] });
    assert.equal(unmatched.status, "failed");
    assert.equal(unmatched.withheld, 1);
    assert.equal((await run({ observations: [] })).status, "complete");
    assert.equal((await run({ observations: [{ ...observation, grade: 4 }] })).status, "failed");
    assert.equal((await run("x".repeat(500_001))).status, "failed");
    assert.equal(exchanges, 5);
    assert.deepEqual((await pool.query(`
      select (select count(*) from knowledge.ai_requests)::int as requests,
             (select count(*) from knowledge.tutor_recordings)::int as recordings,
             (select count(*) from knowledge.tutor_turns)::int as turns`)).rows[0],
      { requests: 0, recordings: 0, turns: 8 });
    assertOffline();
    assert.equal(networkAudit().livePosts + networkAudit().responsePosts, 0);
  });
