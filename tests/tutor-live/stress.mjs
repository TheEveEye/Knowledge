// bash tests/tutor-live/local.sh --stress [concurrency] [waves]
// One Fastify process and one migrated database. No listener, media, model, or simulator.
import { assertOffline, networkAudit, setLocalResponder } from "./offline.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../../apps/api/dist/app.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";
import { letter, makeFixture, motion } from "./fixture.mjs";
import { textOffer as sdp } from "./peer.mjs";

const width = Number(process.argv[2] ?? 8), waves = Number(process.argv[3] ?? 2);
assert.ok(Number.isInteger(width) && width >= 2 && width <= 16, "Use 2–16 concurrent requests");
assert.ok(Number.isInteger(waves) && waves >= 1 && waves <= 8 && process.argv.length <= 4, "Use 1–8 waves");
assert.equal(process.env.DB_USER, "knowledge_api");
const origin = process.env.AUTH_BASE_URL;
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  OPENAI_API_KEY: "local-only", CHATGPT_SELF_HOSTED_ENABLED: "true", AI_API_DAILY_REQUEST_LIMIT: "1",
});

// Get genuine, scoped receipts through the admission route. Only the external
// exchange is scripted. The offer and answer never leave this process.
let handshakes = 0, networkFault;
setLocalResponder(async (url, opts) => {
  try {
    assert.equal(url, "https://api.openai.com/v1/live/sessions");
    assert.equal(opts.method, "POST");
    const { session, transport } = JSON.parse(opts.body);
    assert.equal(session.store, false);
    assert.equal(session.model, "gpt-live-1.2");
    assert.equal(transport.sdp, sdp);
    const marker = /Example (\d+)\./.exec(JSON.stringify(session.input));
    assert.ok(marker, "The voice opening must include this learner's task");
    handshakes++;
    return Response.json({ session: { id: "local-" + marker[1] }, transport: { type: "webrtc", sdp } });
  } catch (error) {
    networkFault ??= error;
    throw error;
  }
});

const config = loadConfig();
const { db, pool } = createDatabase(config);
const app = createApp(config);
const samples = {}, statuses = {};
const graph = { ...motion,
  prompt: "After x seconds the cart's position is y = 2x. Is its velocity positive or negative?",
  request: "Can you plot y = 2x?",
  followUp: "How does position change as time increases?",
  answer: "The position increases, so the velocity is positive.",
};
let pending = 0, peak = 0, shown = 0, streamed = 0;
const diagnostics = { turns: 0, handshakes: 0, briefs: 0, sessionReads: 0 };

// Drain all in-flight work before reporting a failure and closing Fastify.
async function batch(items, run, limit = width) {
  const results = [];
  for (let i = 0; i < items.length; i += limit) {
    const group = await Promise.allSettled(items.slice(i, i + limit).map(run));
    const failed = group.find(r => r.status === "rejected");
    if (failed) throw failed.reason;
    results.push(...group.map(r => r.value));
  }
  return results;
}

async function learner(n) {
  const topic = n % 2 ? graph : letter;
  const prompt = "Example " + n + ". " + topic.prompt;
  // Distinct simulated client IPs keep the normal per-IP signup limits active.
  const remoteAddress = "127.0.0." + n;
  const { email, password, userId, subjectId, sessionId } = await makeFixture(app, db,
    { ...topic, prompt }, { email: "learner-" + n + "@example.test", remoteAddress });
  const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", remoteAddress,
    headers: { origin }, payload: { email, password } });
  assert.equal(login.statusCode, 200);
  const token = login.headers["set-auth-token"];
  assert.ok(token);
  return { n, topic, prompt, userId, subjectId, sessionId, remoteAddress,
    headers: { origin, authorization: "Bearer " + token }, streamID: randomUUID(), version: 1, events: [] };
}

