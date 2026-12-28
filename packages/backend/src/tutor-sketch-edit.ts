import { randomUUID } from "node:crypto";
import { DomainError } from "./core.js";
import { initialWork, validateGeneratedBoard, validatePointer } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { notebookPage } from "./tutor-notebook.js";
import { withVisualHelp, type StepSheet } from "./tutor-progressive.js";
import type { TutorSketch } from "./tutor-sketch.js";
import { distanceToSegment, legibleLabels, underline, witnessedSpan } from "./tutor-sketch-layout.js";
import { diagramLabelKey, diagramNumbers, dimensionValue } from "./tutor-sketch-values.js";

type Mark = TutorSketch["marks"][number];
type Point = Mark["a"];
const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.001;
const offset = (a: Point, u: Point, d: number) => ({ x: a.x + u.x * d, y: a.y + u.y * d });
const inside = (p: Point, inset: number) => Math.min(p.x, 600 - p.x, p.y, 400 - p.y) >= inset;
const dot = (p: Point, a: Point, u: Point) => (p.x - a.x) * u.x + (p.y - a.y) * u.y;
const clearance = (p: Point, { a, b }: Mark) =>
  Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);

function unavailable(): never {
  throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The current drawing needs a clearer target for that edit.", 409);
}

const nearLabel = (p: Point, m: Mark, x: number, y: number) => m.label &&
  Math.abs(p.x - m.at.x) < x + 7 * m.label.length + 4 && Math.abs(p.y - m.at.y) < y + 16;

// Keep the original value visibly associated with its own dimension.
function separatesLengths(marks: Mark[], a: Point, b: Point) {
  return marks.every(m => m.kind !== "measure" || !m.label ||
    distanceToSegment(m.at, a, b) > distanceToSegment(m.at, m.a, m.b) + 2);
}

// Keep d⊥ on its own segment. A floating label beside a parallel length
// or the bar can make that given look like the perpendicular distance.
function armLabel(marks: Mark[], p: Point, q: Point, witness = false) {
  const span = Math.hypot(q.x - p.x, q.y - p.y);
  const along = { x: (q.x - p.x) / span, y: (q.y - p.y) / span };
  for (let step = 0; step < span / 2; step += 3) for (const sign of [-1, 1]) {
    const distance = span / 2 + sign * step;
    if (distance < (witness ? 28 : 41) || distance > span - 41) continue;
    const at = offset(p, along, distance);
    if (inside(at, 22) && marks.every(m => {
      if (nearLabel(at, m, 20, 17)) return false;
      const { a, b, kind } = m;
      const r = Math.hypot(a.x - at.x, a.y - at.y);
      if (kind === "point" || kind === "angle") return r > (kind === "point" ? 38 : 62);
      if (kind === "circle") return Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - r) > 28;
      if (kind === "text") return true;
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      const inset = kind === "bar" ? 7 : 3;
      return Math.abs(at.x - (a.x + b.x) / 2) > dx / 2 + 20 + inset ||
        Math.abs(at.y - (a.y + b.y) / 2) > dy / 2 + 17 + inset ||
        clearance(at, m) > (20 * dy + 17 * dx) / Math.hypot(dx, dy) + inset;
    })) return at;
  }
}

// An existing dimension or angle may already supply part of this guide.
// Reuse that span. Double-dashing the same line can make it look solid.
function guide(marks: Mark[], a: Point, u: Point, sign: number, reach: number) {
  let start = 12;
  const onAxis = (p: Point) => Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x) < 1;
  for (const m of marks) {
    if ((m.kind !== "dashed" && m.kind !== "bar") || !onAxis(m.a) || !onAxis(m.b)) continue;
    const x = sign * dot(m.a, a, u), y = sign * dot(m.b, a, u);
    if (Math.min(x, y) <= start + 5 && Math.max(x, y) > start) start = Math.max(x, y) + (m.kind === "bar" ? 12 : 5);
  }
  if (reach - start >= 8) return [offset(a, u, sign * start), offset(a, u, sign * reach)] as const;
}

