import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DomainError } from "./core.js";
import type { TutorBoard } from "./tutor-board.js";
import { beamLoads, quantities, unit, type Beam } from "./tutor-beam.js";
import { balanceSetup, type Balance } from "./tutor-statics.js";
import { diagramNumbers, inexactMeasure } from "./tutor-sketch-values.js";
import { draftLayoutIssue, halfWidth, labelFits, mark } from "./tutor-sketch-layout.js";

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
  const issue = draftLayoutIssue(sketch.marks);
  if (issue) invalid(issue);
  return { kind: "diagram" as const, title, instructions: description, sketch, items: [{ label: title, detail: description }],
    points: [], edges: [], rows: [], columns: [], axes: null, plot: null, showSlopes: false };
});

export const sketchInstructions = [
  "For physical or spatial relationships choose sketch, never a sequence of labels or text art. Draw the actual arrangement, not a solution. Description is concise alternative text. No taps, pointer, gestures or editing commands.",
  "Page 600×400, origin top left, y down. xy = [x1,y1,x2,y2] for line, bar, arrow (tail to head), dashed guide, measure (two ticks), circle (center then rim). Angle xy=[vx,vy,x1,y1,x2,y2] draws the smaller arc between rays from the vertex, draw its sides separately. Point xy=[x,y]. Text xy=[].",
  "Attach arrows to exact points. A dimension parallels its object with witness lines to both ends. Center each short label at=[x,y] near its own mark, leaving a clear box 40 high and about 18 per letter. Otherwise label is empty and at=[]. Leave a 12 unit margin for strokes and arrowheads. Match degree labels to the actual rays.",
  "Attach degree labels to angle marks. Give all dimensions one scale and all force magnitudes their own scale. If ratios would not fit legibly, identify a schematic with a visible Not to scale text mark.",
  "Do not choose a side or orientation that determines a requested sign or direction. For a known line through a pivot with no application point, show only the dashed line, pivot and a centered direction arrow if its direction is given.",
  "Use reference figures only if they match this specific question. Page regions in thousandths locate the source, not points to draw. Preserve the current spoken values over any source example. Omit uncertain content, hints and answers.",
].join("\n");

export function diagram(id: string, title: string, marks: Mark[], items: TutorBoard["items"]): TutorBoard {
  const sketch = { marks };
  checkSketch(sketch);
  return { id, kind: "diagram", title, instructions: items.map(i => i.detail).filter(Boolean).join(" "),
    items, sketch, points: [], edges: [], rows: [], columns: [], axes: null, plot: null, showSlopes: false };
}

type Direction = "down" | "up" | "left" | "right";

// When only the line is given, a force attached to a chosen point would
// invent a position vector. Center a direction glyph across the pivot and
// mark no other point, body, dimension or angle.
function throughPivot(id: string, direction: Direction, weight: boolean, force?: string) {
  const vertical = direction === "up" || direction === "down";
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const along = (d: number): Point => vertical ? { x: 300, y: 200 + sign * d } : { x: 300 + sign * d, y: 200 };
  const pivot = along(0), extent = vertical ? 160 : 235;
  const name = weight ? "Weight" : "Force";
  return diagram(id, "Line of action", [
    mark("dashed", along(-extent), along(extent), "Line of action",
      vertical ? { x: 181, y: 200 - sign * 118 } : { x: 300 - sign * 145, y: 152 }),
    mark("arrow", along(-60), along(60), force ?? name + " direction",
      vertical ? { x: 438, y: 200 + sign * 60 } : { x: 300 + sign * 145, y: 152 }),
    mark("point", pivot, pivot, "Pivot", vertical ? { x: 238, y: 200 } : { x: 300, y: 246 }),
  ], [
    { label: "Pivot", detail: "The dashed line of action passes through the pivot." },
    { label: name, detail: "The " + name.toLowerCase() + (force ? " of " + force : "") + " acts " +
      (vertical ? "vertically " + direction : "horizontally to the " + direction) + "." },
  ]);
}

