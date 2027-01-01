import { z } from "zod";
import { DomainError } from "./core.js";

// Public controls are independent of hidden objects in the sealed drawing.
// A layer is visible if any of its rules matches, with AND within each rule.
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u);
const caption = z.string().trim().min(1).max(38).refine(s => s.isWellFormed() && !/[\p{Cc}\p{Cf}<>\\]/u.test(s));
const index = z.int().min(0).max(11);
export const interactionPlan = z.strictObject({
  action: z.literal("interact"),
  controls: z.array(z.strictObject({
    id: name, label: caption, options: z.array(caption).min(2).max(12), initial: index,
  })).max(5),
  layers: z.array(z.strictObject({
    target: name, trace: z.boolean(),
    when: z.array(z.strictObject({ control: name, equals: index })).min(1).max(5),
  })).max(32),
  comparison: z.strictObject({
    x: caption, y: caption, maximum: z.int().positive().max(1000),
    values: z.array(z.int().min(0).max(1000)).min(4).max(13),
  }).nullable(),
});
export type InteractionPlan = z.output<typeof interactionPlan>;
export type CanvasControls = Pick<InteractionPlan, "controls" | "comparison"> & {
  layers: { target: string; ids: string[]; trace: boolean; when: { index: number; equals: number }[] }[];
};
function invalid(message: string): never { throw new DomainError("INVALID_TUTOR_BOARD", message); }

// Two validated rules can hold together unless they require different options
// for the same control. This avoids enumerating the product of all choices.
export function canvasVisibility(program?: CanvasControls) {
  const rules = new Map<string, CanvasControls["layers"]>();
  for (const layer of program?.layers ?? []) {
    for (const id of layer.ids) {
      const list = rules.get(id) ?? [];
      list.push(layer);
      rules.set(id, list);
    }
  }
  return (a: string, b: string) => {
    const left = rules.get(a), right = rules.get(b);
    return !left || !right || left.some(l => right.some(r =>
      l.when.every(x => !r.when.some(y => x.index === y.index && x.equals !== y.equals))));
  };
}

export function compileControls(plan: InteractionPlan, objects: { id: string; group: string; hidden?: boolean; kind: string }[]): CanvasControls {
  const { controls, comparison } = plan;
  if (!controls.length && !comparison) invalid("Supply a control or comparison.");
  const byID = new Map(controls.map((c, i) => [c.id, i]));
  if (byID.size !== controls.length || new Set(controls.map(c => c.label)).size !== controls.length ||
      controls.some(c => c.initial >= c.options.length || new Set(c.options).size !== c.options.length)) {
    invalid("Use distinct controls and options, with a valid initial index.");
  }
  if (comparison && comparison.values.some(n => n > comparison.maximum)) invalid("Comparison exceeds the axis.");
  const layers = plan.layers.map(rule => {
    const targets = objects.filter(o => o.id === rule.target || o.group === rule.target);
    if (!targets.length || targets.some(o => o.hidden || o.kind === "reference" || o.kind === "table" ||
        rule.trace && o.kind !== "path")) invalid("Bind public drawing objects only. Trace paths only.");
    const when = rule.when.map(test => {
      const i = byID.get(test.control);
      if (i === undefined || test.equals >= controls[i]!.options.length) invalid("Use an existing control and option.");
      return { index: i, equals: test.equals };
    });
    if (new Set(when.map(t => t.index)).size !== when.length) invalid("Use one condition per control in each rule.");
    return { target: rule.target, ids: targets.map(o => o.id), when, trace: rule.trace };
  });
  if (controls.some((_, i) => !layers.some(l => l.when.some(t => t.index === i)))) invalid("Bind every control.");
  const bound = new Set(layers.flatMap(layer => layer.ids));
  if (!comparison && !objects.some(o => !o.hidden && !bound.has(o.id))) {
    invalid("Keep a fixed background, anchor or label visible as the learner changes controls.");
  }
  return { controls, layers, comparison };
}

// A comparison adds three slots: forecast (-1 is unplaced), reveal and span.
export function canvasDefaults(program: CanvasControls) {
  return [...program.controls.map(c => c.initial), ...(program.comparison ? [-1, 0, 1] : [])];
}
export function canvasReadings(program: CanvasControls | undefined, input: number[] | undefined) {
  if (!program && !input) return;
  const fail = (): never => { throw new DomainError("INVALID_TUTOR_WORK", "Use the controls on this drawing."); };
  if (!program || !input || !input.every(Number.isSafeInteger) || input.length !== canvasDefaults(program).length) return fail();
  const selections = program.controls.map((c, i) => {
    const value = c.options[input[i]!];
    if (value === undefined) return fail();
    return { label: c.label, value };
  });
  const active = program.layers.filter(l => l.when.every(t => input[t.index] === t.equals));
  const visibleLayers = [...new Set(active.flatMap(l => l.ids))];
  const result = { selections, visibleLayers, changed: canvasDefaults(program).some((n,i) => n !== input[i]) };
  const graph = program.comparison;
  if (!graph) return result;
  const forecast = input.at(-3)!, reveal = input.at(-2)!, span = input.at(-1)!;
  const v = graph.values, end = v.length - 1;
  if (forecast < -1 || forecast > graph.maximum || (reveal !== 0 && reveal !== 1) ||
      span < 1 || span * 2 > end || (!reveal && span !== 1)) return fail();
  const interval = (i: number) => ({ start: i, end: i + span, from: v[i]!, to: v[i+span]!, change: v[i+span]! - v[i]! });
  return { ...result, comparison: { x: graph.x, y: graph.y, forecast: forecast < 0 ? null : forecast,
    observations: v.map((n,i) => reveal || i < 2 || i === end - 1 ? n : null),
    ...(reveal && { intervals: [interval(0), interval(end-span)] }) } };
}
