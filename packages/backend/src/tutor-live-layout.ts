import { z } from "zod";
import { DomainError } from "./core.js";
import { canvasPlan, labelUnits } from "./tutor-canvas.js";
import { axis } from "./tutor-live-axis.js";
import { cycle, cyclePlan } from "./tutor-live-cycle.js";

// Layout shortcuts exist only in the model's response. Their output is the
// same bounded, editable notebook document as an individually drawn page.
const shape = canvasPlan.shape.operations.element.options[0].shape.object;
type Shape = z.output<typeof shape>;
type Operation = z.output<typeof canvasPlan>["operations"][number];
const { ink, label } = shape.shape;
const short = z.string().min(1).max(38).pipe(label);
const sample = z.strictObject({ x: short, y: short });
const chart = z.strictObject({
  action: z.literal("chart"), style: z.enum(["line", "bars", "scatter"]),
  xLabel: short, yLabel: short, data: z.array(sample).min(2).max(8),
});
const strip = z.strictObject({
  action: z.literal("strip"), parts: z.int().min(2).max(24), shaded: z.int().min(0).max(24), ink,
});
const jump = z.strictObject({
  action: z.literal("jump"), start: short, change: short, direction: z.enum(["left", "right"]),
});
const annotate = z.strictObject({
  action: z.literal("annotate"),
  excerpts: z.array(z.strictObject({ text: label, focus: label })).min(1).max(2),
});
const sketch = z.strictObject({
  action: z.literal("sketch"),
  shapes: z.array(z.strictObject({
    kind: z.enum(["text", "point", "line", "dashed", "bar", "arrow", "box", "ellipse", "polygon", "path", "curve"]),
    xy: z.array(z.number()).min(2).max(128), ink, label,
  })).min(1).max(60),
});
export const liveLayouts = z.union([chart, strip, jump, annotate, sketch, cycle]);

function invalid(message: string): never { throw new DomainError("INVALID_TUTOR_BOARD", message); }
function put(id: string, kind: Shape["kind"], xy: number[],
  options: Partial<Pick<Shape,"ink" | "fill" | "label" | "group" | "at">> = {}): Operation {
  return { action: "put", object: { id, kind, xy, group: "", ink: "primary", fill: false, label: "", at: [], ...options } };
}