// Only the span between the application points is shown. Known
// distances share a scale. Known forces share a separate scale. If an
// arrow would be unreadable, omit the figure instead of distorting it.
function drawBeam({ left, right }: Beam, id: string) {
  const known = !!left.force && !!right.force;
  const sameDirection = left.direction === right.direction;
  const y = known && sameDirection ? 200 - 52 * left.direction : 200;
  const start = { x: 84, y }, end = { x: 516, y };
  const ratio = left.metres && right.metres ? left.metres / (left.metres + right.metres) : undefined;
  const pivot = { x: start.x + (end.x - start.x) * (ratio ?? 0.5), y };
  const maxLength = sameDirection ? 186 : 134;
  const peak = Math.max(Number(left.force ?? 0), Number(right.force ?? 0));
  const arrowLength = (force?: string) => known ? maxLength * Number(force) / peak : 92;
  const longer = pivot.x >= 300 ? left : right;
  const centered = sameDirection && (Math.min(pivot.x - start.x, end.x - pivot.x) >= 116 ||
    Math.min(arrowLength(left.force), arrowLength(right.force)) >= 46);
  const label = { x: pivot.x + (centered ? 0 : longer === left ? -62 : 62), y: y + 42 * longer.direction };
  const marks = [mark("bar", start, end), mark("point", pivot, pivot, "Pivot", label)];
  const items = [{ label: "Beam", detail: "The pivot is between the marked points on a horizontal beam." }];
  for (const load of [left, right]) {
    const p = load === left ? start : end;
    const { direction, distance, force } = load;
    const span = Math.abs(p.x - pivot.x);
    const arrow = arrowLength(force);
    if (span < 16 + 14 * distance.length || arrow < 32) return;
    const rail = y - 62 * direction;
    const a = { x: p.x, y: rail }, b = { x: pivot.x, y: rail };
    marks.push(mark("dashed", { x: p.x, y: y - 10 * direction }, a));
    if (!sameDirection || load === left) marks.push(mark("dashed", { x: pivot.x, y: y - 10 * direction }, b));
    marks.push(mark("measure", a, b, distance, { x: (a.x + b.x) / 2, y: rail - 30 * direction }));
    marks.push(mark("arrow", p, { x: p.x, y: y + arrow * direction }, (force ?? "?") + " N",
      { x: p.x, y: y + (arrow + 32) * direction }), mark("point", p));
    items.push({ label: load === left ? "Left" : "Right", detail: (force ? force + " N" : "An unknown force") +
      " acts " + (direction > 0 ? "down" : "up") + " at " + distance + " to the " + load.side + " of the pivot." });
  }
  if (ratio === undefined) {
    marks.push(mark("text", { x: 300, y: 306 }, undefined, "Not to scale"));
    items.push({ label: "Distance", detail: "The unknown distance is marked r. The beam is not to scale." });
  } else if (!known) {
    const note = "Arrows show direction only";
    marks.push(mark("text", { x: 300, y: 370 }, undefined, note));
    items.push({ label: "Arrows", detail: note + "." });
  }
  return diagram(id, "Forces on a beam", marks, items);
}

