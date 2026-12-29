import type { MaterialDelivery, MaterialPart, MaterialSummary } from "@knowledge/contracts";
import { inseparable, isFigureLocator, isPrompt, visibility } from "./material-reading.js";
import { materialWarnings } from "./material-warnings.js";

const eligible = (role: MaterialPart["role"]) => visibility(role) === "open" && role !== "notice" && role !== "original";
const content = (p: MaterialPart) => p.reading?.role !== "blank" && !!(p.correction ?? p.text).trim();

// Run against the catalog's complete entry as well as a fresh tutor
// delivery. Withheld siblings never become a reason to open help.
export function canStartReading(item: MaterialSummary, parts: MaterialPart[]) {
  if (!item.canDiscuss || !eligible(item.role) || !(item.editable || item.memberIDs?.length)) return false;
  let focus = false;
  const figures = new Set(parts.filter(p => p.visibility === "open" && p.reading?.role === "figure")
    .map(p => p.sourceID + "/" + p.segmentID));
  for (const p of parts) {
    if (p.visibility !== "open") continue;
    if (!eligible(p.role) || p.addition || p.segmentID.startsWith("original-") || inseparable(p) ||
        ["response","solution","deleted"].includes(p.reading?.role ?? "") ||
        (p.reading?.role === "annotation" && !p.label) || (p.labelOption && !p.label) ||
        (p.label && !figures.has(p.sourceID + "/" + p.reading?.parentID))) return false;
    if (!p.context && !p.label && content(p)) focus = true;
  }
  return focus;
}

export function readingFocus(parts: MaterialPart[], segmentID?: string) {
  const local = parts.filter(p => !p.context && content(p));
  if (segmentID) return local.find(p => p.segmentID === segmentID);
  return local.find(p => isPrompt(p.role)) ??
    local.find(p => p.focus && !p.concern && !p.correction && p.text.includes(p.focus)) ??
    local.find(p => p.role === "figure" || p.reading?.role === "table") ??
    local.find(p => !p.label && p.reading?.role !== "heading") ?? local.find(p => !p.label);
}

const caution = "Check this reading against the original before relying on it.";
// Keep known public caveats actionable. Never relay arbitrary review notes.
const warnings = new Set([
  ...Object.values(materialWarnings), "Check the supplied solution before relying on it.",
  "This reading covers one case. Check which assumptions apply to a new case.",
  "Check where this continuation belongs.", "Choose the relevant table.",
  "Check the following passage for more instructions.", "Check the reference against the original.",
  "Check the required context.", "No legible text. Check the original page.",
]);
const warning = (issue: string) => warnings.has(issue) ? issue : caution;

// An approved transcription doesn't approve a machine's description,
// guesses about marks, unselected captions, or unrestricted free-form
// metadata. Surface the location of doubt without repeating its contents.
export function publicReading({ item, parts }: MaterialDelivery): MaterialDelivery {
  const visible = parts.filter(p => p.visibility === "open" && content(p));
  const keys = new Set(visible.map(p => p.sourceID + "/" + p.segmentID));
  const projected = visible.map<MaterialPart>(p => {
    const { sourceID, segmentID, page, role, reading, correction, context, contextAuthor, label } = p;
    const text = correction ?? p.text;
    const uncertain = p.concern || reading?.uncertainty;
    const focus = p.focus && !context && !correction && !uncertain && !label && !isPrompt(item.role) &&
      !isPrompt(role) && text.includes(p.focus) ? p.focus : undefined;
    const cells = reading?.cells;
    const table = !correction && cells && (reading.role === "table" || reading.role === "row") &&
      cells.every(c => !c || text.includes(c) || text.includes(c.replace(/\s+/gu," ")));
    return { sourceID, segmentID, page, role, text, visibility: "open",
      ...(p.addition && { addition: p.addition }), ...(context && { context: true }), ...(label && { label: true }), ...(correction && { correction }),
      ...(contextAuthor && text.includes(contextAuthor) && { contextAuthor }),
      ...(focus && { focus }),
      ...(uncertain && { concern: warning(uncertain) }),
      ...(reading && { reading: { method: reading.method, role: reading.role,
        parentID: reading.parentID && keys.has(sourceID + "/" + reading.parentID) ? reading.parentID : null,
        ...(reading.region && { region: reading.region }), ...(reading.turn != null && { turn: reading.turn }),
        ...(table && { cells }) } }),
    };
  });
  const lead = projected.find(p => !p.context && !p.label && p.role !== "example" && p.reading?.role !== "step");
  const topic = projected.find(p => p.focus)?.focus;
  const title = isPrompt(item.role) ? "Source task" : topic ?? (item.role === "example" ? "Worked example" :
    lead && isFigureLocator(lead.text,lead.reading) ? "Source diagram" :
    !lead || lead.concern || lead.correction ? "Source reading" : lead.text.slice(0,100).toWellFormed());
  const author = item.author && projected.some(p => !p.context && p.text.includes(item.author!)) ? item.author : null;
  const { id, version, role, sourceIDs, order, origin, editable, canDiscuss } = item;
  return { item: { id, version, title, role, sourceIDs, order, origin, editable, canDiscuss, author,
    issue: item.issue ? warning(item.issue) : null,
    links: [], objectives: [], task: null, collection: null }, parts: projected, help: [] };
}
