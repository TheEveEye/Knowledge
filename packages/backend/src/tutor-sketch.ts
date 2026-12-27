import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DomainError } from "./core.js";
import type { TutorBoard } from "./tutor-board.js";

// The renderer draws these marks on a fixed 600 × 400 page, origin at the
// top left. No markup, executable paths, screen coordinates or learner ink.
const kind = z.enum(["line", "bar", "arrow", "measure", "angle", "point", "circle", "dashed", "text"]);
type Point = { x: number; y: number };
type Mark = { kind: z.output<typeof kind>; a: Point; b: Point; c: Point; label: string; at: Point };
export type TutorSketch = { marks: Mark[] };

function invalid(message: string): never { throw new DomainError("INVALID_TUTOR_BOARD", message); }
const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const fits = ({ x, y }: Point, margin = 0) => x >= margin && x <= 600 - margin && y >= margin && y <= 400 - margin;
export const textArt = /[\u2500-\u257f]|[-_=|]{3,}|[.·]{5,}/u;

export function checkSketch({ marks }: TutorSketch) {
  if (!marks.length || marks.length > 32 || !marks.some(m => m.kind !== "text")) {
    invalid("Draw 1–32 marks including geometry.");
  }
  for (const { kind, a, b, c, at, label } of marks) {
    if (![a, b, c, at].every(p => fits(p))) invalid("Use coordinates on the 600 by 400 page.");
    if (!label.isWellFormed() || label.length > 40 || textArt.test(label) ||
        /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}<>\\]|https?:\/\//iu.test(label) ||
        label.trim() !== label || (kind === "text" && !label)) invalid("Use short, plain, single-line labels.");
    if (label && (!fits(at, 15) || Math.min(at.x, 600 - at.x) < 5.5 * label.length)) invalid("Keep labels away from the edge.");
    if (kind === "text" || kind === "point") continue;
    const distance = length(a, b);
    if (distance < (kind === "arrow" ? 22 : 6)) invalid("Give marks distinct endpoints and leave space for arrowheads.");
    if (kind === "circle" && !fits(a, distance)) invalid("Keep the full circle on the page.");
    if (kind === "angle" && (distance < 24 || length(a, c) < 24 ||
        Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < 0.001)) {
      invalid("Use two distinct, non-collinear rays at least 24 units long for an angle.");
    }
  }
}

function mark(kind: Mark["kind"], a: Point, b = a, label = "", at = a, c = b): Mark {
  return { kind, a, b, c, label, at };
}

// Use one list of coordinates per mark in generation. Expand only verified
// combinations to the concrete rendering contract. A diagram without a
// sketch retains its existing relational/flowchart semantics.
const coords = z.array(z.number());
export const sketchDraft = z.strictObject({
  kind: z.literal("sketch"), title: z.string().min(1).max(100), description: z.string().min(1).max(360),
  marks: z.array(z.strictObject({ kind, xy: coords.max(6), label: z.string().max(40), at: coords.max(2) })).min(1).max(32),
}).transform(({ title, description, marks }) => {
  if ([title, description, ...marks.map(m => m.label)].some(t => textArt.test(t) ||
      /[<>]|https?:\/\/|\b(?:tap|drag|click|swipe) (?:on |the )/iu.test(t))) {
    invalid("Use a plain description of the setup. Omit text art, gestures and links.");
  }
  const sketch = { marks: marks.map(({ kind, xy, label, at }) => {
    const n = kind === "text" ? 0 : kind === "point" ? 2 : kind === "angle" ? 6 : 4;
    if (xy.length !== n || at.length !== (label ? 2 : 0)) {
      invalid("Use the number of coordinates for this mark and exactly one label position for each nonempty label.");
    }
    const p = (i: number) => ({ x: xy[i]!, y: xy[i + 1]! });
    const pos = at.length ? { x: at[0]!, y: at[1]! } : undefined;
    const a = n ? p(0) : pos;
    if (!a) invalid("A text mark requires a label and its position.");
    return mark(kind, a, n >= 4 ? p(2) : undefined, label, pos, n === 6 ? p(4) : undefined);
  }) };
  checkSketch(sketch);
  return { kind: "diagram" as const, title, instructions: description, sketch, items: [{ label: title, detail: description }],
    points: [], edges: [], rows: [], columns: [], axes: null, plot: null, showSlopes: false };
});

export const sketchInstructions = [
  "For physical or spatial relationships choose sketch, never a sequence of labels or text art. Draw the actual arrangement, not a solution. Description is concise alternative text. No taps, pointer, gestures or editing commands.",
  "Page 600×400, origin top left, y down. xy = [x1,y1,x2,y2] for line, bar, arrow (tail to head), dashed guide, measure (two ticks), circle (center then rim). Angle xy=[vx,vy,x1,y1,x2,y2] draws the smaller arc between rays from the vertex, draw its sides separately. Point xy=[x,y]. Text xy=[].",
  "Attach arrows to exact points. A dimension parallels its object with witness lines to both ends. Give every label a centered at=[x,y] clear of other marks, allowing 24-high text, about 14 units per letter. Otherwise label is empty and at=[]. Keep short labels upright, all marks within the page.",
  "Use reference figures only if they match this specific question. Page regions in thousandths locate the source, not points to draw. Preserve the current spoken values over any source example. Omit uncertain content, hints and answers.",
].join("\n");

