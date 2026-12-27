import { randomUUID } from "node:crypto";
import { DomainError } from "./core.js";
import { initialWork, validateGeneratedBoard } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { notebookPage } from "./tutor-notebook.js";
import { withVisualHelp, type StepSheet } from "./tutor-progressive.js";
import type { TutorSketch } from "./tutor-sketch.js";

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

// Labels are upright and mask the marks beneath them. Try both sides of
// the perpendicular without covering an existing dimension or its label.
function armLabel(marks: Mark[], p: Point, foot: Point, normal: Point, side: number) {
  for (const fraction of [0.5, 0.35, 0.65]) for (const gap of [32, -32, 0]) {
    const center = offset(p, { x: foot.x - p.x, y: foot.y - p.y }, fraction);
    const at = offset(center, normal, side * gap);
    if (inside(at, 24) && marks.every(m => {
      if (m.label && Math.abs(m.at.y - at.y) < 34 && Math.abs(m.at.x - at.x) < 24 + 7 * m.label.length) return false;
      return !["bar", "measure", "line", "arrow"].includes(m.kind) || clearance(at, m) >= (m.kind === "bar" ? 29 : 23);
    })) return at;
  }
  // The right-angle marker still identifies the segment when another
  // label would cover the original drawing.
}

type Cue = Pick<TutorLesson["history"][number], "role" | "text">;

