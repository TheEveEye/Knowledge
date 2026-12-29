import { assertOffline, networkAudit, setLocalResponder } from "../tutor-live/offline.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { maximumSourceBytes } from "@knowledge/contracts";
import { CredentialVault } from "../../packages/backend/dist/ai.js";
import { runWorker } from "../../packages/backend/dist/worker.js";
import * as t from "../../packages/backend/dist/schema.js";
import { write } from "../tutor-live/exchange.mjs";
import { collectIDs } from "./identifiers.mjs";
import { digest, exchange } from "./exchange.mjs";

const path = z.string().refine(isAbsolute);
const page = z.int().positive();
const range = z.strictObject({ first: page, last: page, total: page })
  .refine(({ first, last, total }) => first <= last && last <= total && (first > 1 || last < total),
    "Choose part of the PDF, or omit readingPages for the entire file");
export const importManifest = z.strictObject({
  subject: z.string().min(1).max(160),
  files: z.array(z.strictObject({ title: z.string().min(1).max(240), path,
    kind: z.enum(["markdown", "text", "images", "pdf"]), readingPages: range.optional() })).min(1).max(32),
  objectives: z.boolean().optional(), materialsOnly: z.boolean().optional(),
  replay: path.optional(), pin: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  pagesFrom: path.optional(), pagesPin: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  retryRejectedPages: z.literal(true).optional(),
}).refine(value => !!value.replay === !!value.pin && !!value.pagesFrom === !!value.pagesPin &&
  !(value.replay && value.pagesFrom) && !(value.objectives && value.materialsOnly))
  .refine(value => !value.retryRejectedPages || !!value.pagesFrom, "Page repairs require pinned pages")
  .refine(value => value.files.every(file => !file.readingPages ||
    (file.kind === "pdf" && !value.materialsOnly && !value.objectives)), "readingPages requires a PDF study guide");

export function prepare({ title, kind, path, readingPages }) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= maximumSourceBytes, "Expected a local source up to 25 MiB");
  const bytes = readFileSync(path);
  const photos = kind === "images" ? [{ name: basename(path), byteCount: bytes.length }] : undefined;
  return { bytes, metadata: { title, kind, photos, ...(readingPages && { readingPages }) }, sha256: digest(bytes) };
}

// Check all extracted passages, including structural lines absent from the guide.
export function checkReading(sourceID, { first, last }, passages, materials) {
  const pages = new Map();
  for (const { id, page } of passages) {
    assert.ok(Number.isInteger(page) && first <= page && page <= last, "Passage outside readingPages");
    pages.set(id, page);
  }
  const parts = materials.flatMap(item => item.parts);
  assert.ok(parts.length, "Empty scoped reading");
  for (const { sourceID: owner, segmentID, page } of parts) {
    assert.equal(owner, sourceID, "Unexpected reading source");
    assert.ok(pages.has(segmentID) && pages.get(segmentID) === page, "Reading part does not match passage page");
  }
}

export function fresh(output, replay) {
  path.parse(output);
  const folder = realpathSync(dirname(resolve(output)));
  const parent = relative(process.cwd(), folder);
  assert.ok(parent.startsWith("../") || parent === ".data" || parent.startsWith(".data/"),
    "Keep recordings outside the checkout or under .data/");
  if (replay) {
    const location = relative(realpathSync(replay), folder);
    assert.ok(location === ".." || location.startsWith("../"), "Never write to a replay recording");
  }
  mkdirSync(output, { mode: 0o700 });
}

