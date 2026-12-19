import { z } from "zod";
import type { JSONObject, JSONValue, LibraryEntity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonArray, jsonObject, normalizeName, requireValue, stringValue } from "./core.js";
import type { DraftEntry } from "./imports.js";
import type { ClaimedJob } from "./jobs.js";
import { policies } from "./policies.js";
import { connectionKinds, factKinds, proposalSchema, reconciliationSchema, structured } from "./structured.js";

// The provider sees only Q IDs. The private checkpoint keeps the originals
// so later repairs can invalidate exactly those premises used for a merge.
const witnessSchema = z.strictObject({
  ownerID: z.string().min(1), recordID: z.string().min(1),
  reference: z.strictObject({ sourceID: z.string().min(1), segmentID: z.string().min(1), quote: z.string().min(1) }),
});
export const matchedResultSchema = reconciliationSchema.extend({
  decisions: z.array(reconciliationSchema.shape.decisions.element.extend({ witnesses: z.array(witnessSchema).max(2) })),
});
type Result = z.infer<typeof matchedResultSchema>;
type Witness = z.infer<typeof witnessSchema>;
type Phase = "initial" | "verify" | "commit";
type Vector = Map<string, number>;
type Concept = {
  record: LibraryEntity;
  labels: string[];
  topics: string[];
  facts: LibraryEntity[];
  neighbors: Set<string>;
  aliases: Set<string>;
};
type Ranking = { candidates: string[]; more: string[]; verify: boolean };
type DirectoryRow = [string, string[], string];
type Context = {
  input: JSONObject;
  detailed: Set<string>;
  supplied: Set<string>;
  support: Map<string, Map<string, Witness[]>>;
  directory: DirectoryRow[];
  additional: Set<string>;
};
const decision = z.strictObject({
  mergeWithID: z.string().nullable(), reason: z.string(),
  reviewReason: z.preprocess(v => typeof v === "string" ? v.trim() || null : v ?? null, z.string().nullable()),
  mergeEvidence: z.array(z.string()).max(2),
});
function responseSchema(ids: string[], initial: boolean) {
  return reconciliationSchema.extend({
    decisions: z.strictObject(Object.fromEntries(ids.map(id => [id, decision]))),
    expand: z.array(z.string()).max(20),
    connections: initial ? reconciliationSchema.shape.connections : z.null(),
    updates: z.array(proposalSchema.extend({ field: z.enum(["name", "explanation", "statement", "qualifications", "kind"]),
      supportingFactIDs: z.array(z.string()).min(1) })),
  });
}
type Response = z.infer<ReturnType<typeof responseSchema>>;
const invalid = (message: string): never => { throw new DomainError("INVALID_RECONCILIATION", message); };
const normalizedLabel = (label: string) => normalizeName(label).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const unique = <T>(items: T[]) => [...new Map(items.map(item => [hash(item), item])).values()];
const contextBudget = 240_000;

function policy(phase: Phase) {
  const instructions = policies.import_reconciliationInstructions.replace("concept UUID key", "concept ID key");
  return (phase === "initial" ? instructions : instructions.replace(/Suggest useful connections,[\s\S]*?(?=Optional updates)/,
    "Check the identity decisions independently against the evidence. Return connections=null.\n")) + `
Use ONLY the short IDs supplied here. focus maps every required concept key to search suggestions,
not an exhaustive or authoritative list. Compare across focus entries as well. C = concept, F = fact,
L = connection. Entries with selected are draft entries, others are saved. Respect locked merges,
keepSeparate, protected fields, and exclusions. Never target a deselected concept. Favor compatible
saved identities over incoming aliases. Existing proposals are hypotheses, not evidence.
For a focus entry with mergeDecisionLocked, check claims and warnings as usual but return
mergeWithID=null and mergeEvidence=[]. Its existing user choice will be preserved separately.
Directory rows [ID, names, partial meaning] are search clues ONLY. Scan them for missed paraphrases,
different terminology, potential conflicts${phase === "initial" ? ", or specific fact-supported connections" : ""}.
When expansion is open, put plausible missing directory IDs in expand (otherwise []). A shared topic
alone does not require expansion. Decide only from detailed entries. Use expand with a null
reviewReason for missing context. Concrete source warnings are retained across expansions.
When closed and still uncertain, preserve separate entries and give the specific reviewReason.
quotes maps Q IDs to [source number, passage number, exact quotation]. For a merge cite mergeEvidence
as [one Q ID supporting this concept's meaning, one supporting the target's]. Use only Q IDs
listed under the respective concept in mergeEvidenceOptions. Absence means no eligible quotation.
Each must come from that concept or its selected fact. Never use an entry or owner with a reviewReason,
or a fact you flag in factReviews. Name-only quotations, topic placement, suggestions and inferred
links cannot establish meaning. When either side lacks support, keep separate with mergeEvidence=[].
Even an ambiguous proposed merge requires both quotations. Explain the
common meaning and check for different senses, attribution, scope, negation, and qualifications.
Check for contradictions across the supplied facts independently of whether a merge is appropriate.
Propose updates only to detailed saved entries with supporting facts. Use names in prose, not IDs.
For kind updates use ${factKinds.join(", ")} for facts or ${connectionKinds.join(", ")} for connections.
validationIssues describe response errors, never evidence of a source problem.`;
}
const byID = (a: LibraryEntity, b: LibraryEntity) => a.id.localeCompare(b.id);
const strings = (value: JSONValue | undefined) => jsonArray(value).filter((v): v is string => typeof v === "string");
const wordsToSkip = new Set("the and that for from are with this which their into these they have has during such about also".split(" "));
function addTerms(vector: Vector, value: JSONValue | undefined, weight: number) {
  const terms = normalizeName(stringValue(value)).match(/[\p{L}\p{N}]+/gu) ?? [];
  let previous = "";
  for (const word of terms) {
    if (wordsToSkip.has(word)) continue;
    vector.set(word, Math.max(weight, vector.get(word) ?? 0));
    if (previous) {
      const pair = previous + " " + word;
      vector.set(pair, Math.max(weight, vector.get(pair) ?? 0));
    }
    previous = word;
  }
}

