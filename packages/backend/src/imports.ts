import { randomUUID } from "node:crypto";
import type { MaterialDraft, ReadingPages } from "@knowledge/contracts";
import { validateSkills } from "./material-catalog.js";
import { interpretMaterial, isFigureLocator, preserveMaterial, proposeLinks, restrictedEvidence, reviseMaterial, selectGuideMaterials, visibility, type MaterialEdit, type MaterialSelection, type Interpretation } from "./material-reading.js";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { AISelection, ImportDraft, ImportDraftSummary, ImportEntryChange, JSONObject, JSONValue, LibraryEntity, Page, SourcePassage } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { AIService } from "./ai.js";
import { DomainError, canonical, completedOperation, expected, hash, invalidate, jsonArray, jsonObject, mutation, normalizeName, ownedSubject, requireValue, stringValue } from "./core.js";
import { loadGraphEvidence, revisionSnapshot, snapshot, validateGraph, writeRevision } from "./library.js";
import { draftProgress, JobQueue, type ClaimedJob } from "./jobs.js";
import { imports, jobs, operations, passages, pendingDecisions, sources } from "./schema.js";
import { removeUnusedImportSource } from "./source-lifecycle.js";
import { policies } from "./policies.js";
import { semanticUpdates } from "./semantic.js";
import { asJSON, connectionKinds, extractionSchema, factKinds, selectionSchema, structured, type Extraction } from "./structured.js";
import { batchContext, batchPlan, extractionProgress, plannedBatches, streamedConcepts } from "./import-batches.js";
import { hasStructuredReading, readingDetails, readingIndex, readingInstructions, readingRestrictions, readingText } from "./import-context.js";
import { isColumnDivider } from "./document-tables.js";
import { enqueueImport, importSettings, sameImportSelection } from "./import-intake.js";
import { acceptBatch, finishBatches, restoreBatches } from "./import-results.js";
import { changedDecisions, effectiveTargets, matchImport, matchingPolicy, resolveMerges, reviewedDecisions, updateSignature } from "./import-matching.js";
import { organizeImport } from "./import-organization.js";
import { isDirectional, reviewDirections } from "./import-directions.js";
import { recordDraftCounts, recordFirstSection, recordImportRetry, recordImportReuse, withImportBatch, withImportStage } from "./import-work.js";
import { enqueueImportObjectives } from "./objectives.js";
import { FileStore } from "./files.js";
import { planGuide } from "./study-guide-worker.js";
import { readingScope } from "./reading-pages.js";
import { affectedEntries, inferenceInput, passageIssue, reviewUncitedPassages, sourceIssueInput, sourceIssueKey, sourceReviewRunner, type ReviewPassage, type SourceReviewIssue } from "./import-source-review.js";

export interface DraftEntry {
  record: LibraryEntity; selected: boolean; reviewReason: string | null; matchingWarning?: string | null;
  mergeTargetID: string | null; mergeReason?: string | null; acceptMerge: boolean; original: JSONObject; mergeDecisionLocked?: boolean;
}
export interface DraftState {
  guide?: true;
  materials?: MaterialDraft[];
  interpretations?: Interpretation[];
  entries: DraftEntry[]; coverage: JSONValue[]; updates: JSONValue[]; reviewNotes: string[];
  reviewedPassageIDs?: string[]; existingFactReviews?: JSONValue[];
  changedDecisionIDs?: string[]; previousMergeTargets?: JSONObject;
}
function objectiveGrant(value: JSONValue | undefined, selection: AISelection): JSONValue {
  return value && sameImportSelection(selectionSchema.parse(value), selection) ? value : null;
}
async function independent<A, B>(signal: AbortSignal, first: (signal: AbortSignal) => Promise<A>, second: (signal: AbortSignal) => Promise<B>): Promise<[A, B]> {
  const stop = new AbortController(), combined = AbortSignal.any([signal, stop.signal]);
  const run = async <T>(work: (signal: AbortSignal) => Promise<T>) => {
    try { combined.throwIfAborted(); return await work(combined); }
    catch (error) { if (!stop.signal.aborted) stop.abort(error); throw error; }
  };
  const [a, b] = await Promise.allSettled([run(first), run(second)]);
  combined.throwIfAborted();
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  return [a.value, b.value];
}
const draftJSON = (draft: DraftState) => asJSON(draft) as JSONObject;
// Worker checkpoints never belong in a client response.
const importDisplayColumns = { id: imports.id, subjectId: imports.subjectId, sourceId: imports.sourceId, baseRevisionId: imports.baseRevisionId,
  version: imports.version, status: imports.status, draft: sql<JSONObject>`CASE WHEN ${imports.status} = 'saved' THEN '{}'::jsonb ELSE ${imports.draft} END`,
  selection: imports.selection, createdAt: imports.createdAt, updatedAt: imports.updatedAt };
export const importDTO = (row: Pick<typeof imports.$inferSelect, keyof typeof importDisplayColumns>): ImportDraft => ({ id: row.id, subjectID: row.subjectId, sourceID: row.sourceId, baseRevisionID: row.baseRevisionId, version: row.version, status: row.status as ImportDraft["status"], draft: row.status === "saved" ? {} : row.draft, selection: row.selection, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
const entry = (subjectID: string, kind: LibraryEntity["kind"], id: string, fields: JSONObject, reviewReason: string | null = null): DraftEntry => ({ record: { id, subjectID, kind, fields, protectedFields: [], isRetired: false, redirectID: null }, selected: !reviewReason, reviewReason, mergeTargetID: null, acceptMerge: false, original: structuredClone(fields) });
function unique(ids: string[], label: string) { if (new Set(ids).size !== ids.length) throw new DomainError("INVALID_EXTRACTION", `Duplicate ${label} IDs.`); }

// Save and recheck must see the same evidence as initial review, including
// the reading used in the signature of a directional decision.
async function sourcePassages(tx: Database | Transaction, userId: string, subjectID: string, sourceID: string): Promise<SourcePassage[]> {
  const rows = await tx.select({ id: passages.id, page: passages.page, section: passages.section, text: passages.text, reading: passages.reading })
    .from(passages).where(and(eq(passages.userId, userId), eq(passages.subjectId, subjectID), eq(passages.sourceId, sourceID))).orderBy(asc(passages.ordinal));
  return rows.map(({ reading, ...p }) => reading ? { ...p, reading } : p);
}
// Empty recognition persists a page locator. Read the actual passages on
// every attempt, including a retry after the page checkpoints are gone.
function unreadPages(parts: SourcePassage[]) {
  const pages = parts.flatMap(p => p.id.startsWith("original-") && p.page ? [p.page] : []);
  if (!pages.length) return;
  const ranges: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i]!;
    while (pages[i + 1] === pages[i]! + 1) i++;
    ranges.push(first === pages[i] ? String(first) : first + "–" + pages[i]);
  }
  return "Couldn’t read " + (pages.length === 1 ? "page " : "pages ") + ranges.join(", ") +
    ". Check the original or try a clearer copy.";
}

async function previousMaterials(tx: Transaction, row: typeof imports.$inferSelect) {
  const [previous] = await tx.select({ materials:sql<MaterialDraft[]>`${imports.draft}->'materials'` }).from(imports)
    .where(and(eq(imports.userId,row.userId),eq(imports.subjectId,row.subjectId),eq(imports.sourceId,row.sourceId),
      eq(imports.status,"saved"),sql`jsonb_typeof(${imports.draft}->'materials') = 'array'`))
    .orderBy(desc(imports.updatedAt),desc(imports.id)).limit(1);
  return previous?.materials;
}
// Reconciliation/review can exclude a prerequisite after extraction selected its
// dependents. Preserve that exclusion and cascade it through facts and connections.
const collapsedLink = "Both ends of this connection now refer to the same concept. Keep the concepts separate to include the connection.";
function excludeUnavailableDependents(draft: DraftState, saved: LibraryEntity[], settleAliases = true): boolean {
  const available = new Map(saved.filter(r => !r.isRetired).map(r => [r.id, r.kind]));
  const entries = new Map(draft.entries.map(e => [e.record.id, e]));
  const resolved = settleAliases ? effectiveTargets(draft) : new Map<string, string>();
  const endpoint = (id: JSONValue | undefined) => resolved.get(stringValue(id)) ?? id;
  const has = (id: JSONValue | undefined, kind: LibraryEntity["kind"]) => {
    if (typeof id !== "string") return false;
    const incoming = entries.get(id);
    return incoming ? incoming.selected && incoming.record.kind === kind : available.get(id) === kind;
  };
  let changed = false, pending = true;
  while (pending) {
    pending = false;
    for (const e of draft.entries) {
      if (!e.selected) continue;
      const { kind, fields } = e.record;
      if (kind === "connection" && endpoint(fields.fromConceptID) === endpoint(fields.toConceptID)) {
        e.selected = false;
        e.reviewReason ??= collapsedLink;
        if (!draft.reviewNotes.includes(collapsedLink)) draft.reviewNotes.push(collapsedLink);
        changed = true; pending = true;
        continue;
      }
      const unavailable = (kind === "fact" || kind === "placement") ? !has(fields.conceptID, "concept")
        : kind === "connection" && (!has(fields.fromConceptID, "concept") || !has(fields.toConceptID, "concept") || jsonArray(fields.supportingFactIDs).some(id => !has(id, "fact")));
      if (unavailable) { e.selected = false; changed = true; pending = true; }
    }
  }
  if (settleAliases) for (const e of draft.entries) {
    const f = e.record.fields;
    if (e.reviewReason === collapsedLink && endpoint(f.fromConceptID) !== endpoint(f.toConceptID)) e.reviewReason = null;
  }
  if (!draft.entries.some(e => e.reviewReason === collapsedLink)) draft.reviewNotes = draft.reviewNotes.filter(note => note !== collapsedLink);
  if (changed) {
    const note = "Entries requiring excluded or unavailable concepts or supporting facts were excluded. Review the selection before saving.";
    if (!draft.reviewNotes.includes(note)) draft.reviewNotes.push(note);
  }
  return changed;
}
/** A user can re-include an explicit link without changing the evidence
 * fingerprint of a suggestion. Resolve those duplicates without a model. */
function excludeDuplicateInferences(draft: DraftState, saved: LibraryEntity[]) {
  const resolved = effectiveTargets(draft), seen = new Set<string>();
  const endpoint = (id: JSONValue | undefined) => resolved.get(stringValue(id)) ?? stringValue(id);
  const key = ({ fields }: LibraryEntity) => canonical([endpoint(fields.fromConceptID), endpoint(fields.toConceptID),
    fields.kind ?? null, stringValue(fields.explanation).normalize("NFC").trim().replace(/\s+/gu, " ")]);
  for (const r of saved) if (r.kind === "connection" && !r.isRetired) seen.add(key(r));
  const links = draft.entries.filter(e => e.selected && e.record.kind === "connection");
  for (const e of links) if (e.record.fields.isInferred !== true) seen.add(key(e.record));
  for (const e of links) {
    if (e.record.fields.isInferred !== true) continue;
    const signature = key(e.record);
    if (seen.has(signature) && !e.reviewReason && jsonObject(e.record.fields.inferenceReview ?? {}).status === "supported") {
      e.selected = false;
      e.reviewReason = "A saved or selected connection already describes this relationship.";
    }
    seen.add(signature);
  }
}

/** Recheck the whole source partition after joining out-of-order results.
 * The UI must see a warning if a substantive passage is still unrepresented. */
