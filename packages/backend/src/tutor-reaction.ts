import { randomUUID } from "node:crypto";
import type { LearningObjective, ObjectiveActivity, ObjectiveCriterion, TutorActivityUI } from "@knowledge/contracts";
import type { TutorBoard } from "./tutor-board.js";

// A reaction is a one-row coefficient table. The first product heading
// starts with an arrow. Existing clients can still edit the numeric row.
type Table = Pick<TutorBoard, "kind" | "columns" | "rows">;
const elements = new Set((
  "H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr " +
  "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu " +
  "Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg " +
  "Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og"
).split(" "));
const digits = "₀₁₂₃₄₅₆₇₈₉";
const plain = (formula: string) => formula.replace(/[₀-₉]/gu, s => String(digits.indexOf(s)));
const printed = (formula: string) => plain(formula).replace(/\d/gu, s => digits[Number(s)]!);
const limit = 12;

// Only neutral formulas with optional parenthesized groups. In particular,
// never silently discard ionic charge, phase, hydrate or isotope notation.
function inventory(formula: string) {
  const text = plain(formula);
  if (!text || text.length > 32) return;
  const token = /([A-Z][a-z]?|\(|\))([1-9]\d?)?/gy;
  const total = new Map<string, number>();
  let group: Map<string, number> | undefined;
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match) return;
    const name = match[1]!, count = Number(match[2] ?? 1);
    if (name === "(") {
      if (group || match[2]) return;
      group = new Map();
    } else if (name === ")") {
      if (!group?.size) return;
      for (const [symbol, n] of group) total.set(symbol, (total.get(symbol) ?? 0) + count * n);
      group = undefined;
    } else {
      if (!elements.has(name)) return;
      const current = group ?? total;
      current.set(name, (current.get(name) ?? 0) + count);
    }
  }
  if (!group && total.size && [...total.values()].every(n => n <= 99)) return total;
}

// Display only. Transcribe unambiguous element names with spoken subscripts
// in chemical questions. Never infer a product or solve for coefficients.
export function writtenReaction(text: string) {
  if (!/\b(?:molecules?|particles?|atoms?|reactants?|products?|reaction|coefficients?|chemical)\b/iu.test(text)) return text;
  const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const subscripted = text.replace(/\b([A-Z][A-Za-z]{0,8})[-‑](two|three|four|five|six|seven|eight|nine)\b(?:\s+([A-Z][a-z]?)\b)?/gu,
    (source, prefix: string, count: string, suffix?: string) => {
      const formula = prefix + numbers.indexOf(count) + (suffix ?? "");
      return inventory(formula) ? printed(formula) : source;
    });
  if (!/[₀-₉]/u.test(subscripted)) return text;
  const amounts = subscripted.replace(/\b(one|two|three|four|five|six|seven|eight|nine)\s+([A-Z][A-Za-z₀-₉]*[₀-₉][A-Za-z₀-₉]*)(?![\p{L}\p{N}])/gu,
    (source, count: string, formula: string) => inventory(formula) ? numbers.indexOf(count) + formula : source);
  const equation = amounts.replace(/(?<=[A-Z₀-₉])\s+(plus|forming|making|yields|reacts? to form)\s+(?=\d*[A-Z])/gu,
    (_, word: string) => word === "plus" ? " + " : " → ");
  return equations(equation).next().value ? equation : amounts;
}

export function reactionTable(board: Table) {
  if (board.kind !== "table" || board.rows.length !== 1 || board.columns.length > 5) return;
  const split = board.columns.findIndex(c => c.startsWith("→ "));
  if (split < 1 || split > 3 || board.columns.length - split > 3 ||
      board.rows[0]?.length !== board.columns.length || !board.rows[0]?.every(v => /^[1-9]\d?$/u.test(v) && Number(v) <= limit)) return;
  const formulas = board.columns.map((c, i) => printed(i === split ? c.slice(2) : c));
  if (new Set(formulas).size !== formulas.length) return;
  const counts = formulas.map(inventory);
  if (!counts.every(c => c !== undefined)) return;
  const symbols = [...new Set(counts.flatMap(c => [...c.keys()]))];
  if (symbols.length > 6) return;
  const atoms = symbols.map(symbol => ({ symbol, counts: counts.map(c => c.get(symbol) ?? 0) }));
  if (atoms.some(row => !row.counts.slice(0, split).some(Boolean) || !row.counts.slice(split).some(Boolean))) return;
  return { formulas, split, atoms, limit };
}
type Reaction = NonNullable<ReturnType<typeof reactionTable>>;

export function validCoefficients(spec: Reaction, cells: string[][]) {
  return cells.length === 1 && cells[0]!.length === spec.formulas.length &&
    cells[0]!.every(v => /^[1-9]\d?$/u.test(v) && Number(v) <= spec.limit);
}