function terminalReceipt(response) {
  assert.match(response.headers["content-type"], /^text\/event-stream/);
  const events = [...response.body.matchAll(/^event: (completed|failed)\r?\ndata: (.+)$/gm)];
  assert.equal(events.length, 1, "Expected exactly one terminal event");
  assert.equal(events[0][1], "completed");
  streamed++;
  return JSON.parse(events[0][2]);
}

async function request(client, path, payload, expected = "200", target = client) {
  const started = performance.now();
  peak = Math.max(peak, ++pending);
  try {
    const stream = path.endsWith("?view=session");
    const response = await app.inject({ method: payload ? "POST" : "GET",
      url: "/api/v1/tutor/sessions/" + target.sessionId + path, payload,
      remoteAddress: client.remoteAddress, headers: stream ? { ...client.headers, accept: "text/event-stream" } : client.headers });
    const body = stream && response.statusCode === 200 ? terminalReceipt(response) : response.json();
    const status = response.statusCode + (body.code ? " " + body.code : "");
    const kind = body.code ? "rejections" : path.split("?")[0].slice(1) || "session";
    (samples[kind] ??= []).push(performance.now() - started);
    statuses[status] = (statuses[status] ?? 0) + 1;
    assert.ok(Array.isArray(expected) ? expected.includes(status) : expected === status, "Learner " + client.n + " " + path +
      " received " + status + ", expected " + expected);
    return body;
  } finally { pending--; }
}

// Do not assume which request gets the database lock first.
async function contest(c, path, pair, rejection) {
  const replies = await batch(pair, payload => request(c, path, payload, ["200", rejection]));
  const winner = replies.findIndex(r => !r.code);
  assert.notEqual(winner, -1, "Both requests failed");
  assert.ok(replies[1 - winner].code, "Both requests committed");
  return { receipt: replies[winner], accepted: pair[winner], rejected: pair[1 - winner] };
}

async function connect(c) {
  const lesson = await request(c, "");
  assert.equal(lesson.subjectID, c.subjectId);
  assert.equal(lesson.version, c.version);
  assert.equal(lesson.board.instructions, c.prompt);
  c.boardID = lesson.board.id;
  c.work = lesson.work;
  // The allowance is one per owner. Only one racing handshake can reach the script.
  const offer = { expectedVersion: c.version, dcid: lesson.liveChannelID, sdp };
  const { receipt: voice } = await contest(c, "/voice?dialogue=live&opening=live&workspace=live&notebook=sketch",
    [offer, offer], "429 AI_LIMIT");
  assert.equal(voice.sessionID, "local-" + c.n);
  assert.ok(voice.receiptToken);
  c.receiptToken = voice.receiptToken;
  c.handshakeID = voice.diagnosticHandshakeID;
}

function speech(c, role, text, extra) {
  const startMs = c.version * 4000;
  return { operationID: randomUUID(), expectedVersion: c.version, receiptToken: c.receiptToken,
    phraseID: randomUUID(), streamID: c.streamID, revision: 1, role, text, origin: "speech",
    boardID: c.boardID, promptVersion: 1, startMs, endMs: startMs + 2500,
    uncertain: false, visual: false, liveAssistance: false, ...extra };
}

function committed(c, event, receipt) {
  assert.equal(receipt.sessionID, c.sessionId);
  assert.equal(receipt.version, c.version + 1);
  c.version = receipt.version;
  c.events.push(event);
}

async function append(c, event) {
  // studyCommand may return only the durable receipt if its separate
  // presentation read fails. Mirror the iOS read path without resending
  // the event. An included but stale or malformed view must still fail.
  const reply = await request(c, "/live-events?view=session", event);
  committed(c, event, reply);
  let session = reply.session;
  if (!Object.hasOwn(reply,"session")) {
    diagnostics.sessionReads++;
    session = await request(c, "");
  }
  assert.equal(session.id, c.sessionId);
  assert.equal(session.version, c.version);
  assert.equal(session.history.find(m => m.phraseID === event.phraseID).text, event.text);
}

