import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api.js";
import { maximumSourceCharacters, type PhotoPage, type SourcePassage } from "@knowledge/contracts";
import { DomainError, jsonObject } from "./core.js";
import { readVisualPage, type Recognition } from "./document-vision.js";

type Line = { text: string; x: number; y: number; end: number; bottom: number; size: number };
type Ancestor = { id: string; indent: number };
const bullet = /^(?:(?:\d+(?:\.\d+)*|[a-z]|[ivxlcdm]+)[.)]|[-*•◦▪])\s+/iu;
const normalize = (s: string) => s.replace(/\s+/gu, " ").trim();

function linesOf(items: TextItem[], height: number) {
  const lines: Line[] = [];
  let line: Line | undefined, changes = 0, columns = 0;
  for (const item of items) {
    const x = item.transform[4] as number, y = height - (item.transform[5] as number);
    if (item.str.trim()) {
      if (line && Math.abs(y - line.y) > 0.22 * line.size) changes++;
      if (line && x - line.end > line.size * 3) columns++;
      if (!line || Math.abs(y - line.y) > 0.6 * line.size) {
        line = { x, y, end: x, size: item.height, bottom: y, text: "" };
        lines.push(line);
      }
      if (line.text && x - line.end > line.size * 0.15) line.text += " ";
      line.text += item.str;
      line.end = x + item.width;
      line.size = Math.max(line.size, item.height);
    } else if (line) line.text += item.str;
    if (item.hasEOL) line = undefined;
  }
  for (const l of lines) l.text = normalize(l.text);
  return { lines, changes, columns };
}

async function layout(page: PDFPageProxy, result: SourcePassage[], ancestors: Ancestor[], ctx: Recognition | undefined) {
  const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { width, height } = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((item): item is TextItem => "str" in item);
  const { lines, changes, columns } = linesOf(items, height);
  if (ctx) {
    const { fnArray } = await page.getOperatorList();
    const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat]);
    // Dense mathematical layouts and raster figures are not faithfully
    // represented by PDF text order. Route a complete page, never both copies.
    if (!lines.length || page.rotate || changes >= 3 || columns >= 3 || fnArray.some(op => images.has(op))
        || fnArray.filter(op => op === OPS.constructPath).length > Math.max(12, lines.length / 2)) return false;
  }
  if (!lines.length) throw new DomainError("NEEDS_OCR", "Choose an import model to read this scanned document.");
  const sizes = lines.map(l => l.size).sort((a,b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)]!;
  const blocks: Line[] = [];
  for (const line of lines) {
    const prior = blocks.at(-1);
    // A hanging indent continues the preceding item. Never absorb another
    // list marker, a heading, or a distant line across a white-space break.
    if (prior && !bullet.test(line.text) && line.size <= body * 1.1 && prior.size <= body * 1.1
        && line.y > prior.bottom && line.y - prior.bottom <= body * 1.55 && prior.end >= width * 0.68
        && line.x >= prior.x - 2 && line.x <= prior.x + body * 4
        && prior.text.length + line.text.length < 1799) {
      prior.text += " " + line.text;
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
    const region = [scale(block.x, width), scale(block.y - block.size, height), scale(block.end, width), scale(block.bottom + block.size * 0.25, height)];
    if (heading) section = block.text;
    const chars = Array.from(block.text);
    for (let n = 0; n < chars.length; n += 1800) {
      const id = "p" + page.pageNumber + "-s" + (result.length + 1);
      result.push({ id, page: page.pageNumber, section, text: chars.slice(n, n + 1800).join(""),
        reading: { method: "layout", role: heading ? "heading" : "body", region, parentID } });
      if (!n && (heading || listed)) ancestors.push({ id, indent });
    }
  }
  return true;
}

export async function reconstructDocument(bytes: Buffer, photos: PhotoPage[] | null, signal?: AbortSignal, ctx?: Recognition) {
  const result: SourcePassage[] = [], ancestors: Ancestor[] = [];
  const cache = jsonObject(ctx?.job.checkpoint.readings ?? {});
  let checked = 0, length = 0;
  function checkSize() {
    while (checked < result.length) length += Array.from(result[checked++]!.text).length;
    if (length > maximumSourceCharacters) throw new DomainError("SOURCE_TOO_LONG", "Choose a source with at most 300,000 characters.");
  }
  if (photos) {
    if (!ctx) throw new DomainError("NEEDS_OCR", "Choose an import model to read photographs.");
    let offset = 0;
    for (const [i, photo] of photos.entries()) {
      ctx.signal.throwIfAborted();
      const page = bytes.subarray(offset, offset + photo.byteCount);
      offset += photo.byteCount;
      result.push(...await readVisualPage(ctx, page, false, i + 1, photos.length, result, cache));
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
      for (let n = 1; n <= pdf.numPages; n++) {
        signal?.throwIfAborted();
        let readable: boolean;
        try {
          const page = await pdf.getPage(n);
          readable = await layout(page, result, ancestors, ctx);
          page.cleanup();
        } catch (error) {
          if (error instanceof DomainError) throw error;
          throw new DomainError("UNREADABLE_PDF", "Could not read the layout of page " + n + ".");
        }
        if (!readable && ctx) {
          ancestors.length = 0;
          result.push(...await readVisualPage(ctx, bytes, true, n, pdf.numPages, result, cache));
        }
        checkSize();
      }
    } finally { await task.destroy(); }
  }
  if (!result.length) throw new DomainError("EMPTY_SOURCE", "This source has no readable content.");
  return result;
}
