import type { CorrectionSource, MaterialDraft, MaterialPart } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import { inseparable, reviseMaterial, type SavedMaterialEdit } from "./material-reading.js";

// This is an explicit update to public prose or a table. An amendment
// does not turn a task, uncertain transcription or worked key into a fact.
const prose = ["reading","reference","context","account","table"];
function clear(part: MaterialPart) {
  const r = part.reading;
  return part.visibility === "open" && prose.includes(part.role) && !part.label && !part.addition &&
    !part.concern && !part.context && r && (r.method === "text" || r.method === "layout") &&
    !r.uncertainty && !r.marks && !r.diagram && ["heading","body","given","table","row"].includes(r.role) &&
    !inseparable(part);
}
const line = (p: MaterialPart) => ["body","given","row"].includes(p.reading?.role ?? "");

export function canAmend(item: MaterialDraft) {
  return item.selected && !item.missingContext && !item.issue && prose.includes(item.role) &&
    item.parts.every(clear) && item.parts.some(line);
}

// A short, self-contained note can travel whole. Pin the whole edition,
// including its qualifications and author. Never follow another amendment.
export function canSupportCorrection(item: MaterialDraft) {
  return item.parts.length <= 10 && item.role !== "table" &&
    !item.links.some(l => l.relation === "uses" || l.relation === "continues") &&
    canAmend(item) && item.parts.every(p => !p.correction && !p.correctionFrom &&
      ["body","given","heading"].includes(p.reading!.role)) &&
    item.parts.reduce((n,p) => n + p.text.length,0) <= 1800;
}

// 'live' contains only selected, non-retired readings of ready, active
// sources for this owner and subject. A standalone edition has no context.
export function correctionSource(live: ReadonlyMap<string, MaterialDraft>, ref: CorrectionSource) {
  const note = live.get(ref.id);
  if (note && canSupportCorrection(note) && note.parts.some(p =>
      p.sourceID === ref.sourceID && p.segmentID === ref.segmentID && line(p)) &&
      hash([note,[]]) === ref.version) return note;
}

export function validUpdate(item: MaterialDraft, p: MaterialPart) {
  return p.correctionFrom && p.correctionFrom.sourceID !== p.sourceID && p.correctionFrom.id !== item.id &&
    p.correction && p.correction !== p.text.trim() && line(p) && canAmend(item);
}

export function reviseSavedReading(readings: MaterialDraft[], edit: SavedMaterialEdit,
  resolve?: (ref: CorrectionSource) => MaterialDraft | undefined) {
  const item = readings.find(m => m.id === edit.id);
  for (const change of edit.corrections ?? []) {
    if (change.from === undefined) continue;
    const p = item?.parts.find(p => p.segmentID === change.segmentID);
    if (p) delete p.correctionFrom;
  }
  const revised = reviseMaterial(readings, edit);
  for (const change of edit.corrections ?? []) {
    if (!change.from) continue;
    const p = revised.parts.find(p => p.segmentID === change.segmentID)!;
    p.correctionFrom = change.from;
    if (!validUpdate(revised,p) || !resolve?.(change.from))
      throw new DomainError("INVALID_CORRECTION", "Choose a current supporting passage in another file and enter the updated reading.", 409);
  }
  return revised;
}
