import { materialRoles, materialRelations, type MaterialDraft, type MaterialPart, type MaterialRole, type LibraryEntity,
  type MaterialLink, type SourcePassage } from "@knowledge/contracts";
import { z } from "zod";
import { DomainError, hash, jsonArray, jsonObject, requireValue, stringValue } from "./core.js";
import { proposeNeighbors } from "./material-neighbors.js";
import { key, keySection, inlineKey, protectedSection, taskSection, teacherSection } from "./document-headings.js";
import { materialWarnings } from "./material-warnings.js";
import { isColumnDivider } from "./document-tables.js";
import { diagramLabel, instructionTask, structure, unitRole } from "./material-structure.js";

// Suggestions from the existing extraction call. Literal text, order, region
// and containment always come from the reader, even for an unfamiliar form.
export const interpretation = z.strictObject({
  segmentID: z.string(), role: z.enum(materialRoles), author: z.string().nullable(),
  continues: z.string().nullable(), references: z.array(z.string()), doubt: z.string().nullable(),
});
export type Interpretation = z.infer<typeof interpretation>;
const answerWarning = "The answer may be visible in the original.";
const clean = (s: string) => s.trim().replace(/^(?:#{1,6}\s*|[*_>]+\s*)/u, "").replace(/[*_]+$/u, "").trim();
const number = (s: string) => clean(s).match(/^(?:(?:question|q|problem|uppgift|fråga|exercise|exercice|ejercicio|aufgabe)\s*)?(\d+)(?:[.):\s]|$)/iu)?.[1];
const task = /^(?:(?:\d+|[a-z])[.)]\s*)?(?:task|assignment|question|exercise|problem|fråga|uppgift|exercice|ejercicio|aufgabe|calculate|compare|explain|write|prove|discuss|determine|justify|identify|solve|find|describe|décrivez|beräkna|förklara)\b/iu;
const byline = /^([\p{Lu}][\p{L}\p{M}’'.-]*(?:\s+[\p{Lu}][\p{L}\p{M}’'.-]*){0,3}):\s+[“"'‘«]|[”"'’»]\s*[—–-]\s*(.{1,80})$/u;
export const isPrompt = (r: MaterialRole) => r === "question" || r === "assignment";
export function previewText(text: string) {
  if (key.test(clean(text))) return "";
  const index = text.search(inlineKey);
  return index < 0 ? text : text.slice(0, index).trim();
}
export function inseparable(p: MaterialPart) {
  return [p.text, p.correction, p.reading?.marks, ...p.reading?.cells ?? []]
    .some(text => !!text && (inlineKey.test(text) || key.test(clean(text))));
}
/** Listing an item should not expose an answer, a detached label or a doubtful transcription. */
export function previewLines(parts: MaterialPart[]) {
  const drawings = new Set(parts.filter(p => p.reading?.role === "figure").map(p => p.segmentID));
  return parts.filter(p => p.visibility === "open" && !p.context && !p.label && !p.addition &&
    !drawings.has(p.reading?.parentID ?? "") && p.role !== "example" &&
    !["heading","blank","annotation","step","equation","figure"].includes(p.reading?.role ?? "") &&
    !p.reading?.uncertainty && !p.concern && !/^\[\w+\]$/u.test(p.text) && !inseparable(p));
}
export function taskLabel(p: MaterialPart) {
  const text = clean(p.text);
  return !/[?？؟]/u.test(text) && !task.test(text) && !instructionTask(text) &&
    (p.reading?.role === "heading" || /^\d+[.)]\s+[^.!]{1,80}$/u.test(text));
}
// This only proposes a line for review. Even a plausible paragraph
// between a heading and a question might be someone's unmarked answer.
export function sharedGiven(owner: MaterialDraft, segmentID: string) {
  const p = owner.parts.find(p => p.segmentID === segmentID), r = p?.reading;
  if (!p || !r || !owner.selected || !isPrompt(owner.role) || owner.issue || owner.missingContext ||
      p.visibility !== "open" || !["reading","context","reference"].includes(p.role) ||
      p.addition || p.label || p.correction || p.concern || inseparable(p) ||
      r.method === "vision" || r.uncertainty || r.marks || r.diagram || r.cells || r.links?.length ||
      /[?？؟]/u.test(p.text) || p.text.split(/[.!。]\s+/u).some(s => task.test(s) || instructionTask(s))) return;
  const first = owner.parts[0]!;
  if (r.parentID && (r.parentID !== first.segmentID || first.reading?.role !== "heading")) return;
  if (r.role === "given") return p;
  if (r.role === "body" && p === owner.parts[1] && first.visibility === "open" &&
      !first.correction && !first.concern && !first.reading?.uncertainty &&
      taskLabel(first) &&
      owner.parts.slice(2).some(q => q.visibility === "open" && !q.label && !q.correction && !q.concern &&
        ["body","instruction","question"].includes(q.reading?.role ?? ""))) return p;
}
export const containsTask = (m: Pick<MaterialDraft, "role" | "parts">) => isPrompt(m.role) ||
  m.parts.some(p => p.visibility === "open" && isPrompt(p.role) && p.reading?.role !== "heading");
export function canUseGiven(item: MaterialDraft, owner: MaterialDraft, segmentID: string) {
  const prose = ["reading","reference","example","account"].includes(item.role) && !containsTask(item);
  return (isPrompt(item.role) || prose) && owner.order < item.order &&
    owner.parts[0]?.sourceID === item.parts[0]?.sourceID && !!sharedGiven(owner,segmentID);
}
export function eligibleGivens(link: MaterialLink, item: MaterialDraft, owner: MaterialDraft) {
  return link.onlySegments && link.relation === "uses" && !!link.segmentIDs?.length &&
    link.segmentIDs.every(id => canUseGiven(item,owner,id));
}
export function visibility(role: MaterialRole): MaterialPart["visibility"] {
  if (role === "hint") return "hint";
  if (role === "solution" || role === "rubric") return "answer";
  if (role === "work") return "private";
  return "open";
}

