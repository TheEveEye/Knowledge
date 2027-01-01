import { z } from "zod";
import { DomainError } from "./core.js";
import { canvasInstructions, canvasPlan, type CanvasScene } from "./tutor-canvas.js";
import { canvasDefaults, canvasReadings } from "./tutor-canvas-controls.js";
import { givenValuesOnly } from "./tutor-sketch-values.js";
import { expandLayout, liveLayouts } from "./tutor-live-layout.js";

// A revealed chart can supply a value missing from the question. Use the
// same visible layers for planning and verification. Neither guesses in
// the conversation nor values behind a reveal are additional evidence.
export function visibleLabels(scene: CanvasScene, work?: number[]) {
  const { program, labels } = scene;
  const controlled = new Set(program?.layers.flatMap(l => l.ids));
  const visible = new Set(program && canvasReadings(program, work ?? canvasDefaults(program))?.visibleLayers);
  return labels.filter(l => !controlled.has(l.id) || visible.has(l.id)).map(l => l.lines.join(" "));
}

// Prose like "one end of the bridge" introduces an apparent quantity.
// For a fully labeled setup, use the labels as the caption in that case.
// The replacement and every object still go through the same verifier.
export function setupCaption(plan: z.output<typeof canvasPlan>, quantities: string[]) {
  if (plan.mode !== "create" || plan.help !== "givens" || givenValuesOnly(plan.description, new Set(quantities))) {
    return plan;
  }
  const labels = [];
  for (const op of plan.operations) {
    if (op.action !== "put" || !op.object.label) return plan;
    labels.push(op.object.label);
  }
  const description = labels.join(". ");
  return description && description.length <= 340 ? { ...plan, description } : plan;
}

// For common explanations the model only needs to supply the content and
// order. Expand into ordinary notebook objects before the existing checks
// so the teacher can still point to, move or edit a single step later.
const operation = canvasPlan.shape.operations.element;
// Remove spacing around words without stripping forbidden control characters.
const step = z.string().max(56).transform(s => s.replace(/^ +| +$/gu, "")).pipe(z.string().min(1));
const flow = z.strictObject({
  action: z.literal("flow"),
  paths: z.array(z.array(step).min(2).max(4)).min(1).max(3),
});
type Operation = z.output<typeof operation>;

function pathways(paths: string[][]) {
  const objects: Operation[] = [];
  const width = 576 / paths.length;
  const colors = ["blue", "teal", "orange"] as const;
  for (const [lane, steps] of paths.entries()) {
    const x = 12 + width * (lane + 0.5);
    const half = Math.min(205, width / 2 - 9);
    const stride = 380 / steps.length;
    const height = Math.min(110, stride - 34);
    const ink = colors[lane]!;
    const group = "path" + lane;
    for (const [i, label] of steps.entries()) {
      const y = 10 + stride * (i + 0.5);
      if (i) objects.push({ action:"put", object:{
        kind:"arrow", id:group + "_link" + i, group, ink, fill:false, label:"", at:[],
        xy:[x, y - stride + height / 2 + 5, x, y - height / 2 - 5],
      } });
      objects.push({ action:"put", object:{
        kind:"box", id:group + "_step" + i, group, ink, fill:true, label, at:[],
        xy:[x - half, y - height / 2, x + half, y + height / 2],
      } });
    }
  }
  return objects;
}

const draft = canvasPlan.extend({
  description: z.string().max(340),
  operations: z.array(z.union([flow, ...liveLayouts.options, ...operation.options])).max(80),
});

export function liveCanvasPlan(quantities: string[], sources: string[]) {
  return draft.transform(plan => {
    // Summarize only automatic captions. Every label still reaches the
    // verifier intact, even when the full transcript exceeds the limit.
    const caption = (full: string, summary: string) => plan.description ||
      (full.length <= 340 ? full : summary.length <= 340 ? summary : plan.title);
    const simple = plan.mode === "create" && plan.operations.length === 1;
    const sequence = plan.operations.find(op => op.action === "flow");
    if (sequence) {
      if (!simple) throw new DomainError("INVALID_TUTOR_BOARD", "Use flow alone on a new page. Put each parallel path in paths.");
      return { ...plan, operations: pathways(sequence.paths),
        description: caption(sequence.paths.map(path => path.join(" → ")).join(". "),
          sequence.paths.map(path => path[0]).join(" | ")) };
    }
    const layout = plan.operations.find(op => op.action === "chart" || op.action === "jump" ||
      op.action === "strip" || op.action === "cycle" || op.action === "annotate" || op.action === "sketch");
    if (layout) {
      if (!simple) throw new DomainError("INVALID_TUTOR_BOARD", "Use a single layout on a new page or use individual put objects.");
      const expanded = expandLayout(layout, quantities, sources);
      const summary = layout.action === "chart" ? layout.xLabel + " | " + layout.yLabel : plan.title;
      return { ...plan, operations: expanded.operations, description: caption(expanded.description, summary),
        help: layout.action === "annotate" && plan.help === "givens" ? "hint" as const : plan.help };
    }
    const first = plan.operations[0];
    if (simple && first?.action === "grid" && !plan.description) {
      return { ...plan, description: caption(first.rows.map(row => row.join(" | ")).join(". ").replace(/^ \| /u, ""),
        first.rows[0]!.filter(Boolean).join(" | ")) };
    }
    return plan;
  }).pipe(canvasPlan);
}

export const liveCanvasInstructions = [
  "Draw for a live conversation. Show the relationship the learner actually needs to see. Honor their requested form. A spatial question needs a picture, a pattern in measurements needs a scale, a passage needs its exact language.",
  'On a new page prefer ONE of the following single-operation layouts where it fits. Use mode=create, a short topic title without counts, and description="" for an automatic caption unless drawing a sketch.',
  "• chart for bars, connected numeric readings (line), or scatter. Use the actual data pairs, one per row. x and y are literal labels with digits and their original units on every value. Only bars take categories. Name both axes without repeating units. The app handles proportional spacing, ticks and labels.",
  "• strip for equal parts with a given shaded count. jump for movement by whole units along a number line. Copy start and change as digits with given units. The app draws each interval and leaves the landing value blank. For strip and jump give a short description in the language of the lesson, with the jump size distinct from the start.",
  "• For language tasks, use annotate whenever marking or underlining words in a passage. Copy each full short excerpt and its exact focus. Include the whole expression doing the work, including auxiliaries. Use help=hint. Never draw separate lines under sentences. The words can move when the app wraps them.",
  "• flow for sequences. Read each path top to bottom in 2–4 short steps. Keep a single chain together. Use parallel paths only for distinct cases with corresponding steps. A fixed condition is context, never a separate cause. For a closed loop use cycle with 3–6 distinct short steps in order. The closing arrow is automatic. For branches and spatial relationships use sketch.",
  "• grid for a comparison or records. Use a header and terse cells. Show what differs in the conditions or earlier history. Use the grid alone.",
  "• sketch for a free drawing. Describe spatial relationships without counting the objects. Supply shapes in page coordinates. Each shape can carry its own short label. Check which side of a surface each object touches. Place labels near arrow tips, clear of junctions. Only add a question mark if there is an actual blank to fill. Show every relationship the learner explicitly requested.",
  "For controls, precise label anchors, groups, fills, plots and other compositions use the full operations below instead. Preserve guesses and hypothetical changes as distinct from observations. Use only listed quantities, also in the title and description. Omit computed totals and avoid numbered captions. Keep any underline attached to the words with annotate or underline.",
  canvasInstructions,
].join("\n");