export async function account(app, db, email, remoteAddress) {
  const origin = process.env.AUTH_BASE_URL;
  const password = randomBytes(22).toString("hex");
  const signup = await app.inject({ method: "POST", url: "/api/auth/sign-up/email", remoteAddress,
    headers: { origin }, payload: { email, password, name: "Rehearsal" } });
  assert.equal(signup.statusCode, 200, "Disposable signup failed");
  const [{ id: userId }] = await db.update(t.user).set({ emailVerified: true })
    .where(eq(t.user.email, email)).returning({ id: t.user.id });
  const connectionID = randomUUID();
  await db.insert(t.aiConnections).values({ userId, id: connectionID, label: "Local script", clientId: "test",
    providerSubject: "fixture", credentials: new CredentialVault().seal({ accessToken: "fixture",
      expiresAt: Date.now() + 86_400_000 }, userId + ":" + connectionID) });
  const selection = { funding: "chatgpt", connectionID, model: "fixture", reasoning: "automatic" };
  const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", remoteAddress,
    headers: { origin }, payload: { email, password } });
  assert.equal(login.statusCode, 200, "Disposable login failed");
  const authorization = "Bearer " + login.headers["set-auth-token"];
  async function api(url, payload, headers) {
    const res = await app.inject({ method: payload ? "POST" : "GET", url: "/api/v1" + url,
      remoteAddress, headers: { origin, authorization, ...headers }, payload });
    assert.equal(res.statusCode, 200, url + " failed " + (res.statusCode === 200 ? "" : res.body.slice(0, 400)));
    return url.endsWith("/download") ? res.rawPayload : res.json();
  }
  return { fixture: { email, password, userId, selection }, api };
}

