import { materialRoles, materialRelations, type MaterialDraft, type MaterialPart, type MaterialRole, type LibraryEntity,
  type MaterialLink, type SourcePassage } from "@knowledge/contracts";
import { z } from "zod";
import { DomainError, hash, jsonArray, jsonObject, normalizeName, requireValue, stringValue } from "./core.js";
import { isColumnDivider } from "./document-tables.js";

// Suggestions from the existing extraction call. Literal text, order, region
// and containment always come from the reader, even for an unfamiliar form.
export const interpretation = z.strictObject({
  segmentID: z.string(), role: z.enum(materialRoles), author: z.string().nullable(),
  continues: z.string().nullable(), references: z.array(z.string()), doubt: z.string().nullable(),
});
export type Interpretation = z.infer<typeof interpretation>;
const clean = (s: string) => s.trim().replace(/^(?:#{1,6}\s*|[*_>]+\s*)/u, "").replace(/[*_]+$/u, "").trim();
const number = (s: string) => clean(s).match(/^(?:(?:question|q|uppgift|fråga|exercise)\s*)?(\d+)[.):\s]/iu)?.[1];
const key = /^(?:\d+[.)]\s*)?(?:answer(?:s| key)?|solutions?|model (?:answer|response)s?|correct (?:answer|option)|key|facit|svar|lösning(?:ar)?|réponses?|corrigé|respuestas?|lösung(?:en)?|解答|答案)(?:\s*(?:\d+[.:)]?|[:=：–-])|\s*$)/iu;
const inlineKey = /(?:\s|[[(])(?:answer|solution|correct(?: answer)?|svar|facit|réponse|respuesta|lösung|hint|答案)\s*[:=：]|[✓✔☑✅]|\b(?:correct|model answer)\s*[)\]]/iu;
const task = /^(?:(?:\d+|[a-z])[.)]\s*)?(?:task|assignment|question|exercise|problem|fråga|uppgift|exercice|ejercicio|aufgabe|calculate|compare|explain|write|prove|discuss|determine|justify|identify|solve|find|décrivez|beräkna|förklara)\b/iu;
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
export function visibility(role: MaterialRole): MaterialPart["visibility"] {
  if (role === "hint") return "hint";
  if (role === "solution" || role === "rubric") return "answer";
  if (role === "work") return "private";
  return "open";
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
  if (r === "figure" || /^(?:figure|fig\.?|diagram|illustration|chart|map|label|bild|schéma|grafik)\s*[\d:.-]/iu.test(s)) return "figure";
  if (r === "question") return "question";
  if (r === "given" || r === "instruction" || r === "blank" || /^(?:given|instructions?|use the|refer to|data|context|förutsättningar)\b/iu.test(s)) return "context";
  if (r === "step" || /^(?:(?:worked )?example|step \d+|exempel|steg \d+|exemple|étape \d+)\b/iu.test(s)) return "example";
  if (byline.test(s)) return "account";
  if (suggestion && suggestion.role !== "reading") return suggestion.role;
  if (/[?？]\s*$/u.test(s)) return "question";
  if (task.test(s)) return "assignment";
  if (r === "equation" || /^(?:reference|formula|definition)\s*:/iu.test(s)) return "reference";
  return "reading";
}
export function materialID(sourceID: string, segmentID: string) {
  const h = hash(["material", sourceID, segmentID]);
  return [h.slice(0,8), h.slice(8,12), "5" + h.slice(13,16), "9" + h.slice(17,20), h.slice(20,32)].join("-");
}
const titleFor = (p: MaterialPart) => p.reading?.cells?.filter(Boolean).join(" · ").slice(0, 100)
  || clean(p.correction ?? p.text).slice(0, 100) || "Original";
