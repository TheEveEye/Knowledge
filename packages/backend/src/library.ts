import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { EntityChange, EntityKind, JSONObject, LibraryEntity, Page, Revision, RevisionSummary, Subject } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { DomainError, canonical, expected, hash, invalidate, jsonArray, jsonObject, mutation, normalizeName, ownedSubject, requireValue, stringValue } from "./core.js";
import { entities, entityLinks, entityVersions, imports, jobs, learningEvents, operations, passages, pendingDecisions, recallMaterials, recallSessions, recallTargets, revisions, sources, subjects } from "./schema.js";
import { z } from "zod";
import { JobQueue, type ClaimedJob } from "./jobs.js";
import { evidenceKey, restrictedClaims, withdrawnEvidence } from "./material-evidence.js";
import { queueSourceFileCleanup } from "./source-lifecycle.js";
import { authoredConnection, type CourseID, prepareCourse } from "./course.js";
import { FileStore } from "./files.js";
import { objectivePolicy, type ObjectivePart } from "./objectives-design.js";
import { objectiveGroups } from "./schema.js";
import { invalidateObjectives } from "./objectives.js";

const subjectDTO = (row: typeof subjects.$inferSelect): Subject => ({ id: row.id, name: row.name, version: row.version, revisionID: row.revisionId, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
const editable: Record<EntityKind, Set<string>> = {
  concept: new Set(["name", "aliases", "explanation", "reviewNote"]), fact: new Set(["statement", "qualifications", "reviewNote"]),
  connection: new Set(["explanation", "reviewNote"]), topic: new Set(["name", "parentID", "sortOrder"]),
  placement: new Set(["topicID", "isLocked", "reason"]), contribution: new Set(), material: new Set(),
};
export async function snapshot(tx: Transaction | Database, userId: string, subjectID: string) {
  return (await tx.select().from(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectID)))).map(r => r.record);
}
export async function revisionSnapshot(tx: Transaction | Database, userId: string, subjectID: string, revisionID: string) {
  const revision = requireValue((await tx.select().from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), eq(revisions.id, revisionID))))[0]);
  const hashes = Object.values(revision.manifest);
  if (!hashes.length) return [];
  const versions = await tx.select().from(entityVersions).where(and(eq(entityVersions.userId, userId), inArray(entityVersions.hash, hashes)));
  if (versions.length !== new Set(hashes).size) throw new DomainError("DAMAGED_HISTORY", "A saved library version is unavailable.", 409);
  return versions.map(v => v.payload);
}
function references(record: LibraryEntity): { id: string; kind: EntityKind; field: string }[] {
  const result: { id: string; kind: EntityKind; field: string }[] = [];
  const single: [string, EntityKind][] = [["conceptID", "concept"], ["fromConceptID", "concept"], ["toConceptID", "concept"], ["parentID", "topic"], ["topicID", "topic"]];
  for (const [field, kind] of single) { const value = record.fields[field]; if (typeof value === "string") result.push({ id: value, kind, field }); }
  for (const id of jsonArray(record.fields.supportingFactIDs)) if (typeof id === "string") result.push({ id, kind: "fact", field: "supportingFactIDs" });
  if (record.kind === "fact") for (const id of jsonArray(record.fields.curriculumConceptIDs)) {
    if (typeof id !== "string") throw new DomainError("INVALID_REFERENCE", "A curriculum link requires a concept.");
    result.push({ id, kind: "concept", field: "curriculumConceptIDs" });
  }
  if (record.redirectID) result.push({ id: record.redirectID, kind: record.kind, field: "redirectID" });
  if (record.kind === "material") for (const raw of jsonArray(record.fields.links)) {
    const { relation, targetID } = jsonObject(raw);
    if (relation === "assesses") continue; // Points at a versioned objective, outside the entity graph.
    const kind = relation === "topic" ? "topic" : relation === "illustrates" || relation === "requires" ? "concept"
      : relation === "supports" || relation === "disputes" ? "fact" : "material";
    result.push({ id: stringValue(targetID), kind, field: stringValue(relation) });
  }
  if (record.kind === "material") for (const raw of jsonArray(record.fields.parts)) {
    const ref = jsonObject(raw).correctionFrom;
    if (ref) result.push({ id: stringValue(jsonObject(ref).id), kind: "material", field: "correctionFrom" });
  }
  if (record.kind === "contribution") result.push({ id: stringValue(record.fields.entityID), kind: stringValue(record.fields.entityKind) as EntityKind, field: "entityID" });
  return result;
}
interface GraphEvidence {
  readonly tx: Transaction;
  readonly userId: string;
  readonly subjectId: string;
  readonly originals: ReadonlyMap<string, ReadonlyMap<string, string>>;
}
const normalizedEvidence = (text: string) => text.normalize("NFKC").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();