// Sparse cosine similarity. Build the postings once per immutable subject
// snapshot. Repetition in a long source or quotation cannot boost its weight.
class TermIndex {
  private readonly vectors = new Map<string, Vector>();
  private readonly postings = new Map<string, Vector>();
  add(id: string, vector: Vector) {
    this.vectors.set(id, vector);
    for (const [term, weight] of vector) {
      const posting = this.postings.get(term) ?? new Map<string, number>();
      posting.set(id, weight);
      this.postings.set(term, posting);
    }
  }
  normalize() {
    for (const [id, vector] of this.vectors) {
      let sum = 0;
      for (const [term, weight] of vector) {
        const score = weight * (1 + Math.log((1 + this.vectors.size) / (1 + this.postings.get(term)!.size)));
        vector.set(term, score);
        sum += score * score;
      }
      const norm = Math.sqrt(sum);
      for (const [term, weight] of vector) {
        vector.set(term, weight / norm);
        this.postings.get(term)!.set(id, weight / norm);
      }
    }
  }
  scores(id: string) {
    const scores = new Map<string, number>();
    for (const [term, weight] of this.vectors.get(id) ?? []) {
      for (const [other, score] of this.postings.get(term)!) {
        if (other !== id) scores.set(other, (scores.get(other) ?? 0) + score * weight);
      }
    }
    return scores;
  }
}
const ranked = (scores: Map<string, number>, threshold: number) => [...scores]
  .filter(([, score]) => score >= threshold)
  .sort(([a, x], [b, y]) => y - x || a.localeCompare(b));

function labels(fields: JSONObject) {
  const names = [stringValue(fields.name), ...strings(fields.aliases)];
  // A merged concept can retain another source's name only in its wording.
  for (const raw of jsonArray(fields.wordings)) {
    const wording = jsonObject(raw);
    for (const v of [wording.original, wording.edited]) if (v) {
      const version = jsonObject(v);
      names.push(stringValue(version.name), ...strings(version.aliases));
    }
  }
  const note = jsonObject(fields.resolutionSuggestion ?? {});
  if (note.status === "applied") names.push(stringValue(note.previousName));
  return [...new Set(names.filter(Boolean))];
}

// Short forms are lookup cues only. Keep the original label too, including
// mathematical notation and punctuation that may change the meaning.
function nameKeys(names: string[]) {
  const keys = new Set<string>();
  for (const name of names) {
    keys.add(normalizeName(name));
    keys.add(normalizedLabel(name));
    const words = normalizedLabel(name).split(" ").filter(word => !wordsToSkip.has(word));
    if (words.length >= 2 && words.length <= 8) keys.add(words.map(word => word[0]).join(""));
  }
  keys.delete("");
  return keys;
}

export class ImportCandidates {
  private readonly records = new Map<string, LibraryEntity>();
  private readonly draft = new Map<string, DraftEntry>();
  private readonly concepts = new Map<string, Concept>();
  private readonly connections: LibraryEntity[] = [];
  private readonly names = new Map<string, Set<string>>();
  private readonly meanings = new TermIndex();
  private readonly claims = new TermIndex();
  private readonly ranking = new Map<string, Ranking>();
  private readonly local = new Map<string, string>();
  private readonly real = new Map<string, string>();
  private readonly warnings = new Map<string, Set<string>>();
  private readonly subjectID: string | undefined;

