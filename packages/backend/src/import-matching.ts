import { z } from "zod";
import type { JSONObject, JSONValue, LibraryEntity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonArray, jsonObject, requireValue, stringValue } from "./core.js";
import { ImportCandidates, matchedResultSchema } from "./import-candidates.js";
import { recordImportReuse, withImportBatch } from "./import-work.js";
import type { DraftEntry, DraftState } from "./imports.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { policies } from "./policies.js";
import { asJSON } from "./structured.js";

type Match = z.infer<typeof matchedResultSchema>;
type Phase = "initial" | "verify" | "commit";
// Bump if candidate selection, input projection or merge semantics change.
const policy = hash(["import-matching-v2", policies.import_reconciliationInstructions, policies.merge_instructions]);
export const matchingPolicy = policy;

function reconciliationCoverage(value: Match, conceptIDs: string[]) {
  const received = value.decisions.map(d => d.conceptID), required = new Set(conceptIDs);
  const missing = conceptIDs.filter(id => !received.includes(id)), unexpected = received.filter(id => !required.has(id));
  if (missing.length || unexpected.length || new Set(received).size !== received.length) {
    throw new DomainError("INVALID_RECONCILIATION", `Return exactly one decisions array entry per batch concept, using its record.id as conceptID. Missing IDs: ${missing.join(", ") || "none"}. Unexpected IDs: ${unexpected.join(", ") || "none"}. Remove duplicate decisions; use mergeWithID=null for concepts kept separate.`);
  }
}
function reconciliationReferences(value: Match, batch: DraftEntry[], current: LibraryEntity[], draft: DraftEntry[], singleResponse: boolean) {
  reconciliationCoverage(value, batch.map(e => e.record.id));
  const available = new Set([...current.filter(r => r.kind === "concept" && !r.isRetired).map(r => r.id),
    ...draft.filter(e => e.selected && e.record.kind === "concept" && !e.record.isRetired).map(e => e.record.id)]);
  // Verify the exact pair, not the target's previous alias. Other groups can
  // independently remove or replace that alias during this same pass.
  const proposed = new Map<string, string>();
  for (const d of value.decisions) {
    if (!d.mergeWithID) continue;
    if (d.mergeWithID === d.conceptID || !available.has(d.mergeWithID)) throw new DomainError("INVALID_MERGE", "Choose another live, selected concept or keep this concept separate.");
    if (d.witnesses.length !== 2 || d.witnesses[0]?.ownerID !== d.conceptID || d.witnesses[1]?.ownerID !== d.mergeWithID) {
      throw new DomainError("INVALID_MERGE", "Both proposed identities require direct source evidence. Otherwise keep them separate.");
    }
    if (!d.reviewReason && !batch.find(e => e.record.id === d.conceptID)?.mergeDecisionLocked) proposed.set(d.conceptID, d.mergeWithID);
  }
  // Only a single answer can be corrected by the same provider request.
  // Settle cycles across independent answers in resolveMerges.
  if (!singleResponse) return;
  for (const start of proposed.keys()) {
    const seen = new Set<string>(); let id = start;
    while (proposed.has(id)) {
      if (seen.has(id)) throw new DomainError("INVALID_MERGE", "Choose a single canonical concept. Do not propose circular merges.");
      seen.add(id); id = proposed.get(id)!;
    }
  }
}

function retainFactReviews(draft: DraftState, reviews: Match["factReviews"], current: LibraryEntity[]): boolean {
  let added = false;
  const incoming = new Map(draft.entries.filter(e => e.record.kind === "fact").map(e => [e.record.id, e]));
  const saved = new Map(current.filter(e => e.kind === "fact" && !e.isRetired).map(e => [e.id, e]));
  const prior = (draft.existingFactReviews ??= []).map(jsonObject);
  for (const review of reviews) {
    const entry = incoming.get(review.factID);
    if (entry) {
      if (!entry.matchingWarning) {
        entry.matchingWarning = review.reason;
        entry.reviewReason = [...new Set([entry.reviewReason, review.reason].filter(Boolean))].join("\n");
        entry.selected = false;
        added = true;
      }
      continue;
    }
    const fact = saved.get(review.factID);
    if (!fact) continue;
    const existing = prior.find(r => r.factID === review.factID);
    const signature = hash([fact, review.reason.trim()]);
    if (existing && (existing.signature === signature || (!existing.signature && existing.reason === review.reason))) continue;
    if (existing && existing.reviewed !== true) {
      if (!stringValue(existing.reason).split("\n").includes(review.reason)) existing.reason = [existing.reason,review.reason].join("\n");
      continue;
    }
    const warning = { factID: review.factID, reason: review.reason, signature, reviewed: false };
    if (existing) Object.assign(existing, warning);
    else { draft.existingFactReviews.push(warning); prior.push(warning); }
    added = true;
  }
  return added;
}
function isKnowledge(e: LibraryEntity) {
  return !e.isRetired && (e.kind === "concept" || e.kind === "fact" || e.kind === "connection");
}

