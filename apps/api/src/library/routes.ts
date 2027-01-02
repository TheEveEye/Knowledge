import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, gt, ne, sql } from "drizzle-orm";
import { AIService, ChatService, DomainError, FileStore, ImportService, JobQueue, LibraryService, RecallService, aiRequests, draftChangeSchema, draftProgress, entities, entityKinds, events, expected, imports, invalidate, jobDisplayColumns, jobDTO, jobs, mutation, mutationSchema, ownedSubject, pendingDecisions, preferences, requireValue, selectionSchema, sources as sourceRows, SourceService, uuid, workerHeartbeats } from "@knowledge/backend";
import type { Database } from "@knowledge/backend";
import { readImportBatch, readingPagesSchema, subjects as jobSubjects } from "@knowledge/backend";
import { MaterialService, materialAction, materialCatalog, materialEdit, materialScope, materialSelection, savedMaterialEdit } from "@knowledge/backend";
import { importBatchPreview } from "./import-batch.js";
import { courseIDs, type ImportSaveRequest } from "@knowledge/contracts";
import type pg from "pg";
import type { AccountPreferences, APIError, ImportDraft, Invalidation, JSONObject, LibraryBootstrap, Page, PendingDecision, Source, SubjectSnapshot } from "@knowledge/contracts";
import type { Authentication } from "../auth/auth.js";
import { authHeaders, forwardHeaders } from "../auth/routes.js";
import type { Config } from "../config.js";
import { RecallVoiceService, tutorVoiceOptions, voiceCommandSchema, voicePresentedSchema } from "@knowledge/backend";
import { ObjectiveService, subjectStudy } from "@knowledge/backend";
import { PracticeService, afterRecall, practiceEdit, practiceScope, practiceStart, practiceTurn, studyActivity } from "@knowledge/backend";
import { TutorService, tutorCatalogSchema, tutorStartSchema, tutorTurnSchema, tutorDiagnosticBatch, tutorDiagnosticChange, recordingHandshake, recordingMarkers,
  tutorLiveEventSchema, tutorReviseLiveSchema, tutorIllustrationSchema, tutorAdviserSchema, stageNotebookReview } from "@knowledge/backend";
import { VoiceDiagnostics, voiceDiagnosticBatch } from "../voice-diagnostics.js";

const pageSchema = z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
const createSchema = z.strictObject({ operationID: uuid, name: z.string().min(1).max(160), course: z.enum(courseIDs).optional() });
const materialChange = z.union([
  mutationSchema.extend({ edit: materialEdit }),
  mutationSchema.extend({ selection: materialSelection }),
]);
const answerSchema = mutationSchema.extend({ answer: z.string().min(1).max(20_000), inputValue: z.json().default(null) });
const object = z.record(z.string().max(120), z.json());
// Recover conversations already containing a blank assistant reply from older builds.
// Empty user messages remain invalid; empty assistant placeholders are never model input.
const chatMessages = z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(20_000) })).min(1).max(40)
  .refine(messages => messages.some(m => m.role === "user") && messages.every(m => m.role !== "user" || m.content.trim().length > 0))
  .transform(messages => messages.filter(m => m.content.trim().length > 0));
const parseID = (r: FastifyRequest, key: string) => uuid.parse((r.params as Record<string, unknown>)[key]);
const userID = (r: FastifyRequest) => requireValue((r as FastifyRequest & { knowledgeUserID: string | null }).knowledgeUserID);
const sourceDTO = (s: Awaited<ReturnType<SourceService["get"]>>): Source => ({ id: s.id, subjectID: s.subjectId, title: s.title,
  kind: s.kind as Source["kind"], digest: s.digest, byteCount: s.byteCount, status: s.status as Source["status"],
  error: s.error, archived: s.archived, createdAt: s.createdAt.toISOString(),
  ...(s.photos && { photos: s.photos }), ...(s.readingPages && { readingPages: s.readingPages }) });
