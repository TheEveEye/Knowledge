import type { MaterialRole, SourcePassage } from "@knowledge/contracts";

// A locator is never a unit boundary by itself. Use the actual source tree
// first. In a spatial manuscript, a new diagram or a fresh heading resets
// the chain even when the previous calculation has no closing punctuation.
export function structure(source: SourcePassage[]) {
  const byID = new Map(source.map(p => [p.id, p]));
  const roots = new Map<string,string>(), annotations = new Map<string,string>();
  const captions = new Map<string,string>();
  const numbered = /^(?:[IVXLCDM]+|[\p{L}]|\d+)[.)]\s+/u;
  const parent = (p: SourcePassage) => byID.get(p.reading?.parentID ?? "");
  const level = (p: SourcePassage) => p.reading?.region?.[0];
  const headings = new Map<string,string>();
  const isPoint = (p: SourcePassage) => p.reading?.role === "body" && numbered.test(p.text.trim());
  for (const p of source) {
    const owner = parent(p);
    if (!owner || p.id === owner.id) continue;
    if (p.reading?.role === "annotation" && p.page === owner.page &&
        ["figure","equation","step","body","heading"].includes(owner.reading?.role ?? "")) {
      annotations.set(p.id,owner.id);
    }
    if (p.reading?.role === "heading" && owner.reading?.role === "heading") headings.set(p.id,owner.id);
    // In a nested outline keep the whole numbered argument, including a
    // continuation on the next page. Do not equate parallel list members.
    if (p.reading?.method !== "vision" && p.reading?.role === "body" &&
        (isPoint(owner) || roots.has(owner.id)) &&
        (!isPoint(p) || level(p) == null || level(owner) == null || level(p)! > level(owner)!)) {
      const root = roots.get(owner.id) ?? owner.id;
      roots.set(owner.id,root);
      roots.set(p.id,root);
    }
  }
  let anchor: SourcePassage | undefined, previous: SourcePassage | undefined;
  let equations = 0, figure = false;
  const reset = (p: SourcePassage | undefined) => {
    anchor = p; equations = 0; figure = false;
  };
  for (let i=0; i<source.length; i++) {
    const p = source[i]!, r = p.reading, owner = parent(p);
    if (r?.method !== "vision" || r.role === "deleted" || r.role === "response") {
      reset(undefined); previous = undefined; continue;
    }
    if (r.role === "annotation") continue;
    const rect = r.region, last = previous?.reading?.region;
    const siblingCaption = r.role === "heading" && rect && source[i+1]?.reading?.role === "heading" &&
      source[i+1]?.page === p.page && Math.abs((source[i+1]?.reading?.region?.[1] ?? -1000) - rect[1]!) < 22;
    const sameLine = last && rect && Math.abs(last[1]! - rect[1]!) < 20 && rect[0]! > last[0]!;
    if (p.page !== previous?.page || (rect && last && rect[1]! - last[3]! > 75)) reset(undefined);
    switch (r.role) {
      case "heading":
        if (!(figure && !equations && (siblingCaption || sameLine && previous?.reading?.role === "heading"))) reset(p);
        break;
      case "figure":
        if (previous?.reading?.role !== "heading" || figure || equations) reset(p);
        figure = true;
        break;
      case "equation": case "step":
        if (!anchor || numbered.test(p.text.trim()) && !owner ||
            (!figure && !equations && !owner && previous?.reading?.role === "body" && !sameLine)) reset(p);
        equations++;
        break;
      case "body": case "given":
        if (r.role === "given" && previous?.reading?.role === "given" && anchor && !equations &&
            previous.reading.parentID === r.parentID && previous.page === p.page) {
          // Retain a run of givens under its first member.
          break;
        } else if (owner && owner.reading?.role !== "figure" && owner.page === p.page && !equations) {
          anchor = byID.get(roots.get(owner.id) ?? owner.id);
        } else if (previous?.reading?.role !== "heading" || !sameLine) reset(p);
        break;
      default: reset(undefined);
    }
    if (anchor && anchor !== p) {
      roots.set(anchor.id,anchor.id);
      roots.set(p.id,anchor.id);
    }
    previous = p;
  }
  // A column of diagrams can be keyed to an adjacent column of givens.
  // Require corresponding rows, not just figures on the same page. Each
  // diagram keeps its original segment, region and attached labels.
  const rows = source.filter(p => p.reading?.role !== "annotation");
  for (let i=1; i<rows.length; i++) {
    const first = rows[i]!;
    if (first.reading?.method !== "vision" || first.reading.role !== "given" ||
        roots.get(first.id) !== first.id || rows[i-1]?.reading?.role !== "figure") continue;
    let end = i+1;
    while (rows[end]?.reading?.role === "given" && roots.get(rows[end]!.id) === first.id) end++;
    const start = i - (end-i);
    if (end-i < 2 || start < 0) continue;
    const figures = rows.slice(start,i);
    const aligned = figures.every((p,j) => {
      const box = p.reading?.region, label = rows[i+j]?.reading?.region;
      return p.page === first.page && p.reading?.role === "figure" && !roots.has(p.id) &&
        box && label && box[2]! < label[0]! && box[1]! < label[3]! && label[1]! < box[3]!;
    });
    if (!aligned) continue;
    const root = figures[0]!.id;
    for (const p of figures) roots.set(p.id,root);
    for (let j=i; j<rows.length && roots.get(rows[j]!.id) === first.id; j++) roots.set(rows[j]!.id,root);
    i=end-1;
  }
  for (const p of source) {
    const title: string[] = [];
    let id = p.reading?.role === "heading" ? p.id : p.reading?.parentID;
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const h = byID.get(id);
      if (!h) break;
      if (h.reading?.role === "heading") title.unshift(h.text.replace(/^#{1,6}\s+/u,""));
      id = headings.get(id) ?? h.reading?.parentID;
    }
    if (title.length) captions.set(p.id,title.slice(-2).join(" › ").slice(0,200));
  }
  return { roots, annotations, captions, byID };
}

