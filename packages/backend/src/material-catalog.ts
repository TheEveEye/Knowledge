import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { CorrectionSource, LearningObjective, LibraryEntity, MaterialDelivery, MaterialDraft, MaterialLink, MaterialPart,
  MaterialScope, MaterialSummary } from "@knowledge/contracts";
import { DomainError, hash, stringValue } from "./core.js";
import type { Transaction } from "./database.js";
import { displayCells } from "./document-tables.js";
import { containsTask, eligibleGivens, independent, inseparable, interpretMaterial, isPrompt,
  materialID, previewText, visibility } from "./material-reading.js";
import { objectiveCatalog } from "./objectives.js";
import { visibleObjectives } from "./objectives-design.js";
import { canCitePart, evidenceKey as key, hasReadingStructure, reviewedSources } from "./material-evidence.js";
import { canStartReading, readingReference } from "./lesson-reading.js";
import { fitsReading, readingLimit } from "./lesson-excerpt.js";
import { previewCandidates } from "./material-visual.js";
import { searchMaterials } from "./material-search.js";
import { canAmend, canSupportCorrection, correctionSource, validUpdate } from "./material-corrections.js";
import { entities, sources, studyResources } from "./schema.js";

type Entry = { item: MaterialSummary; parts: MaterialPart[] };
const unavailable = () => new DomainError("MATERIAL_UNAVAILABLE", "This selection or its source is no longer available. Review your selection.", 409);
const distinct = <T>(a: T[]) => [...new Set(a)];
const goalRef = ({ id, version, title }: LearningObjective) => ({ id, version, title });
const active = (r: LibraryEntity) => !r.isRetired;
// The layout reader records the position of printed underlines. No
// handwriting or arbitrary annotation can use that metadata channel.
function plainTypesetting(p: MaterialPart) {
  const marks = p.reading?.marks;
  if (!marks) return true;
  return p.reading?.method === "layout" &&
    /^Underlines(?: \[\d+,\d+,\d+,\d+\](?: “[^”]+”)?)+$/u.test(marks) &&
    [...marks.matchAll(/“([^”]+)”/gu)].every(([,word]) => p.text.includes(word!));
}
// Clearing a link does not restore the old givens. Supplied keys are
// safe again only when the learner restores the original reading.
const obsoleteKey = (parts: MaterialPart[]) => parts.some(p => p.visibility === "open" && p.correction) &&
  parts.some(p => p.visibility === "hint" || p.visibility === "answer");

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
  const originals = await tx.select({ id: sources.id, title: sources.title, kind: sources.kind, readingPages: sources.readingPages }).from(sources)
    .where(and(eq(sources.userId, owner), eq(sources.subjectId, subject), eq(sources.archived, false), eq(sources.status, "ready")))
    .orderBy(asc(sources.createdAt), asc(sources.id));
  const sourceMap = new Map(originals.map(s => [s.id, s]));
  const available = new Set(sourceMap.keys());
  const records = (await tx.select({ record: entities.record }).from(entities)
    .where(and(eq(entities.userId, owner), eq(entities.subjectId, subject),
      inArray(entities.kind, ["material","placement","topic"])))).map(r => r.record);
  const materials = records.filter(r => r.kind === "material");
  const reviewed = await reviewedSources(tx, owner, subject, available, materials.map(r => stringValue(r.fields.sourceID)));
  const live = new Map<string, MaterialDraft>();
  for (const record of materials) {
    const m = record.fields as unknown as MaterialDraft;
    if (active(record) && record.id === m.id && hasReadingStructure(m) && m.selected &&
        m.parts.every(p => p.sourceID === record.fields.sourceID && available.has(p.sourceID)))
      live.set(m.id, m);
  }
  const readable = new Set<string>();
  for (const m of live.values()) {
    for (const p of m.parts) {
      const id = key(p.sourceID, p.segmentID);
      if (canCitePart(p, m)) readable.add(id);
    }
  }
  const mayQuote = (e: { sourceID: string; segmentID: string }) => available.has(e.sourceID) &&
    (!reviewed.has(e.sourceID) || readable.has(key(e.sourceID,e.segmentID)));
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
  const support = (ref: CorrectionSource) => correctionSource(live,ref);
  const updated = new Map<string, Set<string>>();
  const consulted = new Map<string, Set<string>>();
  const required = new Map<string, Set<string>>();
  for (const m of live.values()) {
    const context: MaterialDraft[] = [], seen = new Set<string>(), pending = new Set<string>();
    const premises = new Set<string>();
    const excerpts = new Map<MaterialDraft, Set<string>>();
    let missing = false, unchecked = false, staleUpdate = false;
    function collect(node: MaterialDraft) {
      if (node.missingContext) missing = true;
      pending.add(node.id);
      for (const p of node.parts) {
        if (!p.correctionFrom) continue;
        const note = validUpdate(node,p) ? support(p.correctionFrom) : undefined;
        if (!note || pending.has(note.id)) {
          staleUpdate = missing = true;
          continue;
        }
        if (node === m) {
          const targets = updated.get(note.id) ?? new Set<string>();
          targets.add(m.id);
          updated.set(note.id,targets);
        }
        if (!seen.has(note.id)) {
          seen.add(note.id);
          context.push(note);
        }
      }
      for (const link of node.links) {
        if (link.relation !== "uses" && link.relation !== "continues") continue;
        const next = live.get(link.targetID);
        const crossFile = next && next.parts.some(p => p.sourceID !== node.parts[0]?.sourceID);
        if (!next || pending.has(next.id) || pending.size > 32 || visibility(next.role) !== "open" || next.role === "notice" ||
            (crossFile && link.origin === "inferred") ||
            link.segmentIDs?.some(segmentID => !next.parts.some(p => p.segmentID === segmentID &&
              p.visibility === "open"))) {
          missing = true;
          continue;
        }
        if (link.onlySegments) {
          const eligible = eligibleGivens(link,node,next);
          if (!eligible || link.origin !== "learner") {
            if (node === m && link.origin === "inferred" && eligible) unchecked = true;
            missing = true;
            continue;
          }
          const ids = excerpts.get(next) ?? new Set<string>();
          for (const id of link.segmentIDs!) ids.add(id);
          excerpts.set(next,ids);
          for (const id of link.segmentIDs!) premises.add(key(next.parts[0]!.sourceID,id));
          continue;
        }
        // Removing and recreating a link cannot widen the approved lines
        // to an entire exercise, even if its section is titled as prose.
        if (containsTask(next)) {
          missing = true;
          continue;
        }
        for (const id of link.segmentIDs ?? []) premises.add(key(next.parts[0]!.sourceID,id));
        if (seen.has(next.id)) continue;
        collect(next);
        seen.add(next.id);
        context.push(next);
      }
      pending.delete(node.id);
    }
    // Keep the whole exercise together. An instruction or a second
    // clause on a later line can change what counts as an answer.
    if (isPrompt(m.role)) for (const p of m.parts) {
      if (p.visibility === "open" && p.reading?.role !== "blank" && (p.correction ?? p.text).trim())
        premises.add(key(p.sourceID,p.segmentID));
    }
    collect(m);
    if (premises.size) required.set(m.id,premises);
    consulted.set(m.id,seen);
    for (const [owner, ids] of excerpts) {
      if (seen.has(owner.id)) {
        missing = true;
        continue;
      }
      context.push({ id: owner.id, structure: owner.structure, order: owner.order, selected: true,
        title: "Shared information", role: "context", author: null, issue: null, collection: null,
        links: [], protectedFields: [], parts: owner.parts.filter(p => ids.has(p.segmentID)) });
    }
    const parts = [...context.flatMap(c => c.parts.filter(p => p.visibility === "open").map(p => ({
      ...p, context: true, contextTitle: c.title, ...(c.author && { contextAuthor: c.author }),
    }))), ...m.parts];
    const sourceIDs = distinct([...m.parts, ...parts].map(p => p.sourceID));
    const links = inTopics(m.links.filter(l => l.relation === "assesses" ? byGoal.get(l.targetVersion ?? "")?.id === l.targetID
      : ["topic","illustrates","requires","supports","disputes"].includes(l.relation) || live.has(l.targetID)));
    const targets = links.flatMap(l => l.relation === "assesses" ? byGoal.get(l.targetVersion ?? "") ?? [] : []);
    const objectives = distinct([...targets, ...m.parts.filter(p => p.visibility === "open")
      .flatMap(p => [...(witnesses.get(key(p.sourceID, p.segmentID)) ?? [])])]).map(goalRef);
    const marked = parts.some(p => p.visibility === "open" && inseparable(p));
    // A physical-page locator permits the learner to open the original.
    // Relabeling it or using it as context cannot make it a quotation.
    const locator = parts.some(p => p.segmentID.startsWith("original-"));
    const amended = parts.some(p => p.correctionFrom);
    const issue = staleUpdate ? "The linked update changed or is unavailable. Check the correction in Study." :
      unchecked ? "Review the shared information before using this task." :
      missing ? "Required context is unavailable." : marked ? "The answer may be visible in the original." :
      m.issue ?? context.find(c => c.issue)?.issue ?? null;
    const id = m.id, version = hash([m,context]);
    // Supplied keys and practice checks can still reflect the prior data.
    const task = !locator && !amended && !obsoleteKey(parts) && !issue && independent(m, parts)
      ? { id, version: hash([id, parts, m.role]) } : null;
    const canDiscuss = !locator && !missing && !marked && m.role !== "notice" && m.parts.some(p => p.visibility === "open");
    const item: MaterialSummary = { id, version, sourceIDs, links, objectives, task, issue, editable: true,
      title: visibility(m.role) === "open" ? previewText(m.title) || "Marked material" : "Protected material", role: m.role, author: m.author,
      origin: m.protectedFields.includes("corrections") ? "learner" : "source",
      collection: m.collection && previewText(m.collection.replace(/^#{1,6}\s+/u,"")) || null, order: m.order, canDiscuss };
    if (amended) item.hasCorrectionSource = true;
    if (missing && !unchecked && !staleUpdate) item.contextStatus = m.missingContext ? "missing" : "unavailable";
    if (sourceMap.size > 1 && canAmend(m)) {
      item.canReceiveCorrection = true;
      if (canSupportCorrection(m)) item.canSupportCorrection = true;
    }
    const visible = m.parts.filter(p => p.visibility === "open" && !p.label && !p.addition);
    if ((canDiscuss || locator) && visible.length)
      item.pages = distinct(visible.flatMap(p => p.page === null ? [] : [p.page]));
    if (canDiscuss && visible.length) {
      const drawings = new Set(visible.filter(p => p.reading?.role === "figure").map(p => p.segmentID));
      const samples = visible.filter(p => !drawings.has(p.reading?.parentID ?? "") && p.role !== "example" &&
        !["heading","blank","annotation","step","equation"].includes(p.reading?.role ?? "") &&
        !p.reading?.uncertainty && !p.concern && !/^\[\w+\]$/u.test(p.text) && !inseparable(p));
      const sample = samples.find(p => isPrompt(p.role)) ?? samples[0];
      const excerpt = sample && previewText(sample.correction ?? sample.text).replace(/\s+/gu, " ").trim();
      if (excerpt && !excerpt.startsWith(item.title)) {
        item.preview = excerpt.length <= 160 ? excerpt : excerpt.slice(0,157).toWellFormed().trimEnd() + "…";
      }
    }
    if (canStartReading(item, parts)) {
      if (fitsReading({ item,parts,help:[] },premises)) {
        item.lesson = true;
        const reference = readingReference(item, parts, context);
        if (reference) item.reference = reference;
      } else item.lessonNotice = readingLimit;
    }
    out.set(id, { item, parts });
  }

  // Show the way back from an update or a task using that update.
  // Navigation alone never widens the authorized reading or its pin.
  if (updated.size) for (const [id, seen] of consulted) {
    const targets = distinct([id,...seen].flatMap(key => [...updated.get(key) ?? []]))
      .filter(target => target !== id && !seen.has(target) && out.get(target)?.item.canDiscuss);
    if (targets.length) out.get(id)!.item.updates = targets;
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
    for (let n = -1; scope.topicID && n !== descendants.size;) {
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
      const help = (["hint","answer"] as const).filter(h => !obsoleteKey(parts) && parts.some(p => p.visibility === h));
      const visible = parts.filter(p => p.visibility === "open" ||
        (p.visibility === "private" ? scope.intent === "study" : scope.intent !== "tutor" && help.includes(p.visibility) && opened.includes(p.visibility)));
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
      return { item, parts: visible.map(p => {
        if (!p.correction || !p.reading?.cells) return p;
        const { cells: _original, ...reading } = p.reading;
        const cells = displayCells(p);
        return { ...p, reading: { ...reading, ...(cells && { cells }) } };
      }), help };
    });
  }
  function search(query: string) {
    return searchMaterials(query, summaries, id => out.get(id)!.parts, id => sourceMap.get(id)?.title);
  }
  // Match a citation before constructing the filtered Tutor delivery.
  function references(id: string, citations: ReadonlyMap<string, unknown>) {
    return out.get(id)?.parts.some(p => !p.context && citations.has(key(p.sourceID,p.segmentID)));
  }
  // Only for the image selector. Retain the reviewed protection level
  // even when a transcription calls a learner response a worked step.
  function exclusions(id: string) {
    return out.get(id)?.parts.filter(p => p.visibility !== "open").map(p => ({
      sourceID: p.sourceID, segmentID: p.segmentID, page: p.page, region: p.reading?.region,
      visibility: p.visibility, uncertain: !!(p.concern || p.reading?.uncertainty || p.reading?.marks),
    })) ?? [];
  }
  // An import that established guided section boundaries can support a
  // second, learner-reviewed reading. Test the original entry here, before
  // Tutor delivery removes private siblings, handwriting and marks.
  function canConsult(id: string) {
    const m = live.get(id), entry = out.get(id);
    if (!m || m.structure !== 3 || !entry?.item.lesson || entry.item.task || entry.item.issue ||
        entry.item.hasCorrectionSource || m.missingContext || m.startsMidSection ||
        m.parts.length !== entry.parts.length || m.links.some(l => ["uses","requires","continues"].includes(l.relation))) return false;
    return m.parts.every(p => canCitePart(p,m) && plainTypesetting(p) && !p.labelOption && !p.correctionFrom &&
      ["body","heading","given","table","row"].includes(p.reading?.role ?? "body"));
  }
  // Only the student list needs a whole-subject preview check. Resolving
  // one reading for Tutor never scans other readings' page metadata.
  async function studySummaries(query = ""): Promise<MaterialSummary[]> {
    const listed = search(query);
    const requests = listed.flatMap(({ id, version, reference, sourceIDs }) => {
      if (reference?.kind !== "figure") return [];
      const target = reference.parts[0], kind = target && sourceMap.get(target.sourceID)?.kind;
      if (!target || (kind !== "pdf" && kind !== "images")) return [];
      const [item] = deliver({ items: [{ id, version }], sourceIDs, intent: "tutor" });
      return [{ ...target, item: item!, exclusions: exclusions(id) }];
    });
    const eligible = await previewCandidates(tx,owner,subject,requests,sourceMap);
    return listed.map(item => item.reference?.kind === "figure" && !eligible.has(item.id)
      ? { ...item, reference: { kind: "original", parts: [] } } : item);
  }
  return { summaries, deliver, search, studySummaries, sourceMap, references, mayQuote, exclusions, canConsult,
    requiredLines: (id:string) => required.get(id), correctionSource:support };
}