// Keep pagination on collection endpoints, without making app startup pay a
// phone-to-server round trip for every page.
async function collectPages<T>(read: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do { const page = await read(cursor); items.push(...page.items); cursor = page.nextCursor ?? undefined; } while (cursor);
  return items;
}
function stream(reply: FastifyReply) {
  const headers: Record<string, string | number | string[]> = {};
  for (const [key, value] of Object.entries(reply.getHeaders())) if (value !== undefined) headers[key] = value;
  reply.hijack(); reply.raw.writeHead(200, { ...headers, "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  reply.raw.flushHeaders();
  const heartbeat = setInterval(() => { if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(": heartbeat\n\n"); }, 5000);
  reply.raw.once("close", () => clearInterval(heartbeat));
  return (event: string, data: unknown) => { if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
}
export function registerLibraryRoutes(parent: FastifyInstance, db: Database, pool: pg.Pool, auth: Authentication, config: Config) {
  const files = new FileStore(), library = new LibraryService(db, files), queue = new JobQueue(db), ai = new AIService(db, pool), sources = new SourceService(db, files), importer = new ImportService(db, ai, queue), recall = new RecallService(db, ai, queue);
  const shutdown = new AbortController();
  const recallVoice = new RecallVoiceService(recall, ai);
  const objectives = new ObjectiveService(db, ai, queue);
  const tutor = new TutorService(db, ai);
  const practice = new PracticeService(db, ai, recall);
  const materials = new MaterialService(db, ai);
  const pruneTutorDiagnostics = () => { void Promise.all([tutor.diagnostics.prune(), tutor.recordings.prune()]).catch(() => {
    parent.log.warn("Unable to prune expired Tutor diagnostics");
  }); };
  const pruneTimer = setInterval(pruneTutorDiagnostics, 3_600_000);
  pruneTimer.unref();
  let audioReviews: Promise<void> | undefined;
  parent.addHook("onReady", async () => { pruneTutorDiagnostics(); audioReviews = tutor.recordings.run(shutdown.signal); });
  parent.addHook("preClose", async () => {
    clearInterval(pruneTimer);
    shutdown.abort();
    await Promise.all([recall.close(), tutor.diagnostics.close(), tutor.recordings.capture.close(), audioReviews]);
  });
  const voiceDiagnostics = new VoiceDiagnostics();
  parent.addHook("preClose", async () => { await voiceDiagnostics.close(); });
  parent.addHook("preClose", async () => { await recallVoice.close(); });
  parent.register(async app => {
    app.decorateRequest("knowledgeUserID", null);
    app.setErrorHandler((error, request, reply) => {
      if (error instanceof DomainError) return reply.code(error.statusCode).send({ code: error.code, message: error.message, requestID: request.id } satisfies APIError);
      if (error instanceof Error && "code" in error && error.code === "FST_ERR_CTP_BODY_TOO_LARGE") return reply.code(413).send({ code: "SOURCE_TOO_LARGE", message: "Choose a file of at most 25 MiB.", requestID: request.id } satisfies APIError);
      if (error instanceof z.ZodError) return reply.code(400).send({ code: "INVALID_REQUEST", message: "The request did not match the required format.", requestID: request.id } satisfies APIError);
      request.log.error({ requestID: request.id, code: "APPLICATION_FAILURE" }, "Application request failed");
      return reply.code(500).send({ code: "INTERNAL_ERROR", message: "The operation could not be completed.", requestID: request.id } satisfies APIError);
    });
    app.addHook("onRequest", async (request, reply) => {
      const session = await auth.api.getSession({ headers: authHeaders(request, config), returnHeaders: true }); forwardHeaders(session.headers, reply);
      if (!session.response?.user.emailVerified) throw new DomainError("UNAUTHORIZED", "Sign in to Knowledge to continue.", 401);
      (request as FastifyRequest & { knowledgeUserID: string }).knowledgeUserID = session.response.user.id;
      if (!["GET", "HEAD"].includes(request.method) && (typeof request.headers.origin !== "string" || !config.auth.trustedOrigins.includes(request.headers.origin))) throw new DomainError("INVALID_ORIGIN", "This request origin is not allowed.", 403);
    });
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 25 * 1024 * 1024 }, (_request, body, done) => done(null, body));
    app.post("/subjects/:subjectID/voice", { bodyLimit: 110_000 }, async (r, reply) => {
      // Accept older clients' selection field, but voice funding is server-owned.
      const { sdp, messages } = z.strictObject({ sdp: z.string().min(1).max(65_536).startsWith("v=0"), selection: selectionSchema.optional(),
        messages: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(1000) })).max(8) }).parse(r.body);
      const controller = new AbortController();
      const disconnected = () => { if (!reply.raw.writableEnded) controller.abort(); };
      reply.raw.once("close", disconnected);
      try {
        const owner = userID(r);
        await ownedSubject(db, owner, parseID(r, "subjectID"));
        return await ai.createSubjectVoiceSession(owner, sdp, messages, AbortSignal.any([shutdown.signal, controller.signal]));
      }
      finally { reply.raw.off("close", disconnected); }
    });
    app.get("/library", async (r): Promise<LibraryBootstrap> => {
      const owner = userID(r);
      const [subjects, drafts, prefs, connections, study] = await Promise.all([
        collectPages(cursor => library.list(owner, cursor, 100)),
        collectPages(cursor => importer.allDrafts(owner, cursor, 100)),
        db.select().from(preferences).where(eq(preferences.userId, owner)),
        ai.connections(owner),
        recall.dailyStudy(owner),
      ]);
      return { subjects, drafts, study, preferences: { version: prefs[0]?.version ?? 0, values: prefs[0]?.values ?? {} },
        configuration: { items: connections, recallChatGPTSwitchV1: true, photoImportV1: true, studyResourcesV1: true, practiceV1: true, functionGraphsV1: true, materialsV1: true, selfHostedEnabled: process.env.CHATGPT_SELF_HOSTED_ENABLED === "true", apiEnabled: !!process.env.OPENAI_API_KEY_FILE || !!process.env.OPENAI_API_KEY } };
    });
    app.get("/subjects/:subjectID/snapshot", async (r): Promise<SubjectSnapshot> => {
      const owner = userID(r), id = parseID(r, "subjectID");
      const { importID, knownRevisionID, knownDraftVersion } = z.strictObject({
        importID: uuid.optional(), knownRevisionID: uuid.optional(), knownDraftVersion: z.coerce.number().int().positive().max(2_147_483_647).optional(),
      }).parse(r.query);
      // One MVCC snapshot includes worker progress and Recall state as well as
      // the subject revision. Concurrent writes cannot mix versions in this read.
      return db.transaction(async tx => {
        const subject = await ownedSubject(tx, owner, id);
        // Contributions duplicate original wording/evidence already on display
        // entities. They remain in storage and in the explicit entry/history APIs.
        const entries = subject.revisionId === knownRevisionID ? undefined : (await tx.select({ record: entities.record }).from(entities).where(and(eq(entities.userId, owner), eq(entities.subjectId, id), ne(entities.kind, "contribution"), ne(entities.kind, "material"))).orderBy(asc(entities.id))).map(row => row.record);
        const sourceValues = await tx.select().from(sourceRows).where(and(eq(sourceRows.userId, owner), eq(sourceRows.subjectId, id))).orderBy(asc(sourceRows.id));
        // Project display fields in SQL: historical drafts and worker checkpoints
        // must not even travel from PostgreSQL to the API during navigation.
        const draftValues = await tx.select({ id: imports.id, subjectID: imports.subjectId, sourceID: imports.sourceId, baseRevisionID: imports.baseRevisionId,
          version: imports.version, status: imports.status, selection: imports.selection, createdAt: imports.createdAt, updatedAt: imports.updatedAt,
          draft: sql<JSONObject | null>`CASE WHEN ${imports.id} = ${importID ?? null}::uuid AND ${imports.status} <> 'saved'
            AND ${imports.version} IS DISTINCT FROM ${knownDraftVersion ?? null}::integer THEN ${imports.draft} ELSE NULL END`,
        }).from(imports).where(and(eq(imports.userId, owner), eq(imports.subjectId, id))).orderBy(asc(imports.id));
        const jobValues = await tx.select(jobDisplayColumns).from(jobs).where(and(eq(jobs.userId, owner), eq(jobs.subjectId, id))).orderBy(asc(jobs.id));
        const decisionValues = await tx.select({ id: pendingDecisions.id, subjectID: pendingDecisions.subjectId, importID: pendingDecisions.importId, state: pendingDecisions.state, version: pendingDecisions.version }).from(pendingDecisions).where(and(eq(pendingDecisions.userId, owner), eq(pendingDecisions.subjectId, id))).orderBy(asc(pendingDecisions.id));
        const dashboard = await recall.dashboard(owner, id, null, tx, entries, subject);
        const catalog = await materialCatalog(tx, owner, id);
        return { subject: { id: subject.id, name: subject.name, version: subject.version, revisionID: subject.revisionId, createdAt: subject.createdAt.toISOString(), updatedAt: subject.updatedAt.toISOString() },
          entries: entries ?? null, sources: sourceValues.map(sourceDTO),
          materials: await catalog.studySummaries(),
          drafts: draftValues.map(draft => ({ ...draft, status: draft.status as ImportDraft["status"], createdAt: draft.createdAt.toISOString(), updatedAt: draft.updatedAt.toISOString() })),
          jobs: jobValues.map(jobDTO), decisions: decisionValues, recall: dashboard };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    });
    app.get("/subjects", async r => { const q = pageSchema.parse(r.query); return library.list(userID(r), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); });
    app.post("/subjects", async r => { const b = createSchema.parse(r.body); return library.create(userID(r), b.operationID, b.name, b.course); });
    app.get("/subjects/:subjectID", r => library.subject(userID(r), parseID(r, "subjectID")));
    app.patch("/subjects/:subjectID", r => { const b = mutationSchema.extend({ name: z.string().min(1).max(160) }).parse(r.body); return library.rename(userID(r), parseID(r, "subjectID"), b.operationID, b.expectedVersion, b.name); });
    app.delete("/subjects/:subjectID", r => { const b = mutationSchema.parse(r.body); return library.delete(userID(r), parseID(r, "subjectID"), b.operationID, b.expectedVersion); });
    app.get("/subjects/:subjectID/entries", r => { const q = pageSchema.extend({ kind: z.enum(entityKinds).optional(), search: z.string().max(200).optional() }).parse(r.query); return library.entries(userID(r), parseID(r, "subjectID"), q.kind, q.cursor ? uuid.parse(q.cursor) : undefined, q.limit, q.search); });
    app.patch("/subjects/:subjectID/entries/:entityID", r => { const b = mutationSchema.extend({ fields: object }).parse(r.body); return library.edit(userID(r), parseID(r, "subjectID"), parseID(r, "entityID"), b.operationID, b.expectedVersion, b.fields as JSONObject); });
    app.post("/subjects/:subjectID/entries/:entityID/suggestions/:sourceID/undo", r => { const b = mutationSchema.extend({ wordingIndex: z.number().int().nonnegative().nullable().default(null) }).parse(r.body); return library.undoSuggestion(userID(r), parseID(r, "subjectID"), parseID(r, "entityID"), parseID(r, "sourceID"), b.operationID, b.expectedVersion, b.wordingIndex); });
    app.get("/subjects/:subjectID/entries/:entityID/study", r => subjectStudy(db, userID(r), parseID(r, "subjectID"), parseID(r, "entityID")));
    app.get("/subjects/:subjectID/entries/:entityID", r => library.entry(userID(r), parseID(r, "subjectID"), parseID(r, "entityID")));
    app.put("/subjects/:subjectID/placements/:conceptID", r => { const b = mutationSchema.extend({ topicID: uuid.nullable(), locked: z.boolean() }).parse(r.body); return library.move(userID(r), parseID(r, "subjectID"), parseID(r, "conceptID"), b.operationID, b.expectedVersion, b.topicID, b.locked); });
    app.get("/subjects/:subjectID/history", r => { const q = pageSchema.parse(r.query); return library.history(userID(r), parseID(r, "subjectID"), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); });
    app.get("/subjects/:subjectID/history/:revisionID", r => library.revision(userID(r), parseID(r, "subjectID"), parseID(r, "revisionID")));
    app.post("/subjects/:subjectID/history/:revisionID/undo", r => { const b = mutationSchema.extend({ choices: z.record(z.string(), z.enum(["current", "incoming"])).default({}) }).parse(r.body); return library.undo(userID(r), parseID(r, "subjectID"), parseID(r, "revisionID"), b.operationID, b.expectedVersion, b.choices); });
    app.get("/subjects/:subjectID/sources", async r => { const q = pageSchema.parse(r.query), page = await sources.page(userID(r), parseID(r, "subjectID"), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); return { ...page, items: page.items.map(sourceDTO) }; });
    const uploadFields = z.strictObject({ operationID: uuid, title: z.string().min(1).max(240), kind: z.enum(["pdf", "text", "markdown"]) });
    const importSettings = { selection: selectionSchema, objectiveSelection: selectionSchema.nullish() };
    const uploadImport = uploadFields.extend({ ...importSettings, kind: z.enum(["pdf", "text", "markdown", "images"]),
      readingPages: readingPagesSchema.optional(),
      photos: z.array(z.strictObject({ name: z.string().min(1).max(160), byteCount: z.number().int().positive() })).min(1).max(32).optional() });
    app.post("/subjects/:subjectID/sources", { bodyLimit: 25 * 1024 * 1024 }, async r => {
      const q = uploadFields.parse(r.query);
      if (!Buffer.isBuffer(r.body)) throw new DomainError("INVALID_SOURCE", "Upload source bytes as application/octet-stream.");
      return sources.upload(userID(r), parseID(r, "subjectID"), q.operationID, q.title, q.kind, r.body);
    });
    app.post("/subjects/:subjectID/imports/upload", { bodyLimit: 25 * 1024 * 1024 }, async r => {
      if (!Buffer.isBuffer(r.body)) throw new DomainError("INVALID_SOURCE", "Upload source bytes as application/octet-stream.");
      // The body stays binary. Keep the UTF-8 title and provider selection out of the URL.
      const encoded = z.base64().max(6144).parse(r.headers["x-knowledge-import"]);
      let metadata: unknown;
      try { metadata = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(encoded, "base64"))); }
      catch { throw new DomainError("INVALID_REQUEST", "The import settings could not be read."); }
      const b = uploadImport.parse(metadata);
      return sources.upload(userID(r), parseID(r, "subjectID"), b.operationID, b.title, b.kind, r.body,
        { selection: b.selection, objectiveSelection: b.objectiveSelection ?? null, photos: b.photos,
          readingPages: b.readingPages });
    });
    app.patch("/subjects/:subjectID/sources/:sourceID", r => {
      const b = mutationSchema.extend({ archived: z.boolean() }).parse(r.body);
      return materials.archive(userID(r), parseID(r, "subjectID"), parseID(r, "sourceID"), b.operationID, b.expectedVersion, b.archived);
    });
    app.get("/sources/:sourceID", async r => {
      const source = await sources.get(userID(r), parseID(r, "sourceID"));
      const saved = await db.select({ reviewNotes: sql<unknown>`${imports.draft}->'reviewNotes'` }).from(imports).where(and(eq(imports.userId, userID(r)), eq(imports.subjectId, source.subjectId), eq(imports.sourceId, source.id), eq(imports.status, "saved")));
      const reviewNotes = [...new Set(saved.flatMap(row => Array.isArray(row.reviewNotes) ? row.reviewNotes.filter((value): value is string => typeof value === "string") : []))];
      return { ...sourceDTO(source), reviewNotes };
    });
    app.get("/sources/:sourceID/passages", r => { const q = pageSchema.parse(r.query); return sources.passages(userID(r), parseID(r, "sourceID"), q.cursor ? z.coerce.number().int().min(-1).parse(q.cursor) : -1, q.limit); });
    app.get("/sources/:sourceID/download", async (r, reply) => {
      const source = await sources.get(userID(r), parseID(r, "sourceID"));
      const { page } = z.object({ page: z.coerce.number().int().positive().optional() }).parse(r.query);
      const photo = source.photos?.[(page ?? 1) - 1];
      if ((source.kind === "images" || page !== undefined) && !photo) throw new DomainError("NOT_FOUND", "This source page is unavailable.", 404);
      const start = source.photos?.slice(0, (page ?? 1) - 1).reduce((sum, p) => sum + p.byteCount, 0) ?? 0;
      reply.header("Content-Type", photo?.mediaType ?? (source.kind === "pdf" ? "application/pdf" : "text/plain; charset=utf-8"))
        .header("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(photo?.name ?? source.title));
      return reply.send(files.stream(source.storageKey, photo ? { start, end: start + photo.byteCount - 1 } : undefined));
    });
    app.get("/subjects/:subjectID/imports", r => { const q = pageSchema.parse(r.query); return importer.list(userID(r), parseID(r, "subjectID"), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); });
    app.post("/subjects/:subjectID/imports", r => {
      const b = z.strictObject({ operationID: uuid, sourceID: uuid, rereadOriginal: z.boolean().optional(),
        readingPages: readingPagesSchema.optional(), ...importSettings })
        .refine(v => !v.readingPages || v.rereadOriginal === true, "Choose a new reading to change pages.").parse(r.body);
      return importer.create(userID(r), parseID(r, "subjectID"), b.sourceID, b.selection, b.operationID,
        b.objectiveSelection ?? undefined, b.rereadOriginal, b.readingPages);
    });
    app.get("/imports", r => { const q = pageSchema.parse(r.query); return importer.allDrafts(userID(r), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); });
    app.get("/imports/:importID", r => importer.display(userID(r), parseID(r, "importID")));
    app.get("/imports/:importID/batches/:index", async r => {
      const owner = userID(r), importID = parseID(r, "importID");
      const { index } = z.object({ index: z.string().regex(/^(0|[1-9][0-9]*)$/).transform(Number).pipe(z.int().min(0).max(2_147_483_647)) }).parse(r.params);
      return importBatchPreview(db, owner, importID, await readImportBatch(db, owner, importID, index));
    });
    app.post("/imports/:importID/recheck", r => {
      const b = mutationSchema.extend({ selection: selectionSchema, expectedSelection: selectionSchema.optional(),
        scope: z.enum(["all", "directions", "unresolvedDirections"]).optional(), connectionIDs: z.array(uuid).min(1).max(1000).optional() }).parse(r.body);
      return importer.recheck(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, b.selection, b.expectedSelection, b.scope, b.connectionIDs);
    });
    app.post("/imports/:importID/passages/:passageID/review", r => { const b = mutationSchema.extend({ reviewed: z.boolean() }).parse(r.body), passageID = z.string().min(1).max(200).parse((r.params as { passageID: string }).passageID); return importer.acknowledgePassage(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, passageID, b.reviewed); });
    app.post("/imports/:importID/changes", r => { const b = mutationSchema.extend({ changes: z.array(draftChangeSchema).min(1).max(100) }).parse(r.body); return importer.changeDraft(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, b.changes); });
    app.post("/imports/:importID/changes/:changeID/undo", r => { const b = mutationSchema.parse(r.body); return importer.undoDraftChange(userID(r), parseID(r, "importID"), parseID(r, "changeID"), b.operationID, b.expectedVersion); });
    app.post("/imports/:importID/existing-facts/:factID/review", r => {
      const b = z.strictObject({ operationID: uuid, expectedVersion: z.number().int().positive(), reviewed: z.boolean() }).parse(r.body);
      return importer.acknowledgeExistingFact(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, parseID(r, "factID"), b.reviewed);
    });
    app.post("/imports/:importID/chat", async (r, reply) => {
      const b = z.strictObject({ operationID: uuid, selection: selectionSchema, messages: chatMessages }).parse(r.body);
      const importID = parseID(r, "importID");
      requireValue((await db.select({ id: imports.id }).from(imports).where(and(eq(imports.userId, userID(r)), eq(imports.id, importID))))[0]);
      const controller = new AbortController(); reply.raw.once("close", () => controller.abort()); const emit = stream(reply);
      try { const result = await new ChatService(db, ai).draft(userID(r), importID, b.operationID, b.selection, b.messages, AbortSignal.any([shutdown.signal, controller.signal]), text => emit("delta", { text }), value => emit("draftChanged", value)); emit("completed", result); }
      catch (error) { emit("failed", { code: error instanceof DomainError ? error.code : "CHAT_FAILED", message: error instanceof DomainError ? error.message : "The conversation was interrupted. Completed changes were kept." }); }
      finally { if (!reply.raw.destroyed) reply.raw.end(); }
    });
    app.patch("/imports/:importID", r => { const b = mutationSchema.extend({ changes: z.array(z.strictObject({ id: uuid, selected: z.boolean().optional(), name: z.string().min(1).max(240).optional(), fields: object.optional(), acceptMerge: z.boolean().optional(), resolutionAction: z.enum(["apply", "undo", "dismiss", "restore"]).optional() })).max(2000) }).parse(r.body); return importer.edit(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, b.changes); });
    app.patch("/imports/:importID/materials", r => {
      const b = materialChange.parse(r.body);
      return importer.editMaterial(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, "edit" in b ? b.edit : b.selection);
    });
    app.get("/subjects/:subjectID/materials", r => {
      const q = z.object({ search: z.string().max(500).default("") }).parse(r.query);
      return materials.search(userID(r), parseID(r, "subjectID"), q.search);
    });
    app.patch("/subjects/:subjectID/materials", r => {
      const b = mutationSchema.extend({ edit: savedMaterialEdit }).parse(r.body);
      return materials.edit(userID(r), parseID(r, "subjectID"), b.operationID, b.expectedVersion, b.edit);
    });
    app.post("/subjects/:subjectID/materials/open", r =>
      materials.read(userID(r), parseID(r, "subjectID"), materialScope.parse(r.body)));
    app.post("/subjects/:subjectID/materials/figure", { bodyLimit: 2048 }, async (r, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const controller = new AbortController();
      const disconnected = () => controller.abort();
      reply.raw.once("close", disconnected);
      try {
        return await materials.figure(userID(r), parseID(r, "subjectID"), r.body,
          AbortSignal.any([shutdown.signal, controller.signal, AbortSignal.timeout(15_000)]));
      } finally { reply.raw.off("close", disconnected); }
    });
    app.post("/subjects/:subjectID/materials/sessions", r => {
      const b = z.strictObject({ operationID: uuid, scope: materialScope }).parse(r.body);
      return materials.start(userID(r), parseID(r, "subjectID"), b.operationID, b.scope);
    });
    app.get("/subjects/:subjectID/materials/sessions/:sessionID", r =>
      materials.session(userID(r), parseID(r, "subjectID"), parseID(r, "sessionID")));
    app.post("/subjects/:subjectID/materials/sessions/:sessionID", (r, reply) => {
      const b = materialAction.parse(r.body);
      return studyCommand(r, reply, signal => materials.turn(userID(r), parseID(r, "subjectID"), parseID(r, "sessionID"), b, signal), null);
    });
    app.post("/imports/:importID/save", r => {
      const b: ImportSaveRequest = mutationSchema.extend({
        choices: z.record(z.string(), z.enum(["current", "incoming"])).default({}),
        expectedSubjectVersion: z.number().int().positive().nullable().default(null), decisionID: uuid.nullish(),
        expectedSelection: selectionSchema.optional(),
      }).parse(r.body);
      return importer.save(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion, b.choices, b.expectedSubjectVersion, b.decisionID, b.expectedSelection);
    });
    app.delete("/imports/:importID", r => { const b = mutationSchema.parse(r.body); return importer.delete(userID(r), parseID(r, "importID"), b.operationID, b.expectedVersion); });
    app.get("/subjects/:subjectID/decisions", async (r): Promise<Page<PendingDecision>> => { const subjectID = parseID(r, "subjectID"), q = pageSchema.parse(r.query); await ownedSubject(db, userID(r), subjectID); const rows = await db.select().from(pendingDecisions).where(and(eq(pendingDecisions.userId, userID(r)), eq(pendingDecisions.subjectId, subjectID), q.cursor ? gt(pendingDecisions.id, uuid.parse(q.cursor)) : undefined)).orderBy(asc(pendingDecisions.id)).limit(q.limit + 1); return { items: rows.slice(0, q.limit).map(d => ({ id: d.id, subjectID: d.subjectId, importID: d.importId, state: d.state, version: d.version })), nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null }; });
    app.get("/jobs/:jobID", async r => jobDTO(requireValue((await db.select(jobDisplayColumns).from(jobs).where(and(eq(jobs.userId, userID(r)), eq(jobs.id, parseID(r, "jobID")))))[0])));
    app.get("/jobs/progress", async r => {
      // The global draft list needs the current step and counts. Only send batch previews for
      // the selected subject. Lifecycle changes use ordinary job invalidations.
      const { subjectID, knownPlanID, allBatchesChecked } = z.strictObject({
        subjectID: uuid.optional(), knownPlanID: uuid.optional(), allBatchesChecked: z.literal("true").optional(),
      }).parse(r.query);
      // The source plan is fixed for the life of this job. Once the client has
      // every accepted batch it can also retain those rows through reconciliation.
      const delta = allBatchesChecked ? sql`${jobs.progress} - 'sourceSections' - 'batches'` : sql`${jobs.progress} - 'sourceSections'`;
      return db.select({
        id: jobs.id, subjectID: jobs.subjectId, revisionID: jobSubjects.revisionId, importID: jobs.importId,
        kind: jobs.kind, status: jobs.status, version: jobs.version, updatedAt: jobs.updatedAt,
        progress: sql<JSONObject>`CASE WHEN ${jobs.subjectId} IS DISTINCT FROM ${subjectID ?? null}::uuid
          THEN ${draftProgress}
          WHEN ${jobs.kind} = 'import' AND ${jobs.id} = ${knownPlanID ?? null}::uuid THEN ${delta}
          ELSE ${jobs.progress} END`,
      }).from(jobs).innerJoin(jobSubjects, and(eq(jobSubjects.userId, jobs.userId), eq(jobSubjects.id, jobs.subjectId)))
        .where(and(eq(jobs.userId, userID(r)), eq(jobs.status, "running"), sql`${jobs.kind} IN ('import', 'prepareCommit', 'prepareObjectives')`));
    });
    app.get("/subjects/:subjectID/jobs", async r => { const id = parseID(r, "subjectID"), q = pageSchema.parse(r.query); await ownedSubject(db, userID(r), id); const rows = await db.select(jobDisplayColumns).from(jobs).where(and(eq(jobs.userId, userID(r)), eq(jobs.subjectId, id), q.cursor ? gt(jobs.id, uuid.parse(q.cursor)) : undefined)).orderBy(asc(jobs.id)).limit(q.limit + 1); return { items: rows.slice(0, q.limit).map(jobDTO), nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null }; });
    app.post("/jobs/:jobID/control", r => { const b = mutationSchema.extend({ action: z.enum(["pause", "resume", "retry", "cancel"]), selection: selectionSchema.nullable().default(null) }).parse(r.body); return queue.control(userID(r), parseID(r, "jobID"), b.operationID, b.expectedVersion, b.action, b.selection); });
    app.get("/subjects/:subjectID/recall", r => { const q = z.strictObject({ topicID: uuid.optional() }).parse(r.query); return recall.dashboard(userID(r), parseID(r, "subjectID"), q.topicID ?? null); });
    app.get("/subjects/:subjectID/recall/materials", r => { const q = pageSchema.extend({ includeQuestions: z.enum(["true", "false"]).default("true") }).parse(r.query); return recall.materials(userID(r), parseID(r, "subjectID"), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit, q.includeQuestions === "true"); });
    app.post("/subjects/:subjectID/chat", async (r, reply) => {
      const b = z.strictObject({ selection: selectionSchema, messages: chatMessages, voice: z.boolean().default(false) }).parse(r.body);
      const subjectID = parseID(r, "subjectID"); await ownedSubject(db, userID(r), subjectID);
      const controller = new AbortController(); reply.raw.once("close", () => controller.abort());
      const emit = stream(reply), service = new ChatService(db, ai);
      try { const result = await service.subject(userID(r), subjectID, b.selection, b.messages, AbortSignal.any([shutdown.signal, controller.signal]), text => emit("delta", { text }), b.voice); emit("completed", result); }
      catch (error) { emit("failed", { code: error instanceof DomainError ? error.code : "CHAT_FAILED", message: error instanceof DomainError ? error.message : "The conversation was interrupted. Retry to continue." }); }
      finally { if (!reply.raw.destroyed) reply.raw.end(); }
    });
    // Keep requests alive while the text model works. Never send an unchecked
    // draft, partial assessment or voice handshake over this progress stream.
    async function studyCommand(r: FastifyRequest, reply: FastifyReply,
      work: (signal: AbortSignal, progress?: (phase: string) => void) => Promise<Record<string, unknown>>,
      presenter: TutorService | PracticeService | null = tutor) {
      const { view } = z.object({ view: z.literal("session").optional() }).parse(r.query);
      const owner = userID(r);
      reply.header("Cache-Control", "no-store");
      const controller = new AbortController();
      const signal = AbortSignal.any([shutdown.signal, controller.signal]);
      async function complete(progress?: (phase: string) => void) {
        const receipt = await work(signal, progress);
        if (!presenter || view !== "session" || signal.aborted || typeof receipt.sessionID !== "string") return receipt;
        // The operation retains only its receipt. A compact, confirmed view
        // saves another trip to the Pi at start and on each subsequent turn.
        // A read failure must never turn a committed command into a failed POST.
        try {
          const session = await presenter.presentation(owner, receipt.sessionID);
          if (session.version === receipt.version && Buffer.byteLength(JSON.stringify(session)) < 384_000) {
            return { ...receipt, session };
          }
        } catch { /* The client can retrieve the session with its existing GET. */ }
        return receipt;
      }
      const disconnect = () => { if (!reply.raw.writableEnded) controller.abort(); };
      reply.raw.once("close", disconnect);
      try {
        if (!r.headers.accept?.includes("text/event-stream")) return await complete();
        const emit = stream(reply);
        // Only stage names cross the stream before the verified session commits.
        try { emit("completed", await complete(phase => emit("progress", { phase }))); }
        catch (error) {
          emit("failed", error instanceof DomainError ? { code: error.code, message: error.message }
            : presenter === practice ? { code: "PRACTICE_INTERRUPTED", message: "Practice was interrupted. Retry to pick up your work." }
            : { code: "TUTOR_INTERRUPTED", message: "Tutor was interrupted. Retry to pick up your work." });
        } finally { if (!reply.raw.destroyed) reply.raw.end(); }
      } finally { reply.raw.off("close", disconnect); }
    }
    app.get("/study/activity", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      const { subjectID } = z.strictObject({ subjectID: uuid.optional() }).parse(r.query);
      return studyActivity(db, userID(r), subjectID);
    });
    app.get("/recall/sessions/:sessionID/practice", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return afterRecall(db, userID(r), parseID(r, "sessionID"));
    });
    app.post("/subjects/:subjectID/practice/catalog", r =>
      practice.catalog(userID(r), parseID(r, "subjectID"), practiceScope.parse(r.body)));
    app.post("/subjects/:subjectID/practice/sessions", (r, reply) => {
      const input = practiceStart.parse(r.body), subjectID = parseID(r, "subjectID");
      return studyCommand(r, reply, (signal, progress) => practice.start(userID(r), subjectID, input, signal, progress), practice);
    });
    app.get("/practice/sessions/:sessionID", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return practice.presentation(userID(r), parseID(r, "sessionID"));
    });
    app.post("/practice/sessions/:sessionID/edit", r =>
      practice.edit(userID(r), parseID(r, "sessionID"), practiceEdit.parse(r.body)));
    app.post("/practice/sessions/:sessionID/turn", (r, reply) => {
      const input = practiceTurn.parse(r.body), session = parseID(r, "sessionID");
      return studyCommand(r, reply, signal => practice.turn(userID(r), session, input, signal), practice);
    });
    app.post("/subjects/:subjectID/tutor/catalog", async (r, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { voiceVersions } = z.object({ voiceVersions: z.string().max(512).optional() }).parse(r.query);
      const catalog = await tutor.catalog(userID(r), parseID(r, "subjectID"), tutorCatalogSchema.parse(r.body));
      if (!voiceVersions) return catalog;
      const supported = new Set(voiceVersions.split(","));
      for (const session of catalog.sessions) {
        if (session.voiceVersion && !supported.has(session.voiceVersion)) session.voiceVersion = null;
      }
      return { ...catalog, voiceVersions: tutorStartSchema.shape.voiceVersion.unwrap().options };
    });
    app.get("/subjects/:subjectID/tutor/activity", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return tutor.mapActivity(userID(r), parseID(r, "subjectID"));
    });
    app.post("/subjects/:subjectID/tutor/sessions", { bodyLimit: 1_500_000 }, (r, reply) => {
      const input = tutorStartSchema.parse(r.body), subjectID = parseID(r, "subjectID");
      return studyCommand(r, reply, signal => tutor.start(userID(r), subjectID, input, signal));
    });
    app.get("/tutor/sessions/:sessionID", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return tutor.presentation(userID(r), parseID(r, "sessionID"));
    });
    app.get("/tutor/sessions/:sessionID/readings", (r, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const options = z.strictObject({ choices: z.literal("1").optional(), preview:uuid.optional() })
        .refine(q => !(q.preview && q.choices)).parse(r.query);
      return tutor.readings(userID(r), parseID(r, "sessionID"), options);
    });
    app.get("/tutor/sessions/:sessionID/examples/:version", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      const { version } = z.object({ version: z.coerce.number().int().positive().max(2147483647) }).parse(r.params);
      return tutor.example(userID(r), parseID(r, "sessionID"), version);
    });
    app.get("/tutor/sessions/:sessionID/diagnostics", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return tutor.diagnostics.read(userID(r), parseID(r, "sessionID"));
    });
    app.post("/tutor/sessions/:sessionID/diagnostics", { bodyLimit: 110_000 }, r =>
      tutor.diagnostics.append(userID(r), parseID(r, "sessionID"), tutorDiagnosticBatch.parse(r.body)));
    app.post("/tutor/sessions/:sessionID/diagnostics/settings", r =>
      tutor.diagnostics.change(userID(r), parseID(r, "sessionID"), tutorDiagnosticChange.parse(r.body)));
    app.get("/tutor/sessions/:sessionID/audio-review", (r, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return tutor.recordings.inspect(userID(r), parseID(r, "sessionID"));
    });
    app.post("/tutor/sessions/:sessionID/audio-review/markers", { bodyLimit: 65536 }, r =>
      tutor.recordings.mark(userID(r), parseID(r, "sessionID"), recordingMarkers.parse(r.body)));
    app.post("/tutor/sessions/:sessionID/audio-review/notebook", { bodyLimit: 1_200_000 }, (r, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return stageNotebookReview(db, ai.vault, userID(r), parseID(r, "sessionID"), r.body);
    });
    app.get("/tutor/sessions/:sessionID/audio-review/:recordingID/audio/:streamID", async (r, reply) => {
      const { track, from, to } = z.strictObject({ track: z.enum(["learner", "tutor", "both"]),
        from: z.coerce.number().int().nonnegative(), to: z.coerce.number().int().positive() }).parse(r.query);
      const clip = await tutor.recordings.playback(userID(r), parseID(r, "sessionID"), parseID(r, "recordingID"),
        parseID(r, "streamID"), track, from, to);
      return reply.header("Cache-Control", "private, no-store").type("audio/wav").send(clip);
    });
    app.delete("/tutor/sessions/:sessionID/audio-review/:recordingID", r =>
      tutor.recordings.remove(userID(r), parseID(r, "sessionID"), parseID(r, "recordingID")));
    app.post("/tutor/sessions/:sessionID/audio-review/:recordingID/replay", r => {
      const body = z.strictObject({ revision: z.number().int().positive() }).parse(r.body);
      return tutor.recordings.replay(userID(r), parseID(r, "sessionID"), parseID(r, "recordingID"), body.revision);
    });
    app.post("/tutor/sessions/:sessionID/turns", { bodyLimit: 1_500_000 }, (r, reply) => {
      const input = tutorTurnSchema.parse(r.body), id = parseID(r, "sessionID");
      return studyCommand(r, reply, signal => tutor.turn(userID(r), id, input, signal),
        !input.preview && (input.action !== "save" || !!input.sharedGraph || !!input.addReading) ? tutor : null);
    });
    app.post("/tutor/sessions/:sessionID/live-events", { bodyLimit: 1_500_000 }, (r, reply) => {
      const owner = userID(r), id = parseID(r, "sessionID"), event = tutorLiveEventSchema.parse(r.body);
      return studyCommand(r, reply, () => tutor.recordSpeech(owner, id, event));
    });
    app.post("/tutor/sessions/:sessionID/advice", { bodyLimit: 80_000 }, (r, reply) => {
      const owner = userID(r), id = parseID(r, "sessionID"), input = tutorAdviserSchema.parse(r.body);
      return studyCommand(r, reply, signal => tutor.advise(owner, id, input, signal), null);
    });
    app.post("/tutor/sessions/:sessionID/illustrations", { bodyLimit: 1_500_000 }, (r, reply) => {
      const owner = userID(r), id = parseID(r, "sessionID"), input = tutorIllustrationSchema.parse(r.body);
      return studyCommand(r, reply, signal => tutor.illustrate(owner, id, input, signal), null);
    });
    app.post("/tutor/sessions/:sessionID/live-events/revise", (r, reply) => {
      const owner = userID(r), id = parseID(r, "sessionID"), input = tutorReviseLiveSchema.parse(r.body);
      return studyCommand(r, reply, () => tutor.correctSpeech(owner, id, input));
    });
    app.get("/tutor/sessions/:sessionID/live-progress", (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return tutor.speechProgress(userID(r), parseID(r, "sessionID"));
    });
    app.post("/tutor/sessions/:sessionID/live-reviews/retry", (r, reply) => {
      const owner = userID(r), id = parseID(r, "sessionID");
      const input = mutationSchema.extend({ connectionID: uuid, token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(r.body);
      return studyCommand(r, reply, () => tutor.retrySpeech(owner, id, input));
    });
    app.post("/tutor/sessions/:sessionID/next", (r, reply) => {
      const key = z.string().regex(/^[a-f0-9]{64}$/);
      const input = mutationSchema.extend({ boardID: uuid, objectiveID: key, objectiveVersion: key, transitionID: key.optional(),
        diagnostics: z.boolean(), liveVersion: z.number().int().positive().optional(), guidedSkip: z.literal(true).optional(),
        resolveTransition: z.enum(["current", "next"]).optional() })
        .refine(v => !(v.guidedSkip && v.liveVersion) &&
          (!v.resolveTransition || !!v.transitionID && !v.guidedSkip && !v.liveVersion)).parse(r.body);
      const id = parseID(r, "sessionID");
      return studyCommand(r, reply, signal => tutor.advanceTopic(userID(r), id, input, signal));
    });
    app.post("/tutor/sessions/:sessionID/voice", { bodyLimit: 110_000 }, async (r, reply) => {
      const b = z.strictObject({ sdp: z.string().min(1).max(65_536), expectedVersion: z.number().int().positive(),
        dcid: z.number().int().min(0).max(65534).optional(), voiceOptions: tutorVoiceOptions.optional(),
        recording: recordingHandshake.optional() }).parse(r.body);
      const { opening, dialogue, plan, workspace, notebook } = z.object({ opening: z.enum(["live", "resume"]).optional(),
        notebook: z.literal("sketch").optional(),
        dialogue: z.literal("live").optional(), workspace: z.literal("live").optional(),
        plan: z.enum(["staged", "focused", "local"]).optional() }).parse(r.query);
      const controller = new AbortController();
      const disconnect = () => { if (!reply.raw.writableEnded) controller.abort(); };
      reply.header("Cache-Control", "no-store");
      reply.raw.once("close", disconnect);
      try { return await tutor.voice(userID(r), parseID(r, "sessionID"), b.expectedVersion, b.sdp,
        AbortSignal.any([shutdown.signal, controller.signal]), opening === "live", dialogue === "live", b.dcid, plan, workspace === "live",
        opening === "resume", b.voiceOptions, b.recording, notebook === "sketch"); }
      finally { reply.raw.off("close", disconnect); }
    });
    app.get("/subjects/:subjectID/objectives", r => objectives.list(userID(r), parseID(r, "subjectID")));
    app.post("/subjects/:subjectID/objectives/prepare", r => {
      const b = z.strictObject({ operationID: uuid, selection: selectionSchema, topicID: uuid.nullable().default(null),
        conceptIDs: z.array(uuid).optional() }).parse(r.body);
      return objectives.prepare(userID(r), parseID(r, "subjectID"), b.operationID, b.selection, b.topicID, b.conceptIDs);
    });
    app.post("/subjects/:subjectID/recall/prepare", r => { const b = z.strictObject({ operationID: uuid, selection: selectionSchema, regenerateMaterialID: uuid.nullable().default(null) }).parse(r.body); return recall.prepare(userID(r), parseID(r, "subjectID"), b.operationID, b.selection, b.regenerateMaterialID); });
    app.post("/subjects/:subjectID/recall/reset", r => { const b = mutationSchema.parse(r.body); return recall.reset(userID(r), parseID(r, "subjectID"), b.operationID, b.expectedVersion); });
    app.get("/subjects/:subjectID/recall/sessions", r => { const q = pageSchema.parse(r.query); return recall.sessions(userID(r), parseID(r, "subjectID"), q.cursor ? uuid.parse(q.cursor) : undefined, q.limit); });
    app.post("/subjects/:subjectID/recall/sessions", r => { const b = z.strictObject({ operationID: uuid, selection: selectionSchema, topicID: uuid.nullable().default(null), mode: z.enum(["text", "voice"]).default("text") }).parse(r.body); return recall.newSession(userID(r), parseID(r, "subjectID"), b.operationID, b.selection, b.topicID, b.mode); });
    app.post("/recall/sessions/:sessionID/voice", { bodyLimit: 70_000 }, async (r, reply) => {
      const b = z.strictObject({ sdp: z.string().min(1).max(65_536).startsWith("v=0"), protocolVersion: z.number().int().min(1).max(5).default(1) }).parse(r.body);
      const controller = new AbortController(), disconnected = () => { if (!reply.raw.writableEnded) controller.abort(); };
      reply.raw.once("close", disconnected);
      try { return await recallVoice.connect(userID(r), parseID(r, "sessionID"), b.sdp, AbortSignal.any([shutdown.signal, controller.signal]), b.protocolVersion); }
      finally { reply.raw.off("close", disconnected); }
    });
    app.get("/debug/voice-diagnostics", async (r, reply) => {
      reply.header("Cache-Control", "no-store");
      return { files: await voiceDiagnostics.list(userID(r)) };
    });
    app.get("/debug/voice-diagnostics/:sessionID/:voiceID", async (r, reply) => {
      const sessionID = parseID(r, "sessionID"), voiceID = parseID(r, "voiceID");
      await recall.session(userID(r), sessionID);
      reply.header("Cache-Control", "no-store").header("Content-Type", "application/x-ndjson")
        .header("Content-Disposition", `attachment; filename="voice-${voiceID}.jsonl"`);
      return voiceDiagnostics.read(userID(r), sessionID, voiceID);
    });
    app.post("/recall/sessions/:sessionID/voice/:voiceID/diagnostics", { bodyLimit: 64_000 }, async r => {
      const owner = userID(r), sessionID = parseID(r, "sessionID"), voiceID = parseID(r, "voiceID");
      recallVoice.get(owner, sessionID, voiceID);
      await voiceDiagnostics.append(owner, sessionID, voiceID, voiceDiagnosticBatch.parse(r.body));
      return { accepted: true };
    });
    app.post("/recall/sessions/:sessionID/voice/:voiceID/command", r => recallVoice.get(userID(r), parseID(r, "sessionID"), parseID(r, "voiceID")).command(voiceCommandSchema.parse(r.body)));
    app.post("/recall/sessions/:sessionID/voice/:voiceID/presented", r => {
      const b = voicePresentedSchema.parse(r.body);
      return recallVoice.get(userID(r), parseID(r, "sessionID"), parseID(r, "voiceID")).presented(b.turnID, b.expectedVersion);
    });
    app.get("/recall/sessions/:sessionID/voice/:voiceID/events", async (r, reply) => {
      const call = recallVoice.get(userID(r), parseID(r, "sessionID"), parseID(r, "voiceID")), emit = stream(reply);
      const unsubscribe = call.subscribe(emit);
      reply.raw.once("close", unsubscribe);
      // The client reconnects to this existing call; it never creates a new
      // billable session to recover the event stream.
    });
    app.get("/recall/sessions/:sessionID", r => recall.presentation(userID(r), parseID(r, "sessionID")));
    app.get("/recall/sessions/:sessionID/upcoming", r => {
      const { version } = z.strictObject({ version: z.coerce.number().int().positive() }).parse(r.query);
      return recall.previewNext(userID(r), parseID(r, "sessionID"), version);
    });
    app.post("/recall/sessions/:sessionID/answer", async r => {
      const b = answerSchema.parse(r.body);
      const userId = userID(r), sessionID = parseID(r, "sessionID");
      const result = await recall.answer(userId, sessionID, b.operationID, b.expectedVersion, b.answer, b.inputValue as JSONObject);
      return { ...result, presentation: await recall.presentation(userId, sessionID) };
    });
    app.post("/recall/sessions/:sessionID/answer/edit", r => { const b = mutationSchema.parse(r.body); return recall.editPendingAnswer(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion); });
    app.post("/recall/sessions/:sessionID/unknown", r => { const b = mutationSchema.parse(r.body); return recall.selfReportUnknown(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion); });
    app.post("/recall/sessions/:sessionID/report", r => { const b = mutationSchema.extend({ reason: z.string().trim().min(1).max(2000) }).parse(r.body); return recall.reportQuestion(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion, b.reason); });
    app.post("/recall/sessions/:sessionID/explain", async (r, reply) => {
      const b = mutationSchema.parse(r.body), controller = new AbortController(); reply.raw.once("close", () => controller.abort());
      const explain = () => recall.explain(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion, AbortSignal.any([shutdown.signal, controller.signal]));
      if (!r.headers.accept?.includes("text/event-stream")) return explain();
      const emit = stream(reply);
      try { emit("completed", await explain()); }
      catch (error) { emit("failed", { code: error instanceof DomainError ? error.code : "EXPLANATION_FAILED", message: error instanceof DomainError ? error.message : "The explanation was interrupted. Retry to continue." }); }
      finally { if (!reply.raw.destroyed) reply.raw.end(); }
    });
    app.post("/recall/sessions/:sessionID/chatgpt", r => {
      const b = mutationSchema.extend({ connectionID: uuid }).parse(r.body);
      return recall.useChatGPT(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion, b.connectionID);
    });
    app.post("/recall/sessions/:sessionID/assess", async (r, reply) => {
      const b = mutationSchema.extend({
        dispute: z.string().min(1).max(3000).nullable().default(null), disputeScope: z.enum(["initial", "conversation"]).default("initial"),
        submission: answerSchema.optional(), deferUpcoming: z.boolean().default(false),
      }).parse(r.body);
      const submission = b.submission;
      if (submission && (b.dispute || b.disputeScope !== "initial" || submission.operationID === b.operationID || submission.expectedVersion + 1 !== b.expectedVersion)) {
        throw new DomainError("INVALID_REQUEST", "The assessment must follow the submitted answer.");
      }
      const userId = userID(r), sessionID = parseID(r, "sessionID");
      const controller = new AbortController(); reply.raw.once("close", () => controller.abort());
      const signal = AbortSignal.any([shutdown.signal, controller.signal]);
      let saved = !submission;
      const assess = async (emit?: ReturnType<typeof stream>) => {
        // Two independent receipts keep retries safe on either side of the
        // answer commit. No transaction or presentation read spans inference.
        if (submission) {
          const receipt = await recall.answer(userId, sessionID, submission.operationID, submission.expectedVersion, submission.answer, submission.inputValue);
          expected(Number(receipt.version), b.expectedVersion);
          saved = true;
          emit?.("saved", receipt);
        }
        signal.throwIfAborted();
        const result = await recall.assess(userId, sessionID, b.operationID, b.expectedVersion, signal, b.dispute, b.disputeScope);
        const presentation = await recall.presentation(userId, sessionID, b.deferUpcoming);
        return b.deferUpcoming ? { version: result.version, presentation } : { ...result, presentation };
      };
      if (!r.headers.accept?.includes("text/event-stream")) return assess();
      const emit = stream(reply);
      try { emit("completed", await assess(emit)); }
      catch (error) { emit("failed", { code: error instanceof DomainError ? error.code : "ASSESSMENT_FAILED", message: error instanceof DomainError ? error.message :
        saved ? "The assessment was interrupted. Your answer was kept." : "The answer could not be confirmed. Retry to continue." }); }
      finally { if (!reply.raw.destroyed) reply.raw.end(); }
    });
    app.post("/recall/sessions/:sessionID/advance", r => { const b = mutationSchema.extend({ effort: z.enum(["easy", "someEffort", "veryDifficult"]).nullable().default(null), skip: z.boolean().default(false) }).parse(r.body); return recall.advance(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion, b.effort, b.skip); });
    app.post("/recall/sessions/:sessionID/undo", r => { const b = mutationSchema.parse(r.body); return recall.undo(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion); });
    app.post("/recall/sessions/:sessionID/finish", r => { const b = mutationSchema.parse(r.body); return recall.finishSession(userID(r), parseID(r, "sessionID"), b.operationID, b.expectedVersion); });
    app.patch("/subjects/:subjectID/recall/targets/:targetID", r => { const b = mutationSchema.extend({ excluded: z.boolean() }).parse(r.body); return recall.exclude(userID(r), parseID(r, "subjectID"), parseID(r, "targetID"), b.operationID, b.expectedVersion, b.excluded); });
    app.post("/subjects/:subjectID/recall/targets/:targetID/exposure", r => { const b = mutationSchema.parse(r.body); return recall.expose(userID(r), parseID(r, "subjectID"), parseID(r, "targetID"), b.operationID, b.expectedVersion); });
    app.get("/ai/connections", async r => ({ items: await ai.connections(userID(r)), selfHostedEnabled: process.env.CHATGPT_SELF_HOSTED_ENABLED === "true", apiEnabled: !!process.env.OPENAI_API_KEY_FILE || !!process.env.OPENAI_API_KEY }));
    app.get("/ai/host", async () => ({ hostID: await ai.hostID() }));
    app.post("/ai/connections/handoff", { bodyLimit: 65536 }, r => { const b = z.strictObject({ operationID: uuid, clientID: z.string().max(200), label: z.string().min(1).max(120), accessToken: z.string().min(1).max(16_384), refreshToken: z.string().min(1).max(16_384), idToken: z.string().min(1).max(16_384), expiresAt: z.number().int().positive(), scopes: z.array(z.string().max(120)).max(30) }).parse(r.body); const { operationID, ...credentials } = b; return ai.handoff(userID(r), operationID, credentials); });
    app.delete("/ai/connections/:connectionID", r => { const b = mutationSchema.parse(r.body); return ai.disconnect(userID(r), parseID(r, "connectionID"), b.operationID, b.expectedVersion); });
    app.post("/ai/models", async r => ({ items: await ai.models(userID(r), selectionSchema.parse(r.body)) }));
    app.get("/ai/usage", async r => ({ items: await db.select({ id: aiRequests.id, funding: aiRequests.funding, model: aiRequests.model, status: aiRequests.status, inputTokens: aiRequests.inputTokens, outputTokens: aiRequests.outputTokens, createdAt: aiRequests.createdAt }).from(aiRequests).where(eq(aiRequests.userId, userID(r))).orderBy(desc(aiRequests.createdAt)).limit(100) }));
    app.get("/preferences", async (r): Promise<AccountPreferences> => { const row = (await db.select().from(preferences).where(eq(preferences.userId, userID(r))))[0]; return { version: row?.version ?? 0, values: row?.values ?? {} }; });
    app.put("/preferences", async r => { const b = z.strictObject({ operationID: uuid, expectedVersion: z.number().int().nonnegative(), values: object }).parse(r.body), owner = userID(r);
      return mutation(db, owner, b.operationID, { action: "preferences", ...b }, async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner + ":preferences"}, 0))`);
        const previous = (await tx.select().from(preferences).where(eq(preferences.userId, owner)))[0]; expected(previous?.version ?? 0, b.expectedVersion);
        await tx.insert(preferences).values({ userId: owner, values: b.values as JSONObject, version: b.expectedVersion + 1 }).onConflictDoUpdate({ target: preferences.userId, set: { values: b.values as JSONObject, version: b.expectedVersion + 1 } });
        await invalidate(tx, owner, "preferences", null, b.expectedVersion + 1); return { version: b.expectedVersion + 1 };
      });
    });
    app.get("/operations/:operationID", async r => {
      const { operations } = await import("@knowledge/backend"); const row = requireValue((await db.select().from(operations).where(and(eq(operations.userId, userID(r)), eq(operations.id, parseID(r, "operationID")))))[0]); return { status: row.response ? "completed" : row.leaseExpiresAt && row.leaseExpiresAt > new Date() ? "processing" : "retryable", response: row.response };
    });
    app.get("/events", async (r, reply) => {
      const owner = userID(r);
      let cursor = Number((await db.select({ id: sql<number>`coalesce(max(${events.id}),0)` }).from(events).where(eq(events.userId, owner)))[0]?.id ?? 0), busy = false;
      const emit = stream(reply);
      const controller = new AbortController(), close = () => controller.abort(); reply.raw.once("close", close); shutdown.signal.addEventListener("abort", close, { once: true });
      emit("invalidate", { resource: "all" });
      const poll = async () => {
        if (busy || controller.signal.aborted) return; busy = true;
        try {
          const active = await auth.api.getSession({ headers: authHeaders(r, config) });
          if (active?.user.id !== owner) { emit("unauthorized", {}); controller.abort(); return; }
          const rows = await db.select().from(events).where(and(eq(events.userId, owner), gt(events.id, cursor))).orderBy(asc(events.id)).limit(100);
          for (const e of rows) { cursor = e.id; emit("invalidate", { id: String(e.id), resource: e.resource, subjectID: e.subjectId, version: e.version } satisfies Invalidation); }
          if (!rows.length) emit("heartbeat", {});
        } catch { emit("reconnect", {}); controller.abort(); }
        finally { busy = false; }
      };
      const timer = setInterval(() => { void poll(); }, 3000);
      await new Promise<void>(resolve => { controller.signal.addEventListener("abort", () => resolve(), { once: true }); if (controller.signal.aborted) resolve(); });
      clearInterval(timer); shutdown.signal.removeEventListener("abort", close); if (!reply.raw.destroyed) reply.raw.end();
    });
    app.get("/operations/status", async r => {
      const owner = userID(r), now = new Date();
      const queue = await db.select({ status: jobs.status, count: sql<number>`count(*)::int`, oldest: sql<Date | null>`min(${jobs.createdAt})`, expiredLeases: sql<number>`count(*) filter (where ${jobs.status}='running' and ${jobs.leaseExpiresAt}<${now})::int` }).from(jobs).where(eq(jobs.userId, owner)).groupBy(jobs.status);
      const usage = await db.select({ funding: aiRequests.funding, status: aiRequests.status, count: sql<number>`count(*)::int`, inputTokens: sql<number>`coalesce(sum(${aiRequests.inputTokens}),0)::bigint`, outputTokens: sql<number>`coalesce(sum(${aiRequests.outputTokens}),0)::bigint` }).from(aiRequests).where(eq(aiRequests.userId, owner)).groupBy(aiRequests.funding, aiRequests.status);
      return { worker: (await db.select({ updatedAt: workerHeartbeats.updatedAt }).from(workerHeartbeats).orderBy(desc(workerHeartbeats.updatedAt)).limit(1))[0]?.updatedAt ?? null, queue, usage, storage: await files.capacity(), limits: { activeJobs: Number(process.env.WORKER_CONCURRENCY ?? 2), aiRequests: null, userAIRequests: null, dailyAPIRequests: Number(process.env.AI_API_DAILY_REQUEST_LIMIT ?? 0) } };
    });
  }, { prefix: "/api/v1" });
}