export async function importCourse({ app, db, manifest, output, afterSave, email = "rehearsal@example.test", remoteAddress, existing }) {
  assertOffline();
  assert.ok(process.execArgv.includes("./tests/tutor-live/offline.mjs") &&
    process.execArgv.includes("./tests/import-live/preload.mjs"), "Use the offline import launcher");
  assert.equal(process.env.DB_USER, "knowledge_api");
  assert.equal(process.env.SOURCE_DIRECTORY, process.env.DB_HOST + "/sources");
  assert.equal(process.env.CHATGPT_SELF_HOSTED_ENABLED, "true");
  assert.ok(!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === "local-only");
  const { subject, files, objectives = false, materialsOnly = false, replay, pin, pagesFrom, pagesPin,
    retryRejectedPages } = importManifest.parse(manifest);
  fresh(output, replay ?? pagesFrom);
  const sources = files.map(file => {
    const { metadata, sha256 } = prepare(file);
    return { ...metadata, sha256 };
  });
  const recording = exchange(output, { subject, sources, objectives, materialsOnly },
    { replay, pin, pagesFrom, pagesPin, retryRejectedPages });
  const before = networkAudit();
  const controller = new AbortController();
  const started = Date.now(), imports = [], identifiers = [];
  let worker, workerError;
  setLocalResponder(recording.handle);
  try {
    const { fixture, api } = existing ?? await account(app, db, email, remoteAddress);
    const { selection, userId } = fixture;
    const { subject: { id: subjectId } } = await api("/subjects", { name: subject, operationID: randomUUID() });
    const owned = table => and(eq(table.userId, userId), eq(table.subjectId, subjectId));
    const jobs = () => db.select({ id: t.jobs.id, kind: t.jobs.kind, status: t.jobs.status,
      error: t.jobs.error, progress: t.jobs.progress }).from(t.jobs).where(owned(t.jobs));
    worker = runWorker(controller.signal).catch(error => { workerError = error; });
    async function settle(commit) {
      while (true) {
        if (workerError) throw workerError;
        recording.check();
        assertOffline();
        const rows = await jobs();
        if (commit && !commit.savedMs && rows.some(j => j.id === commit.saveJobID && j.status === "completed")) {
          commit.savedMs = Date.now() - started;
        }
        const active = rows.filter(j => j.kind !== "prepareRecall" && j.status !== "completed");
        if (!active.length) return;
        for (const job of active) assert.ok(["queued", "running"].includes(job.status),
          job.kind + " " + job.status + ": " + job.error);
        assert.ok(Date.now() - started < 3_600_000, "Import timed out");
        await delay(200);
      }
    }
    const scoped = new Map();
    for (const [i, file] of files.entries()) {
      const { bytes, metadata, sha256 } = prepare(file);
      assert.equal(sha256, sources[i].sha256, "Source changed during import");
      const upload = { ...metadata, operationID: randomUUID(), selection, materialsOnly,
        objectiveSelection: objectives ? selection : null };
      let receipt;
      identifiers.push(await collectIDs(recording.identifiers?.[i], async () => {
        receipt = await api("/subjects/" + subjectId + "/imports/upload", bytes, {
          "content-type": "application/octet-stream",
          "x-knowledge-import": Buffer.from(JSON.stringify(upload)).toString("base64"),
        });
        recording.bind?.(i, receipt.sourceID);
        receipt.uploadMs = Date.now() - started;
        await settle();
      }));
      const { importID, sourceID, jobID } = receipt;
      assert.ok(importID && sourceID && jobID);
      const milestone = { importID, sourceID, jobID, sha256, uploadMs: receipt.uploadMs };
      imports.push(milestone);
      const route = "/imports/" + importID;
      const review = await api(route);
      write(join(output, "review-" + (i + 1) + ".json"), review);
      assert.equal(review.status, "review");
      if (file.readingPages) {
        milestone.readingPages = file.readingPages;
        assert.equal(review.sourceID, sourceID);
        assert.equal(review.draft.guide, true);
        const passages = await db.select({ id: t.passages.id, page: t.passages.page }).from(t.passages)
          .where(and(owned(t.passages), eq(t.passages.sourceId, sourceID)));
        checkReading(sourceID, file.readingPages, passages, review.draft.materials);
        scoped.set(sourceID, { readingPages: file.readingPages, passages });
      }
      milestone.reviewMs = Date.now() - started;
      const save = await api(route + "/save", { operationID: randomUUID(), expectedVersion: review.version,
        expectedSelection: selection });
      assert.ok(save.jobID, "Save requires a decision. Refusing to edit the draft");
      milestone.saveJobID = save.jobID;
      await settle(milestone);
      assert.equal((await api(route)).status, "saved", "Save did not complete");
      milestone.readyMs = Date.now() - started;
      const source = await api("/sources/" + sourceID);
      assert.equal(source.status, "ready");
      assert.equal(source.digest, sha256);
      if (file.readingPages) assert.deepEqual(source.readingPages, file.readingPages);
      assert.equal(digest(await api("/sources/" + sourceID + "/download")), sha256, "Original download changed");
      await afterSave?.({ api, subjectId, index: i, sourceID });
    }
    controller.abort();
    await worker;
    if (workerError) throw workerError;
    const result = recording.finish(identifiers);
    assertOffline();
    const network = networkAudit();
    assert.equal(network.responsePosts - before.responsePosts, result.responsePosts);
    assert.equal(network.livePosts, before.livePosts);
    const entries = await db.select({ record: t.entities.record }).from(t.entities).where(owned(t.entities));
    for (const [sourceID, { readingPages, passages }] of scoped) {
      const approved = entries.filter(({ record }) => record.kind === "material" &&
        (record.fields.sourceID === sourceID || record.fields.parts.some(part => part.sourceID === sourceID)))
        .map(({ record }) => record.fields);
      checkReading(sourceID, readingPages, passages, approved);
    }
    write(join(output, "entries.json"), entries.map(item => item.record));
    write(join(output, "objectives.json"), await db.select().from(t.objectiveGroups).where(owned(t.objectiveGroups)));
    write(join(output, "result.json"), { ...result, mode: replay ? "replay" : pagesFrom ? "record-with-pinned-pages" : "record",
      renderer: "offline PDF.js and @napi-rs/canvas", imports, network, jobs: await jobs() });
    return { ...fixture, api, subjectId, imports, digest: result.digest, responsePosts: result.responsePosts };
  } catch (error) {
    write(join(output, "failed.json"), { message: error.message, imports, network: networkAudit() });
    throw error;
  } finally {
    controller.abort();
    await worker;
    setLocalResponder(() => { throw Error("Import closed"); });
    assertOffline();
  }
}
