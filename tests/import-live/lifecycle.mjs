// bash tests/tutor-live/local.sh --import-lifecycle
// This exercises persistence and permissions. Scripted responses cannot assess teaching quality.
import { assertOffline, networkAudit, setLocalResponder } from "../tutor-live/offline.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { harborPDF, harbors } from "./harbors.mjs";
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

const { account, checkReading } = await import("./course.mjs");
const { loadConfig } = await import("../../apps/api/dist/config.js");
const { createDatabase } = await import("../../apps/api/dist/db/client.js");
const { createApp } = await import("../../apps/api/dist/app.js");
const { revisionSnapshot } = await import("../../packages/backend/dist/library.js");
const { FileStore } = await import("../../packages/backend/dist/files.js");
const { AIService } = await import("../../packages/backend/dist/ai.js");
const { DomainError } = await import("../../packages/backend/dist/core.js");
const { runWorker } = await import("../../packages/backend/dist/worker.js");
const t = await import("../../packages/backend/dist/schema.js");
const config = loadConfig(), { db, pool } = createDatabase(config), app = createApp(config);

const key = "violet-otter";
const prompt = "1. Which mark identifies the windward buoy?";
const sheet = Buffer.from([prompt, "Answer: " + key].join("\n"));
const log = Buffer.from(Array.from({ length: 155 }, (_, i) =>
  "Tide log " + i + " records a wind shift by the western pier.").join("\n"));
const timetable = "The crossing to Cedar takes thirty minutes.";
const boarding = "Boarding closes ten minutes before departure.";
const bulletin = "The crossing to Cedar now takes forty minutes.";
const limit = "The new time applies only to winter sailings.";
const replacement = { funding: "api", connectionID: null, model: "fixture-retry", reasoning: "automatic" };
const op = () => ({ operationID: randomUUID() });
const change = version => ({ ...op(), expectedVersion: version });
const calls = [], pdfCalls = [];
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
      } else if (text === timetable) {
        calls.push("timetable");
        delta = JSON.stringify({ sections: [section(n, "Cedar crossing", "reading"),
          { ...section(n + 1, "Calculate arrival time", "question"), needs: [n] },
          section(n + 2, "Boarding", "reading")] });
      } else if (text === bulletin) {
        calls.push("bulletin");
        delta = JSON.stringify({ sections: [section(n, "Winter service", "reading")] });
      } else if (input.lines[0].page != null) {
        calls.push("harbors");
        pdfCalls.push({ raw: options.body, input });
        const sections = input.lines.filter(line => line.kind === "heading")
          .map(line => section(line.n, line.text, "reading"));
        delta = JSON.stringify({ sections });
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
  async function request(method, path, payload, status = 200, code, headers) {
    const res = await app.inject({ method, url: "/api/v1" + path, payload,
      headers: { origin, authorization: "Bearer " + login.headers["set-auth-token"], ...headers } });
    check();
    assert.equal(res.statusCode, status, path + " " + res.body.slice(0, 250));
    if (res.headers["content-type"] === "text/event-stream") {
      assert.match(res.body, /^event: failed\ndata: /u);
      return JSON.parse(res.body.split("\n")[1].slice(6));
    }
    if (code) assert.equal(res.json().code, code);
    return res.json();
  }
  return { api, request, selection, userID: fixture.userId };
}

