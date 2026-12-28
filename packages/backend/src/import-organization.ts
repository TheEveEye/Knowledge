import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { JSONObject, LibraryEntity, SourcePassage } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonArray, jsonObject, normalizeName, ownedSubject, requireValue, stringValue } from "./core.js";
import type { Database } from "./database.js";
import type { DraftEntry, DraftState } from "./imports.js";
import { readingIndex, readingRestrictions } from "./import-context.js";
import { recordImportReuse, withImportBatch } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { policies } from "./policies.js";
import { asJSON, structured, topicAssignmentBatchSchema, topicOutlineSchema } from "./structured.js";

interface OrganizationContext {
  ai: AIService;
  db: Database;
  queue: JobQueue;
  job: ClaimedJob;
  row: { subjectId: string; sourceId: string };
  draft: DraftState;
  current: LibraryEntity[];
  passages: SourcePassage[];
  signal: AbortSignal;
  checkpoint: JSONObject;
  /** Shared checkpoint writer when source verification and organization overlap. */
  publish?: (patch: JSONObject, progress: JSONObject) => Promise<void>;
}

const outlineInstructions = policies.topics_outlineInstructions.replaceAll("UUID", "ID") + `
Existing topic IDs (t…) and concept IDs (c…) are local to this request. Cite them exactly.
Only propose a placement update for a supplied concept that already has an existing placement.
Respect locked placements. All optional updates use supportingFactIDs [].`;
const assignmentInstructions = policies.topics_assignmentInstructions + `
Return placements keyed by every supplied concept ID, using only the supplied topic IDs or null for Unsorted.
Respect the existing placement when locked. The headings are from cited passages in the source.`;
const namingInstructions = policies.naming_instructions.replace("return unresolved", "return unchanged") + `
Return decisions keyed by supplied concept ID. Quote only from that concept's listed passageIDs.
Use no evidence for a generalKnowledge suggestion.`;
const nameDecision = z.strictObject({
  disposition: z.enum(["suggest", "unchanged"]), suggestedName: z.string().nullable(), classification: z.string().nullable(),
  basis: z.enum(["sourceContext", "generalKnowledge"]), rationale: z.string(),
  evidence: z.array(z.strictObject({ segmentID: z.string(), quote: z.string() })),
});
const savedOutline = topicOutlineSchema.extend({ ids: z.array(z.uuid()) });
const savedPlacements = z.array(z.strictObject({ id: z.uuid(), conceptID: z.uuid(), topicID: z.uuid().nullable(), reason: z.string().nullable() }));
type Placement = z.infer<typeof savedPlacements>[number];

function organizationEntry(subjectID: string, kind: "topic" | "placement", id: string, fields: JSONObject): DraftEntry {
  return { record: { id, subjectID, kind, fields, protectedFields: [], isRetired: false, redirectID: null },
    original: structuredClone(fields), selected: true, acceptMerge: false, mergeTargetID: null, reviewReason: null };
}

function topicContext(records: LibraryEntity[]) {
  const keys = new Map(records.map((record, i) => [record.id, "t" + (i + 1)]));
  const topics = records.map(({ id, fields, protectedFields }) => ({
    id: keys.get(id)!, name: stringValue(fields.name), parentID: keys.get(stringValue(fields.parentID)) ?? null,
    ...(protectedFields.length ? { protectedFields } : {}),
  }));
  return { topics, keys, ids: new Map(records.map(r => [keys.get(r.id)!, r.id])) };
}

function checkOutline(value: z.infer<typeof topicOutlineSchema>, saved: ReturnType<typeof topicContext>, placements: Map<string, LibraryEntity>) {
  const parents = new Map(saved.topics.map(t => [t.id, t.parentID]));
  const siblings = new Set(saved.topics.map(t => JSON.stringify([t.parentID, normalizeName(t.name)])));
  for (const t of value.topics) {
    const key = JSON.stringify([t.parentTopicID, normalizeName(t.name)]);
    if (!t.name.trim() || !t.id.trim() || parents.has(t.id) || siblings.has(key)) {
      throw new DomainError("INVALID_ORGANIZATION", "Give new topics distinct IDs and names. Reuse an existing sibling with the same name.");
    }
    siblings.add(key);
    parents.set(t.id, t.parentTopicID);
  }
  for (const t of value.topics) {
    let id: string | null = t.id;
    for (let depth = 1; id !== null; depth++) {
      if (depth > 3 || !parents.has(id)) throw new DomainError("INVALID_ORGANIZATION", "Use existing or proposed topic parents and at most three levels without cycles.");
      id = parents.get(id)!;
    }
  }
  for (const update of value.updates) {
    const valid = update.field === "topicID"
      ? placements.has(update.entityID) && saved.ids.has(update.value)
      : saved.ids.has(update.entityID) && (update.field === "name" && !!update.value.trim() ||
        update.field === "parentID" && (update.value === "" || saved.ids.has(update.value)));
    if (!valid || update.supportingFactIDs.length) throw new DomainError("INVALID_ORGANIZATION", "Use only supplied IDs for optional existing topic or placement updates. Otherwise omit the update.");
  }
}