// Pack labels in data order without changing a single plotted coordinate.
// Where a label must move, connect it to its original position on the axis.
type Tick = { index: number; pos: number; size: number; text: string };
function spread(ticks: Tick[], min: number, max: number) {
  const positions: number[] = [];
  let edge = min;
  for (const { pos, size } of ticks) {
    const center = Math.max(pos, edge + size / 2);
    positions.push(center);
    edge = center + size / 2 + 5;
  }
  edge = max;
  for (let i = ticks.length - 1; i >= 0; i--) {
    const half = ticks[i]!.size / 2;
    positions[i] = Math.min(positions[i]!, edge - half);
    edge = positions[i]! - half - 5;
  }
  if (edge + 5 < min) invalid("Shorten the tick labels or use a table to preserve every reading.");
  return positions;
}
function series({ style, xLabel, yLabel, data }: z.output<typeof chart>) {
  const bars = style === "bars";
  const values = axis(data.map(d => d.y), yLabel);
  const times = bars ? data.map((_, i) => i) : axis(data.map(d => d.x), xLabel);
  if (style === "line" && times.some((t,i) => i && t <= times[i-1]!)) {
    invalid("List line chart readings in increasing horizontal order.");
  }
  const lo = Math.min(...times), hi = Math.max(...times);
  const low = Math.min(0,...values), high = Math.max(0,...values);
  const width = (s: string) => Math.ceil(labelUnits(s) * 22) + 6;
  const left = bars ? 72 : Math.max(105, ...data.map(r => width(r.y) + 39));
  if (left > 220) invalid("Use a shorter numeric unit for the vertical labels.");
  const spacing = 490 / data.length;
  const x = (n: number) => bars ? left + spacing * (n + 0.5) : hi === lo ? 315 : left + (n-lo)/(hi-lo) * (530-left);
  const ticks = times.flatMap((t, i) => times.indexOf(t) === i
    ? [{ index: i, pos: x(t), size: width(data[i]!.x), text: data[i]!.x }] : []).sort((a,b) => a.pos-b.pos);
  const stagger = ticks.reduce((sum,t) => sum + t.size + 5, 0) > 590;
  const top = bars ? 90 : 70, bottom = (bars && low < 0 ? 278 : 305) - (stagger ? 32 : 0);
  const y = (n: number) => high === low ? bottom : bottom - (n-low)/(high-low) * (bottom-top);
  const ops: Operation[] = [
    put("vertical", "line", [left, 50, left, bottom]),
    put("baseline", "line", [left, y(0), 565, y(0)]),
    put("quantity", "text", [145, 24], { label: yLabel }),
    put("domain", "text", [315, 376], { label: xLabel }),
  ];
  if (style === "line") {
    ops.push(put("series", "path", times.flatMap((t,i) => [x(t), y(values[i]!)]), { ink: "blue" }));
  }
  for (const [i, reading] of data.entries()) {
    const u = x(times[i]!), value = values[i]!, v = y(value);
    const group = "reading" + i;
    if (bars) {
      const w = spacing * 0.28;
      if (value) {
        const xy = [u-w, Math.min(v,y(0)), u+w, Math.max(v,y(0))];
        // A very small nonzero bar still has its exact height. The polygon
        // avoids the minimum bounding box for individually drawn rectangles.
        const thin = Math.abs(v-y(0)) <= 3;
        ops.push(put("bar" + i, thin ? "polygon" : "box",
          thin ? [u-w,y(0),u-w,v,u+w,v,u+w,y(0)] : xy, { ink: "blue", fill: true, group }));
      }
      ops.push(put("value" + i, "text", [u, v + (value < 0 ? 20 : -20)], { label: reading.y, group }));
    } else {
      ops.push(put("dot" + i, "point", [u,v], { ink: "blue", group }));
    }
  }
  if (!bars) {
    const levels = values.flatMap((v,i) => values.indexOf(v) === i
      ? [{ index: i, pos: y(v), size: 27, text: data[i]!.y }] : []).sort((a,b) => a.pos-b.pos);
    const positions = spread(levels, 55, bottom + 3);
    const callouts = levels.some((level,i) => positions[i] !== level.pos);
    for (const [j, level] of levels.entries()) {
      const center = positions[j]!;
      ops.push(put("level" + level.index, "text", [left - 31 - width(level.text)/2, center], { label: level.text }));
      if (callouts) ops.push(put("guideY" + level.index, "line", [left-24,center,left-2,level.pos]));
    }
  }
  for (let row = 0; row <= Number(stagger); row++) {
    const line = stagger ? ticks.filter((_,i) => i % 2 === row) : ticks;
    const positions = spread(line, 7, 593);
    const height = stagger && row === 0 ? 310 : 342;
    for (const [i, tick] of line.entries()) {
      const pos = positions[i]!;
      ops.push(put("tick" + tick.index, "text", [pos, height], { label: tick.text }));
      if (Math.abs(tick.pos-pos) > 1) {
        ops.push(put("guideX" + tick.index, "line", [tick.pos, bottom + 3, pos, height-20]));
      }
    }
  }
  return ops;
}

function numberLine({ start, change, direction }: z.output<typeof jump>) {
  const n = axis([start, change])[1]!;
  const steps = Math.abs(n);
  if (!Number.isInteger(steps) || steps < 1 || steps > 24 || (n < 0 && direction !== "left") ||
      (change.startsWith("+") && direction === "left")) {
    invalid("Use a jump of 1–24 whole units in its stated direction or draw the scale directly.");
  }
  const first = direction === "left" ? 525 : 75, last = 600-first;
  const marks: Operation[] = [
    put("axis", "arrow", [20,220,580,220]),
    put("jump", "arrow", [first,155,last,155], { ink: "orange", label: change, at: [300,123] }),
    put("landing", "dashed", [last,160,last,210], { ink: "orange" }),
    put("start", "point", [first,220], { ink: "blue", label: start, at: [first,260] }),
    put("end", "text", [last,260], { label: "?" }),
  ];
  for (let i=0; i<=steps; i++) {
    const x = first + i*(last-first)/steps;
    marks.push(put("step" + i, "line", [x,211,x,229], { group: "ticks" }));
  }
  return marks;
}

// Match boundaries in the original passage, including scripts where
// words are not separated by spaces. “art” in “earth” is not a match.
const wordBreaks = new Intl.Segmenter("und", { granularity: "word" });
function* phraseOffsets(text: string, phrase: string) {
  if (!phrase) return;
  const words = wordBreaks.segment(text);
  const boundary = (p: number) => p === text.length || words.containing(p)?.index === p;
  for (let p = text.indexOf(phrase); p >= 0; p = text.indexOf(phrase, p + 1)) {
    if (boundary(p) && boundary(p + phrase.length)) yield p;
  }
}

