import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { jsonArray, jsonObject, stringValue } from "./core.js";
import type { EntityChange, Evidence, LibraryEntity, MaterialDraft, MaterialPart, MaterialRole, SourceReading } from "@knowledge/contracts";
import type { Transaction } from "./database.js";
import { legacyCollections } from "./material-collections.js";
import { inseparable, isFigureLocator, isPrompt, visibility } from "./material-reading.js";
import { entities, imports, passages } from "./schema.js";

const eligibleRole = (role: MaterialRole) => visibility(role) === "open" && !isPrompt(role) &&
  role !== "notice" && role !== "original";

// An eligible quotation must still be a faithful witness to the reviewed
// reading. A learner correction belongs beside the original, never inside
// an old quotation. A general caveat on a reading need not disqualify an
// independently legible line.
export function canCitePart(part: MaterialPart, item: MaterialDraft) {
  return item.selected && !item.missingContext && item.issue !== "Required context was excluded." &&
    eligibleRole(item.role) && eligibleRole(part.role) && part.visibility === "open" &&
    !part.addition && !part.label && !part.context && !part.correction && !part.concern &&
    !(part.role === "context" && /[?？]\s*$/u.test(part.text)) && safeOriginal(part);
}

export const evidenceKey = (sourceID: string, segmentID: string) => sourceID + "/" + segmentID;

export function withdrawnEvidence(changes: EntityChange[]) {
  const withdrawn = new Set<string>();
  for (const { before: prior, after: next } of changes) {
    if (prior?.kind !== "material" || prior.isRetired) continue;
    const old = prior.fields as unknown as MaterialDraft;
    const current = next && !next.isRetired ? next.fields as unknown as MaterialDraft : undefined;
    const remaining = new Map(current?.parts.filter(p => canCitePart(p, current)).map(p => [evidenceKey(p.sourceID, p.segmentID), p.text]));
    for (const part of old.parts) {
      const key = evidenceKey(part.sourceID, part.segmentID);
      if (canCitePart(part, old) && remaining.get(key) !== part.text) withdrawn.add(key);
    }
  }
  return withdrawn;
}

export function claimEvidence({ fields }: LibraryEntity): Evidence[] {
  return [...jsonArray(fields.evidence), ...jsonArray(jsonObject(fields.inferenceReview ?? {}).evidence)]
    .map(jsonObject).map(e => ({ sourceID: stringValue(e.sourceID), segmentID: stringValue(e.segmentID), quote: stringValue(e.quote) }));
}

// A claim can depend on a withdrawn line through its definition, the
// opposite endpoint, or a supporting fact. Never send the derived prose
// after removing just the offending quote.
export function restrictedClaims(records: LibraryEntity[], permitted: (ref: Evidence) => boolean) {
  const relevant = records.filter(r => !r.isRetired && ["concept", "fact", "connection"].includes(r.kind));
  const held = new Set(relevant.filter(r => !claimEvidence(r).every(permitted)).map(r => r.id));
  for (const r of relevant) if (r.kind === "fact" && held.has(stringValue(r.fields.conceptID))) held.add(r.id);
  for (const r of relevant) if (r.kind === "connection" && [r.fields.fromConceptID, r.fields.toConceptID,
    ...jsonArray(r.fields.supportingFactIDs)].some(id => held.has(stringValue(id)))) held.add(r.id);
  return held;
}

type Original = { segmentID: string; text: string; reading?: SourceReading | null | undefined };

function safeOriginal({ segmentID, text, reading }: Original) {
  return !segmentID.startsWith("original-") && !reading?.uncertainty && !isFigureLocator(text, reading) &&
    !["response", "deleted", "solution", "annotation", "blank", "question"].includes(reading?.role ?? "") &&
    !inseparable({ segmentID, text, sourceID: "", role: "reading", page: null, visibility: "open", ...(reading && { reading }) });
}

type Edition = { sourceID: string; retired: boolean; item: MaterialDraft };

