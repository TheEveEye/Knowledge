import type { TutorSketch } from "./tutor-sketch.js";
import { diagramNumbers, dimensionValue } from "./tutor-sketch-values.js";

export type Mark = TutorSketch["marks"][number];
export type Point = Mark["a"];

export function mark(kind: Mark["kind"], a: Point, b = a, label = "", at = a, c = b): Mark {
  return { kind, a, b, c, label, at };
}

// TutorSketchView draws the labels last in 24 pt medium with an opaque
// margin. Reserve space for wide glyphs instead of counting code units.
export function halfWidth(label: string) {
  let w = 5;
  for (const c of label) {
    w += /[ .,:ilj']/u.test(c) ? 3 : /[Ifrt’]/u.test(c) ? 5 : /[1°-]/u.test(c) ? 6 :
      /[MW@]|\P{ASCII}/u.test(c) ? 12 : c === "m" ? 10.5 : /[A-Zw]/u.test(c) ? 9.5 :
      /[aceksvxyz]/u.test(c) ? 6.75 : 8;
  }
  return w;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const labelHeight = 18;

export function distanceToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return distance(p, { x: a.x + dx * t, y: a.y + dy * t });
}

// Match the native choice of the smaller arc and its special 90° corner.
function arc({ a, b, c }: Mark) {
  const u = Math.atan2(b.y - a.y, b.x - a.x);
  const turn = Math.atan2(c.y - a.y, c.x - a.x) - u;
  const sweep = Math.atan2(Math.sin(turn), Math.cos(turn));
  const radius = Math.min(0.6 * Math.min(distance(a, b), distance(a, c)), Math.max(36, Math.min(70, 36 / Math.abs(sweep))));
  const corner = Math.abs(Math.abs(sweep) - Math.PI / 2) < 0.001;
  const path = Array.from({ length: 25 }, (_, i) => {
    const angle = u + sweep * i / 24;
    const r = corner ? radius * 0.68 / Math.cos(Math.min(i, 24 - i) * Math.PI / 48) : radius;
    return { x: a.x + r * Math.cos(angle), y: a.y + r * Math.sin(angle) };
  });
  return { path, degrees: Math.abs(sweep) * 180 / Math.PI };
}

// Clip against the label rectangle, including the stroke and arrowhead.
// Both endpoints can be outside while the shaft passes through the text.
function obscures(p: Point, width: number, m: Mark, height = labelHeight) {
  const { kind, a, b } = m;
  const dx = Math.abs(p.x - a.x), dy = Math.abs(p.y - a.y);
  if (kind === "text") return false;
  if (kind === "point") return dx < width + 12 && dy < height + 12;
  if (kind === "circle") {
    const r = distance(a, b);
    return Math.hypot(Math.max(0, dx - width), Math.max(0, dy - height)) <= r + 3 &&
      Math.hypot(dx + width, dy + height) >= r - 3;
  }
  if (kind === "angle") {
    return arc(m).path.some(q => Math.abs(q.x - p.x) < width + 5 && Math.abs(q.y - p.y) < height + 5);
  }
  // Only the last 19 units of an arrow need room for the tip.
  const tip = kind === "arrow" && Math.abs(p.x - b.x) < width + 23 && Math.abs(p.y - b.y) < height + 23;
  const pad = tip ? 11 : kind === "arrow" ? 5 : kind === "measure" ? 9 : kind === "bar" ? 7 : 3;
  const x = Math.abs(b.x - a.x), y = Math.abs(b.y - a.y);
  return Math.abs(p.x - (a.x + b.x) / 2) <= x / 2 + width + pad &&
    Math.abs(p.y - (a.y + b.y) / 2) <= y / 2 + height + pad &&
    Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) <= (width + pad) * y + (height + pad) * x;
}

export function labelFits(label: string, at: Point, marks: Mark[], own?: Mark) {
  const width = halfWidth(label);
  // Authoring must also satisfy the existing sketch contract's minimum
  // margin, even for long, narrow names such as a row of lowercase i's.
  if (Math.min(at.x, 600 - at.x) < Math.max(width + 8, 5.5 * label.length) ||
      Math.min(at.y, 400 - at.y) < labelHeight + 8) return false;
  return marks.every(m => {
    if (m !== own && m.label && Math.abs(m.at.y - at.y) < 2 * labelHeight + 2 &&
        Math.abs(m.at.x - at.x) < halfWidth(m.label) + width + 2) return false;
    // Native measurement labels can interrupt their own line, never its ticks.
    if (m === own && m.kind === "measure") {
      return [m.a, m.b].every(p => Math.abs(p.x - at.x) > width + 10 || Math.abs(p.y - at.y) > labelHeight + 10);
    }
    return !obscures(at, width, m);
  });
}