// Match the entire request. A tutor assigning work to a learner and a
// learner announcing their own next step both leave the pencil with them.
function requestedMark({ role, text }: Cue) {
  if (text.length > 240) return;
  const cue = text.normalize("NFC").toLowerCase().replace(/’/gu, "'").replace(/[\s,]+/gu, " ").trim()
    .replace(/[.!?]+$/u, "").replace(/ please$/u, "")
    .replace(/^(?:(?:okay|ok|yes|sure|now|please|just) )+/u, "")
    .replace(/ (?:on|in) (?:this|the|that) (?:drawing|sketch|diagram|figure)$/u, "");
  const directive = role === "tutor"
    ? /^(?:i'll|i will|let me|let's) (.+)$/u.exec(cue)?.[1]
    : cue.replace(/^(?:(?:can|could|will|would) you|can we|i (?:want|need) you to) /u, "");
  if (!directive) return;
  const action = directive.replace(/^(?:(?:please|just|also) )+/u, "")
    .replace(/^show(?: me| us| you)? where (.+) is$/u, "show $1");
  if (/^(?:circle|highlight|mark|show(?: me| us| you)?) (?:the |this |that )?pivot$/u.test(action)) return "circle";
  const request = /^(?:draw|mark|show|add|sketch)(?: me| us| you)? (?:a |the |this |that )?(.+)$/u.exec(action)?.[1];
  if (!request) return;
  if (/^(?:force's line of action|line of action(?: (?:of|for) (?:the |that |this )?force)?)$/u.test(request)) return "action";
  if (/^perpendicular from (?:the |this |that )?pivot to (?:the |this |that )?(?:force|line of action)$/u.test(request)) return "perpendicular";
  if (/^(?:perpendicular distance|(?:moment|lever) arm)(?: from (?:the |this |that )?pivot)?(?: to the line of action)?$/u.test(request)) return "arm";
}

export function isSketchEditRequest(message: Cue): boolean {
  return requestedMark(message) !== undefined;
}

// Work exclusively from the sealed public layer or the exact figure that
// the current exercise supplies. Never use pen strokes as geometric input.
export function editSketch(lesson: TutorLesson, message: TutorLesson["history"][number], parent?: StepSheet): StepSheet | undefined {
  const edit = requestedMark(message);
  if (!edit) {
    // A denied, quoted or ambiguous reference cannot fall through to a
    // generated replacement for the existing sketch.
    if (/\b(?:lines? of action|perpendicular (?:distances?|from)|(?:moment|lever) arms?|(?:circle|highlight|mark)\b.*\bpivots?)\b/iu.test(message.text)) unavailable();
    return;
  }
  const board = parent ? parent.board : notebookPage(lesson).figure;
  if (!board?.sketch || parent?.restoredAt || parent?.work.strokes.length) unavailable();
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
  if (edit === "circle") {
    const p = pivot();
    if (!inside(p, 22) || marks.some(m => m.kind === "point" && m.a !== p && Math.hypot(m.a.x - p.x, m.a.y - p.y) < 32 ||
        m.label && Math.abs(p.y - m.at.y) < 34 && Math.abs(p.x - m.at.x) < 18 + 7 * m.label.length)) unavailable();
    add("circle", p, { x: p.x + 18, y: p.y });
    description = "A ring marks the pivot.";
  } else {
    const arrows = marks.filter(m => m.kind === "arrow");
    if (arrows.length !== 1) unavailable();
    const { a, b, label } = arrows[0]!;
    const force = /^(?:(?:F|force|weight)\s*=\s*)?(\d+(?:\.\d+)?)\s*(?:N|newtons?)$/iu.exec(label);
    if (!(Number(force?.[1]) > 0) && !/^(?:force|weight)(?: direction)?$/iu.test(label) &&
        !(label === "F" && /\b(?:force|weight)\b/iu.test(board.instructions))) unavailable();
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    // A qualitative through-pivot drawing can already supply the full
    // line. Do not duplicate it or report an additional clue.
    const axis = marks.some(m => m.kind === "dashed" && /^line of action$/iu.test(m.label) &&
      clearance(a, m) < 0.001 && clearance(b, m) < 0.001 &&
      Math.min(dot(m.a, a, u), dot(m.b, a, u)) < 0 && Math.max(dot(m.a, a, u), dot(m.b, a, u)) > length);
    if (!axis) for (const [end, sign] of [[a, -1], [b, 1]] as const) {
      const room = (x: number, dx: number, max: number) => dx === 0 ? Infinity : ((dx > 0 ? max - 16 : 16) - x) / dx;
      const reach = Math.min(room(end.x, sign * u.x, 600), room(end.y, sign * u.y, 400));
      if (!inside(end, 16) || reach < 24) unavailable();
      add("dashed", offset(end, u, sign * 12), offset(end, u, sign * reach));
    }
    description = "Dashes show the force’s line of action.";
    if (edit === "arm" || edit === "perpendicular") {
      const p = pivot();
      // Orthogonal projection onto the infinite line, not just the shaft.
      // A tiny arm or an intersection at the arrowhead cannot be read.
      const t = dot(p, a, u);
      const foot = offset(a, u, t);
      const span = Math.hypot(p.x - foot.x, p.y - foot.y);
      if (span < 72 || !inside(foot, 20) ||
          (t > length - 24 && t < length + 12) || (Math.abs(t) < 16 && !same(foot, a))) unavailable();
      // The right-angle corner occupies 16 units. Keep it clear of the
      // arrowhead and of labels already visible on the original diagram.
      const corner = offset(foot, { x: p.x - foot.x, y: p.y - foot.y }, 8 / span);
      const side = (t < 0 ? [-1, 1] : [1, -1]).find(sign => {
        const mid = offset(corner, u, sign * 8);
        return inside(offset(foot, u, sign * 40), 12) && (sign < 0 || t > length || t < length - 44) &&
          !marks.some(m => m.kind === "measure" && !same(m.a, p) && clearance(mid, m) < 13 ||
            m.label && Math.abs(mid.y - m.at.y) < 22 && Math.abs(mid.x - m.at.x) < 10 + 7 * m.label.length);
      });
      if (!side) unavailable();
      const prior = marks.find(m => m.label === "d⊥");
      if (prior && (!same(prior.a, p) || !same(prior.b, foot))) unavailable();
      const at = prior?.at ?? armLabel(marks, p, foot, u, side);
      add(t >= 0 && t <= length ? "line" : "measure", p, foot, foot, at ? "d⊥" : "", at);
      add("angle", foot, p, offset(foot, u, side * 40));
      description = (at ? "d⊥" : "A right angle") + " marks the perpendicular from the pivot to the dashed force line.";
    }
  }
  const added = marks.length > board.sketch.marks.length;
  const instructions = added ? board.instructions + " " + description : board.instructions;
  const next = { ...board, id: randomUUID(), instructions, sketch: { marks } };
  validateGeneratedBoard({ ...next, showSlopes: false, plot: null });
  const result = { ...parent, board: next, work: initialWork(next) };
  // Circling an already named point only redirects attention. A supplied
  // construction, on the other hand, is a clue once this sheet is shown.
  if (!added || edit === "circle") return result;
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