// A table is delivered as a unit. Respect every column heading, not
// just the first word of the line. An answer must not downgrade private
// student work to something that can be revealed with a tap.
function tableProtection(cells: string[]): MaterialRole | undefined {
  const headings = cells.map(clean);
  if (headings.some(c => protectedSection(c) === "work")) return "work";
  if (headings.some(c => teacherSection(c) || /^(?:rubric|mark(?:ing)? scheme|bedömning|barème)\b/iu.test(c))) return "rubric";
  if (headings.some(c => key.test(c) || inlineKey.test(c) || protectedSection(c) === "solution")) return "solution";
  if (headings.some(c => keySection.test(c) || /^(?:tips|indices?|pistas?|hinweise?)\s*[:：]?$/iu.test(c))) return "hint";
}

function classify(p: SourcePassage, suggestion?: Interpretation): MaterialRole {
  const s = clean(p.text), r = p.reading?.role;
  if (p.id.startsWith("original-")) return "original";
  if (r === "deleted" || r === "response" || /^(?:my (?:answer|work)|student (?:answer|work)|learner|mitt svar|annotation)\s*:/iu.test(s)) return "work";
  if (r === "solution" || key.test(s)) return "solution";
  if (/^(?:hints?|clues?|tips|indices?|pistas?|hinweise?)\s*(?::|$)/iu.test(s)) return "hint";
  if (/^(?:rubric|mark(?:ing)? scheme|bedömning|barème)\b/iu.test(s)) return "rubric";
  if (suggestion && visibility(suggestion.role) !== "open") return suggestion.role;
  if (r === "annotation") return "work";
  if (/^(?:notice|reminder|administration|announcement|meddelande)\s*:/iu.test(s)) return "notice";
  if (r === "table" || r === "row") return "table";
  if (r === "figure" || /^(?:figure|fig\.?|diagram|illustration|chart|map|label|bild|schéma|grafik)\s*[\d:.-]/iu.test(s) ||
      /^label\s+[\p{L}\d]{1,5}\s*[:.–-]/iu.test(s)) return "figure";
  if (r === "question") return "question";
  // A nested outline can introduce an explanation with a question.
  // Punctuation alone does not overturn its explicit contextual role.
  if (suggestion?.role === "context" && p.reading?.method === "layout" && r === "body" &&
      p.reading.parentID && /^[\p{L}\d]+[.)]\s/u.test(s) && !task.test(s)) return "context";
  if ((r === "instruction" || r === "given" || suggestion?.role === "context") && instructionTask(s)) return "assignment";
  if (r === "given" || r === "instruction" || r === "blank" || /^(?:given|instructions?|use the|refer to|data|context|förutsättningar)\b/iu.test(s)) return "context";
  if (r === "step" || /^(?:(?:worked )?example|step \d+|exempel|steg \d+|exemple|étape \d+)\b/iu.test(s)) return "example";
  if (byline.test(s)) return "account";
  if (suggestion && suggestion.role !== "reading") return suggestion.role;
  if (/[?？]\s*$/u.test(previewText(s))) return "question";
  if (task.test(s) || instructionTask(s)) return "assignment";
  if (r === "equation" || /^(?:reference|formula|definition)\s*:/iu.test(s)) return "reference";
  return "reading";
}
export function materialID(sourceID: string, segmentID: string) {
  const h = hash(["material", sourceID, segmentID]);
  return [h.slice(0,8), h.slice(8,12), "5" + h.slice(13,16), "9" + h.slice(17,20), h.slice(20,32)].join("-");
}
const sentences = new Intl.Segmenter("und", { granularity: "sentence" });
const characters = new Intl.Segmenter("und", { granularity: "grapheme" });

/** The label may be shorter than the task. Leave the actual wording intact. */
export function readingTitle(line: string) {
  const text = previewText(line).trim().replace(/\s+/gu, " ");
  if (text.length <= 100) return text;
  const first = sentences.segment(text).containing(0)?.segment.trim();
  if (first && first.length >= 16 && first.length <= 100) return first;
  const boundary = text.lastIndexOf(" ", 99);
  const end = boundary >= 50 ? boundary : characters.segment(text).containing(99)!.index;
  return text.slice(0, end).trimEnd() + "…";
}

const titleFor = (p: MaterialPart) => p.visibility === "open"
  ? readingTitle(p.correction ? clean(p.correction) : p.reading?.cells?.filter(Boolean).join(" · ") || clean(p.text))
    || "Original" : "Protected material";
