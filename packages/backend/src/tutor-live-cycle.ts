import { z } from "zod";
import type { canvasPlan } from "./tutor-canvas.js";

const step = z.string().min(1).max(38).refine(s => s.trim() === s && !/[\p{Cc}\p{Bidi_Control}]/u.test(s));
export const cycle = z.strictObject({
  action: z.literal("cycle"),
  steps: z.array(step).min(3).max(6).refine(steps =>
    new Set(steps.map(s => s.normalize().toLowerCase().replace(/ +/gu, " "))).size === steps.length,
    "List each stage once. The closing arrow is automatic."),
});

// Clockwise, starting at the top. Broader shoulders on the hexagon
// leave enough room for both horizontal arrows and multiline stages.
const rings: Record<number, [number, number][]> = {
  3: [[300,80], [455,310], [145,310]],
  4: [[150,80], [450,80], [450,320], [150,320]],
  5: [[300,58], [490,186], [430,342], [170,342], [110,186]],
  6: [[180,58], [420,58], [490,200], [420,342], [180,342], [110,200]],
};

export function cyclePlan(steps: string[]) {
  const centers = rings[steps.length]!;
  const halfWidth = steps.length <= 4 ? 120 : 96, halfHeight = 46;
  const operations: z.output<typeof canvasPlan>["operations"] = [];
  for (const [i, [x, y]] of centers.entries()) {
    const [nextX, nextY] = centers[(i + 1) % steps.length]!;
    const dx = nextX - x, dy = nextY - y;
    // Clip the center-to-center segment to the padded box at each end.
    const t = 1 / Math.max(Math.abs(dx) / (halfWidth + 6), Math.abs(dy) / (halfHeight + 6));
    operations.push({ action: "put", object: {
      id: "stage" + i, group: "cycle", kind: "box", ink: "blue", fill: true, label: steps[i]!, at: [],
      xy: [x-halfWidth, y-halfHeight, x+halfWidth, y+halfHeight],
    } }, { action: "put", object: {
      id: "link" + i, group: "cycle", kind: "arrow", ink: "teal", fill: false, label: "", at: [],
      xy: [x+dx*t, y+dy*t, nextX-dx*t, nextY-dy*t],
    } });
  }
  return { operations, description: [...steps, steps[0]!].join(" → ") };
}
