import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { sourceRoles, type JSONObject, type PhotoPage, type ReadingPages, type SourcePassage } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonObject, requireValue } from "./core.js";
import { readingRestrictions } from "./import-context.js";
import { recordImportReuse, withImportBatch } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { structured } from "./structured.js";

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
    cells: z.array(z.string().max(1200)).max(64), marks: z.string().max(240),
    diagram: z.string().max(800), uncertainty: z.string().max(400),
  })).max(300),
  links: z.array(z.strictObject({ from: partKey, to: partKey, label: z.string().max(160) })).max(400),
});
type Reading = z.infer<typeof readingSchema>;

const instructions = `Read only the foreground page. Ignore personal identifiers and background pages.
Give the clockwise turn needed to read it. Use [left,top,right,bottom] boxes in thousandths of the displayed page BEFORE turning.
Transcribe only visible words and notation in text and cells. Preserve language, spelling, mistakes, handwriting, case, signs,
grouped fractions, bounds, exponents, vectors and units. Never solve, correct, translate or fill gaps. Group wrapped lines into
complete blocks in reading order. Give each a unique short key. For containment use an earlier key as parent. Do not invent
a heading or attach a continuation to an unrelated question. Keep printed identifiers, subpart letters and references.
Separate instructions, givens, questions, answer blanks and responses. Handwriting alone does not imply a learner response.
Keep authored notes as notes. For a supplied worked example, keep the setup and nest the supplied solution under its question
when visible. Use solution for the first supplied solution line and step for its successive steps under it. Preserve one
logical equation or calculation step per part, in order. Never supply intermediate steps. Keep answer keys as solutions.
If consecutive written lines appear to lose a term, change a sign, unit or label inconsistently, flag the exact
transition briefly in uncertainty on that line. Keep what is written. Do not repair it or invent a doubt.
Use response for a learner's attempt, deleted for crossed-out work and annotation for marginal feedback. Nest their steps and
drawings inside them. If authorship is unclear in an answer space, use response with the specific doubt in uncertainty.
For tables give a table parent with header cells and one row child per row, retaining empty cells in order. Never shift values
to fill gaps. Leave cells empty for prose. Isolate a doubtful reading to the affected symbol, word, label or cell. Name it in
uncertainty on that part, keeping other legible parts independent. Record emphasis and correction marks in marks.
Give each drawing or panel a figure parent before its labels. Transcribe actual captions and labels separately with positions,
including points, axes, scales and values. Its box should enclose the entire drawing through the outer edges of arrows,
axis labels and symbols. Use the whitespace between separate drawings, titles and equations to keep their boxes apart
where possible. Do not trim ink to make them fit. Keep text empty for a drawing without words. On each figure use diagram to describe
only visible geometry after turning, relative to named points, endpoints, axes and objects. Distinguish arrow heads from tails,
angle rays, crossings from junctions and marked equality from apparent size. Do not infer a law, measurement, answer or unmarked
constraint. Keep stages distinct. Use links for arrows, conditions, captions and callouts, from source key to target key.
Never put your description into text, cells or marks. Use empty strings and arrays when absent.`;

function validateReading(value: Reading) {
  const fail = (message: string) => { throw new DomainError("INVALID_READING", message); };
  // An unescaped LaTeX command can still be valid JSON. For instance
  // "\frac" becomes a form feed followed by "rac". Whitespace folding
  // would turn this into a different equation with no apparent error.
  const control = (s: string) => /\p{Cc}/u.test(s.replace(/\r?\n/gu, ""));
  const keys = new Set<string>();
  for (const [i, part] of value.parts.entries()) {
    const [x,y,r,b] = part.region;
    if (x! >= r! || y! >= b!) fail("Give a nonempty region for part " + i);
    if (keys.has(part.key)) fail("Give every part a different key. Repeated key " + part.key);
    if (part.parent !== null && !keys.has(part.parent)) fail("Use an earlier key for the parent of " + part.key);
    if ([part.key,part.parent ?? "",part.text,...part.cells,part.marks,part.diagram,part.uncertainty].some(control) ||
        part.role === "equation" && part.text.includes("\n"))
      fail("Unexpected control character in part " + i + ". Use one line per equation. Double each backslash in JSON notation or use Unicode symbols.");
    if (part.diagram.trim() && part.role !== "figure") fail("Use diagram only on a figure. Put labels under it.");
    if (part.role === "figure" && !part.text.trim() && !part.diagram.trim() && !part.uncertainty.trim())
      fail("Describe the visible geometry of a textless figure in diagram, or specify what is unreadable.");
    keys.add(part.key);
    if (part.cells.join(" | ").length + part.text.length > 1790) fail("Split the long row or block at part " + i);
  }
  for (const {from,to,label} of value.links) {
    if (!keys.has(from) || !keys.has(to)) fail("Use existing keys for both ends of each arrow.");
    if (control(label)) fail("Use plain text or double each backslash in the JSON arrow label.");
  }
}