function link(item: MaterialDraft, relation: MaterialLink["relation"], targetID: string, origin: MaterialLink["origin"]) {
  if (item.id !== targetID && !item.links.some(l => l.targetID === targetID && l.relation === relation))
    item.links.push({ relation, targetID, origin });
}
export function interpretMaterial(sourceID: string, source: SourcePassage[], suggestions: Interpretation[] = [],
  { keepHeadings = false, startsMidDocument = false } = {}) {
  const { roots, annotations, captions, byID: passages } = structure(source);
  const hints = new Map(suggestions.map(h => [h.segmentID, h]));
  const items: MaterialDraft[] = [], owners = new Map<string, MaterialDraft>();
  const outlineTail = new Map<string, MaterialDraft | null>();
  const hidden = new Map<string, MaterialRole>(), numbered = new Map<string, MaterialDraft[]>();
  const refs = new Map<MaterialDraft, string[]>(), help: MaterialDraft[] = [];
  // An unseen preceding page could have introduced a key or personal work.
  // Hold a continuation until the document opens an independent section.
  let section: string | null = null, privateSection: MaterialRole | undefined = startsMidDocument ? "work" : undefined;
  let previous: MaterialDraft | undefined, table: MaterialDraft | undefined;
  let worked: MaterialDraft | undefined;
  let protectedGrid: { delimiter:string; role:MaterialRole } | undefined;
  let shared: MaterialDraft[] = [], questions: MaterialDraft[] = [], readings: MaterialDraft[] = [];
  for (const [order, p] of source.entries()) {
    const hint = hints.get(p.id), s = clean(p.text), r = p.reading, parent = r?.parentID;
    if (isColumnDivider(r)) continue;
    const root = roots.get(p.id);
    const heading = r?.role === "heading" && (!root || root === p.id);
    const staff = teacherSection(s), protection = protectedSection(s);
    // Ragged Markdown or nonnumeric tabular notes may not qualify for
    // structured display. Still withhold their labelled columns and rows.
    const delimiter = r?.method === "text" && r.role === "body" &&
      (p.text.includes("\t") ? "\t" : p.text.includes("|") ? "|" : undefined);
    if (!delimiter || delimiter !== protectedGrid?.delimiter) protectedGrid = undefined;
    if (delimiter && !protectedGrid) {
      const role = tableProtection(p.text.split(delimiter));
      if (role) protectedGrid = { delimiter, role };
    }
    const header = r?.role === "table" && r.cells ? tableProtection(r.cells) : protectedGrid?.role;
    let role: MaterialRole = header ?? (staff ? "rubric" : protection ?? classify(p, hint));
    // An unfamiliar instruction can still be the next numbered member
    // of an exercise. Require the previous task and consecutive numbering.
    const lastTask = questions.at(-1);
    if (!heading && !privateSection && role === "reading" && lastTask && (!r || r.role === "body") &&
        /^\d+[.)]\s/u.test(s) && Number(number(s)) === Number(number(lastTask.parts[0]!.text)) + 1 &&
        previous === lastTask && !roots.has(p.id)) role = "assignment";
    // A solution written beside a task is still a solution when a model
    // calls its intermediate equations "reference" or the file is read offline.
    if (r?.method === "vision" && (r.role === "step" || r.role === "equation") &&
        worked && worked.parts[0]?.page === p.page && visibility(role) === "open" && !isPrompt(role)) role = "solution";
    if (!["step","equation","annotation","solution","response","blank"].includes(r?.role ?? "")) worked = undefined;
    // Propagate protection even through a heading omitted from display.
    // A heading inside work cannot become the next public collection.
    const ancestor = parent ? hidden.get(parent) : undefined;
    const note = annotations.get(p.id);
    const label = !ancestor && !privateSection && !!note && role === "work" && (!hint || visibility(hint.role) === "open") &&
      diagramLabel(p, passages.get(note));
    if (label) role = "context";
    const exerciseHeading = taskSection.test(s);
    if (!ancestor && (heading || staff || protection || keySection.test(s) || exerciseHeading && privateSection)) {
      privateSection = visibility(role) === "open" ? undefined : role;
      if (!privateSection) {
        section = captions.get(p.id) ?? s;
        if (!exerciseHeading) {
          shared = [];
          readings = [];
        }
        questions = [];
      }
      previous = table = undefined;
      if (privateSection) hidden.set(p.id, privateSection);
      // A section title can contain the entire premise of a problem.
      // Let the guide cite it, while keeping boilerplate out of the text.
      const marker = exerciseHeading || protection || keySection.test(s) || /^(?:(?:worked )?examples?|exemp(?:el|les?)|steps?|steg)\s*:?$/iu.test(s);
      if (source.length > 1 && !root && (!hint?.references.length || r?.method === "layout") &&
          (marker || !keepHeadings && (role === "reading" || r?.method === "layout" && role === "context"))) continue;
    }
    const inherited = ancestor ?? privateSection;
    if (inherited && (visibility(role) === "open" || inherited === "work" ||
        visibility(inherited) === "answer" && role === "hint")) role = inherited;
    if (r?.role === "blank") hidden.set(p.id, "work");
    else if (visibility(role) !== "open") hidden.set(p.id, role);
    const part: MaterialPart = { sourceID, segmentID: p.id, role, visibility: visibility(role), ...(label && { label: true }),
      text: p.text, page: p.page, ...(r && { reading: r }) };
    const author = s.match(byline);
    const attribution = hint?.author && p.text.includes(hint.author) && (role === "account" || !root)
      ? hint.author : author?.[1] ?? author?.[2] ?? null;
    const continuation = hint?.continues ? owners.get(hint.continues) : undefined;
    const explicit = continuation && (!root || root === roots.get(hint!.continues!)) &&
      !/^(?:example|exempel|exemple|figure|diagram)\s*\d/iu.test(s) &&
      (!attribution || continuation.author === attribution) && !heading &&
      (!isPrompt(role) || !number(s) && isPrompt(continuation.role)) &&
      !["notice","original"].includes(continuation.role) ? continuation : undefined;
    const container = parent ? owners.get(parent) : undefined;
    const structural = root && root !== p.id ? (outlineTail.has(root) ? outlineTail.get(root) ?? undefined : owners.get(root)) : undefined;
    // The source's explicit containment is stronger than adjacency or a
    // number inside an equation. Keep the protected part with its owner,
    // even if that part may be opened only in Study.
    const host = container && isPrompt(container.role) ? container : structural;
    if (r?.method === "vision" && host && part.visibility !== "open" && r.role !== "deleted" &&
        (isPrompt(host.role) || host.parts.some(q => q.reading?.role === "given")) &&
        (r.role === "step" || r.role === "equation" || r.role === "solution" || r.role === "response")) {
      host.parts.push(part);
      if (!isPrompt(host.role) && part.visibility === "answer") {
        host.role = "example";
        shared = shared.filter(m => m !== host);
      }
      owners.set(p.id, host);
      continue;
    }
    const group: MaterialDraft | undefined = structural ?? explicit ?? (r?.role === "row" ? container ?? table
      : r?.role === "blank" && container ? container
      : root || heading ? undefined
      : role === "example" && /^(?:step|steg|étape)\b/iu.test(s) && previous?.role === "example" ? previous
      : role === "figure" && previous?.role === "figure" && /^label\b/iu.test(s) ? previous
      : isPrompt(previous?.role ?? "reading") && (/^(?:\(?[a-z][.)]|[-•])\s+/iu.test(s) || parent && container === previous) ? previous
      : role === "reading" && previous?.role === "reading" && !author && !/^[“"‘«>]/u.test(s) &&
        !roots.has(previous.parts[0]!.segmentID) && !/^(?:\d+[.)]|[IVX]+[.)]|[A-Z][.)]|[-•])\s/u.test(s) &&
        (previous.parts.at(-1)?.page === p.page || /^[\p{Ll}]/u.test(s) && !/[.!?。؟]$/u.test(previous.parts.at(-1)!.text)) &&
        previous.parts.length < 12 ? previous
      : undefined);
    const issue = r?.uncertainty || hint?.doubt || (inseparable(part) && visibility(role) === "open" ? answerWarning : null);
    if (issue) part.concern = issue;
    if (note && container && (part.visibility === "private" || label) && container.role !== "notice") {
      container.parts.push(part);
      owners.set(p.id,container);
      if (label) container.issue ??= issue;
      continue;
    }
    if (group && group.parts[0]?.visibility === part.visibility && (!attribution || group.author === attribution) &&
        !(isPrompt(group.role) && !!number(s) && isPrompt(role)) &&
        !(role === "account" && group.role !== "account") &&
        !["notice","original"].includes(role) && (!isPrompt(role) || !!explicit || isPrompt(group.role) && /^\(?[a-z][.)]\s/iu.test(s)) &&
        !(isPrompt(group.role) && ["example","commentary"].includes(role))) {
      group.parts.push(part);
      if (part.visibility === "open") group.role = unitRole(group.role, role, r?.role);
      if (group.role === "example") shared = shared.filter(m => m !== group);
      else if (group.role === "figure" && !shared.includes(group)) shared = [group];
      group.issue ??= issue;
      owners.set(p.id, group);
      refs.get(group)?.push(...(hint?.references ?? []), ...(r?.links ?? []).map(l => l.targetID));
      previous = group;
      continue;
    }
    const item: MaterialDraft = { id: materialID(sourceID, p.id), role, order, title: titleFor(part), author: attribution,
      structure: 2, collection: part.visibility === "open" ? captions.get(p.id) ?? section : null,
      selected: role !== "notice" && r?.role !== "deleted", issue, parts: [part], links: [], protectedFields: [] };
    if (role === "notice") item.issue = "Unrelated notice";
    if (r?.role === "deleted") item.issue = "Crossed out in the original";
    if (hint?.continues && !continuation && !root) item.issue ??= "Check where this continuation belongs.";
    items.push(item); owners.set(p.id, item); previous = item;
    // Once a task uses the preceding argument, a later sibling must
    // not silently become part of the task's givens or reveal its answer.
    if (root && outlineTail.get(root) === null && part.visibility === "open" && !isPrompt(role) && role !== "notice")
      outlineTail.set(root,item);
    refs.set(item, [...(hint?.references ?? []), ...(r?.links ?? []).map(l => l.targetID)]);
    if (role === "table" && r?.role === "table") table = item;
    if (isPrompt(role)) {
      worked = item;
      if (structural && !isPrompt(structural.role) && visibility(structural.role) === "open" && structural.role !== "notice") {
        link(item,"uses",structural.id,"source");
        if (root) outlineTail.set(root,null);
      } else if (!hint?.references.some(id => owners.has(id) && owners.get(id) !== item && visibility(owners.get(id)!.role) === "open")) {
        const tables = shared.filter(m => m.role === "table");
        const accounts = readings.filter(m => m.role === "account");
        if (/\b(?:accounts|authors|interpretations|viewpoints)\b/iu.test(s) && accounts.length > 1) {
          for (const m of accounts) link(item, "uses", m.id, "inferred");
        } else if (/\b(?:the passage|text above|this quotation)\b/iu.test(s) && readings.length === 1) {
          link(item, "uses", readings[0]!.id, "inferred");
        } else if (tables.length > 1) item.issue ??= "Choose the relevant table.";
        else if (!shared.length && /\b(?:the (?:table|diagram|chart|figure|passage)|provided data|above|below)\b/iu.test(s))
          item.issue ??= "Check the required context.";
        else for (const m of shared) link(item, "uses", m.id, "inferred");
      }
      const n = number(s);
      if (n) numbered.set(n, [...(numbered.get(n) ?? []), item]);
      questions.push(item);
    } else if (part.visibility !== "open") {
      help.push(item);
      const n = number(s.replace(/^(?:answer|solution|hint|svar)\s*/iu, ""));
      const possible = n ? numbered.get(n) : worked ? [worked] : questions.length === 1 ? questions : [];
      if (possible?.length === 1) link(item, "related", possible[0]!.id, "inferred");
    } else if (["context", "figure", "original", "table"].includes(role)) {
      if (questions.length) { shared = []; questions = []; }
      if (role === "figure" && shared.some(m => m.role === "figure")) shared = [];
      if (r?.method === "vision") shared = shared.filter(m => m.parts.at(-1)?.page === p.page);
      shared.push(item);
    } else if (role !== "notice") {
      if (role === "account" || role === "reading") readings.push(item);
      if (questions.length && role === "reading") questions.at(-1)!.issue ??= "Check the following passage for more instructions.";
      shared = [];
    }
  }
  for (const [item, ids] of refs) for (const id of ids) {
    const target = owners.get(id);
    if (!target || target === item) {
      if (!target && !passages.has(id)) item.issue ??= "Check the reference against the original.";
      continue;
    }
    link(item, isPrompt(item.role) && ["context","table","figure","original","reference","reading","account"].includes(target.role)
      ? "uses" : "related", target.id, "inferred");
  }
  const byID = new Map(items.map(item => [item.id, item]));
  const attached = new Set<string>();
  for (const item of help) {
    const targets = item.links.flatMap(l => {
      const q = byID.get(l.targetID);
      return q && isPrompt(q.role) ? [q] : [];
    });
    if (targets.length === 1 && item.selected && !item.parts.some(p => p.reading?.role === "deleted")) {
      targets[0]!.parts.push(...item.parts);
      if (item.issue) targets[0]!.issue ??= item.issue;
      attached.add(item.id);
    } else {
      item.issue ??= "Check which item this belongs to.";
      item.selected = false;
    }
  }
  return items.filter(m => !attached.has(m.id)).map(m => {
    m.links = m.links.filter(l => !attached.has(l.targetID) && byID.get(l.targetID)?.role !== "notice");
    return m;
  });
}

