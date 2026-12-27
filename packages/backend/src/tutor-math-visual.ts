import { randomUUID } from "node:crypto";
import type { GraphPlot, ObjectiveCriterion } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { initialWork, validateGeneratedBoard, validateWork, type TutorBoard } from "./tutor-board.js";
import { at, formula, tracePoints, type CurveTrack } from "./tutor-plot.js";
import type { TutorReply } from "./tutor-teaching.js";

type Curve = GraphPlot["curves"][number];
type Given = { curve: Curve; input?: number; compare: boolean };
const scalars = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");
const power = "⁰¹²³⁴⁵⁶";
const normalized = (s: string) => s.normalize("NFC").toLowerCase().replace(/−/gu, "-").replace(/×/gu, "*")
  .replace(/[⁰¹²³⁴⁵⁶]/gu, v => "^" + power.indexOf(v)).replace(/\bsquared\b/gu, "^2").replace(/\bcubed\b/gu, "^3")
  .replace(/\b(?:minus|negative)\b/gu, "-").replace(/\bplus\b/gu, "+").replace(/\btimes\b/gu, "*")
  .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gu, s => String(scalars.indexOf(s)))
  .replace(/\s+/gu, " ").trim();

// This is an allowlist for a complete explicit definition, not an expression
// evaluator. Never infer a curve from an isolated measurement or from the
// hidden solution. Unsupported terms, ranges and multiple definitions defer
// to the normal illustration path rather than plotting a matching prefix.
function expression(value: string): Curve | undefined {
  if (!value || value.length > 120 || /\d\s+\d/u.test(value)) return;
  const raw = value.replace(/\s+/gu, "");
  const primitive = new Map<string, Curve["family"]>([
    ["sin(x)", "sin"], ["sinx", "sin"], ["cos(x)", "cos"], ["cosx", "cos"],
    ["exp(x)", "exp"], ["e^x", "exp"], ["ln(x)", "log"], ["lnx", "log"],
    ["sqrt(x)", "sqrt"], ["√x", "sqrt"], ["√(x)", "sqrt"], ["|x|", "absolute"],
    ["cbrt(x)", "cbrt"], ["∛x", "cbrt"], ["∛(x)", "cbrt"], ["cuberootofx", "cbrt"],
    ["absolutevalueofx", "absolute"],
    ["abs(x)", "absolute"], ["1/x", "reciprocal"],
  ]).get(raw);
  if (primitive) return { family: primitive, coefficients: [1, 1, 0, 0], tangentAt: null };
  const coefficients: number[] = [];
  let rest = raw;
  while (rest) {
    const term = /^([+-]?)(?:(?:(\d{1,5}(?:\.\d{1,6})?)\*?)?x(?:\^([1-6]))?|(\d{1,5}(?:\.\d{1,6})?))(?=[+-]|$)/u.exec(rest);
    if (!term) return;
    const degree = term[4] ? 0 : Number(term[3] ?? 1);
    const number = (term[1] === "-" ? -1 : 1) * Number(term[2] ?? term[4] ?? 1);
    if (coefficients[degree] !== undefined || Math.abs(number) > 10_000) return;
    coefficients[degree] = number;
    rest = rest.slice(term[0].length);
  }
  if (coefficients.length < 2) return;
  return { family: "polynomial", coefficients: Array.from(coefficients, n => n ?? 0), tangentAt: null };
}

const definition = /\b(?:[fgh]\s*(?:\(\s*x\s*\)|of x)|y)\s*(?:=|equals\b|is\b)/gu;
const anchor = /\b(?:at|when|for|around|near) x\s*(?:=|equals\b|is\b)\s*([+-]?\s*\d{1,4}(?:\.\d{1,5})?)(?=\s*(?:$|[?!;:]|[.,](?!\d)|\b(?:and|what|the|with|as)\b))/gu;
const comparison = /\b(?:difference quotient|secant(?: line)?|x\s*\+\s*h|h\s*(?:approaches|tends to))\b|\bh\s*→/u;
const noVisual = /\b(?:without (?:using )?(?:a |the )?(?:graph|visual|plot)|algebraically|no graph|do not (?:graph|plot|draw))\b/iu;

