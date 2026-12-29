import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api.js";
import { maximumSourceCharacters, type JSONObject, type PhotoPage, type SourcePassage } from "@knowledge/contracts";
import { DomainError, jsonObject } from "./core.js";
import { needsPageImage } from "./document-paths.js";
import { readVisualPage, render, resumeVisualPages, visualSource, type Recognition } from "./document-vision.js";
import { checkPageCount } from "./reading-pages.js";

type Line = { text: string; x: number; y: number; end: number; bottom: number; size: number; underlines?: string[]; uncertain?: boolean };
type Ancestor = { id: string; indent: number };
const bullet = /^(?:(?:\d+(?:\.\d+)*|[a-z]|[ivxlcdm]+)[.)]|[-*•◦▪])\s+/iu;
const normalize = (s: string) => s.replace(/\s+/gu, " ").trim();

// A raised 2 and a baseline 2 can be identical in the selectable text.
// Preserve a compact run only when its position AND size establish the
// typography. Don't guess an exponent from the subject or surrounding words.
function positionedText(item: TextItem, line: Line, x: number, y: number) {
  const shift = (y - line.y) / line.size, gap = (x - line.end) / line.size;
  if (!line.text || /\s$/u.test(line.text) || Math.abs(shift) < 0.18 || Math.abs(shift) > 0.6 ||
      gap < -0.15 || gap > 0.15 || item.height < line.size * 0.4 || item.height > line.size * 0.85) return item.str;
  if (!/^[\d+−=()-]+$/u.test(item.str)) return null;
  const glyphs = shift < 0 ? "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾" : "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎";
  return Array.from(item.str.replaceAll("−", "-"), c => glyphs["0123456789+-=()".indexOf(c)]).join("");
}

function linesOf(items: TextItem[], offsetX: number, offsetY: number) {
  const lines: Line[] = [];
  let line: Line | undefined, changes = 0, columns = 0;
  let overlap = false, previous: TextItem | undefined;
  for (const item of items) {
    const x = offsetX + (item.transform[4] as number), y = offsetY - (item.transform[5] as number);
    if (item.str.trim()) {
      // Some producers draw the same run twice for emphasis. Different
      // text over the same glyphs can instead be a covered correction.
      if (previous && y === offsetY - previous.transform[5]! && item.dir === "ltr" && previous.dir === "ltr") {
        const left = offsetX + previous.transform[4]!;
        if (x === left && item.str === previous.str && item.width === previous.width && item.height === previous.height) {
          if (item.hasEOL) line = undefined;
          continue;
        }
        if (Math.min(x + item.width, left + previous.width) - Math.max(x, left) > Math.max(2, item.height * 0.4)) overlap = true;
      }
      previous = item;
      if (line && Math.abs(y - line.y) > 0.22 * line.size) changes++;
      if (line && x - line.end > line.size * 3) columns++;
      if (!line || Math.abs(y - line.y) > 0.6 * line.size) {
        line = { x, y, end: x, size: item.height, bottom: y, text: "" };
        lines.push(line);
      }
      if (line.text && x - line.end > line.size * 0.15) line.text += " ";
      const text = positionedText(item, line, x, y);
      if (text === null) line.uncertain = true;
      line.text += text ?? item.str;
      line.end = x + item.width;
      line.size = Math.max(line.size, item.height);
    } else if (line) line.text += item.str;
    if (item.hasEOL) line = undefined;
  }
  for (const l of lines) l.text = normalize(l.text);
  return { lines, changes, columns, overlap, complexScript: lines.some(l => l.uncertain) };
}