export function legibleLabels(marks: Mark[]) {
  return marks.every(m => !m.label || labelFits(m.label, m.at, marks, m));
}

// Highlight a printed label without painting over an arrow, vertex or
// dimension. If the underline won't fit, leave the original sheet alone.
export function underline(target: Mark, marks: Mark[]) {
  const { at, label } = target;
  const width = Math.max(8, halfWidth(label) - 4);
  const y = at.y + 22;
  const p = (dx: number) => ({ x: at.x + dx, y });
  if (y > 395 || at.x - width < 5 || at.x + width > 595) return;
  // Leave the vertical rail intact. Crossing it with an underline would
  // introduce a false tick in the middle of the measured span.
  const split = target.kind === "measure" && target.a.x === at.x && target.b.x === at.x;
  const segments = split ? [[p(-width), p(-12)], [p(12), p(width)]] as const : [[p(-width), p(width)]] as const;
  for (const [a, b] of segments) {
    if (b.x - a.x < 6) return;
    const line = mark("line", a, b), center = { x: (a.x + b.x) / 2, y };
    for (const m of marks) {
      if (m.kind === "line" && distance(m.a, a) < 0.001 && distance(m.b, b) < 0.001) continue;
      if (obscures(center, (b.x - a.x) / 2, m, 2) || m.label && obscures(m.at, halfWidth(m.label), line)) return;
    }
  }
  return segments;
}

// An angle mark draws only the arc. Require visible sides from the vertex
// through its ends, whether the vertex is an endpoint or a crossing.
function drawnRay(marks: Mark[], vertex: Point, end: Point) {
  const length = distance(vertex, end);
  const x = (end.x - vertex.x) / length, y = (end.y - vertex.y) / length;
  const along = (p: Point) => (p.x - vertex.x) * x + (p.y - vertex.y) * y;
  const onAxis = (p: Point) => Math.abs((p.x - vertex.x) * y - (p.y - vertex.y) * x) <= 2;
  return marks.some(({ kind, a, b }) => ["line", "bar", "arrow", "dashed"].includes(kind) &&
    onAxis(a) && onAxis(b) && Math.min(along(a), along(b)) <= 3 && Math.max(along(a), along(b)) >= length - 2);
}

// A dimension either touches its endpoints or projects both of them
// onto a parallel rail. In an edit the caller supplies the two named
// points. Require exact witnesses then, even if another span is equal.
export function witnessedSpan({ a, b }: Mark, marks: Mark[], named?: [Point, Point]) {
  const length = distance(a, b), tolerance = named ? 0.001 : 2;
  const x = (b.x - a.x) / length, y = (b.y - a.y) / length;
  const normal = (p: Point, q: Point) => Math.abs((p.x - q.x) * x + (p.y - q.y) * y) <= tolerance;
  const close = (p: Point, q: Point) => distance(p, q) <= tolerance;
  const anchors = named ?? marks.flatMap(m => {
    if (m.kind === "point") return [m.a];
    if (m.kind === "circle") {
      const r = distance(m.a, m.b);
      return [m.a, ...[-r, r].map(d => ({ x: m.a.x + x * d, y: m.a.y + y * d }))];
    }
    if (m.kind === "line" && normal(m.a, m.b) && [m.a, m.b].some(p => close(p, a) || close(p, b))) return [];
    return ["line", "bar", "arrow"].includes(m.kind) ? [m.a, m.b] : [];
  });
  // Detached measures are valid as a standalone comparison of lengths.
  if (!anchors.length) return marks.every(m => m.kind === "measure" || m.kind === "text");
  function linked(tick: Point) {
    return anchors.filter(p => normal(tick, p) && (!named && close(p, tick) || marks.some(m => {
      if (m.kind !== "dashed" && (named || m.kind !== "line")) return false;
      const end = close(tick, m.a) ? m.b : close(tick, m.b) ? m.a : undefined;
      return end && normal(p, end) && distance(p, end) <= 14;
    })));
  }
  const start = linked(a), end = linked(b);
  return start.some(p => end.some(q => Math.hypot((q.x - p.x) - (b.x - a.x), (q.y - p.y) - (b.y - a.y)) <= tolerance));
}

