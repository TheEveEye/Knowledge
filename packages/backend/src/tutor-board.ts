import { canvasDefaults, canvasReadings } from "./tutor-canvas-controls.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { JSONObject, ObjectiveActivity } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { functionInstructions, workspaceSchema } from "./practice-workspace.js";
import { activityInstructions, activityReadings, activityState, activityUI, emptyActivity, validateActivity, validateActivityState } from "./tutor-activity.js";
import { canBalance, reactionReadings, reactionTable, validCoefficients } from "./tutor-reaction.js";
import { checkPlot, onTrack, plotInstructions, plotSchema, validateConstruction, type CurveTrack } from "./tutor-plot.js";
import { checkSketch, type TutorSketch } from "./tutor-sketch.js";

// Keep the generated shape in the strict Structured Outputs subset. The server
// owns the board ID, the allowed dimensions and which fields can be edited.
const position = z.strictObject({ x: z.number(), y: z.number() });
const bounds = z.strictObject({
  xMin: z.number(), xMax: z.number(), yMin: z.number(), yMax: z.number(), step: z.number(),
});
const boardContent = z.strictObject({
  kind: z.enum(["prompt", "graph", "table", "steps", "diagram", "connections", "passage", "equation", "canvas", "activity"]),
  title: z.string(), instructions: z.string(),
  items: z.array(z.strictObject({ label: z.string(), detail: z.string() })),
  columns: z.array(z.string()), rows: z.array(z.array(z.string())),
  points: z.array(position.extend({ label: z.string(), movable: z.boolean() })),
  edges: z.array(z.strictObject({ from: z.number(), to: z.number() })),
  showSlopes: z.boolean(),
  axes: bounds.nullable(),
  plot: plotSchema.nullable(),
});
type GeneratedBoard = z.output<typeof boardContent> & {
  ui?: NonNullable<ObjectiveActivity["ui"]>;
  // Only for a client that requested a spatial illustration. The ordinary
  // diagram item list remains available as a text alternative.
  sketch?: TutorSketch;
};
// Expose only fields the chosen kind can use. The persisted board shape
// remains identical, including defaults required by earlier clients.
const boardHeader = { title: z.string().min(1).max(100), instructions: z.string().min(1).max(360) };
const selectable = z.array(z.strictObject({ label: z.string().min(1).max(120), detail: z.string().max(360) })).min(1).max(10);
const graph = z.strictObject({
  ...boardHeader, kind: z.enum(["graph"]), points: z.array(position.extend({
    label: z.string().min(1).max(8), movable: z.boolean(),
  })).min(1).max(10),
  edges: boardContent.shape.edges.max(12), axes: bounds, plot: boardContent.shape.plot, showSlopes: z.boolean(),
});
const table = z.strictObject({
  ...boardHeader, kind: z.enum(["table"]), columns: z.array(z.string().min(1).max(60)).min(1).max(5),
  rows: z.array(z.array(z.string().max(120)).min(1).max(5)).min(1).max(8),
});
const lines = z.strictObject({
  ...boardHeader, kind: z.enum(["steps", "equation", "passage"]), items: selectable,
});
const diagram = z.strictObject({
  ...boardHeader, kind: z.enum(["diagram"]), items: selectable, edges: boardContent.shape.edges.max(12),
});
const connections = z.strictObject({
  ...boardHeader, kind: z.enum(["connections"]), items: z.array(z.strictObject({
    label: z.string().min(1).max(60), detail: z.string().max(360),
  })).min(2).max(6),
});
const interactive = z.strictObject({ ...boardHeader, kind: z.enum(["activity"]), ui: activityUI });
const workspace = z.strictObject({
  ...boardHeader, kind: z.literal("workspace"), workspace: workspaceSchema.omit({ prompt: true }),
});
const blank = z.strictObject({ ...boardHeader, kind: z.enum(["canvas"]) });
const plain = z.strictObject({ ...boardHeader, kind: z.enum(["prompt", "canvas"]) });

type Surface = Exclude<GeneratedBoard["kind"], "prompt">;

// A prediction with a reveal needs the canvas controls. Ordinary function
// tracing and point construction still use the mathematical graph editor.
export function requestsCanvasInteraction(text: string) {
  return /\b(?:interactive|switch|toggle|animate|animated|reveal|compare|predict\w*|forecast\w*)\b/iu.test(text) &&
    /\b(?:layers?|paths?|routes?|scenes?|forgetting curve|time series|prediction graph|forecast graph|missing (?:point|observation)|equal intervals?)\b/iu.test(text);
}

