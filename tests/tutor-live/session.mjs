import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { checkPaper, play, speech } from "./media.mjs";
import { LocalLive, until } from "./peer.mjs";
import { setTimeout as delay } from "node:timers/promises";

const put = (id, kind, xy, label, ink = "primary") => ({
  action: "put", object: { id, kind, xy, ink, label, fill: false, group: "", at: [] },
});
const valid = {
  mode: "create", title: "Two carts", help: "givens", description: "Cart A and cart B on a straight track.",
  operations: [put("track", "line", [50, 222, 550, 222], ""),
    put("a", "box", [92, 152, 187, 217], "A", "blue"),
    put("b", "box", [413, 152, 508, 217], "B", "teal"),
    put("right", "arrow", [140, 113, 241, 113], "", "blue"),
    put("left", "arrow", [460, 113, 359, 113], "", "teal")],
};
const invalid = { ...valid, operations: [put("bad", "line", [100, 160, 801, 200], "")] };
const journey = {
  mode: "create", title: "The letter", help: "givens", description: "Follow the letter from Mira through Joel to Sam.",
  operations: [put("mira", "box", [35, 115, 145, 180], "Mira", "blue"),
    put("toJoel", "arrow", [155, 147, 235, 147], "", "blue"),
    put("joel", "box", [245, 115, 355, 180], "Joel", "teal"),
    put("toSam", "arrow", [365, 147, 445, 147], "", "teal"),
    put("sam", "box", [455, 115, 565, 180], "Sam", "primary")],
};

async function simctl(id, args, extra = {}) {
  const running = spawnSync("pgrep", ["-lx", "xcodebuild"], { encoding: "utf8" });
  assert.equal(running.status, 1, "Check active builds before using CoreSimulator");
  const { stdout } = await promisify(execFile)("xcrun", ["simctl", args[0], id, ...args.slice(1)], {
    env: { HOME: process.env.REHEARSAL_HOME, PATH: process.env.PATH, ...extra }, timeout: 30000, encoding: "utf8",
  });
  return stdout;
}