function finalizeCoverage(draft: DraftState, source: SourcePassage[], sourceID: string, { held, excluded }: ReturnType<typeof readingRestrictions>) {
  const restricted = restrictedEvidence(draft.materials);
  for (const e of draft.entries) {
    const refs = jsonArray(e.record.fields.evidence).map(jsonObject);
    if (refs.length && refs.every(r => r.sourceID === sourceID && restricted.has(stringValue(r.segmentID)))) {
      e.reviewReason = "This passage alone cannot establish a course fact.";
      e.selected = false;
    }
    const issue = jsonArray(e.record.fields.evidence).map(jsonObject).find(r => r.sourceID === sourceID && held.has(stringValue(r.segmentID)));
    if (!issue) continue;
    e.reviewReason ??= held.get(stringValue(issue.segmentID))!;
    e.selected = false;
  }
  const coverage = new Map(draft.coverage.map(jsonObject).map(c => [stringValue(c.segmentID), c]));
  if (coverage.size !== source.length || draft.coverage.length !== source.length || source.some(p => !coverage.has(p.id))) {
    throw new DomainError("INVALID_EXTRACTION", "The draft must account for each source passage exactly once.");
  }
  const cited = new Set<string>();
  for (const e of draft.entries) if (e.record.kind === "fact") {
    for (const ref of jsonArray(e.record.fields.evidence).map(jsonObject)) if (ref.sourceID === sourceID) cited.add(stringValue(ref.segmentID));
  }
  draft.coverage = source.map(p => {
    const item = coverage.get(p.id)!;
    const uncertainty = p.reading?.uncertainty || (p.reading?.role === "row" && !excluded.has(p.id) && held.get(p.id));
    if (uncertainty) return { ...item, disposition: "uncertain", reason: uncertainty,
      localReading: !held.has(p.id) && (item.disposition !== "uncertain" || item.localReading === true) };
    if (item.disposition !== "uncertain" && (item.contextRequest || (item.contentKind === "substantive" && !cited.has(p.id)))) {
      return { ...item, disposition: "uncertain", reason: stringValue(item.contextRequest) || "This substantive passage still needs a supporting fact." };
    }
    return item;
  });
}
function convertExtraction(value: Extraction, subjectID: string, sourceID: string, required: SourcePassage[], context: SourcePassage[],
  { held, excluded }: ReturnType<typeof readingRestrictions>): DraftState {
  unique(value.concepts.map(c => c.id), "concept");
  unique(value.facts.map(c => c.id), "fact");
  unique(value.connections.map(c => c.id), "connection");
  const concepts = new Map(value.concepts.map(c => [c.id, randomUUID()])), facts = new Map(value.facts.map(c => [c.id, randomUUID()]));
  const segments = new Map(context.map(p => [p.id, p])), owned = new Set(required.map(p => p.id));
  const evidence = (ids: string[]) => {
    // Keep Markdown alignment lines in the source, never as proof of a claim.
    const refs = [...new Set(ids)].flatMap(segmentID => {
      const p = segments.get(segmentID);
      if (!p) throw new DomainError("INVALID_EVIDENCE", "Use an available passage ID instead of " + segmentID.slice(0, 60));
      return isColumnDivider(p.reading) || isFigureLocator(p.text, p.reading) ? [] : [{ sourceID, segmentID, quote: p.text }];
    });
    if (!refs.length) throw new DomainError("INVALID_EVIDENCE", "An alignment line or drawing placeholder cannot support a claim. Cite transcribed text or table cells.");
    return refs;
  };
  const entries = value.concepts.map(c => {
    const wording = { name: c.name, aliases: c.aliases, explanation: c.explanation };
    return entry(subjectID, "concept", concepts.get(c.id)!, { ...wording, evidence: evidence(c.citations), sourceIDs: [sourceID],
      wordings: [{ sourceID, original: wording, edited: null }], ...(c.concern ? { concern: c.concern } : {}) }, c.concern);
  });
  const cited = new Set<string>();
  const claims = new Map<string, DraftEntry[]>();
  for (const fact of value.facts) {
    const conceptID = concepts.get(fact.conceptID);
    if (!conceptID) throw new DomainError("INVALID_EXTRACTION", "A fact references an unknown concept.");
    const refs = evidence(fact.citations);
    if (!refs.some(ref => owned.has(ref.segmentID))) throw new DomainError("INVALID_EXTRACTION", "Fact " + fact.id + " needs a required passage. Omit context-only claims.");
    const original = { statement: fact.statement, kind: fact.kind, qualifications: fact.qualifications };
    const concern = fact.concern ?? refs.map(ref => held.get(ref.segmentID)).find(Boolean) ?? null;
    const claim = entry(subjectID, "fact", facts.get(fact.id)!, { conceptID, sourceID, ...original, original, origin: fact.origin,
      evidence: refs, ...(concern ? { concern } : {}),
      ...(fact.background.trim() ? { background: { origin: "inference", text: fact.background.trim() } } : {}) }, concern);
    entries.push(claim);
    if (!claims.has(conceptID)) claims.set(conceptID, []);
    claims.get(conceptID)!.push(claim);
    for (const ref of refs) cited.add(ref.segmentID);
  }
  // A concept summarizes several claims. A doubtful one must neither veto
  // its siblings nor survive as an assessable concept-only paraphrase.
  // Narrow the draft before identity review. Never rewrite a saved record.
  for (const e of entries.filter(e => e.record.kind === "concept")) {
    const group = claims.get(e.record.id) ?? [];
    const supported = group.filter(f => f.selected);
    const affected = e.reviewReason || group.length !== supported.length ||
      jsonArray(e.record.fields.evidence).some(ref => held.has(stringValue(jsonObject(ref).segmentID)));
    if (!affected) continue;
    if (!supported.length) {
      e.selected = false;
      e.reviewReason ??= "This concept depends on material that needs review.";
      e.record.fields.concern = e.reviewReason;
      continue;
    }
    const fields = e.record.fields;
    const summary = supported.slice(0, 3);
    fields.explanation = summary.map(f => [f.record.fields.statement, f.record.fields.qualifications].filter(Boolean).join(" ")).join(" ");
    fields.evidence = [...new Map(summary.flatMap(f => jsonArray(f.record.fields.evidence)).map(ref => [canonical(ref), ref])).values()];
    // Store the narrower wording as the imported version. Disputed claims
    // retain their own explanation and review decision in the draft.
    fields.wordings = [{ sourceID, original: { name: fields.name!, aliases: fields.aliases!, explanation: fields.explanation }, edited: null }];
    delete fields.concern;
    e.original = structuredClone(fields);
    e.reviewReason = null;
    e.selected = true;
  }
  for (const c of value.connections) {
    const from = concepts.get(c.fromConceptID), to = concepts.get(c.toConceptID);
    if (!from || !to || from === to || c.supportingFactIDs.some(id => !facts.has(id))) throw new DomainError("INVALID_EXTRACTION", "A connection has invalid endpoints or supporting facts.");
    const support: string[] = [...new Set(c.supportingFactIDs)].map(id => facts.get(id)!);
    const refs = entries.filter(e => support.includes(e.record.id)).flatMap(e => jsonArray(e.record.fields.evidence));
    entries.push(entry(subjectID, "connection", randomUUID(), { fromConceptID: from, toConceptID: to, sourceID, kind: c.kind,
      explanation: c.explanation, supportingFactIDs: support, evidence: refs, isInferred: false, original: { kind: c.kind, explanation: c.explanation } }));
  }
  // The worker owns the partition. Missing decisions enter targeted source
  // review rather than triggering another complete generation of the batch.
  const remaining = new Map(value.remaining.map(r => [r.segmentID, r]));
  const coverage = required.map(({ id: segmentID, reading }) => {
    const divider = isColumnDivider(reading);
    const item = divider ? undefined : remaining.get(segmentID);
    const structural = divider || reading?.role === "heading" || excluded.has(segmentID);
    const extracted = cited.has(segmentID);
    const unresolved = item?.role === "review" || (!extracted && !structural && !item);
    return { segmentID, disposition: unresolved ? "uncertain" : extracted ? "extracted" : "excluded",
      contentKind: extracted || unresolved ? "substantive" : "structural", role: item?.role ?? reading?.role ?? "body",
      ...(item?.role === "review" && extracted ? { localReading: true } : {}),
      reason: item?.reason || (unresolved ? "Check for missing material." : ""), contextRequest: null };
  });
  const ids = new Set(required.map(p => p.id));
  return { entries, coverage, updates: [], reviewNotes: [], interpretations: value.material.filter(m => ids.has(m.segmentID)) };
}
function state(value: JSONObject): DraftState {
  const entries = jsonArray(value.entries).map(raw => {
    const e = jsonObject(raw); return { record: jsonObject(e.record) as unknown as LibraryEntity, selected: e.selected === true, reviewReason: typeof e.reviewReason === "string" ? e.reviewReason : null,
      matchingWarning: typeof e.matchingWarning === "string" ? e.matchingWarning : null, mergeReason: typeof e.mergeReason === "string" ? e.mergeReason : null,
      mergeTargetID: typeof e.mergeTargetID === "string" ? e.mergeTargetID : null, acceptMerge: e.acceptMerge === true, original: jsonObject(e.original), mergeDecisionLocked: e.mergeDecisionLocked === true };
  });
  return { entries, existingFactReviews: jsonArray(value.existingFactReviews), coverage: jsonArray(value.coverage), updates: jsonArray(value.updates),
    ...(value.guide === true && { guide: true }),
    ...(Array.isArray(value.materials) && { materials: value.materials as unknown as MaterialDraft[] }),
    ...(Array.isArray(value.interpretations) && { interpretations: value.interpretations as unknown as Interpretation[] }),
    changedDecisionIDs: jsonArray(value.changedDecisionIDs).map(stringValue).filter(Boolean),
    previousMergeTargets: jsonObject(value.previousMergeTargets ?? {}),
    reviewNotes: jsonArray(value.reviewNotes).filter((s): s is string => typeof s === "string"),
    reviewedPassageIDs: jsonArray(value.reviewedPassageIDs).filter((s): s is string => typeof s === "string") };
}
/** Acquire locks in the same order as worker completion. A paused Save
 * still owns this version until it is resumed or cancelled. */
