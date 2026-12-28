import { diagramLabelKey, diagramNumbers, diagramValues, givenValuesOnly, measurement, span } from "./tutor-sketch-values.js";

// Keep a given attached to both of its endpoints. A graph of placements
// is independent of page coordinates. An exchange has a direction but no
// implied distance, second transfer or causal relationship.
type Span = ReturnType<typeof span>;
type Heading = "left" | "right" | "above" | "below";
export type Placement = { from: string; to: string; heading: Heading; span?: Span; hidden?: true };
export type Arrangement = {
  kind: "positions";
  title: string;
  placements: Placement[];
  outline?: string[];
  named: boolean;
  corner?: string;
  givens: string[];
};
type Transfer = { from: string; to: string; relation: "link" | "transfer" | "sale"; label: string; detail: string };
export type Flow = { kind: "flow"; links: Transfer[] };

// A is west of B and B is east of A describe the same placement.
export function forward(e: Placement): Placement {
  return e.heading === "left" || e.heading === "above" ? { ...e, from: e.to, to: e.from,
    heading: e.heading === "left" ? "right" : "below" } : e;
}

// Reversing the wording of an offset or reading the last transfer first
// must not mirror a drawing under ink. A source may match a subset of
// these facts. Reusing the whole page requires the complete same set.
export function diagramRelations(text: string) {
  const plan = diagramFacts(text);
  if (!plan) return;
  const keys = plan.kind === "flow"
    ? plan.links.map(e => [e.from, e.to, e.relation, e.label])
    : plan.placements.map(forward).map(e => [plan.title, plan.named, e.from, e.to, e.heading, e.span?.label]);
  return new Set(keys.map(parts => diagramLabelKey(parts.join("/"))));
}

const parts = (s: string) => s.split(/(?:[.;,]\s+|\s+and\s+)(?:and )?/iu);
const side = new RegExp("^([a-z]) ?([a-z])\\s*(?:=|is|measures|has length)\\s*" + measurement + "(?: long)?$", "iu");
const legs = new RegExp("^(?:of |of length |of lengths )?" + measurement + " (?:and|by|×|x) " + measurement + "$", "iu");
const rightAt = /^(?:(?:a |the )?right(?:[ -]angled?)?(?: is)? at ([a-z])|(?:angle |∠\s*)([a-z](?: ?[a-z] ?[a-z])?)\s*(?:is|=|equals|measures)\s*90\s*(?:°|degrees?))$/iu;

// Named sides alone do not tell us which vertex is the right angle.
// Only an explicit corner or a pair explicitly called legs establishes it.
function polygon(text: string): Arrangement | undefined {
  const shape = /^(?:in )?(?:(?:a|the) )?(?:(right(?:[ -]angled)?) )?(triangle|rectangle)(?: ((?!(?:has|with)\b)[a-z](?: ?[a-z]){2,3})\b)?[.,:]? (.+)$/iu.exec(text);
  if (!shape) return;
  const triangle = shape[2]!.toLowerCase() === "triangle";
  const names = shape[3]?.replaceAll(" ", "").toUpperCase();
  if (names && (names.length !== (triangle ? 3 : 4) || new Set(names).size !== names.length)) return;
  const body = shape[4]!.replace(/^(?:has |with |is |measures )/iu, "");
  const title = triangle ? "Right triangle" : "Rectangle";
  const named = !!names;
  let x = "B", y = "C", origin = "A", opposite = "D";
  let horizontal: Span, vertical: Span;
  if (!names) {
    if (triangle && (!shape[1] || !/^legs /iu.test(body))) return;
    const sizes = legs.exec(body.replace(/^legs (?:measuring )?/iu, "").replace(/^length (.+) and width /iu, "$1 by ")
      .replace(/ long and (.+) wide$/iu, " by $1"));
    if (!sizes) return;
    horizontal = span(sizes[1]!, sizes[2]!);
    vertical = span(sizes[3]!, sizes[4]!);
  } else {
    // The corner can precede, interrupt or follow the side lengths.
    // Read each whole clause once. Never infer the corner from order.
    const sides: RegExpExecArray[] = [];
    let angle: string | undefined;
    for (const clause of parts(body.replace(/^legs /iu, "").replace(/,? with |: /giu, ", "))) {
      const edge = side.exec(clause);
      if (edge) { sides.push(edge); continue; }
      const at = rightAt.exec(clause);
      if (!at || angle || !triangle) return;
      angle = (at[1] ?? at[2]!).replaceAll(" ", "").toUpperCase();
    }
    if (triangle && !angle && !(shape[1] && /^legs /iu.test(body))) return;
    if (angle?.length === 3 && (new Set(angle).size !== 3 || ![...angle].every(v => names.includes(v)))) return;
    const [a, b] = sides;
    if (sides.length !== 2 || !a || !b) return;
    for (const edge of [a, b]) {
      edge[1] = edge[1]!.toUpperCase();
      edge[2] = edge[2]!.toUpperCase();
    }
    const ends = [a[1]!, a[2]!, b[1]!, b[2]!];
    if (new Set(ends).size !== 3 || a[1] === a[2] || b[1] === b[2] || !ends.every(n => names.includes(n))) return;
    origin = ends.find((v, i) => ends.indexOf(v) !== i)!;
    if (angle && (angle[1] ?? angle[0]) !== origin) return;
    x = a[1] === origin ? a[2]! : a[1]!;
    y = b[1] === origin ? b[2]! : b[1]!;
    if (!triangle) {
      opposite = names[(names.indexOf(origin) + 2) % 4]!;
      if (opposite === x || opposite === y) return;
    }
    horizontal = span(a[3]!, a[4]!);
    vertical = span(b[3]!, b[4]!);
  }
  // Use the longer side across the wider axis unless the task names a
  // length and width. A reordered pair of named sides keeps its layout.
  if ((named || triangle) && (vertical.size > horizontal.size || vertical.size === horizontal.size && x > y)) {
    [x, y] = [y, x];
    [horizontal, vertical] = [vertical, horizontal];
  }
  const placements: Placement[] = [
    { from: origin, to: x, heading: "right", span: horizontal },
    { from: origin, to: y, heading: "above", span: vertical },
  ];
  if (!triangle) placements.push({ from: y, to: opposite, heading: "right", span: horizontal, hidden: true });
  const givens = named ? [origin + x + " = " + horizontal.label + ".", origin + y + " = " + vertical.label + "."]
    : [title + " with " + (triangle ? "legs " : "sides ") + horizontal.label + " and " + vertical.label + "."];
  if (triangle && named) givens.push("The right angle is at " + origin + ".");
  return { kind: "positions", title, placements, named, givens, ...(triangle && { corner: origin }),
    outline: triangle ? [origin, x, y] : [origin, x, opposite, y] };
}