export function diagramLabel(p: SourcePassage, owner?: SourcePassage) {
  const r = p.reading, box = owner?.reading?.region, rect = r?.region;
  if (owner?.reading?.role !== "figure" || !box || !rect || r?.role !== "annotation" ||
      r.uncertainty || r.marks?.trim() || owner.page !== p.page || r.turn !== owner.reading.turn ||
      !/[\p{L}°⊥∥]/u.test(p.text) ||
      !/^[\p{L}\p{M}\p{N}₀-₉⁰-⁹_⊥∥⃗Δθ°′″'/. -]{1,28}$/u.test(p.text) ||
      /(?:answer|solution|correct|student|learner|attempt|work|guess|handwritten response|checkmark|marked|deleted|crossed|filled|key|facit|svar|antwort|respuesta|réponse)/iu.test(p.text)) return false;
  const x = (rect[0]! + rect[2]!)/2, y = (rect[1]! + rect[3]!)/2;
  return x >= box[0]! && x <= box[2]! && y >= box[1]! && y <= box[3]!;
}

export const instructionTask = (text: string) =>
  /^(?:\d+[.):]\s*)?(?:derive|calculate|compare|explain|write|prove|discuss|determine|justify|identify|solve|find|show that|estimate|evaluate|sketch|draw|beräkna|förklara|décrivez|calculez|calcula|bestimmen|déterminez)\b/iu.test(text) || /[?？]\s*$/u.test(text);

export function unitRole(original: MaterialRole, role: MaterialRole, sourceRole?: string): MaterialRole {
  if (original === "question" || original === "assignment" || original === "account" || original === "table") return original;
  if (role === "example" || sourceRole === "step") return "example";
  if (role === "figure" && original === "reading") return "figure";
  if (original === "figure" && sourceRole === "equation") return "example";
  if (original === "context" && ["figure","reading","reference"].includes(role)) return role;
  return original;
}