async function layout(page: PDFPageProxy, ancestors: Ancestor[], section: string | null, visual: boolean) {
  const result: SourcePassage[] = [];
  // Text coordinates are in unrotated user space. A crop can move the
  // origin without moving a single glyph in the PDF content stream.
  const { width, height, transform } = page.getViewport({ scale: 1 / page.userUnit, rotation: 0 });
  const content = await page.getTextContent();
  const items = content.items.filter((item): item is TextItem => "str" in item);
  const { lines, changes, columns, overlap, complexScript } = linesOf(items, transform[4]!, transform[5]!);
  if (visual) {
    // Dense mathematical layouts and raster figures are not faithfully
    // represented by PDF text order. Route a complete page, never both copies.
    if (!lines.length || page.rotate || changes >= 3 || columns >= 3 || complexScript) return null;
  }
  if (!lines.length) throw new DomainError("NEEDS_OCR", "Choose an import model to read this scanned document.");
  if (overlap || needsPageImage(await import("pdfjs-dist/legacy/build/pdf.mjs"), await page.getOperatorList(),
    lines, width, height, transform, visual)) {
    if (!visual) throw new DomainError("NEEDS_OCR", "Choose an import model to check the visible text on page " + page.pageNumber + ".");
    return null;
  }
  const sizes = lines.map(l => l.size).sort((a,b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)]!;
  const blocks: Line[] = [];
  for (const line of lines) {
    const prior = blocks.at(-1);
    // A hanging indent continues the preceding item. Never absorb another
    // list marker, a heading, or a distant line across a white-space break.
    if (prior && !line.uncertain && !prior.uncertain && !bullet.test(line.text) && line.size <= body * 1.1 && prior.size <= body * 1.1
        && line.y > prior.bottom && line.y - prior.bottom <= body * 1.55 && prior.end >= width * 0.68
        && line.x >= prior.x - 2 && line.x <= prior.x + body * 4
        && prior.text.length + line.text.length < 1799) {
      prior.text += " " + line.text;
      if (line.underlines) (prior.underlines ??= []).push(...line.underlines);
      prior.end = Math.max(prior.end, line.end);
      prior.bottom = line.y;
    } else blocks.push(line);
  }
  const scale = (x: number, full: number) => Math.min(1000, Math.max(0, Math.round(x * 1000 / full)));
  for (const block of blocks) {
    const heading = block.size > body * 1.1 && block.text.length < 240;
    const listed = bullet.test(block.text);
    const indent = heading ? -block.size : block.x;
    const tolerance = heading ? 0.3 : 2;
    while (ancestors.length && ancestors.at(-1)!.indent >= indent - tolerance) ancestors.pop();
    const parentID = ancestors.at(-1)?.id ?? null;
    const l = scale(block.x, width), t = scale(block.y - block.size, height);
    const r = scale(block.end, width), b = scale(block.bottom + block.size * 0.25, height);
    const region = page.rotate === 90 ? [1000 - b, l, 1000 - t, r] : page.rotate === 180 ? [1000 - r, 1000 - b, 1000 - l, 1000 - t]
      : page.rotate === 270 ? [t, 1000 - r, b, 1000 - l] : [l, t, r, b];
    if (heading) section = block.uncertain ? null : block.text;
    const chars = Array.from(block.text);
    for (let n = 0; n < chars.length; n += 1800) {
      const id = "p" + page.pageNumber + "-s" + (result.length + 1);
      result.push({ id, page: page.pageNumber, section, text: chars.slice(n, n + 1800).join(""),
        reading: { method: "layout", role: heading ? "heading" : "body", region, parentID,
          ...(block.uncertain && { uncertainty: "Check the raised or lowered text against the original page." }),
          ...(!n && block.underlines && { marks: "Underlines " + block.underlines.join(" ") }) } });
      if (!n && (heading || listed)) ancestors.push({ id, indent });
    }
  }
  return result;
}

// A locator is not a transcription and cannot support a fact.
const original = (page: number): SourcePassage => ({ id: "original-" + page, page, section: null, text: "Page " + page,
  reading: { method: "layout", role: "figure", parentID: null, region: [0,0,1000,1000], uncertainty: "Open the original page to inspect it." } });