/** Source changes, warnings, exclusions, merge targets and locks affect
 * identity. Topic placements and a pending display suggestion do not. */
function decisionInput(e: DraftEntry) {
  const { resolutionSuggestion: _suggestion, inferenceReview: _check, directionReview: _directionProof, ...fields } = e.record.fields;
  const applied = _suggestion && jsonObject(_suggestion).status === "applied" ? _suggestion : null;
  return { id: e.record.id, kind: e.record.kind, fields, applied, protectedFields: e.record.protectedFields,
    selected: e.selected, review: e.reviewReason, merge: e.mergeTargetID, accepted: e.acceptMerge, locked: !!e.mergeDecisionLocked };
}
const warningInput = (warning: JSONObject) => [warning.factID ?? null, warning.reason ?? null, warning.signature ?? null];
function draftDigest(draft: DraftState) {
  return hash({ entries: draft.entries.filter(e => isKnowledge(e.record) && e.record.fields.isInferred !== true).map(decisionInput),
    warnings: (draft.existingFactReviews ?? []).map(jsonObject).map(warningInput) });
}
type Context = { job: ClaimedJob; queue: JobQueue; ai: AIService; draft: DraftState; current: LibraryEntity[];
  checkpoint: JSONObject; signal: AbortSignal; revisionID: string };
const signatureMap = (value: JSONValue | undefined) => jsonObject(value ?? {});

/** Hash each record just once. A decision covers the concept's own evidence,
 * incoming and saved neighbors, selected target and any context expanded by
 * the verifier. Rebuilding the shortlist also detects newly possible matches. */
function fingerprints(current: LibraryEntity[], draft: DraftState, candidates: ImportCandidates, dependencies: JSONObject) {
  const byID = new Map<string, string>(), related = new Map<string, Set<string>>();
  function relate(a: string, b: string) {
    if (!a || !b || a === b) return;
    const ids = related.get(a) ?? new Set<string>();
    ids.add(b); related.set(a, ids);
  }
  function add(record: LibraryEntity, data: unknown) {
    if (!isKnowledge(record)) return;
    const { id, fields } = record;
    byID.set(id, hash(data));
    if (record.kind === "fact") relate(stringValue(fields.conceptID), id);
    if (record.kind === "connection") {
      for (const endpoint of [fields.fromConceptID, fields.toConceptID].map(stringValue)) {
        relate(endpoint, id);
        for (const fact of jsonArray(fields.supportingFactIDs)) relate(endpoint, stringValue(fact));
      }
    }
  }
  for (const r of current) add(r, r);
  for (const e of draft.entries) {
    if (e.record.fields.isInferred === true) continue;
    add(e.record, isKnowledge(e.record) ? decisionInput(e) : null);
    if (e.acceptMerge && e.mergeTargetID) { relate(e.mergeTargetID, e.record.id); relate(e.record.id, e.mergeTargetID); }
  }
  const warnings = new Map(jsonArray(draft.existingFactReviews).map(jsonObject).map(r => [stringValue(r.factID), hash(warningInput(r))]));
  const members = new Map<string,string>();
  const fingerprint = (id: string) => {
    let value = members.get(id);
    if (!value) {
      const links = [...(related.get(id) ?? [])].sort().map(key => [key, byID.get(key) ?? null, warnings.get(key) ?? null]);
      value = hash([byID.get(id) ?? null, candidates.savedTopicPath(id), links]); members.set(id, value);
    }
    return value;
  };
  const inputs: JSONObject = {};
  for (const e of draft.entries) {
    if (e.record.kind !== "concept" || !e.selected) continue;
    const id = e.record.id;
    const ids = new Set([id, ...candidates.candidatesFor(id), ...jsonArray(dependencies[id]).map(stringValue)]);
    if (e.mergeTargetID) ids.add(e.mergeTargetID);
    inputs[id] = hash([...ids].sort().map(key => [key, fingerprint(key)]));
  }
  return inputs;
}