function excerpts(lines: z.output<typeof annotate>["excerpts"], sources: string[]) {
  const ops: Operation[] = [];
  const clean = (s: string) => s.normalize("NFC").replace(/\s+/gu," ").replace(/[’‘]/gu,"'").replace(/[“”]/gu,'"');
  const measure = (s: string) => s ? Math.ceil(labelUnits(s) * 22) + 6 : 0;
  for (const [i, { text, focus }] of lines.entries()) {
    const [start, repeat] = phraseOffsets(text, focus);
    if (start === undefined || repeat !== undefined) invalid("Underline a unique, exact phrase inside each excerpt.");
    if (!sources.some(s => !phraseOffsets(clean(s), clean(text)).next().done)) invalid("Use a verbatim excerpt from the current exercise or conversation.");
    const group = "quote" + i;
    const before = text.slice(0, start), after = text.slice(start + focus.length);
    // Keep quotes and terminal punctuation beside the phrase without
    // extending the underline or giving a period its own line.
    const opening = before.match(/[\p{Ps}\p{Pi}"']+$/u)?.[0] ?? "";
    const closing = after.match(/^[\p{Pe}\p{Pf}\p{Po}]+/u)?.[0] ?? "";
    const tokens = [before.slice(0, before.length - opening.length), focus, after.slice(closing.length)];
    const rows: { words: string; mark: boolean }[] = [];
    // Wrap at word boundaries. A focus has its own object so underlining
    // remains exact on the phone without guessing a character's pixel offset.
    const x = (i+0.5) * 600 / lines.length;
    const width = 550 / lines.length;
    for (const [j, span] of tokens.entries()) {
      const available = j === 1 && (opening || closing) ? width - measure(opening) - measure(closing) - 8 : width;
      let words = "";
      for (const word of span.trim().split(/\s+/u)) {
        if (words && measure(words + " " + word) > available) {
          rows.push({ words, mark: j === 1 });
          words = "";
        }
        if (measure(word) > available) invalid("Use shorter excerpts or a full-width text object.");
        words = words ? words + " " + word : word;
      }
      if (words) rows.push({ words, mark: j === 1 });
    }
    if (rows.length > 9) invalid("Use a shorter excerpt.");
    for (const [j,row] of rows.entries()) {
      const id = group + "_" + j;
      const y = 200 + (j - (rows.length - 1) / 2) * 40;
      const left = row.mark && !rows[j-1]?.mark ? opening : "";
      const right = row.mark && !rows[j+1]?.mark ? closing : "";
      const mid = x + (measure(left) - measure(right)) / 2;
      const edge = measure(row.words) / 2 + 4;
      if (left) ops.push(put(id + "_open", "text", [mid - edge - measure(left)/2, y], { label: left, group }));
      ops.push(put(id, "text", [mid,y], { label: row.words, ink: row.mark ? "blue" : "primary", group }));
      if (row.mark) ops.push({ action: "underline", id });
      if (right) ops.push(put(id + "_close", "text", [mid + edge + measure(right)/2, y], { label: right, group }));
    }
  }
  return ops;
}

export function expandLayout(layout: z.output<typeof liveLayouts>, quantities: string[], sources: string[]):
    { operations: Operation[]; description: string } {
  switch (layout.action) {
    case "cycle":
      return cyclePlan(layout.steps);
    case "chart":
      return { operations: series(layout), description: layout.data.map(d => d.x + " | " + d.y).join(". ") };
    case "jump":
      return { operations: numberLine(layout), description: layout.start +
        (layout.direction === "left" ? "  ← [" : "  → [") + layout.change + "]  ?" };
    case "strip": {
      const { parts, shaded, ink } = layout;
      const pair = shaded + "/" + parts;
      if (shaded > parts || (!quantities.includes(pair) &&
          (!quantities.includes(String(parts)) || (shaded && !quantities.includes(String(shaded)))))) {
        invalid("Use only the given partition and shaded counts.");
      }
      const operations = Array.from({ length: parts }, (_,i) =>
        put("part"+i, "box", [36+528*i/parts,148,36+528*(i+1)/parts,252], { ink, fill:i<shaded, group:"strip" }));
      return { operations, description: quantities.includes(pair) ? pair :
        parts + " equal parts." + (shaded ? " " + shaded + " colored." : "") };
    }
    case "annotate":
      return { operations: excerpts(layout.excerpts, sources),
        description: layout.excerpts.map(e => e.text).join(" · ") };
    case "sketch":
      return { operations: layout.shapes.map(({ kind,xy,ink,label }, i) => put("mark"+i, kind, xy, { ink, label })),
        description: layout.shapes.map(s => s.label).filter(Boolean).join(". ") };
  }
}
