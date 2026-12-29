import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, stat, statfs, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { and, asc, eq, gt, inArray, lt, notExists, sql } from "drizzle-orm";
import type { AISelection, JSONObject, PhotoPage, ReadingPages, Source, SourcePassage } from "@knowledge/contracts";
import { maximumSourceBytes, maximumSourceCharacters } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { completedOperation, DomainError, expected, invalidate, jsonObject, mutation, ownedSubject, requireValue } from "./core.js";
import { enqueueImport, importSettings, initialExtraction } from "./import-intake.js";
import { importMetrics, withImportStage } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { photoManifest, type Recognition } from "./document-vision.js";
import { reconstructDocument } from "./document-layout.js";
import { readingScope } from "./reading-pages.js";
import { taskSection } from "./document-headings.js";
import { textTableRows } from "./document-tables.js";
import { fileCleanup, imports, jobs, passages, sources } from "./schema.js";

export class FileStore {
  readonly root = resolve(process.env.SOURCE_DIRECTORY ?? ".data/sources");
  async capacity() { await mkdir(this.root, { recursive: true, mode: 0o700 }); const info = await statfs(this.root); return { availableBytes: info.bavail * info.bsize, totalBytes: info.blocks * info.bsize }; }
  path(key: string) { if (!/^[a-f0-9-]{36}$/.test(key)) throw new DomainError("INVALID_SOURCE", "Invalid source identifier."); return join(this.root, key); }
  async put(data: Buffer, digest = createHash("sha256").update(data).digest("hex")) {
    if (!data.length || data.length > maximumSourceBytes) throw new DomainError("SOURCE_TOO_LARGE", "Choose a nonempty file of at most 25 MiB.", 413);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const reserve = Number(process.env.SOURCE_DISK_RESERVE_BYTES ?? 536_870_912);
    if (!Number.isSafeInteger(reserve) || reserve < 0) throw new Error("Invalid SOURCE_DISK_RESERVE_BYTES");
    if ((await this.capacity()).availableBytes < reserve + data.length) throw new DomainError("STORAGE_FULL", "The server needs more storage before accepting this file.", 507);
    const key = randomUUID(), temporary = this.path(key) + ".partial";
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
    await rename(temporary, this.path(key));
    const directory = await open(this.root, "r"); try { await directory.sync(); } finally { await directory.close(); }
    return { key, digest, byteCount: data.length };
  }
  async remove(key: string) { try { await unlink(this.path(key)); } catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error; } }
  // Verify the exact buffer used by extraction or rendering, even if the
  // original was checked when the job was queued.
  async bytes(source: Pick<typeof sources.$inferSelect, "storageKey" | "byteCount" | "digest">) {
    const changed = () => new DomainError("SOURCE_CHANGED", "Check the original before importing.", 409);
    const file = await open(this.path(source.storageKey), "r").catch(error => {
      if (error.code === "ENOENT") throw changed();
      throw error;
    });
    try {
      if ((await file.stat()).size !== source.byteCount) throw changed();
      const bytes = await file.readFile();
      if (bytes.length !== source.byteCount || createHash("sha256").update(bytes).digest("hex") !== source.digest) throw changed();
      return bytes;
    } finally { await file.close(); }
  }
  stream(key: string, range?: { start: number; end: number }) { return createReadStream(this.path(key), range); }
  async cleanup(db: Database) {
    // Backups take the exclusive form of this same advisory lock while copying bytes.
    await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(782115903)`);
      // Skip live files before limiting the batch. Lock deadlines against
      // concurrent refreshes. A key can only be shared from a live source.
      const candidates = await tx.select().from(fileCleanup).where(and(lt(fileCleanup.after, new Date()),
        notExists(tx.select({ id: sources.id }).from(sources).where(eq(sources.storageKey, fileCleanup.storageKey)))))
        .limit(100).for("update", { skipLocked: true });
      for (const candidate of candidates) {
        await this.remove(candidate.storageKey);
        await tx.delete(fileCleanup).where(eq(fileCleanup.storageKey, candidate.storageKey));
      }
    });
    // Failed HTTP requests can leave a finalized file before a database row exists.
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const known = new Set((await db.select({ key: sources.storageKey }).from(sources)).map(s => s.key));
    for (const key of await readdir(this.root)) {
      if (!/^[a-f0-9-]{36}(\.partial)?$/.test(key) || known.has(key)) continue;
      const info = await stat(join(this.root, key));
      if (info.mtimeMs > Date.now() - 86_400_000) continue;
      if (key.endsWith(".partial")) await unlink(join(this.root, key));
      else await db.insert(fileCleanup).values({ storageKey: key, after: new Date(Date.now() + 86_400_000) }).onConflictDoNothing();
    }
  }
}
export async function extractPassages(bytes: Buffer, kind: string, signal?: AbortSignal, ctx?: Recognition, photos: PhotoPage[] | null = null): Promise<SourcePassage[]> {
  signal?.throwIfAborted();
  if (kind === "pdf" || kind === "images") {
    if (kind === "images" && !photos?.length) throw new DomainError("INVALID_SOURCE", "The page list is missing.");
    return reconstructDocument(bytes, photos, signal, ctx);
  }
  let encoding: "utf-8" | "utf-16le" | "utf-16be" = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  let page: string;
  try { page = new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^\uFEFF/, ""); }
  catch { throw new DomainError("UNREADABLE_TEXT", "Use a UTF-8 or UTF-16 text file."); }
  if (page.includes("\0")) throw new DomainError("UNREADABLE_TEXT", "This file contains binary data.");
  if (!page.trim()) throw new DomainError("EMPTY_SOURCE", "This source has no readable text.");
  if ([...page].length > maximumSourceCharacters) throw new DomainError("SOURCE_TOO_LONG", "Choose a source with at most 300,000 characters.");
  const result: SourcePassage[] = [];
  let section: string | null = null;
  const lines = page.replace(/\r\n?/g, "\n").split("\n");
  const rows = textTableRows(lines);
  let headerID: string | null = null;
  const parents: { depth: number; id: string }[] = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const heading = line.trim(), row = rows.get(i);
    const prefix = heading.match(/^(#{1,6})\s+/u)?.[1];
    const isHeading = !row && (!!prefix || taskSection.test(heading) || (heading.length < 100 && /^(Module|Chapter|Unit|Section|Part)\s+/i.test(heading)));
    if (isHeading) section = heading;
    const depth = isHeading ? (prefix?.length ?? 1) : 7 + line.length - line.trimStart().length;
    while (parents.length && parents.at(-1)!.depth >= depth) parents.pop();
    const parentID = row && row.role !== "table" ? headerID : parents.at(-1)?.id ?? null;
    const characters = Array.from(line);
    let start = 0;
    while (start < characters.length) {
      let end = Math.min(start + 1800, characters.length);
      if (end < characters.length) {
        let space = end - 1; while (space > start + 900 && !/\s/u.test(characters[space]!)) space--;
        if (space > start + 900) end = space + 1;
      }
      const text = characters.slice(start, end).join(""), id = "p1-s" + (result.length + 1);
      result.push({ id, page: null, section, text, reading: { method: "text", role: isHeading ? "heading" : "body", parentID, ...row } });
      if (row?.role === "table") headerID = id;
      if (!start && !row && (isHeading || /^(?:[-*•]|\d+[.)])\s/u.test(heading))) parents.push({ depth, id });
      start = end;
    }
  }
  return result;
}
export class SourceService {
  constructor(readonly db: Database, readonly files: FileStore) {}
  async upload(userId: string, subjectID: string, operationID: string, title: string, kind: Source["kind"], bytes: Buffer,
               intent?: { selection: AISelection; objectiveSelection?: AISelection | null; materialsOnly?: boolean | undefined;
                 readingPages?: ReadingPages | undefined; photos?: Pick<PhotoPage, "name" | "byteCount">[] | undefined }) {
    await ownedSubject(this.db, userId, subjectID);
    const settings = intent && importSettings(intent.selection, intent.objectiveSelection, intent.materialsOnly, intent.readingPages);
    if (kind !== "pdf" && settings?.readingPages) throw new DomainError("INVALID_PAGES", "Only PDFs have a page selection.");
    if (kind !== "images" && intent?.photos) throw new DomainError("INVALID_SOURCE", "Only photo imports have an image list.");
    const photos = kind === "images" ? photoManifest(bytes, intent?.photos ?? []) : null;
    const digest = createHash("sha256").update(bytes).digest("hex");
    const input = settings ? { action: "uploadImport", subjectID, title, kind, digest, ...settings, ...(photos ? { photos } : {}) }
      : { action: "upload", subjectID, title, kind, digest };
    const receipt = await completedOperation(this.db, userId, operationID, input);
    if (receipt) return receipt;
    const stored = await this.files.put(bytes, digest);
    // Keep unsuccessful/duplicate upload bytes for the delayed orphan sweep; never remove a committed source on an uncertain transaction result.
    return mutation(this.db, userId, operationID, input, async (tx): Promise<JSONObject> => {
      const subject = await ownedSubject(tx, userId, subjectID, true);
      const source = requireValue((await tx.insert(sources).values({ userId, subjectId: subjectID, title, kind, photos,
        readingPages: settings?.readingPages ?? null, storageKey: stored.key, digest, byteCount: stored.byteCount }).returning())[0]);
      await invalidate(tx, userId, "sources", subjectID, 1);
      if (!settings) {
        await tx.insert(jobs).values({ userId, subjectId: subjectID, kind: "extract", input: { sourceID: source.id } });
        return { sourceID: source.id };
      }
      return { sourceID: source.id, ...await enqueueImport(tx, subject, source.id, settings) };
    });
  }
  async get(userId: string, id: string) {
    return requireValue((await this.db.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.id, id), eq(sources.archived, false))))[0]);
  }
  async list(userId: string, subjectID: string) {
    await ownedSubject(this.db, userId, subjectID);
    return this.db.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID))).orderBy(asc(sources.id));
  }
  async page(userId: string, subjectID: string, cursor?: string, limit = 50) {
    await ownedSubject(this.db, userId, subjectID);
    const rows = await this.db.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID), cursor ? gt(sources.id, cursor) : undefined)).orderBy(asc(sources.id)).limit(limit + 1);
    return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
  }
  // Raw readings are for reviewing a specific draft only. Subject chat
  // searches the approved, corrected projection instead.
  async readDraftPassages(userId: string, sourceID: string, query: string, segmentIDs: string[], offset: number, limit: number) {
    const literal = sql`${passages.text} ILIKE ${"%" + query.replace(/[\\%_]/g, "\\$&") + "%"}`;
    const active = this.db.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, userId), eq(sources.archived, false)));
    const rows = await this.db.select().from(passages).where(and(eq(passages.userId, userId), inArray(passages.sourceId, active),
      eq(passages.sourceId, sourceID), segmentIDs.length ? inArray(passages.id, segmentIDs) : undefined,
      query.trim() ? literal : undefined)).orderBy(asc(passages.ordinal)).offset(offset).limit(limit + 1);
    return { items: rows.slice(0, limit).map(p => ({ sourceID: p.sourceId, id: p.id, page: p.page, section: p.section, text: p.text,
      ...(p.reading ? { role: p.reading.role, method: p.reading.method, uncertainty: p.reading.uncertainty ?? null,
        parentID: p.reading.parentID, links: p.reading.links ?? [] } : {}),
      citationURL: "knowledge-source://" + p.sourceId + "/" + encodeURIComponent(p.id) })), nextOffset: rows.length > limit ? offset + limit : null };
  }
  async passages(userId: string, id: string, cursor = -1, limit = 100) {
    await this.get(userId, id);
    const rows = await this.db.select().from(passages).where(and(eq(passages.userId, userId), eq(passages.sourceId, id), sql`${passages.ordinal} > ${cursor}`)).orderBy(asc(passages.ordinal)).limit(limit + 1);
    return { items: rows.slice(0, limit).map(p => ({ id: p.id, page: p.page, section: p.section, text: p.text, ...(p.reading ? { reading: p.reading } : {}) })), nextCursor: rows.length > limit ? String(rows[limit - 1]!.ordinal) : null };
  }
}
export async function storePassages(tx: Transaction, userId: string, subjectId: string, sourceId: string, values: SourcePassage[]) {
  await tx.delete(passages).where(and(eq(passages.userId, userId), eq(passages.sourceId, sourceId)));
  for (let offset = 0; offset < values.length; offset += 100) await tx.insert(passages).values(values.slice(offset, offset + 100).map((p, i) => ({ ...p, userId, subjectId, sourceId, ordinal: offset + i })));
  await tx.update(sources).set({ status: "ready", error: null }).where(and(eq(sources.userId, userId), eq(sources.id, sourceId)));
}

// An empty visual reading has no passage to attach a review flag to.
// The durable page checkpoints also cover trailing pages and retries.
// Keep a notice without inventing a quotation or changing later IDs.
function missingPageNotice(checkpoint: JSONObject, extracted: SourcePassage[]) {
  const pages = Object.keys(jsonObject(checkpoint.readings ?? {})).map(Number);
  if (!pages.length) return;
  const represented = new Set(extracted.map(p => p.page));
  const missing = pages.filter(n => Number.isSafeInteger(n) && n > 0 && !represented.has(n)).sort((a,b) => a - b);
  if (!missing.length) return;
  const ranges: string[] = [];
  for (let i = 0; i < missing.length; i++) {
    const first = missing[i]!;
    while (missing[i + 1] === missing[i]! + 1) i++;
    ranges.push(first === missing[i] ? String(first) : first + "–" + missing[i]);
  }
  return "No passages were read on " + (missing.length === 1 ? "page " : "pages ") + ranges.join(", ") + ". Check the original.";
}

/** Only jobs created with new source IDs own preparation. Existing sources and rechecks keep their passage IDs. */
export async function prepareImportSource(db: Database, queue: JobQueue, files: FileStore, job: ClaimedJob, signal: AbortSignal, ai: Recognition["ai"]): Promise<ClaimedJob> {
  const sourceID = job.input.sourceID;
  if (job.progress.stage !== "preparingSource" || typeof sourceID !== "string" || job.checkpoint.batchPlan) return job;
  const { extracted, checkpoint, progress: initialProgress } = await withImportStage("preparingSource", async () => {
    signal.throwIfAborted();
    const source = requireValue((await db.select({ storageKey: sources.storageKey, digest: sources.digest, byteCount: sources.byteCount, kind: sources.kind, photos: sources.photos,
      readingPages: sources.readingPages, status: sources.status, version: imports.version })
      .from(sources).innerJoin(imports, and(eq(imports.userId, sources.userId), eq(imports.subjectId, sources.subjectId), eq(imports.sourceId, sources.id)))
      .where(and(eq(sources.userId, job.userId), eq(sources.subjectId, job.subjectId), eq(sources.id, sourceID), eq(imports.id, requireValue(job.importId)))))[0]);
    expected(source.version, Number(job.input.inputVersion));
    if (source.status === "ready") throw new DomainError("INVALID_CHECKPOINT", "The saved import plan is unavailable. Your original passages are kept.", 409);

    const readingPages = readingScope(source, job.input);
    const bytes = await files.bytes(source);
    const extracted = job.input.materialsOnly && (source.kind === "pdf" || source.kind === "images")
      ? await reconstructDocument(bytes, source.photos, signal, undefined, true)
      : await extractPassages(bytes, source.kind, signal, job.input.materialsOnly ? undefined :
        { job, ai, signal, queue, ...(readingPages && { readingPages }) }, source.photos);
    signal.throwIfAborted();
    const { readings: _readings, ...remaining } = job.checkpoint;
    return { extracted, ...initialExtraction(extracted, remaining, job.input.guide === true) };
  });
  const progress = { ...initialProgress, ...importMetrics() };
  // Publish readiness and the exact batch plan together. A lost lease, pause or discard
  // before this point cannot write passages. A restart afterwards skips file parsing.
  return queue.fenced(job, async (tx, current) => {
    signal.throwIfAborted();
    await storePassages(tx, job.userId, job.subjectId, sourceID, extracted);
    const version = current.version + 1, updatedAt = new Date();
    const readingNotice = missingPageNotice(current.checkpoint, extracted);
    const prepared = readingNotice ? { ...checkpoint, readingNotice } : checkpoint;
    await tx.update(jobs).set({ checkpoint: prepared, progress, version, updatedAt }).where(eq(jobs.id, job.id));
    await invalidate(tx, job.userId, "sources", job.subjectId, 1);
    await invalidate(tx, job.userId, "importProgress", job.subjectId, version);
    return { ...job, ...current, leaseId: job.leaseId, checkpoint: prepared, progress, version, updatedAt };
  }, "checkpoint");
}