/** Stored on the private import row, never accepted from a client. */
export function reviewedDecisions(current: LibraryEntity[], draft: DraftState, revisionID: string, checkpoint: JSONObject): JSONObject {
  const dependencies = signatureMap(checkpoint.matchDependencies), proofs = signatureMap(checkpoint.matchProofs);
  const candidates = new ImportCandidates(current, draft.entries, draft.existingFactReviews);
  return { policy, revisionID, digest: draftDigest(draft), dependencies, proofs, directory: candidates.directorySignatures(),
    inputs: fingerprints(current, draft, candidates, dependencies) };
}

/** Use resolved destinations for display and change detection, while keeping
 * the direct (evidence-backed) pair available to the verifier. */
export function effectiveTargets(draft: DraftState) {
  const edges = new Map(draft.entries.filter(e => e.selected && e.record.kind === "concept" && e.acceptMerge && e.mergeTargetID)
    .map(e => [e.record.id, e.mergeTargetID!]));
  const targets = new Map<string, string>();
  for (const id of edges.keys()) {
    let next = id; const path = new Set<string>();
    while (edges.has(next) && !targets.has(next)) {
      if (path.has(next)) throw new DomainError("INVALID_MERGE", "Selected concept merges form a cycle. Keep one of the concepts separate.", 409);
      path.add(next); next = edges.get(next)!;
    }
    for (const key of path) targets.set(key, targets.get(next) ?? next);
  }
  return targets;
}

export function changedDecisions(before: DraftState, after: DraftState) {
  const originals = new Map(before.entries.map(e => [e.record.id, e]));
  const previous = effectiveTargets(before), current = effectiveTargets(after);
  return after.entries.filter(e => {
    const old = originals.get(e.record.id);
    return !old || previous.get(e.record.id) !== current.get(e.record.id) || e.mergeTargetID !== old.mergeTargetID ||
      old.record.fields.fromConceptID !== e.record.fields.fromConceptID || old.record.fields.toConceptID !== e.record.fields.toConceptID ||
      e.acceptMerge !== old.acceptMerge || e.selected !== old.selected ||
      (e.selected && e.reviewReason !== old.reviewReason);
  }).map(e => e.record.id);
}

function keepSeparate(draft: DraftState, entry: DraftEntry, message: string, removeTarget = false) {
  entry.acceptMerge = false;
  if (removeTarget) { entry.mergeTargetID = null; entry.mergeReason = null; }
  if (!draft.reviewNotes.includes(message)) draft.reviewNotes.push(message);
  const changed = draft.changedDecisionIDs ??= [];
  if (!changed.includes(entry.record.id)) changed.push(entry.record.id);
}

/** Settle the graph only once all parallel groups have supplied their direct
 * edges. Never redirect a witness from an old alias to an unverified target. */
export function resolveMerges(draft: DraftState, current: LibraryEntity[]) {
  const live = new Set(current.filter(e => e.kind === "concept" && !e.isRetired).map(e => e.id));
  const entries = new Map(draft.entries.filter(e => e.record.kind === "concept" && e.selected).map(e => [e.record.id, e]));
  const cut = (edges: DraftEntry[], reason: string) => {
    const automatic = edges.find(e => !e.mergeDecisionLocked);
    if (!automatic) throw new DomainError("INVALID_MERGE", "Your merge choices conflict. Keep one concept separate or change the conflicting choice.", 409);
    keepSeparate(draft, automatic, reason);
  };
  const path = (id: string) => {
    const walked = new Map<string, DraftEntry>();
    while (entries.get(id)?.acceptMerge) {
      if (walked.has(id)) {
        const cycle = [...walked.values()].slice([...walked.keys()].indexOf(id));
        cut(cycle, "Some suggested matches formed a loop. The affected concepts were kept separate.");
        break;
      }
      const e = entries.get(id)!;
      if (!e.mergeTargetID || (!entries.has(e.mergeTargetID) && !live.has(e.mergeTargetID))) {
        keepSeparate(draft, e, "A merge target is unavailable. The affected concept was kept separate.", true);
        break;
      }
      walked.set(id, e);
      id = e.mergeTargetID;
    }
    return { end: id, walked };
  };
  for (const id of entries.keys()) path(id);
  for (const e of entries.values()) {
    if (!e.mergeDecisionLocked || e.acceptMerge || !e.mergeTargetID) continue;
    const rejected = path(e.mergeTargetID);
    if (rejected.end === e.record.id) cut([...rejected.walked.values()], "A suggested match conflicted with your decision to keep two concepts separate.");
  }
}