type Lever = { force: string; weight: boolean; distance: string; degrees: number; labelled: boolean; left: boolean };

// Measure along the position vector, never along the entire bar or an
// inferred moment arm. The force begins at the exact end of that vector.
// A dashed parallel to the weight places the given angle at the pivot.
function drawLever({ force, weight, distance, degrees, labelled, left }: Lever, id: string): TutorBoard {
  const rad = degrees * Math.PI / 180;
  const dx = Math.sin(rad), dy = Math.cos(rad);
  const reach = 194 + 115 * (1 - Math.abs(dy));
  const x = (520 - reach * dx) / 2, y = (310 - reach * dy) / 2;
  const p = (x: number, y: number): Point => ({ x: Math.round((left ? 600 - x : x) * 100) / 100, y: Math.round(y * 100) / 100 });
  const along = (r: number, offset = 0) => p(x + r * dx + offset * dy, y + r * dy - offset * dx);
  const pivot = along(0), load = along(reach);
  const fx = x + reach * dx, fy = y + reach * dy;
  // Labels stay upright even on a steep bar. Project their half-width
  // and half-height onto its normal so they clear the dimension ticks.
  const gap = 16 + 7.5 * distance.length * Math.abs(dy) + 15 * dx;
  const marks = [
    mark("bar", pivot, load),
    mark("point", pivot, pivot, "Pivot", p(x - 60, y + 23)),
    mark("dashed", along(0, 9), along(0, 54)),
    mark("dashed", along(reach, 9), along(reach, 54)),
    mark("measure", along(0, 54), along(reach, 54), distance, along(reach / 2, 54 + gap)),
    mark("arrow", load, p(fx, fy + 104), force, p(fx + 30 + 7 * force.length, fy + 52)),
    mark("point", load),
  ];
  const items = [
    { label: "Pivot", detail: degrees === 0 || degrees === 180 ?
      "The marked point is directly " + (degrees ? "above" : "below") + " the pivot." :
      "From the pivot, the segment runs " + (left ? "left" : "right") + (degrees === 90 ? " horizontally." : degrees < 90 ? " and down." : " and up.") },
    { label: weight ? "Weight" : "Force", detail: force + " vertically down from the marked point." },
    { label: "Distance", detail: distance + " from the pivot to the marked point." },
  ];
  if (labelled && degrees > 0 && degrees < 180) {
    const reference = p(x, y + (degrees < 60 ? 155 : 110));
    const radius = Math.max(75, 38 / Math.sin(rad / 2));
    const at = degrees < 30 ? p(x - 64, y + 99) : p(x + radius * Math.sin(rad / 2), y + radius * Math.cos(rad / 2));
    marks.push(mark("dashed", pivot, reference));
    if (degrees < 30) marks.push(mark("line", p(x - 25, y + 99), p(x + 80 * Math.sin(rad / 2), y + 80 * Math.cos(rad / 2))));
    marks.push(mark("angle", pivot, load, degrees + "°", at, reference));
    items.push({ label: "Angle", detail: degrees + "° between the position vector and the downward force." });
  }
  const sketch = { marks };
  checkSketch(sketch);
  return { id, kind: "diagram", title: weight ? "Pivot and weight" : "Pivot and force", instructions: items.map(i => i.detail).join(" "),
    items, sketch, points: [], edges: [], rows: [], columns: [], axes: null, plot: null, showSlopes: false };
}

const numerals = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function spokenNumbers(text: string) {
  return text.replace(/\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (?:one|two|three|four|five|six|seven|eight|nine))?\b/gu, words => {
    const [high, low] = words.split(" ");
    return String((tens.indexOf(high!) + 2) * 10 + (low ? numerals.indexOf(low) : 0));
  }).replace(/\b[a-z]+\b/gu, word => numerals.includes(word) ? String(numerals.indexOf(word)) : word);
}