// In a tension problem the given weight torque does not tell us the
// weight or its point of application. Show the torque as a given, and
// draw the rope from its actual attachment, never a fictitious load.
function drawRope({ force, distance, degrees, torque }: Balance, id: string) {
  const rad = (degrees ?? 54) * Math.PI / 180;
  const p = (x: number, y: number) => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  const pivot = p(94, 255), hook = p(319, 255), guide = p(525, 255);
  const end = p(hook.x + 185 * Math.cos(rad), hook.y - 185 * Math.sin(rad));
  const radius = degrees === 90 ? 76 : 146;
  const arcAt = degrees !== undefined && degrees < 23
    ? p(548, 220) : p(hook.x + radius * Math.cos(rad / 2), hook.y - radius * Math.sin(rad / 2));
  const angle = degrees === undefined ? "θ" : degrees + "°";
  const marks = [
    mark("bar", pivot, hook), mark("point", pivot, pivot, "Pivot", p(94, 219)),
    mark("dashed", guide, hook), mark("arrow", hook, end, force, p(end.x, end.y - 34)),
    mark("point", hook), mark("angle", hook, guide, angle, arcAt, end),
    mark("dashed", p(94, 265), p(94, 309)), mark("dashed", p(319, 265), p(319, 309)),
    mark("measure", p(94, 309), p(319, 309), distance, p(206, 340)),
    mark("text", p(151, 54), undefined, "Torque " + torque),
    mark("text", p(489, 356), undefined, "Not to scale"),
  ];
  // Long fractional degrees can cover the rope or run off the page.
  // Try the same bisector first, then use a leader outside the wedge.
  const arc = marks.find(m => m.kind === "angle")!;
  if (halfWidth(angle) >= 34 && !labelFits(angle, arc.at, marks, arc)) {
    const inner = [160, 180, 200, 215].map(r => p(hook.x + r * Math.cos(rad / 2), hook.y - r * Math.sin(rad / 2)))
      .find(at => labelFits(angle, at, marks, arc));
    arc.at = inner ?? p(490, 298);
    if (!inner) marks.push(mark("line", p(475, 273), p(hook.x + 105 * Math.cos(rad / 2), hook.y - 105 * Math.sin(rad / 2))));
  }
  return diagram(id, "Angled support", marks, [
    { label: "Balance", detail: "Given torque " + torque + ". Schematic only, not to scale." },
    { label: "Attachment", detail: distance + " along the bar from the pivot." },
    { label: "Rope", detail: "Tension " + force + " acts along the rope at " + angle + " to the bar." },
  ]);
}

type Lever = { force: string; weight: boolean; distance: string; degrees: number; labelled: boolean; side: "left" | "right" | undefined;
  inverse?: Balance };