/** A neighbouring group can discover an unsupported fact after a model used
 * its quotation to merge two identities. Apply all warnings before accepting
 * any such merge. Store only owner IDs and hashes of the verified references. */
function verifyWitnesses(current: LibraryEntity[], draft: DraftState, proofs: JSONObject, only?: ReadonlySet<string>) {
  const saved = new Map(current.map(r => [r.id, r]));
  const entries = new Map(draft.entries.map(e => [e.record.id,e]));
  const flagged = new Set((draft.existingFactReviews ?? []).map(jsonObject).filter(r => r.reviewed !== true).map(r => r.factID));
  const available = (raw: JSONValue | undefined, ownerID: string) => {
    if (!raw) return false;
    const proof = jsonObject(raw), id = stringValue(proof.recordID), e = entries.get(id), record = e?.record ?? saved.get(id);
    const owner = entries.get(ownerID), concept = owner?.record ?? saved.get(ownerID);
    if (!concept || concept.isRetired || concept.kind !== "concept" || concept.fields.reviewNote || (owner && (!owner.selected || owner.reviewReason || owner.matchingWarning))) return false;
    return proof.ownerID === ownerID && !!record && !record.isRetired && !record.fields.reviewNote && !flagged.has(id) &&
      (!e || (e.selected && !e.reviewReason && !e.matchingWarning)) && (record.kind === "concept" ? id === ownerID : record.kind === "fact" && record.fields.conceptID === ownerID) &&
      jsonArray(record.fields.evidence).map(jsonObject).some(ref => hash([ref.sourceID ?? null,ref.segmentID ?? null,ref.quote ?? null]) === proof.reference);
  };
  for (const e of entries.values()) {
    if (e.record.kind !== "concept" || !e.selected || !e.acceptMerge || !e.mergeTargetID || e.mergeDecisionLocked) continue;
    if (only && !only.has(e.record.id)) continue;
    const proof = jsonArray(proofs[e.record.id]);
    if (!available(proof[0], e.record.id) || !available(proof[1], e.mergeTargetID)) {
      keepSeparate(draft, e, "Evidence for a suggested match changed. The affected concept was kept separate.", true);
    }
  }
}

function rememberContext(dependencies: JSONObject, batch: DraftEntry[], ids: string[]) {
  if (!ids.length) return;
  for (const e of batch) dependencies[e.record.id] = [...new Set([...jsonArray(dependencies[e.record.id]).map(stringValue), ...ids])].sort();
}

type Cached = { value: Match; dependencies: string[] };
const cachedResult = z.strictObject({ value: matchedResultSchema, dependencies: z.array(z.string()) });
const step = (phase: Phase) => phase === "commit" ? "preparingCommit" : "reconciling";

/** Collect proposals against one immutable view. Parallel model requests never
 * mutate aliases. Validate again against earlier decisions in source order. */
