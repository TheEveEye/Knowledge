import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { JSONObject, JSONValue, LibraryEntity, SourcePassage } from "@knowledge/contracts";
import { AIService } from "./ai.js";
import { asJSON, factKinds, structured } from "./structured.js";
import { canonical, hash, DomainError, jsonArray, jsonObject, normalizeName, requireValue, stringValue } from "./core.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import type { DraftEntry, DraftState } from "./imports.js";
import { hasStructuredReading, readingIndex, readingInstructions, readingText } from "./import-context.js";
import { recordImportRetry, recordImportReuse, withImportBatch } from "./import-work.js";
import { policies } from "./policies.js";

export interface SourceReviewIssue {
  id: string;
  entryID: string | null;
  passageID: string | null;
  reason: string;
  inferred?: boolean;
}
export type ReviewPassage = SourcePassage & { sourceID: string };
const evidence = z.array(z.strictObject({ sourceID: z.string().min(1), segmentID: z.string().min(1), quote: z.string().min(1) }));
const missingFact = z.strictObject({ conceptID: z.string(), statement: z.string().min(1), kind: z.enum(factKinds), qualifications: z.string(), evidence });
const verdictSchema = z.strictObject({
  disposition: z.enum(["supported", "repair", "needsReview"]), reason: z.string().min(1), evidence,
  repairs: z.record(z.string(), z.record(z.string(), z.array(z.string()).nullable())),
  missingFacts: z.array(missingFact), passageAssessment: z.enum(["substantive", "structural"]).nullable(), needsMoreContext: z.boolean(),
});
export type SourceReviewVerdict = z.infer<typeof verdictSchema>;
function unresolved(reason: string, needsMoreContext = false): SourceReviewVerdict {
  return { disposition: "needsReview", reason, evidence: [], repairs: {}, missingFacts: [], passageAssessment: null, needsMoreContext };
}
const refKey = (value: unknown) => { const ref = jsonObject(value); return ref.sourceID + "/" + ref.segmentID; };
function validQuote(value: unknown, originals?: Map<string, string>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = jsonObject(value), quote = readingText(stringValue(ref.quote));
  return !!quote && !!stringValue(ref.sourceID) && !!stringValue(ref.segmentID) &&
    (!originals || readingText(originals.get(refKey(ref)) ?? "").includes(quote));
}
export const sourceIssueKey = (issue: SourceReviewIssue) => issue.inferred ? "inferred:" + issue.entryID : issue.entryID ?? issue.passageID ?? issue.id;
export function affectedEntries(issue: SourceReviewIssue, entries: DraftEntry[], sourceID: string) {
  // An inferred proposal can cite the same passage as an explicit claim. Only
  // its independent inference check may approve or reject the proposal.
  return issue.entryID ? entries.filter(e => e.record.id === issue.entryID)
    : entries.filter(e => e.record.fields.isInferred !== true && jsonArray(e.record.fields.evidence).some(raw => { const ref = jsonObject(raw); return ref.sourceID === sourceID && ref.segmentID === issue.passageID; }));
}

// The verifier's wording and the proposal's own checkbox are not premises.
// Preserve existing signatures for intact reviews, but never reuse a supported
// verdict that lacks a citation for one of its supporting facts.
export function inferenceInput(entry: DraftEntry, entries: DraftEntry[], saved: LibraryEntity[], existingFactReviews?: JSONValue[]) {
  const { inferenceReview, ...fields } = entry.record.fields;
  const review = jsonObject(inferenceReview ?? {}), proof = jsonArray(review.evidence), implicit = jsonArray(fields.evidence);
  const support = new Set(jsonArray(fields.supportingFactIDs));
  const verified = proof.filter(ref => validQuote(ref)), cited = new Set(verified.map(refKey));
  let invalid = !support.size || !cited.size || verified.length !== proof.length || !implicit.length || implicit.some(ref => !validQuote(ref));
  const ids = new Set([fields.fromConceptID, fields.toConceptID, ...support]);
  const context = [];
  for (const id of ids) {
    const incoming = entries.find(e => e.record.id === id);
    const record = incoming?.record ?? saved.find(r => r.id === id);
    const next = incoming?.acceptMerge ? incoming.mergeTargetID : record?.redirectID;
    if (next) ids.add(next);
    if (typeof record?.fields.conceptID === "string") ids.add(record.fields.conceptID);
    if (typeof id === "string" && support.has(id) && !jsonArray(record?.fields.evidence).some(ref => validQuote(ref) && cited.has(refKey(ref)))) invalid = true;
    context.push({ record: record ? reviewRecord(record) : null, retired: record?.isRetired ?? null, redirectID: record?.redirectID ?? null,
      selected: incoming?.selected ?? true, reviewReason: incoming?.reviewReason ?? null, mergeTargetID: next ?? null,
      ...(incoming?.matchingWarning ? { matchingWarning: incoming.matchingWarning } : {}) });
  }
  const warnings = jsonArray(existingFactReviews).map(jsonObject).filter(r => typeof r.factID === "string" && support.has(r.factID) && r.reviewed !== true);
  return hash({ fields, context, ...(warnings.length ? { warnings } : {}),
    ...(review.status === "supported" && invalid ? { invalidCitations: true } : {}) });
}

