// bash tests/tutor-live/local.sh --import-lifecycle
// This exercises persistence and permissions. Scripted responses cannot assess teaching quality.
import { assertOffline, networkAudit, setLocalResponder } from "../tutor-live/offline.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";

assert.deepEqual(process.execArgv, ["--import", "./tests/tutor-live/offline.mjs", "--import", "./tests/import-live/preload.mjs"]);
assert.equal(process.env.DB_USER, "knowledge_api");
assert.equal(process.env.SOURCE_DIRECTORY, process.env.DB_HOST + "/sources");
assert.equal(process.env.OPENAI_API_KEY, undefined);
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only", CHATGPT_SELF_HOSTED_ENABLED: "true",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  OPENAI_API_KEY: "local-only", AI_API_DAILY_REQUEST_LIMIT: "1",
});

const { account } = await import("./course.mjs");
const { loadConfig } = await import("../../apps/api/dist/config.js");
const { createDatabase } = await import("../../apps/api/dist/db/client.js");
const { createApp } = await import("../../apps/api/dist/app.js");
const { revisionSnapshot } = await import("../../packages/backend/dist/library.js");
const { runWorker } = await import("../../packages/backend/dist/worker.js");
const t = await import("../../packages/backend/dist/schema.js");
const config = loadConfig(), { db, pool } = createDatabase(config), app = createApp(config);

const key = "violet-otter";
const prompt = "1. Which mark identifies the windward buoy?";
const sheet = Buffer.from([prompt, "Answer: " + key].join("\n"));
const log = Buffer.from(Array.from({ length: 155 }, (_, i) =>
  "Tide log " + i + " records a wind shift by the western pier.").join("\n"));
const replacement = { funding: "api", connectionID: null, model: "fixture-retry", reasoning: "automatic" };
const op = () => ({ operationID: randomUUID() });
const change = version => ({ ...op(), expectedVersion: version });
const calls = [];
const resume = Promise.withResolvers(), returnReply = Promise.withResolvers();
let failure, worker, controller;
function check() {
  assertOffline();
  if (failure) throw failure;
}

function section(first, title, role) {
  return { first, title, role, author: null, focus: null, checks: [], needs: [], related: [], compare: [] };
}

setLocalResponder(async (url, options) => {
  try {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(options.body), input = JSON.parse(body.input[0].content);
    assert.ok(!options.body.includes(key), "An answer entered a guide or Tutor request");
    const retry = body.model === replacement.model;
    assert.equal(options.headers.Authorization, retry ? "Bearer local-only" : "Bearer fixture");
    let delta;
    if (input.lines) {
      assert.equal(body.text.format.name, "knowledge_study_guide");
      const { n, text } = input.lines[0];
      if (text === prompt) {
        assert.equal(input.lines.length, 1);
        calls.push("sheet");
        delta = JSON.stringify({ sections: [section(n, "Identify the buoy", "question")] });
      } else {
        assert.match(text, /^Tide log /);
        calls.push(n === 1 ? "first" : retry ? "retry" : "held");
        if (n !== 1 && !retry) await resume.promise;
        delta = JSON.stringify({ sections: [section(n, "Observations from line " + n, "reading")] });
      }
    } else {
      assert.equal(body.text.format.name, "knowledge_tutor_exchange");
      assert.ok(options.body.includes(prompt));
      assert.ok(!options.body.includes("Tide log"));
      calls.push("ask");
      if (input.message === "Check again.") await returnReply.promise;
      delta = JSON.stringify({ text: "Which direction does the wind come from?", supplemental: false });
    }
    const frames = [{ type: "response.output_text.delta", delta }, { type: "response.completed",
      response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: delta }] }] } }];
    return new Response(frames.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""),
      { headers: { "content-type": "text/event-stream" } });
  } catch (error) {
    failure ??= error;
    throw error;
  }
});

async function client(name) {
  const { fixture, api } = await account(app, db, name + "@example.test");
  const { email, password, selection } = fixture, origin = process.env.AUTH_BASE_URL;
  const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin }, payload: { email, password } });
  assert.equal(login.statusCode, 200);
  async function request(method, path, payload, status = 200, code) {
    const res = await app.inject({ method, url: "/api/v1" + path, payload,
      headers: { origin, authorization: "Bearer " + login.headers["set-auth-token"] } });
    check();
    assert.equal(res.statusCode, status, path + " " + res.body.slice(0, 250));
    if (code) assert.equal(res.json().code, code);
    return res.json();
  }
  return { api, request, selection };
}

function start() {
  controller = new AbortController();
  worker = runWorker(controller.signal).catch(error => { failure ??= error; });
}
async function until(read) {
  const timeout = Date.now() + 20000;
  while (Date.now() < timeout) {
    check();
    const result = await read();
    if (result) return result;
    await delay(50);
  }
  assert.fail("Timed out with calls " + calls.join(", "));
}
async function job(id) {
  return (await db.select().from(t.jobs).where(eq(t.jobs.id, id)))[0];
}
function completed(id) {
  return until(async () => {
    const row = await job(id);
    assert.ok(["queued", "running", "completed"].includes(row.status), row.status + " " + row.error);
    return row.status === "completed" && row;
  });
}

