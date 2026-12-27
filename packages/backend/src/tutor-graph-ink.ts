import { z } from "zod";
import type { TutorBoard, TutorBoardWork } from "./tutor-board.js";

// Auxiliary ink stays on the device. Only bounded numeric readings, tied
// to an authenticated visual, can accompany a spoken reference to it.
const coordinate = z.tuple([z.number().finite(), z.number().finite()]);
export const visualInk = z.strictObject({
  inkLow: coordinate, inkHigh: coordinate, approximateXY: z.array(coordinate).min(3).max(9),
  visibleLineZero: z.number().finite().optional(), equalOffsets: z.tuple([coordinate, coordinate]).optional(),
});

export function checkedVisualInk(board: TutorBoard, ink: z.output<typeof visualInk>) {
  const a = board.axes;
  if (board.kind !== "graph" || !a || (!!ink.equalOffsets !== (ink.visibleLineZero !== undefined))) return;
  const inside = ([x, y]: [number, number]) => x >= a.xMin && x <= a.xMax && y >= a.yMin && y <= a.yMax;
  if (![ink.inkLow, ink.inkHigh, ...ink.approximateXY, ...(ink.equalOffsets ?? [])].every(inside) ||
      ink.inkLow[1] > ink.inkHigh[1] || ink.visibleLineZero !== undefined &&
      (ink.visibleLineZero < a.xMin || ink.visibleLineZero > a.xMax)) return;
  const { inkLow, inkHigh, approximateXY, equalOffsets, visibleLineZero } = ink;
  return { inkLow, inkHigh, approximateXY, ...(equalOffsets && visibleLineZero !== undefined && { equalOffsets, visibleLineZero }) };
}

// Instrument readings, never a curve fit or a grade. Work coordinates are
// normalized to the plot itself (including the inverted vertical axis).
// Sample only segments that exist, and never bridge two pen strokes.
export function graphInk(board: TutorBoard, work: TutorBoardWork) {
  const { axes } = board;
  if (!axes || board.kind !== "graph" || !work.strokes.length || work.strokes.length > 8) return;
  const { xMin, xMax, yMin, yMax } = axes;
  const width = xMax - xMin, height = yMax - yMin;
  if (!(width > 0 && height > 0)) return;
  const marks = work.strokes.flat();
  if (marks.length < 5) return;
  const x = (u: number) => xMin + width * u;
  const y = (v: number) => yMax - height * v;
  // Keep the precision of a small viewport even when it is far from zero.
  const reading = (min: number, max: number) => {
    const digits = Math.max(0, Math.min(12, 4 - Math.ceil(Math.log10(max - min))));
    return (n: number) => Math.max(min, Math.min(max, Number(n.toFixed(digits))));
  };
  const readX = reading(xMin, xMax), readY = reading(yMin, yMax);
  const left = Math.min(...marks.map(p => p.x)), right = Math.max(...marks.map(p => p.x));
  if (right - left < 0.1) return;

  function at(input: number) {
    const u = (input - xMin) / width;
    const hits: number[] = [];
    for (const stroke of work.strokes) {
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1]!, b = stroke[i]!;
        if (u < Math.min(a.x, b.x) || u > Math.max(a.x, b.x)) continue;
        if (a.x === b.x) hits.push(a.y, b.y);
        else hits.push(a.y + (b.y - a.y) * (u - a.x) / (b.x - a.x));
      }
    }
    // Multiple widely separated crossings could be labels, arrows, a
    // second curve or handwriting. Don't silently choose one of them.
    if (!hits.length || Math.max(...hits) - Math.min(...hits) > 0.025) return;
    const v = hits.reduce((sum, h) => sum + h, 0) / hits.length;
    return [readX(input), readY(y(v))];
  }

  const samples: number[][] = [];
  let reference: number | undefined;
  const edge = board.edges.length === 1 && board.edges[0];
  if (edge && !board.track && board.plot?.extend) {
    const a = work.points[edge.from], b = work.points[edge.to];
    if (a && b && a.y !== b.y && a.x !== b.x) {
      const zero = a.x - a.y * (b.x - a.x) / (b.y - a.y);
      // Use only the line the learner can actually see. No answer key.
      if (yMin <= 0 && yMax >= 0 && x(left) < zero && zero < x(right)) {
        for (const divisor of [4, 6, 8, 12]) {
          const d = width / divisor, l = at(zero - d), r = at(zero + d);
          if (!l || !r) continue;
          reference = zero;
          samples.push(l, r);
          break;
        }
      }
    }
  }
  for (let i = 0; i <= 6; i++) {
    const sample = at(x(left + (right - left) * i / 6));
    if (sample && !samples.some(s => s[0] === sample[0])) samples.push(sample);
  }
  if (samples.length < 3) return;
  const bottom = marks.reduce((a, b) => a.y > b.y ? a : b);
  const top = marks.reduce((a, b) => a.y < b.y ? a : b);
  return {
    ...(reference !== undefined && { visibleLineZero: reference, equalOffsets: samples.slice(0, 2) }),
    inkLow: [readX(x(bottom.x)), readY(y(bottom.y))], inkHigh: [readX(x(top.x)), readY(y(top.y))],
    approximateXY: samples.sort((a, b) => a[0]! - b[0]!),
  };
}
