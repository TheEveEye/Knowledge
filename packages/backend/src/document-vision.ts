import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { sourceRoles, type JSONObject, type PhotoPage, type SourcePassage } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonObject, requireValue } from "./core.js";
import { readingRestrictions } from "./import-context.js";
import { withImportBatch } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { asJSON, structured } from "./structured.js";

type ImageFile = Pick<PhotoPage, "name" | "byteCount">;
const invalid = () => new DomainError("INVALID_SOURCE", "Choose complete HEIC, JPEG or PNG photographs in page order.");

// Concatenate originals without re-encoding. Never use a client-supplied
// filename for a filesystem path or a media type.
export function photoManifest(bytes: Buffer, pages: ImageFile[]): PhotoPage[] {
  if (!pages.length || pages.length > 32) throw invalid();
  let offset = 0;
  const manifest = pages.map(({ name, byteCount }): PhotoPage => {
    if (!name.trim() || name.length > 160 || /[\/\\\p{Cc}]/u.test(name)
        || !Number.isSafeInteger(byteCount) || byteCount < 12 || byteCount > bytes.length - offset) throw invalid();
    const page = bytes.subarray(offset, offset + byteCount);
    offset += byteCount;
    const type = page.subarray(4, 12).toString("latin1");
    const mediaType = page[0] === 255 && page[1] === 216 && page[2] === 255 ? "image/jpeg"
      : page.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
      : /^ftyp(?:heic|heix|mif1|hevc|heim)$/.test(type) ? "image/heic" : null;
    if (!mediaType) throw invalid();
    return { name, byteCount, mediaType, digest: createHash("sha256").update(page).digest("hex") };
  });
  if (offset !== bytes.length) throw invalid();
  if (new Set(manifest.map(p => p.digest)).size !== manifest.length) {
    throw new DomainError("DUPLICATE_PAGE", "A photograph appears twice. Remove the repeated page.");
  }
  return manifest;
}

const run = promisify(execFile);