const inferredInstructions = `
Issues marked inferred are independent verification of proposed connections, not requests to generate relationships.
For those issues, supported means the ORIGINAL supplied passages jointly establish the full relationship:
both endpoint identities, kind, direction, explanation, scope, negation, attribution and qualifications.
Read fromConceptID as the subject. For isA it must be the narrower type, for partOf the component,
and for contributesTo, influences and regulates the acting factor. Reject an inference if the explanation
is accurate but the endpoints reverse its direction.
Reasoning across multiple explicit source claims is allowed; outside knowledge, plausible association alone,
or a causal/transitive leap is not. Derived facts and prior suggestions are proposals, not proof.
Verify supporting facts against their original passages as part of checking the relationship.
Do not strengthen association into causation, reverse direction, or remove uncertainty.
Use needsReview for unsupported, ambiguous or duplicate proposals and explain the specific reason.
Compare existing connections for redundant relationships. For equivalent proposals in this batch, retain one
supported canonical proposal (the lowest UUID) and mark the others needsReview as duplicates; never reject
every member solely because they duplicate one another. Do not repair or generate content for inferred issues:
repairs must be {}, missingFacts [], passageAssessment null. Supported requires exact original evidence.
For each inferred relationship, cite at least one original passage for each supporting fact from that issue.
One passage can support multiple facts. Connections omit repeated citations already on their supporting facts.
Evidence always includes the supplied sourceID and original passage id as segmentID.
For ordinary source issues, evidence must belong to the importSourceID, even when other documents are context.
For a flagged entry, include one of that entry's own original passages when available. Cite additional context as needed.
Only a complete draft record in concepts can be the target of a missing fact or repaired endpoint.
When a conceptDirectory is supplied, each row is [lookup key, name, ...aliases]. These are search clues only.
For each issue put plausible missing lookup keys in expand under that issue ID, or [] if unnecessary.
An expansion requests the complete entries for another reading. Leave those decisions unresolved until then.
Never use lookup keys for concept IDs. Verify identity and meaning from detailed entries and source evidence.
Directory omission does not establish absence. If identity remains unclear, preserve the issue for review.
An entry with a matching warning may be faithful to this note and still conflict with another source or identity.
Assess the note's own claims. Never rewrite a faithful claim to resolve a possible conflict or duplicate.
Only supplied passages can establish support. Request more context if needed; never certify unseen documents.
Evaluate each issue separately; supporting one item does not approve the rest of the batch.`;

function reviewRecord(record: LibraryEntity) {
  // Wording history and previous AI judgments are neither verification evidence
  // nor necessary context. Keep bounded requests focused on the current claims.
  const fields = Object.fromEntries(["name", "aliases", "explanation", "statement", "qualifications", "kind", "conceptID", "fromConceptID", "toConceptID", "supportingFactIDs", "evidence"]
    .filter(field => record.fields[field] !== undefined).map(field => [field, record.fields[field]]));
  const note = stringValue(record.fields.reviewNote);
  if (note.trim()) fields.reviewNote = note;
  return { id: record.id, kind: record.kind, fields };
}

