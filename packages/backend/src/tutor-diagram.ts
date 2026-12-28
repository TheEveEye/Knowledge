import { randomUUID } from "node:crypto";
import type { TutorBoard } from "./tutor-board.js";
import { diagramFacts, forward, revisedDiagram, type Arrangement, type Flow, type Placement } from "./tutor-diagram-facts.js";
import { diagram, leverSketch } from "./tutor-sketch.js";
import { halfWidth, labelFits, legibleLabels, mark, type Mark, type Point } from "./tutor-sketch-layout.js";

const delta = { right: [1, 0], left: [-1, 0], above: [0, -1], below: [0, 1] } as const;
const gap = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);

// Anchor one point arbitrarily. Every remaining point must be connected
// to it by the stated offsets, including when clauses arrive out of order.
// Reject contradictory cycles before projecting onto a single page scale.
function locate(links: Placement[]) {
  const first = links[0]!;
  if (links.length > 6 || links.some(e => e.span?.measured !== first.span?.measured || e.span?.size === 0)) return;
  const vertices = new Map<string, Point>([[first.from, { x: 0, y: 0 }]]);
  const pending = new Set(links);
  while (pending.size) {
    const edge = [...pending].find(e => vertices.has(e.from) || vertices.has(e.to));
    if (!edge) return;
    pending.delete(edge);
    const { from, to, heading, span } = edge;
    const forward = vertices.has(from);
    const p = vertices.get(forward ? from : to)!;
    const name = forward ? to : from;
    const length = (forward ? 1 : -1) * (span?.size ?? 1);
    const [dx, dy] = delta[heading];
    const q = { x: p.x + length * dx, y: p.y + length * dy };
    const existing = vertices.get(name);
    if (existing && gap(q, existing) > 1e-8) return;
    vertices.set(name, q);
  }
  const points = [...vertices.values()];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const railWidths = links.flatMap(e => e.span && !delta[e.heading][0] ? [halfWidth(e.span.label)] : []);
  const widest = Math.max(0, ...railWidths);
  const inset = Math.max(96, widest + 62, 2 * widest + 31);
  const scale = Math.min((600 - inset * 2) / width, 248 / height);
  if (!Number.isFinite(scale) || scale <= 0) return;
  for (const p of points) {
    p.x = +(300 + (p.x - left - width / 2) * scale).toFixed(4);
    p.y = +(200 + (p.y - top - height / 2) * scale).toFixed(4);
  }
  if (points.some((p, i) => points.slice(i + 1).some(q => gap(p, q) < 60))) return;
  return vertices;
}

function dimension(marks: Mark[], a: Point, b: Point, label: string) {
  const horizontal = Math.abs(a.y - b.y) < 0.001;
  const side = (horizontal ? a.y < 200 : a.x < 300) ? -1 : 1;
  const offset = (p: Point, d: number) => horizontal ? { x: p.x, y: p.y + d * side } : { x: p.x + d * side, y: p.y };
  const margin = horizontal ? 48 : Math.max(50, halfWidth(label) + 18);
  const start = offset(a, margin), end = offset(b, margin);
  for (const point of [a, b]) {
    const p = offset(point, 12), q = offset(point, margin);
    if (!marks.some(m => m.kind === "dashed" && gap(m.a, p) < 0.001 && gap(m.b, q) < 0.001)) {
      marks.push(mark("dashed", p, q));
    }
  }
  marks.push(mark("measure", start, end, label, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }));
}

function positions(plan: Arrangement, id: string) {
  const { outline, named, title, givens } = plan;
  const placements = outline ? plan.placements : plan.placements.map(forward)
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const vertices = locate(placements);
  if (!vertices || givens.join(" ").length > 360) return;
  const marks: Mark[] = [];
  if (outline) {
    outline.forEach((v, i) => marks.push(mark("line", vertices.get(v)!, vertices.get(outline[(i + 1) % outline.length]!)!)));
    if (plan.corner) {
      const p = vertices.get(plan.corner)!;
      marks.push(mark("angle", p, vertices.get(outline[1]!)!, "", p, vertices.get(outline[2]!)!));
    }
  }
  const nodes = [...vertices].map(([label, point]) => ({ label, node: mark("point", point) }));
  if (named) marks.push(...nodes.map(n => n.node));
  if (!placements[0]!.span) marks.push(mark("text", { x: 300, y: 370 }, undefined, "Not to scale"));
  const pairs = new Set<string>();
  for (const { from, to, span, hidden } of placements) {
    const key = [from, to].sort().join("/");
    if (pairs.has(key)) return;
    pairs.add(key);
    if (span && !hidden) {
      const a = vertices.get(from)!, b = vertices.get(to)!;
      // Sharing a rail for nested measurements would erase the distinction
      // between the two spans. A common endpoint is fine.
      if (nodes.some(({ node: { a: p } }) => p !== a && p !== b && gap(a, p) + gap(p, b) - gap(a, b) < 0.001)) return;
      dimension(marks, a, b, span.label);
    }
  }
  if (named) for (const { label, node } of nodes) {
    // Do not move an endpoint to make room for its name. Try the free
    // sides and corners and require that this point be the closest one.
    const { x, y } = node.a, w = halfWidth(label) + 24;
    const choices = [[0, -42], [0, 42], [-w, 0], [w, 0], [-w, 29], [w, 29], [-w, -29], [w, -29]] as const;
    const at = choices.map(([dx, dy]) => ({ x: x + dx, y: y + dy })).find(p =>
      labelFits(label, p, marks) && nodes.every(n => n.node === node || gap(n.node.a, p) > gap(node.a, p) + 1));
    if (!at) return;
    node.label = label;
    node.at = at;
  }
  if (!legibleLabels(marks)) return;
  return diagram(id, title, marks, givens.map(detail => ({ label: title, detail })));
}

