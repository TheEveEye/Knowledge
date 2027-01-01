import assert from "node:assert/strict";
import { setLocalResponder } from "./offline.mjs";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { checkPaper, play, speech } from "./media.mjs";
import { TextPeer, textOffer, until } from "./peer.mjs";
import { setTimeout as delay } from "node:timers/promises";

import { valid, journey, invalid } from "./plans.mjs";

export async function simctl(id, args, extra = {}) {
  const running = spawnSync("pgrep", ["-lx", "xcodebuild"], { encoding: "utf8" });
  assert.equal(running.status, 1, "Check active builds before using CoreSimulator");
  const { stdout } = await promisify(execFile)("xcrun", ["simctl", args[0], id, ...args.slice(1)], {
    env: { HOME: process.env.REHEARSAL_HOME, PATH: process.env.PATH, ...extra }, timeout: 30000, encoding: "utf8",
  });
  return stdout;
}

export function modelReply(plan) {
  const response = { status: "completed", output: [{ type: "message", content: [
    { type: "output_text", text: typeof plan === "string" ? plan : JSON.stringify(plan) },
  ] }] };
  return new Response("data: " + JSON.stringify({ type: "response.completed", response }) + "\n\n",
    { headers: { "content-type": "text/event-stream" } });
}

export async function launch({ device, fixture, port, live, retry = false, interactive = false }) {
  const directory = (await simctl(device, ["get_app_container", bundle, "data"])).trim() + "/tmp";
  assert.ok(directory.includes("/" + device + "/data/Containers/Data/Application/"));
  for (const name of ["retry", "learner.pcm", "finish", "ink.json", "control.json", "shared-page.png"]) rmSync(directory + "/" + name, { force: true });
  await simctl(device, ["launch", bundle], {
    SIMCTL_CHILD_REHEARSAL_PORT: String(port),
    ...(live instanceof TextPeer && {
      SIMCTL_CHILD_REHEARSAL_TEXT_KEY: live.key, SIMCTL_CHILD_REHEARSAL_TEXT_OFFER: textOffer,
    }),
    SIMCTL_CHILD_REHEARSAL_INTERACTIVE: interactive ? "1" : "0",
    SIMCTL_CHILD_REHEARSAL_RETRY: retry ? "1" : "0",
    SIMCTL_CHILD_KNOWLEDGE_LOCAL_API: "1", SIMCTL_CHILD_REHEARSAL_PASSWORD: fixture.password,
    SIMCTL_CHILD_REHEARSAL_SUBJECT: fixture.subjectId, SIMCTL_CHILD_REHEARSAL_SESSION: fixture.sessionId,
  });
  return directory;
}

const bundle = "dev.kiwiapps.Knowledge.Rehearsal";
export async function terminate(device, live) {
  try { await simctl(device, ["terminate", bundle]); } catch {}
  live.close();
}