const dependency = (l: MaterialLink) => l.relation === "uses" || l.relation === "continues";

// One row per relationship in the editor, even when several required
// lines now share a target. An item-wide choice has no narrower anchor.
function mergedLinks(links: MaterialLink[]) {
  const result: MaterialLink[] = [];
  for (const l of links) {
    const prior = result.find(x => x.relation === l.relation && x.targetID === l.targetID &&
      x.targetVersion === l.targetVersion && x.onlySegments === l.onlySegments);
    if (!prior) {
      result.push({ ...l });
      continue;
    }
    // Reviewing one excerpt does not approve any new lines in a union.
    if (prior.onlySegments && prior.origin !== l.origin) prior.origin = "inferred";
    else if (l.origin === "learner") prior.origin = l.origin;
    if (prior.segmentIDs && l.segmentIDs) prior.segmentIDs = [...new Set([...prior.segmentIDs, ...l.segmentIDs])];
    else delete prior.segmentIDs;
  }
  return result;
}

// A target's ID only identifies its first line. Follow each required line
// through a boundary change, or require the learner to choose new context.
function routeContext(items: MaterialDraft[], changed: Set<string>, targets: MaterialDraft[]) {
  if (!items.length || !changed.size) return;
  const owners = new Map<string, string>();
  for (const m of targets) if (m.role !== "notice" && visibility(m.role) === "open") {
    for (const p of m.parts) if (p.visibility === "open") owners.set(p.segmentID, m.id);
  }
  for (const m of items) {
    if (!m.links.some(l => dependency(l) && changed.has(l.targetID))) continue;
    m.links = mergedLinks(m.links.flatMap(l => {
      if (!dependency(l) || !changed.has(l.targetID)) return [l];
      const groups = Map.groupBy(l.segmentIDs ?? [], id => owners.get(id));
      if (!groups.size || groups.has(undefined)) {
        m.missingContext = true;
        m.issue = "Choose the required context again after the boundary change.";
      }
      return [...groups].flatMap(([targetID, segmentIDs]) =>
        targetID && targetID !== m.id ? [{ ...l, targetID, segmentIDs }] : []);
    }));
  }
}