// A single length scale and a separate force scale. Allow two drawing
// units for rounded endpoints. The possible scale intervals must share
// a common value across all measures, not just adjacent pairs.
function consistentScale(marks: Mark[]) {
  const schematic = marks.some(m => m.kind === "text" && /^not to scale[.]?$/iu.test(m.label));
  const lengths = { min: 0, max: Infinity }, forces = { ...lengths };
  let measured: boolean | undefined;
  for (const { kind, a, b, label } of marks) {
    if (!label || !["measure", "line", "bar", "arrow"].includes(kind)) continue;
    const length = dimensionValue(label);
    const force = kind === "arrow" ? /^(\d+(?:\.\d+)?)\s*(?:N|newtons?)$/iu.exec(diagramNumbers(label))?.[1] : undefined;
    if (!length && !force) continue;
    const scale = length ? lengths : forces;
    const magnitude = length?.size ?? Number(force);
    if (!magnitude || length && measured !== undefined && length.measured !== measured) return false;
    if (length) measured = length.measured;
    const pixels = distance(a, b);
    scale.min = Math.max(scale.min, (pixels - 2) / magnitude);
    scale.max = Math.min(scale.max, (pixels + 2) / magnitude);
    if (!schematic && scale.min > scale.max) return false;
  }
  return true;
}

// Enforce these checks only when authoring a new draft. Already-issued
// drawings, including sheets underneath ink, keep their original marks.
export function draftLayoutIssue(marks: Mark[]) {
  if (!legibleLabels(marks)) return "Separate the labels from each other, the page edges and all drawn marks.";
  if (!consistentScale(marks)) return "Use compatible positive dimensions. Match length ratios and force ratios or visibly label a schematic Not to scale.";
  const margin = (p: Point) => Math.min(p.x, 600 - p.x, p.y, 400 - p.y);
  const points = marks.filter(m => m.kind === "point");
  for (const m of marks) {
    const { kind, a, b, at, label } = m;
    const degreesLabel = /(\d+(?:\.\d+)?)\s*(?:°|degrees?\b)(?!\s*(?:C|F|Celsius|Fahrenheit)\b)/iu.exec(diagramNumbers(label));
    if (degreesLabel && kind !== "angle") return "Attach degree labels to their angle marks.";
    if (kind === "text") continue;
    if (kind === "measure" && !witnessedSpan(m, marks)) return "Connect both dimension ticks to the measured endpoints with perpendicular guides.";
    const inset = kind === "circle" ? distance(a, b) + 2 : kind === "arrow" || kind === "point" ? 11 :
      kind === "measure" ? 10 : kind === "bar" ? 6 : 2;
    if (margin(a) < inset || kind !== "circle" && margin(b) < inset) return "Keep strokes, points, ticks and arrowheads inside the page.";
    if (kind === "point" && (label && distance(at, a) > halfWidth(label) + 80 ||
        points.some(p => p !== m && (distance(a, p.a) < 24 || label &&
          (p.label === label || distance(at, p.a) <= distance(at, a)))))) {
      return "Separate points and put each distinct point label closest to its own point.";
    }
    if (label && (kind === "arrow" || kind === "measure")) {
      const gap = distanceToSegment(at, a, b);
      if (gap > halfWidth(label) + 70 || marks.some(other => other.kind === kind && gap > distanceToSegment(at, other.a, other.b) + 10)) {
        return "Position each dimension or arrow label beside its own mark.";
      }
    }
    if (kind === "arrow" && (/^up(?:wards?)?$/iu.test(label) && b.y >= a.y || /^down(?:wards?)?$/iu.test(label) && b.y <= a.y ||
        /^left(?:wards?)?$/iu.test(label) && b.x >= a.x || /^right(?:wards?)?$/iu.test(label) && b.x <= a.x)) {
      return "Make each arrow point in the labeled direction.";
    }
    if (kind !== "angle") continue;
    const { path, degrees } = arc(m);
    if (path.some(p => margin(p) < 2) || !drawnRay(marks, a, path[0]!) || !drawnRay(marks, a, path.at(-1)!)) {
      return "Draw both sides of each angle from its vertex past the arc.";
    }
    const expected = degreesLabel ? Number(degreesLabel[1]) : /\bright angle\b/iu.test(label) ? 90 : undefined;
    if (expected !== undefined && Math.abs(expected - degrees) > 0.5) return "The smaller angle between the rays must match its degree label.";
  }
}