  constructor(current: LibraryEntity[], draft: DraftEntry[], existingWarnings: JSONValue[] = []) {
    this.subjectID = draft[0]?.record.subjectID ?? current[0]?.subjectID;
    for (const e of draft) this.draft.set(e.record.id, e);
    const counters = { concept: 0, fact: 0, connection: 0 };
    const records = [...current, ...draft.map(e => e.record)].sort(byID);
    for (const record of records) {
      const { id, kind } = record;
      if (record.subjectID !== this.subjectID || this.records.has(id)) throw new DomainError("INVALID_LIBRARY", "Matching requires one subject with distinct entry IDs.");
      this.records.set(id, record);
      if (record.isRetired || !(kind === "concept" || kind === "fact" || kind === "connection")) continue;
      if (kind === "connection" && record.fields.isInferred && this.draft.has(id)) continue;
      const key = ({ concept: "C", fact: "F", connection: "L" })[kind] + (++counters[kind]);
      this.local.set(id, key);
      this.real.set(key, id);
      if (kind === "concept") {
        const names = labels(record.fields);
        this.concepts.set(id, { record, labels: names, topics: [], facts: [], neighbors: new Set(), aliases: new Set() });
        for (const name of nameKeys(names)) {
          const ids = this.names.get(name) ?? new Set<string>();
          ids.add(id);
          this.names.set(name, ids);
        }
      }
    }
    for (const raw of existingWarnings) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.reviewed === true) continue;
      const id = this.active(raw.factID);
      if (this.records.get(id)?.kind !== "fact" || this.draft.has(id)) continue;
      const notes = this.warnings.get(id) ?? new Set<string>();
      notes.add(stringValue(raw.reason).trim() || "This saved fact still needs review.");
      this.warnings.set(id, notes);
    }
    for (const record of records) {
      if (record.isRetired) continue;
      const { id, kind, fields } = record;
      const concept = this.concepts.get(this.active(fields.conceptID));
      // Draft organization and inference review happen after identity matching.
      // Their results cannot become new premises for the same draft's save.
      if (kind === "placement" && concept && !this.draft.has(id)) {
        let topic = this.records.get(this.active(fields.topicID));
        while (topic?.kind === "topic" && !this.draft.has(topic.id) && concept.topics.length < 3) {
          concept.topics.unshift(stringValue(topic.fields.name));
          topic = this.records.get(this.active(topic.fields.parentID));
        }
      }
      if (kind === "fact" && concept) {
        concept.facts.push(record);
        const terms = new Map<string, number>();
        addTerms(terms, fields.statement, 2);
        addTerms(terms, fields.qualifications, 1);
        this.claims.add(id, terms);
      }
      if (kind === "connection" && this.local.has(id)) {
        const from = this.active(fields.fromConceptID), to = this.active(fields.toConceptID);
        if (!this.concepts.has(from) || !this.concepts.has(to)) continue;
        this.connections.push(record);
        // A speculative link must not become evidence for its own endpoints.
        if (fields.isInferred !== true) {
          this.concepts.get(from)!.neighbors.add(to);
          this.concepts.get(to)!.neighbors.add(from);
        }
      }
      const entry = this.draft.get(id);
      if (kind === "concept" && entry?.mergeTargetID) {
        const target = this.active(entry.mergeTargetID);
        if (target !== id && this.concepts.has(target)) {
          this.concepts.get(id)!.aliases.add(target);
          if (entry.acceptMerge) this.concepts.get(target)!.aliases.add(id);
        }
      }
    }
    for (const [id, concept] of this.concepts) {
      const terms = new Map<string, number>();
      for (const name of concept.labels) addTerms(terms, name, 5);
      addTerms(terms, concept.record.fields.explanation, 3);
      for (const fact of concept.facts) {
        addTerms(terms, fact.fields.statement, 2);
        addTerms(terms, fact.fields.qualifications, 2);
      }
      for (const r of [concept.record, ...concept.facts]) {
        for (const e of jsonArray(r.fields.evidence)) addTerms(terms, jsonObject(e).quote, 0.5);
      }
      for (const topic of concept.topics) addTerms(terms, topic, 1);
      for (const neighbor of concept.neighbors) addTerms(terms, this.concepts.get(neighbor)!.record.fields.name, 1);
      this.meanings.add(id, terms);
    }
    this.meanings.normalize();
    this.claims.normalize();
  }

  private active(value: JSONValue | undefined): string {
    let id = stringValue(value);
    if (!this.records.get(id)?.isRetired) return id;
    const seen = new Set<string>();
    while (this.records.get(id)?.isRetired) {
      if (seen.has(id)) throw new DomainError("INVALID_LIBRARY", "A saved redirect contains a cycle.");
      seen.add(id);
      id = this.records.get(id)!.redirectID ?? "";
    }
    return id;
  }

  private rank(id: string): Ranking {
    const cached = this.ranking.get(id);
    if (cached) return cached;
    const concept = requireValue(this.concepts.get(id));
    const candidates = new Set([...concept.aliases, ...concept.neighbors]);
    let verify = false;
    for (const label of nameKeys(concept.labels)) {
      for (const other of this.names.get(label) ?? []) if (other !== id) {
        // Two unrelated multiword titles can have the same initials. Require
        // one of the source labels to actually use the short form.
        if (![...concept.labels, ...this.concepts.get(other)!.labels].some(name => normalizeName(name) === label || normalizedLabel(name) === label)) continue;
        candidates.add(other);
        verify = true;
      }
    }
    const related = ranked(this.meanings.scores(id), 0.08);
    for (const [other, similarity] of related.slice(0, 4)) {
      candidates.add(other);
      if (similarity >= 0.36) verify = true;
    }
    // Search each claim separately so a conflicting assertion about a small
    // part of a broad topic can survive even with unrelated concept names.
    const conflicts = new Map<string, number>();
    for (const fact of concept.facts) {
      const byOwner = new Map<string, number>();
      for (const [factID, similarity] of this.claims.scores(fact.id)) {
        const owner = this.active(this.records.get(factID)!.fields.conceptID);
        if (owner !== id) byOwner.set(owner, Math.max(similarity, byOwner.get(owner) ?? 0));
      }
      for (const [index, [other, similarity]] of ranked(byOwner, 0.22).entries()) {
        conflicts.set(other, Math.max(similarity, conflicts.get(other) ?? 0));
        if (similarity >= 0.6) verify = true;
        if (similarity >= 0.6 || index < 2) candidates.add(other);
      }
    }
    for (const other of candidates) for (const alias of this.concepts.get(other)!.aliases) candidates.add(alias);
    candidates.delete(id);
    const more = [...new Set([...related, ...ranked(conflicts, 0.22)].map(([other]) => other).filter(other => !candidates.has(other)))].slice(0, 5);
    const result = { candidates: [...candidates].sort(), more, verify };
    this.ranking.set(id, result);
    return result;
  }

  candidatesFor(conceptID: string): string[] { return [...this.rank(conceptID).candidates]; }
  needsIdentityReview(conceptID: string): boolean { return this.rank(conceptID).verify; }
  savedTopicPath(conceptID: string): string[] { return [...(this.concepts.get(conceptID)?.topics ?? [])]; }

  private directoryRow(concept: Concept): DirectoryRow {
    const explanation = stringValue(concept.record.fields.explanation) || stringValue(concept.facts[0]?.fields.statement);
    return [this.local.get(concept.record.id)!, concept.labels, explanation.slice(0, 96).toWellFormed()];
  }

  directorySignatures(): JSONObject {
    // Local IDs can shift when a new row is inserted. Only the visible
    // search cues of that stable entity matter to the directory check.
    return Object.fromEntries([...this.concepts].map(([id, concept]) => [id, hash([
      this.directoryRow(concept).slice(1), this.draft.get(id)?.selected ?? true, !!concept.record.fields.keepSeparate
    ])]));
  }

  private checkFocus(job: ClaimedJob, group: DraftEntry[]) {
    if (this.subjectID !== job.subjectId || !group.length || new Set(group.map(e => e.record.id)).size !== group.length ||
      group.some(e => !this.concepts.has(e.record.id) || !this.draft.has(e.record.id) || e.record.subjectID !== job.subjectId)) {
      throw new DomainError("INVALID_RECONCILIATION", "Matching requires a distinct group of draft concepts from the job's subject.");
    }
  }

  async scanChanges(ai: AIService, job: ClaimedJob, focus: DraftEntry[], changedIDs: string[], signal: AbortSignal): Promise<Map<string, string[]>> {
    if (!focus.length) return new Map();
    this.checkFocus(job, focus);
    const changed = new Set(changedIDs);
    const rows = [...this.concepts].filter(([id]) => changed.has(id)).map(([, c]) => this.directoryRow(c));
    return this.scanDirectory(ai, job, focus, rows, signal, "commit_reconciliation");
  }

  // This lookup is only for changed rows or an oversized directory. Its
  // answers can trigger a detailed check, never authorize a merge.
  private async scanDirectory(ai: AIService, job: ClaimedJob, group: DraftEntry[], rows: DirectoryRow[], signal: AbortSignal, kind: string) {
    const results = new Map(group.map(e => [e.record.id, new Set<string>()]));
    const scan = async (entries: DraftEntry[], directory: DirectoryRow[]): Promise<void> => {
      signal.throwIfAborted();
      if (!directory.length) return;
      const keys = entries.map(e => this.local.get(e.record.id)!);
      if (keys.length === 1 && directory.length === 1 && keys[0] === directory[0]![0]) return;
      const focus = Object.fromEntries(entries.map(e => {
        const c = this.concepts.get(e.record.id)!;
        return [this.local.get(e.record.id)!, { names: c.labels, explanation: stringValue(c.record.fields.explanation),
          claims: c.facts.map(f => [stringValue(f.fields.statement), stringValue(f.fields.qualifications)]) }];
      }));
      const focusBytes = Buffer.byteLength(JSON.stringify(focus)), directoryBytes = Buffer.byteLength(JSON.stringify(directory));
      if (entries.length > 64 || focusBytes + directoryBytes > contextBudget) {
        if (entries.length > 1 && (entries.length > 64 || focusBytes >= directoryBytes || directory.length === 1)) {
          const mid = Math.ceil(entries.length / 2);
          await scan(entries.slice(0, mid), directory);
          await scan(entries.slice(mid), directory);
        } else if (directory.length > 1) {
          const mid = Math.ceil(directory.length / 2);
          await scan(entries, directory.slice(0, mid));
          await scan(entries, directory.slice(mid));
        } else {
          // A single oversized pair goes directly to full evidence review.
          results.get(entries[0]!.record.id)!.add(this.real.get(directory[0]![0])!);
        }
        return;
      }
      const rowIDs = new Set(directory.map(row => row[0]));
      const schema = z.strictObject({ matches: z.strictObject(Object.fromEntries(keys.map(id => [id, z.array(z.string())]))) });
      const response = await structured(ai, job.userId, requireValue(job.selection), kind,
        "Search only the supplied directory rows [ID, names, partial meaning]. For EVERY focus ID return in matches " +
        "the other directory IDs that may be synonyms, paraphrases, alternate terminology, or potentially conflicting claims" +
        (kind === "reconciliation" ? ", or specific fact-supported connections" : "") +
        ". Consider meaning even without shared words. A shared topic alone is insufficient. Use [] if none. Do not decide merges or use outside information.",
        { focus, directory }, schema, signal, true, 3, undefined, v => {
          for (const [key, ids] of Object.entries(v.matches)) {
            if (ids.some(id => id === key || !rowIDs.has(id))) invalid("Return only other directory IDs from this page, or [].");
          }
        });
      for (const [key, ids] of Object.entries(response.matches)) {
        const matches = results.get(this.real.get(key)!)!;
        for (const id of ids) matches.add(this.real.get(id)!);
      }
    };
    await scan(group, rows);
    return new Map([...results].map(([id, matches]) => [id, [...matches].sort()]));
  }

  private context(batch: DraftEntry[], expanded: Set<string>, pendingReviews: Map<string, string>, units?: string[][]): Context {
    const detailed = new Set(units ? units.flat() : expanded);
    const additional = new Set([...expanded].filter(id => detailed.has(id)));
    const supplied = new Set<string>(), support: Context["support"] = new Map();
    const eligibleOwners = new Set<string>();
    const focus: JSONObject = {}, concepts: JSONObject = {}, facts: JSONObject = {}, connections: JSONObject = {}, quotes: JSONObject = {};
    for (const { record: { id } } of batch) {
      detailed.add(id);
      const candidates = this.candidatesFor(id).filter(other => !units || detailed.has(other));
      for (const other of candidates) detailed.add(other);
      focus[this.local.get(id)!] = candidates.map(other => this.local.get(other)!);
    }
    // Close over canonical endpoints and third-party owners of facts cited
    // by a connection. No supporting fact may point outside the detailed view.
    const include = (id: string) => {
      if (detailed.has(id)) return;
      if (!this.concepts.has(id)) throw new DomainError("INVALID_REFERENCE", "A supporting fact has no concept.");
      detailed.add(id);
      additional.add(id);
    };
    const links = new Map<LibraryEntity, string[]>();
    let previousSize = 0;
    while (detailed.size !== previousSize) {
      previousSize = detailed.size;
      for (const id of detailed) for (const other of this.concepts.get(id)!.aliases) {
        // A page always carries its proposed targets. Incoming aliases on
        // other pages have their own complete comparisons.
        if (!units || this.active(this.draft.get(id)?.mergeTargetID) === other) include(other);
      }
      for (const link of this.connections) {
        const f = link.fields;
        if (links.has(link) || !detailed.has(this.active(f.fromConceptID)) || !detailed.has(this.active(f.toConceptID))) continue;
        const ids = strings(f.supportingFactIDs).map(id => this.active(id));
        for (const id of ids) {
          const fact = this.records.get(id);
          if (fact?.kind !== "fact" || fact.isRetired) throw new DomainError("INVALID_REFERENCE", "A matching connection has unavailable support.");
          include(this.active(fact.fields.conceptID));
        }
        links.set(link, ids);
      }
    }

    // Quotes frequently occur on the concept, its facts AND their connections.
    // Intern exact (source, passage, quote) triples without conflating sources.
    const sources = new Map<string, number>(), passages = new Map<string, number>(), references = new Map<string, number>();
    const number = (map: Map<string, number>, key: string) => {
      if (!map.has(key)) map.set(key, map.size + 1);
      return map.get(key)!;
    };
    const project = (record: LibraryEntity, owner?: string) => {
      supplied.add(record.id);
      const { fields } = record, entry = this.draft.get(record.id);
      const notes = new Set([entry?.reviewReason?.trim(), entry?.matchingWarning?.trim(), stringValue(fields.reviewNote).trim(),
        ...(this.warnings.get(record.id) ?? []), pendingReviews.get(record.id)].filter(Boolean));
      const eligible = entry?.selected !== false && notes.size === 0;
      if (eligible && owner === record.id) eligibleOwners.add(owner);
      const names = owner && new Set(this.concepts.get(owner)!.labels.map(normalizedLabel));
      const evidence = jsonArray(fields.evidence).map(raw => {
        const e = jsonObject(raw), source = stringValue(e.sourceID), passage = stringValue(e.segmentID), quote = stringValue(e.quote);
        if (!source || !passage || !quote.trim()) throw new DomainError("INVALID_EVIDENCE", "A matching reference is missing its source, passage, or quotation.");
        const ref = [number(sources, source), number(passages, JSON.stringify([source, passage])), quote];
        const key = "Q" + number(references, JSON.stringify(ref));
        quotes[key] = ref;
        if (owner && names && eligible && eligibleOwners.has(owner) && !names.has(normalizedLabel(quote)) &&
          (record.id === owner || fields.conceptID === owner)) {
          const byQuote = support.get(owner) ?? new Map<string, Witness[]>();
          const matches = byQuote.get(key) ?? [];
          const witness = { ownerID: owner, recordID: record.id, reference: { sourceID: source, segmentID: passage, quote } };
          // Prefer the concept itself. Retain alternate supporting facts in
          // case a same-response warning makes one unsuitable.
          if (record.id === owner) matches.unshift(witness); else matches.push(witness);
          byQuote.set(key, matches);
          support.set(owner, byQuote);
        }
        return key;
      });
      const common: JSONObject = { evidence };
      if (entry) common.selected = entry.selected;
      if (notes.size) common.reviewReason = [...notes].join("\n");
      if (record.protectedFields.length) common.protectedFields = record.protectedFields;
      if (fields.keepSeparate) common.keepSeparate = true;
      if (fields.isLocked) common.isLocked = true;
      return common;
    };
    const directory: DirectoryRow[] = [];
    const requiredFacts = new Set<string>();
    for (const [id, concept] of this.concepts) {
      const key = this.local.get(id)!, { fields } = concept.record;
      if (!detailed.has(id)) {
        if (!units) directory.push(this.directoryRow(concept));
        continue;
      }
      const entry = this.draft.get(id);
      const row = project(concept.record, id);
      row.name = stringValue(fields.name);
      const aliases = strings(fields.aliases);
      row.aliases = aliases;
      row.explanation = stringValue(fields.explanation);
      const earlier = concept.labels.filter(label => label !== row.name && !aliases.includes(label));
      if (earlier.length) row.otherSourceNames = earlier;
      if (concept.topics.length) row.topicPath = concept.topics;
      if (entry?.mergeTargetID) {
        const target = this.active(entry.mergeTargetID);
        row.proposedTarget = target !== id && this.concepts.has(target) ? this.local.get(target)! : null;
        row.acceptMerge = !!row.proposedTarget && entry.acceptMerge;
      }
      if (entry?.mergeDecisionLocked) row.mergeDecisionLocked = true;
      if (fields.resolutionSuggestion && (!entry || jsonObject(fields.resolutionSuggestion).status === "applied")) {
        const note = jsonObject(fields.resolutionSuggestion);
        row.namingNote = { status: note.status ?? null, suggestedName: note.suggestedName ?? null, previousName: note.previousName ?? null,
          classification: note.classification ?? null, rationale: note.rationale ?? null };
      }
      concepts[key] = row;
      for (const fact of concept.facts) requiredFacts.add(fact.id);
    }
    for (const [link, ids] of links) {
      const f = link.fields, from = this.active(f.fromConceptID), to = this.active(f.toConceptID);
      connections[this.local.get(link.id)!] = { ...project(link), fromConceptID: this.local.get(from)!, toConceptID: this.local.get(to)!,
        kind: stringValue(f.kind), explanation: stringValue(f.explanation), supportingFactIDs: ids.map(id => this.local.get(id)!), isInferred: !!f.isInferred };
    }
    for (const id of requiredFacts) {
      const fact = this.records.get(id)!, f = fact.fields, owner = this.active(f.conceptID);
      if (!this.concepts.has(owner)) throw new DomainError("INVALID_REFERENCE", "A matching fact has no concept.");
      facts[this.local.get(id)!] = { ...project(fact, owner), conceptID: this.local.get(owner)!, kind: stringValue(f.kind),
        statement: stringValue(f.statement), qualifications: stringValue(f.qualifications) };
    }
    const mergeEvidenceOptions = Object.fromEntries([...support].map(([id, refs]) => [this.local.get(id)!, [...refs.keys()]]));
    return { input: { focus, concepts, facts, connections, quotes, mergeEvidenceOptions }, detailed, supplied, support, directory, additional };
  }

  // Every detailed candidate must be compared. Also keep each existing edge
  // on at least one page with both endpoints, its supporting facts and owners.
  private comparisonUnits(focus: string, ctx: Context): string[][] {
    const singles = new Set(ctx.detailed);
    singles.delete(focus);
    const pairs = new Map<string, string[]>();
    for (const link of this.connections) {
      if (!ctx.supplied.has(link.id)) continue;
      const a = this.active(link.fields.fromConceptID), b = this.active(link.fields.toConceptID);
      if (a === focus || b === focus) continue;
      const pair = [a, b].sort();
      pairs.set(pair.join("/"), pair);
      singles.delete(a);
      singles.delete(b);
    }
    return [...pairs.values(), ...[...singles].map(id => [id])];
  }

  private translate(response: Response, ctx: Context, batch: DraftEntry[], open: boolean) {
    const expand = new Set<string>();
    const lookup = (key: string, kind?: LibraryEntity["kind"]) => {
      const id = this.real.get(key), record = id && this.records.get(id);
      if (!id || !record || (kind && record.kind !== kind)) return invalid("Use only matching short IDs from this request, with the correct entry type.");
      if (!ctx.supplied.has(id)) {
        if (!open || record.kind !== "concept") return invalid("Use only detailed entries and their supplied facts. Do not reference unavailable IDs.");
        expand.add(id);
      }
      return id;
    };
    for (const key of response.expand) {
      if (ctx.detailed.has(lookup(key, "concept"))) invalid("expand accepts only directory IDs. Return [] when the context is sufficient.");
    }
    const factReviews = response.factReviews.map(r => {
      if (!r.reason.trim()) invalid("Explain the specific conflicting or unsupported fact.");
      return { ...r, factID: lookup(r.factID, "fact") };
    });
    const flagged = new Set(factReviews.map(r => r.factID));
    const witness = (owner: string, key: string | undefined) => {
      const match = key && ctx.support.get(owner)?.get(key)?.find(w => !flagged.has(w.recordID));
      if (!match) return invalid("Supply [source Q ID, target Q ID] beyond names alone. Cite each concept or its own selected fact, avoiding flagged material. Otherwise keep separate and flag genuine ambiguity.");
      return match;
    };
    const result: Result = {
      decisions: batch.map(e => {
        const conceptID = e.record.id, key = this.local.get(conceptID)!;
        const d = response.decisions[key]!;
        const mergeWithID = d.mergeWithID === null ? null : lookup(d.mergeWithID, "concept");
        const witnesses: Witness[] = [];
        if (mergeWithID && this.draft.get(conceptID)?.mergeDecisionLocked) invalid("Return mergeWithID=null and mergeEvidence=[] for locked focus entries. Their choices are already recorded.");
        if (!mergeWithID && d.mergeEvidence.length) invalid("Return mergeEvidence=[] for a separate concept.");
        if (mergeWithID && ctx.detailed.has(mergeWithID)) {
          const target = this.draft.get(mergeWithID);
          if (conceptID === mergeWithID || target?.selected === false || e.record.fields.keepSeparate || this.records.get(mergeWithID)!.fields.keepSeparate ||
            (target?.mergeDecisionLocked && !target.acceptMerge && target.mergeTargetID === conceptID)) {
            invalid("Do not merge with self, unavailable entries, or against locked separate decisions.");
          }
          if (!d.reason.trim()) invalid("Explain the meaning shared by the two concepts.");
          witnesses.push(witness(conceptID, d.mergeEvidence[0]), witness(mergeWithID, d.mergeEvidence[1]));
        }
        if (open && d.reviewReason && (mergeWithID || this.needsIdentityReview(conceptID))) {
          for (const other of this.rank(conceptID).more.filter(id => !ctx.detailed.has(id)).slice(0, 2)) expand.add(other);
        }
        return { conceptID, mergeWithID, reason: d.reason, reviewReason: d.reviewReason, witnesses };
      }),
      factReviews,
      connections: (response.connections ?? []).map(c => {
        const fromConceptID = lookup(c.fromConceptID, "concept"), toConceptID = lookup(c.toConceptID, "concept");
        if (fromConceptID === toConceptID || !c.explanation.trim()) invalid("Connections need distinct endpoints and a supported explanation.");
        return { ...c, fromConceptID, toConceptID, supportingFactIDs: c.supportingFactIDs.map(id => lookup(id, "fact")) };
      }),
      updates: response.updates.map(u => {
        const entityID = lookup(u.entityID), target = this.records.get(entityID)!;
        const fields = { concept: ["name", "explanation"], fact: ["statement", "qualifications", "kind"], connection: ["explanation", "kind"] };
        if ((target.kind !== "concept" && target.kind !== "fact" && target.kind !== "connection") ||
          this.draft.has(entityID) || !fields[target.kind].includes(u.field) || !u.supportingFactIDs.length || !u.reason.trim() ||
          (u.field !== "qualifications" && !u.value.trim()) ||
          (u.field === "kind" && !(target.kind === "fact" ? factKinds : connectionKinds).some(kind => kind === u.value))) {
          invalid("Use only detailed saved entries, valid update fields and kinds, a concrete reason and supporting facts. Omit unsupported updates.");
        }
        return { ...u, entityID, supportingFactIDs: u.supportingFactIDs.map(id => lookup(id, "fact")) };
      }),
    };
    return { result, expand };
  }

  async resolve(ai: AIService, job: ClaimedJob, batch: DraftEntry[], signal: AbortSignal, phase: Phase,
    validate: (v: Result, focus?: DraftEntry[], singleResponse?: boolean) => void, dependencies = new Set<string>()): Promise<Result> {
    this.checkFocus(job, batch);
    const selection = requireValue(job.selection), kind = phase === "initial" ? "reconciliation" : "commit_reconciliation";
    const solve = async (group: DraftEntry[], extra: Set<string>, open: boolean, pending = new Map<string, string>(), units?: string[][]): Promise<Result> => {
      signal.throwIfAborted();
      const ctx = this.context(group, extra, pending, units);
      const size = Buffer.byteLength(JSON.stringify(ctx.input));
      const directorySize = open ? Buffer.byteLength(JSON.stringify(ctx.directory)) : 0;
      if (group.length > 1 && (size > contextBudget || size + directorySize > contextBudget && directorySize < contextBudget / 2)) {
        const mid = Math.ceil(group.length / 2);
        const left = await solve(group.slice(0, mid), extra, open, pending);
        const right = await solve(group.slice(mid), extra, open, pending);
        const combined = { decisions: [...left.decisions, ...right.decisions], factReviews: [...left.factReviews, ...right.factReviews],
          updates: [...left.updates, ...right.updates], connections: [...left.connections, ...right.connections] };
        validate(combined, group);
        return combined;
      }
      // Only a directory too large to include with the full evidence needs
      // separate lookup. Search every page before making any identity decision.
      if (open && ctx.directory.length && size + directorySize > contextBudget) {
        const candidates = new Set(extra);
        const matches = await this.scanDirectory(ai, job, group, ctx.directory, signal, kind);
        for (const values of matches.values()) for (const id of values) candidates.add(id);
        return solve(group, candidates, false, pending);
      }
      // The byte budget controls grouping. An indivisible pair gets the
      // complete evidence, even when it exceeds that target. The provider
      // must still return a valid full answer before it can be accepted.
      const parts = size > contextBudget ? units ?? this.comparisonUnits(group[0]!.record.id, ctx) : [];
      if (parts.length > 1) {
        const mid = Math.ceil(parts.length / 2);
        const left = await solve(group, extra, false, pending, parts.slice(0, mid));
        const warnings = new Map(pending);
        for (const r of left.factReviews) warnings.set(r.factID, r.reason);
        const right = await solve(group, extra, false, warnings, parts.slice(mid));
        for (const r of right.factReviews) warnings.set(r.factID, r.reason);
        const pages = [left, right], proposals = pages.flatMap(p => p.decisions);
        const targets = [...new Set(proposals.flatMap(d => d.mergeWithID ? [d.mergeWithID] : []))];
        let chosen = proposals.find(d => d.mergeWithID) ?? proposals[0]!;
        // Never pick a winner by page order. Require a direct comparison
        // of the surviving alternatives, excluding sources just flagged.
        if (targets.length > 1 || chosen.witnesses.some(w => warnings.has(w.recordID))) {
          const tie = await solve(group, extra, false, warnings, [targets]);
          pages.push(tie);
          chosen = tie.decisions[0]!;
        }
        const reviewReason = [...new Set(pages.flatMap(p => p.decisions.map(d => d.reviewReason)).filter(Boolean))].join("\n") || null;
        const combined = { decisions: [{ ...chosen, reviewReason }], factReviews: unique(pages.flatMap(p => p.factReviews)),
          connections: unique(pages.flatMap(p => p.connections)), updates: unique(pages.flatMap(p => p.updates)) };
        validate(combined, group);
        for (const id of ctx.additional) dependencies.add(id);
        return combined;
      }
      const ids = group.map(e => this.local.get(e.record.id)!);
      const schema = responseSchema(ids, phase === "initial");
      const response = await structured(ai, job.userId, selection, kind, policy(phase),
        { ...ctx.input, directory: open ? ctx.directory : [], expansion: open ? "open" : "closed" },
        schema.transform(raw => this.translate(raw, ctx, group, open)), signal, true, 3, undefined, value => {
          if (value.expand.size) return;
          try { validate(value.result, group, true); }
          catch (error) {
            // Keep repair feedback in the same local namespace as the request.
            if (!(error instanceof DomainError) || !error.code.startsWith("INVALID_")) throw error;
            throw new DomainError(error.code, error.message.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, id => this.local.get(id) ?? "unavailable"));
          }
          if (value.result.decisions.some(d => d.mergeWithID && !ctx.detailed.has(d.mergeWithID))) {
            invalid("Choose a canonical concept whose full evidence is supplied.");
          }
        });
      if (response.expand.size) {
        const warnings = new Map(response.result.factReviews.map(r => [r.factID, r.reason]));
        const next = await solve(group, new Set([...extra, ...response.expand]), false, warnings);
        for (const warning of response.result.decisions) {
          if (!warning.reviewReason) continue;
          const item = requireValue(next.decisions.find(d => d.conceptID === warning.conceptID));
          item.reviewReason ??= warning.reviewReason;
        }
        for (const review of response.result.factReviews) {
          if (!next.factReviews.some(r => r.factID === review.factID)) next.factReviews.push(review);
        }
        return next;
      }
      for (const id of ctx.additional) dependencies.add(id);
      return response.result;
    };
    const result = await solve(batch, new Set([...dependencies].map(id => this.active(id)).filter(id => this.concepts.has(id))), true);
    // Validation can turn an accepted alias back into a canonical entry.
    for (const d of result.decisions) if (!d.mergeWithID) d.witnesses = [];
    return result;
  }
}