// Keep the corner and the segment out of the arrowhead, original
// dimensions and their labels. The renderer uses 0.408 × ray length.
function cornerRay(marks: Mark[], p: Point, foot: Point, u: Point, t: number, length: number) {
  if (!inside(foot, 20) || t > length - 24 && t < length + 12 || Math.abs(t) < 15 && Math.abs(t) > 0.001) return;
  const span = Math.hypot(p.x - foot.x, p.y - foot.y);
  const n = { x: (p.x - foot.x) / span, y: (p.y - foot.y) / span };
  for (const ray of [40, 26]) for (const sign of t < 0 ? [-1, 1] : [1, -1]) {
    const end = offset(foot, u, sign * ray);
    const half = ray * 0.204;
    const mid = offset(offset(foot, n, half), u, sign * half);
    if (inside(end, 10) && (sign < 0 || t > length || t < length - 24 - half * 2) &&
        !marks.some(m => m.kind === "measure" && clearance(mid, m) < half + 4 ||
          nearLabel(mid, m, half + 2, half + 2) || nearLabel(foot, m, 2, 2))) return end;
  }
}

// A measurement can sit outside the object, between parallel witnesses.
// This also works when its true foot would be hidden by the arrowhead.
function outsideDimension(marks: Mark[], p: Point, foot: Point, u: Point) {
  for (const sign of [1, -1]) {
    let d = 48;
    for (const m of marks) {
      if (m.kind !== "dashed" && m.kind !== "text") {
        const extent = m.kind === "circle" ? Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y) : m.kind === "angle" ? 70 : 0;
        d = Math.max(d, sign * dot(m.a, p, u) + extent + 26, sign * dot(m.b, p, u) + 26);
      }
      if (m.label) d = Math.max(d, sign * dot(m.at, p, u) + 22 + Math.abs(u.x) * (4 + 7 * m.label.length) + Math.abs(u.y) * 16);
    }
    const a = offset(p, u, sign * d), b = offset(foot, u, sign * d);
    if (inside(a, 18) && inside(b, 18) && separatesLengths(marks, a, b)) {
      return { a, b, ray: offset(b, u, -sign * 26), guide: guide(marks, p, u, sign, d) };
    }
  }
}

type Cue = Pick<TutorLesson["history"][number], "role" | "text">;
type SketchRequest =
  | { kind: "circle"; point?: string }
  | { kind: "dimension"; from: string; to: string }
  | { kind: "highlight"; label: string; mark: "arrow" | "measure" | undefined }
  | { kind: "action"; lineFor?: "left" | "right" | number }
  | { kind: "arm" | "perpendicular" };