// Narrow only an explicit, unambiguous representation request. The model
// keeps its choice of representation during an open teaching exchange.
export function requestedSurface(text: string, activities: boolean, workspaces = false): Surface | undefined {
  if (activities && workspaces && /^(?:please )?(?:let me|can i|could i|i'd like to) (?:just )?(?:select|tap|pick|choose|highlight) (?:a |an |the )?(?:excerpt|phrase|row|data point|bar)(?: here| on (?:the |this )?(?:graph|chart|table|passage)| myself| please)?[.!?]*$/iu.test(text.trim())) return "activity";
  if (!/\b(?:show|draw|plot|display|make|build|create|give|put|open|see|write|sketch|zeig\w*|zeichne\w*)\b/iu.test(text) ||
      /\b(?:don't|don’t|do not|without|instead of|not|ohne|nicht)\b/iu.test(text)) return;
  if (requestsCanvasInteraction(text)) return "diagram";
  // Keep the existing graph board for plain sketches and ink.
  if (activities && workspaces && /\b(?:function|parabola|tangent|polynomial|curve|integral|graph|plot)\b/iu.test(text) &&
      /\b(?:interactive|trace|slider|adjust|shad(?:e|ing)|moving tangent|vary|coefficient)\b/iu.test(text)) return "activity";
  if (activities && workspaces && (
    /\b(?:interactive|selectable|tappable)\s+(?:data\s+)?(?:tables?|passages?|excerpts?|charts?|bar graphs?|scatter ?plots?)\b/iu.test(text) ||
    /\b(?:tap|pick|choose|select|highlight|selectable)\b.{0,55}\b(?:rows?|bars?|data points?|graph points?|excerpts?|phrases?)\b/iu.test(text) ||
    /\b(?:table|passage|graph|chart)\b.{0,65}\b(?:stepper|slider|tap|choose|select|highlight|pick)\b/iu.test(text)
  )) return "activity";
  const surfaces: [Surface, RegExp][] = [
    ["graph", /\b(?:graph(?:s|en)?|plot|coordinate plane)\b/iu],
    ["table", /\b(?:tables?|tabelle)\b/iu],
    ["diagram", /\b(?:diagrams?|flowcharts?|diagramm)\b/iu],
    ["connections", /\b(?:editable links|connect(?:ing)? (?:the )?ideas|build (?:the )?connections)\b/iu],
    ["canvas", /\b(?:blank (?:board|page)|canvas|sketchpad|whiteboard)\b/iu],
    ["passage", /\b(?:passage|selectable (?:lines|text))\b/iu],
    ["equation", /\b(?:equations?|formulas?|formulae|formeln?|gleichung(?:en)?)\b/iu],
    ["activity", /\b(?:interactive (?:activity|model|exercise|workspace|question)|movable pieces|sorting task|builder|steppers?|sliders?)\b/iu],
  ];
  const selected = surfaces.filter(([, phrase]) => phrase.test(text));
  const kind = selected.length === 1 ? selected[0]![0] : undefined;
  return kind === "activity" && !activities ? undefined : kind;
}

export function boardDraft(activities: boolean, visualOnly = false, surface?: Surface, workspaces = false) {
  switch (surface) {
    case "graph": return graph;
    case "table": return table;
    case "diagram": return diagram;
    case "connections": return connections;
    case "activity": if (activities) return workspaces ? z.union([interactive, workspace]) : interactive; break;
    case "canvas": return blank;
    case "equation": case "passage": case "steps": return lines.extend({ kind: z.enum([surface]) });
  }
  return z.union([visualOnly ? blank : plain, lines, diagram, connections, graph, table,
    ...(activities ? [interactive] : []), ...(activities && workspaces ? [workspace] : [])]);
}
export function boardOutput(activities: boolean, visualOnly = false, surface?: Surface, workspaces = false) {
  return boardDraft(activities, visualOnly, surface, workspaces).transform((content): GeneratedBoard => {
    const empty = { items: [], columns: [], rows: [], points: [], edges: [], axes: null, plot: null, showSlopes: false };
    if (content.kind !== "workspace") return { ...empty, ...content };
    const { instructions, title, workspace } = content;
    return { ...empty, kind: "activity", title, instructions, ui: {
      pieces: [], groups: [], fields: [], layout: "list", links: "none", workspace: { ...workspace, prompt: instructions },
    } };
  });
}
export const generatedBoardSchema = boardOutput(true, false, undefined, true);
export const tutorPointerSchema = z.strictObject({
  kind: z.enum(["item", "point", "row"]), index: z.number().int().min(0).max(9),
});
export const boardEditSchema = z.strictObject({
  kind: z.enum(["addStep", "addRow", "revealSlopes"]), values: z.array(z.string()),
});
export type TutorBoardEdit = z.output<typeof boardEditSchema>;
export type TutorPointer = z.output<typeof tutorPointerSchema>;

export function pointerOptions(current: TutorBoard | null, create: boolean, surface?: Surface) {
  if (create && !surface) return tutorPointerSchema;
  const permitted = new Set<TutorPointer["kind"]>();
  for (const kind of [current?.kind, create && surface]) {
    if (kind === "graph") permitted.add("point");
    else if (kind === "table") permitted.add("row");
    else if (kind && kind !== "canvas" && kind !== "activity" && kind !== "prompt") permitted.add("item");
  }
  return permitted.size ? tutorPointerSchema.extend({ kind: z.enum([...permitted]) }) : null;
}
// Previously issued boards already disclosed slopes. Preserve that when
// resuming an old problem, including the assistance the learner received.
export type TutorBoard = Omit<GeneratedBoard, "showSlopes" | "plot"> & {
  id: string; showSlopes?: boolean; pointer?: TutorPointer | null; plot?: GeneratedBoard["plot"];
  track?: CurveTrack;
  // Only the server attaches a learner field to the revealed prefix of
  // a worked example. Never part of the model's ordinary board schema.
  progression?: { index: number; count: number };
};

// User input is parsed independently from the generated board. In particular,
// never accept a replacement task, graph scale or movable flag from the client.
function validText(value: string) { return !value.includes("\0") && value.isWellFormed(); }
const unit = z.number().min(0).max(1);
export const boardWorkSchema = z.strictObject({
  canvas: z.array(z.int().min(-1).max(1000)).max(8).optional(),
  activity: activityState.optional(),
  points: z.array(position).max(10),
  cells: z.array(z.array(z.string().max(120).refine(validText)).max(5)).max(8),
  selected: z.array(z.number().int().min(0).max(9)).max(10),
  links: z.array(z.strictObject({ from: z.number().int().min(0).max(5), to: z.number().int().min(0).max(5) })).max(12).optional(),
  strokes: z.array(z.array(z.strictObject({ x: unit, y: unit })).min(1).max(200)).max(80),
});
export type TutorBoardWork = z.output<typeof boardWorkSchema>;

// An autosave can be newer than the last exchange. Keep a separate reference
// for what was discussed, without copying drawings into model context.
export type BoardSnapshot = Omit<TutorBoardWork, "strokes"> & {
  boardID: string; version: number; strokeCount: number;
};

export function boardSnapshot(board: TutorBoard, work: TutorBoardWork, version: number): BoardSnapshot {
  const { strokes, ...values } = work;
  return { ...values, boardID: board.id, version, strokeCount: strokes.length };
}

// Exercise preparation and the actual lesson use exactly the same board.
export function openingBoard(task: ObjectiveActivity): TutorBoard {
  const graph = task.kind === "graph";
  const specification = task.graph;
  if (specification) validateConstruction(specification, task.points);
  if ((!graph && specification) || (specification && specification.construction !== "none" &&
      !specification.plot.motion.some(m => m !== "fixed"))) invalid("A construction needs an editable graph.");
  // A goal title can name the very relationship the learner is asked
  // to discover. Do not print it above the exercise.
  const title = { graph: "Graph", canvas: "Sketch", passage: "Passage", connections: "Connections", prompt: "Question",
    activity: "Activity" }[task.kind];
  const content: GeneratedBoard = {
    kind: task.kind, title, instructions: task.prompt,
    ...(task.ui && { ui: task.ui }),
    axes: graph ? specification?.axes ?? { xMin: -10, xMax: 10, yMin: -10, yMax: 10, step: 1 } : null,
    plot: specification?.plot ?? null,
    points: task.points.map((p, index) => ({ ...p, label: index ? "B" : "A",
      movable: specification?.plot.motion[index] !== "fixed" })),
    // Reference points on a function do not by themselves define a
    // segment. The analytic tangent, if requested, is already drawn.
    edges: graph && !(specification?.plot.curves.length && specification.plot.motion.every(m => m === "fixed"))
      ? [{ from: 0, to: 1 }] : [], showSlopes: false,
    items: task.labels.map(label => ({ label, detail: "" })), columns: [], rows: [],
  };
  validateGeneratedBoard(content);
  return { ...content, id: randomUUID() };
}

// A learner can bring a segment, not a model-generated board or a rubric.
// The server supplies all labels, movement rules, bounds and edge identity.
export const problemGraphSchema = z.strictObject({
  extent: z.union([z.literal(10), z.literal(100), z.literal(1000)]),
  points: z.array(position).length(2), showSlopes: z.boolean(),
}).refine(value => value.points.every(p => Math.max(Math.abs(p.x), Math.abs(p.y)) <= value.extent));

export function problemGraph(input: z.output<typeof problemGraphSchema>, strokes: TutorBoardWork["strokes"]) {
  const { extent, points, showSlopes } = input;
  const content: GeneratedBoard = {
    kind: "graph", title: "Your graph", instructions: "Drag A or B, or tap a point to enter coordinates.",
    items: [], columns: [], rows: [], showSlopes, plot: null,
    axes: { xMin: -extent, xMax: extent, yMin: -extent, yMax: extent, step: extent / 10 },
    points: points.map((point, index) => ({ ...point, label: index ? "B" : "A", movable: true })),
    edges: [{ from: 0, to: 1 }],
  };
  validateGeneratedBoard(content);
  const board: TutorBoard = { ...content, id: randomUUID() };
  return { board, work: { ...initialWork(board), strokes } };
}

/** Rebase pre-question adjustments. These are givens of the student's
 * problem and can never be submitted as a solution just by clicking Check. */
export function graphAtFirstQuestion(board: TutorBoard, work: TutorBoardWork) {
  if (board.kind !== "graph") return { board: null, work: null };
  validateWork(board, work);
  const points = board.points.map((point, index) => ({ ...point, ...work.points[index]! }));
  const rebased = { ...board, id: randomUUID(), points };
  return { board: rebased, work: { ...initialWork(rebased), strokes: work.strokes } };
}

// The ordinary teacher needs the semantics of each available surface.
// Detailed layout instructions stay with validated builders and specialist
// requests. No additional model call is needed to choose a representation.
export function boardInstructions(activities: boolean, options: { visual?: boolean; surface?: Surface | undefined; edits: TutorBoardEdit["kind"][]; workspaces?: boolean }) {
  const { surface, edits } = options;
  const can = (kind: Surface) => !surface || surface === kind;
  return [
    !surface && !options.visual && "For a verbal task set board.kind to prompt. In text (≤360 characters), put all givens and constraints first, then end with one clear question or direct action. Use a visual when it helps the learner decide.",
    "Keep instructions self-contained. Preserve work and hide requested answers. Plain labels. Use Unicode or LaTeX inside \\(…\\) for notation, no code, macros or links.",
    can("canvas") && "Canvas supports freehand drawing.",
    (!surface || ["steps", "equation", "passage", "diagram"].includes(surface)) && "Steps, notation, passages and fixed diagrams select whole items. Selection alone cannot show reasoning.",
    can("connections") && "Connections build directed links between distinct labels. Define the relation. Preserve causal direction and uncertainty.",
    can("table") && "Tables use distinct columns, equal row widths and blank answer cells. Reaction steppers require neutral formulas, → before the first product and one row of integer strings 1–12.",
    can("graph") && "Label graph points distinctly within axes. Lock givens. Coordinates are visible. Hide slopes unless intentionally revealing them.",
    can("graph") && (surface === "graph" ? plotInstructions : "If plotting, give motion per point. Polynomial coefficients ascend from the constant. Other curves use [a,b,c,d] for a·f(bx+c)+d. A point and slope alone do not determine a curve."),
    activities && can("activity") && (surface === "activity" ? activityInstructions :
      "Activity supports grouping, ordering, links within groups and fields. Specify the requested state. Use links only when meaningful. Allow room without disclosing answers."),
    activities && can("activity") && options.workspaces &&
      "Use workspace across any subject to combine an optional scenario and graph, small table or token model with 1–3 labelled decisions. Prefer workspace for interactive charts, tables, comparisons or text evidence. Make the task fit a phone. Keep instructions short. Use Unicode, no markup or links. Hide answers.",
    activities && can("activity") && options.workspaces &&
      "Pair choices to compare cases. A passage field highlights one of its verbatim unique excerpts. Add text to ask why. Use order with shuffled items, number with units, count with tokens for a live group model ([] for just a count), scale for a stepped value. Use one select field to choose a visible table row or plotted observation, or one point to place on a graph. Steps divide the range exactly.",
    activities && can("activity") && options.workspaces && functionInstructions,
    surface !== "canvas" && surface !== "activity" && "Use zero-based indices. Revealing highlights and values supply help.",
    edits.includes("addStep") && "addStep needs [label, detail].",
    edits.includes("addRow") && "addRow needs a value per column.",
    edits.includes("revealSlopes") && "revealSlopes takes [] after a request or attempt.",
    edits.length && "Edit the existing board or make a new one, never both.",
  ].filter(Boolean).join("\n");
}

function invalid(message: string): never { throw new DomainError("INVALID_TUTOR_BOARD", message); }

export function availableEdits(board: TutorBoard, work: TutorBoardWork): TutorBoardEdit["kind"][] {
  if (board.progression) return [];
  if (board.kind === "graph" && board.showSlopes === false && board.edges.length) return ["revealSlopes"];
  // Appending content would change the surface under an existing annotation.
  if (work.strokes.length) return [];
  if ((board.kind === "equation" || board.kind === "steps") && board.items.length < 10) return ["addStep"];
  if (board.kind === "table" && board.rows.length < 8 && !reactionTable(board)) return ["addRow"];
  return [];
}

/** Only the server builds a revision. The model cannot replace existing
 * items, move a student's points, rewrite answers, or manufacture a selection. */
export function editBoard(board: TutorBoard, work: TutorBoardWork, edit: TutorBoardEdit): GeneratedBoard {
  if (!availableEdits(board, work).includes(edit.kind)) invalid("Choose an availableEdit for this board or set edit=null.");
  const { id: _id, pointer: _pointer, ...content } = board;
  const next = { ...content, plot: board.plot ?? null, showSlopes: board.showSlopes ?? board.kind === "graph" };
  if (edit.kind === "addStep") {
    if (edit.values.length !== 2) invalid("For addStep provide a label and detail. Use an empty detail if unnecessary.");
    const [label, detail] = edit.values;
    if (board.items.some(i => i.label.trim() === label!.trim() && i.detail.trim() === detail!.trim())) {
      invalid("That step is already on the board. Point to it instead.");
    }
    next.items = [...board.items, { label: label!, detail: detail! }];
  } else if (edit.kind === "addRow") {
    if (edit.values.length !== board.columns.length) invalid("Add one value per existing column.");
    next.rows = [...board.rows, edit.values];
  } else {
    if (edit.values.length) invalid("Use values=[] to show the slopes calculated by the app.");
    next.showSlopes = true;
  }
  validateGeneratedBoard(next);
  return next;
}

export function validatePointer(board: GeneratedBoard | TutorBoard | null, pointer: TutorPointer | null): void {
  if (!pointer) return;
  if (board?.sketch) invalid("Use pointer=null for a notebook sketch.");
  const targets = !board ? 0 : pointer.kind === "point"
    ? board.kind === "graph" ? board.points.length : 0
    : pointer.kind === "row" ? board.kind === "table" ? board.rows.length : 0
      : board.items.length;
  if (!Number.isInteger(pointer.index) || pointer.index < 0 || pointer.index >= targets) {
    invalid("Point only at a visible item, graph point or table row by its zero-based index. Otherwise use pointer=null.");
  }
}
export function checkRequestedInteraction(board: GeneratedBoard | TutorBoard, text: string) {
  if (board.kind === "prompt" && /\b(?:draw|sketch|plot)\s+(?:me |us |out )?(?:a |an |the |your |how |what )(?!(?:conclusion|inference|comparison|distinction|parallel between)\b)/i.test(text)) {
    invalid("Provide a canvas or interactive graph before inviting the learner to draw.");
  }
  if (board.kind === "connections" && /\b(?:drag|highlight|reorder|shuffle)\s+(?:the |a |these )?(?:nodes?|cards?|arrows?|items?|ideas?|boxes|words?)\b/i.test(text)) {
    invalid("Let the learner connect the ideas by tapping a source and choosing a destination. The nodes cannot be moved or highlighted.");
  }
  if ((board.kind === "prompt" || board.kind === "canvas" || board.sketch) &&
    /\b(?:select|tap|highlight|click|drag)\s+(?:the |a |one |these |both )?(?:correct |first |second )?(?:items?|lines?|nodes?|labels?|points?|arrows?|boxes?|cells?|phrases?)\b/i.test(text)) {
    invalid("This task has no selectable items or movable points. Ask for a spoken explanation or a sketch.");
  }
  if (board.kind === "activity" && /\b(?:drag|swipe|pinch|rotate)\b/iu.test(text)) {
    invalid("Activity controls use taps. Use add, move, link or select, without prescribing unsupported gestures.");
  }
  const canMove = board.kind === "graph" && board.points.some(p => p.movable) ||
    board.kind === "activity" && (!!board.ui?.pieces.length ||
      !!board.ui?.workspace?.fields.some(f => f.kind === "order" || f.kind === "point"));
  if (board.kind === "graph") {
    for (const match of text.matchAll(/\b(?:drag|move)\s+(?:the\s+)?(?:point\s+)?([\p{L}\d_]{1,8})(?=\s+(?:to|up|down|left|right|along|until|by|so)\b)/giu)) {
      if (board.points.some(p => !p.movable && p.label.trim() === match[1])) {
        invalid("That point is fixed. Ask about it or invite the student to move an editable point.");
      }
    }
  }
  if (!canMove && /\b(?:drag(?: and drop)?|(?:re)?arrange|reorder|reconnect|move|shuffle|sort)\s+(?:or (?:describe|explain) )?(?:(?:these|the|your|those|both|each|a|an|two|three|four|following|given)\s+){0,3}(?:links?|arrows?|edges?|items?|points?|labels?|nodes?|lines?|cards?|steps?|boxes|blocks?|tiles?|statements?|events?|words?|pieces?|parts?|sentences?|entries|phrases?|rows?)\b/i.test(text)) {
    invalid("These items and links are fixed. Invite the learner to talk, select or draw. Do not ask them to move or arrange anything.");
  }
}
function inside(axes: GeneratedBoard["axes"], point: z.output<typeof position>) {
  return axes !== null && point.x >= axes.xMin && point.x <= axes.xMax && point.y >= axes.yMin && point.y <= axes.yMax;
}

/** Semantic checks run inside structured() so the model can repair its board. */
export function validateGeneratedBoard(board: GeneratedBoard): void {
  const { kind, axes, points, edges, columns, rows, items } = board;
  function text(value: string, limit: number, label: string, blank = false) {
    if (/<\/?(?:script|iframe|object|embed|style)\b|\\(?:input|include|href|url|def|require|newcommand)\b/iu.test(value)) {
      invalid("Use only plain labels and supported math notation on this board.");
    }
    if (!validText(value) || value.length > limit || (!blank && !value.trim())) {
      invalid(`Use ${blank ? "0" : "1"}–${limit} characters for each ${label}.`);
    }
  }
  text(board.title, 100, "board title");
  text(board.instructions, 360, "board instruction");
  if (board.sketch) {
    if (kind !== "diagram" || edges.length) invalid("Draw a sketch with marks, never diagram links.");
    checkSketch(board.sketch);
  }
  if (kind === "activity") {
    if (!board.ui || board.showSlopes) invalid("Supply ui on the activity and turn off slopes.");
    validateActivity(board.ui);
  } else if (board.ui) invalid("Use ui=null except for interactive activities.");
  checkRequestedInteraction(board, board.instructions);
  if (kind === "graph") {
    // At the outermost allowed bounds a decimal span can round just below its step.
    const tolerance = 10000 * Number.EPSILON * 2;
    if (!axes || Math.max(Math.abs(axes.xMin), Math.abs(axes.xMax), Math.abs(axes.yMin), Math.abs(axes.yMax)) > 10000 ||
        axes.step < 0.001 || axes.step > Math.min(axes.xMax - axes.xMin, axes.yMax - axes.yMin) + tolerance) {
      invalid("Supply increasing graph bounds within ±10000 and a step of at least 0.001 that fits both axes.");
    }
    if (!points.length || points.length > 10 || new Set(points.map(p => p.label.trim())).size !== points.length) {
      invalid("Supply 1–10 distinctly labeled graph points.");
    }
    for (const point of points) {
      text(point.label, 8, "point label");
      if (!inside(axes, point)) invalid("Place every graph point within both axis ranges.");
    }
    if (board.plot) checkPlot(axes, points, board.plot);
  } else if (points.length || axes || board.plot) invalid("Use points=[] and axes=null and plot=null outside a graph.");

  if (kind === "table") {
    if (!columns.length || columns.length > 5 || !rows.length || rows.length > 8 || rows.some(row => row.length !== columns.length)) {
      invalid("Supply a table with 1–5 columns and 1–8 rows of exactly that width.");
    }
    for (const column of columns) text(column, 60, "column heading");
    if (new Set(columns.map(c => c.trim())).size !== columns.length) {
      invalid("Give each column a distinct heading so the learner can identify a cell.");
    }
    for (const row of rows) for (const cell of row) text(cell, 120, "cell", true);
    if (columns.some(c => c.startsWith("→ "))) {
      const spec = reactionTable(board);
      if (!spec || !validCoefficients(spec, rows) || !canBalance(spec)) {
        invalid("For a reaction table use solvable neutral formulas, one arrow prefix at the first product and one row of integer strings 1–12. Otherwise omit the arrow prefix.");
      }
    }
  } else if (rows.length || columns.length) invalid("Use rows=[] and columns=[] outside a table.");

  if (kind === "steps" || kind === "diagram" || kind === "connections" || kind === "passage" || kind === "equation") {
    if (!items.length || items.length > 10) invalid("Supply 1–10 selectable items.");
    if (kind === "connections" && (items.length < 2 || items.length > 6 ||
        new Set(items.map(item => item.label.trim().toLowerCase())).size !== items.length || edges.length)) {
      invalid("Supply 2–6 uniquely named ideas and leave edges empty so the learner can build the connections.");
    }
    for (const item of items) {
      text(item.label, kind === "connections" ? 60 : 120, "item label");
      text(item.detail, 360, "item detail", true);
    }
  } else if (items.length) invalid("Use items=[] on a graph, table or canvas.");

  const count = kind === "graph" ? points.length : kind === "diagram" ? items.length : 0;
  if (edges.length > 12 || new Set(edges.map(edge => `${edge.from}/${edge.to}`)).size !== edges.length) {
    invalid("Use at most 12 distinct edges.");
  }
  for (const { from, to } of edges) {
    if (from === to || ![from, to].every(i => Number.isInteger(i) && i >= 0 && i < count)) {
      invalid("Each edge must connect two different zero-based graph point or diagram item indices.");
    }
  }
}

export function initialWork(board: TutorBoard): TutorBoardWork {
  return { points: board.points.map(({ x, y }) => ({ x, y })), cells: board.rows.map(row => [...row]), selected: [], strokes: [],
    ...(board.sketch?.scene?.program && { canvas: canvasDefaults(board.sketch.scene.program) }),
    ...(board.ui && { activity: emptyActivity(board.ui) }),
    ...(board.kind === "connections" ? { links: [] } : {}) };
}

function moved(a: z.output<typeof position>, b: z.output<typeof position>) { return a.x !== b.x || a.y !== b.y; }

// Match the native plot's six decimal places or five significant digits.
// A learner reading a rounded value has not supplied its exact derivation.
function matchesReadout(text: string, value: number) {
  const parsed = Number(text.replace(",", "."));
  if (!Number.isFinite(parsed)) return false;
  const scale = Math.abs(value);
  if (!scale) return parsed === 0;
  const unit = scale < .001 || scale >= 100_000 ? 10 ** (Math.floor(Math.log10(scale)) - 4) : .000001;
  return Math.abs(parsed - value) <= unit / 2 + scale * Number.EPSILON;
}

function segment(points: TutorBoardWork["points"], from: number, to: number) {
  const a = points[from]!, b = points[to]!;
  const rise = b.y - a.y, run = b.x - a.x, slope = rise / run;
  const kind = run === 0 ? (rise === 0 ? "coincident" : "vertical") : Number.isFinite(slope) ? "line" : "outOfRange";
  return { from, to, rise, run, kind, slope: Number.isFinite(slope) ? slope : null };
}

function changesSince(board: TutorBoard, work: TutorBoardWork, prior?: BoardSnapshot) {
  if (!prior || prior.boardID !== board.id || prior.points.length !== work.points.length ||
    prior.cells.length !== work.cells.length || prior.cells.some(row => row.length !== board.columns.length)) return null;
  const movedPoints = work.points.flatMap((after, index) => {
    const before = prior.points[index]!;
    return moved(before, after) ? [{ index, label: board.points[index]!.label, before, after }] : [];
  });
  const segments = movedPoints.length ? board.edges.flatMap(({ from, to }) => {
    if (!movedPoints.some(p => p.index === from || p.index === to)) return [];
    return [{ before: segment(prior.points, from, to), after: segment(work.points, from, to) }];
  }) : [];
  const cells = work.cells.flatMap((values, row) => values.flatMap((after, column) => {
    const before = prior.cells[row]![column]!;
    return before === after ? [] : [{ row, column, heading: board.columns[column]!, before, after }];
  }));
  const selected = work.selected.filter(i => !prior.selected.includes(i));
  const deselected = prior.selected.filter(i => !work.selected.includes(i));
  type Links = TutorBoardWork["links"];
  const difference = (first: Links, second: Links) => first?.filter(e => !second?.some(s => s.from === e.from && s.to === e.to)) ?? [];
  const addedLinks = difference(work.links, prior.links), removedLinks = difference(prior.links, work.links);
  return {
    priorVersion: prior.version,
    ...(movedPoints.length ? { movedPoints, segments } : {}),
    ...(cells.length ? { cells } : {}),
    ...(selected.length || deselected.length ? { selected, deselected } : {}),
    ...(addedLinks.length || removedLinks.length ? { addedLinks, removedLinks } : {}),
    ...(prior.strokeCount !== work.strokes.length ? { previousStrokeCount: prior.strokeCount } : {}),
  };
}

/** Check the parsed work against the server's board for the submitted task. */
export function validateWork(board: TutorBoard, work: TutorBoardWork): void {
  if (board.progression) {
    const { index, count } = board.progression;
    if ((board.kind !== "equation" && board.kind !== "steps") || !Number.isInteger(index) ||
        !Number.isInteger(count) || count > 6 || index < 1 || index > count || board.items.length !== index ||
        !board.ui || board.ui.fields.length !== 1 || board.ui.fields[0]?.kind !== "text" ||
        board.ui.groups.length || board.ui.pieces.length) {
      throw new DomainError("INVALID_TUTOR_WORK", "Answer the current visible step.");
    }
  }
  canvasReadings(board.sketch?.scene?.program, work.canvas);
  validateActivityState(board.ui, work.activity);
  const { links } = work;
  if (board.kind === "connections" ? !links || work.selected.length > 0 ||
      links.some(({ from, to }) => from === to || !board.items[from] || !board.items[to]) ||
      new Set(links.map(e => e.from + "/" + e.to)).size !== links.length : links !== undefined) {
    throw new DomainError("INVALID_TUTOR_WORK", "Connect two different ideas on the current board once in each direction.");
  }
  if (work.points.length !== board.points.length || work.cells.length !== board.rows.length || (board.sketch && work.selected.length) ||
      work.cells.some(row => row.length !== board.columns.length) ||
      work.selected.some(i => !Number.isInteger(i) || i < 0 || i >= board.items.length) || new Set(work.selected).size !== work.selected.length) {
    throw new DomainError("INVALID_TUTOR_WORK", "The submitted edits do not match this board.");
  }
  const reaction = reactionTable(board);
  if (reaction && !validCoefficients(reaction, work.cells)) {
    throw new DomainError("INVALID_TUTOR_WORK", "Use a whole-number coefficient between 1 and 12 for each formula.");
  }
  for (const [index, point] of work.points.entries()) {
    const original = board.points[index]!;
    const motion = board.plot?.motion[index];
    if (!inside(board.axes, point) || (!original.movable && moved(original, point)) ||
        (board.track?.index === index && !onTrack(board, point)) ||
        (motion === "vertical" && point.x !== original.x) || (motion === "horizontal" && point.y !== original.y)) {
      throw new DomainError("INVALID_TUTOR_WORK", "Move only editable points within the graph.");
    }
  }
}

/** The reasoning model sees the complete structured task and learner edits.
 * Ink stays out of text prompts and cannot establish a structured answer. */
export function describeWork(board: TutorBoard, work: TutorBoardWork, previous?: BoardSnapshot) {
  validateWork(board, work);
  const canvas = canvasReadings(board.sketch?.scene?.program, work.canvas);
  const movedPoints = work.points.flatMap((p, index) => {
    const original = board.points[index]!;
    return moved(original, p) ? [{ index, original: { x: original.x, y: original.y }, ...p }] : [];
  });
  const selected = work.selected.map(index => ({ index, ...board.items[index]! }));
  const learnerLinks = (work.links ?? []).map(({ from, to }) => ({
    from, to, source: board.items[from]!.label, destination: board.items[to]!.label,
  }));
  const editedCells = work.cells.flatMap((cells, row) => cells.flatMap((after, column) => {
    const before = board.rows[row]![column]!;
    return before.trim() === after.trim() ? [] : [{ row, column, before, after }];
  }));
  const segments = board.kind === "graph" ? board.edges.map(({ from, to }) => segment(work.points, from, to)) : [];
  // Match the native renderer's implicit chain on older diagram boards.
  const visible = board.kind === "diagram" && !board.edges.length && !board.sketch
    ? { ...board, edges: board.items.slice(1).map((_, from) => ({ from, to: from + 1 })) }
    : board;
  const track = board.track;
  const reaction = reactionTable(board);
  const interaction = board.ui && work.activity ? activityReadings(board.ui, work.activity,
    previous?.boardID === board.id ? previous.activity : undefined) : reaction ? reactionReadings(reaction, work.cells)
    : track?.kind === "secant" ? { kind: "secant" as const, h: +(work.points[1]!.x - work.points[0]!.x).toPrecision(12),
    defined: work.points[1]!.x !== work.points[0]!.x, constrainedToCurve: true }
    : track ? { kind: "input" as const, x: work.points[track.index]!.x, constrainedToCurve: true } : undefined;
  return { board: visible, points: work.points, segments, selected, cells: work.cells, editedCells, movedPoints, learnerLinks,
    ...(canvas && { canvas }), ...(interaction && { interaction }),
    sincePreviousTurn: changesSince(board, work, previous),
    slopesDisplayed: board.kind === "graph" && segments.length > 0 && board.showSlopes !== false &&
      !(interaction?.kind === "secant" && !interaction.defined),
    changed: Boolean(canvas?.changed || movedPoints.length || selected.length || editedCells.length || learnerLinks.length ||
      interaction?.kind === "activity" && interaction.changed), strokeCount: work.strokes.length } satisfies JSONObject;
}

/** Only match plain readouts with a clear referent. The same number can
 * independently answer a different question. Never discard an explanation
 * or prevent the caller from checking a deliberately offered construction. */
export function readsDisplayedValue(message: string, work: ReturnType<typeof describeWork>, question: string) {
  const phrase = message.trim().normalize("NFKC").replace(/−/g, "-").replace(/[.!?]+$/, "").trim();
  if (!phrase || phrase.length > 120) return false;
  if (work.board.track) {
    const readout = /^(?:(?:the )?(h|x|y|horizontal change)(?:\s*(?:is|equals|=|:)\s*|\s+))?([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?)$/iu.exec(phrase);
    if (readout) {
      const key = readout[1]?.toLowerCase();
      const asked = question.split(/(?<=[.!?])\s+/u).at(-1) ?? "";
      if (work.board.track.kind === "secant" && (key === "h" || key === "horizontal change" ||
          !key && /\b(?:value of h|what (?:is|was) h|horizontal change)\b/iu.test(asked)) &&
          matchesReadout(readout[2]!, work.points[1]!.x - work.points[0]!.x)) return true;
      if (key === "x" || key === "y") return work.points.some(p => matchesReadout(readout[2]!, p[key]));
    }
    if (work.board.track.kind === "secant" && work.points[0]!.x === work.points[1]!.x &&
        /^(?:no secant|there(?:'s| is) no secant|a\s*=\s*b|the points coincide)$/iu.test(phrase)) return true;
  }
  if (work.slopesDisplayed && /\b(?:slope|gradient|steigung)\b|\bm\s*=/i.test(question + " " + phrase)) {
    const reading = phrase.replace(/^(?:(?:the |die )?(?:slope|gradient|steigung|m)\s*(?:is|ist|=|:)?\s*)?(?:≈\s*)?/i, "");
    if (/^(?:undefined|not defined|undefiniert|nicht definiert)(?: \((?:vertical|same point)\))?$/i.test(reading)) {
      return work.segments.some(s => s.kind === "vertical" || s.kind === "coincident");
    }
    if (/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(reading)) {
      return work.segments.some(s => s.slope !== null && matchesReadout(reading, s.slope));
    }
  }
  if (work.board.kind === "graph" && /\b(?:coordinates?|koordinaten|ordered pair)\b/i.test(question)) {
    const pair = /^(?:(?:point\s+)?([^\s(=:]{1,8})\s*(?:is|=|:)?\s*)?\(([+-]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?)\s*[,|;]\s*([+-]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?)\)$/iu.exec(phrase);
    if (!pair) return false;
    const [, label, x, y] = pair;
    return work.points.some((p, index) => {
      const name = work.board.points[index]!.label;
      return (label ? label === name : work.points.length === 1 || question.split(/[^\p{L}\d]+/u).includes(name))
        && matchesReadout(x!, p.x) && matchesReadout(y!, p.y);
    });
  }
  if (work.board.kind === "table" && !/\b(?:calculate|compute|explain|predict|estimate|why|derive|infer)\b/i.test(question)) {
    const row = /\b(?:row|zeile)\s*#?(\d+)\b/i.exec(question);
    if (!row) return false;
    const index = Number(row[1]) - 1;
    // A filled-in blank or a changed observation is the learner's own work.
    return work.board.columns.some((heading, column) => {
      const given = work.board.rows[index]?.[column];
      return !!given?.trim() && given === work.cells[index]?.[column] && given.trim() === phrase &&
        (heading.length === 1 ? question.split(/[^\p{L}\d]+/u).includes(heading)
          : question.toLowerCase().includes(heading.toLowerCase()));
    });
  }
  return false;
}
