import type { MaterialDelivery, MaterialDraft, MaterialPart, MaterialSummary } from "@knowledge/contracts";
import { displayCells } from "./document-tables.js";
import { inseparable, isFigureLocator, isPrompt, readingTitle, visibility } from "./material-reading.js";
import { materialWarnings, solutionWarning } from "./material-warnings.js";

const eligible = (role: MaterialPart["role"]) => visibility(role) === "open" && role !== "notice" && role !== "original";
const content = (p: MaterialPart) => p.reading?.role !== "blank" && !!(p.correction ?? p.text).trim();

// Run against the catalog's complete entry as well as a fresh tutor
// delivery. Withheld siblings never become a reason to open help.
export function canStartReading(item: MaterialSummary, parts: MaterialPart[]) {
  if (!item.canDiscuss || !eligible(item.role) || !item.editable) return false;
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

export function readingFocus(parts: MaterialPart[], role: MaterialSummary["role"], segmentID?: string) {
  const local = parts.filter(p => !p.context && content(p));
  if (segmentID) return local.find(p => p.segmentID === segmentID);
  const updated = local.find(p => p.correction && p.correctionFrom);
  if (updated && !isPrompt(role)) return updated;
  // An illustrative question in the middle of a reading need not be
  // the exercise. Respect the approved section's instructional focus.
  const topic = local.find(p => p.focus && !isPrompt(p.role) && !p.concern && !p.correction &&
    !p.reading?.uncertainty && !p.label && p.text.includes(p.focus));
  if (!isPrompt(role) && topic) return topic;
  return local.find(p => isPrompt(p.role)) ?? topic ??
    local.find(p => p.role === "figure" || p.reading?.role === "table") ??
    local.find(p => !p.label && p.reading?.role !== "heading") ?? local.find(p => !p.label);
}

// Decide before excerpting. A budget cut must not turn two possible
// diagrams into one apparently unambiguous match.
export function focalFigure(parts: MaterialPart[], segmentID: string) {
  const focus = parts.find(p => !p.context && p.segmentID === segmentID);
  if (!focus || focus.role === "figure") return focus;
  const figures = parts.filter(p => !p.context && p.role === "figure" && p.page === focus.page && p.sourceID === focus.sourceID);
  const parent = figures.find(p => p.segmentID === focus.reading?.parentID);
  if (parent || focus.label) return parent;
  const related = figures.filter(p => p.reading?.parentID === segmentID ||
    focus.reading?.parentID && p.reading?.parentID === focus.reading.parentID);
  if (related.length === 1) return related[0];
  if (figures.length === 1 && !focus.reading?.parentID && !figures[0]?.reading?.parentID) return figures[0];
}

// Keep required evidence beside the task. Don't turn a related example,
// indirect dependency, solution or a lone quotation into a hint. Reading
// access and the exact figure crop remain separately authorized.
export function readingReference(item: MaterialSummary, parts: MaterialPart[], context: MaterialDraft[]): MaterialSummary["reference"] {
  const open = parts.filter(p => p.visibility === "open" && content(p));
  const focus = readingFocus(open,item.role);
  if (!focus) return;
  const ref = ({ sourceID, segmentID }: MaterialPart) => ({ sourceID, segmentID });
  if (item.hasCorrectionSource) {
    const updated = open.filter(p => p.correctionFrom);
    const line = updated[0], note = line?.correctionFrom;
    const support = context.find(m => m.id === note?.id)?.parts.filter(content);
    if (updated.length !== 1 || !line?.correction || !note ||
        !support?.some(p => p.sourceID === note.sourceID && p.segmentID === note.segmentID) ||
        support.reduce((n,p) => n + p.text.length,line.correction.length) > 560)
      return { kind:"reading", parts:[] };
    if (line.reading?.role !== "row") return { kind:"update", parts:[...support.map(ref),ref(line)] };
    // A comparison needs the other rows in the same table. Keep the
    // original order and never show a clipped or ambiguous subset.
    const header = open.find(p => p.sourceID === line.sourceID &&
      p.segmentID === line.reading?.parentID && p.reading?.role === "table" && !p.correction);
    const width = header?.reading?.cells?.length ?? 0;
    if (!header || width < 2 || width > 5) return { kind:"reading", parts:[] };
    const rows = parts.filter(p => p.sourceID === line.sourceID && p.reading?.role === "row" &&
      p.reading.parentID === header.segmentID);
    if (rows.length > 9 || !rows.includes(line) ||
        rows.some(p => !open.includes(p) || p.role !== line.role || p.concern || p.reading?.uncertainty ||
          displayCells(p)?.length !== width) ||
        [...support,header,...rows].reduce((n,p) => n + (p.correction ?? p.text).length,0) > 720)
      return { kind:"reading", parts:[] };
    return { kind:"update", parts:[...support.map(ref),ref(header),...rows.map(ref)] };
  }
  const figure = focalFigure(open,focus.segmentID);
  const exercise = isPrompt(item.role);
  if (exercise && open.some(p => p.role === "figure")) return { kind: "original", parts: [] };
  if (figure && !figure.correction) {
    return { kind: "figure", parts: [ref(figure)] };
  }
  // Do not suggest starting from detached labels or silently pick
  // one sketch when the relationship between drawings is unclear.
  if (open.some(p => !p.context && p.role === "figure")) return { kind: "original", parts: [] };
  const direct = (m: MaterialDraft) => item.links.some(l => l.targetID === m.id && l.relation === "uses");
  const table = !exercise && (item.role === "table" || focus.reading?.role === "table") ||
    exercise && context.length === 1 && context[0]!.role === "table" && direct(context[0]!);
  const accounts = exercise && context.length > 0 && context.every(m => m.role === "account" && direct(m));
  if (!table && !accounts) {
    if (!exercise || (!context.length && open.reduce((n,p) => n + p.text.length + 1,0) <= 361)) return;
    // A stem can sit before the question or in its own short, earlier
    // context section. Never turn a related reading or method into a hint.
    const first = open.findIndex(p => isPrompt(p.role) && p.reading?.role !== "heading");
    const stem = open.slice(0,Math.max(0,first)).filter(p => p.reading?.role !== "heading");
    const setup = context[0];
    const local = !context.length;
    const given = context.length === 1 && setup?.role === "context" && !setup.author && direct(setup) &&
      setup.order < item.order && item.sourceIDs.length === 1 && !setup.startsMidSection &&
      setup.parts.every(p => p.visibility === "open" && p.role === "context" && p.reading?.method !== "vision" &&
        !/[?？؟]/u.test(p.text)) && stem.every(p => p.context);
    if ((local || given) && !item.issue && stem.length && stem.length <= 6 &&
        stem.reduce((n,p) => n + p.text.length,0) <= 720 && stem.every(p =>
          !p.label && !p.addition && !p.concern && !p.correction && !p.reading?.uncertainty &&
          !p.reading?.marks && !p.reading?.cells && !inseparable(p) && !/[?？؟]\s*$/u.test(p.text) &&
          ["reading","context"].includes(p.role) && ["body","given"].includes(p.reading?.role ?? ""))) {
      return { kind:"setup", parts:stem.map(ref) };
    }
    return { kind:"reading", parts:[] };
  }
  const lines = open.filter(p => !!p.context === exercise);
  if (item.issue || !lines.length || lines.length > 10 || lines.reduce((n,p) => n + p.text.length,0) > 720 ||
      lines.some(p => p.addition || p.label || p.correction || p.concern || p.reading?.uncertainty ||
        !["reading","account","context","reference","table"].includes(p.role) ||
        !["heading","body","given","table","row"].includes(p.reading?.role ?? "body"))) return { kind: "reading", parts: [] };
  if (table) {
    const data = lines.filter(p => p.reading?.role !== "heading");
    const width = data[0]?.reading?.cells?.length ?? 0;
    if (data.length < 2 || width < 2 || width > 5 || data.some((p,i) =>
        p.reading?.role !== (i === 0 ? "table" : "row") || p.reading.cells?.length !== width ||
        i > 0 && p.reading.parentID !== data[0]!.segmentID))
      return { kind: "reading", parts: [] };
    return { kind: "table", parts: data.map(ref) };
  }
  return { kind: "accounts", parts: lines.map(ref) };
}

const caution = "Check this reading against the original before relying on it.";
// Keep known public caveats actionable. Never relay arbitrary review notes.
const warnings = new Set([
  ...Object.values(materialWarnings), solutionWarning,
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
    const cells = displayCells(p);
    const table = cells && (reading?.role === "table" || reading?.role === "row") &&
      cells.every(c => !c || text.includes(c) || text.includes(c.replace(/\s+/gu," ")));
    return { sourceID, segmentID, page, role, text, visibility: "open",
      ...(p.addition && { addition: p.addition }), ...(context && { context: true }), ...(label && { label: true }), ...(correction && { correction }),
      ...(correction && p.correctionFrom && keys.has(p.correctionFrom.sourceID + "/" + p.correctionFrom.segmentID) &&
        { correctionFrom: p.correctionFrom }),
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
    !lead || lead.concern || lead.correction ? "Source reading" : readingTitle(lead.text) || "Source reading");
  const author = item.author && projected.some(p => !p.context && p.text.includes(item.author!)) ? item.author : null;
  const { id, version, role, sourceIDs, order, origin, editable, canDiscuss } = item;
  return { item: { id, version, title, role, sourceIDs, order, origin, editable, canDiscuss, author,
    ...(item.hasCorrectionSource && { hasCorrectionSource: true }),
    issue: item.issue ? warning(item.issue) : null,
    links: [], objectives: [], task: null, collection: null }, parts: projected, help: [] };
}
