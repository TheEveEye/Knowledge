import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { DomainError, hash, normalizeName } from "./core.js";
import { checkPlot, plotSchema } from "./tutor-plot.js";

// This is the entire drawing and interaction vocabulary. It carries plain
// content and bounded data. The device owns layout, focus, editing and actions.
const plain = (length: number, min = 1) => z.string().trim().min(min).max(length)
  .refine(s => s.isWellFormed() && !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s) &&
    !/<\/?(?:script|iframe|object|embed|style)\b|(?:https?|javascript|file|data):\/\/|\\(?:input|include|href|url|def|require|newcommand)\b/iu.test(s));
const label = plain(72);
const option = plain(96);
const unit = plain(18, 0);
const number = z.number().min(-1e9).max(1e9);
const axis = z.strictObject({ label, min: number, max: number });
const graph = z.strictObject({
  kind: z.literal("graph"), x: axis, y: axis, style: z.enum(["points", "line", "bars"]),
  points: z.array(z.strictObject({ x: number, y: number, label: plain(30, 0) })).min(1).max(16),
});
const curve = plotSchema.shape.curves.element;
const functions = graph.extend({
  style: z.literal("function"),
  curves: z.array(z.union([
    curve.extend({ family: z.literal("polynomial") }),
    curve.extend({ family: curve.shape.family.exclude(["polynomial"]), coefficients: z.array(z.number()).length(4) }),
  ])).min(1).max(3),
  points: z.array(graph.shape.points.element).max(4),
  interaction: z.enum(["trace", "tangent", "area", "construct", "coefficient", "plot"]),
  coefficient: z.int().min(0).max(6).nullable(),
});
export const functionInstructions = [
  "For a mathematical function use graph style function, never a line joining samples. Supply 1–3 curves with only named anchors in points, usually []. Polynomial coefficients ascend in powers from the constant term, including zeros. Other families use [a,b,c,d] for a·f(bx+c)+d (radians, natural log). Set tangentAt null unless giving a fixed tangent.",
  "Choose trace for exploring values, tangent for a moving tangent and slope, area for shading an interval, or plot for a fixed curve with optional free point. For construct give one named anchor and a point field; the app joins the learner’s point to the anchor. Hide the desired line and slope when assessing them.",
  "For coefficient bind the single scale answer to one zero-based polynomial coefficient on the first curve, otherwise coefficient is null. Use point fields only for construct or plot. Exploration alone is not submitted. Ask for the actual decision in the fields. Never include a select field on functions.",
].join(" ");
const table = z.strictObject({
  kind: z.literal("table"), columns: z.array(plain(36)).min(2).max(4),
  rows: z.array(z.array(plain(64)).min(2).max(4)).min(1).max(8),
});
const atom = plain(4);
const model = z.strictObject({
  kind: z.literal("model"), groups: z.array(z.strictObject({
    label, tokens: z.array(atom).min(1).max(6), count: z.int().min(1).max(12),
  })).min(1).max(4),
});
const field = z.union([
  z.strictObject({ kind: z.literal("choice"), label, options: z.array(option).min(2).max(8) }),
  z.strictObject({ kind: z.literal("select"), label }),
  z.strictObject({ kind: z.literal("number"), label, unit }),
  z.strictObject({ kind: z.literal("count"), label, max: z.int().min(1).max(24), tokens: z.array(atom).max(6) }),
  z.strictObject({ kind: z.literal("scale"), label, unit, min: number, max: number, step: number.min(0.000001) }),
  z.strictObject({ kind: z.literal("text"), label }),
  z.strictObject({ kind: z.literal("order"), label, items: z.array(option).min(2).max(7) }),
  z.strictObject({ kind: z.literal("passage"), label, passage: plain(1400),
    excerpts: z.array(z.strictObject({ label: plain(48), quote: plain(200) })).min(2).max(7) }),
  z.strictObject({ kind: z.literal("point"), label, xStep: number.min(0.000001), yStep: number.min(0.000001) }),
]);