// Walk layouts in order for indentation and heading ancestry. Render at
// most one page at a time and retain at most four pending visual reads
// per job, including rendering and checkpointing. structured() separately
// enforces the worker-wide request limit across jobs and validation retries.
const visualWindow = 4;
async function readPages(bytes: Buffer, photos: PhotoPage[] | null, pageCount: number, signal: AbortSignal | undefined,
  ctx: Recognition | undefined, local?: (page: number, ancestors: Ancestor[], section: string | null) => Promise<SourcePassage[] | null>) {
  const scope = ctx?.readingPages;
  if (scope) checkPageCount(scope, pageCount);
  const first = scope?.first ?? 1, last = scope?.last ?? pageCount, total = last - first + 1;
  const ancestors: Ancestor[] = [];
  let section: string | null = null;
  const pages: SourcePassage[][] = [];
  const active = new Set<Promise<void>>();
  let failure: { error: unknown } | undefined;
  let cache = jsonObject(ctx?.job.checkpoint.readings ?? {});
  const source = ctx ? visualSource(ctx, bytes, photos) : "";
  const saved = resumeVisualPages(cache, source, pageCount, scope);
  let length = 0, completed = saved.size;
  const previous = ctx?.job.progress;
  let reported = previous?.stage === "preparingSource" && previous.total === total && typeof previous.completed === "number"
    ? previous.completed : -1;
  function place(page: number, parts: SourcePassage[]) {
    const ordered = parts.length ? parts : [original(page)];
    for (const p of ordered) length += Array.from(p.text).length;
    if (length > maximumSourceCharacters) throw new DomainError("SOURCE_TOO_LONG", "Choose a source with at most 300,000 characters.");
    pages[page - first] = ordered;
  }
  for (const [page, parts] of saved) place(page, parts);

  // The number of completed pages is independent of page order. Publish
  // only immutable snapshots, one fenced write at a time. If a write
  // fails the chain stops, including after an ambiguous acknowledgement.
  let writes = Promise.resolve();
  function persist(update?: { page: number; receipt: JSONObject }) {
    if (!ctx) return Promise.resolve();
    writes = writes.then(async () => {
      signal?.throwIfAborted();
      if (update) completed++;
      const progress = { stage: "preparingSource", completed: Math.max(reported, completed), total };
      if (update) {
        cache = { ...cache, [String(update.page)]: update.receipt };
        await ctx.queue.checkpoint(ctx.job, { ...ctx.job.checkpoint, readings: cache }, progress);
      } else if (completed > reported) await ctx.queue.report(ctx.job, progress);
      reported = progress.completed;
    });
    return writes;
  }

  let offset = 0;
  try {
    await persist();
    for (let page = first; page <= last; page++) {
      signal?.throwIfAborted();
      if (failure) break;
      const photo = photos?.[page - 1];
      const input = photo ? bytes.subarray(offset, offset + photo.byteCount) : bytes;
      if (photo) offset += photo.byteCount;
      const parts: SourcePassage[] | null = local && !saved.has(page) ? await local(page, ancestors, section) : null;
      if (parts) {
        section = parts.at(-1)?.section ?? null;
        place(page, parts);
        completed++;
        if (completed >= reported + 5) await persist();
        continue;
      }
      section = null;
      ancestors.length = 0;
      if (saved.has(page)) continue;
      if (!ctx) throw new DomainError("NEEDS_OCR", "Choose an import model to read photographs.");
      if (active.size >= visualWindow) await Promise.race(active);
      signal?.throwIfAborted();
      if (failure) break;
      const image = await render(input, page, !photos, ctx.signal);
      if (failure) break;
      const pending = readVisualPage(ctx, image, source, page, pageCount).then(async ({ receipt, parts }) => {
        place(page, parts);
        await persist({ page, receipt });
      }).catch(error => { failure ??= { error }; }).finally(() => active.delete(pending));
      active.add(pending);
    }
  } catch (error) {
    failure ??= { error };
  }
  // Drain already dispatched work. A transient page failure must not
  // throw away successful siblings, or race the next claim on retry.
  await Promise.all(active);
  signal?.throwIfAborted();
  if (failure) throw failure.error;
  await persist();
  if (!pages.length) throw new DomainError("EMPTY_SOURCE", "This source has no readable content.");
  return pages.flat();
}

export async function reconstructDocument(bytes: Buffer, photos: PhotoPage[] | null, signal?: AbortSignal, ctx?: Recognition, originals = false) {
  if (ctx) {
    signal = signal && signal !== ctx.signal ? AbortSignal.any([signal, ctx.signal]) : ctx.signal;
    ctx = { ...ctx, signal };
  }
  signal?.throwIfAborted();
  if (photos && ctx?.readingPages) throw new DomainError("INVALID_PAGES", "Only PDFs have a page selection.");
  if (photos) return originals ? photos.map((_, i) => original(i + 1)) : readPages(bytes, photos, photos.length, signal, ctx);

  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false,
    standardFontDataUrl: join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + sep,
    maxImageSize: 45_000_000 });
  try {
    const pdf = await task.promise.catch(() => {
      throw new DomainError("UNREADABLE_PDF", "This PDF is unreadable or password protected. Choose an unlocked PDF.");
    });
    return await readPages(bytes, null, pdf.numPages, signal, ctx, async (n, ancestors, section) => {
      try {
        const page = await pdf.getPage(n);
        try {
          return await layout(page, ancestors, section, !!ctx);
        } finally { page.cleanup(); }
      } catch (error) {
        if (originals && error instanceof DomainError && error.code === "NEEDS_OCR") {
          ancestors.length = 0;
          return [original(n)];
        }
        if (error instanceof DomainError) throw error;
        throw new DomainError("UNREADABLE_PDF", "Could not read the layout of page " + n + ".");
      }
    });
  } finally { await task.destroy(); }
}