try {
  const { api, request, selection } = await client("owner");
  const { request: other } = await client("neighbor");
  const { subject: { id } } = await api("/subjects", { ...op(), name: "Coastal navigation" });
  const base = "/subjects/" + id, materials = base + "/materials";
  const head = async () => (await db.select().from(t.subjects).where(eq(t.subjects.id, id)))[0];
  const upload = (title, bytes, operation = op()) => api(base + "/imports/upload", bytes, {
    "content-type": "application/octet-stream",
    "x-knowledge-import": Buffer.from(JSON.stringify({ ...operation, title, kind: "text", selection })).toString("base64"),
  });
  // A repeated upload shares its operation ID. The independent upload can
  // run at the same time and has enough lines for two guide windows.
  const operation = op();
  const [a, duplicate, b] = await Promise.all([upload("Buoy", sheet, operation), upload("Buoy", sheet, operation), upload("Pier", log)]);
  assert.deepEqual(duplicate, a);
  assert.equal((await db.select().from(t.jobs)).length, 2);
  assert.equal((await db.select().from(t.sources)).length, 2);
  const review = "/imports/" + a.importID, control = "/jobs/" + b.jobID + "/control";
  await other("GET", review, undefined, 404, "NOT_FOUND");
  await other("POST", control, { ...change(1), action: "cancel" }, 404, "NOT_FOUND");
  start();
  await completed(a.jobID);
  const partial = await until(async () => {
    const row = await job(b.jobID);
    return calls.includes("held") && row.checkpoint.guideSections?.[0] && row;
  });
  assert.equal(partial.status, "running");
  assert.ok(partial.progress.completed > 0 && partial.progress.completed < partial.progress.total);
  await request("POST", control, { ...change(partial.version), action: "retry", selection: replacement }, 409, "INVALID_JOB_CONTROL");
  const cancelled = await api(control, { ...change(partial.version), action: "cancel" });
  resume.resolve();
  controller.abort();
  await worker;
  check();
  assert.equal((await job(b.jobID)).status, "cancelled");
  assert.deepEqual((await job(b.jobID)).checkpoint.guideSections, partial.checkpoint.guideSections);
  await api(control, { ...change(cancelled.version), action: "retry", selection: replacement });
  start();
  await completed(b.jobID);
  assert.deepEqual(calls.slice().sort(), ["first", "held", "retry", "sheet"]);
  const second = "/imports/" + b.importID;
  const draft = await api(second);
  assert.deepEqual(draft.selection, replacement);
  assert.equal(draft.draft.materials.flatMap(m => m.parts).length, 155);
  await request("POST", second + "/save", { ...change(draft.version), expectedSelection: selection }, 409, "VERSION_CONFLICT");
  // Commit a draft created against an older subject head. A guide save must
  // never launch work for objectives, Recall, or another model pass.
  async function save(path) {
    const before = await head(), count = calls.length;
    const row = await api(path);
    assert.equal(row.status, "review");
    assert.equal(row.draft.guide, true);
    assert.deepEqual(row.draft.entries, []);
    const input = { ...change(row.version), expectedSelection: row.selection };
    const receipt = await api(path + "/save", input);
    assert.deepEqual(await api(path + "/save", input), receipt);
    await completed(receipt.jobID);
    assert.equal((await api(path)).status, "saved");
    assert.equal(calls.length, count);
    assert.ok((await db.select().from(t.jobs)).every(j => ["import", "prepareCommit"].includes(j.kind)));
    const after = await head();
    const [rev] = await db.select().from(t.revisions).where(eq(t.revisions.id, after.revisionId));
    assert.equal(rev.parentId, before.revisionId);
    assert.equal(rev.operationId, input.operationID);
    return after;
  }
  const first = await api(review);
  const [question] = first.draft.materials;
  assert.deepEqual(question.parts.map(p => p.visibility), ["open", "answer"]);
  const title = "Read the buoy marking";
  await request("PATCH", review + "/materials", { ...change(first.version), edit: { id: question.id, title } });
  await request("POST", review + "/save", change(first.version), 409, "VERSION_CONFLICT");
  await save(second);
  const saved = await save(review);
  const snapshot = async revision => (await revisionSnapshot(db, saved.userId, id, revision)).find(r => r.id === question.id);
  assert.equal((await snapshot(saved.revisionId)).fields.title, title);
  const catalog = await api(materials);
  assert.equal(catalog.revisionID, saved.revisionId);
  assert.ok(!JSON.stringify(catalog).includes(key));
  assert.deepEqual((await api(materials + "?search=" + key)).items, []);
  const item = catalog.items.find(m => m.id === question.id);
  assert.ok(item.lesson);
  const reading = { id: item.id, version: item.version };
  const scope = { intent: "study", items: [reading], sourceIDs: [a.sourceID] };
  const study = await api(materials + "/sessions", { ...op(), scope });
  assert.ok(!JSON.stringify(study).includes(key));
  const opened = await api(materials + "/sessions/" + study.id, { ...change(study.version), action: "answer" });
  assert.ok(JSON.stringify(opened).includes(key));

  // Study help does not unlock answers in an ungraded typed Tutor session.
  const launch = { ...op(), reading, selection, mode: "topic", question: "", topicID: null, conceptID: null,
    objectiveID: null, gapCriterionID: null, sourceIDs: [], scope: "required", practice: "adaptive", feedback: "direct" };
  const lesson = await api(base + "/tutor/sessions", launch);
  const session = "/tutor/sessions/" + lesson.sessionID;
  await other("GET", session, undefined, 404, "NOT_FOUND");
  const opening = await api(session);
  assert.deepEqual(opening.objective.criteria, []);
  assert.ok(JSON.stringify(opening).includes(prompt));
  assert.ok(!JSON.stringify(opening).includes(key));
  assert.equal(calls.length, 4);
  const ask = (view, message) => ({ ...change(view.version), action: "ask", boardID: view.board.id, work: view.work, message });
  const turn = ask(opening, "How should I start?");
  const answer = await api(session + "/turns", turn);
  assert.deepEqual(await api(session + "/turns", turn), answer);
  assert.equal(calls.length, 5);
  const updated = await api(session);
  assert.equal(updated.version, opening.version + 1);
  assert.ok(!JSON.stringify(updated).includes(key));

  // Correct the source while a reply is in flight. It must not be published.
  const pending = request("POST", session + "/turns", ask(updated, "Check again."), 409, "TUTOR_STALE")
    .catch(error => { failure ??= error; });
  const correction = "1. Which mark identifies the leeward buoy?";
  try {
    await until(() => calls.length === 6);
    await request("PATCH", materials, { ...change(saved.version), edit: { id: item.id,
      corrections: [{ segmentID: question.parts[0].segmentID, text: correction }] } });
  } finally { returnReply.resolve(); }
  await pending;
  check();
  await request("GET", session, undefined, 409, "TUTOR_STALE");
  await request("POST", session + "/turns", ask(updated, "Still there?"), 409, "TUTOR_STALE");
  const [stored] = await db.select().from(t.tutorSessions).where(eq(t.tutorSessions.id, lesson.sessionID));
  assert.equal(stored.version, updated.version);
  assert.equal(calls.length, 6);
  assert.equal((await snapshot(saved.revisionId)).fields.parts[0].correction, undefined);
  const corrected = await snapshot((await head()).revisionId);
  assert.equal(corrected.fields.parts[0].correction, correction);
  assert.equal(corrected.fields.parts[0].text, prompt);
  assert.ok(corrected.protectedFields.includes("corrections"));
  const again = await api(base + "/imports", { ...op(), sourceID: a.sourceID, selection });
  await completed(again.jobID);
  const reimport = "/imports/" + again.importID;
  const [preserved] = (await api(reimport)).draft.materials;
  assert.equal(preserved.id, item.id);
  assert.equal(preserved.parts[0].correction, correction);
  assert.equal(preserved.title, title);
  const latest = await save(reimport);
  assert.deepEqual(await snapshot(latest.revisionId), corrected);
  assert.deepEqual(await api("/sources/" + a.sourceID + "/download"), sheet);
  await request("POST", base + "/tutor/sessions", { ...launch, ...op() }, 409, "TUTOR_STALE");

  const fresh = (await api(materials)).items.find(m => m.id === item.id);
  const reopened = await api(base + "/tutor/sessions", { ...launch, ...op(), reading: { id: fresh.id, version: fresh.version } });
  const current = "/tutor/sessions/" + reopened.sessionID;
  const view = await api(current);
  assert.ok(JSON.stringify(view).includes(correction));
  assert.ok(!JSON.stringify(view).includes(key));
  await request("PATCH", base + "/sources/" + a.sourceID, { ...change(latest.version), archived: true });
  await request("GET", current, undefined, 409, "TUTOR_STALE");
  await request("POST", current + "/turns", ask(view, "Where is it?"), 409, "TUTOR_STALE");
  assert.ok(!(await api(materials)).items.some(m => m.id === item.id));

  assert.deepEqual(calls.slice(4), ["ask", "ask", "sheet"]);
  const ledger = await db.select().from(t.aiRequests);
  assert.equal(ledger.length, calls.length);
  assert.deepEqual(ledger.filter(row => row.funding === "api").map(row => row.model), [replacement.model]);
  assert.deepEqual(await db.select().from(t.objectiveGroups), []);
  assert.deepEqual(await db.select().from(t.recallMaterials), []);
} finally {
  resume.resolve();
  returnReply.resolve();
  controller?.abort();
  await worker;
  await app.close();
  await pool.end();
  check();
  const network = networkAudit();
  assert.equal(network.loopbackListens, 0);
  assert.equal(network.livePosts, 0);
  assert.equal(network.responsePosts, calls.length);
}
console.log("Guide lifecycle passed with local scripted responses", networkAudit());