export const workspaceSchema = z.strictObject({
  scenario: plain(800).nullable(), prompt: plain(540),
  figure: z.union([graph, functions, table, model]).nullable(), fields: z.array(field).min(1).max(5),
});
export type Workspace = z.infer<typeof workspaceSchema>;
type Field = Workspace["fields"][number];
const index = z.int().min(0).max(4);
export const solutionSchema = z.strictObject({
  change: plain(350), caseKind: z.enum(["practice", "transfer"]),
  // Exact values use the same representation as device edits. An empty
  // key asks for semantic evaluation and admits multiple defensible answers.
  rules: z.array(z.strictObject({
    criterion: z.int().min(0), key: z.array(plain(80)).max(7), tolerance: z.number().min(0).max(1e6),
    reasoning: plain(650),
  })).min(1).max(5),
  fullCriteria: z.array(z.int().min(0)).max(5),
});
export type Solution = z.infer<typeof solutionSchema>;
// Constrain the model before generation. A requested figure can't be
// omitted and an older phone can't receive an unsupported function plot.
export function exerciseSchema(format: string, allowFunctions: boolean) {
  const figure = format === "function" ? functions : format === "table" ? table
    : format === "model" ? model.nullable()
    : format === "graph" ? (allowFunctions ? z.union([graph, functions]) : graph)
    : allowFunctions ? workspaceSchema.shape.figure : z.union([graph, table, model]).nullable();
  // Choose the new decision before writing the scenario. Keep the saved
  // solution and learner-facing shape compatible with existing sessions.
  return z.strictObject({
    change: solutionSchema.shape.change,
    workspace: workspaceSchema.extend({ figure }),
    solution: solutionSchema.omit({ change: true }),
  }).transform(({ change, workspace, solution }) => {
    // Drop unsupported credit without discarding the entire exercise.
    // Actual rules still have to pass validation and independent review.
    const fullCriteria = solution.fullCriteria.filter(i => solution.rules.some(r => r.criterion === i));
    return { workspace, solution: { change, ...solution, fullCriteria } };
  });
}
export const draftSchema = z.array(z.array(z.string().max(4000).refine(s => s.isWellFormed() && !s.includes("\0"))).max(7)).min(1).max(5);
export type Draft = z.infer<typeof draftSchema>;
export const helpSchema = z.strictObject({
  message: plain(800), helped: z.array(index).min(1).max(5), solved: z.boolean(),
});
export const assessmentSchema = z.strictObject({
  feedback: plain(650), findings: z.array(z.strictObject({
    result: z.enum(["met", "partial", "contradicted", "unclear"]),
    reason: plain(340), quote: plain(200).nullable(),
  })).min(1).max(5),
});
export type Assessment = z.infer<typeof assessmentSchema>;
export const reviewSchema = z.strictObject({
  supported: z.boolean(), solvable: z.boolean(), novelty: z.enum(["repeat", "new_case", "new_reasoning"]), keysCorrect: z.boolean(),
  revealsAnswer: z.boolean(), fullCriteria: solutionSchema.shape.fullCriteria, issue: z.string().max(400).nullable(),
});

function invalid(message: string): never { throw new DomainError("INVALID_PRACTICE", message); }
const distinct = (items: string[]) => new Set(items.map(normalizeName)).size === items.length;
const nearInteger = (v: number) => Number.isFinite(v) && Math.abs(v - Math.round(v)) < 1e-6;
function grid(min: number, max: number, step: number) {
  const ticks = (max - min) / step;
  // Every tick must round-trip through the phone's eight-place decimal
  // serialization. Reject grids too fine relative to a large offset.
  return [min, max, step].every(n => Number(n.toFixed(8)) === n) &&
    Math.max(Math.abs(min), Math.abs(max)) * Number.EPSILON < step * 1e-7 &&
    step >= 0.000001 && Math.round(ticks) >= 1 && Math.round(ticks) <= 1000 && nearInteger(ticks);
}
export function taskKey(w: Workspace) {
  return hash([normalizeName(w.scenario ?? ""), normalizeName(w.prompt), w.figure,
    w.fields.map(f => f.kind === "passage" ? normalizeName(f.passage) : f.kind)]);
}

// Answers on the wire use a locale-independent decimal point and zero-based
// indices. Never accept device-authored options, scoring flags or task changes.
const decimal = (s: string) => s.length <= 30 && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(s) && Math.abs(Number(s)) <= 1e9;
const which = (s: string, count: number) => /^(?:[0-9]|1[0-5])$/u.test(s) && Number(s) < count;
function observations(figure: Workspace["figure"]): string[] {
  if (figure?.kind === "graph") {
    return figure.points.map(p => [p.label, figure.x.label + " " + p.x, figure.y.label + " " + p.y].filter(Boolean).join(" · "));
  }
  if (figure?.kind === "table") {
    return figure.rows.map(row => row.map((value, i) => figure.columns[i] + " " + value).join(" · "));
  }
  return [];
}
function valid(f: Field, a: string[], figure: Workspace["figure"], partial: boolean) {
  if (!a.length) return partial;
  if (f.kind === "order") return a.length === f.items.length && new Set(a).size === a.length && a.every(s => which(s, f.items.length));
  if (f.kind === "point") return figure?.kind === "graph" && a.length === 2 && a.every((s, i) => {
    const { min, max } = i ? figure.y : figure.x;
    return decimal(s) && +s >= min && +s <= max && nearInteger((+s - min) / (i ? f.yStep : f.xStep));
  });
  const s = a[0];
  if (a.length !== 1 || s === undefined) return false;
  switch (f.kind) {
    case "choice": return which(s, f.options.length);
    case "select": return which(s, observations(figure).length);
    case "passage": return which(s, f.excerpts.length);
    case "number": return partial ? s.length <= 80 : decimal(s);
    case "count": return /^(0|[1-9]\d?)$/u.test(s) && +s <= f.max;
    case "scale": return decimal(s) && +s >= f.min && +s <= f.max && nearInteger((+s - f.min) / f.step);
    case "text": return partial || s.trim().length > 0;
  }
}