function link(item: MaterialDraft, relation: MaterialLink["relation"], targetID: string, origin: MaterialLink["origin"]) {
  if (item.id !== targetID && !item.links.some(l => l.targetID === targetID && l.relation === relation))
    item.links.push({ relation, targetID, origin });
}
export function interpretMaterial(sourceID: string, source: SourcePassage[], suggestions: Interpretation[] = []) {
  const hints = new Map(suggestions.map(h => [h.segmentID, h]));
  const items: MaterialDraft[] = [], owners = new Map<string, MaterialDraft>();
  const hidden = new Map<string, MaterialRole>(), numbered = new Map<string, MaterialDraft[]>();
  const refs = new Map<MaterialDraft, string[]>(), help: MaterialDraft[] = [];
  let section: string | null = null, privateSection: MaterialRole | undefined;
  let previous: MaterialDraft | undefined, table: MaterialDraft | undefined;
  let shared: MaterialDraft[] = [], questions: MaterialDraft[] = [], readings: MaterialDraft[] = [];
  for (const [order, p] of source.entries()) {
    const hint = hints.get(p.id), s = clean(p.text), r = p.reading, parent = r?.parentID;
    if (isColumnDivider(r)) continue;
    const heading = r?.role === "heading";
    let role = classify(p, hint);
    if (heading || /^(?:answers?|solutions?|answer key|facit|corrigé|lösungen|respuestas)\s*:?\s*$/iu.test(s)) {
      privateSection = visibility(role) === "open" ? undefined : role;
      if (!privateSection) {
        section = s;
        if (!/^(?:tasks?|questions?|assignments?|exercises?|problems?|uppgifter|frågor)\s*:?\s*$/iu.test(s)) {
          shared = [];
          readings = [];
        }
        questions = [];
      }
      previous = table = undefined;
      if (privateSection) hidden.set(p.id, privateSection);
      if (source.length > 1 && !hint?.references.length &&
          (role === "reading" || /^(?:tasks?|questions?|assignments?|exercises?|problems?|uppgifter|frågor|hints?|answers?|solutions?|answer key|facit|corrigé|lösungen|respuestas)\s*:?\s*$/iu.test(s))) continue;
    }
    const inherited = (parent && hidden.get(parent)) || privateSection;
    if (inherited && !["work","notice","rubric","hint"].includes(role)) role = inherited;
    if (visibility(role) !== "open") hidden.set(p.id, role);
    const part: MaterialPart = { sourceID, segmentID: p.id, role, visibility: visibility(role),
      text: p.text, page: p.page, ...(r && { reading: r }) };
    const author = s.match(byline);
    const attribution = hint?.author && p.text.includes(hint.author) ? hint.author : author?.[1] ?? author?.[2] ?? null;
    const explicit = hint?.continues ? owners.get(hint.continues) : undefined;
    const container = parent ? owners.get(parent) : undefined;
    const group: MaterialDraft | undefined = explicit ?? (r?.role === "row" ? container ?? table
      : r?.role === "blank" && container ? container
      : role === "example" && /^(?:step|steg|étape)\b/iu.test(s) && previous?.role === "example" ? previous
      : role === "figure" && previous?.role === "figure" && /^label\b/iu.test(s) ? previous
      : isPrompt(previous?.role ?? "reading") && (/^(?:\(?[a-z][.)]|[-•])\s+/iu.test(s) || parent && container === previous) ? previous
      : role === "reading" && previous?.role === "reading" && !author && !/^[“"‘«>]/u.test(s) &&
        previous.parts.at(-1)?.page === p.page && !/^(?:\d+[.)]|[-•])\s/u.test(s) && previous.parts.length < 8 ? previous
      : undefined);
    const issue = r?.uncertainty || hint?.doubt || (inseparable(part) && visibility(role) === "open" ? "The answer may be visible in the original." : null);
    if (group && group.parts[0]?.visibility === part.visibility && !attribution &&
        (!isPrompt(role) || !!explicit || /^[a-z][.)]\s/iu.test(s))) {
      group.parts.push(part);
      group.issue ??= issue;
      owners.set(p.id, group);
      refs.get(group)?.push(...(hint?.references ?? []));
      previous = group;
      continue;
    }
    const item: MaterialDraft = { id: materialID(sourceID, p.id), role, order, title: titleFor(part), author: attribution,
      collection: section, selected: role !== "notice" && r?.role !== "deleted", issue, parts: [part], links: [], protectedFields: [] };
    if (role === "notice") item.issue = "Unrelated notice";
    if (r?.role === "deleted") item.issue = "Crossed out in the original";
    if (hint?.continues && !explicit) item.issue ??= "Check where this continuation belongs.";
    items.push(item); owners.set(p.id, item); previous = item;
    refs.set(item, [...(hint?.references ?? []), ...(r?.links ?? []).map(l => l.targetID)]);
    if (role === "table" && r?.role === "table") table = item;
    if (isPrompt(role)) {
      if (!hint?.references.length) {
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
      const possible = n ? numbered.get(n) : questions.length === 1 ? questions : [];
      if (!hint?.references.length && possible?.length === 1) link(item, "related", possible[0]!.id, "inferred");
    } else if (["context", "figure", "original", "table"].includes(role)) {
      if (questions.length) { shared = []; questions = []; }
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
      if (!target) item.issue ??= "Check the reference against the original.";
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
    if (targets.length === 1 && item.selected) {
      targets[0]!.parts.push(...item.parts);
      if (item.issue) targets[0]!.issue ??= item.issue;
      attached.add(item.id);
    } else {
      item.issue ??= "Check which item this belongs to.";
      item.selected = false;
    }
  }
  return items.filter(m => !attached.has(m.id)).map(m => {
    m.links = m.links.filter(l => !attached.has(l.targetID));
    return m;
  });
}

// A re-read can add previously excluded passages. Retain the approved
// boundaries and edits for any material already in the subject.
export function preserveMaterial(items: MaterialDraft[], records: LibraryEntity[], sourceID: string) {
  const saved = records.filter(r => r.kind === "material" && !r.isRetired && r.fields.sourceID === sourceID);
  if (!saved.length) return items;
  const reserved = new Set(saved.flatMap(r => jsonArray(r.fields.parts).map(p => jsonObject(p).segmentID)));
  const kept = saved.map(r => ({ ...structuredClone(r.fields) as unknown as MaterialDraft, priorVersion: hash(r.fields) }));
  const fresh = items.flatMap(m => {
    const parts = m.parts.filter(p => !reserved.has(p.segmentID));
    if (parts.length === m.parts.length) return [m];
    if (!parts.length) return [];
    const first = parts[0]!;
    return [{ ...m, parts, id: materialID(sourceID, first.segmentID), title: titleFor(first), role: first.role,
      selected: false, issue: "Check this difference from the saved reading." }];
  });
  return [...kept, ...fresh].sort((a,b) => a.order - b.order);
}

export function restrictedEvidence(items: MaterialDraft[] | undefined) {
  return new Set(items?.flatMap(m => m.parts.filter(p => p.visibility !== "open" || isPrompt(m.role) ||
    isPrompt(p.role) || ["notice","original"].includes(p.role) || p.segmentID.startsWith("original-") ||
    inseparable(p)).map(p => p.segmentID)));
}

export function proposeLinks(items: MaterialDraft[], records: LibraryEntity[]) {
  const witnesses = new Map<string, LibraryEntity[]>(), matches = new Map<string, LibraryEntity[]>();
  for (const r of records) if (!r.isRetired) {
    if (r.kind === "material") {
      const k = normalizeName(stringValue(r.fields.title));
      matches.set(k, [...(matches.get(k) ?? []), r]);
    }
    if (!["concept","fact"].includes(r.kind)) continue;
    for (const e of jsonArray(r.fields.evidence).map(jsonObject)) {
      const k = e.sourceID + "/" + e.segmentID;
      witnesses.set(k, [...(witnesses.get(k) ?? []), r]);
    }
  }
  for (const item of items) {
    if (visibility(item.role) !== "open" || !item.selected) continue;
    for (const p of item.parts) if (p.visibility === "open") {
      for (const r of witnesses.get(p.sourceID + "/" + p.segmentID) ?? []) {
        if (r.kind === "concept") link(item, "illustrates", r.id, "inferred");
        else if (!isPrompt(item.role) && jsonArray(r.fields.evidence).map(jsonObject).some(e =>
          e.sourceID === p.sourceID && e.segmentID === p.segmentID && e.quote && p.text.includes(stringValue(e.quote))))
          link(item, "supports", r.id, "inferred");
      }
    }
    for (const m of (matches.get(normalizeName(item.title)) ?? []).slice(0, 8)) link(item, "possibleMatch", m.id, "inferred");
  }
}

const uuid = z.uuid().transform(x => x.toLowerCase());
const goalKey = z.string().regex(/^[a-f0-9]{64}$/u);
export const materialEdit = z.strictObject({
  id: uuid, title: z.string().trim().min(1).max(240).optional(), author: z.string().trim().max(180).optional(),
  role: z.enum(materialRoles).optional(), selected: z.boolean().optional(), confirm: z.boolean().optional(),
  links: z.array(z.union([
    z.strictObject({ relation: z.enum(materialRelations).exclude(["assesses"]), targetID: uuid }),
    z.strictObject({ relation: z.literal("assesses"), targetID: goalKey, targetVersion: goalKey }),
  ])).max(128).optional(),
  corrections: z.array(z.strictObject({ segmentID: z.string(), text: z.string().trim().max(8000) })).max(128).optional(),
  splitAt: z.string().optional(), join: uuid.optional(),
});
export type MaterialEdit = z.infer<typeof materialEdit>;
export function reviseMaterial(items: MaterialDraft[], edit: MaterialEdit) {
  const item = requireValue(items.find(m => m.id === edit.id));
  if ((item.priorVersion && (edit.join || edit.splitAt)) || (edit.join && edit.splitAt))
    throw new DomainError("INVALID_EDIT", "Keep previously saved boundaries and choose one change at a time.");
  const fields = new Set([...item.protectedFields, ...Object.keys(edit).filter(k => k !== "id")]);
  if (edit.title) item.title = edit.title;
  if (edit.author !== undefined) item.author = edit.author || null;
  if (edit.selected !== undefined) item.selected = edit.selected;
  if (edit.role && edit.role !== item.role) {
    if (visibility(item.role) !== "open" && visibility(edit.role) === "open")
      throw new DomainError("PRIVATE_PART", "Keep answers and learner work separate from the prompt.");
    item.role = edit.role;
    for (const p of item.parts) if (p.visibility === "open") { p.role = edit.role; p.visibility = visibility(edit.role); }
  }
  if (edit.links) item.links = edit.links.map(l => item.links.find(x => x.relation === l.relation &&
    x.targetID === l.targetID && (l.relation !== "assesses" || x.targetVersion === l.targetVersion)) ?? { ...l, origin: "learner" });
  if (!isPrompt(item.role)) item.links = item.links.filter(l => l.relation !== "assesses");
  for (const change of edit.corrections ?? []) {
    const p = requireValue(item.parts.find(p => p.segmentID === change.segmentID));
    if (change.text) p.correction = change.text;
    else delete p.correction;
  }
  if (edit.confirm) item.issue = null;
  if (edit.splitAt) {
    const at = item.parts.findIndex(p => p.segmentID === edit.splitAt);
    if (at < 1) throw new DomainError("INVALID_SPLIT", "Choose where the second item begins.");
    const parts = item.parts.splice(at), p = parts[0]!;
    items.splice(items.indexOf(item) + 1, 0, { ...structuredClone(item), id: materialID(p.sourceID, p.segmentID),
      role: p.role, title: titleFor(p), parts, order: item.order + at, protectedFields: ["splitAt"] });
  }
  if (edit.join) {
    const other = requireValue(items.find(m => m.id === edit.join && m.id !== item.id));
    if (other.priorVersion || other.order < item.order || visibility(item.role) !== "open" ||
        item.author && other.author && item.author !== other.author)
      throw new DomainError("INVALID_JOIN", "Choose a following continuation with the same author.");
    item.parts.push(...other.parts);
    item.issue ??= other.issue;
    for (const l of other.links) link(item, l.relation, l.targetID, l.origin);
    items.splice(items.indexOf(other), 1);
    for (const m of items) m.links = m.links.map(l => l.targetID === other.id ? { ...l, targetID: item.id } : l).filter(l => l.targetID !== m.id);
  }
  item.protectedFields = [...fields];
  return item;
}

export function independent(item: MaterialDraft, parts: MaterialPart[]) {
  return isPrompt(item.role) && !item.issue && parts.some(p => isPrompt(p.role) && p.visibility === "open") &&
    parts.every(p => p.visibility !== "open" || (
      p.reading?.method !== "vision" && !p.reading?.uncertainty && !p.reading?.marks &&
      !["figure","original","work","solution","rubric","hint","example","commentary"].includes(p.role) &&
      !inseparable(p)));
}