// Use the native topology renderer for a branch or merge. Never turn a
// disconnected list into an implicit chain. On paper use a single path
// with an optional return edge, with the supplied transfer on each arrow.
function flow(plan: Flow, id: string, paper: boolean): TutorBoard | undefined {
  const { links } = plan;
  const names = [...new Set(links.flatMap(e => [e.from, e.to]))];
  if (names.length > 6 || links.length > 8 || new Set(links.map(e => e.from + "/" + e.to)).size !== links.length) return;
  const reachable = new Set([names[0]!]);
  for (let i = 0; i < names.length; i++) for (const { from, to } of links) {
    if (reachable.has(from) || reachable.has(to)) reachable.add(from).add(to);
  }
  if (reachable.size !== names.length) return;
  const title = "Flow diagram", instructions = links.map(e => e.detail).join(" ");
  if (instructions.length > 360) return;
  const items = names.map(label => ({ label, detail: links.filter(e => e.from === label).map(e => e.detail).join(" ") }));
  const edges = links.map(e => ({ from: names.indexOf(e.from), to: names.indexOf(e.to) }));
  if (!paper) return { id, kind: "diagram", title, instructions, items, edges, points: [], columns: [], rows: [], axes: null };
  const first = names.find(n => !links.some(e => e.to === n)) ?? names[0]!;
  const order = [first];
  while (order.length < names.length) {
    const next = links.find(e => e.from === order.at(-1))?.to;
    if (!next || order.includes(next)) return;
    order.push(next);
  }
  const loop = links.some(e => e.from === order.at(-1) && e.to === first);
  if (names.length > 5 || links.length !== names.length - Number(!loop)) return;
  const marks: Mark[] = [];
  if (order.length === 2) {
    const last = order[1]!;
    const left = 24 + halfWidth(first), right = 576 - halfWidth(last);
    const start = left + halfWidth(first) + 16, end = right - halfWidth(last) - 16;
    if (end - start < 44) return;
    marks.push(mark("text", { x: left, y: 200 }, undefined, first), mark("text", { x: right, y: 200 }, undefined, last));
    for (const { from, label } of links) {
      const forward = from === first;
      const y = loop ? forward ? 178 : 222 : 200;
      marks.push(mark("arrow", { x: forward ? start : end, y }, { x: forward ? end : start, y },
        label, { x: (start + end) / 2, y: y + (forward ? -36 : 36) }));
    }
  } else {
    const x = loop || links.some(e => e.label) ? 205 : 300;
    const step = 340 / (order.length - 1);
    order.forEach((name, i) => marks.push(mark("text", { x, y: 30 + step * i }, undefined, name)));
    for (const { from, to, label } of links) {
      const y = 30 + step * order.indexOf(from);
      if (to === first) {
        const start = { x: 550, y }, end = { x: 550, y: 30 };
        marks.push(mark("line", { x: x + halfWidth(from) + 14, y }, start),
          mark("line", start, end, label, { x: 540 - halfWidth(label), y: 200 }),
          mark("arrow", end, { x: x + halfWidth(first) + 14, y: 30 }));
      } else {
        marks.push(mark("arrow", { x, y: y + 31 }, { x, y: y + step - 31 }, label,
          { x: x + 24 + halfWidth(label), y: y + step / 2 }));
      }
    }
  }
  if (!legibleLabels(marks)) return;
  return diagram(id, title, marks, items);
}

// A later question can veto an original picture. It cannot supply a
// missing length or link, or lend facts to a different exercise.
export function exerciseSketch(text: string, id: string = randomUUID(), question = "", nativeFlow = false) {
  if (/\b(?:hinge|pivot|fulcrum)\b/iu.test(text)) return leverSketch(text, id, question);
  if (question && !text.includes(question) && revisedDiagram(question)) return;
  const plan = diagramFacts(text);
  if (!plan) return;
  if (plan.kind === "positions") return positions(plan, id);
  return flow(plan, id, true) ?? (nativeFlow ? flow(plan, id, false) : undefined);
}
