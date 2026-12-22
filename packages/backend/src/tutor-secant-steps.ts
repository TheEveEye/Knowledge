import type { TutorBoard } from "./tutor-board.js";
import { onTrack } from "./tutor-plot.js";

type Line = { label: string; detail: string; question: string; field: string };
type Steps = { title: string; kind: "equation"; lines: Line[] };

// The plot planner accepts up to six decimal places. Shift the polynomial
// by Horner's rule, multiplying by (a + h) in integer units each time.
// The coefficient of h^0 is f(a), which must agree with the visible A.
function shifted(coefficients: number[], a: number) {
  const places = 6, unit = 10n ** BigInt(places);
  const scaled = (n: number) => BigInt(n.toFixed(places).replace(".", ""));
  if ([a, ...coefficients].some(n => !Number.isFinite(n) || Math.abs(n) > 10_000 ||
      Number(n.toFixed(places)) !== n)) return;
  const anchor = scaled(a);
  let terms: bigint[] = [], scale = 1n;
  for (let i = coefficients.length - 1; i >= 0; i--) {
    const previous = terms;
    terms = Array.from({ length: previous.length + 1 }, (_, j) =>
      anchor * (previous[j] ?? 0n) + unit * (previous[j - 1] ?? 0n));
    terms[0] = terms[0]! + scaled(coefficients[i]!) * scale;
    scale *= unit;
  }
  const decimals = places * coefficients.length;
  return terms.map(term => {
    const digits = (term < 0n ? -term : term).toString().padStart(decimals + 1, "0");
    const value = digits.slice(0, -decimals) + "." + digits.slice(-decimals);
    return (term < 0n ? "-" : "") + value.replace(/\.?0+$/u, "");
  });
}

function polynomial(terms: string[], input: string, ascending = false) {
  let result = "";
  for (let i = 0; i < terms.length; i++) {
    const degree = ascending ? i : terms.length - i - 1;
    const term = terms[degree]!;
    if (term === "0") continue;
    const magnitude = term.replace(/^-/, "");
    result += term.startsWith("-") ? "-" : result ? "+" : "";
    if (!degree || magnitude !== "1") result += magnitude;
    if (degree) result += input + (degree > 1 ? "^{" + degree + "}" : "");
  }
  return result || "0";
}

// Use only the server-issued graph's givens. The position of B is one
// sample, never the value of h for the whole derivation.
export function secantSteps(board: TutorBoard): Steps | undefined {
  const { track, plot, points, edges } = board;
  const [a, b] = points;
  if (board.kind !== "graph" || !board.axes || track?.kind !== "secant" || track.index !== 1 ||
      !Number.isSafeInteger(track.count) || track.count < 3 || !(track.step > 0) ||
      !plot || plot.curves.length !== 1 || plot.motion[0] !== "fixed" || plot.motion[1] !== "free" ||
      points.length !== 2 || !a || !b || a.label !== "A" || b.label !== "B" || a.movable || !b.movable ||
      edges.length !== 1 || edges[0]?.from !== 0 || edges[0]?.to !== 1 ||
      !(track.start < a.x && a.x < track.start + (track.count - 1) * track.step)) return;
  const curve = plot.curves[0]!;
  if (curve.family !== "polynomial" || curve.tangentAt !== null || curve.coefficients.length > 7 ||
      !curve.coefficients.slice(2).some(c => c !== 0) || !onTrack(board, a) || !onTrack(board, b)) return;
  const expanded = shifted(curve.coefficients, a.x);
  if (!expanded || expanded[0] !== String(a.y)) return;

  const terms = curve.coefficients.map(String);
  const input = a.x ? a.x + "+h" : "h";
  const atB = polynomial(terms, a.x ? "(" + input + ")" : input);
  const atA = a.y < 0 ? "(" + a.y + ")" : String(a.y);
  const expandedB = polynomial(expanded, "h", true);
  const rise = polynomial(["0", ...expanded.slice(1)], "h", true);
  const slope = polynomial(expanded.slice(1), "h", true);
  const lines: Line[] = [];
  function add(label: string, math: string, question: string, field: string) {
    lines.push({ label, detail: "\\[" + math + "\\]", question, field });
  }

  add("The curve and the two inputs", "f(x)=" + polynomial(terms, "x") + ",\\quad x_{A}=" + a.x + ",\\quad x_{B}=" + input,
    "For a nonzero horizontal change h, what quotient gives the slope of AB?", "Secant slope");
  add("The difference quotient", "m(h)=\\frac{f(" + input + ")-f(" + a.x + ")}{h},\\quad h\\ne 0",
    "What does the quotient look like when you substitute the formula for f?", "Quotient after substitution");
  if (a.x || a.y) {
    add("Substitute the two inputs", "m(h)=\\frac{" + atB + "-" + atA + "}{h}",
      a.x ? "How would you expand the first term in the numerator?" :
        "What remains in the numerator after you combine like terms?", a.x ? "Expanded term" : "Simplified numerator");
  }
  if (a.x && a.y) {
    add("Expand the numerator", "m(h)=\\frac{" + expandedB + "-" + atA + "}{h}",
      "Which terms cancel in the numerator?", "Terms that cancel");
  }
  add("The change in height over h", "m(h)=\\frac{" + rise + "}{h},\\quad h\\ne 0",
    "How does the quotient simplify for nonzero h?", "Simplified slope");
  add("As B approaches A", "\\lim_{h\\to 0}m(h)=\\lim_{h\\to 0}(" + slope + ")",
    "What value does the slope approach as h tends to zero from either side?", "Limiting slope");
  if (lines.some(line => line.detail.length > 240)) return;
  return { title: "Secant slope", kind: "equation", lines };
}