// Match the entire request. A tutor assigning work to a learner and a
// learner announcing their own next step both leave the pencil with them.
function requestedMark({ role, text }: Cue): SketchRequest | undefined {
  if (text.length > 240) return;
  const cue = text.normalize("NFC").replace(/’/gu, "'").replace(/[\s,]+/gu, " ").trim()
    .replace(/[.!?]+$/u, "").replace(/ please$/iu, "")
    .replace(/^(?:(?:okay|ok|yes|sure|now|please|just) )+/iu, "")
    .replace(/ (?:on|in) (?:this|the|that) (?:drawing|sketch|diagram|figure)$/iu, "");
  const directive = role === "tutor"
    ? /^(?:i'll|i will|let me|let's) (.+)$/iu.exec(cue)?.[1]
    : cue.replace(/^(?:(?:can|could|will|would) you|can we|i (?:want|need) you to) /iu, "");
  if (!directive) return;
  const original = directive.replace(/^(?:(?:please|just|also) )+/iu, "");
  const action = original.toLowerCase()
    .replace(/^show(?: me| us| you)? where (.+) is$/u, "show $1");
  if (/^(?:circle|highlight|mark|show(?: me| us| you)?) (?:the |this |that )?pivot$/u.test(action)) return { kind: "circle" };
  const named = /^(?:(?:circle|highlight|mark) (?:the )?(?:vertex|point|location) |circle (?:the )?)([\p{L} -]{1,20})$/u.exec(action)?.[1];
  if (named) return { kind: "circle", point: named };
  const span = /^highlight (?:(?:the )?(?:length|segment|side|distance)(?: of)? )?([a-z]) ?([a-z])$/u.exec(action) ??
    /^highlight (?:the )?(?:length|segment|distance|dimension) from (?:the |point )?([\p{L} -]{1,20}) to (?:the |point )?([\p{L} -]{1,20})$/u.exec(action) ??
    /^highlight (?:the )?(?:length|segment|distance|dimension) between (?:the |point )?([\p{L} -]{1,20}) and (?:the |point )?([\p{L} -]{1,20})$/u.exec(action);
  // Bare "AB" needs letter case or a spoken space. "Highlight it" is
  // not a request about the two points I and T.
  if (span && (!/^highlight [a-z]{2}$/u.test(action) || /\b[A-Z]{2}\b/u.test(text))) {
    return { kind: "dimension", from: span[1]!, to: span[2]! };
  }
  const label = /^highlight (?:the )?(?:label (.{1,40})|(.{1,40}) (label|arrow|dimension))$/iu.exec(original);
  if (label) {
    const type = label[3]?.toLowerCase();
    return { kind: "highlight", label: diagramLabelKey(diagramNumbers(label[1] ?? label[2]!)),
      mark: type === "arrow" ? "arrow" : type === "dimension" ? "measure" : undefined };
  }
  const request = /^(?:draw|mark|show|add|sketch)(?: me| us| you)? (?:a |the |this |that )?(.+)$/u.exec(action)?.[1];
  if (!request) return;
  if (/^(?:force's line of action|line of action(?: (?:of|for) (?:the |that |this )?force)?)$/u.test(request)) return { kind: "action" };
  const target = /^line of action (?:of|for) (?:the |that |this )?(.+)$/u.exec(request)?.[1] ??
    /^(.+)'s line of action$/u.exec(request)?.[1];
  if (target) {
    const side = /^(left|right)(?:[- ]hand)? (?:force|weight)$/u.exec(target)?.[1];
    if (side === "left" || side === "right") return { kind: "action", lineFor: side };
    const value = /^(\d+(?:\.\d+)?)\s*(?:n|newtons?)(?: (?:force|weight))?$/u.exec(target)?.[1];
    if (value && Number(value) > 0) return { kind: "action", lineFor: Number(value) };
  }
  if (/^perpendicular from (?:the |this |that )?pivot to (?:the |this |that )?(?:force|line of action)$/u.test(request)) return { kind: "perpendicular" };
  if (/^(?:perpendicular distance|(?:moment|lever) arm)(?: from (?:the |this |that )?pivot)?(?: to the line of action)?$/u.test(request)) return { kind: "arm" };
}

export function isSketchEditRequest(message: Cue): boolean {
  return requestedMark(message) !== undefined;
}

const magnitude = (m: Mark) => Number(/^(?:(?:F|force|weight)\s*=\s*)?(\d+(?:\.\d+)?)\s*(?:N|newtons?)$/iu.exec(m.label)?.[1]);

// Trace both witness lines back to named points on this very sheet.
// Equal lengths are not interchangeable. Never measure an unlabelled
// side, identify a missing vertex or derive a length from page pixels.
function namedDimensions(marks: Mark[], from: string, to: string) {
  function endpoint(name: string) {
    const found = marks.filter(m => m.kind === "point" && m.label.toLowerCase() === name);
    if (found.length !== 1) unavailable();
    return found[0]!.a;
  }
  const p = endpoint(from), q = endpoint(to);
  if (same(p, q)) unavailable();
  return marks.filter(m => m.kind === "measure" && dimensionValue(m.label)?.size && witnessedSpan(m, marks, [p, q]));
}

// Left and right refer to points of application on this beam, never
// arrow order or which way a force points.
function beamForces(marks: Mark[]) {
  const pivots = marks.filter(m => m.kind === "point" && /^(?:pivot|fulcrum)$/iu.test(m.label));
  const arrows = marks.filter(m => m.kind === "arrow");
  if (pivots.length !== 1 || arrows.length !== 2) return;
  const p = pivots[0]!.a;
  const [left, right] = arrows.sort((u, v) => u.a.x - v.a.x);
  if (!left || !right || left.a.x >= p.x || right.a.x <= p.x ||
      !arrows.every(m => m.a.y === p.y && m.a.x === m.b.x && (magnitude(m) > 0 || m.label === "? N")) ||
      !marks.some(m => m.kind === "bar" && same(m.a, left.a) && same(m.b, right.a))) return;
  return { left, right };
}

export function needsForceChoice(message: Cue, sketch: TutorSketch): boolean {
  const edit = requestedMark(message);
  if (edit?.kind !== "action") return false;
  const pair = beamForces(sketch.marks);
  return !!pair && (edit.lineFor === undefined || typeof edit.lineFor === "number" &&
    magnitude(pair.left) === edit.lineFor && magnitude(pair.right) === edit.lineFor);
}

// Work exclusively from the sealed public layer or the exact figure that
// the current exercise supplies. Never use pen strokes as geometric input.
export function editSketch(lesson: TutorLesson, message: TutorLesson["history"][number], parent?: StepSheet): StepSheet | undefined {
  const request = requestedMark(message);
  if (!request) {
    // A denied, quoted or ambiguous reference cannot fall through to a
    // generated replacement for the existing sketch.
    if (/\b(?:lines? of action|perpendicular (?:distances?|from)|(?:moment|lever) arms?|(?:circle|highlight|mark)\b.*\bpivots?)\b/iu.test(message.text)) unavailable();
    if (/\b(?:(?<!a |the )circle|highlight|mark|move|erase|delete|relabel|resize|rotate)\b/iu.test(message.text) &&
        (parent ? parent.board : notebookPage(lesson).figure)?.kind === "diagram") unavailable();
    return;
  }
  const { kind: edit } = request;
  const current = parent ?? { board: lesson.current.board, work: lesson.current.work };
  // Graph points keep the existing native pointer path.
  if ((edit === "circle" && request.point || edit === "highlight" || edit === "dimension") && current.board.kind === "graph") return;
  if (parent?.restoredAt || parent?.remaining || parent?.work.strokes.length) unavailable();
  // A native branch or merge already has an item pointer. Preserve its
  // topology and the learner's selections instead of redrawing the flow.
  if (edit === "highlight" && current.board.kind === "diagram" && !current.board.sketch) {
    const matches = current.board.items.flatMap((m, i) => diagramLabelKey(diagramNumbers(m.label)) === request.label ? [i] : []);
    if (request.mark || current.work.strokes.length || matches.length !== 1) unavailable();
    const pointer = { kind: "item" as const, index: matches[0]! };
    validatePointer(current.board, pointer);
    return { ...current, board: { ...current.board, id: randomUUID(), pointer } };
  }
  const board = parent ? parent.board : notebookPage(lesson).figure;
  if (!board?.sketch) unavailable();
  const marks = [...board.sketch.marks];
  function add(kind: Mark["kind"], a: Point, b: Point, c = b, label = "", at = a) {
    if (!marks.some(m => m.kind === kind && same(m.a, a) && same(m.b, b) && same(m.c, c) && m.label === label)) {
      marks.push({ kind, a, b, c, label, at });
    }
  }
  function pivot() {
    const named = marks.filter(m => /\b(?:pivot|fulcrum)\b/iu.test(m.label));
    if (named.length !== 1 || named[0]?.kind !== "point") unavailable();
    return named[0].a;
  }

  let description: string;
  if (edit === "highlight" || edit === "dimension") {
    const dimension = edit === "highlight" && request.mark === "measure" && dimensionValue(request.label)?.label;
    const targets = edit === "dimension" ? namedDimensions(marks, request.from, request.to) :
      marks.filter(m => (!request.mark || m.kind === request.mark) &&
        (dimension ? dimensionValue(m.label)?.label === dimension : diagramLabelKey(diagramNumbers(m.label)) === request.label));
    if (targets.length !== 1) unavailable();
    const segments = underline(targets[0]!, marks);
    if (!segments) unavailable();
    for (const [a, b] of segments) add("line", a, b);
    description = "An underline marks the " + targets[0]!.label + " label.";
  } else if (edit === "circle") {
    const { point } = request;
    const targets = point ? marks.filter(m => m.kind === "point" && m.label.toLowerCase() === point) : [];
    if (point && targets.length !== 1) unavailable();
    const p = targets[0]?.a ?? pivot();
    if (!inside(p, 22) || marks.some(m => m.kind === "point" && m.a !== p && Math.hypot(m.a.x - p.x, m.a.y - p.y) < 32 ||
        m.label && Math.abs(p.y - m.at.y) < 34 && Math.abs(p.x - m.at.x) < 18 + 7 * m.label.length)) unavailable();
    add("circle", p, { x: p.x + 18, y: p.y });
    if (point && !legibleLabels(marks)) unavailable();
    description = "A ring marks " + (targets[0]?.label ?? "the pivot") + ".";
  } else {
    const arrows = marks.filter(m => m.kind === "arrow");
    const pair = beamForces(marks);
    const target = edit === "action" ? request.lineFor : undefined;
    const candidates = target === undefined ? arrows :
      typeof target === "number" ? arrows.filter(m => magnitude(m) === target) : pair ? [pair[target]] : [];
    if (candidates.length !== 1 || arrows.length !== 1 && !pair) unavailable();
    const arrow = candidates[0]!;
    const { a, b, label } = arrow;
    if (!pair && !(magnitude(arrow) > 0) && !/^(?:force|weight)(?: direction)?$/iu.test(label) &&
        !(label === "F" && /\b(?:force|weight)\b/iu.test(board.instructions)) &&
        !(label === "T" && /\btension T\b/iu.test(board.instructions))) unavailable();
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    // A qualitative through-pivot drawing can already supply the full
    // line. Do not duplicate it or report an additional clue.
    const axis = marks.some(m => m.kind === "dashed" && /^line of action$/iu.test(m.label) &&
      clearance(a, m) < 0.001 && clearance(b, m) < 0.001 &&
      Math.min(dot(m.a, a, u), dot(m.b, a, u)) < 0 && Math.max(dot(m.a, a, u), dot(m.b, a, u)) > length);
    if (!axis || edit !== "action") for (const [end, sign] of [[a, -1], [b, 1]] as const) {
      const room = (x: number, dx: number, max: number) => dx === 0 ? Infinity : ((dx > 0 ? max - 16 : 16) - x) / dx;
      const reach = Math.min(room(end.x, sign * u.x, 600), room(end.y, sign * u.y, 400));
      if (!inside(end, 16) || reach < 24) unavailable();
      // Beam force labels sit directly beyond the arrow tip. Leave a
      // break for the label rather than dashing through the number.
      const gap = pair && sign === 1 && clearance(arrow.at, arrow) < 1
        ? Math.max(0, dot(arrow.at, end, u) + 8) : 0;
      const segment = guide(marks, offset(end, u, sign * gap), u, sign, reach - gap);
      if (!segment) continue;
      // The original dimension already has short dashed witnesses on
      // both ends. Name the new extension so the distinction is visible.
      if (pair && sign === -1) {
        const at = { x: end.x + (arrow === pair.left ? 104 : -104), y: segment[1].y + 6 * u.y };
        if (at.x > 100 && at.x < 500 && !marks.some(m => nearLabel(at, m, 91, 17))) {
          add("dashed", ...segment, segment[1], "Line of action", at);
          continue;
        }
      }
      add("dashed", ...segment);
    }
    const side = pair ? (arrow === pair.left ? "left " : "right ") : "";
    description = "Dashes show the " + side + "force’s line of action.";
    if (edit === "arm" || edit === "perpendicular") {
      const p = pivot();
      // Orthogonally project onto the infinite line of action.
      const t = dot(p, a, u);
      const foot = offset(a, u, t);
      if (Math.hypot(p.x - foot.x, p.y - foot.y) < 30) unavailable();
      const prior = marks.filter(m => m.kind === "angle" && clearance(m.a, arrow) < 0.001 &&
        clearance(m.c, arrow) < 0.001 && same(m.b, offset(p, u, dot(m.a, p, u))) &&
        marks.some(s => (s.kind === "measure" || s.kind === "line") && same(s.a, m.b) && same(s.b, m.a)));
      if (!prior.some(m => edit === "arm" || same(m.b, p))) {
        if (!prior.length && marks.some(m => m.label === "d⊥")) unavailable();
        const ray = cornerRay(marks, p, foot, u, t, length);
        const label = ray && !prior.length && separatesLengths(marks, p, foot) ? armLabel(marks, p, foot) : undefined;
        const outside = edit === "arm" && !label && outsideDimension(marks, p, foot, u);
        if (outside) {
          if (outside.guide) add("dashed", ...outside.guide);
          const at = armLabel(marks, outside.a, outside.b, true);
          add("measure", outside.a, outside.b, outside.b, at ? "d⊥" : "", at);
          add("angle", outside.b, outside.a, outside.ray);
          description = (at ? "d⊥" : "The ticked span") + " measures from the force line to a parallel guide through the pivot.";
        } else {
          if (!ray) unavailable();
          add(edit === "perpendicular" || t >= 0 && t <= length ? "line" : "measure", p, foot, foot, label ? "d⊥" : "", label);
          add("angle", foot, p, ray);
          description = (label ? "d⊥" : "A right angle") + " marks the perpendicular from the pivot to the dashed force line.";
        }
      }
    }
  }
  const added = marks.length > board.sketch.marks.length;
  const instructions = added ? board.instructions + " " + description : board.instructions;
  if (instructions.length > 360 || marks.length > 32) unavailable();
  const next = { ...board, id: randomUUID(), instructions, sketch: { marks, baseID: board.sketch.baseID ?? board.id } };
  validateGeneratedBoard({ ...next, showSlopes: false, plot: null });
  const result = { ...parent, board: next, work: initialWork(next) };
  // Highlighting a given only redirects attention. A supplied
  // construction, on the other hand, is a clue once this sheet is shown.
  if (!added || edit === "circle" || edit === "highlight" || edit === "dimension") return result;
  // Prefer an explicit geometry target. Avoid marking every criterion in
  // a multi-part torque problem as helped by one construction.
  const targets = lesson.objective.criteria.filter(c => lesson.current.targetCriterionIDs?.includes(c.id));
  const indices = targets.flatMap(({ meaning }, i) => targets.length === 1 ||
    /\b(?:lines? of action|(?:lever|moment) arms?|perpendicular distance)\b/iu.test(meaning) ? [i] : []);
  if (!indices.length) {
    const related = targets.flatMap(({ meaning }, i) => /\b(?:torque|turning moment)\b/iu.test(meaning) ? [i] : []);
    if (related.length === 1) indices.push(related[0]!);
  }
  if (targets.length && !indices.length) unavailable();
  return withVisualHelp(result, targets.map(c => c.id), indices);
}