// A re-read can add previously excluded passages. Retain the approved
// boundaries and edits for any material already in the subject.
export function preserveMaterial(items: MaterialDraft[], records: LibraryEntity[], sourceID: string, previous?: MaterialDraft[]) {
  const saved = records.filter(r => r.kind === "material" && !r.isRetired && r.fields.sourceID === sourceID);
  if (!saved.length && !previous) return items;
  const reserved = new Set(saved.flatMap(r => jsonArray(r.fields.parts).map(p => jsonObject(p).segmentID)));
  const kept = saved.map(r => ({ ...structuredClone(r.fields) as unknown as MaterialDraft, priorVersion: hash(r.fields) }));
  // A corrected item can be deliberately left out of the library. Keep
  // its boundary and corrections for the next review, still unselected.
  const excluded = (previous ?? []).filter(m => !m.selected && m.protectedFields.length &&
    m.parts.every(p => p.sourceID === sourceID && !reserved.has(p.segmentID))).map(m => ({ ...m }));
  for (const m of excluded) for (const p of m.parts) reserved.add(p.segmentID);
  const changed = new Set<string>();
  const fresh = items.flatMap(m => {
    const parts = m.parts.filter(p => !reserved.has(p.segmentID));
    if (parts.length === m.parts.length) return [{ ...m, selected: false }];
    changed.add(m.id);
    if (!parts.length) return [];
    const first = parts[0]!;
    return [{ ...m, parts, links: m.links.filter(dependency), id: materialID(sourceID, first.segmentID), title: titleFor(first), role: first.role,
      selected: false, issue: "Check this difference from the saved reading." }];
  });
  const result = [...kept, ...excluded, ...fresh].sort((a,b) => a.order - b.order);
  routeContext(fresh, changed, result);
  // A corrected but excluded question can still cite a passage that was
  // regenerated with different boundaries in this review.
  if (excluded.length && previous) {
    const current = new Map(result.map(m => [m.id, m]));
    const moved = previous.filter(m => {
      const row = current.get(m.id);
      return !row || row.parts.length !== m.parts.length || m.parts.some((p,i) => row.parts[i]?.segmentID !== p.segmentID);
    });
    routeContext(excluded, new Set(moved.map(m => m.id)), result);
  }
  return offerLabels(result);
}