function readGiven(source: string): Given | undefined {
  if (source.length > 1400) return;
  const text = normalized(source);
  const definitions = [...text.matchAll(definition)];
  if (definitions.length !== 1 || /\b(?:piecewise|restricted|except|domain|interval|only for|degrees?)\b|[<>≥≤]\s*x\b|\bx\s*[<>≥≤≠∈]|\d,\d/u.test(text) ||
      /\bx (?:is )?(?:in [([]|between\b|(?:ranges? )?from\b|(?:strictly )?(?:non)?(?:positive|negative)\b)/u.test(text)) return;
  const found = definitions[0]!, tail = text.slice(found.index + found[0].length).trim();
  const formula = tail.split(/(?:[?!;,。]|\.(?!\d)|\s+(?:at|around|near|when|for) x\s*(?:=|equals\b|is\b))/u, 1)[0]!;
  const curve = expression(formula);
  if (!curve) return;
  const inputs = [...text.matchAll(anchor)];
  const compare = comparison.test(text);
  if (inputs.length > 1 || [...text.matchAll(/\bx\s*(?:=|equals\b|is\b)\s*[+-]?\s*\d/gu)].length !== inputs.length ||
      !inputs.length && (compare || /\b(?:at|when|for|around|near) x\s*(?:=|equals\b|is\b)/u.test(text))) return;
  return { curve, compare, ...(inputs.length && { input: Number(inputs[0]![1]!.replace(/\s/gu, "")) }) };
}

// Some prepared questions name a function directly, without “f(x) =”.
// Accept only a standalone, untransformed function at the origin. Do not
// invent a graph for an abstract limit or plot a substring of a formula.
function namedAtOrigin(source: string): Given | undefined {
  const text = source.toLowerCase().normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!/\b(?:at|around|near) (?:x\s*=\s*)?(?:0\b(?![.,]\d)|zero\b|the origin\b)/u.test(text) ||
      !/\b(?:derivative|differentiab\w*|slopes?|tangent|difference quotient|continuous|continuity)\b/u.test(text) ||
      /\b(?:shift\w*|translat\w*|reflec\w*|scal\w*|restricted|piecewise|domain|except|only for|plus|minus|times)\b|[<>≤≥±^*/]/u.test(text)) return;
  const occurrences = [...text.matchAll(/\|\s*x\s*\||∛\s*(?:\(x\)|x)|(?:absolute value|cube root) (?:of x|function)\b/gu)];
  const match = occurrences[0];
  if (!match || occurrences.length !== 1) return;
  const before = text.slice(0, match.index).trimEnd();
  const after = text.slice(match.index + match[0].length).trimStart();
  if (before && !/(?:^|[ ,])(?:at (?:x\s*=\s*)?(?:0|zero|the origin),?|for|consider|of|the|take|given|[fgh]\(x\)\s*=|y\s*=)$/u.test(before)) return;
  if (after && !/^(?:[.,?!]|(?:is|has|at|around|near|when|where|with|does)\b)/u.test(after)) return;
  const family = /^(?:∛|cube)/u.test(match[0]) ? "cbrt" : "absolute";
  return { curve: { family, coefficients: [1, 1, 0, 0], tangentAt: null }, input: 0, compare: true };
}

function fromBoard(board: TutorBoard, text: string): Given | undefined {
  if (!board.plot?.curves.length) return namedAtOrigin(text) ?? readGiven(text);
  if (board.plot.curves.length !== 1 || !board.axes) return;
  const curve = board.plot.curves[0]!;
  const fixed = board.points.filter(p => !p.movable && Math.abs(at(curve, p.x)[0] - p.y) < 1e-8);
  const input = curve.tangentAt ?? (fixed.length === 1 ? fixed[0]!.x : undefined);
  const compare = board.track?.kind === "secant" || comparison.test(normalized(text));
  if (compare && input === undefined) return;
  return { curve: { ...curve, tangentAt: null }, compare, ...(input !== undefined && { input }) };
}

// A compact plan is prepared as soon as the exercise is known. The board
// stores one domain, never a cloud of sampled points. Both rendering and
// validation reconstruct the same positions from the same coefficients.
function graph({ curve, input, compare }: Given, instructions?: string, fromLeft = false): TutorBoard | undefined {
  const [a, b, c] = curve.coefficients;
  const pole = curve.family === "polynomial" ? 0 : -c! / b!;
  const bounded = ["sqrt", "log", "reciprocal"].includes(curve.family);
  const center = input ?? (bounded ? pole + Math.sign(b!) * 2 : 0);
  if (a === undefined || !Number.isFinite(center) || Math.abs(center) > 9_900 ||
      !Number.isFinite(at(curve, center)[0])) return;
  const index = input === undefined ? 0 : 1;
  for (const step of compare ? [0.01, 0.005, 0.002, 0.001] : [0.03, 0.01, 0.005, 0.001]) {
    const radius = 100 * step;
    const start = +(center - radius).toPrecision(13);
    if (bounded && pole >= start && pole <= center + radius) continue;
    const track: CurveTrack = { kind: compare ? "secant" : "input", start, step, count: 201, index };
    const samples = tracePoints(curve, track), ys = samples.map(p => p.y);
    if (samples.some((p, i) => !Number.isFinite(p.y) || Math.abs(p.y) > 9000 ||
        (i > 0 && p.x <= samples[i - 1]!.x)) || samples[100]!.x !== center) continue;
    const low = Math.min(...ys), high = Math.max(...ys);
    const pad = Math.max(0.1, (high - low) * 0.1);
    const span = (compare ? 2 : 1.15) * radius;
    const scale = high - low >= 3 ? 1 : 10;
    const axes = { xMin: +(center - span).toPrecision(12), xMax: +(center + span).toPrecision(12),
      yMin: Math.floor((low - pad) * scale) / scale, yMax: Math.ceil((high + pad) * scale) / scale, step };
    const points = [
      ...(index ? [{ label: "A", ...samples[100]!, movable: false }] : []),
      { label: index ? "B" : "P", ...samples[index ? fromLeft ? 25 : 175 : 100]!, movable: true },
    ];
    const board = {
      id: randomUUID(), kind: "graph" as const, title: "Graph", axes, track, points, items: [], columns: [], rows: [],
      instructions: instructions ?? (compare ? "Move B toward A from either side. What changes about the line?" :
        "Move the point along the curve. What changes as you vary x?"),
      plot: { curves: [curve], annotations: [], motion: points.map(p => p.movable ? "free" as const : "fixed" as const),
        extend: compare },
      edges: compare ? [{ from: 0, to: 1 }] : [], showSlopes: false,
    };
    try {
      validateGeneratedBoard(board);
      validateWork(board, initialWork(board));
      return board;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
}

// A visual comparison for an abstract criterion with no supplied function.
// The curve is an app-created exercise, never an answer or a source quote.
// Use one movable secant at a time so each position has an exact meaning.
export function oneSidedActivity(meaning: string, previous: string[]) {
  const named = namedAtOrigin(meaning);
  const corner = /\b(?:unequal|different|mismatched) one[- ]sided (?:slopes|derivatives)|\b(?:corner|kink)s?\b.*\bdifferentiab/iu.test(meaning);
  const vertical = /\bvertical tangent\b/iu.test(meaning);
  if (!corner && !vertical && !named) return;
  const useRoot = named ? named.curve.family === "cbrt" :
    vertical && (!corner || previous.findLast(s => /(?:\|x\||∛\(x\))/u.test(s))?.includes("|x|"));
  const curve: Curve = { family: useRoot ? "cbrt" : "absolute", coefficients: [1, 1, 0, 0], tangentAt: null };
  const instructions = "For f(x) = " + formula(curve) + ", A is at the origin. Move B toward A from both sides. " +
    (useRoot ? "What happens to the steepness of AB as B gets closer?" :
      "How does the slope of AB on the left compare with its slope on the right?");
  return graph({ curve, input: 0, compare: true }, instructions);
}

export function prepareMathActivity(reply: TutorReply): TutorReply {
  if (reply.boardCases?.length) reply = { ...reply, boardCases: reply.boardCases.map(prepareMathActivity) };
  if (!reply.board || reply.board.track || reply.board.kind !== "prompt" && reply.board.kind !== "graph" ||
      noVisual.test(reply.board.instructions)) return reply;
  const given = fromBoard(reply.board, reply.board.instructions);
  const visual = given && graph(given);
  if (!visual) return reply;
  return { ...reply, supportingGraph: visual };
}

type SecantSkill = "limit" | "quotient";
function secantSkill(meaning: string): SecantSkill | undefined {
  if (noVisual.test(meaning) || /\b(?:endpoints?|one[- ]sided only)\b/iu.test(meaning)) return;
  if (/\b(?:two[- ]sided|from both sides)\b/iu.test(meaning) && /\blimit\b/iu.test(meaning) &&
      /\b(?:step|derivative|quotient|secant|h)\b/iu.test(meaning)) return "limit";
  if (/\bdifference quotient\b/iu.test(meaning) &&
      /\b(?:form|write|express|set up|construct|average rate|nonzero step)\b/iu.test(meaning)) return "quotient";
}

function prescribedExample(text: string) {
  const task = text.replace(/\bh\s*(?:[=≠]|!=)\s*0\b/giu, "");
  return /[1-9=^²³⁴⁵⁶√∛|]|\bat (?:the origin|zero|0)\b|\b(?:linear|quadratic|cubic|polynomial|exponential|absolute value|interval|domain|piecewise|restricted)\b/iu.test(task);
}

// On clients without curve controls, or when there is no supported
// function, the symbolic task still has specified inputs and a purpose.
export function rateQuestion(meaning: string, title: string) {
  const skill = secantSkill(meaning);
  if (!skill || prescribedExample(meaning + " " + title)) return;
  if (skill === "quotient" && /\b(?:average rate|secant)\b/iu.test(meaning)) {
    return "For a nonzero step h, how would you express the average rate of change of f from a to a + h?";
  }
  if (skill === "limit" && /\bderivative\b/iu.test(title + " " + meaning)) {
    return "How would you use nearby secant slopes to decide whether a derivative exists at an interior point?";
  }
}

// Keep A and the curve fixed. The same setup can support the construction
// of the expression and the distinct question about its limiting behavior.
// Never carry the worked quotient, tangent or limit over from the source.
function secantExercise(source: string, skill: SecantSkill, previous: string[]) {
  const given = readGiven(source.replace(/\bat a\s*(?==|equals\b|is\b)/giu, "at x "));
  if (given?.input === undefined || !/\b(?:f\s*\(\s*x\s*\)|y)\s*=/iu.test(source) ||
      !given.compare && !(/\bquotient\b/iu.test(source) && /\bh\b/iu.test(source))) return;
  const name = /\bf\s*\(/iu.test(source) ? "f(x)" : "y";
  const lead = `For ${name} = ${formula(given.curve)}, A is fixed at x = ${given.input}. Let h be the horizontal change from A to B. `;
  const questions = skill === "quotient" ? [
    "Move B along the curve. For nonzero h, how would you express the slope of AB in terms of h?",
    "Move B to the left of A. How would you write the slope of AB for a negative h?",
  ] : [
    "Move B toward A from both sides. Using the slope of AB for nonzero h, what limit, if any, do you get as h approaches zero?",
    "Move B close to A on each side. How do the slopes of AB for positive and negative h compare as h approaches zero?",
  ];
  // Prefer an unfamiliar decision, then the least recent. Exhausting
  // the variations should never discard the interactive exercise.
  const last = questions.map(q => previous.findLastIndex(p => p.includes(lead + q)));
  const index = last[0]! <= last[1]! ? 0 : 1;
  return graph({ ...given, compare: true }, lead + questions[index], index === 1 && skill === "limit");
}

// Plan a native workspace before comparing openings with recent tasks.
// Only complementary secant skills can reuse another criterion's givens.
// Otherwise keep the complete approved question and its original target.
export function curveOpening(source: string, owner: ObjectiveCriterion, target: ObjectiveCriterion, previous: string[]) {
  if (noVisual.test(source) || noVisual.test(target.meaning)) return;
  const skill = secantSkill(target.meaning);
  const same = owner.id === target.id;
  const related = secantSkill(owner.meaning) && !prescribedExample(target.meaning);
  if (skill && (same || related)) {
    const board = secantExercise(source, skill, previous);
    if (board) return board;
  }
  if (!same) return;
  const given = namedAtOrigin(source) ?? readGiven(source);
  if (!given) return;
  // Coordinates can supply a requested function value. Only promote an
  // exploration of a relationship, never a direct reading or a sketch.
  const question = source.split(/(?<=[.!])\s+/u).at(-1) ?? "";
  if (/\b(?:coordinates?|intercepts?|roots?|plot|draw|sketch|value of [fgh]|horizontal change)\b/iu.test(question)) return;
  const rate = given.input !== undefined && /\b(?:difference quotient|secant|slopes?|derivative|differentiab\w*|tangent|instantaneous rate)\b/iu.test(question);
  const trend = /\b(?:change|vary|behave|increase|decrease)\b/iu.test(question) &&
    /\b(?:as|when) (?:the )?(?:input|x) (?:changes|varies|increases|decreases)\b/iu.test(question);
  if (!rate && !trend && !(given.compare && /\bh\b/iu.test(question))) return;
  return graph({ ...given, compare: given.compare || rate }, source);
}

// An older objective may have no prepared exercise. Read only an explicit
// setup in the selected criterion's own evidence. The rest of the passage
// stays private, even when it contains a complete worked example.
export function criterionCurve(target: ObjectiveCriterion, previous: string[], prompts: string[]) {
  // Never substitute another example for a supplied, unsupported
  // function, prescribed interval or explicit request to avoid a plot.
  if (noVisual.test(target.meaning) || prompts.some(p => noVisual.test(p) || prescribedExample(p))) return;
  const skill = secantSkill(target.meaning);
  if (skill) {
    for (const { quote } of target.evidence) {
      if (!/^(?:for|given|consider|take|let)\s+(?:f\s*\(\s*x\s*\)|y)\s*=/iu.test(quote.trim()) || noVisual.test(quote)) continue;
      const board = secantExercise(quote, skill, previous);
      if (board) return board;
    }
  }
  return oneSidedActivity(target.meaning, previous);
}

// Explicit replacement math always wins. A reference such as “that
// function” must belong to this exercise, with no changed givens.
export function requestedGraph(text: string, board: TutorBoard, prepared?: TutorBoard, recent?: string, allowTangent = true) {
  const request = normalized(text);
  if (!/\b(?:draw|show|sketch|graph|plot|visuali[sz]e|display|see|visual|illustration|zeichne|zeig)\b/u.test(request) ||
      /\b(?:instead of|don't|do not|not|shift|translate|add|label|mark|highlight|compare|overlay|change|move|rotate|inverse|derivative|slope|table|different|another|previous|original|both|new)\b/u.test(request)) return;
  const tangent = /\btangent(?: line)?\b/u.test(request);
  if (tangent && !allowTangent) return;
  const raw = request.replace(/^(?:(?:can|could|would) you |please |let me |let's )*(?:draw|sketch|plot|graph|show)(?: me)? (?:(?:a |the )?(?:graph|plot|curve) (?:of|for) )?/u, "")
    .replace(/[.?!]+$/u, "");
  const explicit = readGiven(text) ?? (raw !== request && ![...request.matchAll(definition)].length
    ? readGiven("y = " + raw) : undefined);
  if (explicit && !tangent) return graph(explicit);
  const inputs = [...request.matchAll(anchor)];
  if (inputs.length > 1) return;
  const requestedInput = inputs.length ? Number(inputs[0]![1]!.replace(/\s/gu, "")) : undefined;
  const residual = request.replace(anchor, "");
  if (!explicit && /(?:\d|[=<>≤≥±√∛^*/+-]|[fgh]\s*\(|\b(?:equals|squared|cubed|sin|cos|log|absolute|cube root|sine|cosine|negative|positive|minus|plus|linear|quadratic|exponential)\b)/u.test(residual)) return;
  if (!/\b(?:graph|curve|function|secant|difference quotient|plot|graphen|funktion|tangent|visual|illustration)\b/u.test(request)) return;
  const secant = comparison.test(request);
  const spoken = recent ? normalized(recent) : "";
  const current = fromBoard(board, board.instructions);
  if (!explicit && [...spoken.matchAll(definition)].length) {
    const named = readGiven(spoken);
    if (!named) return;
    if (!current || formula(named.curve) !== formula(current.curve) ||
        named.input !== undefined && named.input !== current.input) {
      if (secant || tangent || requestedInput !== undefined && named.input !== undefined && named.input !== requestedInput) return;
      return graph(requestedInput === undefined ? named : { ...named, input: requestedInput });
    }
  }
  if (!inputs.length && !tangent && prepared && (!secant || prepared.track?.kind === "secant")) {
    return { ...prepared, id: randomUUID() };
  }
  const given = explicit ?? current;
  if (!given) return;
  const input = requestedInput ?? given.input;
  if ((secant || tangent || given.compare) && input === undefined) return;
  const curve = tangent && input !== undefined ? { ...given.curve, tangentAt: input } : given.curve;
  return graph({ curve, ...(input !== undefined && { input }), compare: given.compare || secant });
}