async function exercise(clients) {
  const pairs = Math.floor(width / 2);
  await batch(clients, connect, pairs);
  const operationID = randomUUID(); // Deliberately identical across independent owners.
  await batch(clients, async (c, i) => {
    const other = clients[(i + 1) % clients.length];
    const event = speech(c, "tutor", c.prompt, { operationID });
    await request(c, "", undefined, "404 NOT_FOUND", other);
    await request(c, "/live-events", event, "404 NOT_FOUND", other);
    await request(c, "/live-events", { ...event, receiptToken: other.receiptToken }, "409 TUTOR_LIVE_EXPIRED");
  });
  // Two retry modes. Identical operations get the same receipt. Different
  // operations at the same version must commit exactly once.
  await batch(clients, async c => {
    const opening = speech(c, "tutor", c.prompt, { operationID });
    const [a, b] = await batch([opening, opening], event => request(c, "/live-events", event));
    assert.deepEqual(a, b);
    committed(c, opening, a);
    await request(c, "/live-events", { ...opening, text: "Different words." }, "409 OPERATION_REUSED");
    const drawing = speech(c, "student", c.topic.request, { requestGraph: true, sketchControls: true });
    const { receipt, accepted, rejected } = await contest(c, "/live-events",
      [drawing, { ...drawing, operationID: randomUUID() }], "409 VERSION_CONFLICT");
    committed(c, accepted, receipt);
    assert.equal(receipt.acceptedDisplay, true);
    if (c.topic === graph) {
      // The local plotter returns a signed board. For the other lesson
      // simulate an unavailable drawing without ever asking a planner.
      assert.deepEqual(receipt.readyVisual.board.plot.curves[0].coefficients, [0, 2]);
      c.visual = receipt.readyVisual;
      shown++;
    }
    await request(c, "/live-events", { ...rejected, expectedVersion: c.version }, "409 VERSION_CONFLICT");
  }, pairs);
  await batch(clients, async c => {
    const drawing = c.events.at(-1);
    await append(c, speech(c, "tutor", c.topic.followUp, {
      visualOutcomes: [{ phraseID: drawing.phraseID, revision: 1, outcome: c.visual ? "shown" : "unavailable" }],
    }));
    const answer = speech(c, "student", c.topic.answer.split(" ").slice(0, 3).join(" "), c.visual && {
      illustration: { reference: c.visual.reference, work: c.visual.work },
    });
    await append(c, answer);
    await append(c, speech(c, "tutor", "What led you to that conclusion?"));
    // A final caption can arrive after the next question. It must keep its
    // own question, remove the draft once, and preserve the original audit row.
    await append(c, speech(c, "student", c.topic.answer, { phraseID: answer.phraseID, revision: 2,
      startMs: answer.startMs, endMs: answer.endMs + 400 }));
    await append(c, speech(c, "student", "You can finish the lesson now."));
    c.finish = { operationID: randomUUID(), action: "finish", expectedVersion: c.version, boardID: c.boardID, work: c.work };
    const closed = await request(c, "/turns", c.finish);
    assert.equal(closed.version, c.version + 1);
    c.version = closed.version;
    assert.deepEqual(await request(c, "/turns", c.finish), closed);
    assert.deepEqual(await request(c, "/live-events?view=session", answer),
      { sessionID: c.sessionId, version: answer.expectedVersion + 1 });
    await request(c, "/live-events", speech(c, "student", "One more question."), "409 TUTOR_FINISHED");
  });
  await batch(clients, verify);
}