async function lockImport(tx: Transaction, userId: string, id: string, version: number, editing = true) {
  const owned = and(eq(imports.userId, userId), eq(imports.id, id));
  const initial = requireValue((await tx.select({ subjectId: imports.subjectId }).from(imports).where(owned))[0]);
  const subject = await ownedSubject(tx, userId, initial.subjectId, true);
  const row = requireValue((await tx.select().from(imports).where(owned).for("update"))[0]);
  expected(row.version, version);
  if (editing) {
    const [active] = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.subjectId, subject.id),
      eq(jobs.importId, id), eq(jobs.kind, "prepareCommit"), inArray(jobs.status, ["queued", "running", "paused", "blocked"]))).limit(1);
    if (active) throw new DomainError("SAVE_PENDING", "Resume or cancel the pending save before editing this draft.", 409);
  }
  return { row, subject };
}
export class ImportService {
  constructor(readonly db: Database, readonly ai: AIService, readonly queue: JobQueue) {}
  async get(userId: string, id: string) { return requireValue((await this.db.select().from(imports).where(and(eq(imports.userId, userId), eq(imports.id, id))))[0]); }
  async display(userId: string, id: string) { return importDTO(requireValue((await this.db.select(importDisplayColumns).from(imports).where(and(eq(imports.userId, userId), eq(imports.id, id))))[0])); }
  async list(userId: string, subjectID: string, cursor?: string, limit = 50): Promise<Page<ImportDraft>> {
    await ownedSubject(this.db, userId, subjectID);
    const rows = await this.db.select(importDisplayColumns).from(imports).where(and(eq(imports.userId, userId), eq(imports.subjectId, subjectID), cursor ? gt(imports.id, cursor) : undefined)).orderBy(asc(imports.id)).limit(limit + 1);
    return { items: rows.slice(0, limit).map(importDTO), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
  }
  async allDrafts(userId: string, cursor?: string, limit = 50): Promise<Page<ImportDraftSummary>> {
    const rows = await this.db.select({ draft: { id: imports.id, subjectId: imports.subjectId, sourceId: imports.sourceId, version: imports.version, status: imports.status, updatedAt: imports.updatedAt }, title: sources.title, readingPages: sources.readingPages }).from(imports)
      .innerJoin(sources, and(eq(sources.userId, imports.userId), eq(sources.subjectId, imports.subjectId), eq(sources.id, imports.sourceId)))
      .where(and(eq(imports.userId, userId), ne(imports.status, "saved"), cursor ? gt(imports.id, cursor) : undefined)).orderBy(asc(imports.id)).limit(limit + 1);
    const page = rows.slice(0, limit), ids = page.map(r => r.draft.id);
    const work = ids.length ? await this.db.select({ id: jobs.id, importId: jobs.importId, status: jobs.status, progress: draftProgress }).from(jobs).where(and(eq(jobs.userId, userId), inArray(jobs.importId, ids))).orderBy(desc(jobs.updatedAt)) : [];
    return { items: page.map(({ draft, title, readingPages }) => {
      const job = work.find(j => j.importId === draft.id && j.status !== "completed" && (j.status !== "cancelled" || draft.status === "processing"));
      return { id: draft.id, subjectID: draft.subjectId, sourceID: draft.sourceId, version: draft.version, status: draft.status, updatedAt: draft.updatedAt.toISOString(), sourceTitle: title,
        ...(readingPages && { readingPages }),
        processing: !!job && ["queued", "running"].includes(job.status), jobStatus: job?.status as ImportDraftSummary["jobStatus"] ?? null,
        jobID: job?.id ?? null, progress: job?.progress ?? {} };
    }), nextCursor: rows.length > limit ? rows[limit - 1]!.draft.id : null };
  }
  async create(userId: string, subjectID: string, sourceID: string, selection: AISelection, operationID: string,
    objectiveSelection?: AISelection, materialsOnly = false, rereadOriginal = false, readingPages?: ReadingPages) {
    if (readingPages && !rereadOriginal) throw new DomainError("INVALID_PAGES", "Choose a new reading to change pages.");
    const settings = importSettings(selection, objectiveSelection, materialsOnly, readingPages);
    const input = { action: "createImport", subjectID, sourceID, ...settings, ...(rereadOriginal && { rereadOriginal }) };
    const receipt = await completedOperation(this.db, userId, operationID, input);
    if (receipt) return receipt;
    return mutation(this.db, userId, operationID, input, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true);
      const source = requireValue((await tx.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID), eq(sources.id, sourceID))))[0]);
      const [existing] = await tx.select({ status: imports.status }).from(imports).where(and(eq(imports.userId, userId), eq(imports.subjectId, subjectID),
        eq(imports.sourceId, sourceID), ne(imports.status, "saved"))).limit(1);
      // A slice may start halfway through an answer or example. Let the
      // owner request a separate reading without losing the first draft.
      if (existing && !(existing.status === "review" && rereadOriginal && source.readingPages))
        throw new DomainError("DRAFT_EXISTS", "This source already has a draft. Open that draft to continue.", 409);
      if (source.archived || source.status !== "ready") throw new DomainError("SOURCE_NOT_READY", source.error ?? "Source preparation has not completed.", 409);
      if (rereadOriginal) {
        if (materialsOnly || !["images","pdf"].includes(source.kind))
          throw new DomainError("INVALID_SOURCE", "Select an import model to read the original pages.");
        if (readingPages && (source.kind !== "pdf" || source.readingPages && source.readingPages.total !== readingPages.total))
          throw new DomainError("INVALID_PAGES", "The page selection does not match this PDF.");
        const [copyInReview] = await tx.select({ id:imports.id }).from(imports)
          .innerJoin(jobs,and(eq(jobs.userId,userId),eq(jobs.subjectId,subjectID),eq(jobs.importId,imports.id)))
          .where(and(eq(imports.userId,userId),eq(imports.subjectId,subjectID),ne(imports.status,"saved"),
            sql`${jobs.input}->>'rereadOf' = ${sourceID}`)).limit(1);
        if (copyInReview) throw new DomainError("DRAFT_EXISTS","A new reading is already in your drafts.",409);
        // Under the subject lock, share only this owned source's immutable
        // file. Each reading gets independent passages and citations.
        await new FileStore().bytes(source);
        const [copy] = await tx.insert(sources).values({ userId, subjectId: subjectID, title: source.title,
          readingPages: readingPages ?? null,
          photos: source.photos, kind: source.kind, digest: source.digest, storageKey: source.storageKey, byteCount: source.byteCount }).returning();
        const id = requireValue(copy).id;
        await invalidate(tx, userId, "sources", subjectID, 1);
        return { sourceID: id, ...await enqueueImport(tx, subject, id, settings, undefined, sourceID) };
      }
      const segments = await sourcePassages(tx, userId, subjectID, sourceID);
      const reused = source.readingPages ? importSettings(selection, objectiveSelection, materialsOnly, source.readingPages) : settings;
      return enqueueImport(tx, subject, sourceID, reused, segments);
    });
  }
  async recheck(userId: string, id: string, operationID: string, version: number, selection: AISelection, expectedSelection?: AISelection | null,
    scope: "all" | "directions" | "unresolvedDirections" = "all", connectionIDs?: string[]) {
    const request = { ...(scope === "all" ? {} : { scope }), ...(connectionIDs ? { connectionIDs } : {}) };
    return mutation(this.db, userId, operationID, { action: "recheckImport", id, version, selection, ...request, ...(expectedSelection ? { expectedSelection } : {}) }, async tx => {
      const { row } = await lockImport(tx, userId, id, version, false);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Finish processing before rechecking this import.", 409);
      if (row.draft.guide) throw new DomainError("INVALID_REVIEW", "Review the reading beside the original and make corrections directly.");
      if (connectionIDs) {
        const allowed = new Set(state(row.draft).entries.filter(isDirectional).map(e => e.record.id));
        if (scope !== "directions" || !connectionIDs.length || connectionIDs.some(id => !allowed.has(id))) {
          throw new DomainError("INVALID_REVIEW", "Choose directed source connections in this draft.");
        }
      }
      if (expectedSelection && !sameImportSelection(row.selection, expectedSelection)) throw new DomainError("VERSION_CONFLICT", "The import settings changed. Refresh the draft before rechecking.", 409);
      const active = await tx.select().from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.importId, id), inArray(jobs.status, ["queued", "running", "paused", "blocked"])));
      if (active.length) throw new DomainError("JOB_ACTIVE", "Resume or cancel the existing work before starting a source recheck.", 409);
      const job = requireValue((await tx.insert(jobs).values({ userId, subjectId: row.subjectId, importId: id, kind: "import", input: { inputVersion: version + 1, recheck: true, ...request }, progress: { stage: "reviewing", completed: 0 }, selection, aiConnectionId: selection.connectionID }).returning())[0]);
      await tx.update(imports).set({ status: "processing", version: version + 1, updatedAt: new Date() }).where(and(eq(imports.userId, userId), eq(imports.id, id)));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1, jobID: job.id };
    });
  }
  async acknowledgePassage(userId: string, id: string, operationID: string, version: number, passageID: string, reviewed: boolean) {
    return mutation(this.db, userId, operationID, { action: "reviewImportPassage", id, version, passageID, reviewed }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Wait for this import to be ready for review.", 409);
      const draft = state(row.draft);
      if (!draft.coverage.some(value => jsonObject(value).segmentID === passageID && jsonObject(value).disposition === "uncertain")) throw new DomainError("PASSAGE_UNAVAILABLE", "Choose an uncertain passage from this import.");
      const ids = new Set(draft.reviewedPassageIDs ?? []); if (reviewed) ids.add(passageID); else ids.delete(passageID); draft.reviewedPassageIDs = [...ids].sort();
      await tx.update(imports).set({ draft: draftJSON(draft), version: version + 1, updatedAt: new Date() }).where(and(eq(imports.userId, userId), eq(imports.id, id)));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1 };
    });
  }
  async acknowledgeExistingFact(userId: string, id: string, operationID: string, version: number, factID: string, reviewed: boolean) {
    return mutation(this.db, userId, operationID, { action: "reviewExistingFact", id, version, factID, reviewed }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Wait for this import to be ready for review.", 409);
      const draft = state(row.draft), reviews = draft.existingFactReviews ?? [];
      if (!reviews.some(raw => jsonObject(raw).factID === factID)) throw new DomainError("NOT_FOUND", "This fact has no warning in this import.", 404);
      draft.existingFactReviews = reviews.map(raw => jsonObject(raw).factID === factID ? { ...jsonObject(raw), reviewed } : raw);
      await tx.update(imports).set({ draft: draftJSON(draft), version: version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1 };
    });
  }
  async editMaterial(userId: string, id: string, operationID: string, version: number, edit: MaterialEdit | MaterialSelection) {
    return mutation(this.db, userId, operationID, { action: "editMaterialDraft", id, version, edit }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Wait for import review.", 409);
      const draft = state(row.draft);
      if (Array.isArray(edit)) {
        if (!draft.guide) throw new DomainError("INVALID_SELECTION", "Select sections together in a study guide.");
        selectGuideMaterials(draft.materials ?? [], edit);
      } else {
        const item = reviseMaterial(draft.materials ?? [], edit);
        if (edit.links) await validateSkills(tx, userId, row.subjectId, [item]);
      }
      await tx.update(imports).set({ draft: draftJSON(draft), version: version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1);
      return { version: version + 1 };
    });
  }
  async edit(userId: string, id: string, operationID: string, version: number, changes: ImportEntryChange[]) {
    return mutation(this.db, userId, operationID, { action: "editDraft", id, version, changes }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "This import is not available for review.", 409);
      const draft = state(row.draft);
      for (const change of changes) {
        const e = requireValue(draft.entries.find(e => e.record.id === change.id));
        if (change.fields) {
          const allowed: Record<string, string[]> = { concept: ["name", "aliases", "explanation"], fact: ["statement", "kind", "qualifications"], connection: ["kind", "explanation"], topic: ["name"] };
          for (const [field, value] of Object.entries(change.fields)) {
            if (!allowed[e.record.kind]?.includes(field)) throw new DomainError("INVALID_EDIT", "This draft field cannot be edited.");
            const validator = field === "aliases" ? z.array(z.string().trim().min(1).max(240)).max(100)
              : field === "kind" ? z.enum(e.record.kind === "fact" ? factKinds : connectionKinds)
              : z.string().max(field === "name" ? 240 : 30_000);
            e.record.fields[field] = validator.parse(value);
            e.record.protectedFields = [...new Set([...e.record.protectedFields, field])];
          }
        }
        if (change.acceptMerge !== undefined && e.record.kind === "concept") {
          if (change.acceptMerge && !e.mergeTargetID) throw new DomainError("INVALID_MERGE", "This concept has no matching target.");
          e.acceptMerge = change.acceptMerge; e.mergeDecisionLocked = true;
        }
        if (change.resolutionAction && e.record.fields.resolutionSuggestion) {
          const suggestion = jsonObject(e.record.fields.resolutionSuggestion);
          if (change.resolutionAction === "apply" && suggestion.status === "pending") { suggestion.previousName = e.record.fields.name ?? ""; if (typeof suggestion.suggestedName === "string") e.record.fields.name = suggestion.suggestedName; suggestion.status = "applied"; e.record.protectedFields = [...new Set([...e.record.protectedFields, "name"])]; }
          if (change.resolutionAction === "undo" && suggestion.status === "applied") { if (e.record.fields.name === suggestion.suggestedName) e.record.fields.name = suggestion.previousName ?? e.record.fields.name ?? ""; suggestion.status = "pending"; }
          if (change.resolutionAction === "dismiss") suggestion.status = "dismissed";
          if (change.resolutionAction === "restore" && suggestion.status === "dismissed") suggestion.status = "pending";
        }
        // A suggestion and a final typed name can be sent together.
        if (change.name !== undefined) { if (!["concept", "topic"].includes(e.record.kind) || !change.name.trim()) throw new DomainError("INVALID_EDIT", "Give this entry a name."); e.record.fields.name = change.name.trim(); e.record.protectedFields = [...new Set([...e.record.protectedFields, "name"])]; }
        if (change.selected !== undefined) {
          e.selected = change.selected;
          if (e.record.kind === "concept") for (const p of draft.entries) {
            if (p.record.kind === "placement" && p.record.fields.conceptID === e.record.id) p.selected = e.selected;
          }
        }
      }
      // Selecting a dependent entry requires explicit selection of its prerequisites.
      effectiveTargets(draft);
      const selected = new Set([...draft.entries.filter(e => e.selected).map(e => e.record.id), ...(await snapshot(tx, userId, row.subjectId)).filter(e => !e.isRetired).map(e => e.id)]);
      for (const e of draft.entries) if (e.selected && e.record.kind === "fact" && !selected.has(stringValue(e.record.fields.conceptID))) throw new DomainError("INVALID_SELECTION", "Select the concept before selecting its fact.");
      for (const e of draft.entries) if (e.selected && e.record.kind === "connection" && [e.record.fields.fromConceptID, e.record.fields.toConceptID, ...jsonArray(e.record.fields.supportingFactIDs)].some(id => typeof id !== "string" || !selected.has(id))) throw new DomainError("INVALID_SELECTION", "Select a connection's concepts and supporting facts first.");
      await tx.update(imports).set({ draft: draftJSON(draft), version: version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1 };
    });
  }
  async save(userId: string, id: string, operationID: string, version: number, choices: JSONObject = {}, subjectVersion: number | null = null,
    decisionID?: string | null, expectedSelection?: AISelection | null) {
    return mutation(this.db, userId, operationID, { action: "saveImport", id, version, choices, subjectVersion,
      ...(decisionID ? { decisionID } : {}), ...(expectedSelection ? { expectedSelection } : {}) }, async tx => {
      const { row, subject } = await lockImport(tx, userId, id, version, false);
      const approval: JSONObject = {};
      if (Object.keys(choices).length || decisionID) {
        if (subjectVersion === null) throw new DomainError("VERSION_REQUIRED", "Refresh the conflict review before applying these choices.", 409);
        expected(subject.version, subjectVersion);
        const [pending] = await tx.select().from(pendingDecisions).where(and(eq(pendingDecisions.userId, userId), eq(pendingDecisions.subjectId, subject.id),
          eq(pendingDecisions.importId, id), decisionID ? eq(pendingDecisions.id, decisionID) : undefined)).limit(1);
        const conflicts = jsonArray(pending?.state.conflicts).map(jsonObject);
        if (!pending || pending.state.importVersion !== version || pending.state.subjectVersion !== subjectVersion || !conflicts.length ||
            canonical(conflicts.map(c => stringValue(c.id)).sort()) !== canonical(Object.keys(choices).sort())) {
          throw new DomainError("VERSION_CONFLICT", "The draft or its proposed changes have changed. Refresh and review them again.", 409);
        }
        approval.decisionID = pending.id;
        approval.fields = Object.fromEntries(conflicts.map(c => [stringValue(c.id), hash([c.current ?? null, c.incoming ?? null])]));
      }
      if (row.status === "saved") return { saved: true };
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Finish processing before saving.", 409);
      if (expectedSelection && !sameImportSelection(row.selection, expectedSelection)) throw new DomainError("VERSION_CONFLICT", "The import settings changed. Refresh the draft before saving.", 409);
      const saves = and(eq(jobs.userId, userId), eq(jobs.subjectId, row.subjectId), eq(jobs.importId, id), eq(jobs.kind, "prepareCommit"));
      const [active] = await tx.select({ id: jobs.id }).from(jobs).where(and(saves, inArray(jobs.status, ["queued", "running", "paused", "blocked"]))).limit(1);
      if (active) throw new DomainError("SAVE_PENDING", "Resume or cancel the pending save before saving again.", 409);
      const draft = state(row.draft);
      if (excludeUnavailableDependents(draft, await snapshot(tx, userId, row.subjectId))) {
        draft.changedDecisionIDs = changedDecisions(state(row.draft), draft);
        await tx.update(imports).set({ draft: draftJSON(draft), version: row.version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
        await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, userId), eq(pendingDecisions.importId, id)));
        await invalidate(tx, userId, "imports", row.subjectId, row.version + 1);
        return { requiresReview: true, version: row.version + 1 };
      }
      const restricted = restrictedEvidence(draft.materials);
      for (const entry of draft.entries.filter(e => e.selected)) {
        const fields = entry.record.fields, kind = entry.record.kind;
        const refs = jsonArray(fields.evidence).map(jsonObject);
        if (refs.length && refs.every(r => r.sourceID === row.sourceId && restricted.has(stringValue(r.segmentID))))
          throw new DomainError("UNSUPPORTED_EVIDENCE", "Keep this passage as material. The selected entry needs independent evidence.");
        if ((kind === "concept" || kind === "topic") && !stringValue(fields.name).trim()) throw new DomainError("INVALID_EDIT", "Give each included concept and topic a name before saving.");
        if (kind === "concept" && !stringValue(fields.explanation).trim() || kind === "fact" && !stringValue(fields.statement).trim() || kind === "connection" && !stringValue(fields.explanation).trim()) throw new DomainError("INVALID_EDIT", "Complete the wording of each included entry before saving, or exclude that entry.");
      }
      if (!draft.materials?.some(m => m.selected) && !draft.entries.some(e => e.selected && ["concept", "fact", "connection"].includes(e.record.kind))) throw new DomainError("EMPTY_SELECTION", "Select study material before saving this import.");
      await tx.update(jobs).set({ status: "cancelled", checkpoint: {}, version: sql`${jobs.version}+1`, updatedAt: new Date() }).where(and(saves, eq(jobs.status, "failed")));
      const job = requireValue((await tx.insert(jobs).values({ userId, subjectId: row.subjectId, importId: id, kind: "prepareCommit",
        input: { importID: id, operationID, inputVersion: version, choices, subjectVersion, approval }, progress: { stage: "preparingCommit", completed: 0 },
        selection: row.selection, aiConnectionId: row.aiConnectionId }).returning({ id: jobs.id }))[0]);
      await invalidate(tx, userId, "jobs", row.subjectId, 1); return { jobID: job.id };
    });
  }
  async changeDraft(userId: string, id: string, operationID: string, version: number, changes: { operation: "include" | "exclude" | "rename_concept" | "rename_topic" | "move_concept"; entryID: string; value: string | null; topicID: string | null }[]) {
    return mutation(this.db, userId, operationID, { action: "draftChanges", id, version, changes }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      if (row.status !== "review") throw new DomainError("DRAFT_UNAVAILABLE", "Wait for this import to be ready for review.", 409);
      const original = state(row.draft), draft = structuredClone(original), saved = await snapshot(tx, userId, row.subjectId);
      for (const change of changes) {
        const target = requireValue(draft.entries.find(e => e.record.id === change.entryID));
        if (change.operation === "include" || change.operation === "exclude") {
          const include = change.operation === "include", pending = [target.record.id], visited = new Set<string>();
          while (pending.length) {
            const next = pending.pop()!; if (visited.has(next)) continue; visited.add(next);
            const entry = draft.entries.find(e => e.record.id === next); if (!entry) { if (include && !saved.some(e => e.id === next && !e.isRetired)) throw new DomainError("INVALID_SELECTION", "A required entry is unavailable."); continue; }
            if (include && !entry.selected && entry.reviewReason) throw new DomainError("REVIEW_REQUIRED", "This entry or a required dependency has a source review flag. Include it manually after checking its evidence.");
            entry.selected = include;
            if (entry.record.kind === "concept") for (const p of draft.entries) {
              if (p.record.kind === "placement" && p.record.fields.conceptID === next) p.selected = include;
            }
            if (include) pending.push(...[entry.record.fields.conceptID, entry.record.fields.fromConceptID, entry.record.fields.toConceptID, ...jsonArray(entry.record.fields.supportingFactIDs)].filter((v): v is string => typeof v === "string"));
            else for (const dependent of draft.entries) if ([dependent.record.fields.conceptID, dependent.record.fields.fromConceptID, dependent.record.fields.toConceptID, ...jsonArray(dependent.record.fields.supportingFactIDs)].includes(next)) pending.push(dependent.record.id);
          }
        } else if (change.operation === "rename_concept" || change.operation === "rename_topic") {
          if (target.record.kind !== (change.operation === "rename_concept" ? "concept" : "topic") || !change.value?.trim() || change.value.length > 240) throw new DomainError("INVALID_EDIT", "Choose a draft concept or new topic and a nonempty name.");
          target.record.fields.name = change.value.trim(); target.record.protectedFields = [...new Set([...target.record.protectedFields, "name"])];
        } else {
          if (target.record.kind !== "concept" || target.acceptMerge) throw new DomainError("INVALID_PLACEMENT", "Only new unmerged concepts can be moved in this draft.");
          if (change.topicID && ![...saved, ...draft.entries.filter(e => e.selected).map(e => e.record)].some(e => e.id === change.topicID && e.kind === "topic" && !e.isRetired)) throw new DomainError("INVALID_PLACEMENT", "Choose a topic in this subject.");
          let placement = draft.entries.find(e => e.record.kind === "placement" && e.record.fields.conceptID === target.record.id);
          if (!placement) { placement = entry(row.subjectId, "placement", randomUUID(), { conceptID: target.record.id, topicID: change.topicID, isLocked: true, reason: "User-directed draft placement" }); draft.entries.push(placement); }
          placement.record.fields.topicID = change.topicID; placement.record.fields.isLocked = true; placement.record.protectedFields = ["topicID", "isLocked"]; placement.selected = target.selected;
        }
      }
      if (canonical(draft) === canonical(original)) return { version, undoID: null, summary: "The draft already matches these changes." };
      const undoID = randomUUID();
      await tx.update(imports).set({ draft: draftJSON(draft), checkpoint: { ...row.checkpoint, draftEditUndo: { id: undoID, before: row.draft, appliedVersion: version + 1 } }, version: version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1, undoID, summary: "Updated the draft. Saved library records are unchanged." };
    });
  }
  async undoDraftChange(userId: string, id: string, changeID: string, operationID: string, version: number) {
    return mutation(this.db, userId, operationID, { action: "undoDraftChange", id, changeID, version }, async tx => {
      const { row } = await lockImport(tx, userId, id, version);
      const undo = jsonObject(row.checkpoint.draftEditUndo ?? {});
      if (row.status !== "review" || undo.id !== changeID || Number(undo.appliedVersion) !== version) throw new DomainError("UNDO_UNAVAILABLE", "Later draft changes prevent undoing this batch.", 409);
      await tx.update(imports).set({ draft: jsonObject(undo.before), checkpoint: { ...row.checkpoint, draftEditUndo: null }, version: version + 1, updatedAt: new Date() }).where(eq(imports.id, id));
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { version: version + 1 };
    });
  }
  async delete(userId: string, id: string, operationID: string, version: number) {
    return mutation(this.db, userId, operationID, { action: "deleteImport", id, version }, async tx => {
      const { row } = await lockImport(tx, userId, id, version, false);
      if (row.status === "saved") throw new DomainError("IMPORT_SAVED", "Use History to undo a saved import.", 409);
      await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, userId), eq(pendingDecisions.importId, id)));
      await tx.delete(jobs).where(and(eq(jobs.userId, userId), eq(jobs.importId, id)));
      await tx.delete(imports).where(and(eq(imports.userId, userId), eq(imports.id, id)));
      await tx.update(operations).set({ response: { resourceDeleted: true }, leaseId: null, leaseExpiresAt: null })
        .where(and(eq(operations.userId, userId), sql`${operations.response}->>'importID'=${id}`));
      const sourceDeleted = await removeUnusedImportSource(tx, userId, row.subjectId, row.sourceId);
      await invalidate(tx, userId, "imports", row.subjectId, version + 1); return { deleted: true, sourceDeleted };
    });
  }
  async process(job: ClaimedJob, signal: AbortSignal) {
    const { row, source } = requireValue((await this.db.select({ row: imports, source: { kind: sources.kind, readingPages: sources.readingPages } })
      .from(imports).innerJoin(sources, and(eq(sources.userId, imports.userId), eq(sources.subjectId, imports.subjectId), eq(sources.id, imports.sourceId)))
      .where(and(eq(imports.userId, job.userId), eq(imports.subjectId, job.subjectId), eq(imports.id, requireValue(job.importId)))))[0]);
    const selection = requireValue(job.selection);
    if (row.status === "saved") { await this.queue.complete(job, async () => {}); return; }
    const scope = readingScope(source, job.input);
    const allPassages = await sourcePassages(this.db, job.userId, row.subjectId, row.sourceId);
    if (scope && allPassages.some(p => p.page === null || p.page < scope.first || p.page > scope.last))
      throw new DomainError("INVALID_CHECKPOINT", "A saved passage is outside the chosen pages. Choose the pages to study again.", 409);
    const notice = job.input.materialsOnly ? undefined : unreadPages(allPassages);
    const guide = job.input.guide === true;
    if (job.input.materialsOnly === true || guide) {
      const materials = guide ? await planGuide(this.ai, this.queue, job, row.sourceId, allPassages, signal, scope)
        : interpretMaterial(row.sourceId, allPassages);
      signal.throwIfAborted();
      await this.queue.complete(job, async tx => {
        const latest = requireValue((await tx.select().from(imports).where(and(eq(imports.id, row.id), eq(imports.userId, job.userId))).for("update"))[0]);
        expected(latest.version, Number(job.input.inputVersion));
        const saved = await snapshot(tx, job.userId, row.subjectId);
        proposeLinks(materials, saved);
        const items = preserveMaterial(materials, saved, row.sourceId, await previousMaterials(tx,row));
        const covered = new Map(items.flatMap(m => m.parts.map(p => [p.segmentID, p] as const)));
        const coverage = allPassages.map(p => {
          const part = covered.get(p.id);
          return { segmentID: p.id, disposition: part?.concern ? "uncertain" : part ? "material" : "excluded",
            contentKind: part ? "material" : "structural", reason: part?.concern ?? (part ? "Reviewed as material" : "Source structure"),
            role: p.reading?.role ?? "body" };
        });
        const draft: DraftState = { ...(guide && { guide }), materials: items, coverage, entries: [], updates: [], reviewNotes: notice ? [notice] : [] };
        if (scope) {
          const range = scope.first === scope.last ? "page " + scope.first : "pages " + scope.first + "–" + scope.last;
          draft.reviewNotes.push("This guide covers " + range + " of " + scope.total + ". The full PDF is saved.");
          if (!notice && !items.some(m => m.startsMidSection || m.selected && visibility(m.role) === "open"))
            draft.reviewNotes.push("No section was ready to study. Try including the preceding heading or opening the full PDF.");
        }
        if (job.input.rereadOf) {
          for (const item of items) item.selected = false;
          draft.reviewNotes.push("Your earlier reading and corrections stay in place.");
        }
        recordDraftCounts("review", draft);
        await tx.update(imports).set({ status: "review", version: latest.version + 1, updatedAt: new Date(),
          draft: draftJSON(draft), selection, aiConnectionId: selection.connectionID, checkpoint: {} }).where(eq(imports.id, row.id));
        await tx.update(jobs).set({ checkpoint: {} }).where(eq(jobs.id, job.id));
        await invalidate(tx, job.userId, "imports", row.subjectId, latest.version + 1);
      });
      return;
    }
    const restrictions = readingRestrictions(allPassages);
    if (job.input.recheck === true) {
      const checkpoint = structuredClone(job.checkpoint), original = state(row.draft);
      const unresolved = job.input.scope === "unresolvedDirections";
      const onlyDirections = job.input.scope === "directions" || unresolved;
      const reviewed = onlyDirections ? structuredClone(original) :
        await this.reviewSource(job, row, structuredClone(original), allPassages, signal, checkpoint);
      const directions = await reviewDirections(this.ai, this.queue, job, reviewed, allPassages, row.sourceId, checkpoint, signal, unresolved ? "unresolved" : "all");
      if (!onlyDirections) finalizeCoverage(reviewed, allPassages, row.sourceId, restrictions);
      const before = new Map(original.entries.map(e => [e.record.id, e]));
      const changed = new Set(changedDecisions(original, reviewed));
      const visible = (e?: DraftEntry) => {
        if (!e) return null;
        const { directionReview: _proof, ...fields } = e.record.fields;
        return { ...e.record, fields };
      };
      for (const e of reviewed.entries) if (canonical(visible(before.get(e.record.id))) !== canonical(visible(e))) changed.add(e.record.id);
      reviewed.changedDecisionIDs = [...changed];
      reviewed.previousMergeTargets = {};
      await this.queue.complete(job, async tx => {
        const latest = requireValue((await tx.select().from(imports).where(and(eq(imports.userId, job.userId), eq(imports.id, row.id))).for("update"))[0]); expected(latest.version, Number(job.input.inputVersion));
        // Keep the original decision inputs so a source repair invalidates any
        // affected identity on Save. A source recheck is not a new identity check.
        const metadata = { ...latest.checkpoint };
        metadata.objectiveSelection = objectiveGrant(metadata.objectiveSelection, selection);
        await tx.update(imports).set({ draft: draftJSON(reviewed), checkpoint: metadata, selection, aiConnectionId: selection.connectionID,
          status: "review", version: latest.version + 1, updatedAt: new Date() }).where(and(eq(imports.userId, job.userId), eq(imports.id, row.id)));
        await tx.update(jobs).set({ checkpoint: {}, progress: { stage: "review", directions } }).where(eq(jobs.id, job.id));
        await invalidate(tx, job.userId, "imports", row.subjectId, latest.version + 1);
      });
      return;
    }
    const checkpoint = structuredClone(job.checkpoint);
    const chunks = plannedBatches(allPassages, checkpoint);
    if (!chunks.length) throw new DomainError("EMPTY_SOURCE", "This source has no readable passages.");
    const batches = await restoreBatches(this.db, job, chunks);
    recordImportReuse("extraction", Object.keys(batches).length);
    checkpoint.batchPlan = batchPlan(chunks);
    const pending = chunks.filter(b => !batches[String(b.index)]), live = new Map<number, JSONObject>();
    for (const batch of pending) live.set(batch.index, { state: "active", activity: "processing", attempt: 1, receivedCharacters: 0, previewConcepts: [] });
    const controller = new AbortController(), extractionSignal = AbortSignal.any([signal, controller.signal]);
    let writes = Promise.resolve(), reportedAt = 0;
    // Network requests run together. Only checkpoint publication is serialized so a later
    // completion cannot replace a newer snapshot or discard another batch's accepted work.
    const publish = (accepted?: { index: number; draft: DraftState }) => {
      const write = writes.then(async () => {
        if (accepted) {
          const data = draftJSON(accepted.draft);
          const nextBatches = { ...batches, [String(accepted.index)]: data }, nextLive = new Map(live);
          nextLive.set(accepted.index, { ...live.get(accepted.index), state: "checked", activity: "saved", previewConcepts: [] });
          await withImportBatch(accepted.index, () => acceptBatch(this.queue, job, chunks[accepted.index]!, data, checkpoint,
            extractionProgress(allPassages, chunks, { batches: nextBatches }, nextLive)));
          if (!Object.keys(batches).length) recordFirstSection(job);
          batches[String(accepted.index)] = data;
          live.set(accepted.index, nextLive.get(accepted.index)!);
        } else {
          await this.queue.report(job, extractionProgress(allPassages, chunks, { batches }, live));
        }
      });
      writes = write.catch(() => {});
      return write;
    };
    if (pending.length) await this.queue.checkpoint(job, checkpoint, extractionProgress(allPassages, chunks, { batches }, live));
    // At most one preview write can be queued. A slow progress reader must
    // never apply backpressure to a provider's stream or drop accepted work.
    let previewPending = false;
    const preview = () => {
      if (previewPending || Date.now() - reportedAt < 2000) return;
      reportedAt = Date.now(); previewPending = true;
      void publish().catch(error => controller.abort(error)).finally(() => { previewPending = false; });
    };
    const readings = readingIndex(allPassages);
    const results = await Promise.allSettled(pending.map(async batch => {
      const i = batch.index;
      try {
        extractionSignal.throwIfAborted();
        const required = batch.required;
        let converted: DraftState | null = null, issue = "";
        const window = batchContext(batch, allPassages, 2_000, readings);
        const instructions = policies.import_extractionInstructions + `
For material, identify each required segment's use in context. Keep competing or conditional accounts separate.
Treat a numbered explanation and its nested points as a unit across pages. Keep the givens, labels,
diagram and ordered steps of one worked example together. Start a new example at a change of case.
Use context for a diagram label, work only for learner marks. A request to derive, calculate or show
something is a task even when written as an instruction. Distinguish the following solution from its givens.
Do not flag a partial preview as a source defect. Flag a genuinely ambiguous reading on its own segment.
Use author only for a literal attribution. Mark shared givens and instructions context. Identify prompts,
commentary, examples, learner work, rubric, hints and keys separately, including annotations and options.
Use continues for a definite continuation of a previous segment and references for explicit dependencies
(for a key or hint, its question). Use segment IDs only. Put consequential ambiguity in doubt. A notice is
unrelated administration only. Use reading for unfamiliar content and original for unreadable areas.
Do not invent a concept, fact or objective to retain material.` + (window.some(hasStructuredReading)
          ? readingInstructions + `
When a diagram or table establishes a relationship, state the specific observation and the conditions visible
in that case. Cite the figure, relevant parts of the relationship or row and header together. A direction,
exception or counterexample may be the point of the example. Separate it from any general rule. A label
alone is structure, not a new concept. Preserve ambiguous details for review separately from clear ones.` : "");
        for (let attempt = 0; attempt < 3; attempt++) {
          converted = null;
          live.set(i, { state: "active", activity: "processing", attempt: attempt + 1, receivedCharacters: 0, previewConcepts: [] });
          if (attempt) await publish();
          let streamed = "", parsedAt = 0;
          try {
            const extracted = await withImportBatch(i, () => structured(this.ai, job.userId, selection, "extraction", instructions, {
              requiredSegmentIDs: required.map(p => p.id), segments: asJSON(window.map(p => ({
                id: p.id, page: p.page, section: p.section, text: p.text, ...readingDetails(p) }))),
              ...readings.omissions(required[0]!, window),
              validationIssues: [issue]
            }, extractionSchema, extractionSignal, true, 1, async piece => {
              streamed += piece;
              live.set(i, { ...live.get(i), activity: "receiving", receivedCharacters: streamed.length });
              if (Date.now() - parsedAt >= 2000) {
                parsedAt = Date.now();
                const previewConcepts = streamedConcepts(streamed).map(c => ({ id: stringValue(c.id).slice(0, 200), name: stringValue(c.name).slice(0, 200),
                  segmentIDs: jsonArray(c.citations).map(stringValue).filter(id => window.some(p => p.id === id && !isColumnDivider(p.reading) && !isFigureLocator(p.text, p.reading))),
                  checked: false, reviewReason: null }));
                live.set(i, { ...live.get(i), previewConcepts });
              }
              preview();
            }), attempt + 1);
            extractionSignal.throwIfAborted();
            live.set(i, { ...live.get(i), activity: "validating" });
            converted = convertExtraction(extracted, row.subjectId, row.sourceId, required, window, restrictions);
            break;
          }
          catch (error) {
            if (!(error instanceof DomainError) || !["INVALID_EXTRACTION", "INVALID_EVIDENCE", "INVALID_AI_RESPONSE"].includes(error.code)) throw error;
            if (attempt < 2) recordImportRetry("extraction", "validation", i);
            issue = error.message;
          }
        }
        if (!converted) throw new DomainError("INVALID_EXTRACTION", issue);
        await publish({ index: i, draft: converted });
      } catch (error) {
        live.set(i, { ...live.get(i), state: "failed", error: error instanceof DomainError ? error.message : "This batch was interrupted. Retry to continue." });
        if (error instanceof DomainError && ["AI_UNAUTHORIZED", "AI_LIMIT", "AI_DISCONNECTED", "LEASE_LOST", "NOT_FOUND"].includes(error.code)) controller.abort(error);
        try { await publish(); } catch { /* The original failure remains authoritative if the lease was lost. */ }
        throw error;
      }
    }));
    await writes;
    signal.throwIfAborted();
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failures.length) throw (failures.find(result => result.reason instanceof DomainError && ["AI_UNAUTHORIZED", "AI_LIMIT", "AI_DISCONNECTED"].includes(result.reason.code)) ?? failures[0])!.reason;
    let draft: DraftState = { entries: [], coverage: [], updates: [], reviewNotes: [] };
    for (let i = 0; i < chunks.length; i++) { const part = state(jsonObject(batches[String(i)])); draft.entries.push(...part.entries); draft.coverage.push(...part.coverage); }
    recordDraftCounts("extracted", draft);
    const current = await revisionSnapshot(this.db, job.userId, row.subjectId, row.baseRevisionId);
    const context = { current, job, queue: this.queue, ai: this.ai, checkpoint, signal, revisionID: row.baseRevisionId };
    const legacy = checkpoint.organized ?? checkpoint.organizationDraft ?? checkpoint.named ?? checkpoint.namingProgress ?? checkpoint.reviewed;
    if (legacy) {
      // Older jobs already ran both kinds of source review. Keep their verified
      // content and offsets, but let Save verify identities once as before.
      draft = state(jsonObject(legacy));
      if (!checkpoint.organized) draft = await organizeImport({ ...context, row, draft, db: this.db, passages: allPassages });
    } else {
      if (checkpoint.verifiedIdentities) draft = state(jsonObject(checkpoint.verifiedIdentities));
      else {
        if (checkpoint.reconciled) draft = state(structuredClone(jsonObject(checkpoint.reconciled)));
        else {
          if (checkpoint.reconciliationDraft) draft = state(jsonObject(checkpoint.reconciliationDraft));
          const extracted = draft;
          draft = structuredClone(extracted);
          const [matches] = await independent(signal,
            active => withImportStage("initialMatching", () => matchImport({ ...context, signal: active, draft }, "initial", { offset: Number(checkpoint.reconciliationOffset ?? 0) })),
            async active => {
              if (!checkpoint.reconciliationDraft) await withImportStage("earlyPassageReview", () =>
                reviewUncitedPassages(this.ai, this.queue, job, extracted, row.sourceId, allPassages, current, checkpoint, active));
            });
          const known = new Map([...current, ...draft.entries.map(e => e.record)].filter(r => !r.isRetired).map(r => [r.id, r]));
          const proposals = new Set<string>();
          for (const c of matches.connections) {
            if (c.fromConceptID === c.toConceptID || known.get(c.fromConceptID)?.kind !== "concept" || known.get(c.toConceptID)?.kind !== "concept" ||
                c.supportingFactIDs.some(id => known.get(id)?.kind !== "fact")) throw new DomainError("INVALID_RECONCILIATION", "A suggested connection has unavailable support.");
            const key = canonical({ ...c, supportingFactIDs: [...c.supportingFactIDs].sort() });
            if (proposals.has(key)) continue;
            proposals.add(key);
            // Never promote a suggested relationship on the proposing model's authority.
            const evidence = c.supportingFactIDs.flatMap(id => jsonArray(known.get(id)!.fields.evidence));
            const suggestion = entry(row.subjectId, "connection", randomUUID(), { ...c, sourceID: row.sourceId, evidence, isInferred: true });
            suggestion.selected = false;
            draft.entries.push(suggestion);
          }
          delete checkpoint.reconciliationDraft;
          delete checkpoint.reconciliationOffset;
          delete checkpoint.matchWork;
          checkpoint.reconciled = draftJSON(draft);
          await this.queue.checkpoint(job, checkpoint, { stage: "reviewing", phase: "source", completed: 0 });
        }
        if (checkpoint.beforeFollowup) draft = state(structuredClone(jsonObject(checkpoint.beforeFollowup)));
        else {
          draft = await withImportStage("sourceChecks", () => this.reviewSource(job, row, draft, allPassages, signal, checkpoint, "source", current));
          await reviewDirections(this.ai, this.queue, job, draft, allPassages, row.sourceId, checkpoint, signal);
          resolveMerges(draft, current);
          const original = state(jsonObject(checkpoint.reconciled));
          const verified = await withImportStage("verifyMatching", () => matchImport({ ...context, draft }, "verify", { original }));
          resolveMerges(draft, current);
          excludeUnavailableDependents(draft, current);
          // Sign the exact premises that were checked. If follow-up source
          // repair changes one of them, Save must revisit the affected group.
          checkpoint.reviewedDecisions = reviewedDecisions(current, draft, row.baseRevisionId, checkpoint);
          if (verified.addedWarnings) {
            checkpoint.beforeFollowup = draftJSON(draft);
            await this.queue.checkpoint(job, checkpoint, { stage: "reviewing", phase: "sourceFollowup", completed: 0 });
          }
        }
        if (checkpoint.beforeFollowup) {
          draft = await this.reviewSource(job, row, draft, allPassages, signal, checkpoint, "sourceFollowup", current);
          await reviewDirections(this.ai, this.queue, job, draft, allPassages, row.sourceId, checkpoint, signal);
          resolveMerges(draft, current);
        }
        for (const key of ["reconciled", "beforeFollowup", "earlyPassages", "reviewProgress", "reviewCompleted", "reviewSignatures", "sourceFollowupProgress",
          "sourceFollowupCompleted", "sourceFollowupSignatures", "matchWork", "matchDependencies", "matchProofs", "directionAnswers"]) delete checkpoint[key];
        checkpoint.verifiedIdentities = draftJSON(draft);
        await this.queue.checkpoint(job, checkpoint, { stage: "reviewing", phase: "inferences", completed: 0 });
      }

      // These stages read one settled draft and have disjoint outputs. Both
      // checkpoint through the same lease and shared object. The subject lock
      // serializes each write, even if a different group finishes first.
      let checking = draft.entries.some(e => e.record.fields.isInferred === true);
      const [verified, organized] = await independent(signal, async active => {
        const result = await withImportStage("inferenceChecks", () => this.reviewSource(job, row, structuredClone(draft), allPassages, active, checkpoint, "inferences", current));
        checking = false;
        return result;
      }, active => withImportStage("organization", () => organizeImport({ ...context, db: this.db, row, draft, passages: allPassages, signal: active,
        publish: async (patch, progress) => {
          Object.assign(checkpoint, patch);
          await this.queue.checkpoint(job, checkpoint, checking ? { organizing: progress } : progress);
        } })));
      const resolved = new Map(verified.entries.map(e => [e.record.id, e]));
      for (const entry of organized.entries) {
        const target = resolved.get(entry.record.id);
        if (!target) verified.entries.push(entry);
        else if (entry.record.fields.resolutionSuggestion) target.record.fields.resolutionSuggestion = entry.record.fields.resolutionSuggestion;
      }
      draft = { ...verified, updates: organized.updates };
    }
    const suggestions = chunks.flatMap(b => state(jsonObject(batches[String(b.index)])).interpretations ?? []);
    draft.materials = interpretMaterial(row.sourceId, allPassages, suggestions);
    finalizeCoverage(draft, allPassages, row.sourceId, restrictions);
    if (notice && !draft.reviewNotes.includes(notice)) draft.reviewNotes.push(notice);
    await this.queue.complete(job, async tx => {
      const latest = requireValue((await tx.select().from(imports).where(and(eq(imports.id, row.id), eq(imports.userId, job.userId))).for("update"))[0]);
      expected(latest.version, Number(job.input.inputVersion));
      const saved = await snapshot(tx, job.userId, row.subjectId);
      resolveMerges(draft, saved);
      excludeUnavailableDependents(draft, saved);
      excludeDuplicateInferences(draft, saved);
      proposeLinks(draft.materials ?? [], [...saved, ...draft.entries.filter(e => e.selected).map(e => e.record)]);
      draft.materials = preserveMaterial(draft.materials ?? [], saved, row.sourceId, await previousMaterials(tx,row));
      if (job.input.rereadOf) {
        // A new transcription has new locators. A match by proximity or
        // wording cannot safely transfer edits, exclusions or permission.
        for (const m of draft.materials) m.selected = false;
        for (const e of draft.entries) e.selected = false;
        draft.updates = [];
        draft.reviewNotes.unshift("This reading is separate from your earlier material and corrections.");
      }
      recordDraftCounts("review", draft);
      const metadata: JSONObject = { objectiveSelection: objectiveGrant(job.input.objectiveSelection, selection) };
      if (checkpoint.reviewedDecisions) metadata.reviewedDecisions = checkpoint.reviewedDecisions;
      await tx.update(imports).set({ draft: draftJSON(draft), checkpoint: metadata, selection, aiConnectionId: selection.connectionID,
        status: "review", version: row.version + 1, updatedAt: new Date() }).where(eq(imports.id, row.id));
      await finishBatches(tx, job);
      await invalidate(tx, job.userId, "imports", row.subjectId, row.version + 1);
    });
  }
  async commit(job: ClaimedJob, signal: AbortSignal) {
    const row = await this.get(job.userId, requireValue(job.importId));
    if (row.status === "saved") { await this.queue.complete(job, async () => {}); return; }
    expected(row.version, Number(job.input.inputVersion));
    const head = await ownedSubject(this.db, job.userId, row.subjectId);
    if (Object.keys(jsonObject(job.input.choices ?? {})).length) expected(head.version, Number(job.input.subjectVersion));
    const resume = job.checkpoint.commitHeadID === head.revisionId && job.checkpoint.commitImportVersion === row.version;
    // A changed head invalidates the old claim's review and semantic results.
    const checkpoint: JSONObject = resume ? structuredClone(job.checkpoint) : { commitHeadID: head.revisionId, commitImportVersion: row.version };
    const beforeReview = state(row.draft);
    recordDraftCounts("submitted", beforeReview);
    let prepared = state(structuredClone(checkpoint.commitPrepared ? jsonObject(checkpoint.commitPrepared) : row.draft));
    const current = await revisionSnapshot(this.db, job.userId, row.subjectId, head.revisionId);
    const previous = jsonObject(row.checkpoint.reviewedDecisions ?? {});
    const returnForReview = async (message: string, metadata: JSONObject) => {
      prepared.changedDecisionIDs = changedDecisions(beforeReview, prepared);
      const old = effectiveTargets(beforeReview);
      prepared.previousMergeTargets = Object.fromEntries(prepared.changedDecisionIDs.map(id => [id, old.get(id) ?? null]));
      if (!prepared.reviewNotes.includes(message)) prepared.reviewNotes.push(message);
      await this.queue.complete(job, async tx => {
        const subject = await ownedSubject(tx, job.userId, row.subjectId, true);
        if (subject.revisionId !== head.revisionId) throw new DomainError("HEAD_CHANGED", "This subject changed during review. Retry with the latest revision.", 409);
        const latest = requireValue((await tx.select().from(imports).where(and(eq(imports.userId, job.userId), eq(imports.id, row.id))).for("update"))[0]);
        expected(latest.version, row.version);
        await tx.update(imports).set({ draft: draftJSON(prepared), checkpoint: { objectiveSelection: latest.checkpoint.objectiveSelection ?? null, ...metadata },
          version: latest.version + 1, updatedAt: new Date() }).where(eq(imports.id, row.id));
        await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, job.userId), eq(pendingDecisions.importId, row.id)));
        await tx.update(jobs).set({ checkpoint: {}, progress: { stage: "review", message } }).where(eq(jobs.id, job.id));
        await invalidate(tx, job.userId, "imports", row.subjectId, latest.version + 1);
      });
    };
    if (excludeUnavailableDependents(prepared, current)) {
      await returnForReview("Selection dependencies changed. Review the affected entries before saving.", row.checkpoint);
      return;
    }
    resolveMerges(prepared, current);
    if (!checkpoint.identitiesChecked) {
      // Re-read directions if an edit can have changed their meaning. The
      // per-link signatures skip unaffected and already checked evidence.
      if (prepared.entries.some(e => e.record.protectedFields.length && ["concept", "fact", "connection"].includes(e.record.kind)) &&
          prepared.entries.some(e => e.selected && e.record.kind === "connection" && !e.record.fields.isInferred)) {
        const source = await sourcePassages(this.db, job.userId, row.subjectId, row.sourceId);
        await reviewDirections(this.ai, this.queue, job, prepared, source, row.sourceId, checkpoint, signal);
      }
      // Old interrupted commits can retain their previously completed prefix.
      // Modern jobs persist every completed group against its complete input.
      await withImportStage("saveMatching", () => matchImport({ job, ai: this.ai, queue: this.queue, draft: prepared, current, checkpoint, signal, revisionID: head.revisionId },
        "commit", { previous, offset: Number(checkpoint.commitOffset ?? 0) }));
      resolveMerges(prepared, current);
      excludeUnavailableDependents(prepared, current);
      delete checkpoint.commitOffset;
      checkpoint.identitiesChecked = true;
      checkpoint.commitPrepared = draftJSON(prepared);
    }
    const base = head.revisionId === row.baseRevisionId ? current : await revisionSnapshot(this.db, job.userId, row.subjectId, row.baseRevisionId);
    const baseByID = new Map(base.map(r => [r.id, r]));
    const approvalKey = hash(["commit-proposals-v1", row.version, head.version, head.revisionId, matchingPolicy]);
    const plan = jsonObject(row.checkpoint.approval ?? {});
    const reusable = plan.key === approvalKey && previous.policy === matchingPolicy;
    if (reusable) {
      // Only a private plan bound to this exact draft and subject can restore
      // proposals shown by the conflict sheet. No provider resampling.
      const checks = jsonObject(plan.inferenceReviews ?? {});
      for (const e of prepared.entries) {
        const check = checks[e.record.id];
        if (check && e.record.fields.isInferred === true) e.record.fields.inferenceReview = check;
      }
    }
    const selectedLinks = prepared.entries.filter(e => e.selected && e.record.fields.isInferred === true);
    const changedLinks = selectedLinks.filter(e => jsonObject(e.record.fields.inferenceReview ?? {}).inputSignature !== inferenceInput(e, prepared.entries, current, prepared.existingFactReviews));
    recordImportReuse("inference", selectedLinks.length - changedLinks.length);
    if (changedLinks.length) {
      const originals = await sourcePassages(this.db, job.userId, row.subjectId, row.sourceId);
      prepared = await this.reviewSource(job, row, prepared, originals, signal, checkpoint, "changedInferences", current);
    }
    excludeUnavailableDependents(prepared, current);
    excludeDuplicateInferences(prepared, current);
    const newWarnings = canonical(beforeReview.existingFactReviews ?? []) !== canonical(prepared.existingFactReviews ?? []);
    if (newWarnings || changedDecisions(beforeReview, prepared).length) {
      const reviewed = reviewedDecisions(current, prepared, head.revisionId, checkpoint);
      await returnForReview("Some matches, source warnings or selections changed. Review the changes before saving.", { reviewedDecisions: reviewed });
      return;
    }
    // Only the evidence-backed matcher can decide concept identity, including
    // candidates added by a concurrent import. Other kinds still receive the
    // existing subject-change comparison against the committed base.
    let merges: Awaited<ReturnType<typeof semanticUpdates>>["merges"] = [];
    if (reusable) {
      prepared.updates = jsonArray(plan.updates);
      merges = z.array(z.strictObject({ incomingID: z.string(), existingID: z.string(), reason: z.string() })).parse(plan.merges);
      recordImportReuse("subject_updates");
    } else if (head.revisionId !== row.baseRevisionId && prepared.entries.some(e => e.selected)) {
      const semantic = await semanticUpdates(this.ai, this.queue, job, head.name, base, current,
        prepared.entries.filter(e => e.selected && !e.reviewReason).map(e => e.record), checkpoint, signal);
      prepared.updates.push(...semantic.updates);
      merges = semantic.merges;
    }
    signal.throwIfAborted();
    await this.queue.complete(job, async tx => {
      const subject = await ownedSubject(tx, job.userId, row.subjectId, true), currentImport = requireValue((await tx.select().from(imports).where(eq(imports.id, row.id)).for("update"))[0]);
      if (subject.revisionId !== head.revisionId) throw new DomainError("HEAD_CHANGED", "This subject changed during reconciliation. Retry to use the latest revision.", 409);
      if (currentImport.status === "saved") return;
      expected(currentImport.version, Number(job.input.inputVersion));
      if (Object.keys(jsonObject(job.input.choices ?? {})).length) expected(subject.version, Number(job.input.subjectVersion));
      const draft = prepared, before = await snapshot(tx, job.userId, row.subjectId), map = new Map(before.map(r => [r.id, structuredClone(r)]));
      const selectedConcepts = new Set(draft.entries.filter(e => e.selected && e.record.kind === "concept").map(e => e.record.id));
      const selected = draft.entries.filter(e => e.selected && (e.record.kind !== "placement" || selectedConcepts.has(stringValue(e.record.fields.conceptID)) || before.some(r => r.kind === "concept" && !r.isRetired && r.id === e.record.fields.conceptID))), remap = new Map<string, string>();
      for (const e of selected) if (e.acceptMerge && e.mergeTargetID) remap.set(e.record.id, e.mergeTargetID);
      const resolveID = (id: string) => { const visited = new Set<string>(); while (remap.has(id)) { if (visited.has(id)) throw new DomainError("INVALID_MERGE", "Identity decisions contain a cycle."); visited.add(id); id = remap.get(id)!; } return id; };
      const selectedByID = new Map(selected.map(e => [e.record.id, e]));
      const supplied = new Map([...before, ...selected.map(e => e.record)].map(r => [r.id, r]));
      const verifiedInputs = new Set(selectedLinks.flatMap(e => [e.record.id, e.record.fields.fromConceptID, e.record.fields.toConceptID, ...jsonArray(e.record.fields.supportingFactIDs)])
        .filter((id): id is string => typeof id === "string").map(resolveID));
      for (const id of verifiedInputs) {
        const owner = supplied.get(id)?.fields.conceptID;
        if (typeof owner === "string") verifiedInputs.add(resolveID(owner));
      }
      for (const merge of merges) {
        const a = selectedByID.get(merge.incomingID)?.record, b = map.get(merge.existingID);
        if (!a || !b || a.kind !== b.kind || a.kind === "concept" || a.fields.keepSeparate || b.fields.keepSeparate ||
            a.isRetired || b.isRetired || verifiedInputs.has(a.id) || b.fields.reviewNote) continue;
        if (a.kind === "fact" && (resolveID(stringValue(a.fields.conceptID)) !== resolveID(stringValue(b.fields.conceptID)) || a.fields.kind !== b.fields.kind || (a.fields.qualifications ?? "") !== (b.fields.qualifications ?? ""))) continue;
        if (a.kind === "connection" && (a.fields.kind !== b.fields.kind || !!a.fields.isInferred !== !!b.fields.isInferred ||
            ["fromConceptID", "toConceptID"].some(field => resolveID(stringValue(a.fields[field])) !== resolveID(stringValue(b.fields[field]))))) continue;
        remap.set(a.id, b.id);
      }
      // Normalize exact duplicates without another provider request, preserving saved identities.
      for (const kind of ["topic", "topic", "topic", "fact", "connection"]) {
        const seen = new Map<string, LibraryEntity>();
        for (const record of [...before.filter(r => !r.isRetired), ...selected.map(e => e.record)].filter(r => r.kind === kind && !r.fields.keepSeparate)) {
          const parent = (field: string) => typeof record.fields[field] === "string" ? resolveID(record.fields[field] as string) : "root";
          const signature = kind === "topic" ? parent("parentID") + "/" + normalizeName(stringValue(record.fields.name))
            : kind === "fact" ? canonical([parent("conceptID"), record.fields.kind ?? "", record.fields.statement ?? "", record.fields.qualifications ?? ""])
            : canonical([parent("fromConceptID"), parent("toConceptID"), record.fields.kind ?? "", !!record.fields.isInferred, record.fields.explanation ?? ""]);
          const previous = seen.get(signature), incoming = selectedByID.get(record.id);
          if (previous && incoming && !incoming.reviewReason && !previous.fields.reviewNote && !selectedByID.get(previous.id)?.reviewReason &&
              record.id !== previous.id && record.protectedFields.every(field => canonical(record.fields[field] ?? null) === canonical(previous.fields[field] ?? null))) remap.set(record.id, resolveID(previous.id));
          else if (!previous) seen.set(signature, record);
        }
      }
      for (const id of verifiedInputs) verifiedInputs.add(resolveID(id));
      const unreviewed = new Set(draft.coverage.map(jsonObject).filter(c => c.disposition === "uncertain" && !c.localReading &&
        !(draft.reviewedPassageIDs ?? []).includes(stringValue(c.segmentID))).map(c => stringValue(c.segmentID)));
      const notes = (...values: unknown[]) => [...new Set(values.filter((v): v is string => typeof v === "string" && !!v.trim()))].join("\n") || null;
      const warnings = new Map<string, string>();
      const warn = (id: string, value: unknown) => {
        const text = notes(warnings.get(id), value);
        if (text) warnings.set(id, text);
      };
      const incoming = selected.map(e => {
        const record = structuredClone(e.record);
        // The review proof identifies draft endpoints. The saved graph can
        // remap them to existing identities, so retain it only in the draft.
        if (record.kind === "connection") delete record.fields.directionReview;
        if (record.kind === "concept") {
          const suggestion = jsonObject(record.fields.resolutionSuggestion ?? {});
          record.fields.wordings = jsonArray(record.fields.wordings).map(raw => {
            const wording = jsonObject(raw); if (wording.sourceID !== row.sourceId) return raw;
            const current = { name: record.fields.name ?? "", aliases: record.fields.aliases ?? [], explanation: record.fields.explanation ?? "" };
            return { ...wording, edited: canonical(wording.original) === canonical(current) ? null : current,
              ...(suggestion.status ? { resolutionSuggestion: { ...suggestion, changedLibraryName: !remap.has(record.id) && suggestion.status === "applied" && record.fields.name === suggestion.suggestedName } } : {}) };
          });
        }
        if (["concept", "fact", "connection"].includes(record.kind)) {
          const uncertain = jsonArray(record.fields.evidence).map(jsonObject).some(ref => ref.sourceID === row.sourceId && unreviewed.has(stringValue(ref.segmentID)));
          record.fields.reviewNote = notes(e.reviewReason, record.fields.reviewNote, uncertain ? "A cited source passage still needs review." : null);
        }
        for (const field of ["conceptID", "fromConceptID", "toConceptID"]) if (typeof record.fields[field] === "string") record.fields[field] = resolveID(record.fields[field] as string);
        return record;
      });
      // Prepare every incoming target before materializing merges. A canonical target
      // later in source order must retain its edited wordings and review provenance too.
      const incomingByID = new Map(incoming.map(record => [record.id, record]));
      for (const record of incoming) {
        if (["concept", "fact", "connection", "topic"].includes(record.kind) && remap.has(record.id)) {
          const targetID = resolveID(record.id), target = map.get(targetID) ?? incomingByID.get(targetID);
          if (!target || target.kind !== record.kind) throw new DomainError("INVALID_MERGE", "Select a matching identity target in this subject first.");
          const merged = structuredClone(target);
          merged.protectedFields = [...new Set([...merged.protectedFields, ...record.protectedFields])];
          if (record.fields.reviewNote) warn(targetID, record.fields.reviewNote);
          merged.fields.sourceIDs = [...new Set([...jsonArray(merged.fields.sourceIDs), row.sourceId])];
          merged.fields.wordings = [...jsonArray(merged.fields.wordings), ...jsonArray(record.fields.wordings)];
          merged.fields.evidence = [...new Map([...jsonArray(merged.fields.evidence), ...jsonArray(record.fields.evidence)].map(e => [canonical(e), e])).values()];
          if (record.kind === "connection") merged.fields.supportingFactIDs = [...new Set([...jsonArray(merged.fields.supportingFactIDs), ...jsonArray(record.fields.supportingFactIDs)])];
          map.set(targetID, merged); map.set(record.id, { ...record, isRetired: true, redirectID: targetID });
        } else if (record.kind === "placement") {
          if (record.fields.topicID && ![...map.values(), ...selected.map(e => e.record)].some(r => r.kind === "topic" && !r.isRetired && r.id === record.fields.topicID)) record.fields.topicID = null;
          const existing = [...map.values()].find(r => r.kind === "placement" && !r.isRetired && r.fields.conceptID === record.fields.conceptID);
          if (!existing) map.set(record.id, record);
        } else {
          if (record.kind === "connection" && record.fields.fromConceptID === record.fields.toConceptID)
            throw new DomainError("INVALID_CONNECTION", "Review the connection's endpoints before saving.", 409);
          if (!map.has(record.id)) map.set(record.id, record);
        }
      }
      for (const record of map.values()) if (!record.isRetired) {
        for (const field of ["conceptID", "fromConceptID", "toConceptID", "parentID", "topicID", "entityID"]) if (typeof record.fields[field] === "string") record.fields[field] = resolveID(record.fields[field] as string);
        if (Array.isArray(record.fields.supportingFactIDs)) record.fields.supportingFactIDs = [...new Set(record.fields.supportingFactIDs.map(id => typeof id === "string" ? resolveID(id) : id))];
      }
      // Do not retain newly suggested topic branches used only by deselected concepts.
      const newTopicIDs = new Set(selected.filter(e => e.record.kind === "topic").map(e => e.record.id)), usedTopics = new Set<string>();
      for (const p of map.values()) if (p.kind === "placement" && typeof p.fields.topicID === "string") {
        let id: string | null = p.fields.topicID; while (id && !usedTopics.has(id)) { usedTopics.add(id); const parent: JSONValue | undefined = map.get(id)?.fields.parentID; id = typeof parent === "string" ? parent : null; }
      }
      for (const id of newTopicIDs) if (!usedTopics.has(id)) map.delete(id);
      const selectedIDs = new Set(selected.map(e => resolveID(e.record.id)));
      for (const record of map.values()) if (record.kind === "placement" && selectedIDs.has(stringValue(record.fields.conceptID))) selectedIDs.add(record.id);
      const choices = jsonObject(job.input.choices ?? {}), conflicts: JSONObject[] = [], updatedFields = new Set<string>();
      const approval = jsonObject(job.input.approval ?? {}), approved = jsonObject(approval.fields ?? {});
      const reviewedKeys = new Set<string>();
      if (Object.keys(choices).length) {
        const [decision] = await tx.select({ id: pendingDecisions.id }).from(pendingDecisions)
          .where(and(eq(pendingDecisions.userId, job.userId), eq(pendingDecisions.subjectId, row.subjectId), eq(pendingDecisions.importId, row.id))).limit(1);
        if (!decision || decision.id !== approval.decisionID) throw new DomainError("VERSION_CONFLICT", "The proposed changes are out of date. Review the current draft.", 409);
      }
      const accept = (target: LibraryEntity, field: string, value: JSONValue, reason: JSONValue) => {
        const key = target.id + "/" + field, current = target.fields[field] ?? null;
        reviewedKeys.add(key);
        if (approved[key] === hash([current, value]) && (choices[key] === "current" || choices[key] === "incoming")) {
          return choices[key] === "incoming";
        }
        conflicts.push({ id: key, entityID: target.id, field, current, incoming: value, reason });
        return false;
      };
      for (const warning of (draft.existingFactReviews ?? []).map(jsonObject)) {
        const target = map.get(stringValue(warning.factID));
        if (warning.reviewed !== true && target?.kind === "fact" && !target.isRetired) warn(target.id, warning.reason);
      }
      for (const [id, message] of warnings) {
        const target = requireValue(map.get(id)), proposed = notes(target.fields.reviewNote, message);
        if (target.fields.reviewNote === proposed) continue;
        if (target.protectedFields.includes("reviewNote") && !accept(target, "reviewNote", proposed, message)) continue;
        target.fields.reviewNote = proposed;
      }
      const evidence = await loadGraphEvidence(tx, job.userId, row.subjectId);
      for (const raw of draft.updates) {
        const update = jsonObject(raw), id = resolveID(stringValue(update.entityID)), field = stringValue(update.field), target = map.get(id);
        if (update.signature && update.signature !== updateSignature(update, before, draft)) continue;
        const allowed: Record<string, string[]> = { concept: ["name", "explanation"], fact: ["statement", "qualifications", "kind"], connection: ["explanation", "kind"], topic: ["name", "parentID"], placement: ["topicID"] };
        if (!target || !selectedIDs.has(id) || !allowed[target.kind]?.includes(field) || target.fields.reviewNote || verifiedInputs.has(id) ||
            jsonArray(update.supportingFactIDs).some(raw => typeof raw !== "string" || map.get(resolveID(raw))?.kind !== "fact" || map.get(resolveID(raw))?.fields.reviewNote)) continue;
        const key = id + "/" + field, value = ["parentID", "topicID"].includes(field) && update.value === "" ? null : update.value ?? null;
        if (["parentID", "topicID"].includes(field) ? value !== null && (typeof value !== "string" || !map.has(value)) : typeof value !== "string") continue;
        if (field === "kind" && !(target.kind === "fact" ? factKinds : connectionKinds).some(kind => kind === value)) continue;
        if (["name", "statement", "explanation"].includes(field) && typeof value === "string" && !value.trim()) continue;
        if (canonical(target.fields[field] ?? null) === canonical(value)) continue;
        if (updatedFields.has(key)) continue;
        const baseline = baseByID.get(id)?.fields[field] ?? null, previousValue = target.fields[field];
        const restore = () => { if (previousValue === undefined) delete target.fields[field]; else target.fields[field] = previousValue; };
        // Check the proposed graph before offering an invalid choice. If two
        // approved proposals conflict with one another, never discard either
        // one behind a successful Save response.
        target.fields[field] = value;
        try { await validateGraph(tx, job.userId, row.subjectId, [...map.values()], evidence); }
        catch (error) {
          restore();
          if (!(error instanceof DomainError)) throw error;
          if (choices[key] === "incoming") throw new DomainError("INVALID_UPDATE", "These changes cannot be applied together. Review your choices and keep the current value for one of them.", 409);
          continue;
        }
        updatedFields.add(key);
        if (target.protectedFields.includes(field) || target.fields.isLocked === true || canonical(baseline) !== canonical(previousValue ?? null)) {
          restore();
          if (accept(target, field, value, update.reason ?? "")) target.fields[field] = value;
        }
      }
      if (Object.keys(choices).some(key => !reviewedKeys.has(key))) throw new DomainError("VERSION_CONFLICT", "The proposed changes are different. Refresh and review the current draft.", 409);
      if (conflicts.length) {
        const inferenceReviews = Object.fromEntries(prepared.entries.filter(e => e.record.fields.isInferred === true && e.record.fields.inferenceReview)
          .map(e => [e.record.id, e.record.fields.inferenceReview!]));
        await tx.update(imports).set({ checkpoint: {
          objectiveSelection: currentImport.checkpoint.objectiveSelection ?? null,
          reviewedDecisions: reviewedDecisions(current, prepared, head.revisionId, checkpoint),
          approval: { key: approvalKey, updates: prepared.updates, merges, inferenceReviews }
        } }).where(eq(imports.id, row.id));
        await tx.update(jobs).set({ checkpoint: {} }).where(eq(jobs.id, job.id));
        await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, job.userId), eq(pendingDecisions.importId, row.id)));
        await tx.insert(pendingDecisions).values({ userId: job.userId, subjectId: row.subjectId, importId: row.id, state: { jobID: job.id, importVersion: currentImport.version, subjectVersion: subject.version, conflicts } });
        await invalidate(tx, job.userId, "decisions", row.subjectId, subject.version); return;
      }
      for (const e of selected.filter(e => ["concept", "fact", "connection"].includes(e.record.kind))) {
        if (!map.has(resolveID(e.record.id))) continue;
        const id = randomUUID(); map.set(id, { id, subjectID: row.subjectId, kind: "contribution", isRetired: false, redirectID: null, protectedFields: [],
          fields: { entityID: resolveID(e.record.id), entityKind: e.record.kind, sourceID: row.sourceId, original: e.original, evidence: e.record.fields.evidence ?? [], reviewNote: e.reviewReason, importID: row.id } });
      }
      if (draft.materials) {
        const source = requireValue((await tx.select().from(sources).where(and(eq(sources.userId, job.userId),
          eq(sources.subjectId, row.subjectId), eq(sources.id, row.sourceId))).for("share"))[0]);
        if (source.archived || source.status !== "ready") throw new DomainError("SOURCE_UNAVAILABLE", "Restore the original before saving.", 409);
        const originals = new Map((await sourcePassages(tx, job.userId, row.subjectId, row.sourceId)).map(p => [p.id, p]));
        const chosen = new Set(draft.materials.filter(m => m.selected).map(m => m.id));
        await validateSkills(tx, job.userId, row.subjectId, draft.materials.filter(m => m.selected && !m.priorVersion));
        for (const m of draft.materials) {
          if (!m.selected) continue;
          const prior = map.get(m.id);
          if (m.priorVersion ? !prior || prior.isRetired || hash(prior.fields) !== m.priorVersion : prior && !prior.isRetired)
            throw new DomainError("MATERIAL_CHANGED", "A saved item changed during review. Reopen the original to review its current reading.", 409);
          for (const part of m.parts) {
            if (part.sourceID !== row.sourceId || originals.get(part.segmentID)?.text !== part.text)
              throw new DomainError("SOURCE_CHANGED", "Review the original again before saving.", 409);
          }
          const item = structuredClone(m);
          delete item.priorVersion;
          item.links = item.links.flatMap(l => {
            if (l.relation === "assesses") return [l];
            const targetID = resolveID(l.targetID);
            if (targetID !== m.id && (chosen.has(targetID) || map.has(targetID) && !map.get(targetID)?.isRetired)) return [{ ...l, targetID }];
            if (l.relation === "uses" || l.relation === "continues") {
              item.missingContext = true;
              item.issue = "Required context was excluded.";
            }
            if (l.origin === "learner" && !draft.materials?.some(x => x.id === targetID))
              throw new DomainError("INVALID_REFERENCE", "Choose a link in this subject.");
            return [];
          });
          if (visibility(item.role) !== "open") item.title = "Protected material";
          map.set(item.id, { id: item.id, kind: "material", subjectID: row.subjectId, isRetired: false, redirectID: null,
            protectedFields: item.protectedFields, fields: jsonObject(asJSON({ ...item, sourceID: source.id, importID: m.priorVersion ? prior?.fields.importID : row.id })) });
        }
      }
      // The revision writer performs the final full validation with the same
      // transaction-scoped index, after every merge, update and contribution.
      const result = await writeRevision(tx, job.userId, subject, stringValue(job.input.operationID), before, [...map.values()], "import", "Imported source", null, evidence);
      await tx.update(imports).set({ status: "saved", draft: draftJSON(prepared), checkpoint: {}, version: currentImport.version + 1, updatedAt: new Date() }).where(eq(imports.id, row.id));
      await tx.update(jobs).set({ checkpoint: {} }).where(eq(jobs.id, job.id));
      await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, job.userId), eq(pendingDecisions.importId, row.id)));
      if (!selected.some(e => ["concept","fact","connection"].includes(e.record.kind))) {
        await invalidate(tx, job.userId, "imports", row.subjectId, currentImport.version + 1);
        return;
      }
      // Recall has its own preparation command and funding decision.
      if (currentImport.checkpoint.objectiveSelection) {
        await enqueueImportObjectives(tx, job.userId, row.subjectId, result.revisionID, selectionSchema.parse(currentImport.checkpoint.objectiveSelection));
      }
      await invalidate(tx, job.userId, "imports", row.subjectId, currentImport.version + 1);
    });
  }

  private async reviewSource(job: ClaimedJob, row: typeof imports.$inferSelect, draft: DraftState, source: SourcePassage[], signal: AbortSignal, checkpoint: JSONObject,
    phase: "source" | "sourceFollowup" | "inferences" | "changedInferences" | "all" = "all", records?: LibraryEntity[]): Promise<DraftState> {
    const onlyInferences = phase === "inferences" || phase === "changedInferences";
    const prefix = onlyInferences ? "inference" : phase === "sourceFollowup" ? "sourceFollowup" : "review";
    // The phase input is already durable on the draft or in its preceding
    // checkpoint. Only write the rows touched by source review a second time.
    const prior = jsonObject(checkpoint[prefix + "Progress"] ?? {});
    const changedEntries = new Set<string>(), changedPassages = new Set<string>();
    const originalCount = draft.entries.length;
    if (prior.delta === true) {
      const patch = state(prior);
      const positions = new Map(draft.entries.map((e, i) => [e.record.id, i]));
      for (const e of patch.entries) {
        const index = positions.get(e.record.id);
        if (index === undefined) draft.entries.push(e); else draft.entries[index] = e;
        changedEntries.add(e.record.id);
      }
      const coverage = new Map(patch.coverage.map(jsonObject).map(c => [stringValue(c.segmentID), c]));
      for (const id of coverage.keys()) changedPassages.add(id);
      draft.coverage = draft.coverage.map(c => coverage.get(stringValue(jsonObject(c).segmentID)) ?? c);
      draft.reviewNotes = patch.reviewNotes;
    } else if (prior.entries) {
      // Older jobs persisted the whole review after each issue.
      draft = state(prior);
      for (const e of draft.entries) changedEntries.add(e.record.id);
      for (const c of draft.coverage) changedPassages.add(stringValue(jsonObject(c).segmentID));
    }
    const completed = new Set(jsonArray(checkpoint[prefix + "Completed"]).filter((s): s is string => typeof s === "string"));
    const signatures = jsonObject(checkpoint[prefix + "Signatures"] ?? {});
    const priorSignatures: JSONObject = phase === "sourceFollowup" ? jsonObject(checkpoint.reviewSignatures ?? {}) : {};
    const saved = records ?? await snapshot(this.db, job.userId, row.subjectId);
    const inferenceSignature = (e: DraftEntry) => inferenceInput(e, draft.entries, saved, draft.existingFactReviews);
    const issueSignature = (issue: SourceReviewIssue) => sourceIssueInput(issue, draft.entries, saved, row.sourceId, draft.existingFactReviews);
    const issues: SourceReviewIssue[] = [];
    let reused = 0;
    if (!onlyInferences) {
      const enqueue = (issue: SourceReviewIssue) => {
        const key = sourceIssueKey(issue);
        if (completed.has(key) || priorSignatures[key]) {
          const previous = signatures[key] ?? priorSignatures[key];
          // Legacy completed checkpoints predate per-issue signatures.
          if (!previous || previous === issueSignature(issue)) { reused++; return; }
          completed.delete(key);
        }
        issues.push(issue);
      };
      const cited = new Set<string>();
      for (const e of draft.entries) {
        if (e.reviewReason && !e.record.fields.concern && e.record.fields.isInferred !== true) enqueue({ id: randomUUID(), entryID: e.record.id, passageID: null, reason: e.reviewReason });
        if (e.record.kind === "fact") for (const raw of jsonArray(e.record.fields.evidence)) {
          const ref = jsonObject(raw);
          if (ref.sourceID === row.sourceId) cited.add(stringValue(ref.segmentID));
        }
      }
      for (const raw of draft.coverage) {
        const c = jsonObject(raw), issue = passageIssue(c, cited.has(stringValue(c.segmentID)));
        if (issue) enqueue(issue);
      }
    }
    const pendingSource = issues.length > 0;
    const inferred = onlyInferences || phase === "all" ? draft.entries.filter(e => e.record.kind === "connection" && e.record.fields.isInferred === true) : [];
    const supportIDs = new Set<JSONValue>(), reviewedLinks = new Set<string>();
    for (const e of inferred) {
      if (phase === "changedInferences" && !e.selected) continue;
      const issue = { id: randomUUID(), entryID: e.record.id, passageID: null, inferred: true, reason: "Independently verify the complete inferred relationship against original source evidence." };
      const key = sourceIssueKey(issue), review = jsonObject(e.record.fields.inferenceReview ?? {});
      // Recheck explicitly asks for a fresh judgment. Save only needs to
      // revisit changed premises, retaining a user's exact prior decision.
      const reusable = phase === "changedInferences" || review.status === "supported" || review.status === "needsReview";
      if (!pendingSource && (onlyInferences || completed.has(key)) && reusable && review.inputSignature === inferenceSignature(e)) {
        if (phase !== "changedInferences" || completed.has(key)) reused++;
        continue;
      }
      completed.delete(key);
      issues.push(issue);
      reviewedLinks.add(e.record.id);
      for (const id of jsonArray(e.record.fields.supportingFactIDs)) supportIDs.add(id);
    }
    recordImportReuse("source_review", reused);
    // Include original passages from saved supporting facts, scoped to this owner
    // and subject. A saved paraphrase alone cannot certify an inference.
    const extraSources = [...new Set(saved.filter(r => supportIDs.has(r.id)).flatMap(r => jsonArray(r.fields.evidence).map(raw => stringValue(jsonObject(raw).sourceID))))].filter(id => id && id !== row.sourceId);
    const originals: ReviewPassage[] = source.map(p => ({ ...p, sourceID: row.sourceId }));
    if (extraSources.length) originals.push(...(await this.db.select().from(passages)
      .where(and(eq(passages.userId, job.userId), eq(passages.subjectId, row.subjectId), inArray(passages.sourceId, extraSources)))
      .orderBy(asc(passages.sourceId), asc(passages.ordinal))).map(p => ({ id: p.id, sourceID: p.sourceId, text: p.text,
        page: p.page, section: p.section, ...(p.reading && { reading: p.reading }) })));
    const positions = new Map(source.map((p, index) => [p.id, index]));
    const firstPassage = new Map<string, number>();
    for (const issue of issues) {
      let first = issue.passageID ? positions.get(issue.passageID) ?? source.length : source.length;
      if (issue.entryID) for (const e of affectedEntries(issue, draft.entries, row.sourceId)) for (const raw of jsonArray(e.record.fields.evidence)) {
        const ref = jsonObject(raw);
        if (ref.sourceID === row.sourceId) first = Math.min(first, positions.get(stringValue(ref.segmentID)) ?? source.length);
      }
      firstPassage.set(issue.id, first);
    }
    // Finish ordinary repairs before verifying any links that rely on them.
    issues.sort((a, b) => Number(!!a.inferred) - Number(!!b.inferred) || firstPassage.get(a.id)! - firstPassage.get(b.id)!);
    const obtain = sourceReviewRunner(this.ai, job, row.sourceId, issues, saved, originals, signal, draft.existingFactReviews,
      phase === "source" ? jsonObject(checkpoint.earlyPassages ?? {}) : {});
    const total = completed.size + issues.length;
    const reviewProgress = () => ({ stage: phase === "changedInferences" ? "preparingCommit" : "reviewing",
      phase, completed: completed.size, total });
    if (issues.length) await this.queue.report(job, reviewProgress());
    const passageMap = new Map(source.map(p => [p.id, p.text]));
    const references = (values: { sourceID: string; segmentID: string; quote: string }[]) => values.map(e => {
      const original = passageMap.get(e.segmentID), quote = readingText(e.quote);
      if (e.sourceID !== row.sourceId || !original || !quote || !readingText(original).includes(quote)) throw new DomainError("INVALID_REVIEW", "Source review returned an invalid quotation.");
      return { ...e, sourceID: row.sourceId };
    });
    const savedByID = new Map(saved.map(r => [r.id, r]));
    const canSelect = (entry: DraftEntry) => {
      const incoming = new Map(draft.entries.map(e => [e.record.id, e]));
      const resolve = (value: JSONValue | undefined): string | null => {
        if (typeof value !== "string") return null;
        const seen = new Set<string>(); let id = value;
        while (!seen.has(id)) {
          seen.add(id); const e = incoming.get(id), record = e?.record ?? savedByID.get(id);
          const next = e?.acceptMerge ? e.mergeTargetID : record?.redirectID;
          if (!next) return record?.kind === "concept" && !record.isRetired ? id : null;
          id = next;
        }
        return null;
      };
      const has = (id: JSONValue | undefined, kind: LibraryEntity["kind"]) => {
        if (typeof id !== "string") return false;
        const e = incoming.get(id), record = e?.record ?? savedByID.get(id);
        return record?.kind === kind && !record.isRetired && !stringValue(record.fields.reviewNote).trim() && (!e || (e.selected && !e.reviewReason && !e.matchingWarning)) && !(draft.existingFactReviews ?? []).some(raw => { const warning = jsonObject(raw); return warning.factID === id && warning.reviewed !== true; });
      };
      const f = entry.record.fields, from = resolve(f.fromConceptID), to = resolve(f.toConceptID);
      if (!from || !to || from === to || !has(from, "concept") || !has(to, "concept") || !has(f.fromConceptID, "concept") || !has(f.toConceptID, "concept") || !jsonArray(f.supportingFactIDs).length || jsonArray(f.supportingFactIDs).some(id => !has(id, "fact"))) return false;
      const explanation = normalizeName(stringValue(f.explanation));
      const duplicate = (r: LibraryEntity) => r.id !== entry.record.id && r.kind === "connection" && r.fields.kind === f.kind && resolve(r.fields.fromConceptID) === from && resolve(r.fields.toConceptID) === to && normalizeName(stringValue(r.fields.explanation)) === explanation;
      return !saved.some(r => !r.isRetired && duplicate(r)) && !draft.entries.some(e => e.selected && duplicate(e.record));
    };
    const recordInference = (target: DraftEntry, supported: boolean, reason: string, evidence: JSONValue) => {
      const review: JSONObject = { status: supported ? "supported" : "needsReview", reason, evidence };
      target.record.fields.inferenceReview = review;
      review.inputSignature = inferenceSignature(target);
      target.reviewReason = target.matchingWarning ?? (supported ? null : reason);
    };
    for (const [index, issue] of issues.entries()) {
      const flagPassage = (reason: string) => {
        if (!issue.passageID) return;
        const coverage = draft.coverage.map(jsonObject).find(c => c.segmentID === issue.passageID);
        if (!coverage) return;
        coverage.disposition = "uncertain";
        coverage.reason = issue.reason = reason;
      };
      const saveProgress = async () => {
        signal.throwIfAborted();
        const key = sourceIssueKey(issue);
        completed.add(key);
        signatures[key] = issueSignature(issue);
        checkpoint[prefix + "Signatures"] = signatures;
        checkpoint[prefix + "Completed"] = [...completed];
        for (const e of affected) changedEntries.add(e.record.id);
        if (issue.passageID) changedPassages.add(issue.passageID);
        checkpoint[prefix + "Progress"] = asJSON({ delta: true,
          entries: draft.entries.filter((e,i) => i >= originalCount || changedEntries.has(e.record.id)),
          coverage: draft.coverage.filter(c => changedPassages.has(stringValue(jsonObject(c).segmentID))),
          reviewNotes: draft.reviewNotes });
        await this.queue.checkpoint(job, checkpoint, reviewProgress());
      };
      signal.throwIfAborted();
      const affected = affectedEntries(issue, draft.entries, row.sourceId);
      let before: DraftState | undefined;
      const citedIDs = new Set(affected.flatMap(e => jsonArray(e.record.fields.evidence).map(raw => stringValue(jsonObject(raw).segmentID)))); if (issue.passageID) citedIDs.add(issue.passageID);
      try {
        const verdict = await obtain(index, draft.entries);
        if (issue.inferred) {
          const target = requireValue(affected[0]);
          const canInclude = target.selected || (job.input.recheck !== true && phase !== "changedInferences" &&
            !target.record.fields.inferenceReview && !target.mergeDecisionLocked && !target.record.protectedFields.length);
          target.selected = false;
          const supported = verdict.disposition === "supported" && !verdict.needsMoreContext;
          recordInference(target, supported, verdict.reason, asJSON(verdict.evidence));
          const eligible = supported && !target.matchingWarning && canSelect(target);
          target.selected = eligible && canInclude;
          if (supported && !eligible) target.reviewReason ??= "Review this connection’s supporting facts and endpoints or keep the existing connection.";
          await saveProgress(); continue;
        }
        if (verdict.needsMoreContext || verdict.disposition === "needsReview") {
          flagPassage(verdict.reason);
          if (verdict.needsMoreContext && !draft.reviewNotes.includes(verdict.reason)) draft.reviewNotes.push(verdict.reason);
          await saveProgress(); continue;
        }
        if (!verdict.evidence.length) throw new DomainError("INVALID_REVIEW", "Source review requires original evidence.");
        const verified = references(verdict.evidence);
        const hasRepairs = Object.values(verdict.repairs).some(fields => Object.values(fields as Record<string, unknown>).some(v => v !== null));
        if (verdict.disposition === "supported" && (hasRepairs || verdict.missingFacts.length)) throw new DomainError("INVALID_REVIEW", "A supported verdict cannot silently repair wording or add facts.");
        const anchors = issue.passageID ? new Set([issue.passageID]) : citedIDs;
        if (issue.passageID && (!verdict.passageAssessment || !verdict.evidence.some(e => e.segmentID === issue.passageID))) throw new DomainError("INVALID_REVIEW", "Assess and cite the actual reviewed passage explicitly.");
        for (const f of verdict.missingFacts) if (!f.evidence.some(e => anchors.has(e.segmentID))) throw new DomainError("INVALID_REVIEW", "A recovered fact must cite the passage or material under review.");
        if (verdict.disposition === "repair") before = structuredClone(draft);
        for (const [id, fields] of Object.entries(verdict.repairs)) {
          const target = requireValue(draft.entries.find(e => e.record.id === id));
          let changed = false;
          for (const [field, raw] of Object.entries(fields as Record<string, unknown>)) if (raw !== null) {
            const values = z.array(z.string()).parse(raw);
            if (verdict.disposition !== "repair" || (field !== "aliases" && values.length !== 1) || target.record.protectedFields.includes(field)) throw new DomainError("INVALID_REVIEW", "Source review attempted an unsupported repair.");
            if (field === "kind" && !(target.record.kind === "fact" ? factKinds : connectionKinds).some(k => k === values[0])) throw new DomainError("INVALID_REVIEW", "Source review returned an invalid relationship or fact kind.");
            if (["fromConceptID", "toConceptID"].includes(field) && !draft.entries.some(e => e.record.id === values[0] && e.record.kind === "concept")) throw new DomainError("INVALID_REVIEW", "A source repair referenced an unknown concept.");
            target.record.fields[field] = field === "aliases" ? values : values[0]!;
            changed = true;
          }
          if (changed) target.record.fields.evidence = [...new Map([...jsonArray(target.record.fields.evidence), ...verified].map(ref => [canonical(ref), ref])).values()];
        }
        for (const f of verdict.missingFacts) {
          if (verdict.disposition !== "repair" || !draft.entries.some(e => e.record.id === f.conceptID && e.record.kind === "concept") || !f.evidence.length) throw new DomainError("INVALID_REVIEW", "A recovered fact requires a source-grounded concept and evidence.");
          const existing = draft.entries.find(e => e.record.kind === "fact" && e.record.fields.statement === f.statement && e.record.fields.conceptID === f.conceptID && e.record.fields.kind === f.kind && e.record.fields.qualifications === f.qualifications);
          const citations = references(f.evidence);
          if (existing) {
            changedEntries.add(existing.record.id);
            existing.record.fields.evidence = [...new Map([...jsonArray(existing.record.fields.evidence), ...citations].map(ref => [canonical(ref), ref])).values()];
          } else {
            // This reviewer verifies attribution only. Newly recovered facts
            // did not receive the extractor's separate suitability decision.
            const concern = "Recovered from the original passage. Check the claim before using it for study.";
            draft.entries.push(entry(row.subjectId, "fact", randomUUID(), { conceptID: f.conceptID, sourceID: row.sourceId,
              statement: f.statement, kind: f.kind, qualifications: f.qualifications, evidence: citations, origin: "source", concern,
              original: { statement: f.statement, kind: f.kind, qualifications: f.qualifications } }, concern));
          }
        }
        if (issue.passageID && verdict.passageAssessment === "substantive" && !draft.entries.some(e => e.record.kind === "fact" && jsonArray(e.record.fields.evidence).some(ref => jsonObject(ref).sourceID === row.sourceId && jsonObject(ref).segmentID === issue.passageID))) throw new DomainError("INVALID_REVIEW", "A substantive passage needs an individual recovered or existing draft fact citing it before coverage can be cleared.");
        // Passage coverage cannot settle a separate entry check. Even a
        // faithful entry may still conflict with a saved claim or identity.
        if (issue.entryID) {
          const target = requireValue(affected[0]);
          if (target.reviewReason === issue.reason) target.reviewReason = target.matchingWarning ?? null;
        }
        if (issue.passageID) {
          const coverage = draft.coverage.map(jsonObject).find(c => c.segmentID === issue.passageID);
          if (coverage?.contentKind === "substantive" && verdict.passageAssessment === "structural") {
            // A second reading cannot silently discard a passage that the
            // original extraction considered teaching material.
            flagPassage("The extraction and review disagree on whether this passage contains study material. Check the original passage.");
          } else if (coverage) {
            coverage.contentKind = verdict.passageAssessment;
            coverage.disposition = verdict.passageAssessment === "structural" ? "excluded" : "extracted";
            coverage.reason = verdict.reason;
            coverage.contextRequest = null;
          }
        }
      } catch (error) {
        if (!(error instanceof DomainError) || !["INVALID_AI_RESPONSE", "INVALID_REVIEW", "INVALID_REVIEW_CONTEXT"].includes(error.code)) throw error;
        if (before) draft = before;
        flagPassage(error.message);
        draft.reviewNotes.push(error.message);
        if (issue.inferred) {
          const target = requireValue(draft.entries.find(e => e.record.id === issue.entryID));
          target.selected = false;
          recordInference(target, false, "This inferred connection could not be verified. Review its original evidence before including it.", []);
        }
      }
      await saveProgress();
    }
    if (onlyInferences || phase === "all") for (const target of draft.entries.filter(e => e.record.kind === "connection" && e.record.fields.isInferred === true)) {
      if (phase === "changedInferences" && (!target.selected || !reviewedLinks.has(target.record.id))) continue;
      const review = jsonObject(target.record.fields.inferenceReview ?? {});
      if (review.status === "supported" && review.inputSignature !== inferenceSignature(target)) {
        target.selected = false; target.reviewReason = "Supporting material changed during source review. Review this inferred connection before including it.";
        target.record.fields.inferenceReview = { ...review, status: "needsReview", reason: target.reviewReason };
      } else if (target.selected && !canSelect(target)) target.selected = false;
    }
    // The first pass has only provisional merge proposals. A later identity
    // check can still keep the endpoints separate.
    excludeUnavailableDependents(draft, saved, phase !== "source");
    return draft;
  }
}