export async function matchImport(ctx: Context, phase: Phase, options: { previous?: JSONObject; offset?: number; original?: DraftState } = {}) {
  const { draft, current, job, ai, queue, checkpoint, signal, revisionID } = ctx;
  // A locked identity still needs contradiction checking when its facts change.
  const all = draft.entries.filter(e => e.record.kind === "concept" && (phase === "initial" || e.selected));
  const previous = options.previous ?? {};
  const unchanged = phase === "commit" && previous.policy === policy && previous.revisionID === revisionID && previous.digest === draftDigest(draft);
  const dependencies = structuredClone(signatureMap(checkpoint.matchDependencies ?? previous.dependencies));
  const proofs = structuredClone(signatureMap(checkpoint.matchProofs ?? previous.proofs));
  checkpoint.matchDependencies = dependencies;
  checkpoint.matchProofs = proofs;
  const output = { connections: [] as Match["connections"], addedWarnings: false };
  if (!all.length || unchanged) {
    if (unchanged) verifyWitnesses(current, draft, proofs);
    recordImportReuse("reconciliation", all.length);
    return output;
  }
  const index = new ImportCandidates(current, draft.entries, draft.existingFactReviews);
  const offset = options.offset ?? 0;
  let targets = all.slice(offset);
  if (phase === "commit" && offset) {
    // The old commit offset counted unlocked concepts only. Keep completed
    // negative decisions and obtain witnesses for any legacy positive pairs.
    const finished = new Set(all.filter(e => !e.mergeDecisionLocked).slice(0, offset).map(e => e.record.id));
    targets = all.filter(e => !finished.has(e.record.id) || e.acceptMerge);
  }
  if (phase === "verify") {
    // Review any collision or changed premise independently before showing it.
    const before = options.original && fingerprints(current, options.original, new ImportCandidates(current, options.original.entries, options.original.existingFactReviews), dependencies);
    const after = fingerprints(current, draft, index, dependencies);
    targets = targets.filter(e => e.mergeTargetID || e.reviewReason || index.needsIdentityReview(e.record.id) || before?.[e.record.id] !== after[e.record.id]);
  } else if (phase === "commit" && previous.policy === policy) {
    const prior = signatureMap(previous.inputs), now = fingerprints(current, draft, index, dependencies);
    const added = new Set(targets.filter(e => prior[e.record.id] !== now[e.record.id]).map(e => e.record.id));
    const oldDirectory = signatureMap(previous.directory), directory = index.directorySignatures();
    const changed = Object.keys(directory).filter(id => directory[id] !== oldDirectory[id]);
    // A new name may be a synonym with no words in common. Search just
    // changed directory rows before reusing otherwise unaffected decisions.
    const focus = targets.filter(e => !added.has(e.record.id));
    if (focus.length && changed.length) {
      const signature = hash([policy, revisionID, draftDigest(draft), changed, focus.map(e => e.record.id)]);
      const cached = signatureMap(checkpoint.directoryScan);
      const candidates = signature === cached.signature ? signatureMap(cached.results)
        : Object.fromEntries(await index.scanChanges(ai, job, focus, changed, signal));
      checkpoint.directoryScan = { signature, results: candidates };
      for (const e of focus) {
        const extra = jsonArray(candidates[e.record.id]).map(stringValue);
        if (extra.length) { added.add(e.record.id); rememberContext(dependencies, [e], extra); }
      }
    }
    targets = targets.filter(e => added.has(e.record.id));
  }
  recordImportReuse("reconciliation", all.length - targets.length);
  if (!targets.length) {
    if (phase !== "initial") verifyWitnesses(current, draft, proofs);
    return output;
  }
  const context = hash([policy, phase, revisionID, draftDigest(draft), targets.map(e => e.record.id)]);
  const prior = signatureMap(checkpoint.matchWork);
  const answers: JSONObject = prior.context === context ? signatureMap(prior.answers) : {};
  const split = prior.context === context ? signatureMap(prior.split) : {};
  checkpoint.matchWork = { context, answers, split };
  const batches: { entries: DraftEntry[]; key: string; result?: Cached }[] = [];
  let completed = 0;
  // Keep the accepted siblings at their original checkpoint keys. Only
  // subdivide the failed comparison on a subsequent retry. Validation and
  // the existing per-request attempt limit still apply to every subgroup.
  const append = (batch: DraftEntry[], key: string) => {
    if (split[key] && !answers[key] && batch.length > 1) {
      const mid = Math.ceil(batch.length / 2);
      append(batch.slice(0,mid), key + "a");
      append(batch.slice(mid), key + "b");
      return;
    }
    const cached = cachedResult.safeParse(answers[key]);
    if (cached.success) {
      reconciliationReferences(cached.data.value, batch, current, draft.entries, false);
      completed += batch.length;
      recordImportReuse("reconciliation", batch.length);
      batches.push({ entries: batch, key, result: cached.data });
    } else {
      batches.push({ entries: batch, key });
    }
  };
  for (let i=0; i<targets.length; i+=25) append(targets.slice(i,i+25), String(i/25));
  let cursor = 0, failed: unknown;
  const progress = () => ({ stage: step(phase), phase, completed, total: targets.length });
  const stopping = new AbortController(), combined = AbortSignal.any([signal, stopping.signal]);
  let writes = Promise.resolve();
  await queue.report(job, progress());
  const worker = async () => {
    while (!failed && cursor < batches.length) {
      const i = cursor++, group = batches[i]!;
      if (group.result) continue;
      const { entries: batch, key } = group;
      try {
        combined.throwIfAborted();
        const validate = (v: Match, subset = batch, singleResponse = false) => reconciliationReferences(v, subset, current, draft.entries, singleResponse);
        const extra = new Set(batch.flatMap(e => jsonArray(dependencies[e.record.id]).map(stringValue)));
        const result = await withImportBatch(i, () => index.resolve(ai, job, batch, combined, phase, validate, extra));
        combined.throwIfAborted();
        validate(result);
        group.result = { value: result, dependencies: [...extra] };
        const write = writes.then(async () => {
          combined.throwIfAborted();
          answers[key] = asJSON(group.result);
          completed += batch.length;
          await queue.checkpoint(job, checkpoint, progress());
        });
        writes = write.catch(() => {});
        await write;
      } catch (error) {
        failed ??= error;
        if (batch.length > 1 && error instanceof DomainError &&
            ["INVALID_AI_RESPONSE","INVALID_RECONCILIATION"].includes(error.code) && !combined.aborted) {
          split[key] = true;
          delete answers[key];
          const write = writes.then(() => queue.checkpoint(job, checkpoint, progress()));
          writes = write.catch(() => {});
          await write.catch(error => { failed = error; });
        }
        if (error instanceof DomainError && ["LEASE_LOST","AI_LIMIT","AI_UNAUTHORIZED","AI_DISCONNECTED","NOT_FOUND"].includes(error.code)) {
          if (!stopping.signal.aborted) { failed = error; stopping.abort(error); }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4,batches.length) }, worker));
  await writes;
  signal.throwIfAborted();
  if (failed) throw failed;
  const targetsChecked = new Set(targets.map(e => e.record.id));
  // Discard suggestions made on stale inputs, including withdrawn proposals.
  draft.updates = draft.updates.filter(raw => !jsonArray(jsonObject(raw).matchingFocus).some(id => targetsChecked.has(stringValue(id))));
  for (const { entries: batch, result: answer } of batches) {
    const { value: result, dependencies: extra } = requireValue(answer);
    rememberContext(dependencies, batch, extra);
    for (const d of result.decisions) {
      const e = requireValue(batch.find(candidate => candidate.record.id === d.conceptID));
      if (!e.mergeDecisionLocked) {
        e.mergeTargetID = d.mergeWithID;
        e.mergeReason = d.mergeWithID ? d.reason : null;
        e.acceptMerge = !!d.mergeWithID && !d.reviewReason;
        if (e.acceptMerge) {
          proofs[d.conceptID] = d.witnesses.map(w => ({ ownerID: w.ownerID, recordID: w.recordID,
            reference: hash([w.reference.sourceID, w.reference.segmentID, w.reference.quote]) }));
        } else delete proofs[d.conceptID];
      }
      // Explicitly re-including an already warned concept is a valid choice.
      // Do not repeatedly exclude it when the same concern remains unresolved.
      if (d.reviewReason && !e.matchingWarning) {
        e.matchingWarning = d.reviewReason;
        e.reviewReason = [...new Set([e.reviewReason, d.reviewReason].filter(Boolean))].join("\n");
        e.selected = false;
        output.addedWarnings = true;
      }
    }
    if (retainFactReviews(draft, result.factReviews, current)) output.addedWarnings = true;
    const matchingFocus = batch.map(e => e.record.id);
    for (const update of result.updates) {
      const signature = updateSignature(update, current, draft);
      if (signature) draft.updates.push({ ...update, matchingFocus, signature });
    }
    if (phase === "initial") output.connections.push(...result.connections);
  }
  verifyWitnesses(current, draft, proofs, phase === "initial" && offset ? targetsChecked : undefined);
  resolveMerges(draft, current);
  // The parallel passage review may checkpoint while these proposals await
  // application. Its write must still contain the accepted matching answers.
  if (phase !== "initial") delete checkpoint.matchWork;
  return output;
}

/** Never apply a proposed rewrite after its reference material changed. */
export function updateSignature(update: JSONObject, current: LibraryEntity[], draft: DraftState): string | null {
  const target = current.find(r => r.id === update.entityID && !r.isRetired);
  if (!target) return null;
  const facts = [];
  for (const id of jsonArray(update.supportingFactIDs)) {
    const entry = draft.entries.find(e => e.record.id === id);
    const fact = entry?.record ?? current.find(r => r.id === id);
    if (!fact || fact.isRetired || fact.kind !== "fact" || fact.fields.reviewNote || (entry && (!entry.selected || entry.reviewReason)) ||
        draft.existingFactReviews?.some(raw => jsonObject(raw).factID === id && jsonObject(raw).reviewed !== true)) return null;
    facts.push(fact);
  }
  return hash([target, facts]);
}