// An inclination to the horizontal and the angle to gravity are different
// givens, even on the same diagram.
function angleToWeight(task: string) {
  const terms = task
    .replace(/\b(?:the |its )?(?:bar[’']s )?(?:position (?:vector|direction)|radius vector|bar|beam|rod)\b/gu, "radius")
    .replace(/\b(?:the |its )?(?:downward )?(?:force|weight)\b|\b(?:the )?downward vertical\b/gu, "gravity");
  return /(?:degrees?|°) (?:angle )?(?:to|with|from|relative to) (?:radius|gravity)\b/u.test(terms) ||
    /(?:degrees?|°) (?:angle )?between (?:radius and gravity|gravity and radius)\b/u.test(terms) ||
    /\bangle between (?:radius and gravity|gravity and radius) (?:is |of |measures |=[ ]?)?\d/u.test(terms);
}

// Only one fully specified case is eligible. A claimed torque (N·m) is
// not the force or the distance. Never infer a centre of mass, let a
// radius stand in for perpendicular distance, or silently pick an angle.
export function leverSketch(text: string, id: string = randomUUID()): TutorBoard | undefined {
  if (text.length > 2000 || /[¹²³⁰⁴-⁹]/u.test(text)) return;
  const task = spokenNumbers(text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ")
    .split(/\b(?:now (?:take|use|consider)|change one (?:thing|fact)|new case|this time)\b/gu).at(-1)!
    .replace(/(?<=[a-z\d])[‐‑-](?=[a-z])/gu, " ").replace(/(?<=\d) °/gu, "°"))
    .replace(/(?<=[\d ])(?:newtons?|n)\s*(?:[·⋅*×-]|\s)\s*(?:(?:centi|milli)?met(?:er|re)s?|[cm]?m)\b/gu, "torque");
  const weight = /\b(?:weight|weighs?|gravity)\b/u.test(task);
  if (!(weight || /\bdownwards?\b/u.test(task)) ||
      !/\b(?:pivot|fulcrum|hinge)\b/u.test(task) ||
      /\b(?:upwards?|moments? arm|lever arm|perpendicular distance|springs?|tension|friction|counterweight|clockwise|anticlockwise|counterclockwise|midpoint|cent(?:er|re) of mass|not|instead of)\b/u.test(task) ||
      /\b(?:minus|negative|hundred|thousand|half|quarter)\b|\d\s*(?:[,+/⁄×*^x÷]|point|to|and|\s)\s*\d|[−-]\s*\d/u.test(task) ||
      /\d\s*(?:[km]n|kg|kilograms?|lb|pounds?|grams?)\b/u.test(task)) return;
  const measures = [...task.matchAll(/(?<![\p{L}\d.,+-])(\d+(?:\.\d+)?)\s*(newtons?|n|(?:centi|milli)?met(?:er|re)s?|[cm]?m|degrees?|°)(?![\p{L}\d/])/gu)];
  if (measures.some(m => m[1]!.length > 8)) return;
  const weights = measures.filter(m => m[2]!.startsWith("n"));
  const lengths = measures.filter(m => m[2]!.includes("m"));
  const angles = measures.filter(m => /^(?:°|degree)/u.test(m[2]!));
  if (weights.length !== 1 || lengths.length !== 1 || angles.length > 1) return;
  const force = weights[0]![1]!, distance = lengths[0]![1]!, unit = lengths[0]![2]!;
  const relation = task.slice(lengths[0]!.index + lengths[0]![0].length).trimStart();
  if (!(Number(force) > 0) || !(Number(distance) > 0) ||
      !/^(?:(?:away |out |right |left |horizontally )?from|above|below|(?:to )?the (?:left|right) of) (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.test(relation)) return;
  const horizontal = /^(?:horizontally|(?:to )?the (?:left|right) of)\b/u.test(relation) ||
    /\b(?:horizontal (?:bar|rod|beam|lever)|(?:bar|rod|beam|lever) (?:is |extends |lies |runs |remains )?horizontal(?:ly)?)\b/u.test(task);
  const vertical = /^(?:above|below)\b/u.test(relation) ||
    /\b(?:vertical (?:bar|rod|beam|lever)|(?:bar|rod|beam|lever) (?:is |extends |hangs? |stands? )?vertical(?:ly)?)\b/u.test(task);
  const end = /\b(?:pivot(?:ed|s)?|hinged?|fulcrum) (?:is )?(?:at|on) (?:the |its )?(right|left|top|bottom|upper|lower)\b/u.exec(task)?.[1];
  const up = end === "bottom" || end === "lower" || /\babove (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.test(task);
  const down = end === "top" || end === "upper" || /\bbelow (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.test(task);
  const left = end === "right" || /\b(?:left (?:of|from)|extends (?:to the )?left)\b/u.test(task);
  const right = end === "left" || /\b(?:right (?:of|from)|extends (?:to the )?right)\b/u.test(task);
  const angle = angles[0];
  const degrees = angle ? Number(angle[1]) : horizontal ? 90 : vertical ? (up ? 180 : 0) : NaN;
  if (!(degrees >= 0 && degrees <= 180) || degrees % 180 !== 0 && (degrees < 0.01 || degrees > 179.99) ||
      horizontal && degrees !== 90 || vertical && degrees % 180 !== 0 ||
      up && degrees <= 90 || down && degrees >= 90 || left && right ||
      !angle && /\b(?:angle|inclined|slanted)\b/u.test(task)) return;
  if (angle && !angleToWeight(task)) return;
  const metres = unit.startsWith("c") ? "cm" : unit === "mm" || unit.startsWith("milli") ? "mm" : "m";
  return drawLever({ force: force + " N", weight, distance: distance + " " + metres, degrees, left, labelled: !!angle }, id);
}