// The caller holds the subject lock while applying proposals and writing the
// revision. Only the original passages are reusable. Every proposed graph must
// still pass the reference, evidence, placement and cycle checks below.
export async function loadGraphEvidence(tx: Transaction, userId: string, subjectId: string): Promise<GraphEvidence> {
  const rows = await tx.select({ sourceId: passages.sourceId, id: passages.id, text: passages.text }).from(passages)
    .innerJoin(sources, and(eq(sources.userId, passages.userId), eq(sources.subjectId, passages.subjectId), eq(sources.id, passages.sourceId)))
    .where(and(eq(passages.userId, userId), eq(passages.subjectId, subjectId), eq(sources.status, "ready")));
  const originals = new Map<string, Map<string, string>>();
  for (const row of rows) {
    let segments = originals.get(row.sourceId);
    if (!segments) {
      segments = new Map();
      originals.set(row.sourceId, segments);
    }
    segments.set(row.id, normalizedEvidence(row.text));
  }
  return { tx, userId, subjectId, originals };
}
export async function validateGraph(tx: Transaction, userId: string, subjectId: string, records: LibraryEntity[], evidenceIndex?: GraphEvidence) {
  const map = new Map(records.map(r => [r.id, r]));
  if (map.size !== records.length) throw new DomainError("INVALID_LIBRARY", "Duplicate library identities.");
  const index = evidenceIndex ?? await loadGraphEvidence(tx, userId, subjectId);
  if (index.tx !== tx || index.userId !== userId || index.subjectId !== subjectId) throw new DomainError("INVALID_EVIDENCE", "Source evidence is unavailable for this transaction.");
  for (const record of records) {
    if (record.subjectID !== subjectId) throw new DomainError("INVALID_LIBRARY", "A library entry belongs to another subject.");
    for (const ref of references(record)) {
      const target = map.get(ref.id);
      if (!target || target.kind !== ref.kind || (!record.isRetired && target.isRetired && !target.redirectID)) throw new DomainError("INVALID_REFERENCE", "A library reference is unavailable.");
    }
    if (record.kind === "material" && !record.isRetired) {
      for (const part of jsonArray(record.fields.parts).map(jsonObject)) {
        const original = index.originals.get(stringValue(part.sourceID))?.get(stringValue(part.segmentID));
        if (!original || original !== normalizedEvidence(stringValue(part.text))) throw new DomainError("INVALID_EVIDENCE", "A material reading does not match the original.");
      }
    }
    if (["concept", "fact", "connection"].includes(record.kind)) {
      const evidence = jsonArray(record.fields.evidence);
      if (evidence.length === 0) throw new DomainError("INVALID_EVIDENCE", "A library entry has no source evidence.");
      for (const raw of evidence) {
        const e = jsonObject(raw), quote = normalizedEvidence(stringValue(e.quote));
        const original = index.originals.get(stringValue(e.sourceID))?.get(stringValue(e.segmentID));
        if (!quote || !original?.includes(quote)) throw new DomainError("INVALID_EVIDENCE", "An evidence quotation does not match the original source.");
      }
    }
    if (record.kind === "connection" && (record.fields.fromConceptID === record.fields.toConceptID || (jsonArray(record.fields.supportingFactIDs).length === 0 && !authoredConnection(record.fields)))) throw new DomainError("INVALID_CONNECTION", "Connections require different endpoints and supporting facts.");
    if (record.kind === "topic") {
      const visited = new Set([record.id]); let cursor = record;
      while (typeof cursor.fields.parentID === "string") {
        if (visited.has(cursor.fields.parentID) || visited.size >= 3) throw new DomainError("INVALID_TOPIC", "Topics support at most three levels and cannot contain cycles.");
        visited.add(cursor.fields.parentID); cursor = requireValue(map.get(cursor.fields.parentID));
      }
    }
    if (record.isRetired && record.redirectID) {
      const visited = new Set([record.id]); let cursor = record;
      while (cursor.redirectID) { if (visited.has(cursor.redirectID)) throw new DomainError("INVALID_REDIRECT", "Library redirects cannot contain cycles."); visited.add(cursor.redirectID); cursor = requireValue(map.get(cursor.redirectID)); }
    }
  }
  const placements = records.filter(r => r.kind === "placement" && !r.isRetired).map(r => r.fields.conceptID);
  if (new Set(placements).size !== placements.length) throw new DomainError("INVALID_PLACEMENT", "A concept can have only one topic placement.");
  const siblings = records.filter(r => r.kind === "topic" && !r.isRetired).map(r => String(r.fields.parentID ?? "root") + "/" + normalizeName(stringValue(r.fields.name)));
  if (new Set(siblings).size !== siblings.length) throw new DomainError("INVALID_TOPIC", "Sibling topics must have distinct names.");
}
export async function writeRevision(tx: Transaction, userId: string, subject: typeof subjects.$inferSelect, operationID: string,
  before: LibraryEntity[], after: LibraryEntity[], origin: string, title: string, undoesRevisionID: string | null = null, evidenceIndex?: GraphEvidence, archivedSource?: string) {
  await validateGraph(tx, userId, subject.id, after, evidenceIndex);
  const old = new Map(before.map(r => [r.id, r])), next = new Map(after.map(r => [r.id, r]));
  const changes: EntityChange[] = [...new Set([...old.keys(), ...next.keys()])].sort().flatMap(id => {
    const a = old.get(id) ?? null, b = next.get(id) ?? null;
    return a === b || canonical(a) === canonical(b) ? [] : [{ before: a, after: b }];
  });
  const revisionID = randomUUID(), manifest: Record<string, string> = {};
  const changedIDs = new Set(changes.map(c => (c.after ?? c.before)!.id));
  const versions: (typeof entityVersions.$inferInsert)[] = [];
  for (const record of after) {
    const contentHash = hash(record); manifest[record.kind + "/" + record.id] = contentHash;
    if (changedIDs.has(record.id)) versions.push({ userId, hash: contentHash, payload: record });
  }
  // Persist immutable versions and live rows in bounded batches before links.
  // Graph validation guarantees a single upsert per identity in the revision.
  const batchSize = 200;
  for (let offset = 0; offset < versions.length; offset += batchSize) {
    const batch = versions.slice(offset, offset + batchSize);
    await tx.insert(entityVersions).values(batch).onConflictDoNothing();
    await tx.insert(entities).values(batch.map(({ payload: record }) => ({ userId, subjectId: subject.id, id: record.id, kind: record.kind, record })))
      .onConflictDoUpdate({ target: [entities.userId, entities.subjectId, entities.id],
        set: { record: sql`excluded.${sql.identifier(entities.record.name)}`, updatedAt: new Date() } });
  }
  // Clear links first so physical placement removals cannot violate another record's FK.
  if (changedIDs.size) await tx.delete(entityLinks).where(and(eq(entityLinks.userId, userId), eq(entityLinks.subjectId, subject.id), inArray(entityLinks.fromId, [...changedIDs])));
  const removed = before.filter(r => !next.has(r.id));
  if (removed.some(r => r.kind !== "placement")) throw new DomainError("INVALID_LIBRARY", "Knowledge identities must be retired rather than deleted.");
  if (removed.length) await tx.delete(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subject.id), inArray(entities.id, removed.map(r => r.id))));
  const links = after.filter(r => changedIDs.has(r.id)).flatMap(r => references(r).map(ref => ({ userId, subjectId: subject.id, fromId: r.id, toId: ref.id, field: ref.field })));
  for (let offset = 0; offset < links.length; offset += 1000) await tx.insert(entityLinks).values(links.slice(offset, offset + 1000)).onConflictDoNothing();
  await tx.insert(revisions).values({ id: revisionID, userId, subjectId: subject.id, parentId: subject.revisionId, operationId: operationID, origin, title,
    summary: changes.length ? `${changes.length} library ${changes.length === 1 ? "change" : "changes"}` : title, changes, manifest, undoesRevisionId: undoesRevisionID });
  const version = subject.version + 1;
  await tx.update(subjects).set({ revisionId: revisionID, version, updatedAt: new Date() }).where(and(eq(subjects.userId, userId), eq(subjects.id, subject.id)));
  // Organizational changes do not invalidate independently verified knowledge.
  const changedConcepts = new Set(changes.filter(c => (c.after ?? c.before)?.kind === "concept" && ["name", "aliases", "explanation", "reviewNote"].some(field => canonical(c.before?.fields[field] ?? null) !== canonical(c.after?.fields[field] ?? null))).map(c => (c.after ?? c.before)!.id));
  const changedMaterial = new Set(changes.filter(c => ["fact", "connection"].includes((c.after ?? c.before)!.kind)).map(c => (c.after ?? c.before)!.id));
  for (const record of after) if (["fact", "connection"].includes(record.kind) && [record.fields.conceptID, record.fields.fromConceptID, record.fields.toConceptID].some(id => typeof id === "string" && changedConcepts.has(id))) changedMaterial.add(record.id);
  const withdrawn = withdrawnEvidence(changes);
  if (withdrawn.size || archivedSource) {
    for (const id of restrictedClaims(after, ref => ref.sourceID !== archivedSource &&
      !withdrawn.has(evidenceKey(ref.sourceID, ref.segmentID)))) changedMaterial.add(id);
    // Connection context and merged duplicate evidence live in the bank,
    // even when the corresponding claim never cited that passage itself.
    const keys = JSON.stringify(Object.fromEntries([...withdrawn].map(key => [key, true])));
    const affected = await tx.select({ id: recallMaterials.entityId }).from(recallMaterials)
      .where(and(eq(recallMaterials.userId, userId), eq(recallMaterials.subjectId, subject.id),
        sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${recallMaterials.snapshot}->'evidence') e
          WHERE e->>'sourceID' = ${archivedSource ?? null}
          OR ${keys}::jsonb ? ((e->>'sourceID') || '/' || (e->>'segmentID')))`));
    for (const { id } of affected) changedMaterial.add(id);
  }
  await tx.update(recallMaterials).set({ revisionId: revisionID }).where(and(eq(recallMaterials.userId, userId), eq(recallMaterials.subjectId, subject.id)));
  if (changedMaterial.size) await tx.update(recallMaterials).set({ status: "stale" }).where(and(eq(recallMaterials.userId, userId), eq(recallMaterials.subjectId, subject.id), inArray(recallMaterials.entityId, [...changedMaterial])));
  const retired = after.filter(r => r.isRetired && ["fact", "connection"].includes(r.kind)).map(r => r.id);
  if (retired.length) await tx.update(recallTargets).set({ retired: true, version: sql`${recallTargets.version}+1` }).where(and(eq(recallTargets.userId, userId), eq(recallTargets.subjectId, subject.id), inArray(recallTargets.materialId, retired)));
  await invalidateObjectives(tx, userId, subject.id, revisionID, before, after, changes, withdrawn);
  await invalidate(tx, userId, "library", subject.id, version);
  return { revisionID, version };
}

export class LibraryService {
  constructor(readonly db: Database, readonly files = new FileStore()) {}
  async undoSuggestion(userId: string, subjectID: string, entityID: string, sourceID: string, operationID: string, version: number, wordingIndex: number | null) {
    return mutation(this.db, userId, operationID, { action: "undoSavedSuggestion", subjectID, entityID, sourceID, version, wordingIndex }, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true); expected(subject.version, version);
      const before = await snapshot(tx, userId, subjectID), after = structuredClone(before), record = requireValue(after.find(r => r.id === entityID && r.kind === "concept" && !r.isRetired));
      const wordings = jsonArray(record.fields.wordings);
      let suggestion: JSONObject;
      if (wordingIndex !== null) {
        const wording = jsonObject(requireValue(wordings[wordingIndex]));
        if (wording.sourceID !== sourceID) throw new DomainError("SUGGESTION_CHANGED", "This saved suggestion changed. Refresh before undoing it.", 409);
        suggestion = jsonObject(wording.resolutionSuggestion);
      } else {
        if (!jsonArray(record.fields.sourceIDs).includes(sourceID)) throw new DomainError("SUGGESTION_UNAVAILABLE", "This source does not belong to the saved concept.");
        suggestion = jsonObject(record.fields.resolutionSuggestion);
      }
      if (suggestion.status !== "applied") throw new DomainError("SUGGESTION_CHANGED", "This suggestion has already been changed.", 409);
      if ((suggestion.changedLibraryName === true || wordingIndex === null && jsonArray(record.fields.sourceIDs).length === 1) && record.fields.name === suggestion.suggestedName && typeof suggestion.previousName === "string") record.fields.name = suggestion.previousName;
      suggestion.status = "dismissed"; record.protectedFields = [...new Set([...record.protectedFields, "name"])];
      if (wordingIndex !== null) record.fields.wordings = wordings;
      const top = jsonObject(record.fields.resolutionSuggestion ?? {});
      if (top.status === "applied" && top.suggestedName === suggestion.suggestedName && top.previousName === suggestion.previousName) top.status = "dismissed";
      return writeRevision(tx, userId, subject, operationID, before, after, "edit", "Undid an AI suggestion");
    });
  }
  async list(userId: string, cursor?: string, limit = 50): Promise<Page<Subject>> {
    const rows = await this.db.select().from(subjects).where(and(eq(subjects.userId, userId), cursor ? gt(subjects.id, cursor) : undefined)).orderBy(asc(subjects.id)).limit(limit + 1);
    return { items: rows.slice(0, limit).map(subjectDTO), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
  }
  async subject(userId: string, id: string) { return subjectDTO(await ownedSubject(this.db, userId, id)); }
  async entry(userId: string, subjectID: string, entityID: string) {
    await ownedSubject(this.db, userId, subjectID);
    return requireValue((await this.db.select().from(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectID), eq(entities.id, entityID), sql`${entities.kind} <> 'material'`)))[0]).record;
  }
  // The caller holds the subject lock. Keep earlier course notes and
  // progress intact when publishing more of the course in a later revision.
  async publishCourse(tx: Transaction, subject: typeof subjects.$inferSelect, before: LibraryEntity[], course?: CourseID) {
    const { userId, id } = subject;
    const { courseTitle, sourceID, records, goals, passages: notes, document } = prepareCourse(id, before, course);
    if (!records.length) return;
    const added = records.filter(r => r.kind === "topic" && r.fields.courseID).map(r => stringValue(r.fields.name));
    const title = !before.length ? courseTitle : added.length === 1 ? added[0]!
      : courseTitle + " · Topics " + added.map(name => name.split(" ")[0]).join(", ");
    const stored = await this.files.put(Buffer.from(document));
    await tx.insert(sources).values({ id:sourceID, userId, subjectId:id, title:`Knowledge · ${title} course notes`,
      kind:"markdown", status:"ready", storageKey:stored.key, digest:stored.digest, byteCount:stored.byteCount });
    await tx.insert(passages).values(notes.map((note,ordinal) => ({...note, ordinal, userId, subjectId:id, sourceId:sourceID})));
    const revision = await writeRevision(tx,userId,subject,randomUUID(),before,[...before,...records],"baseline","Added " + title);
    // writeRevision created these groups in this transaction. Publish only
    // the new concepts, without queuing an import or a model call.
    for (const record of records.filter(r => r.kind === "concept")) {
      const objectives = goals.filter(g => g.conceptID === record.id);
      const signature = hash(objectives);
      const part: ObjectivePart = {signature, objectives, units:{}, bindings:{}, unresolved:[]};
      await tx.update(objectiveGroups).set({ signature, status:objectives.length ? "ready" : "empty",
        data:jsonObject({policy:objectivePolicy, stamp:revision.revisionID, parts:objectives.length ? [part] : []}) })
        .where(and(eq(objectiveGroups.userId,userId),eq(objectiveGroups.subjectId,id),eq(objectiveGroups.conceptId,record.id)));
    }
    return revision;
  }
  async create(userId: string, operationID: string, name: string, course?: CourseID) {
    return mutation(this.db, userId, operationID, { action: "createSubject", name, ...(course && { course }) }, async tx => {
      const normalized = normalizeName(name); if (!normalized || name.trim().length > 160) throw new DomainError("INVALID_NAME", "Give this subject a name of at most 160 characters.");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ":subjects"}, 0))`);
      if ((await tx.select().from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.normalizedName, normalized)))).length) throw new DomainError("DUPLICATE_NAME", "A subject with this name already exists.", 409);
      const id = randomUUID(), revisionId = randomUUID();
      const row = requireValue((await tx.insert(subjects).values({ id, userId, name: name.trim(), normalizedName: normalized, revisionId }).returning())[0]);
      await tx.insert(revisions).values({ id: revisionId, userId, subjectId: id, operationId: operationID, origin: "baseline", title: "Created subject", summary: "Created subject", manifest: {}, changes: [] });
      if (course !== undefined) {
        const revision = requireValue(await this.publishCourse(tx,row,[],course));
        row.revisionId = revision.revisionID;
        row.version = revision.version;
      }
      await invalidate(tx, userId, "subjects", id, row.version);
      return { subject: subjectDTO(row) as unknown as JSONObject };
    });
  }
  async rename(userId: string, id: string, operationID: string, version: number, name: string) {
    return mutation(this.db, userId, operationID, { action: "renameSubject", subjectID: id, version, name }, async tx => {
      const subject = await ownedSubject(tx, userId, id, true); expected(subject.version, version);
      const normalized = normalizeName(name); if (!normalized || name.trim().length > 160) throw new DomainError("INVALID_NAME", "Give this subject a name of at most 160 characters.");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ":subjects"}, 0))`);
      const duplicate = (await tx.select().from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.normalizedName, normalized)))).some(s => s.id !== id);
      if (duplicate) throw new DomainError("DUPLICATE_NAME", "A subject with this name already exists.", 409);
      const records = await snapshot(tx, userId, id);
      const result = await writeRevision(tx, userId, subject, operationID, records, records, "manual", `Renamed “${subject.name}” to “${name.trim()}”`);
      await tx.update(subjects).set({ name: name.trim(), normalizedName: normalized }).where(and(eq(subjects.userId, userId), eq(subjects.id, id)));
      return { ...result, name: name.trim() };
    });
  }
  async delete(userId: string, id: string, operationID: string, version: number) {
    return mutation(this.db, userId, operationID, { action: "deleteSubject", id, version }, async tx => {
      const subject = await ownedSubject(tx, userId, id, true); expected(subject.version, version);
      await tx.update(operations).set({ subjectId: null, response: { resourceDeleted: true }, leaseId: null, leaseExpiresAt: null }).where(and(eq(operations.userId, userId), eq(operations.subjectId, id)));
      const files = await tx.selectDistinct({ key: sources.storageKey }).from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, id)));
      // A file is shared only within this locked subject. All its readings go together.
      for (const file of files) await queueSourceFileCleanup(tx, file.key);
      // Explicit dependent order also handles references preserved within revision history.
      for (const table of [learningEvents, recallSessions, recallTargets, recallMaterials, pendingDecisions, jobs, imports, entityLinks, entities, revisions, passages, sources]) {
        await tx.delete(table).where(and(eq(table.userId, userId), eq(table.subjectId, id)));
      }
      await tx.delete(entityVersions).where(and(eq(entityVersions.userId, userId), sql`${entityVersions.payload}->>'subjectID'=${id}`));
      await tx.delete(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, id)));
      await invalidate(tx, userId, "subjects", id, version + 1);
      return { deleted: true };
    });
  }
  async entries(userId: string, subjectID: string, kind?: EntityKind, cursor?: string, limit = 100, search?: string) {
    await ownedSubject(this.db, userId, subjectID);
    const rows = await this.db.select().from(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectID),
      sql`${entities.kind} <> 'material'`, kind ? eq(entities.kind, kind) : undefined, cursor ? gt(entities.id, cursor) : undefined,
      search ? sql`${entities.record}::text ILIKE ${"%" + search.replace(/[\\%_]/g, "\\$&") + "%"}` : undefined)).orderBy(asc(entities.id)).limit(limit + 1);
    return { items: rows.slice(0, limit).map(r => r.record), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
  }
  async edit(userId: string, subjectID: string, entityID: string, operationID: string, version: number, fields: JSONObject) {
    return mutation(this.db, userId, operationID, { action: "editEntity", subjectID, entityID, version, fields }, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true); expected(subject.version, version);
      const before = await snapshot(tx, userId, subjectID), record = requireValue(before.find(r => r.id === entityID));
      if (record.isRetired || record.kind === "material" || Object.keys(fields).some(key => !editable[record.kind].has(key))) throw new DomainError("INVALID_EDIT", "This field cannot be changed here.");
      for (const [field, value] of Object.entries(fields)) {
        const validator = field === "aliases" ? z.array(z.string().min(1).max(240)).max(100) : ["parentID", "topicID"].includes(field) ? z.uuid().nullable() : field === "sortOrder" ? z.number().int().nonnegative().max(1_000_000) : field === "isLocked" ? z.boolean() : field === "reviewNote" ? z.string().max(30_000).nullable() : z.string().min(1).max(30_000);
        if (!validator.safeParse(value).success) throw new DomainError("INVALID_EDIT", "This field has an invalid value.");
        if (["name", "statement", "explanation"].includes(field) && (typeof value !== "string" || !value.trim())) throw new DomainError("INVALID_EDIT", "This field cannot be empty.");
        if (typeof value === "string" && value.length > 30_000) throw new DomainError("INVALID_EDIT", "This field is too long.");
      }
      const after = before.map(r => r.id !== entityID ? r : { ...r, fields: { ...r.fields, ...fields }, protectedFields: [...new Set([...r.protectedFields, ...Object.keys(fields)])].sort() });
      return writeRevision(tx, userId, subject, operationID, before, after, "manual", "Edited " + record.kind);
    });
  }
  async history(userId: string, subjectID: string, cursor?: string, limit = 50): Promise<Page<RevisionSummary>> {
    await ownedSubject(this.db, userId, subjectID);
    const rows = await this.db.select({ id: revisions.id, subjectId: revisions.subjectId, parentId: revisions.parentId, operationId: revisions.operationId,
      origin: revisions.origin, title: revisions.title, summary: revisions.summary, createdAt: revisions.createdAt, undoesRevisionId: revisions.undoesRevisionId }).from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), cursor ? sql`(${revisions.createdAt},${revisions.id}) < (SELECT created_at,id FROM knowledge.subject_revisions WHERE user_id=${userId} AND subject_id=${subjectID} AND id=${cursor})` : undefined)).orderBy(desc(revisions.createdAt), desc(revisions.id)).limit(limit + 1);
    return { items: rows.slice(0, limit).map(r => ({ id: r.id, subjectID: r.subjectId, parentID: r.parentId, operationID: r.operationId, origin: r.origin, title: r.title, summary: r.summary, createdAt: r.createdAt.toISOString(), undoesRevisionID: r.undoesRevisionId })), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
  }
  async move(userId: string, subjectID: string, conceptID: string, operationID: string, version: number, topicID: string | null, locked: boolean) {
    return mutation(this.db, userId, operationID, { action: "moveConcept", subjectID, conceptID, version, topicID, locked }, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true); expected(subject.version, version);
      const before = await snapshot(tx, userId, subjectID);
      if (!before.some(r => r.id === conceptID && r.kind === "concept" && !r.isRetired) || (topicID && !before.some(r => r.id === topicID && r.kind === "topic" && !r.isRetired))) throw new DomainError("INVALID_PLACEMENT", "Choose an active concept and topic in this subject.");
      const previous = before.find(r => r.kind === "placement" && r.fields.conceptID === conceptID && !r.isRetired);
      const placement: LibraryEntity = { id: previous?.id ?? randomUUID(), subjectID, kind: "placement", fields: { conceptID, topicID, isLocked: locked, reason: null }, protectedFields: locked ? ["topicID", "isLocked"] : [], isRetired: false, redirectID: null };
      const after = [...before.filter(r => r.id !== placement.id), placement];
      return writeRevision(tx, userId, subject, operationID, before, after, "manual", "Moved a concept");
    });
  }
  async revision(userId: string, subjectID: string, revisionID: string): Promise<Revision> {
    const r = requireValue((await this.db.select().from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), eq(revisions.id, revisionID))))[0]);
    const ids = new Set(r.changes.flatMap(change => [change.before, change.after].flatMap(record => record ? ["conceptID", "fromConceptID", "toConceptID", "topicID", "parentID"].flatMap(field => typeof record.fields[field] === "string" ? [record.fields[field] as string] : []) : [])));
    const hashes = Object.entries(r.manifest).filter(([key]) => ids.has(key.slice(key.indexOf("/") + 1))).map(([, hash]) => hash);
    const versions = hashes.length ? await this.db.select().from(entityVersions).where(and(eq(entityVersions.userId, userId), inArray(entityVersions.hash, hashes))) : [];
    const names = Object.fromEntries(versions.filter(v => v.payload.subjectID === subjectID && typeof v.payload.fields.name === "string").map(v => [v.payload.id, stringValue(v.payload.fields.name)]));
    const undone = (await this.db.select({ id: revisions.id }).from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), eq(revisions.undoesRevisionId, revisionID))).limit(1))[0];
    const undoJob = (await this.db.select({ id: jobs.id, version: jobs.version, status: jobs.status, error: jobs.error, progress: jobs.progress }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.subjectId, subjectID), eq(jobs.kind, "prepareUndo"), sql`${jobs.input}->>'revisionID'=${revisionID}`)).orderBy(desc(jobs.updatedAt), desc(jobs.id)).limit(1))[0];
    const undoDecision = (await this.db.select().from(pendingDecisions).where(and(eq(pendingDecisions.userId, userId), eq(pendingDecisions.subjectId, subjectID), sql`${pendingDecisions.state}->>'revisionID'=${revisionID}`)).limit(1))[0];
    return { id: r.id, subjectID: r.subjectId, parentID: r.parentId, operationID: r.operationId, origin: r.origin, title: r.title, summary: r.summary, createdAt: r.createdAt.toISOString(), changes: r.changes.filter(c => (c.after ?? c.before)?.kind !== "material"), undoesRevisionID: r.undoesRevisionId, names,
      isUndone: !!undone, undoDecision: undoDecision?.state ?? null, undoJob: undoJob ? { id: undoJob.id, version: undoJob.version, status: undoJob.status as NonNullable<Revision["undoJob"]>["status"], error: undoJob.error, progress: undoJob.progress } : null };

  }
  async undo(userId: string, subjectID: string, revisionID: string, operationID: string, version: number, choices: Record<string, "current" | "incoming"> = {}) {
    return mutation(this.db, userId, operationID, { action: "undo", subjectID, revisionID, version, choices }, async tx => {
      const subject = await ownedSubject(tx, userId, subjectID, true); expected(subject.version, version);
      const revision = await this.revision(userId, subjectID, revisionID);
      if (revision.origin !== "import") throw new DomainError("INVALID_UNDO", "Only saved imports can be undone.");
      if (revision.isUndone) return { undone: true };
      if (revision.undoJob && ["queued", "running", "paused", "blocked"].includes(revision.undoJob.status)) return { jobID: revision.undoJob.id };
      const job = requireValue((await tx.insert(jobs).values({ userId, subjectId: subjectID, kind: "prepareUndo", input: { revisionID, operationID, version, choices } }).returning())[0]);
      await invalidate(tx, userId, "jobs", subjectID, job.version); return { jobID: job.id };
    });
  }
  async processUndo(job: ClaimedJob, queue: JobQueue) {
    await queue.complete(job, async tx => {
      const userId = job.userId, subjectID = job.subjectId, revisionID = stringValue(job.input.revisionID), operationID = stringValue(job.input.operationID);
      const choices = jsonObject(job.input.choices), subject = await ownedSubject(tx, userId, subjectID, true); expected(subject.version, Number(job.input.version));
      const revision = requireValue((await tx.select().from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), eq(revisions.id, revisionID))))[0]);
      if (revision.origin !== "import") throw new DomainError("INVALID_UNDO", "Only saved imports can be undone.");
      const already = (await tx.select().from(revisions).where(and(eq(revisions.userId, userId), eq(revisions.subjectId, subjectID), eq(revisions.undoesRevisionId, revisionID))))[0];
      if (already) { await tx.update(jobs).set({ progress: { stage: "completed", result: { revisionID: already.id, version: subject.version } } }).where(eq(jobs.id, job.id)); return; }
      const before = await snapshot(tx, userId, subjectID), map = new Map(before.map(r => [r.id, structuredClone(r)]));
      const conflicts: JSONObject[] = [];
      // An edited item may still need a table, its topic or another
      // continuation from the very same import. Keep those dependencies
      // transitively, even when the table preceded the edit in source order.
      const created = new Map(revision.changes.flatMap(c => !c.before && c.after ? [[c.after.id, c.after] as const] : []));
      const keep = new Set<string>();
      const pending = before.filter(r => !r.isRetired && r.kind === "material" &&
        (!created.has(r.id) || canonical(r) !== canonical(created.get(r.id))));
      while (pending.length) {
        for (const { id } of references(pending.pop()!)) {
          const dependency = map.get(id);
          if (!created.has(id) || !dependency || keep.has(id)) continue;
          keep.add(id);
          pending.push(dependency);
        }
      }
      for (const change of revision.changes) {
        const id = (change.after ?? change.before)!.id, current = map.get(id);
        if (!current) continue;
        if (!change.before) {
          const dependedOn = before.some(r => r.id !== id && !r.isRetired && references(r).some(ref => ref.id === id) && !revision.changes.some(c => c.after?.id === r.id && !c.before));
          if (!keep.has(id) && !dependedOn && canonical(current) === canonical(change.after)) map.set(id, { ...current, isRetired: true });
          continue;
        }
        // Boundaries, links and visibility form one reading. Never publish
        // protected parts in a generic field conflict or undo a later edit.
        if (current.kind === "material") {
          if (canonical(current) === canonical(change.after)) map.set(id, structuredClone(change.before));
          continue;
        }
        for (const field of new Set([...Object.keys(change.before.fields), ...Object.keys(change.after?.fields ?? {})])) {
          const old = change.before.fields[field] ?? null, applied = change.after?.fields[field] ?? null, now = current.fields[field] ?? null;
          if (canonical(old) === canonical(applied)) continue;
          if (canonical(now) === canonical(applied)) current.fields[field] = old;
          else if (canonical(now) !== canonical(old)) {
            const key = id + "/" + field;
            if (choices[key] === "incoming") current.fields[field] = old;
            else if (choices[key] !== "current") conflicts.push({ id: key, entityID: id, field, current: now, incoming: old });
          }
        }
      }
      await tx.delete(pendingDecisions).where(and(eq(pendingDecisions.userId, userId), eq(pendingDecisions.subjectId, subjectID), sql`${pendingDecisions.state}->>'revisionID'=${revisionID}`));
      if (conflicts.length) {
        await tx.insert(pendingDecisions).values({ userId, subjectId: subjectID, state: { kind: "undo", revisionID, subjectVersion: subject.version, conflicts } });
        await tx.update(jobs).set({ progress: { stage: "review", result: { conflicts, version: subject.version } } }).where(eq(jobs.id, job.id));
        await invalidate(tx, userId, "decisions", subjectID, subject.version); return;
      }
      const result = await writeRevision(tx, userId, subject, operationID, before, [...map.values()], "undo", "Undid import", revisionID);
      await tx.update(jobs).set({ progress: { stage: "completed", result } }).where(eq(jobs.id, job.id));
    });
  }
}