const reviewBudget = 120_000;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const words = (value: string) => normalizeName(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Keep the full claims and citations of every active entry. The directory
// locates other possible subjects without repeating their full explanations.
// Its short keys can request detail, but can never bind a fact or endpoint.
function conceptContext(concepts: LibraryEntity[], required: Set<string>, window: ReviewPassage[], available: number, open: boolean) {
  const detailed: ReturnType<typeof reviewRecord>[] = [], directory: string[][] = [], lookup = new Map<string, string>();
  if (concepts.every(r => required.has(r.id))) {
    return { input: { concepts: asJSON(concepts.map(reviewRecord)) }, complete: new Set(concepts.map(r => r.id)), lookup };
  }
  const supplied = new Set(window.map(p => p.sourceID + "/" + p.id));
  const text = " " + words(window.map(p => p.text).join(" ")) + " ";
  const terms = new Set(text.split(" ").filter(t => t.length > 2));
  const candidates: { record: LibraryEntity; row: string[]; score: number }[] = [];
  let remaining = available - 160; // JSON keys, brackets and separators
  for (const record of concepts) {
    if (required.has(record.id)) {
      const view = reviewRecord(record);
      detailed.push(view);
      remaining -= bytes(view) + 1;
      continue;
    }
    const labels = [stringValue(record.fields.name), ...jsonArray(record.fields.aliases).map(stringValue)].filter(Boolean);
    const normalized = labels.map(words);
    const nearby = jsonArray(record.fields.evidence).some(raw => supplied.has(refKey(raw)));
    const named = normalized.some(name => name && text.includes(" " + name + " "));
    const overlap = normalized.join(" ").split(" ").filter(t => terms.has(t)).length;
    const score = (nearby ? 4 : 0) + (named ? 2 : 0) + Math.min(1, overlap / 4);
    candidates.push({ record, row: ["C" + (candidates.length + 1), ...labels], score });
  }
  // Give local matches the first detailed slots, reserving room for search.
  // Even when the compact directory itself is enormous, the source and all
  // required records remain intact. Never truncate a name, meaning or quote.
  candidates.sort((a, b) => b.score - a.score);
  const reserve = open ? Math.min(Math.max(0, remaining) * 0.4, bytes(candidates.map(c => c.row))) : 0;
  for (const { record, score } of candidates) {
    if (score < 2 && candidates.length > 12) continue;
    const view = reviewRecord(record), cost = bytes(view) + 1;
    if (cost > remaining - reserve) continue;
    detailed.push(view);
    remaining -= cost;
  }
  const complete = new Set(detailed.map(r => r.id));
  if (open) for (const { record, row } of candidates) {
    if (complete.has(record.id)) continue;
    const cost = bytes(row) + 1;
    if (cost > remaining) continue;
    directory.push(row);
    lookup.set(row[0]!, record.id);
    remaining -= cost;
  }
  const partial = complete.size + lookup.size < concepts.length;
  const input = { concepts: asJSON(detailed), ...(directory.length ? { conceptDirectory: directory } : {}),
    ...(partial ? { partialConceptDirectory: true } : {}) };
  return { input, complete, lookup };
}

function reviewScope(issues: SourceReviewIssue[], entries: DraftEntry[], saved: LibraryEntity[], sourceID: string) {
  const incoming = new Map(entries.map(e => [e.record.id, e]));
  const records = new Map([...saved, ...entries.map(e => e.record)].map(r => [r.id, r]));
  const byIssue = new Map(issues.map(issue => [issue.id, affectedEntries(issue, entries, sourceID)]));
  const affected = [...new Map([...byIssue.values()].flat().map(e => [e.record.id, e])).values()];
  const affectedIDs = new Set(affected.map(e => e.record.id));
  const supportingIDs = new Set(affected.flatMap(e => jsonArray(e.record.fields.supportingFactIDs)));
  const facts = [...records.values()].filter(r => r.kind === "fact" && (supportingIDs.has(r.id) || affectedIDs.has(r.id)));
  const endpointIDs = new Set([...affected, ...facts.map(record => ({ record }))].flatMap(e => [e.record.fields.conceptID, e.record.fields.fromConceptID, e.record.fields.toConceptID]).filter((id): id is string => typeof id === "string"));
  // Follow aliases in both directions. A selected connection can still name
  // a draft alias several merges away from the reviewed canonical endpoint.
  const aliases = new Map<string, string[]>(), redirects = new Map<string, string>();
  for (const r of records.values()) if (r.kind === "concept") {
    const e = incoming.get(r.id), next = e?.acceptMerge ? e.mergeTargetID : r.redirectID;
    if (!next) continue;
    redirects.set(r.id, next);
    if (!aliases.has(next)) aliases.set(next, []);
    aliases.get(next)!.push(r.id);
  }
  for (const id of endpointIDs) {
    const next = redirects.get(id);
    if (next) endpointIDs.add(next);
    for (const alias of aliases.get(id) ?? []) endpointIDs.add(alias);
  }
  const includeCatalog = issues.some(i => i.passageID);
  const concepts = [...records.values()].filter(r => r.kind === "concept" && (includeCatalog && incoming.has(r.id) || endpointIDs.has(r.id) || affectedIDs.has(r.id)));
  const related = (id: unknown) => typeof id === "string" && endpointIDs.has(id);
  const existing = [...saved, ...entries.filter(e => e.selected).map(e => e.record)].filter(r => r.kind === "connection" && !r.isRetired &&
    (related(r.fields.fromConceptID) || related(r.fields.toConceptID)) && !affectedIDs.has(r.id));
  const mergeDecisions = [...redirects].filter(([id]) => endpointIDs.has(id)).map(([conceptID, canonicalID]) => ({ conceptID, canonicalID }));
  const anchors = new Set([...affected.map(e => e.record), ...facts].flatMap(r => jsonArray(r.fields.evidence).map(refKey)));
  for (const issue of issues) if (issue.passageID) anchors.add(sourceID + "/" + issue.passageID);
  return { affected, affectedIDs, byIssue, facts, concepts, endpointIDs, existing, anchors, mergeDecisions };
}

// Scope the fingerprint to this issue, independent of temporary batch UUIDs.
// In particular, a recovered fact can introduce a new dependent of a passage
// that was already queued for review.
export function sourceIssueInput(issue: SourceReviewIssue, entries: DraftEntry[], saved: LibraryEntity[], sourceID: string, existingFactReviews?: JSONValue[]) {
  if (issue.inferred) return inferenceInput(requireValue(entries.find(e => e.record.id === issue.entryID)), entries, saved, existingFactReviews);
  const { affected, facts, concepts, existing, mergeDecisions } = reviewScope([issue], entries, saved, sourceID);
  return hash({ sourceID, entryID: issue.entryID, passageID: issue.passageID, reason: issue.reason, affected: affected.map(e => ({
    record: reviewRecord(e.record), protectedFields: e.record.protectedFields, selected: e.selected,
    reviewReason: issue.entryID === e.record.id ? e.reviewReason : null, matchingWarning: e.matchingWarning ?? null })),
    facts: facts.map(reviewRecord), concepts: concepts.map(reviewRecord), existing: existing.map(reviewRecord), mergeDecisions });
}

type ReviewAttempt = { radius: number; results: Map<string, SourceReviewVerdict> };
async function sourceReviewBatch(ai: AIService, job: ClaimedJob, sourceID: string, issues: SourceReviewIssue[], entries: DraftEntry[], saved: LibraryEntity[],
  passages: ReviewPassage[], readings: ReturnType<typeof readingIndex<ReviewPassage>>, signal: AbortSignal, attempt: ReviewAttempt) {
  const { results } = attempt;
  const originals = new Map(passages.map(p => [p.sourceID + "/" + p.id, p.text]));
  if (issues.some(i => i.inferred)) {
    // Implicit citations are inherited from supporting claims. A fresh quote
    // supplied by the verifier cannot make a missing or invalid original valid.
    const records = new Map([...saved, ...entries.map(e => e.record)].map(r => [r.id, r]));
    const exact = (r?: LibraryEntity) => {
      const refs = jsonArray(r?.fields.evidence);
      return refs.length > 0 && refs.every(raw => validQuote(raw, originals));
    };
    for (const issue of issues) if (issue.inferred) {
      const link = records.get(requireValue(issue.entryID)), ids = jsonArray(link?.fields.supportingFactIDs);
      if (!exact(link) || !ids.length || ids.some(id => typeof id !== "string" || records.get(id)?.kind !== "fact" || !exact(records.get(id)))) {
        results.set(issue.id, unresolved("Original evidence for this inferred connection or a supporting fact is missing or does not match the source."));
      }
    }
    issues = issues.filter(i => !results.has(i.id));
    if (!issues.length) return;
  }
  const decisions: Record<string, z.ZodType> = {};
  const { affected, affectedIDs, byIssue, facts, concepts, endpointIDs, existing, anchors, mergeDecisions } = reviewScope(issues, entries, saved, sourceID);
  for (const issue of issues) {
    const editable: Record<string, z.ZodType> = {};
    if (!issue.inferred) for (const e of byIssue.get(issue.id)!) {
      const names = e.record.protectedFields.length ? [] : e.record.kind === "concept" ? ["name", "aliases", "explanation"] : e.record.kind === "fact" ? ["statement", "qualifications", "kind"] : e.record.kind === "connection" ? ["explanation", "kind", "fromConceptID", "toConceptID"] : [];
      editable[e.record.id] = z.strictObject(Object.fromEntries(names.map(name => [name, z.array(z.string()).nullable()])));
    }
    decisions[issue.id] = verdictSchema.extend({
      disposition: issue.inferred ? z.enum(["supported", "needsReview"]) : z.enum(["supported", "repair", "needsReview"]),
      repairs: z.strictObject(editable), missingFacts: issue.inferred ? z.array(missingFact).max(0) : z.array(missingFact),
      passageAssessment: issue.passageID ? z.enum(["substantive", "structural"]).nullable() : z.null(),
    });
  }
  const supportByID = new Map(facts.map(f => [f.id, jsonArray(f.fields.evidence)]));
  const connectionView = (record: LibraryEntity) => {
    const view = reviewRecord(record);
    const repeated = new Set(jsonArray(record.fields.supportingFactIDs).flatMap(id => typeof id === "string" ? supportByID.get(id) ?? [] : []).map(canonical));
    const extra = jsonArray(record.fields.evidence).filter(raw => !repeated.has(canonical(raw)));
    if (extra.length) view.fields.evidence = extra; else delete view.fields.evidence;
    return view;
  };
  const positions = passages.flatMap((p, i) => anchors.has(p.sourceID + "/" + p.id) ? [i] : []);
  const draftConcepts = new Map(entries.filter(e => e.record.kind === "concept" && !e.record.isRetired).map(e => [e.record.id, e.record]));
  const expanded = new Map<string, Set<string>>();
  let lastWindowSize = -1;
  let lastSupplied = new Set<string>();
  for (const radius of [3, 6, 18]) {
    if (radius < attempt.radius) continue;
    signal.throwIfAborted();
    let pending = issues.filter(i => !results.has(i.id));
    if (!pending.length) break;
    const wanted = new Set<number>();
    for (const position of positions) for (let i = Math.max(0, position - radius); i <= Math.min(passages.length - 1, position + radius); i++) {
      if (passages[i]!.sourceID === passages[position]!.sourceID) wanted.add(i);
    }
    if (!positions.length) for (let i = 0; i < Math.min(passages.length, radius * 2 + 1); i++) if (passages[i]!.sourceID === sourceID) wanted.add(i);
    // The full anchored document may already be visible. Never pay to
    // request more context when widening cannot add a single passage.
    if (!wanted.size || wanted.size === lastWindowSize) break;
    attempt.radius = radius;
    lastWindowSize = wanted.size;
    // At most one detail follow-up per window. Only requesting issues repeat,
    // and only the independent reading with full details can bind a target.
    for (const open of [true, false]) {
      if (!pending.length) break;
      signal.throwIfAborted();
      const requested = new Set(pending.flatMap(i => [...(expanded.get(i.id) ?? [])]));
      if (requested.size) {
        // A shared name cannot disambiguate two concepts. Present the other
        // senses with the requested record before deciding where to bind.
        const names = new Set([...requested].map(id => normalizeName(stringValue(draftConcepts.get(id)?.fields.name))).filter(Boolean));
        for (const r of concepts) if (names.has(normalizeName(stringValue(r.fields.name)))) requested.add(r.id);
        const refs = new Set(concepts.filter(r => requested.has(r.id)).flatMap(r => jsonArray(r.fields.evidence).map(refKey)));
        passages.forEach((p, i) => { if (refs.has(p.sourceID + "/" + p.id)) wanted.add(i); });
      }
      const nearby = [...wanted].sort((a, b) => a - b).map(i => passages[i]!);
      const base = { importSourceID: sourceID, issues: asJSON(pending.map(issue => ({ ...issue, dependents: byIssue.get(issue.id)!.map(e => ({
        id: e.record.id, kind: e.record.kind, ...(e.matchingWarning ? { hasMatchingWarning: true } : {}) })) }))),
        facts: asJSON(facts.map(reviewRecord)), connections: asJSON(affected.filter(e => e.record.kind === "connection").map(e => connectionView(e.record))),
        existingConnections: asJSON(existing.map(connectionView)), mergeDecisions,
        protectedEntryIDs: affected.filter(e => e.record.protectedFields.length).map(e => e.record.id), passages: asJSON(nearby), hasEarlierSource: nearby.length < passages.length, hasLaterSource: nearby.length < passages.length, validationFeedback: [] };
      const required = new Set([...affectedIDs, ...endpointIDs, ...requested]);
      const context = conceptContext(concepts, required, nearby, reviewBudget - bytes(base), open);
      const requestInput = { ...base, ...context.input };
      // Optional context cannot displace the issue, witnesses or directory.
      const window = readings.expand(positions.map(i => passages[i]!), nearby, reviewBudget - bytes(requestInput) - 2);
      const supplied = new Set(window.map(p => p.sourceID + "/" + p.id));
      // Linked passages can already fill the next radius. Skip that
      // identical reading, but still try a wider one if it can add context.
      if (open && !requested.size && [...supplied].every(key => lastSupplied.has(key))) break;
      lastSupplied = supplied;
      requestInput.passages = asJSON(window);
      requestInput.hasEarlierSource = requestInput.hasLaterSource = window.length < passages.length;
      if (bytes(requestInput) > reviewBudget) throw new DomainError("INVALID_REVIEW_CONTEXT", "Source review needs a smaller group of entries. Unverified suggestions remain unselected.");
      const decisionSchema = z.strictObject(Object.fromEntries(pending.map(i => [i.id, decisions[i.id]!])));
      const schema = context.lookup.size ? z.strictObject({ decisions: decisionSchema,
        expand: z.strictObject(Object.fromEntries(pending.map(i => [i.id, z.array(z.string()).max(12)]))) }) : z.strictObject({ decisions: decisionSchema });
      const expansion = (value: unknown, issue: SourceReviewIssue) => jsonArray(jsonObject(jsonObject(value).expand ?? {})[issue.id]).map(key => {
        const id = context.lookup.get(stringValue(key));
        if (!id) throw new DomainError("INVALID_REVIEW", "Request only lookup keys in this conceptDirectory, or [] when the details are sufficient.");
        return id;
      });
      const bindable = (id: string) => {
        const refs = jsonArray(draftConcepts.get(id)?.fields.evidence);
        return context.complete.has(id) && refs.length > 0 && refs.every(ref => validQuote(ref, originals));
      };
      if (radius > 3 || !open) recordImportRetry("source_review", "context");
      const structuredReading = window.some(hasStructuredReading);
      const result = await structured(ai, job.userId, requireValue(job.selection), "source_review", policies.review_instructions.replace("\\(ImportSchemas.sourceFidelityPolicy)", policies.import_sourceFidelityPolicy) + inferredInstructions + (structuredReading ? readingInstructions : ""),
        requestInput as JSONObject, schema, signal, true, 3, undefined, value => {
          for (const issue of pending) {
            const verdict = verdictSchema.parse(value.decisions[issue.id]);
            if (expansion(value, issue).length || verdict.needsMoreContext) continue;
            for (const ref of [...verdict.evidence, ...verdict.missingFacts.flatMap(f => f.evidence)]) {
              if ((!issue.inferred && ref.sourceID !== sourceID) || !supplied.has(refKey(ref)) || !validQuote(ref, originals)) throw new DomainError("INVALID_REVIEW", "Cite an exact quotation from the supplied original passages and sourceID.");
            }
            if (verdict.disposition === "needsReview") continue;
            if (!verdict.evidence.length) throw new DomainError("INVALID_REVIEW", "Supported source reviews require exact evidence.");
            if (issue.inferred) {
              const ids = jsonArray(byIssue.get(issue.id)![0]?.record.fields.supportingFactIDs);
              const cited = new Set(verdict.evidence.map(refKey));
              if (!ids.length || ids.some(id => typeof id !== "string" || !supportByID.get(id)?.some(raw => cited.has(refKey(raw))))) throw new DomainError("INVALID_REVIEW", "Cite an original passage for every supporting fact of this inferred connection.");
            }
            if (verdict.disposition === "supported" && (verdict.missingFacts.length || Object.values(verdict.repairs).some(fields => Object.values(fields).some(v => v !== null)))) throw new DomainError("INVALID_REVIEW", "Supported must not repair entries or add facts.");
            if (issue.passageID && (!verdict.passageAssessment || !verdict.evidence.some(ref => ref.sourceID === sourceID && ref.segmentID === issue.passageID))) throw new DomainError("INVALID_REVIEW", "Assess and cite the reviewed passage explicitly.");
            if (issue.passageID && verdict.passageAssessment === "substantive" && !verdict.missingFacts.length && !byIssue.get(issue.id)!.some(e => e.record.kind === "fact")) throw new DomainError("INVALID_REVIEW", "A substantive passage without an existing fact requires a repair with its individual missing claims.");
            if (!issue.inferred) {
              const own = issue.passageID ? new Set([sourceID + "/" + issue.passageID]) : new Set(byIssue.get(issue.id)!.flatMap(e => jsonArray(e.record.fields.evidence).filter(raw => jsonObject(raw).sourceID === sourceID).map(refKey)));
              if (own.size && !verdict.evidence.some(ref => own.has(refKey(ref)))) throw new DomainError("INVALID_REVIEW", "Cite the flagged entry's own original passage for this review.");
              if (verdict.missingFacts.some(f => !f.evidence.some(ref => own.has(refKey(ref))) || !bindable(f.conceptID))) throw new DomainError("INVALID_REVIEW", "Each recovered fact must cite this issue's original material and identify a detailed draft concept. Request directory entries through expand first.");
              for (const repair of Object.values(verdict.repairs)) for (const field of ["fromConceptID", "toConceptID"]) {
                const ids = repair[field];
                if (ids && (ids.length !== 1 || !bindable(ids[0]!))) throw new DomainError("INVALID_REVIEW", "A repaired endpoint requires a detailed draft concept. Request directory entries through expand first.");
              }
            }
          }
        });
      pending = pending.filter(issue => {
        const ids = expansion(result, issue);
        if (ids.length) {
          expanded.set(issue.id, new Set([...(expanded.get(issue.id) ?? []), ...ids]));
          return true;
        }
        const verdict = verdictSchema.parse(result.decisions[issue.id]);
        if (!verdict.needsMoreContext) results.set(issue.id, verdict);
        return false;
      });
    }
  }
}

const groupSize = 4, maxGroups = 4;
type ReviewResult = { input: string; verdict: SourceReviewVerdict | DomainError; peers: SourceReviewIssue[] };

export function passageIssue(coverage: JSONObject, citedByFact: boolean): SourceReviewIssue | undefined {
  // An explicit semantic hold is not a missing quotation. A source fidelity
  // pass cannot resolve it by reasserting what is already visible in print.
  if (coverage.role === "review") return;
  if (coverage.disposition !== "uncertain" && !coverage.contextRequest && (coverage.contentKind !== "substantive" || citedByFact)) return;
  return { id: randomUUID(), entryID: null, passageID: stringValue(coverage.segmentID),
    reason: stringValue(coverage.reason) || "Check that every teachable claim is represented as an individual fact." };
}

/** Unrepresented passages have no draft entries to edit or aliases to
 * resolve. Review them against the extracted concept directory
 * while identity matching runs. Defer applying repairs until source order. */
export async function reviewUncitedPassages(ai: AIService, queue: JobQueue, job: ClaimedJob, draft: DraftState, sourceID: string,
  source: SourcePassage[], current: LibraryEntity[], checkpoint: JSONObject, signal: AbortSignal) {
  const cited = new Set(draft.entries.flatMap(e => jsonArray(e.record.fields.evidence).map(jsonObject))
    .filter(r => r.sourceID === sourceID).map(r => r.segmentID));
  const coverage = new Map(draft.coverage.map(jsonObject).map(c => [c.segmentID, c]));
  const issues = source.flatMap(p => {
    const c = coverage.get(p.id);
    if (!c || cited.has(p.id)) return [];
    const issue = passageIssue(c, false);
    return issue ? [issue] : [];
  });
  if (!issues.length) return;
  const results = jsonObject(checkpoint.earlyPassages ?? {});
  const passages = source.map(p => ({ ...p, sourceID }));
  const obtain = sourceReviewRunner(ai, job, sourceID, issues, current, passages, signal, draft.existingFactReviews, results);
  let accepted = 0;
  for (const [i, issue] of issues.entries()) {
    const input = sourceIssueInput(issue, draft.entries, current, sourceID);
    const key = requireValue(issue.passageID);
    if (jsonObject(results[key] ?? {}).input === input) continue;
    try {
      const verdict = await obtain(i, draft.entries);
      results[key] = { input, verdict: asJSON(verdict) };
    } catch (error) {
      if (!(error instanceof DomainError) || !["INVALID_AI_RESPONSE", "INVALID_REVIEW", "INVALID_REVIEW_CONTEXT"].includes(error.code)) throw error;
      results[key] = { input, verdict: asJSON(unresolved("Check this passage against the original source. Its review could not be verified.", true)) };
    }
    if (++accepted % groupSize === 0 || i === issues.length - 1) {
      signal.throwIfAborted();
      checkpoint.earlyPassages = results;
      await queue.checkpoint(job, checkpoint, { earlyPassageChecks: Object.keys(results).length });
    }
  }
  checkpoint.earlyPassages = results;
}

// Each request may adjudicate up to four nearby issues together. Separate
// requests may read shared facts but cannot edit one another's premises.
// Check even the groups that had to wait so a later result cannot pass a
// pending writer. Recompute the footprint when the next wave begins.
function independentGroups(issues: SourceReviewIssue[], cached: Map<string, ReviewResult>, entries: DraftEntry[], saved: LibraryEntity[], sourceID: string, width = groupSize) {
  const groups: SourceReviewIssue[][] = [], priorWrites = new Set<string>(), priorUses = new Set<string>();
  for (let offset = 0; offset < issues.length; offset += width) {
    const batch = issues.slice(offset, offset + width);
    const scope = reviewScope(batch, entries, saved, sourceID);
    const reads = [...scope.concepts, ...scope.facts, ...scope.existing].map(r => r.id);
    const writes = [...scope.affectedIDs];
    // Selecting a verified proposal changes the duplicate candidates of
    // other proposals touching the same endpoint, including merged aliases.
    if (batch[0]?.inferred) for (const id of scope.endpointIDs) writes.push("connections/" + id);
    else for (const key of scope.anchors) writes.push("anchor/" + key);
    const pending = batch.filter(i => !cached.has(i.id));
    if (pending.length && !reads.some(key => priorWrites.has(key)) && !writes.some(key => priorUses.has(key))) groups.push(pending);
    for (const key of reads) priorUses.add(key);
    for (const key of writes) { priorUses.add(key); priorWrites.add(key); }
  }
  return groups;
}

// No shared draft is mutated until the in-flight requests have settled.
// The caller consumes one verdict at a time in source order, preserving its
// existing lease-fenced checkpoint and rollback boundary.
export function sourceReviewRunner(ai: AIService, job: ClaimedJob, sourceID: string, issues: SourceReviewIssue[], saved: LibraryEntity[], passages: ReviewPassage[], signal: AbortSignal, existingFactReviews?: JSONValue[], prior: JSONObject = {}) {
  const cached = new Map<string, ReviewResult>();
  const readings = readingIndex(passages);
  const early = new Set<string>();
  for (const issue of issues) if (issue.passageID && prior[issue.passageID]) {
    const entry = jsonObject(prior[issue.passageID]), parsed = verdictSchema.safeParse(entry.verdict);
    if (parsed.success && typeof entry.input === "string") {
      cached.set(issue.id, { input: entry.input, verdict: parsed.data, peers: [issue] });
      early.add(issue.id);
    }
  }
  const retryAt = new Map<string, number>();
  const stopper = new AbortController(), combined = AbortSignal.any([signal, stopper.signal]);
  let batchIndex = 0;
  return async (index: number, entries: DraftEntry[]): Promise<SourceReviewVerdict> => {
    signal.throwIfAborted();
    const issue = issues[index]!;
    const fingerprint = (item: SourceReviewIssue, peers: SourceReviewIssue[]) => {
      const input = sourceIssueInput(item, entries, saved, sourceID, existingFactReviews);
      // An entry checked alongside a passage can also request one of the
      // passage's directory candidates for a repair. Invalidate that answer
      // if an earlier decision in the group changes the candidate.
      if (item.entryID && !item.inferred && peers.some(p => p.passageID)) {
        return hash({ input, catalog: entries.filter(e => e.record.kind === "concept").map(e => reviewRecord(e.record)) });
      }
      if (!item.inferred) return input;
      // The model compared proposals in a joint request to one another.
      // Other selected proposals are separate inputs to its duplicate check.
      const { existing, mergeDecisions } = reviewScope([item], entries, saved, sourceID);
      return hash({ input, mergeDecisions, existing: existing.filter(r => !peers.some(p => p.entryID === r.id)).map(reviewRecord) });
    };
    const queued = cached.get(issue.id);
    if (!queued || queued.input !== fingerprint(issue, queued.peers)) {
      combined.throwIfAborted();
      cached.delete(issue.id);
      early.delete(issue.id);
      const window = issues.slice(index, index + groupSize * maxGroups).filter(i => !!i.inferred === !!issue.inferred);
      const boundary = window.findIndex(i => retryAt.has(i.id));
      const groups = boundary === 0 ? [[issue]] : independentGroups(boundary < 0 ? window : window.slice(0, boundary), cached, entries, saved, sourceID);
      const run = async (group: SourceReviewIssue[], radius = 3): Promise<void> => {
        combined.throwIfAborted();
        const attempt: ReviewAttempt = { radius, results: new Map() };
        let failure: DomainError | undefined;
        try {
          await withImportBatch(batchIndex++, () => sourceReviewBatch(ai, job, sourceID, group, entries, saved, passages, readings, combined, attempt));
        } catch (error) {
          if (error instanceof DomainError && ["INVALID_AI_RESPONSE", "INVALID_REVIEW", "INVALID_REVIEW_CONTEXT"].includes(error.code)) failure = error;
          else stopper.abort(error);
        }
        const outstanding: SourceReviewIssue[] = [];
        for (const item of group) {
          const verdict = attempt.results.get(item.id);
          if (verdict) cached.set(item.id, { input: fingerprint(item, group), verdict, peers: group });
          else outstanding.push(item);
        }
        if (combined.aborted) return;
        if (failure && group.length > 1 && (failure.code === "INVALID_REVIEW_CONTEXT" || outstanding.length > 1)) {
          // Bisect oversized requests locally. After the structured retries
          // fail, isolate each unresolved issue once, at the required radius.
          const width = failure.code === "INVALID_REVIEW_CONTEXT" && outstanding.length === group.length ? Math.ceil(group.length / 2) : 1;
          // A split loses the joint view of overlapping edits or duplicates.
          // Defer those checks until the prior decisions have been applied.
          for (const child of independentGroups(group, cached, entries, saved, sourceID, width)) await run(child, attempt.radius);
          for (const item of outstanding) if (!cached.has(item.id) && !retryAt.has(item.id)) retryAt.set(item.id, attempt.radius);
          return;
        }
        const verdict = failure ?? unresolved("Source review still needs broader context. Review the entry against the original source.", true);
        for (const item of outstanding) cached.set(item.id, { input: fingerprint(item, group), verdict, peers: group });
      };
      await Promise.allSettled(groups.map(group => run(group, retryAt.get(issue.id)).catch(error => stopper.abort(error))));
      // Stop immediately on cancellation. If a later request failed, the
      // already accepted prefix can still checkpoint before surfacing it.
      signal.throwIfAborted();
      if (!cached.has(issue.id)) combined.throwIfAborted();
    }
    const { verdict } = requireValue(cached.get(issue.id));
    if (early.has(issue.id)) recordImportReuse("source_review");
    cached.delete(issue.id);
    retryAt.delete(issue.id);
    if (verdict instanceof DomainError) throw verdict;
    return verdict;
  };
}