// Preserve margins, orient by metadata and strip it from the provider copy.
export async function render(bytes: Buffer, page: number, pdf: boolean, signal: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(), "knowledge-page-"));
  const file = join(dir, "page"), options = { signal, timeout: 30_000, maxBuffer: 128_000 };
  try {
    await writeFile(file, bytes, { mode: 0o600, signal });
    if (pdf) {
      await run("pdftoppm", ["-f", String(page), "-l", String(page), "-singlefile", "-cropbox", "-scale-to", "2560",
        "-jpeg", "-jpegopt", "quality=94", file, file], options);
    } else {
      await run("vipsthumbnail", ["--size=2560x2560>", "-o", file + ".jpg[Q=94,strip]", file],
        { ...options, env: { ...process.env, VIPS_CONCURRENCY: "2" } });
    }
    const jpeg = await readFile(file + ".jpg", { signal });
    if (jpeg.length < 100 || jpeg.length > 10 * 1024 * 1024) throw invalid();
    return jpeg;
  } catch {
    signal.throwIfAborted();
    throw new DomainError("UNREADABLE_PAGE", "Could not render page " + page + ". Check the original or export it as a JPEG.");
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const partKey = z.string().trim().min(1).max(32);
const region = z.array(z.number().int().min(0).max(1000)).length(4);
const readingSchema = z.strictObject({
  turn: z.enum(["0", "90", "180", "270"]),
  parts: z.array(z.strictObject({
    key: partKey, role: z.enum(sourceRoles), text: z.string().max(1700), parent: partKey.nullable(), region,
    cells: z.array(z.string().max(1200)).max(64), marks: z.string().max(240), uncertainty: z.string().max(400),
  })).max(300),
  links: z.array(z.strictObject({ from: partKey, to: partKey, label: z.string().max(160) })).max(400),
});
type Reading = z.infer<typeof readingSchema>;

const originalInstructions = `Read one foreground page, preserving visible language, notation and mistakes. Give the clockwise turn to read it.
Ignore personal identifiers and background pages. Never solve, correct or invent a caption. Previous context is for continuity only.
Transcribe complete blocks in reading order. Group wrapped lines. Preserve case, signs, grouped fractions, bounds, exponents, vectors and units.
Keep a worked calculation in order. Separate instructions, givens, blanks, learner answers, supplied solutions and crossed-out work.
Give each part a unique short key. For children, labels or subquestions use an earlier key as parent. For tables put the headers in cells
and each row's ordered values in its own cells under that parent. Keep empty positions. Leave cells empty for prose.
For figures record every visible label with its position and value, including each point, axis and scale. Do not summarize a sequence.
Use short keys to link diagram nodes and represent arrows, conditions, captions and callouts with their labels.
Give one part per logical equation or calculation step. Mark an unreadable word rather than filling it in.
Give boxes [left,top,right,bottom] in thousandths of the original displayed page before turning.
Put visible emphasis or corrections in marks. Reserve uncertainty for a specific doubtful reading, naming the affected symbol or cell.
Use empty strings and arrays when absent.`;

const instructions = originalInstructions + `
For each distinct drawing, give a figure parent before its labels. For a drawing without words, leave text
empty and use marks to record what is drawn relative to named points, endpoints, axes and objects after
turning. Transcribe actual captions and labels separately. Distinguish an arrow's tail from its head, an
angle's two rays, a crossing from a junction and a marked equality from apparent size. Link each label or callout to the right part. Keep
separate panels and stages distinct. Do not infer a law, a measurement or an unmarked constraint from the sketch.
Isolate a doubtful detail in its own part when possible. Keep the rest of the figure or calculation legible.`;

function validateReading(value: Reading) {
  const fail = (message: string) => { throw new DomainError("INVALID_READING", message); };
  const keys = new Set<string>();
  for (const [i, part] of value.parts.entries()) {
    const [x,y,r,b] = part.region;
    if (x! >= r! || y! >= b!) fail("Give a nonempty region for part " + i);
    if (keys.has(part.key)) fail("Give every part a different key. Repeated key " + part.key);
    if (part.parent !== null && !keys.has(part.parent)) fail("Use an earlier key for the parent of " + part.key);
    keys.add(part.key);
    if (part.cells.join(" | ").length + part.text.length > 1790) fail("Split the long row or block at part " + i);
  }
  for (const {from,to} of value.links) if (!keys.has(from) || !keys.has(to)) fail("Use existing keys for both ends of each arrow.");
  if (JSON.stringify(value).includes("\\u0000")) fail("Omit null characters.");
}

export interface Recognition {
  ai: AIService; job: ClaimedJob; queue: JobQueue; signal: AbortSignal;
}

export const pdfLayoutVersion = 2;

// Resume after a paid page even when later pages fail. Never expose a page
// in the library until its final IDs and the exact batch plan commit together.
export async function readVisualPage(ctx: Recognition, bytes: Buffer, pdf: boolean, page: number, total: number,
  previous: SourcePassage[], cache: JSONObject): Promise<SourcePassage[]> {
  const { ai, queue, job, signal } = ctx;
  const prior = previous.slice(-3).map(p => p.text.slice(-240));
  const signatureFor = (policy: string) => hash([policy, job.input.sourceID, page, prior, job.selection]);
  const signature = signatureFor(instructions);
  const saved = jsonObject(cache[String(page)] ?? {});
  let reading: Reading;
  // The format and validation are unchanged. Keep a checked page from an
  // interrupted import when only the instructions for future pages changed.
  if (saved.signature === signature || (saved.signature && saved.signature === signatureFor(originalInstructions))) {
    reading = readingSchema.parse(saved.reading);
    validateReading(reading);
  } else {
    const image = await render(bytes, page, pdf, signal);
    reading = await withImportBatch(page - 1, () => structured(ai, job.userId, requireValue(job.selection), "document_reading",
      instructions, { page, total, prior }, readingSchema, signal, true, 2, undefined, validateReading, image));
    cache[String(page)] = { signature, reading: asJSON(reading), ...(pdf && { layoutVersion: pdfLayoutVersion }) };
    await queue.checkpoint(job, { ...job.checkpoint, readings: cache }, { stage: "preparingSource", completed: page, total });
  }
  const id = (i: number) => "p" + page + "-s" + (previous.length + i + 1);
  const ids = new Map(reading.parts.map((part, i) => [part.key, id(i)]));
  const parts: SourcePassage[] = reading.parts.map((part, i) => {
    const content = [part.text, part.cells.length ? part.cells.join(" | ") : ""].filter(Boolean).join(" ").replace(/\s+/gu, " ").trim();
    // A vertex or point may be identified solely by its location. The
    // spatial description is then the reading, not an empty worksheet blank.
    const text = content || part.marks.replace(/\s+/gu, " ").trim() || "[" + part.role + "]";
    const uncertainty = part.uncertainty.trim() || (!content && !part.marks.trim() && !["figure", "table", "blank"].includes(part.role)
      ? "No legible reading. Check the original page." : "");
    const links = reading.links.filter(link => link.from === part.key).map(link => ({ label: link.label, targetID: ids.get(link.to)! }));
    return { id: id(i), text, page, section: null, reading: {
      method: "vision", role: part.role, region: part.region, turn: Number(reading.turn),
      parentID: part.parent === null ? null : ids.get(part.parent)!,
      ...(content && part.marks.trim() ? { marks: part.marks.trim() } : {}),
      ...(part.cells.length ? { cells: part.cells } : {}), ...(links.length ? { links } : {}),
      ...(uncertainty ? { uncertainty } : {}),
    } };
  });
  // A title from a response or an unreadable heading must not become
  // the subject of all the following, otherwise independent, passages.
  const { held } = readingRestrictions(parts);
  let section: string | null = null;
  for (const p of parts) {
    if (p.reading?.role === "heading") section = held.has(p.id) ? null : p.text.slice(0, 240);
    p.section = section;
  }
  return parts;
}