export function reactionReadings(spec: Reaction, cells: string[][]) {
  const values = cells[0]!.map(Number);
  const totals = spec.atoms.map(({ symbol, counts }) => {
    const n = counts.map((n, i) => n * values[i]!);
    return { symbol, left: n.slice(0, spec.split).reduce((a, b) => a + b, 0),
      right: n.slice(spec.split).reduce((a, b) => a + b, 0) };
  });
  const terms = spec.formulas.map((formula, i) => (values[i] === 1 ? "" : String(values[i])) + formula);
  const equation = terms.slice(0, spec.split).join(" + ") + " → " + terms.slice(spec.split).join(" + ");
  return { kind: "reaction" as const, equation, totals, balanced: totals.every(t => t.left === t.right) };
}

// Verify that an assignment can actually be completed with the offered
// controls. At most 12³ inventories per side. No solution is sent.
export function canBalance(spec: Reaction) {
  const left = new Set<string>();
  const visit = (index: number, end: number, totals: number[], save: boolean): boolean => {
    if (index === end) {
      const key = totals.join(",");
      if (save) { left.add(key); return false; }
      return left.has(key);
    }
    for (let i = 1; i <= spec.limit; i++) {
      const next = totals.map((n, j) => n + i * spec.atoms[j]!.counts[index]!);
      if (visit(index + 1, end, next, save)) return true;
    }
    return false;
  };
  const empty = spec.atoms.map(() => 0);
  visit(0, spec.split, empty, true);
  return visit(spec.split, spec.formulas.length, empty, false);
}

// Use a complete equation from the cited passage or the learner's request.
// Never invent products from a single formula or an incomplete utterance.
function* equations(text: string) {
  const term = String.raw`(?:[1-9]\d?\s*)?[A-Z][A-Za-z0-9₀-₉()]{0,31}`;
  const side = term + String.raw`(?:\s*\+\s*${term}){0,2}`;
  const equation = new RegExp(String.raw`(?<![\p{L}\p{N}₀-₉()+⁺⁻/·])${side}\s*(?:→|->)\s*${side}(?![\p{L}\p{N}₀-₉()+⁺⁻/·])`, "gu");
  for (const match of text.matchAll(equation)) {
    const before = text.slice(0, match.index).trimEnd(), after = text.slice(match.index + match[0].length).trimStart();
    if (/[+→]$/u.test(before) || /^(?:\+|→|->)/u.test(after)) continue;
    const terms = match[0].split(/\s*(?:→|->)\s*/u).map(s => s.split(/\s*\+\s*/u));
    const coefficients = terms.flat().map(t => /^\d+/u.exec(t)?.[0] ?? "1");
    const [left, right] = terms.map(s => s.map(t => printed(t.replace(/^\d+\s*/u, ""))));
    if (!left || !right || left.length + right.length > 5) continue;
    const columns = [...left, ...right.map((s, i) => i ? s : "→ " + s)];
    const rows = [columns.map(() => "1")];
    const spec = reactionTable({ kind: "table", columns, rows });
    if (spec) yield { spec, columns, rows, coefficients };
  }
}

export function reactionFromText(text: string, previous: string[] = []) {
  for (const { spec, columns, rows } of equations(text)) {
    if (!canBalance(spec)) continue;
    const reading = reactionReadings(spec, rows);
    if (reading.balanced || previous.some(t => plain(t).includes(plain(reading.equation)))) continue;
    const instructions = "Balance " + reading.equation + " using the smallest whole-number coefficients.";
    return { id: randomUUID(), kind: "table", title: "Balance the equation", instructions,
      columns, rows, items: [], points: [], edges: [], showSlopes: false, axes: null, plot: null } satisfies TutorBoard;
  }
}

const counts = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
function countOf(value: string) {
  return /^\d{1,2}$/u.test(value) ? Number(value) : counts.indexOf(value.toLowerCase());
}

// Older, checked exercises can acquire the same generic controls as
// newly generated activities, without rewriting the objective or its
// verification. Never invent products or give away the number of groups.
function grouping(prompt: string, index: number, pieces: TutorActivityUI["pieces"], expected: string[][],
  whole: boolean, links: "none" | "undirected") {
  const groups = Math.max(4, expected.length + 1);
  const total = pieces.reduce((n, p) => n + p.count, 0);
  if (total < 2 || total > 24 || groups > 8 || prompt.length > 240) return;
  const task: ObjectiveActivity = { kind: "activity", prompt, criterionIndices: [index], labels: [], points: [],
    ui: { layout: "cluster", links, pieces, fields: [],
      groups: Array.from({ length: groups }, (_, i) => ({ label: "Group " + (i + 1), capacity: total })) } };
  return { task, expected, whole };
}

