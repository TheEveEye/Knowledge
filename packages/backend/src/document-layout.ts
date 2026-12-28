import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api.js";
import { maximumSourceCharacters, type PhotoPage, type SourcePassage } from "@knowledge/contracts";
import { DomainError, jsonObject } from "./core.js";
import { needsPageImage } from "./document-paths.js";
import { pdfLayoutVersion, readVisualPage, type Recognition } from "./document-vision.js";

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

function linesOf(items: TextItem[], offsetX: number, offsetY: number, legacy: boolean) {
  const lines: Line[] = [];
  let line: Line | undefined, changes = 0, columns = 0;
  let overlap = false, previous: TextItem | undefined;
  for (const item of items) {
    const x = offsetX + (item.transform[4] as number), y = offsetY - (item.transform[5] as number);
    if (item.str.trim()) {
      // Some producers draw the same run twice for emphasis. Different
      // text over the same glyphs can instead be a covered correction.
      if (!legacy && previous && y === offsetY - previous.transform[5]! && item.dir === "ltr" && previous.dir === "ltr") {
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
      const text = legacy ? item.str : positionedText(item, line, x, y);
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

async function layout(page: PDFPageProxy, result: SourcePassage[], ancestors: Ancestor[], ctx: Recognition | undefined, legacy: boolean) {
  // Text coordinates are in unrotated user space. A crop can move the
  // origin without moving a single glyph in the PDF content stream.
  // The legacy horizontal origin also determined line wrapping. Changing
  // those breaks would invalidate the prior text of a paid page on retry.
  const { width, height, transform } = page.getViewport(legacy ? { scale: 1 } : { scale: 1 / page.userUnit, rotation: 0 });
  const content = await page.getTextContent();
  const items = content.items.filter((item): item is TextItem => "str" in item);
  const { lines, changes, columns, overlap, complexScript } = linesOf(items, legacy ? 0 : transform[4]!, legacy ? height : transform[5]!, legacy);
  if (ctx && !legacy) {
    // Dense mathematical layouts and raster figures are not faithfully
    // represented by PDF text order. Route a complete page, never both copies.
    if (!lines.length || page.rotate || changes >= 3 || columns >= 3 || complexScript) return false;
  }
  if (!lines.length) throw new DomainError("NEEDS_OCR", "Choose an import model to read this scanned document.");
  if (!legacy && (overlap || needsPageImage(await import("pdfjs-dist/legacy/build/pdf.mjs"), await page.getOperatorList(),
    lines, width, height, transform, !!ctx))) {
    if (!ctx) throw new DomainError("NEEDS_OCR", "Choose an import model to check the visible text on page " + page.pageNumber + ".");
    return false;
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
  let section = result.at(-1)?.section ?? null;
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
  return true;
}

export async function reconstructDocument(bytes: Buffer, photos: PhotoPage[] | null, signal?: AbortSignal, ctx?: Recognition, originals = false) {
  const result: SourcePassage[] = [], ancestors: Ancestor[] = [];
  // An original-only locator is not a transcription and cannot support a fact.
  const original = (page: number): SourcePassage => ({ id: "original-" + page, page, section: null, text: "Page " + page,
    reading: { method: "layout", role: "figure", parentID: null, region: [0,0,1000,1000], uncertainty: "Open the original page to inspect it." } });
  const cache = jsonObject(ctx?.job.checkpoint.readings ?? {});
  const previous = ctx?.job.progress;
  let reported = previous?.stage === "preparingSource" && typeof previous.total === "number" && typeof previous.completed === "number"
    ? previous.completed : -1;
  const progress = async (completed: number, total: number) => {
    // On resume, replaying previously read pages must not restart the counter.
    if (!ctx || completed <= reported) return;
    await ctx.queue.report(ctx.job, { stage: "preparingSource", completed, total });
    reported = completed;
  };
  let checked = 0, length = 0, pageCount = photos?.length ?? 0;
  function checkSize() {
    while (checked < result.length) length += Array.from(result[checked++]!.text).length;
    if (length > maximumSourceCharacters) throw new DomainError("SOURCE_TOO_LONG", "Choose a source with at most 300,000 characters.");
  }
  if (photos) {
    if (originals) return photos.map((_, i) => original(i + 1));
    if (!ctx) throw new DomainError("NEEDS_OCR", "Choose an import model to read photographs.");
    let offset = 0;
    for (const [i, photo] of photos.entries()) {
      ctx.signal.throwIfAborted();
      await progress(i, photos.length);
      const page = bytes.subarray(offset, offset + photo.byteCount);
      offset += photo.byteCount;
      const read = await readVisualPage(ctx, page, false, i + 1, photos.length, result, cache);
      reported = Math.max(reported, i + 1); // The visual reader checkpointed this page.
      result.push(...(read.length ? read : [original(i + 1)]));
      checkSize();
    }
  } else {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false,
      standardFontDataUrl: join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + sep,
      maxImageSize: 45_000_000 });
    try {
      const pdf = await task.promise.catch(() => {
        throw new DomainError("UNREADABLE_PDF", "This PDF is unreadable or password protected. Choose an unlocked PDF.");
      });
      pageCount = pdf.numPages;
      // Earlier layout pages determine the prior text and IDs of every
      // checkpointed page. Keep their routing through the last paid reading.
      let legacyThrough = 0;
      for (const [key, saved] of Object.entries(cache)) {
        if (jsonObject(saved).layoutVersion !== pdfLayoutVersion) legacyThrough = Math.max(legacyThrough, Number(key) || 0);
      }
      for (let n = 1; n <= pdf.numPages; n++) {
        signal?.throwIfAborted();
        if ((n - 1) % 5 === 0) await progress(n - 1, pdf.numPages);
        let readable: boolean;
        try {
          const page = await pdf.getPage(n);
          readable = !cache[String(n)] && await layout(page, result, ancestors, ctx, n <= legacyThrough);
          page.cleanup();
        } catch (error) {
          if (originals && error instanceof DomainError && error.code === "NEEDS_OCR") {
            ancestors.length = 0;
            result.push(original(n));
            checkSize();
            continue;
          }
          if (error instanceof DomainError) throw error;
          throw new DomainError("UNREADABLE_PDF", "Could not read the layout of page " + n + ".");
        }
        if (!readable && ctx) {
          ancestors.length = 0;
          await progress(n - 1, pdf.numPages);
          const read = await readVisualPage(ctx, bytes, true, n, pdf.numPages, result, cache);
          reported = Math.max(reported, n);
          result.push(...(read.length ? read : [original(n)]));
        }
        checkSize();
      }
    } finally { await task.destroy(); }
  }
  if (!result.length) throw new DomainError("EMPTY_SOURCE", "This source has no readable content.");
  await progress(pageCount, pageCount);
  return result;
}
