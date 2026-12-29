import type { MaterialDelivery, MaterialPart } from "@knowledge/contracts";
import { evidenceKey as key } from "./material-evidence.js";
import { focalFigure, publicReading, readingFocus } from "./lesson-reading.js";

// Bound the actual encoded reading, not the length of the source strings.
export const readingBudget = 9900;
export const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
export const readingLimit = "The required reading is too long for one lesson. Choose a shorter section or ask a question in Study.";

// Use the same estimate in the lesson picker and at the model boundary.
export const imageReserve = (target?: MaterialPart) => target ? bytes({
  imageSegmentID: target.segmentID, image: true, partialImage: true,
  imageRegion: [1000,1000,1000,1000], imageTurnApplied: 270,
}) : 0;

export function fitsReading(delivery: MaterialDelivery, required?: ReadonlySet<string>) {
  if (!required?.size && !delivery.item.hasCorrectionSource) return true;
  const reading = publicReading(delivery);
  const focus = readingFocus(reading.parts,reading.item.role);
  if (!focus) return false;
  const segmentID = focus.segmentID;
  const target = focalFigure(reading.parts,segmentID);
  return !!excerpt({ item:reading, criterionIDs:[], segmentID, required },readingBudget-imageReserve(target),target);
}

export type ReadingSelection = {
  item: MaterialDelivery; criterionIDs: string[]; segmentID: string; relation?: "compares" | "related" | "added";
  required?: ReadonlySet<string> | undefined;
};

function project(p: MaterialPart) {
  return { sourceID: p.sourceID, segmentID: p.segmentID, page: p.page, region: p.reading?.region,
    method: p.reading?.method, structure: p.reading?.role, parentID: p.reading?.parentID, turn: p.reading?.turn,
    role: p.role, text: p.text, ...(p.correction && { origin: "learner correction", verbatim: false }),
    ...(p.correctionFrom && { basedOn: { sourceID:p.correctionFrom.sourceID, segmentID:p.correctionFrom.segmentID } }),
    uncertainty: p.concern, context: p.context, author: p.contextAuthor, label: p.label, cells: p.reading?.cells };
}

// Limit encoded bytes, not JS characters. Include the selected passage,
// its parent (especially the column header) and local context in source
// order. Never present a shortened line as a complete quotation.
export function excerpt({ item: { item, parts }, criterionIDs, segmentID, relation, required }: ReadingSelection, budget: number, figure?: MaterialPart) {
  const focus = parts.findIndex(p => p.segmentID === segmentID && !p.context);
  if (focus < 0) return;
  const row = { id: item.id, version: item.version, title: item.title, role: item.role, author: item.author,
    criterionIDs, segmentID, relation, issue: item.issue, parts: [] as ReturnType<typeof project>[], excerpt: false };
  let room = budget - bytes(row);
  // Don't clip a long line or drop its original cells when the complete
  // selection fits. Stop measuring once it is known to need an excerpt.
  let measured = 0;
  for (const p of parts) {
    const part = project(p);
    measured += bytes(part) + 1;
    if (measured > room) break;
    row.parts.push(part);
  }
  if (row.parts.length === parts.length) {
    if (required?.size) {
      const seen = new Set(parts.map(p => key(p.sourceID,p.segmentID)));
      for (const id of required) if (!seen.has(id)) return;
    }
    return row;
  }
  if (item.hasCorrectionSource) return;
  row.parts = [];
  const byID = new Map(parts.map((p,i) => [key(p.sourceID,p.segmentID),i]));
  const selected = new Map<number,ReturnType<typeof project>>();
  const parent = (p: MaterialPart) => p.reading?.parentID ? byID.get(key(p.sourceID,p.reading.parentID)) : undefined;
  function take(i: number, limit = room) {
    if (selected.has(i)) return;
    const p = parts[i]!;
    const header = parent(p);
    if (p.reading?.role === "row" && header != null && !selected.has(header)) return;
    const part = project(p);
    let cost = bytes(part) + 1;
    if (cost > limit) {
      // A very wide table can still be read from its original line.
      part.cells = undefined;
      cost = bytes(part) + 1;
      if (cost > limit) {
        part.text = "";
        Object.assign(part,{ excerpt: true });
        const available = limit - bytes(part) - 1;
        if (available < 64) return;
        let text = p.text.slice(0,available);
        while (bytes(text) > available) text = text.slice(0,Math.floor(text.length * 0.9));
        part.text = text.replace(/[\uD800-\uDBFF]$/u,"");
        cost = bytes(part) + 1;
      }
      row.excerpt = true;
    }
    selected.set(i,part);
    room -= cost;
  }
  // Reserve the complete task and exact premises before spending the
  // rest on nearby text. A required table row must retain its header.
  if (required?.size) {
    const essential = new Set([focus]);
    for (const id of required) {
      const index = byID.get(id);
      if (index == null) return;
      essential.add(index);
    }
    for (const index of essential) {
      const p = parts[index]!;
      if (p.reading?.role !== "row") continue;
      const header = parent(p);
      if (header == null || parts[header]!.reading?.role !== "table") return;
      essential.add(header);
    }
    for (const index of [...essential].sort((a,b) => a-b)) {
      take(index);
      if (selected.get(index)?.text !== parts[index]!.text) return;
    }
  }
  const ancestor = parent(parts[focus]!);
  if (ancestor != null) take(ancestor,Math.floor(room * 0.45));
  take(focus,parts.length > 1 ? Math.floor(room * 0.7) : room);
  if (!selected.has(focus)) return;
  if (figure) {
    const index = parts.indexOf(figure);
    take(index);
    // Handwritten labels are often ordinary body lines nested under
    // the sketch. Keep them with it even if a crop trims an edge.
    if (selected.has(index)) for (const [i,p] of parts.entries()) {
      if (parent(p) === index) take(i);
    }
  }
  for (const [i,p] of parts.entries()) {
    if (room < 100) break;
    if (p.reading?.role === "table" || p.reading?.role === "heading" || p.role === "figure") take(i);
  }
  for (let d=1; d<parts.length && room>100; d++) {
    if (focus >= d) take(focus-d);
    if (focus+d < parts.length) take(focus+d);
  }
  row.parts = [...selected].sort(([a],[b]) => a-b).map(([,p]) => p);
  row.excerpt ||= row.parts.length < parts.length;
  return row;
}
