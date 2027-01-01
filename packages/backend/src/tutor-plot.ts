import { z } from "zod";
import type { GraphExercise, GraphPlot } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import type { TutorBoard } from "./tutor-board.js";
import { reactionTable } from "./tutor-reaction.js";

type Axes = GraphExercise["axes"];
type Curve = GraphPlot["curves"][number];
type Pair = [number, number];
// Issued only by the local plot planner. A client submits a chosen point,
// never a formula, domain or replacement set of samples.
export type CurveTrack = { kind: "secant" | "input"; index: number; start: number; step: number; count: number };
export const plotSchema = z.strictObject({
  curves: z.array(z.strictObject({
    family: z.enum(["polynomial", "sin", "cos", "exp", "log", "sqrt", "cbrt", "absolute", "reciprocal"]),
    coefficients: z.array(z.number()).min(1).max(7), tangentAt: z.number().nullable(),
  })).max(3),
  annotations: z.array(z.strictObject({ x: z.number(), y: z.number(), text: z.string().min(1).max(42) })).max(6),
  motion: z.array(z.enum(["fixed", "vertical", "horizontal", "free"])).max(10),
  extend: z.boolean(),
});
export const graphExerciseSchema = z.strictObject({
  axes: z.strictObject({ xMin: z.number(), xMax: z.number(), yMin: z.number(), yMax: z.number(), step: z.number() }),
  plot: plotSchema, construction: z.enum(["whole", "part", "none"]),
});
// Only private, separately prepared exercises can opt in to an automatic
// check. A generated model reply cannot register a hidden answer.
export const preparedGraph = graphExerciseSchema.extend({
  lineCheck: z.strictObject({ slope: z.number(), intercept: z.number(),
    followUp: z.string().trim().min(1).max(190).regex(/^[^<>?？؟\u0000-\u001f]+[?？؟]$/u)
      .refine(s => s.isWellFormed() && !/https?:\/\//iu.test(s)).optional(),
  }).optional(),
});

export function matchesLine(check: NonNullable<GraphExercise["lineCheck"]>, points: { x: number; y: number }[]) {
  return points.length === 2 && points[0]!.x !== points[1]!.x && points.every(({ x, y }) =>
    Math.abs(y - (check.slope * x + check.intercept)) <= 1e-8 * Math.max(1, Math.abs(y)));
}

export function validateConstruction(graph: GraphExercise, points: { x: number; y: number }[]) {
  const { lineCheck: check, plot, axes } = graph;
  if (!check) return;
  if (graph.construction === "none" || check.followUp && graph.construction !== "part" ||
      points.length !== 2 || matchesLine(check, points) ||
      points[0]!.x === points[1]!.x || plot.motion.some(m => m !== "fixed" && m !== "vertical")) {
    invalid("A checked line needs two distinct fixed inputs and an unfinished construction.");
  }
  for (const [i, p] of points.entries()) {
    const expected = check.slope * p.x + check.intercept;
    const ticks = (expected - axes.yMin) / axes.step;
    if (!Number.isFinite(expected) || expected < axes.yMin || expected > axes.yMax ||
        (plot.motion[i] === "fixed" ? Math.abs(p.y - expected) > 1e-8 :
          expected !== axes.yMax && Math.abs(ticks - Math.round(ticks)) > 1e-8)) {
      invalid("A point cannot reach the requested line using the displayed grid.");
    }
  }
}

export const plotInstructions = [
  "For curves, give one motion per point. Lock anchors and constrain an assigned input vertically. Only fixed points are immovable. Use extend for lines through connected pairs.",
  "Polynomial coefficients ascend from the constant. Other functions use [a,b,c,d] for a·f(bx+c)+d. Radians, natural log and real cube root. Use tangentAt only to show an actual tangent. Leave it null otherwise.",
  "Include any required curve. A point and rate alone cannot determine it. Supply the givens, leave requested results hidden and start a fresh board for changed givens.",
].join(" ");

function invalid(reason: string): never { throw new DomainError("INVALID_TUTOR_BOARD", reason); }

// Evaluate the value and derivative together. Neither the app nor the provider
// evaluates strings. A derivative can be unavailable at a valid function value.
export function at(curve: Curve, x: number): Pair {
  const c = curve.coefficients;
  if (curve.family === "polynomial") {
    let y = 0, slope = 0;
    for (let i = c.length - 1; i >= 0; i--) {
      slope = slope * x + y;
      y = y * x + c[i]!;
    }
    return [y, slope];
  }
  const a = c[0]!, b = c[1]!, u = b * x + c[2]!, d = c[3]!;
  const result = (v: number, derivative: number): Pair => [a * v + d, a * b * derivative];
  switch (curve.family) {
    case "sin": return result(Math.sin(u), Math.cos(u));
    case "cos": return result(Math.cos(u), -Math.sin(u));
    case "exp": return result(Math.exp(u), Math.exp(u));
    case "log": return result(Math.log(u), 1 / u);
    case "sqrt": return result(Math.sqrt(u), 0.5 / Math.sqrt(u));
    case "cbrt": return result(Math.cbrt(u), u === 0 ? NaN : 1 / (3 * Math.cbrt(u) ** 2));
    case "reciprocal": return result(1 / u, -1 / (u * u));
    case "absolute": return result(Math.abs(u), u === 0 ? NaN : Math.sign(u));
  }
}

export function formula(curve: Curve) {
  const polynomial = (values: number[]) => {
    const powers = ["", "", "²", "³", "⁴", "⁵", "⁶"];
    let text = "";
    for (let i = values.length - 1; i >= 0; i--) {
      const v = values[i]!;
      if (!v) continue;
      const sign = text ? v < 0 ? " − " : " + " : v < 0 ? "−" : "";
      text += sign + (i && Math.abs(v) === 1 ? "" : Math.abs(v)) + (i ? "x" + powers[i] : "");
    }
    return text || "0";
  };
  if (curve.family === "polynomial") return polynomial(curve.coefficients);
  const [a, b, c, d] = curve.coefficients as [number, number, number, number];
  const u = polynomial([c, b]);
  const outer = curve.family === "absolute" ? "|" + u + "|" : curve.family === "sqrt" ? "√(" + u + ")" :
    curve.family === "cbrt" ? "∛(" + u + ")" :
    (curve.family === "log" ? "ln" : curve.family) + "(" + u + ")";
  const factor = a === 1 ? "" : a === -1 ? "−" : String(a);
  return (curve.family === "reciprocal" ? a + "/(" + u + ")" : factor + outer) +
    (d ? (d < 0 ? " − " : " + ") + Math.abs(d) : "");
}

function trackPoint(curve: Curve, track: CurveTrack, index: number) {
  const x = +(track.start + index * track.step).toPrecision(13);
  return { x, y: +at(curve, x)[0].toPrecision(13) };
}

export function tracePoints(curve: Curve, track: CurveTrack) {
  return Array.from({ length: track.count }, (_, i) => trackPoint(curve, track, i));
}

export function onTrack(board: TutorBoard, point: { x: number; y: number }) {
  const track = board.track, curve = board.plot?.curves[0];
  if (!track || !curve) return false;
  const i = Math.round((point.x - track.start) / track.step);
  if (i < 0 || i >= track.count) return false;
  const expected = trackPoint(curve, track, i);
  return expected.x === point.x && expected.y === point.y;
}

// Clip every pair independently to the viewport. Never join separate
// branches or draw a spurious vertical stroke at a discontinuity.
function paths(axes: Axes, xs: number[], value: (x: number) => number, pole?: number) {
  const paths: Pair[][] = [];
  let prev: Pair | undefined, path: Pair[] | undefined;
  for (const x of xs) {
    const y = value(x), prior = prev;
    prev = Number.isFinite(y) && x !== pole ? [x, y] : undefined;
    if (!prev || !prior || (pole !== undefined && prior[0] < pole && x > pole)) { path = undefined; continue; }
    const [x0, y0] = prior;
    if (Math.max(y, y0) < axes.yMin || Math.min(y, y0) > axes.yMax || !Number.isFinite(y - y0)) {
      path = undefined;
      continue;
    }
    function clipped(px: number, py: number): Pair {
      const visible = Math.max(axes.yMin, Math.min(axes.yMax, py));
      const cx = visible === py ? px : x0 + (x - x0) * ((visible - y0) / (y - y0));
      return [+cx.toPrecision(10), +visible.toPrecision(10)];
    }
    if (!path) { path = [clipped(x0, y0)]; paths.push(path); }
    path.push(clipped(x, y));
    if (y < axes.yMin || y > axes.yMax) path = undefined;
  }
  return paths;
}

export function samplePlot(axes: Axes, plot: GraphPlot) {
  const { xMin, xMax, yMin, yMax } = axes;
  const inside = (x: number, y: number) => x >= xMin && x <= xMax && y >= yMin && y <= yMax;
  const series: { label: string; tangent: boolean; paths: Pair[][] }[] = [];
  for (const curve of plot.curves) {
    const { family, coefficients: c, tangentAt: t } = curve;
    if (!c.length || c.length > 7 || c.some(n => !Number.isFinite(n) || Math.abs(n) > 10000) ||
        (family !== "polynomial" && (c.length !== 4 || !c[0] || !c[1]))) invalid("Use bounded coefficients for this function family.");
    if ((family === "sin" || family === "cos") && Math.abs(c[1]!) * (xMax - xMin) > 24 * Math.PI) {
      invalid("Zoom in to at most twelve oscillations.");
    }
    const boundary = family === "polynomial" ? undefined : -c[2]! / c[1]!;
    const xs = new Set(Array.from({ length: 257 }, (_, i) => i === 256 ? xMax : xMin + i * (xMax - xMin) / 256));
    if (boundary !== undefined && boundary > xMin && boundary < xMax) xs.add(boundary);
    if (boundary !== undefined && (family === "reciprocal" || family === "log")) {
      // Include the visible endpoints even if an entire branch leaves the
      // viewport between the last regular sample and the asymptote.
      for (const y of [yMin, yMax]) {
        const v = (y - c[3]!) / c[0]!;
        const x = ((family === "reciprocal" ? 1 / v : Math.exp(v)) - c[2]!) / c[1]!;
        if (x >= xMin && x <= xMax) xs.add(x);
      }
      for (let i = 1; i <= 16; i++) {
        const dx = (xMax - xMin) / 256 / 2 ** i;
        if (boundary - dx >= xMin && boundary - dx <= xMax) xs.add(boundary - dx);
        if (boundary + dx >= xMin && boundary + dx <= xMax) xs.add(boundary + dx);
      }
    }
    // Sample both sides densely near a vertical tangent. Keep the point
    // itself in the path, without manufacturing a finite tangent slope.
    if (family === "cbrt" && boundary !== undefined && boundary >= xMin && boundary <= xMax) {
      for (let i = 1; i < 16; i++) {
        const dx = (xMax - xMin) / 256 * (i / 16) ** 3;
        if (boundary - dx >= xMin) xs.add(boundary - dx);
        if (boundary + dx <= xMax) xs.add(boundary + dx);
      }
    }
    if (t != null) {
      const [y, slope] = at(curve, t);
      if (!inside(t, y) || !Number.isFinite(slope)) invalid("Choose a visible point with a finite derivative for the tangent.");
      xs.add(t);
      const line = paths(axes, [xMin, t, xMax], x => y + slope * (x - t));
      if (!line.length) invalid("The tangent is outside the graph.");
      series.push({ label: "Tangent at x = " + t, tangent: true, paths: line });
    }
    const stroke = paths(axes, [...xs].sort((a, b) => a - b), x => at(curve, x)[0],
      family === "reciprocal" ? boundary : undefined);
    if (!stroke.length) invalid("Choose a visible domain and range for each function.");
    series.push({ label: "y = " + formula(curve), tangent: false, paths: stroke });
  }
  if (plot.annotations.some(a => !inside(a.x, a.y) || !a.text.trim() || !a.text.isWellFormed() ||
      /[\u0000-\u001f<>]|https?:\/\//i.test(a.text))) invalid("Use short plain graph labels inside the axes.");
  return { series, annotations: plot.annotations, motion: plot.motion, extend: plot.extend };
}

export function checkPlot(axes: Axes, points: { movable: boolean }[], plot: GraphPlot) {
  if (!plotSchema.safeParse(plot).success || plot.motion.length !== points.length ||
      plot.motion.some((m, i) => (m === "fixed") === points[i]!.movable)) {
    invalid("Specify one motion per point, fixed only for immovable points.");
  }
  samplePlot(axes, plot);
}

// Sampling stays out of stored lessons, language model inputs and work
// submissions. The live view and historical work use the same coordinates.
export function presentedBoard(board: TutorBoard) {
  const reaction = reactionTable(board);
  if (reaction) return { ...board, reaction };
  if (!board.plot || !board.axes) return board;
  const { track, ...visible } = board;
  const drawing = samplePlot(board.axes, board.plot);
  if (!track) return { ...visible, drawing };
  const samples = tracePoints(board.plot.curves[0]!, track);
  return { ...visible, drawing: { ...drawing, track: { kind: track.kind, index: track.index, samples } } };
}

export function plotLabels(plot: GraphPlot) {
  return plot.curves.flatMap(c => ["y = " + formula(c), ...(c.tangentAt === null ? [] : ["Tangent at x = " + c.tangentAt])]);
}