// Measure along the position vector, never along the entire bar or an
// inferred moment arm. The force begins at the exact end of that vector.
// A dashed parallel to the weight places the given angle at the pivot.
function drawLever({ force, weight, distance, degrees, labelled, side, inverse }: Lever, id: string): TutorBoard {
  const rad = degrees * Math.PI / 180;
  const dx = Math.sin(rad), dy = Math.cos(rad);
  const reach = 194 + 115 * (1 - Math.abs(dy));
  const x = (520 - reach * dx) / 2, y = (310 - reach * dy) / 2;
  const p = (x: number, y: number): Point => ({ x: Math.round((side === "left" ? 600 - x : x) * 100) / 100, y: Math.round(y * 100) / 100 });
  const along = (r: number, offset = 0) => p(x + r * dx + offset * dy, y + r * dy - offset * dx);
  const pivot = along(0), load = along(reach);
  const fx = x + reach * dx, fy = y + reach * dy;
  // Labels stay upright even on a steep bar. Project their half-width
  // and half-height onto its normal so they clear the dimension ticks.
  const gap = 16 + 7.5 * distance.length * Math.abs(dy) + 15 * dx;
  const labelAt = (fraction: number) => along(reach * fraction, 54 + gap);
  // Leave the intersection of the force line and the horizontal through
  // the pivot clear. A later perpendicular must not move existing ink.
  const positions = [0.5, 0.58, 0.66, 0.74, 0.82, 0.86, 0.42, 0.34, 0.26, 0.18, 0.96]
    .map(labelAt).filter(at => fits(at, 22) &&
      (Math.abs(at.x - load.x) >= 20 + 7 * distance.length || Math.abs(at.y - pivot.y) >= 34));
  const measureLabel = positions.find(at => Math.abs(at.x - load.x) >= 10 + 6 * distance.length &&
    Math.abs(at.y - pivot.y) >= 22) ?? positions[0] ?? labelAt(0.5);
  const marks = [
    mark("bar", pivot, load),
    mark("point", pivot, pivot, "Pivot", p(x - 60, y + 23)),
    mark("dashed", along(0, 9), along(0, 54)),
    mark("dashed", along(reach, 9), along(reach, 54)),
    mark("measure", along(0, 54), along(reach, 54), distance, measureLabel),
    mark("arrow", load, p(fx, fy + 104), force, p(fx + 30 + 7 * force.length, fy + 52)),
    mark("point", load),
  ];
  const items = [
    { label: "Pivot", detail: degrees === 0 || degrees === 180 ? "The pivot and marked point are vertically aligned." :
      "From the pivot, the segment runs " + (degrees === 90 ? "horizontally" : degrees < 90 ? "down" : "up") +
      (side ? " to the " + side : "") + "." },
    { label: weight ? "Weight" : "Force", detail: force + " vertically down from the marked point." },
    { label: "Distance", detail: distance + " from the pivot to the marked point." },
  ];
  const angle = inverse && inverse.degrees === undefined ? "θ" : degrees + "°";
  if (inverse) {
    marks.push(mark("text", p(114, 364), undefined, "Torque " + inverse.torque),
      mark("text", p(494, 366), undefined, "Not to scale"));
    items.push({ label: "Given torque", detail: inverse.torque + ". Schematic only, not to scale." });
  }
  if (labelled && degrees > 0 && degrees < 180) {
    const reference = p(x, y + (degrees < 60 ? 155 : 110));
    const radius = Math.max(75, 38 / Math.sin(rad / 2));
    const bisect = (r: number) => p(x + r * Math.sin(rad / 2), y + r * Math.cos(rad / 2));
    marks.push(mark("dashed", pivot, reference));
    const width = halfWidth(angle);
    const arc = mark("angle", pivot, load, angle, pivot, reference);
    // Keep the original geometry. A wide label may need more room on
    // the bisector, or the same leader used for a narrow angle.
    const inner = degrees < 30 ? undefined : width < 34 ? bisect(radius) :
      [radius, 100, 120, 140, 155].filter(r => r >= radius).map(bisect)
        .find(at => labelFits(angle, at, [...marks, arc], arc));
    const outside = Math.max(width + 8, x - Math.max(64, width + 30));
    if (!inner) marks.push(mark("line", p(Math.max(x - 25, outside + width + 5), y + 99), bisect(80)));
    arc.at = inner ?? p(outside, y + 99);
    marks.push(arc);
  } else if (labelled) {
    marks.push(mark("text", degrees ? p(x + 65, y - 97) : p(x - 65, y + 97), undefined, degrees + "°"));
  }
  if (labelled) items.push({ label: "Angle", detail: angle + " between the position vector and the downward force." });
  return diagram(id, weight ? "Pivot and weight" : "Pivot and force", marks, items);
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

const freshCase = /\b(?:now (?:take|use|consider)|change one (?:thing|fact)|new case|this time)\b/u;
// This construction supports only m, cm and mm. Reject other symbols
// before folding case, in particular nm (nanometres) versus Nm (torque).
function incompatibleBeamUnit(text: string) {
  return /\d(?:\s*|[‐‑-])(?:[cmknCMKN]?M|[MCKn]m|n\s*[·⋅*×.-]?\s*m|[Nn]\s*[·⋅*×.-]?\s*M)\b/u.test(diagramNumbers(text.normalize("NFKC")));
}

function caseText(text: string) {
  // A claimed torque (N·m) is neither the force nor the distance.
  return diagramNumbers(text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ")
    .split(freshCase).at(-1)!.trim()
    .replace(/^(?:(?:now|next|then|so|okay)[, ]+)*(?:try |let['’]s )?revers(?:e|ing) (?:it|this|the problem)[:., ]+/u, "")
    .replace(/(?<=[a-z\d])[‐‑-](?=[a-z])/gu, " ").replace(/(?<=\d) °/gu, "°")
    .replace(/\bright through\b/gu, "through"))
    .replace(/(?<=[\d ])(?:nm|(?:newtons?|n)\s*(?:[·⋅*×.-]|\s)\s*(?:met(?:er|re)s?|m))\b/gu, " torque")
    .replace(/(?<=[\d ])(?:newtons?|n)\s*(?:[·⋅*×-]|\s)\s*(?:(?:centi|milli)met(?:er|re)s?|[cm]m)\b/gu, " scaled torque")
    .replace(/\s+/gu, " ");
}

// Do not take the last digit of a range, an unsupported fraction or a
// malformed decimal, or silently turn a bound into an exact distance.
function uncertainMeasurements(task: string) {
  return inexactMeasure.test(task) || /[+−–—£€$¥-]\s*\d|\b(?<!a |the |this |that )point \d|\b(?:maybe|possibly|estimated)\b/u.test(task) ||
    /\d\s*(?:n|newtons?) (?:s|seconds?)\b/u.test(task) ||
    /\d\s*(?:[cm]?m|n|(?:centi|milli)?met(?:er|re)s?|newtons?) (?:per|squared|cubed)\b/u.test(task);
}

// Only an explicit single change to a known support can reuse earlier
// givens. Keep the new distance on the page, never the old one.
export function movedAttachment(previous: string, setup: string, question: string) {
  if (!/\bsame (?:bar|beam|rod)(?: and|, same) angle\b/iu.test(setup) ||
      !/\btension\b/iu.test(question) || /[\d°]|\b(?:new|different|if|instead|another|now)\b/u.test(caseText(question)) ||
      changedCase(question.toLowerCase()) || /[¹²³⁰⁴-⁹^~≈±≤≥<>]/u.test(previous + setup)) return;
  if ([previous, setup, question].some(incompatibleBeamUnit)) return;
  const original = caseText(previous);
  if (uncertainMeasurements(original) || changedCase(original)) return;
  const prior = balanceSetup(original, "");
  const next = caseText(setup);
  const span = /\b(?:rope|cable|cord) (?:attaches|acts|is attached|is fixed) (?:at )?(?:a distance of )?(?:exactly )?(\d+(?:\.\d+)?)\s*(m|cm|mm|(?:centi|milli)?met(?:re|er)s?) from (?:the |a )?pivot(?: instead)?[.!]?$/u.exec(next);
  if (!span || span[1]!.length > 7 || !(Number(span[1]) > 0) || /\d|°|\b(?:not|weight|torque|other|second|left|right|above|below|maybe|if|either|or)\b/u.test(next.slice(0, span.index)) ||
      prior?.kind !== "rope" || prior.force !== "T" || prior.degrees === undefined) return;
  const distance = span[1] + " " + unit(span[2]!);
  return "Torque " + prior.torque + ". A rope acts " + distance + " from the pivot at " + prior.degrees + "° to the bar.";
}

function changedCase(text: string) {
  return /\b(?:what if|were|instead|rather than|suppose now|different|before and after)\b/u.test(text) ||
    /\b(?:chang(?:e[sd]?|ing)|mov(?:e[sd]?|ing)|shift(?:s|ed|ing)?|revers(?:e[sd]?|ing)|tilt(?:s|ed|ing)?|doubl(?:e[sd]?|ing)|halv(?:e[sd]?|ing)|swap|replace|switch|add(?:s|ed|ing)?|remove[sd]?)\b/u.test(text);
}

function multipleLoads(text: string) {
  return /\b(?:another|additional|(?:other|opposite) (?:side|end)|both|each|either|neither|second|extra|compare)\b/u.test(text) ||
    /\b(?:weights|forces|loads|masses|2 pivots|couple|counterweight|springs?|tension|friction|net torque|plus)\b/u.test(text) ||
    /\b(?:pull(?:s|ed|ing)|push(?:es|ed|ing)|a pair of|own weight|weight of the (?:bar|rod|beam)|as well|also (?:has|acts|exerts|carries|hangs|weighs)|(?:other|opposing|further) (?:load|force|weight|mass))\b/u.test(text) ||
    (text.match(/\b(?:(?:a|an|1) (?:\d+(?:\.\d+)?\s*(?:n|newtons?) )?|\d+(?:\.\d+)?\s*(?:n|newtons?) )(?:[a-z]+ )?(?:weight|force|load|mass)\b/gu)?.length ?? 0) > 1;
}

// Require the stated line itself to go through the pivot. A bar passing
// through the pivot, or a question about whether the force does, is not
// evidence for this geometry.
function onPivot(givens: string) {
  const line = givens.replace(/\b(?:a|an|the|this|its|now|directly|exactly|straight|horizontally|vertically|(?:down|up|left|right)(?:wards?)?)\b|\d+(?:\.\d+)?\s*(?:n|newtons?)\b/gu, "")
    .replace(/\s+/gu, " ");
  return /\b(?:line of action(?: of (?:force|weight|gravity))?|along line|weight|force|gravity) (?:(?:that|which) )?(?:(?:acts?|passes|runs|goes|points|is directed|passing|running) )?through (?:pivot|hinge|fulcrum)\b/u.test(line);
}

function actionDirection(givens: string, weight: boolean) {
  if (/\b(?:diagonal(?:ly)?|oblique|inclined|sloping|slanted|angled)\b/u.test(givens)) return;
  const words = givens.replace(/\d+(?:\.\d+)?\s*(?:n|newtons?) /gu, "");
  const explicit = /\b(?:force|weight|gravity|line of action) (?:(?:acts|points|is|directed|vertically|horizontally|straight|directly|to the) ){0,4}(up|down|left|right)(?:wards?)?\b/u.exec(words)?.[1] ??
    /\b(up|down|left|right)wards? force\b/u.exec(words)?.[1];
  const direction = weight ? "down" : explicit;
  if (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right") return;
  for (const m of words.matchAll(/\b(up|down|left|right)(?:wards?)?\b/gu)) if (m[1] !== direction) return;
  const vertical = direction === "down" || direction === "up";
  const alignment = words.replace(/\b(?:horizontal|vertical) (?:bar|rod|beam|lever)\b/gu, "");
  if (vertical ? /\bhorizontal(?:ly)?\b/u.test(alignment) : /\bvertical(?:ly)?\b/u.test(alignment)) return;
  return direction;
}

function sameMeasure(a: RegExpMatchArray, b: RegExpMatchArray) {
  return Number(a[1]) === Number(b[1]) && unit(a[2]!) === unit(b[2]!);
}

// The optional follow-up can veto a picture, never supply new givens.
// In particular, a convenient mirror image for a magnitude exercise
// becomes misleading when the learner is asked for a sign or direction.
export function leverSketch(text: string, id: string = randomUUID(), question = ""): TutorBoard | undefined {
  if (text.length > 2000 || question.length > 2000 || !/\b(?:hinge|pivot|fulcrum)\b/iu.test(text) ||
      /[¹²³⁰⁴-⁹^~≈±≤≥<>]/u.test(text)) return;
  if (incompatibleBeamUnit(text) || incompatibleBeamUnit(question)) return;
  const task = caseText(text).replace(/^(?:can|could|would) you (?:please )?(?:draw|sketch|show) /u, "");
  const followup = caseText(question);
  if (uncertainMeasurements(task)) return;
  if (followup !== task && freshCase.test(question.toLowerCase())) return;
  if (!changedCase(task) && !changedCase(followup)) {
    const balance = balanceSetup(task, followup);
    if (balance) return balance.kind === "rope" ? drawRope(balance, id) :
      drawLever({ ...balance, degrees: balance.degrees ?? 54, weight: true, labelled: true, side: undefined, inverse: balance }, id);
  }
  const givens = task.split(/\b(?:what|which|how|where|who|why|does|would|could|should|will|is it|determine|find|calculate|explain|claims?|says?|guesses?|suggests?)\b|(?:^|[.?!;,] )(?:is|are|has|did|can|do) /u, 1)[0]!;
  const prompt = task.slice(givens.length).trim();
  const ask = prompt + " " + (task.includes(followup) ? "" : followup.replace(givens, ""));
  if (/\b(?:if|suppose|now (?:vertical|horizontal|up|down)|up or down|down or up)\b|[+−-]\s*\d/u.test(ask) ||
      /\b(?:(?:which|what) (?:way|direction) (?:is|does)|direction of) (?:the |this )?(?:force|weight|gravity)\b/u.test(ask) ||
      onPivot(ask)) return;
  const context = givens + " " + ask;
  if (changedCase(context)) return;
  if (!/\b(?:pivot|fulcrum|hinge)\b/u.test(givens) ||
      /\b(?:not|never|unless|except|or|almost|nearly|may|might|could|possibly|probably|imagined|isn['’]t|doesn['’]t)\b/u.test(givens) ||
      /\b(?:minus|hundred|thousand|half|quarter|negative \d)|\d\s*(?:[,+/⁄×*^x÷]|point|to|and|\s)\s*\d|[−-]\s*\d/u.test(task) ||
      /\d\s*(?:[km]n|kg|kilograms?|lb|pounds?|grams?|km|ft|feet|foot|inches?|yards?)\b/u.test(context)) return;
  // An exercise can place the second load in its own question ("What
  // weight at ...?"). A later guard-only caption cannot add that load.
  const asksLoad = /^(?:what|which) (?:(?:downward|upward) )?(?:weight|force)\b/u.test(prompt) &&
    quantities(prompt).some(m => m[2]!.includes("m"));
  const asksDistance = /^(?:how far|(?:what|which) distance) (?:to )?(?:the )?(?:left|right) of\b/u.test(prompt) &&
    quantities(prompt).some(m => unit(m[2]!) === "N");
  const loadQuestion = prompt.replace(/\bbalances? the (?:bar|beam|rod|lever|plank|seesaw)(?=[?!. ]*$)/u, "balance it");
  const setup = asksLoad || asksDistance ? givens + ". " + loadQuestion : givens;
  const measures = quantities(setup);
  // Every number in the setup must belong to a supported quantity or
  // an explicit count. Never take just the final term of an expression.
  const counted = setup.replace(/\b(?:1|2) (?:vertical )?(?:(?:upward|downward) )?(?:forces?|weights?)\b/gu, "");
  if ((counted.match(/\d+(?:\.\d+)?/gu)?.length ?? 0) !== measures.length) return;
  if (quantities(ask).some(m => !measures.some(n => sameMeasure(m, n)))) return;
  if (measures.some(m => m[1]!.length > 8)) return;
  const weights = measures.filter(m => m[2]!.startsWith("n"));
  const lengths = measures.filter(m => m[2]!.includes("m"));
  const angles = measures.filter(m => /^(?:°|degree)/u.test(m[2]!));
  if (!angles.length && (lengths.length === 2 ||
    (lengths.length === 1 && weights.length === 2 && (asksDistance || /\bunknown distance\b/u.test(setup))))) {
    const pair = beamLoads(setup, ask);
    return pair && drawBeam(pair, id);
  }
  if (asksLoad || multipleLoads(context) || /\b(?:unknown|(?:weight|force|load) and (?:a|an|the))\b/u.test(givens) ||
      /\bupwards?\b/u.test(ask)) return;
  if (weights.length > 1 || lengths.length > 1 || angles.length > 1 || weights.some(m => !Number(m[1]))) return;
  // Only infer a downward load when the measured force itself hangs at
  // the measured location. "Load" alone says nothing about direction.
  const [forceCue] = weights, [positionCue] = lengths;
  const hanging = !!forceCue && !!positionCue && !angles.length &&
    /^(?:(?:a|an|the) )?$/u.test(givens.slice(0, forceCue.index)) &&
    /^ load (?:hangs|is suspended) (?:at )?$/u.test(givens.slice(forceCue.index + forceCue[0].length, positionCue.index)) &&
    /\b(?:pivot|hinge|fulcrum)(?: (?:on|along) (?:a |the )?(?:horizontal )?(?:beam|rod|bar|lever))?[.,;:]?$/u.test(givens.trimEnd());
  if (hanging && /\b(?:direction|which way|up or down)\b/u.test(ask) && /\bload\b/u.test(ask)) return;
  const weight = hanging || /\b(?:weight|weighs?|gravity)\b/u.test(givens);
  const through = onPivot(givens);
  if (through && lengths.length && /\bnow\b/u.test(givens)) return;
  if (through && !lengths.length && !angles.length) {
    const direction = actionDirection(givens, weight);
    if (!direction || !weight && !/\bforce\b/u.test(givens)) return;
    return throughPivot(id, direction, weight, weights[0] && weights[0][1] + " N");
  }
  if (weights.length !== 1 || lengths.length !== 1 || !(weight || /\bdown(?:wards?)?\b/u.test(givens)) ||
      /\bhorizontal(?:ly)? (?:force|weight)|\b(?:force|weight) (?:is |acts |hangs |points )?horizontal(?:ly)?\b/u.test(givens) ||
      /\b(?:up(?:wards?)?|diagonal(?:ly)?|oblique|sideways|down(?:wards?)? and (?:to the )?(?:left|right)|moments? arm|lever arm|perpendicular distance|midpoint|cent(?:er|re) of mass)\b/u.test(givens)) return;
  const force = weights[0]![1]!, distance = lengths[0]![1]!, metres = unit(lengths[0]![2]!);
  const relation = givens.slice(lengths[0]!.index + lengths[0]![0].length).trimStart();
  const location = /^((?:away |out |right |left |horizontally )?from|above|below|(?:(?:to|on) )?(?:the )?(?:left|right) of) (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.exec(relation)?.[1];
  if (!(Number(force) > 0) || !(Number(distance) > 0) || !location) return;
  const horizontal = location.endsWith(" of") || location === "horizontally from" ||
    /\b(?:horizontal (?:bar|rod|beam|lever)|(?:bar|rod|beam|lever) (?:is |extends |lies |runs |remains )?horizontal(?:ly)?)\b/u.test(givens);
  const vertical = /^(?:above|below)\b/u.test(relation) ||
    /\b(?:vertical (?:bar|rod|beam|lever)|(?:bar|rod|beam|lever) (?:is |extends |hangs? |stands? )?vertical(?:ly)?)\b/u.test(givens);
  const end = /\b(?:pivot(?:ed|s)?|hinged?|fulcrum) (?:is )?(?:at|on) (?:the |its )?(right|left|top|bottom|upper|lower)\b/u.exec(givens)?.[1];
  const up = end === "bottom" || end === "lower" || /\babove (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.test(givens);
  const down = end === "top" || end === "upper" || /\bbelow (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u.test(givens);
  const left = end === "right" || /\b(?:left (?:of|from) (?:the |a |its )?(?:pivot|hinge|fulcrum)|extends (?:to the )?left)\b/u.test(givens);
  const right = end === "left" || /\b(?:right (?:of|from) (?:the |a |its )?(?:pivot|hinge|fulcrum)|extends (?:to the )?right)\b/u.test(givens);
  const angle = angles[0];
  const degrees = angle ? Number(angle[1]) : horizontal ? 90 : vertical ? (up ? 180 : 0) : NaN;
  if (!(degrees >= 0 && degrees <= 180) || degrees % 180 !== 0 && (degrees < 0.01 || degrees > 179.99) ||
      horizontal && degrees !== 90 || (vertical || through) && degrees % 180 !== 0 ||
      up && degrees <= 90 || down && degrees >= 90 || left && right ||
      !angle && /\b(?:angle|inclined|slanted|sloping|sloped|tilted)\b/u.test(givens)) return;
  if (angle && !angleToWeight(givens)) return;
  const side = left ? "left" : right ? "right" : undefined;
  if (side && degrees % 180 === 0 || !side && /\b(?:left|right)(?:wards?)?\b/u.test(givens)) return;
  const ambiguous = degrees % 180 === 0 ? !angle && !up && !down : !side;
  const directions = ask.replace(/\b(?:is|are|was|were) (?:that |this |they |it )?right(?=[?!.]|$)/gu, "correct");
  if (ambiguous && (/\b(?:sign|signed|positive|negative|(?:anti|counter ?)?clockwise|cw|ccw|sense|rotation|rotates?|spins?|turns?|(?:which|what) (?:way|side)|direction|into the page|out of the page|(?:towards?|away from) (?:you|us))\b/u.test(context) ||
      /\b(?:left|right|above|below)\b/u.test(directions))) return;
  return drawLever({ force: force + " N", weight, distance: distance + " " + metres, degrees, side, labelled: !!angle }, id);
}