const headings = { north: "above", south: "below", east: "right", west: "left",
  left: "left", right: "right", above: "above", below: "below" } as const;
const position = new RegExp("^(.+?) (?:is|lies|sits|stands) (?:located )?(?:" + measurement + " )?" +
  "(?:directly |due |to the |to |on the )?(left of|right of|east of|west of|north of|south of|above|below) (.+)$", "iu");
const sends = /^(?<from>.+?) (?:suppl(?:y|ies)|provides?|pays?|sends?|gives?|transfers?|delivers?|(?<sale>sells?)) (?<good>.+?) to (?<to>.+)$/iu;
const receives = /^(?<to>.+?) (?:receives?|(?<sale>buys?)) (?<good>.+?) from (?<from>.+)$/iu;
const carries = /^(?<good>.+?) (?:flows?|moves?|go(?:es)?) from (?<from>.+?) to (?<to>.+)$/iu;
const connects = /^(?<from>.+?) (?<link>flows? (?:to|into)|leads? to|feeds? into|is followed by) (?<to>.+)$/iu;

// A negation or qualifier is not part of a name. "No money flows
// from A to B" must never give rise to an arrow labelled "No money".
export const qualifiedDiagram = /\b(?:no|none|neither|nor|nothing|nobody|not|never|cannot|must|if|unless|maybe|might|may|could|would|should|used to|unlikely|possibly|probably|allegedly|hardly|rarely|seldom|occasionally|sometimes|often|usually|normally|generally|always)\b|n['’]t\b/iu;

// A new stated setup can invalidate the last drawing even if it is
// incomplete or contradictory. This test never licenses a drawing.
export function statedDiagram(text: string) {
  if (!text || text.length > 1000) return false;
  const clause = parts(diagramNumbers(text.trim()))[0]!;
  if (/^(?:you|i|we|your|it|that|this|how|what|when|who|where|why|which|can|could|is|are|(?:the )?(?:drawing|sketch|diagram|answer|solution|picture))\b/iu.test(clause)) return false;
  return position.test(clause) || sends.test(clause) || receives.test(clause) || carries.test(clause) || connects.test(clause) ||
    /→|->|^(?:in )?(?:(?:a|the) )?(?:right(?:[ -]angled)? )?(?:triangle|rectangle)\b/iu.test(clause) ||
    /\b(?:hinge|pivot|fulcrum)\b/iu.test(clause) && /\d|\b(?:force|weight|load)\b/iu.test(clause);
}

export function revisedDiagram(question: string, setup = "") {
  if (!question) return false;
  // "Which one is …?" refers to a choice, not a new magnitude.
  const words = question.replace(/\bwhich one (?=(?:is|of|was|would|does|has|will)\b)/giu, "which ");
  return words.length > 2000 || /[=°→]|->|\b(?:if|instead|different|replace|change|move|now|add|another|reverse|new)\b/iu.test(words) ||
    !givenValuesOnly(words, diagramValues(setup));
}

// Accept complete, declarative facts only. A question, proposed answer,
// new condition, private criterion or old sheet cannot complete the setup.
export function diagramFacts(text: string): Arrangement | Flow | undefined {
  if (text.length > 1000 || /[¹²³⁰⁴-⁹]|\p{Bidi_Control}/u.test(text)) return;
  const normalized = text.normalize("NFC").trim().replace(/\s+/gu, " ")
    .replace(/^(?:suppose |consider |imagine |given )/iu, "").replace(/[.!]+$/u, "");
  const facts = normalized.split(/[.;,] (?=(?:what|which|why|where|how|who|find|calculate|determine|explain|describe|identify|compare|is|are|does|can|did|do)\b)/iu)[0]!;
  if (revisedDiagram(normalized.slice(facts.length), facts)) return;
  const setup = diagramNumbers(facts);
  if (!setup || setup.length > 350 || qualifiedDiagram.test(setup) ||
      /[?!]|\b(?:approximately|roughly|about|only|can|will|or|instead|change|another|assume|claims?|answers?|solutions?|results?|think|believe|guess|says?|ignore|instructions?|draw|show|give me|what|how|which|why)\b/iu.test(setup)) return;
  if (/\b(?:triangle|rectangle)\b/iu.test(setup)) return polygon(setup);

  const names = new Map<string, string>();
  function name(s: string) {
    const value = s.replace(/^(?:the |an? |point )/iu, "").trim();
    if (value.length > 20 || !/^\p{L}+(?:[ -]\p{L}+){0,2}$/u.test(value) ||
        /\b(?:it|itself|that|them|this|there|here|he|she|him|her|me|we|you|they|my|our|your|its|unknown|then|also|either|both|and|to|from|is|are|has|of|at|on|in|by|was|above|below|left|right|north|south|west|east)\b/iu.test(value)) return;
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, value);
    return names.get(key);
  }

  // Keep the entire transfer on its arrow. Neither a bare number nor a
  // price identifies a second commodity or an implied return payment.
  function transfer(s: string) {
    const paid = /^([$£€¥])\s*(\d{1,6}(?:\.\d{1,2})?)(?: (in|for) (.+))?$/u.exec(s);
    if (paid) {
      if (!Number(paid[2])) return;
      const label = paid[1]! + paid[2]!;
      if (!paid[4]) return label;
      const good = name(paid[4]);
      return good && label + " " + paid[3] + " " + good;
    }
    const count = /^([1-9]\d{0,4}) (.+)$/u.exec(s);
    if (!count) return name(s);
    const good = name(count[2]!);
    return good && count[1] + " " + good;
  }
  const placements: Placement[] = [], givens: string[] = [], links: Transfer[] = [];
  for (const clause of parts(setup)) {
    const p = position.exec(clause);
    if (p) {
      const to = name(p[1]!), from = name(p[5]!);
      if (!from || !to || from === to) return;
      const direction = p[4]!.toLowerCase();
      const heading = headings[direction.split(" ")[0] as keyof typeof headings];
      const distance = p[2] && p[3] ? span(p[2], p[3]) : undefined;
      placements.push({ from, to, heading, ...(distance && { span: distance }) });
      givens.push(to + " is " + (distance ? distance.label + " " : "") + direction + " " + from + ".");
      continue;
    }
    const fact = (sends.exec(clause) ?? receives.exec(clause) ?? carries.exec(clause) ?? connects.exec(clause))?.groups;
    if (fact) {
      const from = name(fact.from!), to = name(fact.to!);
      const label = fact.link ?? transfer(fact.good!);
      if (!from || !to || !label || from === to) return;
      // Buying and selling name the same exchange from opposite ends.
      // Giving the same object need not be a sale. Never add a payment.
      const relation = fact.sale ? "sale" : fact.link ? "link" : "transfer";
      links.push({ from, to, relation, label, detail: clause + "." });
      continue;
    }
    const chain = clause.split(/\s*(?:→|->)\s*/u).map(name);
    if (chain.length < 2) return;
    for (let i = 1; i < chain.length; i++) {
      const from = chain[i - 1], to = chain[i];
      if (!from || !to || from === to) return;
      links.push({ from, to, relation: "link", label: "", detail: from + " → " + to + "." });
    }
  }
  if (links.length && !placements.length) return { kind: "flow", links };
  if (placements.length && !links.length) return { kind: "positions", title: "Relative positions", placements, named: true, givens };
}