export function validateDraft(w: Workspace, draft: Draft, partial = false) {
  if (draft.length !== w.fields.length || !w.fields.every((f, i) => valid(f, draft[i]!, w.figure, partial))) {
    throw new DomainError("INVALID_ANSWER", "Check each response and finish any missing parts before submitting.");
  }
}

export function validateWorkspace(w: Workspace) {
  const { fields, figure } = w;
  if (!distinct(fields.map(f => f.label))) invalid("Give each field a distinct label.");
  if (figure?.kind === "graph") {
    const { x, y, points, style } = figure;
    if (![x.min, x.max, y.min, y.max, ...points.flatMap(p => [p.x, p.y])].every(n => Number(n.toFixed(8)) === n) ||
      [x, y].some(a => a.max - a.min < 1e-7 || a.max - a.min < Math.max(Math.abs(a.min), Math.abs(a.max)) * 1e-12)) {
      invalid("Rescale the axes and values to readable units with at most eight decimal places.");
    }
    if (x.min >= x.max || y.min >= y.max || points.some((p, i) =>
      p.x < x.min || p.x > x.max || p.y < y.min || p.y > y.max || p.label.includes("\0") ||
      (style !== "points" && style !== "function" && i > 0 && p.x <= points[i - 1]!.x)) ||
      (style === "bars" && (y.min > 0 || y.max < 0))) invalid("Use increasing axes and visible graph data. Order bars and lines by x. Include zero for bars.");
    if (figure.style === "function") {
      const { curves, interaction, coefficient } = figure;
      const first = curves[0]!;
      const scales = fields.filter(f => f.kind === "scale");
      const point = fields.some(f => f.kind === "point");
      if (fields.some(f => f.kind === "select") || points.some(p => !p.label.trim()) ||
          interaction === "construct" && (!point || points.length !== 1 || curves.some(c => c.tangentAt !== null)) ||
          point && interaction !== "construct" && interaction !== "plot") invalid("Use a point and one anchor for construction, or a point on a fixed plot. Do not select samples.");
      if (interaction === "coefficient" ? (coefficient === null || first.family !== "polynomial" ||
          coefficient >= first.coefficients.length || scales.length !== 1 || Math.max(Math.abs(scales[0]!.min), Math.abs(scales[0]!.max)) > 10000)
        : coefficient !== null) invalid("Bind one scale to an existing polynomial coefficient only in coefficient mode.");
      if (interaction === "area" && (y.min > 0 || y.max < 0)) invalid("Include the horizontal axis when shading an area.");
      try {
        checkPlot({ xMin: x.min, xMax: x.max, yMin: y.min, yMax: y.max, step: 1 }, [],
          { curves, motion: [], annotations: [], extend: false });
      } catch (error) {
        if (error instanceof DomainError) invalid(error.message);
        throw error;
      }
    }
  }
  if (figure?.kind === "table" && (!distinct(figure.columns) || figure.rows.some(r => r.length !== figure.columns.length))) invalid("Use one value per column.");
  if (figure?.kind === "model" && !distinct(figure.groups.map(g => g.label))) invalid("Use distinct model group labels.");
  if (fields.filter(f => f.kind === "point" || f.kind === "select").length > 1 ||
    fields.filter(f => f.kind === "passage").length > 1) invalid("Use at most one figure interaction and one passage.");
  for (const f of fields) {
    if (f.kind === "select") {
      const options = observations(figure);
      if (options.length < 2 || !distinct(options) || figure?.kind === "graph" &&
        new Set(figure.points.map(p => p.x + "," + p.y)).size !== options.length) {
        invalid("For select, provide at least two distinct table rows or graph points in separate positions.");
      }
    }
    if (f.kind === "choice" && !distinct(f.options) || f.kind === "order" && !distinct(f.items)) invalid("Use distinct choices.");
    if (f.kind === "passage") {
      const excerpts = f.excerpts.map(e => e.quote);
      if (!distinct(excerpts) || !distinct(f.excerpts.map(e => e.label)) || excerpts.some(q => f.passage.split(q).length !== 2)) {
        invalid("Each distinct excerpt must appear exactly once, verbatim.");
      }
    }
    if (f.kind === "scale" && !grid(f.min, f.max, f.step) || f.kind === "point" && (figure?.kind !== "graph" ||
      !grid(figure.x.min, figure.x.max, f.xStep) || !grid(figure.y.min, figure.y.max, f.yStep))) invalid("Make each range exactly divisible into 1–1000 steps.");
  }
}