export async function rehearse({ app, fixture, pool, device, scenario, topic, requests, trace, spec, port, folder }) {
  assert.match(device, /^[A-F0-9-]{36}$/);
  const cases = {
    valid: { plans: [valid], statuses: [200] },
    delegate: { plans: [valid], statuses: [200] },
    repair: { plans: [{ ...journey, operations: invalid.operations }, journey], statuses: [200] },
    rejected: { plans: [invalid, invalid], statuses: [400] },
    // Approximate observed latency. The errors are synthetic examples of
    // these status codes. The real rejected boards were never retained.
    retry: { plans: [{ ...valid, mode: "clarify", operations: [] }, invalid, invalid],
      statuses: [409, 400], delays: [4300, 7900, 10000] },
  };
  const test = spec ?? cases[scenario];
  const { plans, statuses } = test;
  const retry = test.retry ?? (scenario === "retry");
  let aborted = 0;
  const delegated = test.delegated ?? scenario === "delegate";
  const expectShown = test.expectedShown ?? (statuses.at(-1) === 200);
  const expectedReceipts = test.expectedReceipts ?? statuses.length;
  const expectedSaved = test.expectedSaved ?? (delegated ? [] : statuses.map(s => s === 200 ? "shown" : "unavailable"));
  const audio = process.env.REHEARSAL_AUDIO === "1";
  const interactive = Boolean(test.checkInk);
  if (interactive) assert.ok(!audio && !retry, "Ink controls require the interactive transcript channel");
  const line = audio ? speech : (role, words) => ({ role, words });
  const opening = await line("tutor", topic.prompt);
  const speechLine = await line("tutor", "Thanks. We can stop here.");
  const question = await line("student", topic.request);
  const continuation = test.whileDrawing && await line("tutor", test.whileDrawing);
  const learnerTail = test.learnerTail && await line("student", test.learnerTail.join(""));
  // Successive Tutor deltas form one caption, as in the interactive lesson.
  const response = await line("tutor", expectShown ? (topic.delegation ? " " : "") + topic.followUp : topic.fallback);
  const answer = await line("student", topic.answer);
  const finish = await line("student", test.finish ?? "You can finish the lesson now.");
  const attempts = [], faults = [];
  const live = audio ? new (await import("./audio.mjs")).AudioPeer() : new TextPeer(app.server);
  mkdirSync(folder, { recursive: true });
  const screen = folder + "/" + scenario + ".png";
  for (const suffix of [".failure.json", ".json", ".png"]) rmSync(folder + "/" + scenario + suffix, { force: true });
  const capture = (path = screen) => simctl(device, ["io", "screenshot", path]);
  const state = async () => (await pool.query("select state,finished,version from knowledge.tutor_sessions where id=$1",
    [fixture.sessionId])).rows[0];
  setLocalResponder(async (url, opts) => {
    try {
      assert.equal(opts.method, "POST");
      const body = JSON.parse(opts.body);
      if (url === "https://api.openai.com/v1/live/sessions") return await live.answer(body);
      assert.equal(url, "https://api.openai.com/v1/responses");
      if (test.adviser && !body.text) return modelReply(await test.adviser(body, opts.signal));
      assert.equal(body.text.format.name, "knowledge_tutor_visual");
      const input = JSON.parse(body.input[0].content);
      attempts.push(input);
      const plan = plans[attempts.length - 1];
      assert.ok(plan, "Unexpected extra model call");
      if (continuation && attempts.length === 1) {
        // Keep the result unavailable until the real journal has accepted
        // speech on the same connection. No timing assumption about rendering.
        await until("continuing speech saved during generation", async () =>
          (await state()).state.history.at(-1)?.text.includes((learnerTail ?? continuation).words.trim()));
      }
      const latency = test.delays?.[attempts.length - 1];
      if (latency) await delay(latency, undefined, { signal: opts.signal });
      return modelReply(plan);
    } catch (error) {
      if (opts.signal?.aborted && error.name === "AbortError" && aborted < (test.expectedAborts ?? 0)) {
        aborted++;
        throw error;
      }
      console.error("Script failed", error.message);
      faults.push(error);
      throw error;
    }
  });
  try {
    await app.listen({ host: "127.0.0.1", port });
    const directory = await launch({ device, fixture, port, live, retry, interactive });
    await until("Live event channel", () => {
      if (live.error || faults[0]) throw live.error ?? faults[0];
      return live.open;
    }, 25000);
    await play(live, directory, opening);
    await until("recorded question", async () => (await state()).version >= 2);
    let fragments = [];
    if (topic.invitation) {
      await play(live, directory, await line("student", topic.firstAnswer));
      await until("answer before invitation", async () => (await state()).state.history.at(-1)?.text === topic.firstAnswer);
      await play(live, directory, await line("tutor", topic.invitation));
      await until("invitation to ask questions", async () => (await state()).state.history.at(-1)?.text === topic.invitation);
      assert.equal((await state()).state.voiceDisplay?.retired, true, "Invitation must retire the original exercise");
    }
    if (delegated) {
      if (topic.delegation || learnerTail) {
        await play(live, directory, question);
        await until("learner before delegation", async () => (await state()).state.history.at(-1)?.text === question.words);
        if (topic.invitation) {
          const lesson = (await state()).state;
          assert.ok(!lesson.history.at(-1).live?.requestedVisual, "An ordinary question must not request a drawing");
          assert.equal(lesson.voiceDisplay?.retired, true, "Only the new Tutor setup should reopen the display");
        }
        if (topic.delegation) await play(live, directory, await line("tutor", topic.delegation));
      }
      live.emit({ type: "session.delegation.created", offset_ms: live.sent * 10,
        delegation: { id: "display-fixture", target: "client" } });
    } else {
      fragments = await play(live, directory, question, test.fragments ?? true, async count => {
        if (count === test.planAfterFragment) await until("initial request before late fragment", () => attempts.length > 0);
      });
    }
    if (continuation) {
      await until("drawing requested", () => attempts.length);
      const cue = await until("return to Live during generation", () => live.events.find(e =>
        e.type === "session.instructions.append" && e.content.includes("Continue teaching now")));
      if (delegated) assert.equal(cue.delegation_id, "display-fixture");
      assert.match(cue.content, /after display confirmation/);
      await play(live, directory, continuation);
      if (learnerTail) await play(live, directory, learnerTail, test.learnerTail);
    }
    if (test.afterRequest) await test.afterRequest({ live, directory, attempts, state, until, play, line, question, fragments });
    const confirmed = () => live.events.filter(e => /Drawing visible|Current visual confirmed|No new visual appeared/.test(e.content ?? e.instructions ?? ""));
    if (plans.length) await until("illustration request", () => attempts.length > 0);
    if (delegated && plans.length) assert.equal(attempts[0].speaker, "tutor");
    if (expectedReceipts) await until("visibility or failure receipt", () => confirmed().length > 0);
    else await until("saved request", async () => (await state()).state.history.some(m => m.role === "student" && m.text.includes(question.words)));
    if (retry) {
      assert.ok(live.heard(/No new visual appeared/));
      // Capture the failed state before invoking the same retry action.
      // Host OCR verifies both the message and the button in the pixels.
      if (test.phone) {
        const failed = folder + "/" + scenario + "-before.png";
        await simctl(device, ["io", "screenshot", failed]);
        await test.checkPaper(failed, false);
      }
      writeFileSync(directory + "/retry", "");
      await until("explicit button action", () => confirmed().length >= 2, 26000);
      assert.equal(attempts[1].request, "Draw the current setup on the notebook.");
    }
    const shown = live.heard(test.phone ? /Current visual confirmed/ : /Drawing visible/);
    assert.ok(!live.heard(test.phone ? /Drawing visible/ : /Current visual confirmed/));
    assert.equal(shown, expectShown);
    assert.equal(live.heard(/No new visual appeared/), test.expectedFailure ?? (statuses.some(s => s !== 200) && expectedReceipts > 0));
    assert.equal(attempts.length, plans.length);
    assert.deepEqual(requests, statuses);
    if ((statuses.includes(400) && attempts.length > 1) || scenario === "repair") assert.ok(attempts.at(-1).validationIssues.length);
    await capture();
    const pixels = await (test.checkPaper ?? checkPaper)(screen, expectShown);
    const later = {};
    async function checkPage(stage, visible) {
      const path = folder + "/" + scenario + "-" + stage + ".png";
      await capture(path);
      later[stage] = await test.checkPaper(path, visible);
    }
    if (test.checkDisplay) await test.checkDisplay(live);
    if (continuation) {
      assert.ok(!live.heard(/Use the confirmed visual|Wait for display confirmation|Briefly acknowledge the missing visual/));
      assert.equal(live.events.filter(e => e.content?.includes("Continue teaching now")).length, 1);
    }
    async function changeControl({ id, index }) {
      const token = randomUUID();
      const reply = directory + "/" + token + ".json";
      const temp = directory + "/" + token + ".tmp";
      writeFileSync(temp, JSON.stringify({ token, id, index }), { flag: "wx", mode: 0o600 });
      renameSync(temp, directory + "/control.json");
      await until("canvas control " + id, () => existsSync(reply));
      const result = JSON.parse(readFileSync(reply, "utf8"));
      rmSync(reply);
      assert.equal(result.accepted, true, "Rejected canvas control " + id);
      return result.values;
    }
    if (test.checkInk) pixels.ink = await test.checkInk({ directory, screen, capture, live, until, changeControl });
    await play(live, directory, response);
    const outcomes = async () => (await state()).state.history.filter(m => m.live?.visualOutcome).map(m => m.live.visualOutcome);
    await until("saved follow-up", async () => (await state()).state.history.some(m => m.role === "tutor" && m.text.includes(response.words)));
    if (topic.delegation || topic.invitation) await checkPage("followup", true);
    if (test.checkFollowUp) await test.checkFollowUp({ capture, state, trace });
    // A spoken request can also be followed by a delegation. A bare
    // proactive delegation need not have a requestedVisual turn.
    assert.equal((await outcomes()).length, expectedSaved.length);
    await play(live, directory, answer);
    await until("saved learner answer", async () => (await state()).state.history.some(m => m.role === "student" && m.text.includes(answer.words)));
    const lastTurn = async () => (await pool.query(
      "select payload from knowledge.tutor_turns where session_id=$1 and action='live' order by version desc limit 1",
      [fixture.sessionId])).rows[0];
    const turn = await lastTurn();
    assert.ok(turn.payload.speech, "Missing saved learner response");
    assert.equal(Boolean(turn.payload.speech.illustration), shown, "Answer context must match the notebook");
    if (shown) assert.equal(turn.payload.speech.illustration.board.sketch.scene.shapes.length, test.expectedShapes ?? 5);
    if (test.checkAnswer) await test.checkAnswer(turn.payload.speech);
    if (topic.changedPrompt) {
      const beforeChange = live.events.length;
      await play(live, directory, await line("tutor", topic.changedPrompt));
      await until("changed exercise", async () => (await state()).state.history.at(-1)?.text === topic.changedPrompt);
      await play(live, directory, await line("student", topic.changedAnswer));
      await until("answer to changed exercise", async () => (await state()).state.history.at(-1)?.text === topic.changedAnswer);
      const { speech } = (await lastTurn()).payload;
      assert.ok(speech, "Missing response to changed exercise");
      await checkPage("changed", false);
      later.retirementNotification = live.events.slice(beforeChange).some(e =>
        /previous drawing no longer belongs to the current page/.test(e.content ?? e.instructions ?? ""));
      assert.equal(later.retirementNotification, true, "Missing notice to discard the previous drawing");
      later.changedAnswerIncludesDiagram = Boolean(speech.illustration);
      assert.equal(later.changedAnswerIncludesDiagram, false, "The previous exercise's drawing followed the new answer");
    }
    if (interactive) {
      if (!(await state()).finished) writeFileSync(directory + "/finish", "", { flag: "wx" });
    } else {
      await play(live, directory, speechLine);
      await play(live, directory, finish);
    }
    await until("lesson finish", async () => (await state()).finished);
    await until("Live shutdown", () => live.events.some(e => e.type === "session.close"));
    const saved = await outcomes();
    assert.deepEqual(saved, expectedSaved);
    const events = await trace();
    const firstAudioConfirmed = events.some(e => e.text.includes("First inbound audio energy observed"));
    assert.equal(firstAudioConfirmed, audio, "Audio diagnostics must match the test transport");
    if (audio) assert.ok(live.incoming > 5, "Peer did not decode learner audio");
    if (live.error) throw live.error;
    assert.ok(live.admitted);
    if (!delegated) assert.ok(events.some(e => e.kind === "student" && e.text.trim()));
    assert.equal(confirmed().length, expectedReceipts);
    assert.deepEqual(requests, statuses);
    assert.equal(attempts.length, plans.length);
    assert.equal(live.events.filter(e => e.type === "session.close").length, 1);
    assert.equal(aborted, test.expectedAborts ?? 0);
    assert.equal(faults.length, 0);
    const report = { scenario, topic: topic.title, model: "scripted", voiceHandshakes: 1, drawingAttempts: attempts.length,
      illustrationResponses: requests, repairReason: attempts.at(-1)?.validationIssues?.[0], saved,
      shown, pixels, answerIncludesDiagram: Boolean(turn.payload.speech.illustration),
      ...((topic.delegation || topic.invitation) && { later }),
      transport: audio ? "webrtc" : "transcript", firstAudioConfirmed, receivedFramesWithSignal: live.incoming ?? 0,
      finalVersion: (await state()).version, finished: true, shutdownReceived: true };
    return report;
  } catch (error) {
    try { await capture(topic.delegation ? folder + "/" + scenario + "-failure.png" : screen); } catch {}
    const row = await state();
    const messages = live.events.map(e => e.content ?? e.instructions).filter(Boolean);
    const diagnostics = (await trace().catch(() => [])).slice(-20).map(e => [e.kind, e.text]);
    writeFileSync(folder + "/" + scenario + ".failure.json", JSON.stringify({
      scenario, message: error.message, fault: faults[0]?.message, history: row.state.history.map(m =>
        ({ role: m.role, text: m.text, revision: m.live?.revision, visual: m.live?.requestedVisual, outcome: m.live?.visualOutcome })),
      diagnostics, messages, requests, aborted,
      attempts: attempts.map(a => ({ request: a.request, issues: a.validationIssues })),
    }, null, 2) + "\n");
    console.log("script history", row.state.history.map(m => [m.role, m.text, m.live?.visualOutcome]));
    console.log({ version: row.version, sent: live.sent, received: live.incoming, events: live.events.map(e => e.type),
      attempts: attempts.length, peer: live.peer?.connectionState ?? live.channel?.readyState });
    throw faults[0] ?? error;
  } finally {
    await terminate(device, live);
  }
}