// Two local refusals must both clear admission with a daily allowance
// of one. No SDP or text should reach even the scripted transport.
async function withheldVoice(userID) {
  const offer = ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=rtpmap:111 opus/48000/2",
    "m=video 9 UDP/TLS/RTP/SAVPF 97", "a=sendonly", "a=rtpmap:97 H264/90000",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel"].join("\r\n");
  const service = new AIService(db,pool);
  const deny = async () => { throw new DomainError("TUTOR_STALE", "Reading changed.",409); };
  for (let index = 0; index < 2; index++) {
    await assert.rejects(service.createTutorVoiceSession(userID,offer,{ readingLesson:true },
      new AbortController().signal,4,undefined,deny),{code:"TUTOR_STALE"});
  }
  const rows = await db.select().from(t.aiRequests).where(eq(t.aiRequests.userId,userID));
  assert.deepEqual(rows.map(row => [row.status,row.funding]),[["withheld","api"],["withheld","api"]]);
  assert.equal(networkAudit().livePosts,0);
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

async function sourceOnly({ api, request, base, selection, upload }) {
  const before = calls.length;
  const binary = { "content-type": "application/octet-stream" };
  const query = new URLSearchParams({ ...op(), title: "Original", kind: "text" });
  const { sourceID } = await api(base + "/sources?" + query, sheet, binary);
  const source = "/sources/" + sourceID;
  await until(async () => (await api(source)).status === "ready");
  assert.deepEqual(await api(source + "/download"), sheet);
  assert.deepEqual((await api(source + "/passages")).items.map(p => p.text), sheet.toString().split("\n"));
  const imports = base + "/imports";
  const jobs = () => db.select().from(t.jobs);
  const count = (await jobs()).length;
  for (const materialsOnly of [true, false]) {
    const options = { ...op(), selection, materialsOnly };
    await request("POST", imports, { ...options, sourceID }, 400, "INVALID_REQUEST");
    await request("POST", imports + "/upload", sheet, 400, "INVALID_REQUEST", {
      ...binary, "x-knowledge-import": Buffer.from(JSON.stringify({ ...options, title: "Original", kind: "text" })).toString("base64"),
    });
  }
  assert.equal((await jobs()).length, count);

  // Simulate retired jobs awaiting file preparation and reusing existing passages.
  controller.abort();
  await worker;
  const fresh = await upload("Stale", sheet);
  const reused = await api(imports, { ...op(), sourceID, selection });
  for (const { jobID } of [fresh, reused]) {
    const { guide, ...input } = (await job(jobID)).input;
    assert.equal(guide, true);
    await db.update(t.jobs).set({ input: { ...input, materialsOnly: true } }).where(eq(t.jobs.id, jobID));
  }
  start();
  for (const { jobID } of [fresh, reused]) {
    const row = await until(async () => {
      const current = await job(jobID);
      return !["queued", "running"].includes(current.status) && current;
    });
    assert.equal(row.status, "failed");
    assert.match(row.error, /import mode is unavailable/i);
  }
  assert.deepEqual((await api("/sources/" + fresh.sourceID + "/passages")).items, []);
  assert.equal(calls.length, before);
}

async function selectedPages({ api, request, other, selection, base, materials, save }) {
  const pdf = harborPDF(), imports = base + "/imports";
  const readingPages = { first: 2, last: 3, total: 4 };
  const submit = (options, status, code) => request("POST", imports + "/upload", pdf, status, code, {
    "content-type": "application/octet-stream",
    "x-knowledge-import": Buffer.from(JSON.stringify({ ...op(), title: "Harbors", kind: "pdf",
      selection, readingPages, ...options })).toString("base64"),
  });
  const initial = calls.length, jobsBefore = (await db.select().from(t.jobs)).length;
  for (const invalid of [{ first: 0 }, { first: 2.5 }, { first: 4 }, { last: 5 }, { first: 1, last: 4 }, { total: undefined }])
    await submit({ readingPages: { ...readingPages, ...invalid } }, 400, "INVALID_REQUEST");
  for (const invalid of [{ kind: "text" }, { kind: "markdown" }, { kind: "images" }, { objectiveSelection: selection }])
    await submit(invalid, 400, "INVALID_PAGES");
  assert.equal((await db.select().from(t.jobs)).length, jobsBefore);

  // The range is valid in isolation, but this file has four pages. Neither
  // preparation nor retry may fall back to reading the entire document.
  const mismatch = { ...readingPages, total: 5 };
  const bad = await submit({ readingPages: mismatch });
  async function failed() {
    const row = await until(async () => {
      const current = await job(bad.jobID);
      assert.ok(["queued", "running", "failed"].includes(current.status));
      return current.status === "failed" && current;
    });
    assert.match(row.error, /selected pages do not match/i);
    assert.deepEqual(row.input.readingPages, mismatch);
    assert.deepEqual((await api("/sources/" + bad.sourceID + "/passages")).items, []);
    assert.equal(calls.length, initial);
    return row;
  }
  const rejected = await failed();
  await api("/jobs/" + bad.jobID + "/control", { ...change(rejected.version), action: "retry", selection: replacement });
  assert.equal((await failed()).selection.model, replacement.model);

  const operation = op(), upload = await submit(operation);
  assert.deepEqual(await submit(operation), upload);
  await submit({ ...operation, readingPages: { ...readingPages, first: 1 } }, 409, "OPERATION_REUSED");
  await submit({ ...operation, readingPages: undefined }, 409, "OPERATION_REUSED");
  const source = "/sources/" + upload.sourceID, reuse = { sourceID: upload.sourceID, selection };
  for (const suffix of ["", "/passages", "/download"]) await other("GET", source + suffix, undefined, 404, "NOT_FOUND");
  await other("POST", imports, { ...op(), ...reuse, rereadOriginal: true }, 404, "NOT_FOUND");
  const { subject: alternate } = await api("/subjects", { ...op(), name: "Other waters" });
  await request("POST", "/subjects/" + alternate.id + "/imports", { ...op(), ...reuse }, 404, "NOT_FOUND");

  await request("POST", "/subjects/" + alternate.id + "/imports", { ...op(), ...reuse, rereadOriginal: true }, 404, "NOT_FOUND");
  const files = new FileStore();
  const physicalFiles = async () => (await readdir(files.root)).sort();
  const storedSource = async id => (await db.select().from(t.sources).where(eq(t.sources.id, id)))[0];
  const pendingCleanup = key => db.select().from(t.fileCleanup).where(eq(t.fileCleanup.storageKey, key));
  const originalFile = await storedSource(upload.sourceID);
  const originals = await physicalFiles();
  async function checkDraft(receipt, range) {
    const source = await api("/sources/" + receipt.sourceID);
    assert.equal(source.title, "Harbors");
    assert.deepEqual(source.readingPages, range);
    assert.equal(source.storageKey, undefined);
    const summary = (await api("/imports")).items.find(row => row.id === receipt.importID);
    assert.equal(summary.sourceID, receipt.sourceID);
    assert.equal(summary.sourceTitle, "Harbors");
    assert.deepEqual(summary.readingPages, range);
    const stored = await storedSource(receipt.sourceID);
    assert.equal(stored.storageKey, originalFile.storageKey);
    assert.equal(stored.digest, originalFile.digest);
    assert.equal(stored.byteCount, pdf.length);
    assert.deepEqual(await physicalFiles(), originals);
  }

  async function review(receipt, sourceID, pages) {
    const scoped = sourceID === upload.sourceID;
    const finished = await completed(receipt.jobID);
    assert.deepEqual(finished.input.readingPages, scoped ? readingPages : undefined);
    await checkDraft({ importID: receipt.importID, sourceID }, scoped ? readingPages : undefined);
    const path = "/imports/" + receipt.importID;
    const { sourceID: owner, draft, version } = await api(path);
    assert.equal(owner, sourceID);
    const rows = (await api("/sources/" + sourceID + "/passages")).items;
    const numbers = pages.flatMap(page => [page, page, page]);
    assert.deepEqual(rows.map(p => p.page), numbers);
    assert.deepEqual(draft.materials.flatMap(m => m.parts.map(p => p.page)), numbers);
    checkReading(sourceID, { first: pages[0], last: pages.at(-1) }, rows, draft.materials);
    const { raw, input } = pdfCalls.at(-1);
    assert.deepEqual(input.lines.map(p => p.page), numbers);
    assert.deepEqual(input.neighbors, []);
    for (const [i, name] of harbors.entries()) assert.equal(raw.includes(name), pages.includes(i + 1));
    if (scoped) {
      assert.equal(sourceID, upload.sourceID);
      assert.match(raw, /PDF pages 2–3 of 4/);
      assert.match(draft.reviewNotes.join(" "), /pages 2–3 of 4.*full PDF is saved/);
    }
    return { path, draft, version };
  }
  const first = await review(upload, upload.sourceID, [2, 3]);
  const scopeFor = list => list.find(s => s.id === upload.sourceID).readingPages;
  assert.deepEqual(scopeFor((await api(base + "/sources")).items), readingPages);
  assert.deepEqual(scopeFor((await api(base + "/snapshot")).sources), readingPages);
  assert.deepEqual(await api(source + "/download"), pdf);
  // Open the preceding page in a separate draft before committing either.
  // Never apply existing approvals or silently change an in-flight range.
  const wider = { ...op(), ...reuse, rereadOriginal: true, readingPages: { ...readingPages, first: 1 } };
  await request("POST", imports, { ...wider, readingPages: { ...wider.readingPages, total: 5 } }, 400, "INVALID_PAGES");
  const extra = await api(imports, wider);
  assert.notEqual(extra.sourceID, upload.sourceID);
  assert.deepEqual(await api(imports, wider), extra);
  await request("POST", imports, { ...wider, ...op() }, 409, "DRAFT_EXISTS");
  await request("POST", imports, { ...wider, readingPages: undefined }, 409, "OPERATION_REUSED");
  await completed(extra.jobID);
  const separate = "/imports/" + extra.importID;
  const expanded = await api(separate);
  assert.ok(expanded.draft.materials.every(m => !m.selected));
  await checkDraft(extra, wider.readingPages);
  await other("GET", "/sources/" + extra.sourceID + "/download", undefined, 404, "NOT_FOUND");
  assert.deepEqual([...new Set(pdfCalls.at(-1).input.lines.map(l => l.page))], [1,2,3]);
  assert.ok(!pdfCalls.at(-1).raw.includes(harbors[3]));
  await request("DELETE", separate, change(expanded.version));
  assert.deepEqual(await pendingCleanup(originalFile.storageKey), []);
  assert.deepEqual((await api(first.path)).draft, first.draft);
  assert.deepEqual((await api(source)).readingPages, readingPages);
  const saved = await save(first.path);
  const original = await api(source);
  assert.deepEqual(original.readingPages, readingPages);
  assert.ok(original.reviewNotes.includes(first.draft.reviewNotes[0]));

  const [item] = first.draft.materials, segmentID = item.parts[1].segmentID;
  const correction = "Waves at Birch reached the east pier.";
  await request("PATCH", materials, { ...change(saved.version), edit: { id: item.id, corrections: [{ segmentID, text: correction }] } });
  await request("POST", imports, { ...op(), ...reuse, objectiveSelection: selection }, 400, "INVALID_PAGES");
  await request("POST", imports, { ...op(), ...reuse, readingPages }, 400, "INVALID_REQUEST");
  const repeat = { ...op(), ...reuse };
  const again = await api(imports, repeat);
  await request("POST", imports, { ...repeat, rereadOriginal: true }, 409, "OPERATION_REUSED");
  const reused = await review(again, upload.sourceID, [2, 3]);
  const approved = list => list.find(m => m.id === item.id).parts.find(p => p.segmentID === segmentID);
  assert.equal(approved(reused.draft.materials).correction, correction);
  const previous = await save(reused.path);
  const revision = row => revisionSnapshot(db, row.userId, row.id, row.revisionId);
  const originalItem = (await revision(previous)).find(m => m.id === item.id);
  assert.equal(originalItem.fields.parts.find(p => p.segmentID === segmentID).correction, correction);

  const full = await api(imports, { ...op(), ...reuse, rereadOriginal: true });
  assert.notEqual(full.sourceID, upload.sourceID);
  const copy = await review(full, full.sourceID, [1, 2, 3, 4]);
  assert.ok(copy.draft.materials.every(m => !m.selected));
  assert.equal((await api("/sources/" + full.sourceID)).readingPages, undefined);
  assert.deepEqual(await api("/sources/" + full.sourceID + "/download"), pdf);
  assert.deepEqual((await api(source)).readingPages, readingPages);
  assert.deepEqual((await api(source + "/passages")).items.map(p => p.page), [2, 2, 2, 3, 3, 3]);
  const sections = copy.draft.materials, [addition] = sections, path = copy.path + "/materials";
  assert.ok(sections.length >= 3);
  const include = sections.map(({ id }) => ({ id, selected: true }));
  const batch = { ...change(copy.version), selection: include };
  await other("PATCH", path, batch, 404, "NOT_FOUND");
  for (const invalid of [{}, { selection: [] }, { selection: include, edit: include[0] },
    { selection: [...include, include[0]] }, { selection: [{ ...include[0], links: [] }] }])
    await request("PATCH", path, { ...change(copy.version), ...invalid }, 400, "INVALID_REQUEST");
  await request("PATCH", path, { ...change(copy.version), selection: [...include, { id: randomUUID(), selected: true }] },
    404, "NOT_FOUND");
  assert.deepEqual((await api(copy.path)).draft, copy.draft);
  const receipt = await request("PATCH", path, batch);
  assert.deepEqual(receipt, { version: copy.version + 1 });
  assert.deepEqual(await request("PATCH", path, batch), receipt);
  await request("PATCH", path, { ...batch, selection: include.slice(1) }, 409, "OPERATION_REUSED");
  await request("PATCH", path, { ...batch, ...op() }, 409, "VERSION_CONFLICT");
  assert.ok((await api(copy.path)).draft.materials.every(m => m.selected && m.protectedFields.includes("selected")));
  await request("PATCH", path, { ...change(receipt.version), selection: sections.slice(1).map(({ id }) => ({ id, selected: false })) });
  assert.deepEqual((await api(copy.path)).draft.materials.filter(m => m.selected).map(m => m.id), [addition.id]);
  const entries = await revision(await save(copy.path));
  const savedReading = await api("/sources/" + full.sourceID);
  assert.equal(savedReading.title, "Harbors");
  assert.doesNotMatch(savedReading.reviewNotes.join(" "), /choose (?:what|only the material).*add/i);
  assert.deepEqual(entries.find(m => m.id === item.id), originalItem);
  assert.equal(entries.find(m => m.id === addition.id).fields.parts[0].sourceID, full.sourceID);
  assert.deepEqual(calls.slice(initial), Array(4).fill("harbors"));

  // Discard the parent first. A provenance ID on the child job must
  // neither keep the old upload nor invalidate the child's own PDF.
  const parent = await submit(op());
  await completed(parent.jobID);
  const file = await storedSource(parent.sourceID);
  assert.notEqual(file.storageKey, originalFile.storageKey);
  const before = await physicalFiles();
  const reread = { ...wider, ...op(), sourceID: parent.sourceID };
  // No files, jobs or operation receipts on failed integrity checks.
  const count = (await db.select().from(t.jobs)).length;
  for (const change of [{ digest: "0".repeat(64) }, { byteCount: file.byteCount + 1 }]) {
    await db.update(t.sources).set({ digest: file.digest, byteCount: file.byteCount, ...change }).where(eq(t.sources.id, file.id));
    await request("POST", imports, reread, 409, "SOURCE_CHANGED");
    assert.equal((await db.select().from(t.jobs)).length, count);
  }
  await db.update(t.sources).set({ digest: file.digest, byteCount: file.byteCount }).where(eq(t.sources.id, file.id));
  const child = await api(imports, reread);
  assert.deepEqual(await physicalFiles(), before);
  await completed(child.jobID);
  for (const row of [parent, child]) {
    assert.equal((await storedSource(row.sourceID)).storageKey, file.storageKey);
    const url = "/sources/" + row.sourceID, draft = "/imports/" + row.importID;
    assert.deepEqual(await api(url + "/download"), pdf);
    const result = await request("DELETE", draft, change((await api(draft)).version));
    assert.equal(result.sourceDeleted, true);
    await request("GET", url, undefined, 404, "NOT_FOUND");
    const queued = await pendingCleanup(file.storageKey);
    if (row === parent) {
      assert.deepEqual(queued, []);
      // Even a stale cleanup request must leave a live reading intact.
      await db.insert(t.fileCleanup).values({ storageKey: file.storageKey, after: new Date(0) });
    } else {
      assert.equal(queued.length, 1);
      assert.ok(queued[0].after.getTime() > Date.now() + 23 * 3_600_000);
    }
    await files.cleanup(db);
    assert.deepEqual(await physicalFiles(), before);
  }
  await db.update(t.fileCleanup).set({ after: new Date(0) }).where(eq(t.fileCleanup.storageKey, file.storageKey));
  await files.cleanup(db);
  assert.deepEqual(await pendingCleanup(file.storageKey), []);
  assert.deepEqual(await physicalFiles(), originals);
  assert.deepEqual(await api(source + "/download"), pdf);
}

async function updatedReading({ api, request, other, base, materials, upload, save, head, launch, history }) {
  const start = calls.length;
  const bytes = Buffer.from([timetable, "1. When does the winter ferry leaving at noon arrive?", boarding].join("\n"));
  const file = await upload("Ferry timetable", bytes);
  await completed(file.jobID);
  const draft = "/imports/" + file.importID;
  const { version, draft: { materials: [reading, task, extra] } } = await api(draft);
  const note = await upload("Winter bulletin", Buffer.from([bulletin, limit].join("\n")));
  await completed(note.jobID);
  await save("/imports/" + note.importID);
  const catalog = async () => new Map((await api(materials)).items.map(item => [item.id, item]));
  const pin = ({ id, version }) => ({ id, version });
  const scope = (item, intent = "study", sourceIDs = item.sourceIDs) => ({ intent, sourceIDs, items: [pin(item)] });
  const open = async (...args) => (await api(materials + "/open", scope(...args))).items[0];
  const unavailable = (...args) => request("POST", materials + "/open", scope(...args), 409, "MATERIAL_UNAVAILABLE");
  const witness = [...(await catalog()).values()].find(m => m.sourceIDs[0] === note.sourceID);
  const from = { ...pin(witness), sourceID: note.sourceID, segmentID: (await open(witness)).parts[0].segmentID };
  const segmentID = reading.parts[0].segmentID;
  const update = (from, text = "In winter the crossing to Cedar takes forty minutes.") =>
    ({ id: reading.id, corrections: [{ segmentID, text, from }] });
  await request("PATCH", draft + "/materials", { ...change(version), edit: update(from) }, 400, "INVALID_REQUEST");
  await save(draft);
  const edit = async (edit, ...expected) =>
    request("PATCH", materials, { ...change((await head()).version), edit }, ...expected);
  const original = await catalog();
  const openOriginal = await open(original.get(reading.id));
  assert.ok(original.get(task.id).task);
  assert.ok(original.get(witness.id).canSupportCorrection);

  // Only a reviewed passage in this file can extend the original task.
  const main = original.get(reading.id), choice = pin(original.get(extra.id));
  const begin = { ...launch, ...op(), reading: pin(main) };
  const { subject } = await api("/subjects", { ...op(), name: "Other routes" });
  const plan = { query:"", topicID:null, conceptID:null, objectiveID:null, sourceIDs:[], reading:begin.reading, previewReading:true };
  await other("POST",base + "/tutor/catalog",plan,404,"NOT_FOUND");
  await request("POST","/subjects/" + subject.id + "/tutor/catalog",plan,409,"TUTOR_STALE");
  const { readingPreview } = await api(base + "/tutor/catalog",plan);
  assert.deepEqual(readingPreview.items.flatMap(i => i.parts.map(p => p.text)),[timetable]);
  begin.readingVersion = readingPreview.readingVersion;
  await request("POST",base + "/tutor/sessions",{ ...begin, ...op(), readingVersion:"0".repeat(64) },409,"TUTOR_STALE");
  await request("POST", "/subjects/" + subject.id + "/tutor/sessions", { ...begin, ...op() }, 409, "TUTOR_STALE");
  const { sessionID } = await api(base + "/tutor/sessions", begin);
  const session = "/tutor/sessions/" + sessionID, book = session + "/readings", turns = session + "/turns";
  const before = await api(session), menu = await api(book + "?choices=1");
  assert.deepEqual(menu.items,readingPreview.items);
  assert.equal(before.objective.version,begin.readingVersion);
  assert.deepEqual(menu.choices, [choice]);
  const previewPath = book + "?preview=" + choice.id;
  await other("GET", previewPath, undefined, 404, "NOT_FOUND");
  const { preview } = await api(previewPath);
  assert.equal(preview.relation, "added");
  assert.deepEqual(preview.parts.map(p => p.text), [boarding]);
  const addReading = { ...choice, reviewed: true };
  const add = { ...change(before.version), action: "save", boardID: before.board.id, work: before.work,
    draft: "Check boarding time", addReading };
  await other("POST", turns, add, 404, "NOT_FOUND");
  await request("POST", turns, { ...add, addReading: choice }, 400, "INVALID_REQUEST");
  for (const invalid of [pin(original.get(task.id)), pin(witness), { ...choice, version: "0".repeat(64) }]) {
    await request("POST", turns, { ...add, ...op(), addReading: { ...invalid, reviewed: true } }, 409, "READING_UNAVAILABLE");
  }
  const saved = await api(turns, add);
  assert.deepEqual(await api(turns, add), saved);
  assert.deepEqual((await api(turns + "?view=session", add)).session.readingItems, [pin(main), choice]);
  await request("POST", turns, { ...add, addReading: { ...addReading, version: "0".repeat(64) } }, 409, "OPERATION_REUSED");
  await request("POST", turns, { ...add, ...op() }, 409, "VERSION_CONFLICT");
  const after = await api(session), updated = await api(book + "?choices=1");
  assert.equal(after.version, before.version + 1);
  assert.deepEqual(after.board, before.board);
  assert.equal(after.draft, add.draft);
  assert.deepEqual(after.readingItems, [pin(main), choice]);
  assert.deepEqual(updated.items, [...menu.items, preview]);
  assert.deepEqual(updated.choices, []);
  assert.deepEqual((await api(base + "/tutor/catalog",plan)).readingPreview,readingPreview);
  await history(sessionID, main.title, true);
  // An admission can wait for an allowance lock. Edit the added passage
  // after real admission and before dispatch, from a second API request.
  const admit = AIService.prototype.admit;
  let reservation;
  AIService.prototype.admit = async function (...args) {
    const requestID = await admit.apply(this,args);
    if (args[2] === "tutor_exchange") {
      reservation = requestID;
      await edit({ id: choice.id, title: "Revised boarding notice" });
    }
    return requestID;
  };
  try {
    await request("POST", turns, { ...change(after.version), action: "ask", boardID: after.board.id,
      work: after.work, message: "How early should I board?" }, 409, "TUTOR_STALE");
  } finally { AIService.prototype.admit = admit; }
  assert.ok(reservation);
  const [withheld] = await db.select().from(t.aiRequests).where(eq(t.aiRequests.id,reservation));
  assert.equal(withheld.status,"withheld");
  assert.equal(withheld.inputTokens + withheld.outputTokens,0);
  assert.deepEqual(pin((await catalog()).get(main.id)), pin(main));
  await history(sessionID);
  for (const path of [session, book]) await request("GET", path, undefined, 409, "TUTOR_STALE");
  await request("POST", turns, { ...add, ...change(after.version) }, 409, "TUTOR_STALE");
  assert.deepEqual(await api(turns + "?view=session", add), saved);
  assert.deepEqual(calls.slice(start), ["timetable", "bulletin"]);

  const payload = { ...change((await head()).version), edit: update(from) };
  await other("PATCH", materials, payload, 404, "NOT_FOUND");
  await edit(update({ ...from, sourceID: file.sourceID }), 409, "INVALID_CORRECTION");
  const receipt = await request("PATCH", materials, payload);
  assert.deepEqual(await request("PATCH", materials, payload), receipt);
  await edit(update(undefined, ""), 400, "INVALID_EDIT");
  const linked = await catalog();
  assert.deepEqual(linked.get(witness.id).updates, [reading.id]);
  assert.equal(linked.get(task.id).task, null);
  for (const { id } of [reading, task]) {
    const current = linked.get(id);
    await unavailable(original.get(id), "study", current.sourceIDs);
    await unavailable(current, "study", [file.sourceID]);
    assert.deepEqual(current.sourceIDs, [file.sourceID, note.sourceID]);
    const study = await open(current);
    const line = study.parts.find(p => p.sourceID === file.sourceID && p.segmentID === segmentID);
    assert.equal(line.text, timetable);
    assert.deepEqual(line.correctionFrom, from);
    const tutor = await open(current, "tutor");
    assert.deepEqual(tutor.parts.filter(p => p.sourceID === note.sourceID).map(p => p.text), [bulletin, limit]);
    assert.equal(tutor.parts.find(p => p.sourceID === file.sourceID && p.segmentID === segmentID).text,
      update(from).corrections[0].text);
  }

  const dependent = linked.get(task.id);
  const lesson = await api(base + "/tutor/sessions", { ...launch, ...op(), reading: pin(dependent) });
  await history(lesson.sessionID, dependent.title);

  // Both archiving the file and changing just the note's edition invalidate the
  // saved reading and its dependent task. Study must still allow repair.
  const archive = async archived => request("PATCH", base + "/sources/" + note.sourceID,
    { ...change((await head()).version), archived });
  async function stale() {
    await history(lesson.sessionID);
    await request("GET", "/tutor/sessions/" + lesson.sessionID, undefined, 409, "TUTOR_STALE");
    const items = await catalog();
    for (const { id } of [reading, task]) {
      await unavailable(linked.get(id));
      const item = items.get(id);
      assert.equal(item.canDiscuss, false);
      await unavailable(item, "tutor");
      assert.deepEqual(item.sourceIDs, [file.sourceID]);
      assert.deepEqual((await open(item)).parts.find(p => p.correctionFrom).correctionFrom, from);
    }
    await edit(update(from), 409, "INVALID_CORRECTION");
  }
  await archive(true);
  await stale();
  await archive(false);
  await open(linked.get(task.id), "tutor");
  await history(lesson.sessionID, dependent.title);
  await edit({ id: witness.id, title: "Winter timetable notice" });
  await stale();
  const revised = { ...from, ...pin((await catalog()).get(witness.id)) };
  await edit(update(revised));
  const repaired = await catalog();
  assert.deepEqual((await open(repaired.get(task.id), "tutor")).parts.find(p => p.correctionFrom).correctionFrom, revised);
  await edit(update(null, ""));
  const restored = await catalog();
  await unavailable(repaired.get(task.id));
  assert.ok(restored.get(task.id).task);
  assert.equal(restored.get(witness.id).updates, undefined);
  assert.deepEqual((await open(restored.get(reading.id))).parts, openOriginal.parts);
  assert.deepEqual(await api("/sources/" + file.sourceID + "/download"), bytes);
  assert.deepEqual(calls.slice(start), ["timetable", "bulletin"]);
}

try {
  const { api, request, selection } = await client("owner");
  const { request: other, userID: neighbor } = await client("neighbor");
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
  const chat = { ...op(), messages:[{role:"user", content:"Remove the first section."}], selection };
  assert.equal((await api(review)).draft.guide,true);
  assert.equal((await request("POST", review + "/chat",chat)).code,"GUIDE_REVIEW");
  await other("GET", review, undefined, 404, "NOT_FOUND");
  await other("POST", control, { ...change(1), action: "cancel" }, 404, "NOT_FOUND");
  start();
  await completed(a.jobID);
  assert.equal((await request("POST", review + "/chat",chat)).code,"GUIDE_REVIEW");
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
  await other("GET", session + "/readings", undefined, 404, "NOT_FOUND");
  const opening = await api(session);
  const contents = await api(session + "/readings");
  assert.equal(contents.version, opening.version);
  assert.equal(contents.items[0].item.id, reading.id);
  assert.equal(contents.items[0].item.version, reading.version);
  assert.ok(contents.items[0].parts.some(p => p.text === prompt));
  assert.ok(!JSON.stringify(contents).includes(key));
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

  const correction = "1. Which mark identifies the leeward buoy?";
  async function history(sessionID, expectedTitle, resume = false) {
    const catalog = await api(base + "/tutor/catalog", { query: "", topicID: null, conceptID: null, objectiveID: null, sourceIDs: [] });
    for (const [name, list] of [["Tutor", catalog], ["Global", await api("/study/activity")],
      ["Subject", await api("/study/activity?subjectID=" + id)]]) {
      const summary = JSON.stringify(list);
      for (const privateText of [key, prompt, correction, turn.message, boarding, bulletin, limit]) {
        assert.ok(!summary.includes(privateText), name + " exposed private lesson content");
      }
      if (expectedTitle === undefined) {
        assert.ok(!summary.includes(sessionID), name + " still offers a stale lesson");
        continue;
      }
      assert.equal(list.sessions.find(s => s.id === sessionID)?.title, expectedTitle, name + " lesson title");
      if (list !== catalog) {
        const suggestion = list.suggestions.find(s => s.sessionID === sessionID);
        if (resume) {
          assert.equal(suggestion?.reason, "resume", name + " missing resume");
          assert.equal(suggestion.title, expectedTitle);
          const reading = catalog.sessions.find(s => s.id === sessionID).reading;
          assert.ok(reading?.id && reading.version);
          assert.deepEqual(suggestion.reading, { id: reading.id, version: reading.version });
        } else assert.equal(suggestion, undefined);
      }
    }
  }
  await history(lesson.sessionID, title, true);
  const unrelated = catalog.items.find(m => m.sourceIDs.includes(b.sourceID));
  await request("PATCH", materials, { ...change(saved.version), edit: { id: unrelated.id, title: "Pier observations" } });
  await history(lesson.sessionID, title, true);
  await api(session);

  // Correct the source while a reply is in flight. It must not be published.
  const pending = request("POST", session + "/turns", ask(updated, "Check again."), 409, "TUTOR_STALE")
    .catch(error => { failure ??= error; });
  try {
    await until(() => calls.length === 6);
    await request("PATCH", materials, { ...change((await head()).version), edit: { id: item.id,
      corrections: [{ segmentID: question.parts[0].segmentID, text: correction }] } });
  } finally { returnReply.resolve(); }
  await pending;
  check();
  await history(lesson.sessionID);
  await request("GET", session, undefined, 409, "TUTOR_STALE");
  await request("POST", session + "/turns", ask(updated, "Still there?"), 409, "TUTOR_STALE");
  await request("GET", session + "/readings", undefined, 409, "TUTOR_STALE");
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
  const restored = await api(reimport), [preserved] = restored.draft.materials;
  await request("PATCH", reimport + "/materials", { ...change(restored.version), selection: [{ id: preserved.id, selected: false }] },
    400, "INVALID_SELECTION");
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
  const revised = await api(current + "/readings");
  assert.ok(JSON.stringify(revised).includes(correction));
  assert.ok(!JSON.stringify(revised).includes(prompt));
  const view = await api(current);
  assert.ok(JSON.stringify(view).includes(correction));
  assert.ok(!JSON.stringify(view).includes(key));
  await history(reopened.sessionID, fresh.title);
  await history(lesson.sessionID);
  await request("PATCH", base + "/sources/" + a.sourceID, { ...change(latest.version), archived: true });
  await history(reopened.sessionID);
  await request("GET", current, undefined, 409, "TUTOR_STALE");
  await request("POST", current + "/turns", ask(view, "Where is it?"), 409, "TUTOR_STALE");
  assert.ok(!(await api(materials)).items.some(m => m.id === item.id));

  assert.deepEqual(calls.slice(4), ["ask", "ask", "sheet"]);
  await selectedPages({ api, request, other, selection, base, materials, save });
  await updatedReading({ api, request, other, base, materials, upload, save, head, launch, history });
  await sourceOnly({ api, request, base, selection, upload });
  const ledger = await db.select().from(t.aiRequests);
  assert.equal(ledger.filter(row => row.status !== "withheld").length, calls.length);
  assert.equal(ledger.filter(row => row.status === "withheld").length, 1);
  assert.deepEqual(ledger.filter(row => row.funding === "api").map(row => row.model), [replacement.model]);
  await withheldVoice(neighbor);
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