export function particleActivity(criterion: ObjectiveCriterion, index: number, prepared?: ObjectiveActivity) {
  if (!/\b(?:molecul\w*|atom\w*)\b/iu.test(criterion.meaning) ||
      !/\b(?:cluster\w*|diagram\w*|particle\w*|picture|show|represent)\b/iu.test(criterion.meaning)) return;
  // Composition cannot verify specific connections. Preserve the authored
  // task when its criterion or instructions ask for structural information.
  const task = criterion.meaning + " " + (prepared?.prompt ?? "");
  if (/\b(?:bonds?|bonding|connectivity|topology|geometry|molecular shapes?|angles?|structural formulas?|(?:draw|add|show) (?:the )?links?)\b/iu.test(task)) return;
  if (prepared?.kind === "prompt") {
    const match = /\b(\w+)\s+(?:separate\s+)?connected\s+([○●◯◆◇□■▲△]{2,8})\s+clusters?\b/iu.exec(prepared.prompt);
    if (!match || !/\bmolecules?\b/iu.test(prepared.prompt)) return;
    if (!/\s*How many molecules are shown\?$/iu.test(prepared.prompt)) return;
    const copies = countOf(match[1]!);
    if (copies < 1 || copies > 6) return;
    const symbols = [...match[2]!];
    return grouping(prepared.prompt.replace(/\s*How many molecules are shown\?$/iu,
      " Build one group per molecule, with the right number of each symbol in any order."),
      index, [...new Set(symbols)].map(label => ({ label, count: copies * symbols.filter(s => s === label).length })),
      Array.from({ length: copies }, () => symbols), false, "none");
  }
  if (prepared && prepared.kind !== "canvas") return;
  const source = criterion.evidence.map(e => e.quote).join("\n");
  const candidates = [...equations(prepared?.prompt ?? source)];
  if (candidates.length !== 1) return;
  const { spec, coefficients } = candidates[0]!;
  if (!validCoefficients(spec, [coefficients])) return;
  const reading = reactionReadings(spec, [coefficients]);
  if (!reading.balanced || ![...equations(source)].some(e =>
    validCoefficients(e.spec, [e.coefficients]) && reactionReadings(e.spec, [e.coefficients]).equation === reading.equation)) return;
  const start = spec.formulas.slice(0, spec.split);
  let quantities = coefficients.slice(0, spec.split).map(Number);
  let rounds = 1;
  let given = "";
  if (/\b(?:excess|unused|left ?over|remain\w*|initially|closed box)\b/iu.test(source + " " + (prepared?.prompt ?? ""))) {
    // Explicit starting amounts override the equation's unit ratio. Leave
    // unsupported mixtures to the authored exercise and its drawing tools.
    const description = /\binitially contain(?:s|ing)\s+([^.;]+?)\s+(?:can|will|could|may)\b/iu.exec(source)?.[1];
    if (!description) return;
    const parts = description.split(/\s+and\s+|,\s*/iu);
    if (parts.length !== start.length) return;
    quantities = parts.map((part, i) => {
      const m = /^(\w+)\s+([A-Z][A-Za-z0-9₀-₉()]{0,31})\s+molecules?$/u.exec(part.trim());
      return m && printed(m[2]!) === start[i] ? countOf(m[1]!) : -1;
    });
    if (quantities.some(n => n < 1)) return;
    rounds = Math.min(...quantities.map((n, i) => Math.floor(n / Number(coefficients[i]))));
    if (!rounds) return;
    given = " The box starts with " + description + ".";
  } else if (!prepared || !/\b(?:products?|after|final|resulting)\b/iu.test(prepared.prompt)) return;
  const pieces = spec.atoms.map(({ symbol, counts }) => ({ label: symbol,
    count: quantities.reduce((n, copies, i) => n + copies * counts[i]!, 0) }));
  if (pieces.reduce((n, p) => n + p.count, 0) > 24) return;
  const products = coefficients.flatMap((factor, i) => {
    const copies = i < spec.split ? quantities[i]! - Number(factor) * rounds : Number(factor) * rounds;
    const members = spec.atoms.flatMap(atom => Array<string>(atom.counts[i]!).fill(atom.symbol));
    return Array.from({ length: copies }, () => members);
  });
  const prompt = reading.equation + "." + given + (given
    ? " Build the products after the reaction finishes. Include any unused molecules."
    : " Build only the products on the right of the arrow.") +
    " Use one group per molecule. Links are optional.";
  // Exact composition can establish a representation criterion, never
  // a broader explanation, reasoning about a rule, or molecular geometry.
  const whole = /\b(?:represent|show|depict|draw|build)\b/iu.test(criterion.meaning) &&
    !/\b(?:explain|justify|why|reason|evaluate|compare|predict|bond\w*|geometry|shape|angle\w*)\b/iu.test(criterion.meaning);
  return grouping(prompt, index, pieces, products, whole, "undirected");
}

export function balancingExercise(goal: LearningObjective, criterion: ObjectiveCriterion, previous: string[], prepared?: string) {
  const purpose = goal.title + " " + criterion.meaning;
  if (!/\b(?:balanc(?:e|ing) (?:a |an |the |this |chemical |unbalanced |reaction )*(?:equation|reaction)s?|(?:select|adjust|choose|find|change|set|determine|use)\w* (?:the |whole.number |correct |smallest |integer )*coefficients?)\b/iu.test(purpose) ||
      /\b(?:molar mass|limiting reactant|yield|excess|grams|percent|mole ratio)\b/iu.test(purpose)) return;
  if (prepared) {
    const example = reactionFromText(prepared, previous);
    if (example) return example;
  }
  for (const evidence of criterion.evidence) {
    const board = reactionFromText(evidence.quote, previous);
    if (board) return board;
  }
}