const passage = (p: MaterialPart): SourcePassage => ({
  id:p.segmentID, text:p.text, page:p.page, section:null, ...(p.reading && { reading:p.reading }),
});

// An earlier reader treated *all* annotations as work. Offer a decision
// beside the actual figure. The excluded reading remains private until
// the learner approves the individual label. Never suggest a marked answer.
export function offerLabels(items: MaterialDraft[]) {
  const figures = new Map(items.filter(m=>m.selected).flatMap(m=>m.parts)
    .filter(p=>p.visibility === "open" && p.reading?.role === "figure").map(p=>[p.segmentID,p]));
  for (const m of items) {
    if (m.selected || m.priorVersion || m.protectedFields.length) continue;
    for (const p of m.parts) {
      const parent = figures.get(p.reading?.parentID ?? "");
      if (parent && parent.sourceID === p.sourceID && !p.correction && (p.role === "work" || p.label) &&
          !inseparable(p) && diagramLabel(passage(p),passage(parent))) p.labelOption = true;
    }
  }
  return items;
}

function reviewLabels(items: MaterialDraft[], item: MaterialDraft, changes: { segmentID: string; include: boolean }[]) {
  const invalid = () => new DomainError("INVALID_LABEL","Check the label and its diagram in this draft.");
  if (!item.selected || new Set(changes.map(c=>c.segmentID)).size !== changes.length) throw invalid();
  for (const {segmentID,include} of changes) {
    const row = items.find(m=>m.parts.some(p=>p.segmentID === segmentID));
    const label = row?.parts.find(p=>p.segmentID === segmentID);
    const parent = item.parts.find(p=>p.segmentID === label?.reading?.parentID);
    if (!row || !label || !parent || parent.visibility !== "open" || label.sourceID !== parent.sourceID ||
        !(label.label || label.labelOption) || row !== item && (row.selected || row.priorVersion || row.protectedFields.length ||
          items.some(m=>m.links.some(l=>l.targetID === row.id && l.origin === "learner"))) ||
        include && (label.correction || inseparable(label) || !diagramLabel(passage(label),passage(parent)))) throw invalid();
    if (row !== item) {
      if (!include) throw invalid();
      row.parts.splice(row.parts.indexOf(label),1);
      if (!row.parts.length) {
        items.splice(items.indexOf(row),1);
        for (const m of items) m.links = m.links.filter(l=>l.targetID !== row.id);
      } else {
        row.title = titleFor(row.parts[0]!);
        row.role = row.parts[0]!.role;
      }
      const end = item.parts.findLastIndex(p=>p === parent || p.reading?.parentID === parent.segmentID);
      item.parts.splice(end+1,0,label);
    }
    label.labelOption = true;
    label.label = include;
    label.visibility = include ? "open" : "private";
    label.role = include ? "context" : "work";
  }
}

// A clear drawing can be viewed without a warning. Its locator and
// machine description cannot serve as words transcribed from the source.
export function isFigureLocator(text: string, reading?: SourcePassage["reading"] | null) {
  return reading?.role === "figure" && text === "[figure]";
}

// A reading that depends on a chosen exercise is never a standalone
// witness, even if the learner reviewed its specific setup.
export const dependsOnTask = (m: MaterialDraft) => !!m.missingContext || m.links.some(l => l.onlySegments);

export function restrictedEvidence(items: MaterialDraft[] | undefined) {
  return new Set(items?.flatMap(m => m.parts.filter(p => p.visibility !== "open" || isPrompt(m.role) || dependsOnTask(m) ||
    isPrompt(p.role) || p.role === "context" && /[?？]\s*$/u.test(p.text) || !!p.concern || p.reading?.role === "annotation" || !!p.reading?.uncertainty ||
    ["notice","original"].includes(p.role) || p.segmentID.startsWith("original-") ||
    isFigureLocator(p.text, p.reading) || inseparable(p)).map(p => p.segmentID)));
}

export function proposeLinks(items: MaterialDraft[], records: LibraryEntity[]) {
  const witnesses = new Map<string, LibraryEntity[]>();
  for (const r of records) if (!r.isRetired) {
    if (!["concept","fact"].includes(r.kind)) continue;
    for (const e of jsonArray(r.fields.evidence).map(jsonObject)) {
      const k = e.sourceID + "/" + e.segmentID;
      witnesses.set(k, [...(witnesses.get(k) ?? []), r]);
    }
  }
  for (const item of items) {
    if (visibility(item.role) !== "open" || !item.selected || item.role === "notice") continue;
    for (const p of item.parts) if (p.visibility === "open") {
      for (const r of witnesses.get(p.sourceID + "/" + p.segmentID) ?? []) {
        if (r.kind === "concept") link(item, "illustrates", r.id, "inferred");
        else if (!isFigureLocator(p.text, p.reading) && !isPrompt(item.role) && !p.concern && !p.reading?.uncertainty && !p.label && jsonArray(r.fields.evidence).map(jsonObject).some(e =>
          e.sourceID === p.sourceID && e.segmentID === p.segmentID && e.quote && p.text.includes(stringValue(e.quote))))
          link(item, "supports", r.id, "inferred");
      }
    }
  }
  proposeNeighbors(items, records, inseparable);
}