async function verify(c) {
  const lesson = await request(c, "");
  assert.equal(lesson.id, c.sessionId);
  assert.equal(lesson.version, c.version);
  assert.equal(lesson.finished, true);
  const active = new Map(c.events.map(e => [e.phraseID, e]));
  assert.deepEqual(lesson.history.filter(m => m.phraseID).map(m => [m.phraseID, m.phraseRevision, m.role, m.text]),
    [...active.values()].map(e => [e.phraseID, e.revision, e.role, e.text]));
  // Snapshots are best effort under pressure. Count their coverage separately
  // from the learning events written alongside this synthetic journal.
  const { events } = await request(c, "/diagnostics");
  assert.ok(!events.some(e => e.kind === "error"));
  const speechEvents = events.filter(e => e.kind === "learning" && e.streamID).sort((a, b) => a.version - b.version);
  assert.deepEqual(speechEvents.map(e => [e.version, e.streamID, e.trace.phraseID, e.trace.revision]),
    c.events.map(e => [e.expectedVersion + 1, e.streamID, e.phraseID, e.revision]));
  diagnostics.turns += speechEvents.length;
  diagnostics.briefs += events.filter(e => e.kind === "brief").length;
  if (c.handshakeID && events.some(e => e.trace?.handshake?.id === c.handshakeID)) diagnostics.handshakes++;
  const { rows: [saved] } = await pool.query("select state from knowledge.tutor_sessions where id=$1", [c.sessionId]);
  const outcomes = saved.state.history.filter(m => m.live?.requestedVisual).map(m => m.live.visualOutcome);
  assert.deepEqual(outcomes, [c.visual ? "shown" : "unavailable"]);
  const { rows: ledger } = await pool.query("select id, subject_id, response->>'sessionID' as session_id, " +
    "(response->>'version')::int as version from knowledge.application_operations where user_id=$1 order by version", [c.userId]);
  assert.deepEqual(ledger, [...c.events, c.finish].map(event => ({ id: event.operationID,
    subject_id: c.subjectId, session_id: c.sessionId, version: event.expectedVersion + 1 })));
  const { rows } = await pool.query("select user_id, subject_id, board_id, version, action, payload " +
    "from knowledge.tutor_turns where session_id=$1 order by version", [c.sessionId]);
  assert.equal(rows.length, c.version);
  assert.equal(rows[0].action, "start");
  assert.equal(rows.at(-1).action, "finish");
  for (const [i, row] of rows.entries()) {
    assert.equal(row.user_id, c.userId);
    assert.equal(row.subject_id, c.subjectId);
    assert.equal(row.board_id, c.boardID);
    assert.equal(row.version, i + 1);
    if (i === 0 || i === rows.length - 1) continue;
    assert.equal(row.action, "live");
    const event = c.events[i - 1], { payload } = row;
    assert.equal(payload.streamID, c.streamID);
    assert.equal(payload.phraseID, event.phraseID);
    assert.equal(payload.revision, event.revision);
    assert.equal(payload.messages[0].text, event.text);
    if (event.revision === 2) {
      const original = rows.find(t => t.payload.phraseID === event.phraseID);
      assert.equal(payload.replaces, original.version);
      assert.equal(payload.questionID, original.payload.questionID);
      assert.equal(payload.speech.question, original.payload.speech.question);
      assert.equal(payload.speech.illustration?.board.id, c.visual?.board.id);
      assert.deepEqual(payload.speech.illustration, original.payload.speech.illustration);
    }
  }
}

function latency(values) {
  values.sort((a, b) => a - b);
  const percentile = p => Math.round(values[Math.ceil(values.length * p) - 1] * 10) / 10;
  return { count: values.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1) };
}

try {
  assert.equal((await app.inject({ method: "GET", url: "/api/ready" })).statusCode, 200);
  for (let i = 0; i < waves; i++) {
    const ids = Array.from({ length: width }, (_, index) => i * width + index + 1);
    // Cap concurrent password hashing independently of journal load.
    await exercise(await batch(ids, learner, Math.min(2, width)));
  }
  assert.equal(peak, width);
  assert.equal(handshakes, width * waves);
  if (networkFault) throw networkFault;
} catch (error) {
  console.error("Partial HTTP counts", statuses);
  throw networkFault ?? error;
} finally {
  await app.close();
  await pool.end();
}
assertOffline();
console.log("PASS", JSON.stringify({ sessions: width * waves, waves, peak, handshakes, streamed, simulatedShown: shown,
  diagnostics, network: networkAudit(), statuses,
  latencyMs: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, latency(v)])) }, null, 2));