/** Work is added as soon as the outline is durable. Naming and placement never change one another's inputs. */
async function drain(work: (() => Promise<void>)[], cancel: AbortController) {
  const pending = new Set<Promise<void>>();
  let failure: unknown;
  while (pending.size || (work.length && !failure)) {
    while (work.length && pending.size < 4 && !failure) {
      const task = work.shift()!;
      const call: Promise<void> = task().catch(error => {
        failure ??= error;
        if (error instanceof DomainError && ["LEASE_LOST", "NOT_FOUND", "AI_UNAUTHORIZED", "AI_LIMIT", "AI_DISCONNECTED"].includes(error.code)) {
          if (!cancel.signal.aborted) { failure = error; cancel.abort(error); }
        }
      }).finally(() => pending.delete(call));
      pending.add(call);
    }
    if (pending.size) await Promise.race(pending);
  }
  if (failure) throw failure;
}

export async function organizeImport(ctx: OrganizationContext): Promise<DraftState> {
  const { ai, job, row, draft, current, checkpoint } = ctx;
  const selection = requireValue(job.selection), cancel = new AbortController();
  const signal = AbortSignal.any([ctx.signal, cancel.signal]);
  const concepts = draft.entries.filter(e => e.record.kind === "concept");
  if (!concepts.length) return draft;
  const existing = current.filter(e => e.kind === "topic" && !e.isRetired).sort((a,b) => a.id.localeCompare(b.id));
  const saved = topicContext(existing);
  const savedPlacementsByConcept = new Map(current.filter(e => e.kind === "placement" && !e.isRetired).map(r => [r.fields.conceptID, r]));
  const merged = new Map(concepts.filter(e => e.acceptMerge && e.mergeTargetID).map(e => [e.record.id, e.mergeTargetID!]));
  const placements = new Map<string, LibraryEntity>();
  const facts = new Map<string, DraftEntry[]>();
  for (const e of draft.entries.filter(e => e.record.kind === "fact")) {
    const id = stringValue(e.record.fields.conceptID);
    if (!facts.has(id)) facts.set(id, []);
    facts.get(id)!.push(e);
  }
  const passages = new Map(ctx.passages.map(p => [p.id, p]));
  const { parent } = readingIndex(ctx.passages);
  const { held } = readingRestrictions(ctx.passages);
  // An isolated "Examples" heading is ambiguous across chapters. Use only
  // actual heading ancestors, never a neighboring claim or a learner reply.
  const headingPath = (id: string) => {
    const p = passages.get(id);
    if (!p || held.has(p.id)) return;
    const path: string[] = [];
    for (let part: SourcePassage | undefined = p, depth = 0; part && depth < 16 && path.length < 3; part = parent(part), depth++) {
      if (part.reading?.role !== "heading" || held.has(part.id)) continue;
      const title = part.section || part.text;
      if (title.length <= 240 && title !== path[0]) path.unshift(title);
    }
    return path.length ? path.join(" › ") : p.section;
  };
  const evidence = (e: DraftEntry) => jsonArray(e.record.fields.evidence).map(jsonObject)
    .filter(ref => ref.sourceID === row.sourceId && passages.has(stringValue(ref.segmentID)));
  const passageIDs = new Map<string, string[]>();
  // Keep the full meanings, aliases and grounded headings. Omit repeated provenance,
  // historical wordings and unaccepted naming proposals from organizational prompts.
  const summaries = concepts.map((concept, i) => {
    const { record, reviewReason } = concept;
    const id = "c" + (i + 1), related = facts.get(record.id) ?? [];
    let canonical = record.id;
    const seen = new Set<string>();
    while (merged.has(canonical) && !seen.has(canonical)) { seen.add(canonical); canonical = merged.get(canonical)!; }
    const previous = savedPlacementsByConcept.get(canonical);
    if (previous) placements.set(id, previous);
    const references = evidence(concept);
    const ids = [...new Set([...references, ...related.flatMap(evidence)].map(ref => stringValue(ref.segmentID)))];
    passageIDs.set(id, ids);
    const headings = [...new Set(ids.map(headingPath).filter(Boolean))];
    const name = stringValue(record.fields.name), explanation = stringValue(record.fields.explanation);
    const quotes = [...new Set(references.map(ref => stringValue(ref.quote)).filter(q => q && q !== name && q !== explanation))];
    return { id, name, aliases: jsonArray(record.fields.aliases), explanation,
      ...(quotes.length ? { quotes } : {}), ...(headings.length ? { headings } : {}), ...(reviewReason ? { reviewReason } : {}),
      ...(previous ? { placement: { topicID: saved.keys.get(stringValue(previous.fields.topicID)) ?? null,
        locked: previous.fields.isLocked === true || previous.protectedFields.includes("topicID") } } : {}) };
  });
  const conceptIDs = new Map(summaries.map((s, i) => [s.id, concepts[i]!.record.id]));
  // Jobs created by earlier releases can have complete naming or a partial
  // organizationDraft. Keep their IDs and continue just the uncovered groups.
  const named = !!(checkpoint.named || checkpoint.organizationDraft);
  const candidates = named ? [] : summaries.filter(s => s.reviewReason || facts.get(conceptIDs.get(s.id)!)?.some(e => e.reviewReason));
  const oldPlacements = new Set(draft.entries.filter(e => e.record.kind === "placement").map(e => e.record.fields.conceptID));
  const remaining = summaries.filter(s => !oldPlacements.has(conceptIDs.get(s.id)!));
  const names = new Map<string, JSONObject>(), addedPlacements = new Map<string, Placement>();
  const topics = draft.entries.filter(e => e.record.kind === "topic").map(e => e.record);
  const additions: DraftEntry[] = [], updates = draft.updates.slice();
  const work: (() => Promise<void>)[] = [];
  const offset = checkpoint.namingProgress && typeof checkpoint.namingOffset === "number" ? checkpoint.namingOffset : 0;
  let namedCount = Math.max(0, Math.min(candidates.length, Math.trunc(offset))), placedCount = concepts.length - remaining.length;
  let manifest = jsonObject(checkpoint.organization ?? {}), writes = Promise.resolve();

  // Save only a result and its bindings. Serialize writes even when provider
  // requests finish out of order. An offset alone could skip an unfinished group.
  async function cached<T extends z.ZodType>(kind: string, index: number, inputs: unknown, schema: T, run: () => Promise<z.output<T>>, count = 0): Promise<z.output<T>> {
    signal.throwIfAborted();
    const key = hash(["organization-v1", kind, inputs]);
    const previous = manifest[key] === undefined ? undefined : schema.safeParse(manifest[key]);
    const value = previous?.success ? previous.data : await withImportBatch(index, run);
    if (previous?.success) recordImportReuse(kind);
    const write = writes.then(async () => {
      signal.throwIfAborted();
      const placed = placedCount + (kind === "topic_assignments" ? count : 0);
      const named = namedCount + (kind === "naming_suggestions" ? count : 0);
      if (!previous?.success) {
        const progress = placed >= concepts.length && named < candidates.length
          ? { stage: "naming", completed: named, total: candidates.length }
          : { stage: "organizing", completed: placed, total: concepts.length };
        const organization = { ...manifest, [key]: asJSON(value) };
        if (ctx.publish) await ctx.publish({ organization }, progress);
        else {
          await ctx.queue.checkpoint(job, { ...checkpoint, organization }, progress);
          checkpoint.organization = organization;
        }
        manifest = organization;
      }
      placedCount = placed;
      namedCount = named;
    });
    writes = write.catch(() => {});
    await write;
    return value;
  }

  work.push(async () => {
    if (!checkpoint.organizationDraft) {
      const input = { concepts: summaries, topics: saved.topics };
      const schema = savedOutline.refine(o => o.ids.length === o.topics.length && new Set(o.ids).size === o.ids.length);
      const placementIDs = [...placements].map(([key, r]) => [key, r.id]);
      const outline = await cached("topic_outline", 0, [outlineInstructions, input, [...conceptIDs], [...saved.ids], placementIDs], schema, async () => {
        const value = await structured(ai, job.userId, selection, "topic_outline", outlineInstructions, asJSON(input) as JSONObject,
          topicOutlineSchema, signal, true, 3, undefined, result => checkOutline(result, saved, placements));
        return { ...value, ids: value.topics.map(() => randomUUID()) };
      });
      checkOutline(outline, saved, placements);
      const ids = new Map(saved.ids);
      outline.topics.forEach((topic,i) => ids.set(topic.id, outline.ids[i]!));
      for (const t of outline.topics) {
        const fields = { name: t.name, parentID: t.parentTopicID ? ids.get(t.parentTopicID)! : null, sortOrder: draft.entries.length + additions.length };
        const item = organizationEntry(row.subjectId, "topic", ids.get(t.id)!, fields);
        topics.push(item.record); additions.push(item);
      }
      for (const update of outline.updates) {
        const entityID = update.field === "topicID" ? placements.get(update.entityID)!.id : saved.ids.get(update.entityID)!;
        const value = update.field === "name" || !update.value ? update.value : saved.ids.get(update.value)!;
        updates.push({ ...update, entityID, value });
      }
    }
    const all = topicContext([...existing, ...topics]);
    for (let offset = 0; offset < remaining.length; offset += 25) {
      const batch = remaining.slice(offset, offset + 25), keys = batch.map(c => c.id), ids = keys.map(k => conceptIDs.get(k)!);
      const input = { concepts: batch, topics: all.topics };
      const resultSchema = savedPlacements.length(keys.length).refine(rows =>
        rows.every((p,i) => p.conceptID === ids[i] && (p.topicID === null || all.keys.has(p.topicID))));
      work.push(async () => {
        const result = await cached("topic_assignments", offset / 25, [assignmentInstructions, input, ids, [...all.ids]], resultSchema, async () => {
          const output = await structured(ai, job.userId, selection, "topic_assignments", assignmentInstructions, asJSON(input) as JSONObject,
            topicAssignmentBatchSchema(keys, [...all.ids.keys()]), signal);
          const byKey = new Map(output.placements.map(p => [p.conceptID, p]));
          return keys.map((key,i) => {
            const p = byKey.get(key);
            if (!p || (p.topicID !== null && !all.ids.has(p.topicID))) throw new DomainError("INVALID_ORGANIZATION", "Each concept needs a valid topic or Unsorted.");
            const previous = batch[i]!.placement;
            const topicID = previous?.locked ? previous.topicID : p.topicID;
            return { id: randomUUID(), conceptID: ids[i]!, topicID: topicID ? all.ids.get(topicID)! : null, reason: previous?.locked ? null : p.reviewReason };
          });
        }, batch.length);
        for (const p of result) addedPlacements.set(p.conceptID, p);
      });
    }
  });

  if (namedCount < candidates.length) {
    const subject = (await ownedSubject(ctx.db, job.userId, row.subjectId)).name;
    for (let offset = namedCount; offset < candidates.length; offset += 4) {
      const batch = candidates.slice(offset, offset + 4), ids = batch.map(c => conceptIDs.get(c.id)!);
      work.push(async () => {
        const refs = new Set<string>();
        const values = batch.map((s,i) => {
          const related = facts.get(ids[i]!) ?? [], sources = passageIDs.get(s.id)!;
          for (const id of sources) refs.add(id);
          return { ...s, passageIDs: sources, facts: related.map(({ record, reviewReason }) => ({ statement: stringValue(record.fields.statement),
            kind: stringValue(record.fields.kind), qualifications: stringValue(record.fields.qualifications), reviewReason })) };
        });
        const input = { subject, concepts: values, passages: ctx.passages.filter(p => refs.has(p.id)) };
        const decisions = z.strictObject(Object.fromEntries(batch.map(c => [c.id, nameDecision])));
        const result = await cached("naming_suggestions", Math.floor(offset / 4), [namingInstructions, input, ids],
          z.strictObject({ model: z.string(), decisions }), async () => {
            const response = await structured(ai, job.userId, selection, "naming_suggestions", namingInstructions, asJSON(input) as JSONObject,
              z.strictObject({ decisions }), signal);
            return { ...response, model: selection.model };
          }, batch.length);
        for (const [index, concept] of batch.entries()) {
          const d = result.decisions[concept.id]!;
          if (d.disposition !== "suggest" || !d.rationale.trim() || d.rationale.length > 2000) continue;
          const suggestedName = d.suggestedName?.trim() ? d.suggestedName : null;
          const classification = d.classification?.trim() ? d.classification : null;
          if (!suggestedName && !classification) continue;
          if (d.evidence.some(e => !e.quote.trim() || !values[index]!.passageIDs.includes(e.segmentID) || !passages.get(e.segmentID)?.text.includes(e.quote))) continue;
          if (d.basis === "generalKnowledge" ? !!d.evidence.length :
            [suggestedName, classification].some(v => v && !d.evidence.some(e => e.quote.includes(v)))) continue;
          const conceptID = ids[index]!;
          names.set(conceptID, { ...d, suggestedName, classification, conceptID, model: result.model, status: "pending",
            previousName: null, evidence: d.evidence.map(e => ({ ...e, sourceID: row.sourceId })) });
        }
      });
    }
  }
  await drain(work, cancel);
  signal.throwIfAborted();
  for (const c of remaining) {
    const { id, ...fields } = requireValue(addedPlacements.get(conceptIDs.get(c.id)!), "A topic assignment was not prepared.");
    additions.push(organizationEntry(row.subjectId, "placement", id, { ...fields, isLocked: false }));
  }
  const entries = draft.entries.map(e => {
    const resolutionSuggestion = names.get(e.record.id);
    return resolutionSuggestion ? { ...e, record: { ...e.record, fields: { ...e.record.fields, resolutionSuggestion } } } : e;
  });
  return { ...draft, entries: entries.concat(additions), updates };
}
