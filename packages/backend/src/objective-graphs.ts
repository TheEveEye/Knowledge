import { z } from "zod";
import type { ObjectiveActivity } from "@knowledge/contracts";
import { at } from "./tutor-plot.js";

// Private witness from the reviewer, used only while preparing a board.
// It never becomes a lineCheck or an assessment rule.
export const placement = z.strictObject({
  y: z.number(), relation: z.enum(["tangent", "secant", "other"]),
  curve: z.number().int().nonnegative().nullable(),
}).nullable();

export const placementInstructions = `
Judge activityUsable for the opening alone. Reject each bad graph extension separately.
For a construction with A fixed and B moving vertically, solve for B's y at B's given x
and return placement. For a tangent at A or a secant through A and B on a plotted curve,
identify the relation and zero-based curve index. Otherwise use other with curve null.
Use null placement on all other boards. Reject a solved starting position or a target
shown by the board. A case must stand on its own if an earlier case is dropped.`;

const close = (x: number, y: number) => Number.isFinite(x) && Math.abs(x - y) <= 1e-8 * Math.max(1, Math.abs(y));

// Called only after the regular board validator has checked the axes,
// points, curves and motion. The grid also includes its upper endpoint.
export function acceptPlacement(task: Pick<ObjectiveActivity, "graph" | "points">,
  target: z.output<typeof placement>, seen: Set<string>) {
  const { graph, points: [a, b] } = task;
  if (!graph || graph.construction === "none" || graph.plot.motion[0] !== "fixed" ||
      graph.plot.motion[1] !== "vertical") return target === null;
  if (!a || !b || !target) return false;
  const { y, relation, curve } = target;
  const { axes, plot } = graph;
  const ticks = (y - axes.yMin) / axes.step;
  if (y < axes.yMin || y > axes.yMax || close(b.y, y) || a.x === b.x && close(a.y, y) ||
      y !== axes.yMax && Math.abs(ticks - Math.round(ticks)) > 1e-8 ||
      plot.annotations.some(p => close(p.x, b.x) && close(p.y, y))) return false;
  if (relation === "other") return curve === null;
  const fn = curve === null ? undefined : plot.curves[curve];
  if (!fn || a.x === b.x) return false;
  const [height, slope] = at(fn, a.x);
  if (!close(height, a.y)) return false;
  if (relation === "tangent" && fn.tangentAt === a.x) return false;
  const expected = relation === "secant" ? at(fn, b.x)[0] : height + slope * (b.x - a.x);
  if (!close(expected, y)) return false;
  // Changing the wording, zoom or starting height of B leaves the
  // construction unchanged. Different curves can share a correct height.
  const construction = JSON.stringify([relation, fn.family, fn.coefficients, a.x, b.x]);
  if (seen.has(construction)) return false;
  seen.add(construction);
  return true;
}