export function validateExercise(goal: LearningObjective, w: Workspace, solution: Solution, seen: Set<string>) {
  if (seen.has(taskKey(w))) invalid("Choose a genuinely new problem.");
  validateWorkspace(w);
  const { fields, figure } = w;
  if (solution.rules.length !== fields.length) invalid("Give each field one rule, in order.");
  for (const [i, f] of fields.entries()) {
    const rule = solution.rules[i]!;
    if (!goal.criteria[rule.criterion]) invalid("Each field must address a supplied zero-based criterion.");
    if ((f.kind === "text" && rule.key.length) || (rule.key.length && !valid(f, rule.key, figure, false)) ||
      (!rule.key.length && !["text", "passage", "choice", "order", "select"].includes(f.kind)) ||
      (rule.tolerance && (f.kind !== "number" || Number(rule.tolerance.toFixed(12)) !== rule.tolerance))) {
      invalid("Supply a reachable exact key for each closed field. Only numbers accept tolerance, up to 12 decimal places. Text requires an empty key.");
    }
    if (f.kind === "order" && rule.key.every((a, j) => a === String(j)) && rule.key.length) invalid("Shuffle the items so the correct order is not supplied.");
    if (figure?.kind === "graph" && figure.style === "function" && figure.interaction === "construct" && f.kind === "point") {
      const anchor = figure.points[0]!;
      if (Number(rule.key[0]) === anchor.x && Number(rule.key[1]) === anchor.y) {
        invalid("The second construction point must differ from the anchor.");
      }
    }
  }
}

export function describeDraft(w: Workspace, draft: Draft) {
  return w.fields.map((field, i) => {
    const values = draft[i]!;
    const answer = !values.length ? null : field.kind === "choice" ? field.options[+values[0]!]!
      : field.kind === "select" ? observations(w.figure)[+values[0]!]!
      : field.kind === "passage" ? field.excerpts[+values[0]!]!.quote
      : field.kind === "order" ? values.map(v => field.items[+v]!).join(" → ") : values.join(", ");
    return { label: field.label, answer };
  });
}
// Compare the submitted decimal strings at the declared precision. A
// floating point epsilon can both reward near misses and reject boundary
// values of a legitimate rounding interval.
function decimalUnits(value: string) {
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const magnitude = BigInt((whole || "0") + fraction.padEnd(30, "0"));
  return value.startsWith("-") ? -magnitude : magnitude;
}

export function exactMatches(w: Workspace, solution: Solution, draft: Draft) {
  return solution.rules.map(({ key, tolerance }, i) => {
    if (!key.length) return null;
    const field = w.fields[i]!;
    return key.every((part, j) => {
      const value = draft[i]![j]!;
      if (field.kind === "number") {
        const difference = decimalUnits(part) - decimalUnits(value);
        return (difference < 0n ? -difference : difference) <= decimalUnits(tolerance.toFixed(12));
      }
      if (field.kind === "scale" || field.kind === "point") {
        const step = field.kind === "scale" ? field.step : j === 0 ? field.xStep : field.yStep;
        // Both keys and submissions are already constrained to valid ticks.
        return Math.abs(+part - +value) < step / 2;
      }
      return value === part;
    });
  });
}
export function validateAssessment(w: Workspace, draft: Draft, matches: (boolean | null)[], assessment: Assessment) {
  if (assessment.findings.length !== w.fields.length) invalid("Assess each field once in display order.");
  const descriptions = describeDraft(w, draft);
  for (const [i, finding] of assessment.findings.entries()) {
    if (matches[i] !== null && (finding.result === "met") !== matches[i] && finding.result !== "unclear") invalid("Respect the verified exact checks. Mark a flawed key unclear.");
    if (finding.quote && !descriptions[i]?.answer?.includes(finding.quote)) invalid("Quote the matching response verbatim.");
    if (w.fields[i]?.kind === "text" && finding.result === "met" && !finding.quote) invalid("Cite the student's exact words for credit.");
  }
}