const uuid = z.uuid().transform(x => x.toLowerCase());
const goalKey = z.string().regex(/^[a-f0-9]{64}$/u);
const correction = z.strictObject({ segmentID: z.string().min(1), text: z.string().trim().max(8000) });
export const materialEdit = z.strictObject({
  id: uuid, title: z.string().trim().min(1).max(240).optional(), author: z.string().trim().max(180).optional(),
  role: z.enum(materialRoles).optional(), selected: z.boolean().optional(), confirm: z.boolean().optional(),
  approveGivens: z.literal(true).optional(),
  contextComplete: z.literal(true).optional(),
  links: z.array(z.union([
    z.strictObject({ relation: z.enum(materialRelations).exclude(["assesses"]), targetID: uuid }),
    z.strictObject({ relation: z.literal("assesses"), targetID: goalKey, targetVersion: goalKey }),
  ])).max(128).optional(),
  corrections: z.array(correction).max(128).optional(),
  labels: z.array(z.strictObject({ segmentID:z.string().min(1).max(200), include:z.boolean() })).min(1).max(256).optional(),
  splitAt: z.string().optional(), join: uuid.optional(),
});
export type MaterialEdit = z.infer<typeof materialEdit>;
// Referencing another source requires two saved editions in one subject.
// The import editor can correct transcription but cannot approve an update.
export const savedMaterialEdit = materialEdit.extend({
  corrections: z.array(correction.extend({
    from: z.strictObject({ id:uuid, version:goalKey, sourceID:uuid, segmentID:z.string().min(1).max(200) }).nullable().optional(),
  })).max(128).refine(rows => new Set(rows.map(row => row.segmentID)).size === rows.length).optional(),
});
export type SavedMaterialEdit = z.infer<typeof savedMaterialEdit>;
export const materialSelection = z.array(z.strictObject({ id: uuid, selected: z.boolean() })).min(1).max(2000)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Choose each section once.");
export type MaterialSelection = z.infer<typeof materialSelection>;

export function selectGuideMaterials(items: MaterialDraft[], selection: MaterialSelection) {
  const byID = new Map(items.map(item => [item.id, item]));
  const changes = selection.map(({ id, selected }) => {
    const item = requireValue(byID.get(id)), first = item.parts[0];
    if (item.priorVersion || item.role === "notice" || visibility(item.role) !== "open" || item.issue === answerWarning ||
        first?.visibility !== "open" || visibility(first.role) !== "open" || first.concern === answerWarning ||
        ["solution", "response", "deleted"].includes(first.reading?.role ?? ""))
      throw new DomainError("INVALID_SELECTION", "Choose new study sections with a visible first passage.");
    return { item, selected };
  });
  for (const { item, selected } of changes) {
    item.selected = selected;
    if (!item.protectedFields.includes("selected")) item.protectedFields.push("selected");
  }
}