export interface Recognition {
  ai: AIService; job: ClaimedJob; queue: JobQueue; signal: AbortSignal;
  readingPages?: ReadingPages;
}

// A change of funding on resume applies to outstanding pages only. An
// accepted page belongs to this source, byte sequence and page boundary.
export function visualSource(ctx: Recognition, bytes: Buffer, photos: PhotoPage[] | null) {
  return hash([ctx.job.input.sourceID, createHash("sha256").update(bytes).digest("hex"),
    photos?.map(p => p.byteCount) ?? null, ctx.readingPages ?? null]);
}

export function resumeVisualPages(cache: JSONObject, source: string, total: number, scope?: ReadingPages) {
  const pages = new Map<number, SourcePassage[]>();
  for (const [key, receipt] of Object.entries(cache)) {
    const page = Number(key);
    try {
      const saved = jsonObject(receipt);
      const reading = readingSchema.parse(saved.reading);
      if (!Number.isSafeInteger(page) || String(page) !== key || page < (scope?.first ?? 1) || page > (scope?.last ?? total) ||
          saved.signature !== hash([source, page, reading])) throw new Error();
      validateReading(reading);
      pages.set(page, passages(reading, page));
    } catch {
      throw new DomainError("INVALID_CHECKPOINT", "A saved page could not be verified against this source. The saved readings were kept.");
    }
  }
  recordImportReuse("document_reading", pages.size);
  return pages;
}

export async function readVisualPage(ctx: Recognition, image: Buffer, source: string, page: number, total: number) {
  const { ai, job, signal } = ctx;
  const reading = await withImportBatch(page - 1, () => structured(ai, job.userId, requireValue(job.selection), "document_reading",
    instructions, { page, total }, readingSchema, signal, true, 2, undefined, validateReading, image));
  return { receipt: { signature: hash([source, page, reading]), reading }, parts: passages(reading, page) };
}

function passages(reading: Reading, page: number): SourcePassage[] {
  const id = (i: number) => "p" + page + "-s" + (i + 1);
  const ids = new Map(reading.parts.map((part, i) => [part.key, id(i)]));
  const parts: SourcePassage[] = reading.parts.map((part, i) => {
    const content = [part.text, part.cells.length ? part.cells.join(" | ") : ""].filter(Boolean).join(" ").replace(/\s+/gu, " ").trim();
    // A textless drawing still needs a locator. Never quote the machine
    // description or a correction mark as words written on the page.
    const text = content || "[" + part.role + "]";
    const uncertainty = part.uncertainty.trim() || (!content && !["figure", "table", "blank"].includes(part.role)
      ? "No legible text. Check the original page." : "");
    const links = reading.links.filter(link => link.from === part.key).map(link => ({ label: link.label, targetID: ids.get(link.to)! }));
    return { id: id(i), text, page, section: null, reading: {
      method: "vision", role: part.role, region: part.region, turn: Number(reading.turn),
      parentID: part.parent === null ? null : ids.get(part.parent)!,
      ...(part.diagram.trim() ? { diagram: part.diagram.trim() } : {}),
      ...(part.marks.trim() ? { marks: part.marks.trim() } : {}),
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
