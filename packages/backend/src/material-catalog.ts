import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { LearningObjective, LibraryEntity, MaterialDelivery, MaterialDraft, MaterialLink, MaterialPart,
  MaterialScope, MaterialSummary } from "@knowledge/contracts";
import { DomainError, hash, jsonArray, jsonObject, normalizeName, stringValue } from "./core.js";
import type { Transaction } from "./database.js";
import { independent, inseparable, interpretMaterial, materialID, previewText, proposeLinks, visibility } from "./material-reading.js";
import { objectiveCatalog } from "./objectives.js";
import { visibleObjectives } from "./objectives-design.js";
import { canCitePart } from "./material-evidence.js";
import { canStartReading } from "./lesson-reading.js";
import { legacyCollections } from "./material-collections.js";
import { entities, imports, passages, sources, studyResources } from "./schema.js";

type Entry = { item: MaterialSummary; parts: MaterialPart[] };
const unavailable = () => new DomainError("MATERIAL_UNAVAILABLE", "This selection or its source is no longer available. Review your selection.", 409);
const distinct = <T>(a: T[]) => [...new Set(a)];
const goalRef = ({ id, version, title }: LearningObjective) => ({ id, version, title });
const active = (r: LibraryEntity) => !r.isRetired;
const key = (source: string, segment: string) => source + "/" + segment;

// Recover only already cited pieces of legacy readings. Never infer approval
// of a sibling passage, an excluded draft item or an undone import.
async function recover(tx: Transaction, owner: string, subject: string, records: LibraryEntity[], available: Set<string>,
  known: Set<string>) {
  const evidence = records.filter(r => active(r) && ["concept","fact","connection"].includes(r.kind))
    .flatMap(r => jsonArray(r.fields.evidence).map(jsonObject)).filter(e => !known.has(stringValue(e.sourceID)) && available.has(stringValue(e.sourceID)));
  if (!evidence.length) return [];
  // An import with no approved materials can still have approved concepts.
  // Older libraries have no material decisions at all. Only recover those.
  const ids = distinct(evidence.map(e => stringValue(e.sourceID)));
  const reviewed = new Set((await tx.select({ id: imports.sourceId }).from(imports).where(and(
    eq(imports.userId,owner), eq(imports.subjectId,subject), eq(imports.status,"saved"),
    inArray(imports.sourceId,ids), sql`jsonb_typeof(${imports.draft}->'materials') = 'array'`))).map(r => r.id));
  const legacy = ids.filter(id => !reviewed.has(id));
  for (const id of reviewed) known.add(id);
  if (!legacy.length) return [];
  const cited = new Set(evidence.map(e => key(stringValue(e.sourceID), stringValue(e.segmentID))));
  const rows = await tx.select().from(passages).where(and(eq(passages.userId, owner), eq(passages.subjectId, subject),
    inArray(passages.sourceId, legacy))).orderBy(asc(passages.ordinal));
  const result: MaterialDraft[] = [];
  for (const [source, parts] of Map.groupBy(rows, r => r.sourceId)) {
    const parsed = interpretMaterial(source, parts.map(({ id, text, page, section, reading }) => ({ id, text, page, section, ...(reading && { reading }) })));
    for (const item of parsed) if (item.selected && item.parts.every(p => p.visibility === "open" && cited.has(key(source, p.segmentID)))) {
      result.push(item);
    }
  }
  proposeLinks(result, records);
  return result;
}

async function skills(tx: Transaction, owner: string, subject: string, available: Set<string>) {
  const groups = await objectiveCatalog(tx, owner, subject, "list");
  return groups.flatMap(({ row }) => row ? visibleObjectives(row.parts, row.hidden) : [])
    .filter(g => g.criteria.every(c => c.evidence.length && c.evidence.every(e => available.has(e.sourceID))));
}

