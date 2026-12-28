import type { SourcePassage } from "@knowledge/contracts";

// Passage IDs restart in every document. A window for an inferred link
// can contain "p1-s1" from several different originals.
type Passage = SourcePassage & { sourceID?: string };

// Compatibility folding changes notation (for example x² to x2).
// Use the same literal comparison as the objective evidence check.
export const readingText = (s: string) => s.normalize("NFC").replace(/\u00ad/g, "").replace(/\s+/gu, " ").trim();

/** Validated parents precede their children. Follow containment in the
 * original, never proximity or arrows. A doubtful label is local, whereas
 * an entire learner response can consist of otherwise legible steps. */
export function readingRestrictions(source: SourcePassage[]) {
  const held = new Map<string, string>(), excluded = new Set<string>(), columns = new Map<string, number>();
  for (const { id, reading: r } of source) {
    if (!r) continue;
    if (r.role === "table" && r.cells?.length) columns.set(id, r.cells.length);
    const width = r.parentID && columns.get(r.parentID);
    if (["response", "deleted", "blank"].includes(r.role) || (r.parentID && excluded.has(r.parentID))) {
      excluded.add(id);
      held.set(id, "The original contains a response, crossed-out work or an answer space.");
    } else if (r.role === "row" && width && r.cells?.length !== width) {
      held.set(id, "This row does not match the number of columns in its header. Check the original table.");
    } else if (r.uncertainty && !["row", "table", "figure"].includes(r.role)) held.set(id, r.uncertainty);
  }
  return { held, excluded };
}

/** Supplement a positional window with explicit reading relationships.
 * The required partition and citation eligibility stay with the caller. */
export function readingIndex<T extends Passage>(source: T[]) {
  const key = (part: T, id: string) => (part.sourceID ?? "") + "/" + id;
  const byID = new Map(source.map(p => [key(p, p.id), p]));
  const order = new Map(source.map((p, i) => [p, i]));
  const neighbors = new Map<T, Set<T>>();
  function parent(p: T) {
    const id = p.reading?.parentID;
    return id ? byID.get(key(p, id)) : undefined;
  }
  function connect(a: T, b: T) {
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    neighbors.get(a)!.add(b);
  }
  for (const p of source) {
    const owner = parent(p);
    if (owner?.reading?.role === "figure") connect(owner, p);
    for (const link of p.reading?.links ?? []) {
      const target = byID.get(key(p, link.targetID));
      if (target) { connect(p, target); connect(target, p); }
    }
  }

  function expand(anchors: T[], window: T[], remainingBytes: number): T[] {
    const known = new Set(window), added: T[] = [];
    function include(p: T) {
      if (known.has(p) || added.length >= 16) return;
      const cost = Buffer.byteLength(JSON.stringify(p)) + 1;
      if (cost > remainingBytes) return;
      remainingBytes -= cost;
      known.add(p);
      added.push(p);
    }
    // Include a header's own parent even when the header is already
    // inside the positional window. Never follow an arbitrary graph walk.
    const visited = new Set<T>();
    function ancestors(p: T) {
      for (let a = parent(p); a && !visited.has(a) && added.length < 16; a = parent(a)) {
        visited.add(a);
        include(a);
      }
    }
    for (const p of anchors) {
      const a = parent(p);
      if (a) include(a);
    }
    for (const p of anchors) for (const q of neighbors.get(p) ?? []) include(q);
    for (const p of [...anchors, ...added]) ancestors(p);
    return added.length ? [...window, ...added].sort((a,b) => order.get(a)! - order.get(b)!) : window;
  }
  // A nonlocal label at either end does not fill the gap before it.
  function omissions(anchor: T, window: T[]) {
    const before = order.get(anchor)! - window.indexOf(anchor);
    return { hasEarlierSource: before > 0, hasLaterSource: source.length - window.length > before };
  }
  return { parent, expand, omissions };
}

// Preserve the same observations for the first extraction and the later
// independent direction check. PDF prose does not need a box on every line.
export function readingDetails(p: SourcePassage) {
  const r = p.reading;
  if (!r) return;
  return { role: r.role, parent: r.parentID, links: r.links, cells: r.cells,
    marks: r.marks, uncertainty: r.uncertainty,
    ...((r.method === "vision" || r.marks) && { region: r.region, turn: r.turn }) };
}

export const hasStructuredReading = (p: SourcePassage) => p.reading?.method === "vision" || !!p.reading?.cells?.length;

export const readingInstructions = `
Read each figure with its labels, endpoints and conditions. Links run from the containing part to targetID.
Regions are approximate [left,top,right,bottom] in thousandths of the page before the indicated clockwise turn.
Use them to locate labels, never to measure a value, infer a right angle, or assume a drawing is to scale.
Read cells in order with their parent header, preserving empty positions. Column alignment is structural.
Do not guess column alignment if the widths differ. A learner response, deletion or answer space
includes the parts nested inside it. Distinguish supplied solutions from learner work.
A nearby line alone is not a parent.
The reading can be incomplete. Never supply an unseen label, direction, missing value or answer.`;
