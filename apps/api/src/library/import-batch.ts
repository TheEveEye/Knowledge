import { and, asc, eq, inArray } from "drizzle-orm";
import { DomainError, imports, jsonArray, jsonObject, passages, requireValue, stringValue } from "@knowledge/backend";
import type { Database, readImportBatch } from "@knowledge/backend";

/** Project only the accepted wording and its source. Entry IDs, merge decisions,
 * model review notes and the worker's checkpoint never cross this boundary. */
export async function importBatchPreview(db: Database, userID: string, importID: string, batch: Awaited<ReturnType<typeof readImportBatch>>) {
  const entries = batch.entries.filter(({ record }) => record.kind === "concept" || record.kind === "fact" ||
    (record.kind === "connection" && record.fields.isInferred === false));
  const names = new Map(entries.filter(({ record }) => record.kind === "concept")
    .map(({ record }) => [record.id, stringValue(record.fields.name)]));
  const coverage = new Map(batch.coverage.map(jsonObject).map(c => [stringValue(c.segmentID), stringValue(c.disposition)]));
  // A quotation can come from an adjacent context passage outside this batch's coverage.
  const cited = entries.flatMap(({ record }) => jsonArray(record.fields.evidence).map(e => stringValue(jsonObject(e).segmentID)));
  const ids = new Set([...coverage.keys(), ...cited]);
  const source = await db.select({ id: passages.id, ordinal: passages.ordinal, page: passages.page, section: passages.section, text: passages.text })
    .from(passages).innerJoin(imports, and(eq(imports.userId, passages.userId), eq(imports.subjectId, passages.subjectId), eq(imports.sourceId, passages.sourceId)))
    .where(and(eq(imports.userId, userID), eq(imports.id, importID), eq(imports.status, "processing"), inArray(passages.id, [...ids])))
    .orderBy(asc(passages.ordinal));
  if (source.length !== ids.size) throw new DomainError("NOT_FOUND", "This batch’s original passages are unavailable.", 404);
  const passageNumbers = new Map(source.map(p => [p.id, p.ordinal + 1]));
  const items = entries.map(({ record, reviewReason }) => {
    const { kind, fields } = record;
    const conceptID = kind === "concept" ? record.id : stringValue(kind === "fact" ? fields.conceptID : fields.fromConceptID);
    return {
      kind, concept: requireValue(names.get(conceptID)),
      relatedConcept: kind === "connection" ? requireValue(names.get(stringValue(fields.toConceptID))) : null,
      category: stringValue(fields.kind), aliases: jsonArray(fields.aliases).map(stringValue),
      wording: stringValue(kind === "fact" ? fields.statement : fields.explanation),
      qualifications: stringValue(fields.qualifications), needsReview: !!reviewReason,
      evidence: jsonArray(fields.evidence).map(jsonObject).map(e => ({
        passage: requireValue(passageNumbers.get(stringValue(e.segmentID))), quote: stringValue(e.quote),
      })),
    };
  });
  return {
    index: batch.index, provisional: true, items,
    passages: source.map(p => ({ number: p.ordinal + 1, page: p.page, section: p.section, text: p.text, disposition: coverage.get(p.id) ?? null })),
  };
}