export function reviseMaterial(items: MaterialDraft[], edit: MaterialEdit) {
  const item = requireValue(items.find(m => m.id === edit.id));
  if (edit.contextComplete && (!item.missingContext || edit.links || edit.splitAt || edit.join))
    throw new DomainError("INVALID_EDIT", "Review the current supporting material before marking the section complete.");
  if ((item.priorVersion && (edit.join || edit.splitAt || edit.selected === false)) || (edit.join && edit.splitAt))
    throw new DomainError("INVALID_EDIT", "Keep previously saved boundaries and choose one change at a time.");
  const fields = new Set([...item.protectedFields, ...Object.keys(edit).filter(k => k !== "id")]);
  const autoTitle = !fields.has("title") && item.parts[0] && item.title === titleFor(item.parts[0]);
  if (edit.title) item.title = edit.title;
  if (edit.author !== undefined) item.author = edit.author || null;
  if (edit.selected !== undefined) item.selected = edit.selected;
  if (edit.role && edit.role !== item.role) {
    if (visibility(item.role) !== "open" && visibility(edit.role) === "open")
      throw new DomainError("PRIVATE_PART", "Keep answers and learner work separate from the prompt.");
    item.role = edit.role;
    for (const p of item.parts) if (p.visibility === "open") {
      if (p === item.parts[0] || visibility(edit.role) !== "open") p.role = edit.role;
      p.visibility = visibility(edit.role);
    }
  }
  if (edit.labels) reviewLabels(items,item,edit.labels);
  if (edit.contextComplete || item.missingContext && edit.links?.some(l =>
    (l.relation === "uses" || l.relation === "continues") &&
    !item.links.some(existing => existing.targetID === l.targetID && existing.relation === l.relation))) {
    delete item.missingContext;
    item.issue = item.parts.find(p => p.concern)?.concern ?? null;
  }
  if (edit.links) item.links = mergedLinks(edit.links.map(l => item.links.find(x => x.relation === l.relation &&
    x.targetID === l.targetID && (l.relation !== "assesses" || x.targetVersion === l.targetVersion)) ?? { ...l, origin: "learner" }));
  if (edit.approveGivens) {
    const pending = item.links.filter(l => l.onlySegments && l.origin === "inferred");
    if (!pending.length || edit.splitAt || edit.join || pending.some(l => {
      const owner = items.find(m => m.id === l.targetID);
      return !owner || !eligibleGivens(l,item,owner);
    })) throw new DomainError("INVALID_EDIT", "Review the shared information again before using it.");
    for (const link of pending) link.origin = "learner";
  }
  if (!isPrompt(item.role)) item.links = item.links.filter(l => l.relation !== "assesses");
  for (const change of edit.corrections ?? []) {
    const p = requireValue(item.parts.find(p => p.segmentID === change.segmentID));
    if (p.correctionFrom)
      throw new DomainError("INVALID_EDIT", "Review the linked update in Study before changing this line.");
    // A proposed term belongs to the original wording. Even when the
    // correction is undone, don't resurrect a previous teaching choice.
    if (p.correction !== change.text) delete p.focus;
    if (change.text) p.correction = change.text;
    else delete p.correction;
  }
  if (autoTitle && item.parts[0]) item.title = titleFor(item.parts[0]);
  if (edit.confirm && !item.missingContext) {
    item.issue = null;
    // Confirming a guide check does not change marks, OCR confidence,
    // a private role or the source itself.
    const checks: ReadonlySet<string> = new Set(Object.values(materialWarnings));
    for (const p of item.parts) if (p.concern && checks.has(p.concern) &&
        p.visibility === "open" && !p.reading?.uncertainty) delete p.concern;
  }
  if (edit.splitAt) {
    const at = item.parts.findIndex(p => p.segmentID === edit.splitAt);
    if (item.parts.slice(at).some(p => p.reading?.role === "row" &&
        item.parts.slice(0,at).some(before => before.segmentID === p.reading?.parentID)))
      throw new DomainError("INVALID_SPLIT", "Keep a table with all its rows.");
    if (at < 1 || item.parts[at]?.visibility !== "open" || item.parts[at]?.label ||
        item.parts.some(p => p.visibility === "answer" || p.visibility === "hint") ||
        item.parts.slice(at).some(p => p.visibility !== "open" && !p.reading?.parentID) ||
        item.parts.slice(at).some(p => p.reading?.role === "annotation" &&
          item.parts.slice(0,at).some(before => before.segmentID === p.reading?.parentID)))
      throw new DomainError("INVALID_SPLIT", "Keep a diagram with its labels and a task with its answer.");
    const p = item.parts[at]!;
    const id = materialID(p.sourceID, p.segmentID);
    if (items.some(m => m.id === id)) throw new DomainError("INVALID_SPLIT", "This passage already starts another item.");
    const parts = item.parts.splice(at);
    const tail: MaterialDraft = { ...item, id, parts, role: p.role, title: titleFor(p), order: item.order + at,
      links: item.links.filter(l => l.relation === "topic" || dependency(l)),
      issue: parts.find(q => q.concern)?.concern ?? item.issue,
      protectedFields: [...fields].filter(k => k !== "title" && k !== "corrections") };
    if (parts.some(q => q.correction)) tail.protectedFields.push("corrections");
    if (isPrompt(item.role) && !fields.has("role") && !item.parts.some(q => isPrompt(q.role)) && parts.some(q => isPrompt(q.role)))
      item.role = item.parts[0]!.role;
    if (!item.parts.some(q => q.correction)) fields.delete("corrections");
    items.splice(items.indexOf(item) + 1, 0, tail);
    item.links = item.links.filter(l => l.relation !== "assesses");
    for (const half of [item, tail]) if (isPrompt(half.role)) half.issue ??= "Check the required context.";
    routeContext(items, new Set([item.id]), [item, tail]);
  }
  if (edit.join) {
    const other = requireValue(items.find(m => m.id === edit.join && m.id !== item.id));
    if (other.priorVersion || other.order <= item.order || visibility(item.role) !== "open" || visibility(other.role) !== "open" ||
        other.parts[0]?.visibility !== "open" || other.author !== item.author || !other.selected ||
        [...item.parts,...other.parts].some(p => p.visibility === "answer" || p.visibility === "hint"))
      throw new DomainError("INVALID_JOIN", "Choose a following continuation with the same author.");
    if (other.protectedFields.includes("role") && other.role !== item.role)
      throw new DomainError("INVALID_JOIN", "Choose the same role before combining these items.");
    item.parts.push(...other.parts);
    item.issue ??= other.issue;
    if (other.missingContext) item.missingContext = true;
    for (const key of other.protectedFields) if (key !== "title") fields.add(key);
    item.links.push(...other.links.filter(l => l.relation !== "assesses" || isPrompt(item.role)));
    items.splice(items.indexOf(other), 1);
    for (const m of items) if (m === item || m.links.some(l => l.targetID === other.id)) {
      m.links = mergedLinks(m.links.map(l => l.targetID === other.id ? { ...l, targetID: item.id } : l)
        .filter(l => l.targetID !== m.id));
    }
  }
  item.protectedFields = [...fields];
  return item;
}

export function independent(item: MaterialDraft, parts: MaterialPart[]) {
  // A chapter heading can be phrased as a question answered immediately
  // by its body. Require a task of its own outside the heading.
  return isPrompt(item.role) && !item.issue &&
    parts.some(p => !p.context && isPrompt(p.role) && p.visibility === "open" && p.reading?.role !== "heading") &&
    parts.every(p => p.visibility !== "open" || (
      p.reading?.method !== "vision" && !p.reading?.uncertainty && !p.reading?.marks &&
      !["response","deleted","solution","annotation"].includes(p.reading?.role ?? "") &&
      !["figure","original","work","solution","rubric","hint","example","commentary"].includes(p.role) &&
      !inseparable(p)));
}
