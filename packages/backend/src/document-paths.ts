import type { PDFOperatorList } from "pdfjs-dist/types/src/display/api.js";

type PDF = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type Line = { text: string; x: number; y: number; end: number; size: number; underlines?: string[] };
type Span = { left: number; top: number; right: number; bottom: number };
type Run = { left: number; right: number; middle: number; text: string };
type AngledRun = { x: number; y: number; dx: number; dy: number };
type TextState = { matrix: number[]; size: number; leading: number; rise: number };

function intersects(s: Span, r: Run | AngledRun) {
  if ("middle" in r) return r.middle >= s.top && r.middle <= s.bottom &&
    Math.min(r.right, s.right) - Math.max(r.left, s.left) > 0.5;
  // Clip the midline of rotated glyphs to the painted area. A nearby
  // box can be inside their bounding rectangle without hiding any ink.
  if (s.left >= s.right || s.top >= s.bottom) return false;
  let start = 0, end = 1;
  for (const [at, delta, low, high] of [[r.x, r.dx, s.left, s.right], [r.y, r.dy, s.top, s.bottom]] as const) {
    if (delta === 0) {
      if (at < low || at > high) return false;
      continue;
    }
    const a = (low - at) / delta, b = (high - at) / delta;
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  return (end - start) * Math.hypot(r.dx, r.dy) > 0.5;
}

const clippedTo = (s: Span, clip?: Span) => clip ? {
  left: Math.max(s.left, clip.left), top: Math.max(s.top, clip.top),
  right: Math.min(s.right, clip.right), bottom: Math.min(s.bottom, clip.bottom),
} : s;

// A selectable run often includes both the term and its explanation.
// Use only complete, explicitly positioned text operations. Do not divide
// a word proportionally or reconstruct a font's implicit cursor movement.
function positionedRuns({ OPS, Util }: PDF, lines: Line[]) {
  const rows = new Map<number, Run[]>(), continued = new Set<Line>();
  const angled: AngledRun[] = [];
  let origin: number[] | undefined, placed = false;
  const baseline = (y: number) => Math.round(y * 10);
  const byLine = Map.groupBy(lines, l => baseline(l.y));
  let prior: { key: number; left: number } | undefined;
  function read(op: number, args: PDFOperatorList["argsArray"][number], state: TextState) {
    if (op === OPS.beginText) {
      // BT resets positioning only. A font set in an earlier text object
      // stays active until changed or restored with the graphics state.
      origin = [1, 0, 0, 1, 0, 0];
      placed = true;
    } else if (op === OPS.setFont) state.size = args[1];
    else if (op === OPS.setLeading) state.leading = -args[0];
    else if (op === OPS.setTextRise) state.rise = args[0];
    else if (op === OPS.setTextMatrix) {
      origin = args[0];
      placed = true;
    } else if (origin && (op === OPS.moveText || op === OPS.setLeadingMoveText || op === OPS.nextLine)) {
      if (op === OPS.setLeadingMoveText) state.leading = args[1];
      const [x, y] = op === OPS.nextLine ? [0, state.leading] : args;
      origin = Util.transform(origin, [1, 0, 0, 1, x, y]);
      placed = true;
    } else if (op === OPS.showText && origin) {
      if (!placed) {
        // A later operation can continue from the same cursor. Check
        // opaque covers against the whole selectable line in that case.
        // Its individual words still have no reliable positions.
        if (prior) {
          const { key, left } = prior, candidates = byLine.get(key);
          const line = candidates?.find(l => l.x <= left + 0.5 && l.end > left);
          if (line) continued.add(line);
          prior = undefined;
        }
        return;
      }
      placed = false;
      prior = undefined;
      const { matrix, size, rise } = state;
      if (size <= 0) return;
      const [a, b, c, d, x, y] = Util.transform(matrix, origin) as [number, number, number, number, number, number];
      let text = "", width = 0;
      for (const glyph of args[0]) {
        if (typeof glyph === "number") { width -= glyph; continue; }
        if (!glyph?.unicode || !(glyph.width > 0) || glyph.vmetric || text.length > 1800) return;
        text += glyph.unicode;
        width += glyph.width;
      }
      const offset = rise + size * 0.35, advance = width * size / 1000;
      if (b || c || a <= 0 || d >= 0) {
        if (!text.trim()) return;
        const run = { x: x + c * offset, y: y + d * offset, dx: a * advance, dy: b * advance };
        angled.push(run);
        return run;
      }
      const key = baseline(y + d * rise);
      prior = { key, left: x };
      if (!rows.has(key)) rows.set(key, []);
      const run = { left: x, right: x + a * advance, middle: y + d * offset, text };
      rows.get(key)!.push(run);
      // Positioned spaces join the words of a phrase but cannot be hidden ink.
      if (text.trim()) return run;
    }
  }
  function phrase(line: Line, left: number, right: number) {
    const row = rows.get(baseline(line.y));
    if (!row || row.length > 1_000 || line.text.length > 1_800) return;
    const runs = row.filter(r => r.left < right - 0.5 && r.right > left + 0.5);
    if (!runs.length || Math.abs(runs[0]!.left - left) > 0.5 || Math.abs(runs.at(-1)!.right - right) > 0.5 ||
        runs.some((r, i) => i && Math.abs(r.left - runs[i - 1]!.right) > 0.25)) return;
    const text = runs.map(r => r.text).join("").replace(/\s+/gu, " ").trim();
    if (text && text.length <= 80 && line.text.includes(text)) return text;
  }
  function covered(span: Span) {
    if (angled.some(r => intersects(span, r))) return true;
    for (const line of continued) if (intersects(span, { left: line.x, right: line.end, middle: line.y - line.size * 0.35, text: line.text })) return true;
    for (const row of rows.values()) if (row.some(r => intersects(span, r) && r.text.trim())) return true;
    return false;
  }
  return { read, phrase, covered };
}

// PDF.js 6 packs paths as moveTo (0), lineTo (1), cubic (2) and close (4).
// A single frame can close explicitly or round its corners with cubics.
// Require straight sides on its perimeter, never discard a diamond or circle.
function rectangle(path: Float32Array, box: Float32Array) {
  if (path[0] !== 0 || path.length < 13 || path.length > 64) return false;
  let x = path[1], y = path[2], sides = 0;
  for (let i = 3; i < path.length;) {
    const op = path[i++];
    if (op === 4) return i === path.length && sides >= 3 && (x === path[1] || y === path[2]);
    if (op !== 1 && op !== 2) return false;
    for (let n = 0; n < (op === 1 ? 1 : 3); n++) {
      const a = path[i++], b = path[i++];
      if (a !== box[0] && a !== box[2] && b !== box[1] && b !== box[3]) return false;
      if (op === 1 && x !== a && y !== b) return false;
      x = a; y = b;
    }
    if (op === 1) sides++;
  }
  return sides >= 4 && x === path[1] && y === path[2];
}

/** A whole drawing can be one path. Conversely, an underlined outline
 * can have more paths than a plotted graph. Inspect only painted geometry
 * in page coordinates. Keep the density fallback for unfamiliar commands. */
export function needsPageImage(pdf: PDF, { fnArray, argsArray }: PDFOperatorList, lines: Line[],
  width: number, height: number, transform: number[], checkDrawings: boolean) {
  const { OPS, Util } = pdf;
  const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
    OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup]);
  const horizontal: Span[] = [], vertical: Span[] = [], tips: Span[] = [], boxes: Span[] = [];
  type State = TextState & { mode: number; fill: string; ca: number; CA: number; clip?: Span };
  const stack: State[] = [], fills: { span: Span; color: string }[] = [];
  const paints = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  // PDF graphics states use ca for fill opacity and CA for stroke opacity.
  let state: State = { matrix: transform, size: 0, leading: 0, rise: 0, mode: 0, fill: "#000000", ca: 1, CA: 1 };
  let clipping = false;
  const marks: { line: Line; index: number; left: number; right: number }[] = [];
  const complex = new Set([OPS.setHScale, OPS.setTextRise, OPS.setCharSpacing, OPS.setWordSpacing, OPS.nextLine,
    OPS.nextLineShowText, OPS.nextLineSetSpacingShowText, OPS.setLeadingMoveText, OPS.showSpacedText]);
  const runs = fnArray.length <= 50_000 && fnArray.includes(OPS.constructPath) ? positionedRuns(pdf, lines) : undefined;
  let remaining = Math.min(128, Math.max(12, lines.length / 2));
  for (const [i, op] of fnArray.entries()) {
    if (checkDrawings && images.has(op)) return true;
    const args = argsArray[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push({ ...state });
      if (op === OPS.paintFormXObjectBegin && args?.[0]) state.matrix = Util.transform(state.matrix, args[0]);
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (op === OPS.transform) state.matrix = Util.transform(state.matrix, args);
    else if (op === OPS.setTextRenderingMode) state.mode = args[0] & 3;
    else if (op === OPS.setFillRGBColor) state.fill = args[0];
    else if (op === OPS.setGState) {
      for (const [name, value] of args[0]) {
        if (name === "ca") state.ca = value;
        if (name === "CA") state.CA = value;
      }
    } else if (op === OPS.clip || op === OPS.eoClip) clipping = true;
    const run = runs?.read(op, args, state);
    // Selectable text can be an invisible OCR layer or an earlier value
    // under an opaque correction. Never use it to reconstruct the answer.
    if (op === OPS.showText && args[0].length) {
      const fill = (state.mode === 0 || state.mode === 2) && state.ca > 0;
      const stroke = (state.mode === 1 || state.mode === 2) && state.CA > 0;
      if ((!fill && !stroke) || (run && state.clip && !intersects(state.clip, run))) return true;
      if (fill && !stroke) {
        const background = run && fills.findLast(f => intersects(f.span, run));
        if ((run || !fills.length) && state.fill === (background?.color ?? "#ffffff")) return true;
      }
    }
    if (op !== OPS.constructPath) continue;
    const clipped = clipping;
    clipping = false;
    if (!clipped && args?.[0] === OPS.endPath) continue;
    const path = args?.[1]?.[0], box = args?.[2];
    if (path instanceof Float32Array && box instanceof Float32Array && box.length === 4) {
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      Util.axialAlignedBoundingBox(box, state.matrix, bounds);
      const [left, top, right, bottom] = bounds as [number, number, number, number];
      const span = { left, top, right, bottom };
      if (clipped) state.clip = clippedTo(span, state.clip);
      if (args[0] === OPS.endPath) continue;
      if (right <= 0 || left >= width || bottom <= 0 || top >= height) continue;
      const w = right - left, h = bottom - top;
      const frame = rectangle(path, box);
      if (frame && h >= 2 && w >= 2 && state.ca === 1 && paints.has(args[0]) && fills.length < 128) {
        const painted = clippedTo(span, state.clip);
        if (runs?.covered(painted)) return true;
        fills.push({ span: painted, color: state.fill });
      }
      if (!checkDrawings) continue;
      if (frame) {
        if (w >= 3 && h >= 3 && w < width * 0.9 && h < height * 0.9) boxes.push(span);
      } else if (Math.min(w, h) >= 8 && Math.max(w, h) >= 16) return true;
      if (path.length === 6 && args[0] === OPS.stroke && h < 0.5 && w > 2 && lines.length <= 1_000) {
        // A stroke through text may be a deletion. Let visual reading
        // distinguish it from an underline or a rule between paragraphs.
        if (lines.some(l => left < l.end && right > l.x && top >= l.y - l.size * 0.55 && top <= l.y - l.size * 0.2)) return true;
        const line = lines.find(l => left >= l.x - 1.5 && right <= l.end + 1.5 &&
          top > l.y + l.size * 0.02 && bottom < l.y + l.size * 0.22);
        if (line && left >= 0 && right <= width && top >= 0) {
          const x = Math.round(left * 1000 / width), y = Math.round(top * 1000 / height);
          (line.underlines ??= []).push("[" + [x, y, Math.round(right * 1000 / width), y] + "]");
          if (line.underlines.length > 12) return true;
          marks.push({ line, index: line.underlines.length - 1, left, right });
          continue;
        }
      }
      if (w >= 20 && h < 2) horizontal.push(span);
      if (h >= 20 && w < 2) vertical.push(span);
      if (w >= 4 && h >= 4 && (path.length === 9 || path.length === 10)) tips.push(span);
    }
    if (checkDrawings && --remaining < 0) return true;
  }
  // Repeated bars or plotted points vary on both axes. A column of
  // checkboxes or a stack of text frames does not.
  if (new Set(boxes.map(b => Math.round(b.left + b.right))).size >= 3 &&
      new Set(boxes.map(b => Math.round(b.top + b.bottom))).size >= 3) return true;
  // Axes, ruled tables, connected boxes and separate arrowheads.
  const touches = (a: Span, b: Span) => a.left <= b.right + 1 && a.right >= b.left - 1 &&
    a.top <= b.bottom + 1 && a.bottom >= b.top - 1;
  if (horizontal.some(h => vertical.some(v => touches(h, v))) ||
      [...tips, ...boxes].some(t => horizontal.some(h => touches(h, t)) || vertical.some(v => touches(v, t)))) return true;
  if (runs && !fnArray.some(op => complex.has(op))) for (const { line, index, left, right } of marks) {
    const text = runs.phrase(line, left, right);
    if (text) line.underlines![index] += " “" + text + "”";
  }
  return false;
}