export async function validateSkills(tx: Transaction, owner: string, subject: string, items: MaterialDraft[]) {
  const links = items.flatMap(m => m.links.filter(l => l.relation === "assesses"));
  if (!links.length) return;
  const originals = await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, owner),
    eq(sources.subjectId, subject), eq(sources.archived, false), eq(sources.status, "ready")));
  const goals = await skills(tx, owner, subject, new Set(originals.map(s => s.id)));
  if (links.some(l => !goals.some(g => g.id === l.targetID && g.version === l.targetVersion)))
    throw new DomainError("OBJECTIVE_CHANGED", "Choose a current skill in this subject.", 409);
}

export async function materialCatalog(tx: Transaction, owner: string, subject: string, evidenceOnly = false) {
  const originals = await tx.select({ id: sources.id, title: sources.title, kind: sources.kind }).from(sources)
    .where(and(eq(sources.userId, owner), eq(sources.subjectId, subject), eq(sources.archived, false), eq(sources.status, "ready")))
    .orderBy(asc(sources.createdAt), asc(sources.id));
  const sourceMap = new Map(originals.map(s => [s.id, s]));
  const available = new Set(sourceMap.keys());
  const records = (await tx.select({ record: entities.record }).from(entities)
    .where(and(eq(entities.userId, owner), eq(entities.subjectId, subject), ne(entities.kind, "contribution")))).map(r => r.record);
  const saved = new Set(records.filter(r => active(r) && r.kind === "material").map(r => r.id));
  const reviewed = new Set(records.filter(r => r.kind === "material").map(r => stringValue(r.fields.sourceID)));
  const items = [...records.filter(r => active(r) && r.kind === "material").map(r => r.fields as unknown as MaterialDraft),
    ...await recover(tx, owner, subject, records, available, reviewed)];
  const live = new Map(items.filter(m => m.parts.every(p => available.has(p.sourceID))).map(m => [m.id, m]));
  const approved = [...live.values()].filter(m=>saved.has(m.id));
  const legacy = distinct(approved.flatMap(m => !m.structure && m.parts.length ? [m.parts[0]!.sourceID] : []));
  // Query order and boundaries only. Excluded readings cannot supply
  // captions, context, labels or image permission to an earlier edition.
  const positions = legacy.length ? await tx.select({ id:passages.id, sourceID:passages.sourceId,
    annotation:sql<boolean>`${passages.reading}->>'role' = 'annotation'` }).from(passages)
    .where(and(eq(passages.userId,owner),eq(passages.subjectId,subject),inArray(passages.sourceId,legacy)))
    .orderBy(asc(passages.ordinal)) : [];
  const { groups, result, protectedSegments } = legacyCollections(approved,positions);
  if (result.length) proposeLinks(result,records.filter(r=>r.kind === "concept" || r.kind === "fact"));
  const readable = new Set<string>();
  for (const m of live.values()) {
    for (const p of m.parts) {
      const id = key(p.sourceID, p.segmentID);
      if (canCitePart(p, m) && !protectedSegments.has(id)) readable.add(id);
    }
  }
  const mayQuote = (e: { sourceID: string; segmentID: string }) => available.has(e.sourceID) &&
    (!reviewed.has(e.sourceID) || readable.has(key(e.sourceID,e.segmentID)));
  const collections = new Map<string,string[]>(), covered = new Set<string>();
  for (const collection of result) {
    live.set(collection.id,collection);
    for (const p of collection.parts) covered.add(key(p.sourceID,p.segmentID));
    for (const id of groups.get(collection.id)!.members) collections.set(id,[...collections.get(id) ?? [],collection.id]);
  }
  const placements = new Map(records.filter(r => active(r) && r.kind === "placement").map(r => [r.fields.conceptID, stringValue(r.fields.topicID)]));
  const goals = evidenceOnly ? [] : await skills(tx, owner, subject, available);
  const byGoal = new Map(goals.map(g => [g.version, g]));
  const witnesses = new Map<string, Set<LearningObjective>>();
  for (const g of goals) for (const c of g.criteria) for (const e of c.evidence) {
    const k = key(e.sourceID, e.segmentID);
    if (!witnesses.has(k)) witnesses.set(k, new Set());
    witnesses.get(k)!.add(g);
  }
  const inTopics = (links: MaterialLink[]) => {
    const result = links.slice();
    for (const l of links) if (l.relation === "illustrates") {
      const topic = placements.get(l.targetID);
      if (topic && !result.some(r => r.targetID === topic)) result.push({ relation: "topic", targetID: topic, origin: "inferred" });
    }
    return result;
  };
  const out = new Map<string, Entry>();
  for (const m of live.values()) {
    const context: MaterialDraft[] = [], seen = new Set<string>(), pending = new Set<string>();
    let missing = false;
    function collect(node: MaterialDraft) {
      if (node.missingContext || node.issue === "Required context was excluded.") missing = true;
      pending.add(node.id);
      for (const link of node.links) {
        if (link.relation !== "uses" && link.relation !== "continues") continue;
        const next = live.get(link.targetID);
        const crossFile = next && next.parts.some(p => p.sourceID !== node.parts[0]?.sourceID);
        if (!next || pending.has(next.id) || pending.size > 32 || visibility(next.role) !== "open" || next.role === "notice" ||
            (crossFile && (!saved.has(next.id) || link.origin === "inferred")) ||
            link.segmentIDs?.some(segmentID => !next.parts.some(p => p.segmentID === segmentID &&
              p.visibility === "open" && !protectedSegments.has(key(p.sourceID,p.segmentID))))) {
          missing = true;
          continue;
        }
        if (seen.has(next.id)) continue;
        collect(next);
        seen.add(next.id);
        context.push(next);
      }
      pending.delete(node.id);
    }
    collect(m);
    const parts = [...context.flatMap(c => c.parts.filter(p => p.visibility === "open" &&
      !protectedSegments.has(key(p.sourceID,p.segmentID))).map(p => ({
      ...p, context: true, contextTitle: c.title, ...(c.author && { contextAuthor: c.author }),
    }))), ...m.parts];
    const sourceIDs = distinct([...m.parts, ...parts].map(p => p.sourceID));
    const links = inTopics(m.links.filter(l => l.relation === "assesses" ? byGoal.get(l.targetVersion ?? "")?.id === l.targetID
      : ["topic","illustrates","requires","supports","disputes"].includes(l.relation) || live.has(l.targetID)));
    const targets = links.flatMap(l => l.relation === "assesses" ? byGoal.get(l.targetVersion ?? "") ?? [] : []);
    const objectives = distinct([...targets, ...m.parts.filter(p => p.visibility === "open")
      .flatMap(p => [...(witnesses.get(key(p.sourceID, p.segmentID)) ?? [])])]).map(goalRef);
    const marked = parts.some(p => p.visibility === "open" && (inseparable(p) || protectedSegments.has(key(p.sourceID,p.segmentID))));
    const issue = missing ? "Required context is unavailable." : marked ? "The answer may be visible in the original." :
      m.issue ?? context.find(c => c.issue)?.issue ?? null;
    const id = m.id, projection = groups.get(id);
    const version = projection ? hash([m,context,projection.edition]) : hash([m,context]);
    const task = !issue && independent(m, parts) ? { id, version: hash([id, parts, m.role]) } : null;
    const canDiscuss = !missing && !marked && m.role !== "notice" && m.parts.some(p => p.visibility === "open");
    const item: MaterialSummary = { id, version, sourceIDs, links, objectives, task, issue, editable: saved.has(id),
      ...(projection && { memberIDs: projection.members }),
      ...(collections.has(id) && m.parts.every(p=>covered.has(key(p.sourceID,p.segmentID))) && { collectionIDs: collections.get(id)! }),
      title: visibility(m.role) === "open" ? previewText(m.title) || "Marked material" : "Protected material", role: m.role, author: m.author,
      origin: m.protectedFields.includes("corrections") ? "learner" : "source",
      collection: m.collection && previewText(m.collection.replace(/^#{1,6}\s+/u,"")) || null, order: m.order, canDiscuss };
    const visible = m.parts.filter(p => p.visibility === "open" && !p.label && !p.addition);
    if (canDiscuss && visible.length) {
      item.pages = distinct(visible.flatMap(p => p.page === null ? [] : [p.page]));
      const sample = visible.find(p => p.reading?.role !== "heading" && p.reading?.role !== "blank" &&
        p.reading?.role !== "annotation" && !p.reading?.uncertainty && !p.concern && !/^\[\w+\]$/u.test(p.text));
      const excerpt = sample && previewText(sample.correction ?? sample.text).replace(/\s+/gu, " ").trim();
      if (excerpt && !excerpt.startsWith(item.title)) {
        item.preview = excerpt.length <= 160 ? excerpt : excerpt.slice(0,157).toWellFormed().trimEnd() + "…";
      }
    }
    if (canStartReading(item, parts)) item.lesson = true;
    out.set(id, { item, parts });
  }

  // Include only the exact live proof used by Subject Study, never solutions.
  const proofs = new Map(goals.map(g => [hash(g), g]));
  if (proofs.size) {
    const resources = await tx.select({ proof: studyResources.proof, resource: studyResources.resource }).from(studyResources)
      .where(and(eq(studyResources.userId, owner), eq(studyResources.subjectId, subject), inArray(studyResources.proof, [...proofs.keys()])))
      .orderBy(desc(studyResources.createdAt), desc(studyResources.version));
    for (const { resource: resource, proof } of resources) {
      const goal = proofs.get(proof)!, id = materialID(subject, resource.id);
      if (out.has(id) || resource.conceptID !== goal.conceptID || resource.objectiveID !== goal.id || resource.objectiveVersion !== goal.version) continue;
      const evidence = goal.criteria.flatMap(c => c.evidence.filter(mayQuote));
      const parts: MaterialPart[] = evidence.map(e => ({ sourceID: e.sourceID, segmentID: e.segmentID, text: e.quote,
        page: null, visibility: "open", role: "reference", context: true }));
      if (!parts.length) continue;
      const links = inTopics([{ targetID: goal.conceptID, relation: "illustrates", origin: "source" }]);
      const sourceIDs = distinct(parts.map(p => p.sourceID));
      const addition = (segmentID: string, text: string, role: MaterialPart["role"]): MaterialPart => ({
        sourceID: sourceIDs[0]!, segmentID, page: null, text, visibility: "open", role, addition: resource.origin,
      });
      const explanations = distinct([resource.explanation, ...resource.workedSteps, resource.alternatives, resource.contrast,
        resource.connection, ...resource.guides?.flatMap(g => [g.explanation, g.contrast, g.connection]) ?? []].filter(Boolean))
        .map((text, i) => addition(resource.id + "-" + i, text, "reading"));
      if (resource.table) {
        const table = resource.table;
        explanations.push(addition(resource.id + "-table", [table.title, table.headings.join(" | "),
          ...table.rows.map(row => row.join(" | "))].join("\n"), "table"));
      }
      const item: MaterialSummary = { id, version: resource.version, editable: false, sourceIDs, role: "reading",
        title: goal.title, order: Number.MAX_SAFE_INTEGER, origin: resource.origin, author: null, collection: null, canDiscuss: true,
        issue: null, task: null, links, objectives: [goalRef(goal)] };
      out.set(id, { item, parts: [...explanations, ...parts] });
      // Only public text prompts already offered in Try it. Do not select
      // marking keys, probes or the answer-bearing explanation for Practice.
      for (const question of resource.tasks.filter(t => t.representations.includes("prompt"))) {
        const candidate = interpretMaterial(sourceIDs[0]!, [{ id: question.id, text: question.prompt, section: null, page: null }])[0];
        if (!candidate || !candidate.selected || visibility(candidate.role) !== "open" || candidate.issue) continue;
        const promptID = materialID(subject, question.id);
        const task = !resource.table && independent(candidate, candidate.parts) ? { id: question.id, version: question.version } : null;
        const relation: MaterialLink = { relation: "related", targetID: id, origin: "source" };
        out.set(promptID, { item: { ...item, id: promptID, title: candidate.title, role: "question", task,
          version: hash([resource.version, question.version]), collection: goal.title, links: [...links, relation] },
          parts: [addition(question.id, question.prompt, "question"), ...parts] });
      }
    }
  }
  const order = new Map(originals.map((o, n) => [o.id, n]));
  const summaries = [...out.values()].map(e => e.item).sort((a,b) => order.get(a.sourceIDs[0]!)! - order.get(b.sourceIDs[0]!)! || a.order - b.order);
  const topics = records.filter(r => active(r) && r.kind === "topic");
  function deliver(scope: MaterialScope, opened: string[] = []): MaterialDelivery[] {
    const allowed = new Set(scope.sourceIDs), descendants = new Set([scope.topicID]);
    for (let n = -1; n !== descendants.size;) {
      n = descendants.size;
      for (const r of topics) if (descendants.has(stringValue(r.fields.parentID))) descendants.add(r.id);
    }
    if (!scope.sourceIDs.every(id => available.has(id)) || (scope.intent === "practice" && scope.items.length !== 1)) throw unavailable();
    return scope.items.map(choice => {
      const entry = out.get(choice.id);
      if (!entry || entry.item.version !== choice.version || choice.taskVersion && choice.taskVersion !== entry.item.task?.version)
        throw unavailable();
      const { item, parts } = entry;
      if (!item.sourceIDs.every(id => allowed.has(id)) ||
          scope.topicID && !item.links.some(l => l.relation === "topic" && descendants.has(l.targetID)) ||
          scope.conceptID && !item.links.some(l => l.relation === "illustrates" && l.targetID === scope.conceptID) ||
          choice.segmentID && !parts.some(p => p.visibility === "open" && p.segmentID === choice.segmentID && !p.context)) throw unavailable();
      if (scope.intent === "tutor" && !item.canDiscuss) throw unavailable();
      if (scope.intent === "practice" && (!item.task || choice.taskVersion !== item.task.version))
        throw new DomainError("PRACTICE_UNAVAILABLE", "Open this item in Study. An independent prompt is unavailable.", 409);
      const help = (["hint","answer"] as const).filter(h => parts.some(p => p.visibility === h));
      const visible = parts.filter(p => p.visibility === "open" ||
        (p.visibility === "private" ? scope.intent === "study" : scope.intent !== "tutor" && opened.includes(p.visibility)));
      // Independent delivery has no source preview, annotation metadata or original-image payload.
      const prompt = visible.find(p => !p.context && p.visibility === "open");
      if (scope.intent === "practice") return { item: { ...item, title: (prompt?.correction ?? prompt?.text ?? "Practice").slice(0,100),
        links: [], objectives: [], collection: null, author: null },
        parts: visible.filter(p => !prompt?.addition || !p.context).map(({ reading, contextTitle: _title, concern: _concern, ...p }) => ({ ...p, text: p.correction ?? p.text, ...(reading?.cells && !p.correction && { reading: { method: reading.method,
          parentID: reading.parentID, role: reading.role, cells: reading.cells } }) })), help };
      if (scope.intent === "tutor") return { item, parts: visible.map(p => {
        if (!p.reading) return p;
        const { marks: _marks, links: _links, ...reading } = p.reading;
        return { ...p, reading };
      }), help };
      return { item, parts: visible, help };
    });
  }
  function search(query: string) {
    const needle = normalizeName(query);
    if (!needle) return summaries;
    const matches = (t: string | null | undefined) => !!t && normalizeName(t).includes(needle);
    return summaries.filter(m => {
      if ([m.title, m.collection, m.author, ...m.sourceIDs.map(id => sourceMap.get(id)?.title)].some(matches)) return true;
      const parts = out.get(m.id)!.parts.filter(p => p.visibility === "open" && !p.context);
      // An answer column can give away a whole worksheet through row matches.
      if (parts.some(p=>inseparable(p) || protectedSegments.has(key(p.sourceID,p.segmentID)))) return false;
      return m.pages?.some(page => matches("page " + page)) ||
        parts.some(p => matches(p.contextAuthor) || matches(p.correction ?? p.text) || !p.correction && p.reading?.cells?.some(matches));
    });
  }
  // Match a citation before constructing the filtered Tutor delivery.
  function references(id: string, citations: ReadonlyMap<string, unknown>) {
    return out.get(id)?.parts.some(p => !p.context && citations.has(key(p.sourceID,p.segmentID)));
  }
  return { summaries, deliver, search, sourceMap, references, mayQuote };
}