export async function rehearse({ app, fixture, pool, device, scenario, topic, requests, trace }) {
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
  assert.ok(Object.hasOwn(cases, scenario));
  const { plans, statuses } = cases[scenario];
  const expectShown = statuses.at(-1) === 200;
  const opening = await speech("tutor", topic.prompt);
  const speechLine = await speech("tutor", "Thanks. We can stop here.");
  const question = await speech("student", topic.request);
  const response = await speech("tutor", expectShown ? topic.followUp : topic.fallback);
  const answer = await speech("student", topic.answer);
  const finish = await speech("student", "You can finish the lesson now.");
  const live = new LocalLive(), attempts = [], faults = [];
  const folder = ".data/outputs/tutor-live";
  mkdirSync(folder, { recursive: true });
  const screen = folder + "/" + scenario + ".png";
  const capture = () => simctl(device, ["io", "screenshot", screen]);
  const state = async () => (await pool.query("select state,finished,version from knowledge.tutor_sessions where id=$1",
    [fixture.sessionId])).rows[0];
  const bundle = "dev.kiwiapps.Knowledge.Rehearsal";
  globalThis.fetch = async (url, opts) => {
    try {
      assert.equal(opts.method, "POST");
      const body = JSON.parse(opts.body);
      if (url === "https://api.openai.com/v1/live/sessions") return await live.answer(body);
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(body.text.format.name, "knowledge_tutor_visual");
      const input = JSON.parse(body.input[0].content);
      attempts.push(input);
      const plan = plans[attempts.length - 1];
      assert.ok(plan, "Unexpected extra model call");
      const latency = cases[scenario].delays?.[attempts.length - 1];
      if (latency) await delay(latency, undefined, { signal: opts.signal });
      const response = { status: "completed", output: [{ type: "message", content: [
        { type: "output_text", text: JSON.stringify(plan) },
      ] }] };
      return new Response("data: " + JSON.stringify({ type: "response.completed", response }) + "\n\n",
        { headers: { "content-type": "text/event-stream" } });
    } catch (error) {
      console.error("Script failed", error.message);
      faults.push(error);
      throw error;
    }
  };
  try {
    await app.listen({ host: "127.0.0.1", port: 8088 });
    const directory = (await simctl(device, ["get_app_container", bundle, "data"])).trim() + "/tmp";
    assert.ok(directory.includes("/" + device + "/data/Containers/Data/Application/"));
    for (const name of ["retry", "learner.pcm"]) rmSync(directory + "/" + name, { force: true });
    await simctl(device, ["launch", bundle], {
      SIMCTL_CHILD_REHEARSAL_RETRY: scenario === "retry" ? "1" : "0",
      SIMCTL_CHILD_KNOWLEDGE_LOCAL_API: "1", SIMCTL_CHILD_REHEARSAL_PASSWORD: fixture.password,
      SIMCTL_CHILD_REHEARSAL_SUBJECT: fixture.subjectId, SIMCTL_CHILD_REHEARSAL_SESSION: fixture.sessionId,
    });
    await until("Live audio channel", () => { if (faults[0]) throw faults[0]; return live.channel?.readyState === "open"; }, 25000);
    await play(live, directory, opening);
    await until("recorded question", async () => (await state()).version >= 2);
    if (scenario === "delegate") {
      live.emit({ type: "session.delegation.created", offset_ms: live.sent * 10,
        delegation: { id: "display-fixture", target: "client" } });
    } else {
      await play(live, directory, question, true);
    }
    await until("illustration request", () => attempts.length > 0);
    if (scenario === "delegate") assert.equal(attempts[0].speaker, "tutor");
    const confirmed = () => live.events.filter(e => /Drawing visible|No new visual appeared/.test(e.content ?? e.instructions ?? ""));
    await until("visibility or failure receipt", () => confirmed().length > 0);
    if (scenario === "retry") {
      assert.ok(live.heard(/No new visual appeared/));
      writeFileSync(directory + "/retry", "");
      await until("explicit button action", () => confirmed().length >= 2, 26000);
      assert.equal(attempts[1].request, "Draw the current setup on the notebook.");
    }
    const shown = live.heard(/Drawing visible/);
    assert.equal(shown, expectShown);
    assert.equal(live.heard(/No new visual appeared/), !shown);
    assert.equal(attempts.length, plans.length);
    assert.deepEqual(requests, statuses);
    if (statuses.includes(400) || scenario === "repair") assert.ok(attempts.at(-1).validationIssues.length);
    await capture();
    const pixels = await checkPaper(screen, expectShown);
    await play(live, directory, response);
    const outcomes = async () => (await state()).state.history.filter(m => m.live?.visualOutcome).map(m => m.live.visualOutcome);
    await until("saved follow-up", async () => (await state()).state.history.some(m => m.role === "tutor" && m.text.includes(response.words)));
    // A proactive Tutor delegation is not a learner request. Only the latter
    // has a requestedVisual turn to settle. Both must reach the next answer.
    if (scenario !== "delegate") assert.equal((await outcomes()).length, statuses.length);
    await play(live, directory, answer);
    await until("saved learner answer", async () => (await state()).state.history.some(m => m.role === "student" && m.text.includes(answer.words)));
    const { rows: [turn] } = await pool.query("select payload from knowledge.tutor_turns where session_id=$1 and action='live' order by version desc limit 1", [fixture.sessionId]);
    assert.ok(turn.payload.speech, "Missing saved learner response");
    assert.equal(Boolean(turn.payload.speech.illustration), shown, "Answer context must match the notebook");
    if (shown) assert.equal(turn.payload.speech.illustration.board.sketch.scene.shapes.length, 5);
    await play(live, directory, speechLine);
    await play(live, directory, finish);
    await until("lesson finish", async () => (await state()).finished);
    await until("Live shutdown", () => live.events.some(e => e.type === "session.close"));
    const saved = await outcomes();
    assert.deepEqual(saved, scenario === "delegate" ? [] : statuses.map(s => s === 200 ? "shown" : "unavailable"));
    const events = await trace();
    assert.ok(events.some(e => e.text.includes("First inbound audio energy observed")), "Tutor audio never reached the app");
    assert.ok(live.incoming > 5, "Peer did not decode learner audio");
    if (scenario !== "delegate") assert.ok(events.some(e => e.kind === "student" && e.text.includes("notebook")));
    assert.equal(confirmed().length, statuses.length);
    assert.equal(live.events.filter(e => e.type === "session.close").length, 1);
    assert.equal(faults.length, 0);
    const report = { scenario, topic: topic.title, model: "scripted", voiceHandshakes: 1, drawingAttempts: attempts.length,
      illustrationResponses: requests, repairReason: attempts.at(-1)?.validationIssues?.[0], saved,
      shown, pixels, answerIncludesDiagram: Boolean(turn.payload.speech.illustration),
      firstAudioConfirmed: true, receivedFramesWithSignal: live.incoming,
      finalVersion: (await state()).version, finished: true, shutdownReceived: true };
    return report;
  } catch (error) {
    try { await capture(); } catch {}
    const row = await state();
    console.log("script history", row.state.history.map(m => [m.role, m.text, m.live?.visualOutcome]));
    console.log({ version: row.version, sent: live.sent, received: live.incoming, events: live.events.map(e => e.type),
      attempts: attempts.length, peer: live.peer.connectionState });
    throw faults[0] ?? error;
  } finally {
    try { await simctl(device, ["terminate", bundle]); } catch {}
    live.close();
  }
}