export function materialEvidence(reviewed: Iterable<string>, editions: Edition[], protectedSegments: ReadonlySet<string>) {
  const decisions = new Set(reviewed);
  const approved = new Map<string, string | null>();
  for (const { sourceID, item, retired } of editions) {
    decisions.add(sourceID);
    if (retired) continue;
    for (const part of item.parts) {
      if (part.sourceID !== sourceID) continue;
      const key = evidenceKey(sourceID, part.segmentID);
      // Conflicting live decisions must never reopen a withheld segment.
      const permitted = !protectedSegments.has(key) && canCitePart(part, item) &&
        (!approved.has(key) || approved.get(key) === part.text);
      approved.set(key, permitted ? part.text : null);
    }
  }
  return (sourceID: string, segmentID: string, text: string, reading?: SourceReading | null) =>
    (!decisions.has(sourceID) || approved.get(evidenceKey(sourceID, segmentID)) === text) &&
    safeOriginal({ segmentID, text, reading });
}

// Callers obtain the original rows from ready, unarchived, in-scope sources
// in the same snapshot. Restrict the material lookup to those sources. An
// explicit selection of zero items is a decision, unlike an authored course
// with no import or reading records.
export async function loadMaterialEvidence(tx: Transaction, owner: { userId: string; subjectId: string },
  sourceIDs: string[], segmentIDs?: string[]) {
  const scope = new Set(sourceIDs), ids = [...scope];
  if (!ids.length) return () => false;
  const { userId, subjectId } = owner;
  // A session refresh needs a few witnesses. Return only their editions
  // plus source IDs for unrelated items (an omitted witness stays omitted).
  // Legacy regrouping still needs the original boundaries.
  const source = sql<string>`${entities.record}->'fields'->>'sourceID'`;
  const fields = sql<MaterialDraft>`${entities.record}->'fields'`;
  const keys = segmentIDs && JSON.stringify(Object.fromEntries(segmentIDs.map(id => [id, true])));
  const item = !keys ? fields : sql<MaterialDraft | null>`CASE WHEN ${fields}->>'structure' IS NULL OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(${fields}->'parts') p WHERE ${keys}::jsonb ? (p->>'segmentID')
  ) THEN ${fields} END`;
  const rows = await tx.select({ sourceID: source, retired: sql<boolean>`(${entities.record}->>'isRetired')::boolean`, item })
    .from(entities)
    .where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectId), eq(entities.kind, "material"), inArray(source, ids)));
  const editions = rows.flatMap(r => r.item ? [{ sourceID: r.sourceID, retired: r.retired, item: r.item }] : []);
  const known = new Set(rows.map(e => e.sourceID));
  const missing = ids.filter(id => !known.has(id));
  if (missing.length) {
    const saved = await tx.select({ id: imports.sourceId }).from(imports).where(and(eq(imports.userId, userId),
      eq(imports.subjectId, subjectId), eq(imports.status, "saved"), inArray(imports.sourceId, missing),
      sql`jsonb_typeof(${imports.draft}->'materials') = 'array'`));
    for (const { id } of saved) known.add(id);
  }
  const legacy = editions.filter(e => !e.retired && !e.item.structure);
  const positions = legacy.length ? await tx.select({ id: passages.id, sourceID: passages.sourceId,
    annotation: sql<boolean>`${passages.reading}->>'role' = 'annotation'` }).from(passages)
    .where(and(eq(passages.userId, userId), eq(passages.subjectId, subjectId),
      inArray(passages.sourceId, [...new Set(legacy.map(e => e.sourceID))]))).orderBy(asc(passages.ordinal)) : [];
  const { protectedSegments } = legacyCollections(legacy.map(e => e.item), positions);
  const permits = materialEvidence(known, editions, protectedSegments);
  return (sourceID: string, segmentID: string, text: string, reading?: SourceReading | null) =>
    scope.has(sourceID) && permits(sourceID, segmentID, text, reading);
}
