// bash tests/tutor-live/local.sh --review-test
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { diagnosticAudio } from "../../infra/scripts/tutor-audio.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as tables from "../../packages/backend/dist/schema.js";
import { newLesson, problemOpening } from "../../packages/backend/dist/tutor-lesson.js";
import { TutorRecordings, diagnosticAudioReview } from "../../packages/backend/dist/tutor-recordings.js";
import { CredentialVault } from "../../packages/backend/dist/ai.js";
import { recordingBuffer } from "../../packages/backend/dist/tutor-recording-buffer.js";
import { assessLesson, reviewedProfile } from "../../packages/backend/dist/tutor-lesson-profile.js";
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
    await t.test("written assessment includes early exchanges and omits withdrawn and revised captions", async () => {
      const id = randomUUID();
      const rows = [
        { ...turn, version: 1, action: "start", payload: { messages: state.history } },
        caption(2, "student", "An earlier interpretation.", { phraseID }),
        caption(3, "student", "My initial hypothesis.", { phraseID, revision: 2 }),
        caption(4, "student", "Retracted answer."),
        { ...turn, version: 5, action: "live", payload: { messages: [], retiredVoice: 4 } },
        ...Array.from({ length: 42 }, (_, i) => caption(i + 6, "tutor", "Context " + i)),
        caption(48, "student", "My final prediction."), { ...finish, version: 49 },
      ];
      await db.insert(tables.tutorSessions).values({ ...session, id, finished: true, version: 49 });
      await db.insert(tables.tutorTurns).values(rows.map(row => ({ ...row, sessionId: id })));
      const ai = { async respond(...args) {
        const [lesson] = JSON.parse(args[4][0].content);
        const students = lesson.conversation.filter(m => m.role === "student");
        assert.deepEqual(students.map(m => m.text), ["My initial hypothesis.", "My final prediction."]);
        return { text: JSON.stringify({ observations: [{ title: "Angles", observation: "Compared",
          refs: students.map(m => m.ref) }] }) };
      } };
      const profile = await assessLesson(db, ai, { ...owner, sessionId: id, members: [{ id, version: 49, code: "3.2.A" }],
        createdAt: new Date() }, "fake", AbortSignal.timeout(2000), async () => {});
      assert.deepEqual(profile.observations[0].evidence.map(e => e.version), [3, 48]);
    });
    await t.test("16m32s of two-channel audio survives capture and produces one linked review", async () => {
      const id = randomUUID();
      const timed = (version, role, text, startMs) => ({
        ...caption(version, role, text, { startMs, endMs: startMs + 900 }), sessionId: id,
      });
      await db.insert(tables.tutorSessions).values({ ...session, id, finished: true, version: 6,
        updatedAt: new Date(Date.now() - 10_000) });
      await db.insert(tables.tutorTurns).values([
        { ...turn, sessionId: id, version: 1, action: "start", payload: { messages: state.history, board: reply.board } },
        timed(2, "tutor", reply.text, 1000), timed(3, "student", "The mirror face.", 250_000),
        timed(4, "tutor", "Which line is perpendicular?", 498_000),
        timed(5, "student", "The normal.", 980_000), { ...finish, sessionId: id },
      ]);
      process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
      const socket = new EventEmitter();
      socket.terminate = () => {};
      const pair = () => [createHash("sha256"), createHash("sha256")];
      const sent = pair(), received = pair(), durations = [];
      const reviews = new TutorRecordings(db, { vault: new CredentialVault(), tutorRecordingSocket: async () => socket,
        async respond(...args) {
          await args.at(-1)();
          const parts = args[4][0].content;
          const { calls, moments } = JSON.parse(parts.at(-1).text);
          durations.push(calls[0].durationMs);
          const tracks = parts.filter(p => p.type === "input_audio");
          assert.equal(tracks.length, 2);
          for (const [i, track] of tracks.entries()) {
            const pcm = Buffer.from(track.audio_url.split(",")[1], "base64");
            assert.equal(pcm.length, calls[0].durationMs * 48);
            assert.ok(pcm.length * 2 <= 64 * 1024 * 1024);
            received[i].update(pcm);
          }
          const learner = moments.find(m => m.role === "learner");
          const result = { title: "Angles", observation: learner.text, goals: [1], moments: [learner.id],
            audio: [{ call: 1, startMs: learner.startMs, endMs: learner.endMs }] };
          return { text: JSON.stringify({ observations: [result] }), inputTokens: 10, outputTokens: 2 };
        } });
      await reviews.enroll(db, owner.userId, owner.subjectId, id);
      const { id: recordingID } = await reviews.inspect(owner.userId, id);
      const buffer = recordingBuffer(db);
      assert.ok(await reviews.capture.connect(owner.userId, owner.subjectId, id, id, "fake", { recordingID, streamID }));
      const capture = reviews.capture.active.get(recordingID + "/" + streamID);
      for (let ms = 0; ms < 992_000; ms += 8000) {
        // Even hard-to-compress audio on both tracks must fit the transient buffer.
        const [audio, delta] = sent.map(hash => {
          const bytes = randomBytes(8000 * 48);
          hash.update(bytes);
          return bytes.toString("base64");
        });
        socket.emit("message", JSON.stringify({ type: "session.input_audio.append", audio }));
        socket.emit("message", JSON.stringify({ type: "session.output_audio.delta", start_ms: ms, end_ms: ms + 8000, delta }));
        await capture.tail;
      }
      socket.emit("message", JSON.stringify({ type: "session.closed" }));
      await capture.stop(null);
      assert.ok(buffer.has(recordingID));
      const controller = new AbortController();
      const worker = reviews.run(controller.signal);
      try {
        const deadline = AbortSignal.timeout(30_000);
        let report;
        do {
          await delay(50, undefined, { signal: deadline });
          report = await reviews.inspect(owner.userId, id);
        } while (["collecting", "preparing", "assessing"].includes(report.status));
        assert.equal(report.status, "complete", report.issue);
        assert.deepEqual(durations, [498_000, 494_000]);
        assert.deepEqual(received.map(h => h.digest("hex")), sent.map(h => h.digest("hex")));
        assert.equal(report.runs.length, 1);
        const [run] = report.runs;
        assert.deepEqual(run.observations.map(o => o.audio[0].startMs), [250_000, 980_000]);
        const profile = reviewedProfile([{ id }], report.context, run);
        assert.deepEqual(profile.observations.map(o => o.evidence[0].version), [3, 5]);
        assert.equal(buffer.has(recordingID), false);
        assert.equal((await db.select().from(tables.tutorRecordingParts)).length, 0);
      } finally { controller.abort(); await worker; }
    });
    await t.test("diagnostic audio survives restart, failure and retry beyond 30 minutes until explicitly deleted", async () => {
      const { userId, subjectId } = owner, id = randomUUID();
      const socket = new EventEmitter();
      socket.terminate = () => {};
      const fixtureAI = { vault: new CredentialVault(), tutorRecordingSocket: async () => socket };
      const service = new TutorRecordings(db, fixtureAI);
      assert.equal(diagnosticAudioReview(userId), false);
      process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER = userId;
      assert.equal(diagnosticAudioReview(randomUUID()), false);
      await db.insert(tables.tutorSessions).values({ ...session, id, finished: true, version: 6,
        updatedAt: new Date(Date.now() - 10_000) });
      await db.insert(tables.tutorTurns).values([
        { ...turn, sessionId: id, version: 1, action: "start", payload: { messages: state.history, board: reply.board } },
        { ...caption(2, "student", "First idea.", { startMs: 200, endMs: 245 }), sessionId: id },
        { ...caption(5, "student", "Last idea.", { startMs: 1_910_000, endMs: 1_910_100 }), sessionId: id },
        { ...finish, sessionId: id },
      ]);
      await service.enroll(db, userId, subjectId, id);
      delete process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER;
      const summary = await service.summary(db, userId, subjectId, id);
      const recordingID = summary.id;
      assert.ok(summary.retainsAudio && summary.diagnosticAudioReview && summary.notebookReview);
      await db.insert(tables.tutorLessonProfiles).values({ ...owner, sessionId: id, reviewId: recordingID,
        status: "superseded", members: [{ id, version: 6, code: "3.2.A" }] });
      assert.ok(await service.capture.connect(userId, subjectId, id, id, "fake", { recordingID, streamID }));
      const capture = service.capture.active.get(recordingID + "/" + streamID);
      const first = randomBytes(48 * 1000), last = randomBytes(48 * 1000);
      socket.emit("message", JSON.stringify({ type: "session.input_audio.append", audio: first.toString("base64") }));
      socket.emit("message", JSON.stringify({ type: "session.output_audio.delta", start_ms: 0, end_ms: 1000,
        delta: first.toString("base64") }));
      capture.flush();
      await capture.tail;
      const parts = () => db.select().from(tables.tutorRecordingParts)
        .where(eq(tables.tutorRecordingParts.recordingId, recordingID));
      const [sealed] = await parts();
      assert.ok(sealed.sealed && !sealed.sealed.includes(first.toString("base64").slice(0, 40)));
      socket.emit("message", JSON.stringify({ type: "session.output_audio.delta", start_ms: 1_910_000,
        end_ms: 1_911_000, delta: last.toString("base64") }));
      await capture.stop(null);
      await service.capture.close();
      assert.equal((await parts()).length, 2);
      // A replacement process has a different owner, and no in-memory media.
      const fresh = drizzle(pool, { schema: tables });
      let requests = 0;
      const restored = new TutorRecordings(fresh, { ...fixtureAI, async respond(...args) {
        await args.at(-1)();
        if (++requests === 2) throw Error("Provider failed after the first section");
        const content = args[4][0].content;
        const { moments } = JSON.parse(content.at(-1).text);
        const observations = moments.filter(m => m.role === "learner").map(m => ({
          title: "Angles", observation: m.text, goals: [1], moments: [m.id], audio: [],
        }));
        return { text: JSON.stringify({ observations }), inputTokens: 10, outputTokens: 2 };
      } });
      const run = async () => {
        const controller = new AbortController();
        const worker = restored.run(controller.signal);
        try {
          const deadline = AbortSignal.timeout(30_000);
          for (;;) {
            const report = await restored.inspect(userId, id);
            if (!["collecting", "queued", "preparing", "assessing"].includes(report.status)) return report;
            await delay(50, undefined, { signal: deadline });
          }
        } finally { controller.abort(); await worker; }
      };
      const failed = await run();
      assert.equal(failed.status, "failed");
      assert.equal(failed.issue, "provider");
      assert.equal(failed.runs[0].observations, undefined);
      assert.ok(failed.retainsAudio && failed.streams[0].hasLearner && failed.streams[0].hasTutor);
      const clip = (who, track, from) => restored.playback(who, id, recordingID, streamID, track, from, from + 1000);
      await assert.rejects(clip(randomUUID(), "learner", 0));
      assert.ok((await clip(userId, "learner", 0)).subarray(44).equals(first));
      assert.ok((await clip(userId, "tutor", 1_910_000)).subarray(44).equals(last));
      const readDiagnostic = (...args) => diagnosticAudio({ db: fresh, pool }, args);
      process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER = randomUUID();
      assert.deepEqual(JSON.parse(await readDiagnostic()), []);
      await assert.rejects(readDiagnostic(id, "1", "tutor", "1910000", "1911000"));
      process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER = userId;
      assert.equal(JSON.parse(await readDiagnostic())[0].session_id, id);
      assert.ok((await readDiagnostic(id, "1", "tutor", "1910000", "1911000")).subarray(44).equals(last));
      delete process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER;
      await restored.replay(userId, id, recordingID, 1);
      await assert.rejects(restored.replay(userId, id, recordingID, 1));
      const complete = await run();
      assert.equal(complete.status, "complete");
      assert.equal(complete.runs.length, 2);
      assert.equal(complete.runs[1].sections, 4);
      assert.deepEqual(complete.runs[1].observations.map(o => o.moments), [[2], [3]]);
      const [profile] = await db.select().from(tables.tutorLessonProfiles).where(eq(tables.tutorLessonProfiles.sessionId, id));
      assert.equal(profile.status, "queued");
      assert.equal(profile.attempts, 0);
      await restored.prune();
      assert.ok((await clip(userId, "tutor", 1_910_000)).subarray(44).equals(last));
      await restored.remove(userId, id, recordingID);
      assert.equal((await parts()).length, 0);
      await assert.rejects(clip(userId, "learner", 0));
      assert.equal((await restored.inspect(userId, id)).available, false);
    });
    await t.test("a disconnect saves the tail and allows a second call after a restart", async () => {
      const { userId, subjectId } = owner, id = randomUUID();
      const service = database => {
        const socket = new EventEmitter();
        socket.terminate = () => {};
        return { socket, reviews: new TutorRecordings(database, {
          vault: new CredentialVault(), tutorRecordingSocket: async () => socket,
        }) };
      };
      const first = service(db);
      await db.insert(tables.tutorSessions).values({ ...session, id, finished: true, version: 6 });
      await db.insert(tables.tutorTurns).values([
        { ...turn, sessionId: id, version: 1, action: "start", payload: { messages: state.history, board: reply.board } },
        { ...finish, sessionId: id },
      ]);
      process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER = userId;
      try { await first.reviews.enroll(db, userId, subjectId, id); }
      finally { delete process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER; }
      const { id: recordingID } = await first.reviews.inspect(userId, id);
      const record = async ({ socket, reviews }, reason) => {
        const streamID = randomUUID(), audio = randomBytes(4800);
        assert.ok(await reviews.capture.connect(userId, subjectId, id, id, "fake", { recordingID, streamID }));
        socket.emit("message", JSON.stringify({ type: "session.input_audio.append", audio: audio.toString("base64") }));
        socket.emit("message", JSON.stringify({ type: "session.output_audio.delta", start_ms: 0, end_ms: 100,
          delta: audio.toString("base64") }));
        await reviews.capture.active.get(recordingID + "/" + streamID).stop(reason);
        await reviews.capture.close();
        return { streamID, audio };
      };
      const before = await record(first, "disconnected");
      const second = service(drizzle(pool, { schema: tables }));
      const progress = await second.reviews.summary(db, userId, subjectId, id);
      assert.equal(progress.status, "collecting");
      assert.ok(progress.problem);
      const after = await record(second, null);
      const report = await second.reviews.inspect(userId, id);
      assert.deepEqual(report.streams.map(s => s.issue), ["disconnected", null]);
      for (const { streamID, audio } of [before, after]) for (const track of ["learner", "tutor"]) {
        const wav = await second.reviews.playback(userId, id, recordingID, streamID, track, 0, 100);
        assert.ok(wav.subarray(44).equals(audio));
      }
      await second.reviews.remove(userId, id, recordingID);
    });
    assertOffline();
    assert.equal(networkAudit().livePosts + networkAudit().responsePosts, 0);
  });
