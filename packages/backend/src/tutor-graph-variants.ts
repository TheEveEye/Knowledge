import type { LearningObjective, ObjectiveActivity } from "@knowledge/contracts";
import { usableActivity } from "./objectives-design.js";
import { at, formula } from "./tutor-plot.js";
import { reviewLanguage } from "./tutor-language.js";

type Case = NonNullable<ObjectiveActivity["cases"]>[number];
const number = (v: number) => String(v).replace("-", "−");
const shortDecimal = (n: number) => Number.isSafeInteger(n * 1_000);
const lastUse = (previous: string[], prompt: string) =>
  previous.findLastIndex(p => p.toLowerCase().includes(prompt.toLowerCase()));

// An exercise about the signs of rates can use the completed line from a
// verified derivative construction. Only offer this on a different target.
// The learner interprets two marked heights, without editing a solved task.
export function rateComparison(source: Case, goal: LearningObjective, criterionIndex: number, previous: string[], visibleTopic = ""): Case | undefined {
  const { graph, points, prompt } = source;
  const { lineCheck: line, axes, plot } = graph;
  const meaning = goal.criteria[criterionIndex]?.meaning ?? "";
  if (!line || !line.slope || graph.construction !== "whole" || plot.curves.length || !plot.extend ||
      source.criterionIndex === criterionIndex || !/\bf[′']/u.test(prompt) || !/\bslope/iu.test(prompt) ||
      !/\bpositive\b/iu.test(meaning) || !/\bnegative\b/iu.test(meaning) || !/\bderivative/iu.test(meaning) ||
      /\bx\s*(?:=|is\b|equals\b)|\bat [+-]?\d/iu.test(meaning) ||
      reviewLanguage({ objective: goal }) !== "en" || points.length !== 2) return;
  const x0 = -line.intercept / line.slope;
  if (!(x0 > axes.xMin && x0 < axes.xMax)) return;
  const aspect = /\b(?:steep\w*|magnitude|absolute value)\b/iu.test(meaning) ?
    "how do the direction and steepness of f compare?" : "how do the directions of change of f compare?";
  let repeat: Case | undefined, oldest = previous.length;
  for (const [left, right] of [[2, 1], [1, 2], [3, 1], [1, 3], [3, 2], [2, 3]] as const) {
    const xs = [x0 - left * axes.step, x0 + right * axes.step];
    const marked = xs.map(x => ({ x, y: line.slope * x + line.intercept }));
    if (!marked.every(p => shortDecimal(p.x) && shortDecimal(p.y) &&
      p.x >= axes.xMin && p.x <= axes.xMax && p.y >= axes.yMin && p.y <= axes.yMax)) continue;
    const task = `This line is the graph of f′. At x = ${number(xs[0]!)} and x = ${number(xs[1]!)}, ${aspect}`;
    const last = lastUse(previous, task);
    if (last >= oldest) continue;
    const example: Case = { prompt: task, criterionIndex, points: marked, graph: { axes, construction: "none",
      plot: { curves: [], motion: ["fixed", "fixed"], extend: true, annotations: [] } } };
    if (!usableActivity({ ...example, kind: "graph", labels: [], criterionIndices: [criterionIndex] }, goal.criteria, visibleTopic, goal)) continue;
    if (last < 0) return example;
    repeat = example;
    oldest = last;
  }
  return repeat;
}

// Vary a checked construction only when the givens can be recovered
// from its mathematical data. Never find-and-replace numbers in prose.
// New examples keep the same criterion, never a new mastery judgment.
export function varyGraph(source: Case, goal: LearningObjective, previous: string[], visibleTopic = ""): Case {
  let oldest = lastUse(previous, source.prompt);
  if (oldest < 0 || reviewLanguage({ objective: goal }) !== "en") return source;
  const criterion = goal.criteria[source.criterionIndex];
  const { graph, points } = source;
  const { plot, axes, lineCheck } = graph;
  const [a, b] = points;
  if (!criterion || !a || !b || points.length !== 2 || a.x === b.x || plot.curves.length > 1) return source;
  const meaning = criterion.meaning;
  const curve = plot.curves[0];
  // Keep the least recently seen valid case in reserve while looking
  // for a new one. History ranks proposals, never retires the exercise.
  let repeat = source;
  function candidate(proposal: Pick<Case, "points" | "graph" | "prompt">) {
    const last = lastUse(previous, proposal.prompt);
    if (last >= oldest) return;
    const task = { ...proposal, kind: "graph" as const, labels: [], criterionIndices: [source.criterionIndex] };
    if (!usableActivity(task, goal.criteria, visibleTopic, goal)) return;
    const next = { ...proposal, criterionIndex: source.criterionIndex };
    if (last < 0) return next;
    repeat = next;
    oldest = last;
  }
  const offsets = [1, -1, 2, -2, 3, -3, 4, -4].map(n => n * axes.step);
  // Change the derivative only for an abstract line with no prescribed
  // original function. Recompute the public givens and private check together.
  if (!curve && lineCheck && graph.construction === "whole" && plot.motion.every(m => m === "vertical") &&
      /\bderivative\b/iu.test(meaning) && /\bf[′']/u.test(source.prompt) && /\bslope/iu.test(source.prompt)) {
    if (plot.annotations.length || lineCheck.followUp || /[\d=]/u.test(meaning) || /\bf\s*\(.*=/iu.test(source.prompt)) return source;
    for (const delta of [0, ...offsets]) {
      for (const d of [0, ...offsets]) {
        const xs = [a.x + d, b.x - d];
        const next = { slope: -lineCheck.slope, intercept: lineCheck.intercept + delta };
        const values = xs.map(x => next.slope * x + next.intercept);
        if (xs[0]! >= xs[1]! || [...xs, ...values].some(n => !Number.isSafeInteger(n)) ||
            values.some((y, i) => points[i]!.y === y) || xs.some(x => x < axes.xMin || x > axes.xMax) ||
            values.some(y => y < axes.yMin || y > axes.yMax)) continue;
        const proposal = candidate({ points: points.map((p, i) => ({ ...p, x: xs[i]! })), graph: { ...graph, lineCheck: next },
          prompt: `The graph of f′ is a straight line. The slopes of f at x = ${number(xs[0]!)} and x = ${number(xs[1]!)} are ${number(values[0]!)} and ${number(values[1]!)} respectively. Move A and B vertically to draw f′.` });
        if (proposal) return proposal;
      }
    }
    return repeat;
  }
  if (!curve || curve.family !== "polynomial") return source;
  const [height, slope] = at(curve, a.x);
  if (height !== a.y || ![height, slope, a.x, b.x].every(Number.isSafeInteger)) return source;
  const x = number(a.x);
  const expression = formula(curve);
  if (lineCheck && graph.construction === "part" && plot.motion[0] === "fixed" && plot.motion[1] === "vertical" &&
      !plot.annotations.length && !/\d/u.test(meaning + (lineCheck.followUp ?? "")) &&
      /\bsecant\b/iu.test(source.prompt) && /\b(?:average rate|secant|input difference)\b/iu.test(meaning) &&
      lineCheck.slope * a.x + lineCheck.intercept === height &&
      lineCheck.slope * b.x + lineCheck.intercept === at(curve, b.x)[0]) {
    for (const d of offsets) {
      const input = b.x + d;
      if (input === a.x || input < axes.xMin || input > axes.xMax) continue;
      const output = at(curve, input)[0];
      const rate = (output - height) / (input - a.x);
      const intercept = height - rate * a.x;
      if (b.y === output || ![input, output, rate, intercept].every(shortDecimal) || rate === lineCheck.slope) continue;
      const proposal = candidate({ points: [a, { x: input, y: b.y }],
        graph: { ...graph, lineCheck: { ...lineCheck, slope: rate, intercept } },
        prompt: `On y = ${expression}, A is fixed at (${x}, ${number(height)}). Move B vertically at x = ${number(input)} to form the secant AB through two points on this curve.` });
      if (proposal) return proposal;
    }
  }
  if (!/\btangent\b/iu.test(source.prompt)) return repeat;
  if (lineCheck && curve.tangentAt === null && plot.motion[0] === "fixed" && plot.motion[1] === "vertical" &&
      slope === lineCheck.slope && height === slope * a.x + lineCheck.intercept &&
      /\btangent\b/iu.test(meaning) && !/\d/u.test(lineCheck.followUp ?? "")) {
    // These variants supply the slope. A private line check by itself
    // does not establish that the learner was supposed to be given it.
    const supplied = /\bslope(?: at (?:A(?:\s*\([^)]+\))?|x\s*=\s*[+-]?\d+))?\s*(?:is|of|equals|=)\s*([+-]?\d+)\b(?![./]\d)/iu
      .exec(source.prompt.replace(/−/gu, "-"));
    if (!supplied || Number(supplied[1]) !== slope) return repeat;
    // Recompute the contact as well as the tangent. An unchanged target
    // line would let a learner repeat the last equation from memory.
    if (!/[\d=]/u.test(meaning) && !plot.annotations.length) {
      for (const d of offsets) {
        const contact = a.x + d;
        const [y, m] = at(curve, contact);
        const intercept = y - m * contact;
        if (![contact, y, m, intercept].every(Number.isSafeInteger) || !m || m === slope ||
            contact < axes.xMin || contact > axes.xMax || y < axes.yMin || y > axes.yMax) continue;
        for (const change of [b.x - a.x, ...offsets]) {
          const input = contact + change;
          if (input < axes.xMin || input > axes.xMax || !Number.isSafeInteger(input)) continue;
          const proposal = candidate({
            points: [{ x: contact, y }, { x: input, y }],
            graph: { ...graph, lineCheck: { ...lineCheck, slope: m, intercept } },
            prompt: `For y = ${expression}, the slope at A(${number(contact)}, ${number(y)}) is ${number(m)}. Move B vertically at x = ${number(input)} so AB is tangent at A.` });
          if (proposal) return proposal;
        }
      }
    }
    for (const d of offsets) {
      const input = b.x + d;
      if (input === a.x || !Number.isSafeInteger(input) || input < axes.xMin || input > axes.xMax) continue;
      const proposal = candidate({ points: [a, { x: input, y: b.y }], graph,
        prompt: `For y = ${expression}, the slope at A(${x}, ${number(height)}) is ${number(slope)}. Move B vertically at x = ${number(input)} so AB is tangent at A.` });
      if (proposal) return proposal;
    }
    return repeat;
  }
  if (lineCheck || graph.construction !== "none" || !plot.motion.every(m => m === "fixed") ||
      curve.tangentAt !== a.x) return repeat;
  // A vertical translation preserves the derivative. Move BOTH points
  // and the viewport with the curve. Do not retain obsolete annotations.
  if (/\bvertical shift\b/iu.test(meaning) && b.y === a.y + slope * (b.x - a.x) &&
      !plot.annotations.length && !/\d/u.test(meaning)) {
    for (const d of offsets) {
      if (!Number.isSafeInteger(d) || height + d === 0 || Math.sign(height + d) !== Math.sign(height)) continue;
      const coefficients = [...curve.coefficients];
      coefficients[0] = coefficients[0]! + d;
      const shifted = { ...curve, coefficients };
      if (at(shifted, a.x)[0] !== height + d) continue;
      const direction = d > 0 ? "up" : "down";
      const amount = Math.abs(d) === 1 ? "one unit" : number(Math.abs(d)) + " units";
      const proposal = candidate({
        graph: { ...graph, axes: { ...axes, yMin: axes.yMin + d, yMax: axes.yMax + d },
          plot: { ...plot, curves: [shifted] } },
        points: points.map(p => ({ ...p, y: p.y + d })),
        prompt: `For f(x) = ${formula(shifted)}, the tangent touches the curve at x = ${x}. If the curve shifts ${direction} ${amount}, what changes about its height and slope there?`,
      });
      if (proposal) return proposal;
    }
  }
  // If the criterion names this exact curve, vary only the comparison.
  if (/\bx\s*(?:=|is\b|equals\b)|\bat [−+-]?\d/iu.test(meaning)) return repeat;
  if (/\bcross(?:es|ing)?\b/iu.test(meaning) && slope === 0) {
    // Two markers close to the crossing can cover the very separation
    // a student needs to see. Check the gap on both sides at plot scale.
    const radius = Math.abs(b.x - a.x);
    for (const distance of [radius, radius + axes.step / 2, radius - axes.step / 2, ...offsets]) {
      if (distance <= 0) continue;
      const left = a.x - distance, right = a.x + distance;
      const yl = at(curve, left)[0], yr = at(curve, right)[0];
      if (!shortDecimal(left) || !shortDecimal(right) || left < axes.xMin || right > axes.xMax ||
          Math.min(yl, yr) < axes.yMin || Math.max(yl, yr) > axes.yMax || (yl - height) * (yr - height) >= 0 ||
          Math.min(Math.abs(yl - height), Math.abs(yr - height)) < (axes.yMax - axes.yMin) * 0.1) continue;
      const proposal = candidate({ graph: { ...graph, plot: { ...plot, annotations: [] } },
        points: [{ x: left, y: height }, { x: right, y: height }],
        prompt: `The dashed line is tangent to y = ${expression} at x = ${x}. At x = ${number(left)} and x = ${number(right)}, is the curve above or below the line?` });
      if (proposal) return proposal;
    }
    return repeat;
  }
  for (const d of offsets) {
    const input = b.x + d;
    if (input === a.x || !shortDecimal(input)) continue;
    const tangent = height + slope * (input - a.x), value = at(curve, input)[0];
    if (![tangent, value].every(y => shortDecimal(y) && y >= axes.yMin && y <= axes.yMax) ||
        tangent === value) continue;
    if (/\b(?:height|value|point)\b/iu.test(meaning) && /\b(?:tangent|line)\b/iu.test(meaning) &&
        b.y === height + slope * (b.x - a.x) && !plot.annotations.some(p => p.x !== a.x || p.y !== height)) {
      const proposal = candidate({ points: [a, { x: input, y: tangent }], graph,
        prompt: `The tangent to y = ${expression} at x = ${x} passes through B(${number(input)}, ${number(tangent)}). At x = ${number(input)}, what is the height of the curve itself?` });
      if (proposal) return proposal;
    }
  }
  return repeat;
}
