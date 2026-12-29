import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { invalidate } from "./core.js";
import { entities, entityVersions, fileCleanup, imports, jobs, learningEvents, objectiveGroups, operations, pendingDecisions, materialSessions, practiceSessions, recallMaterials, recallSessions, revisions, sources, studyResources, tutorSessions, tutorTurns } from "./schema.js";

/** Called after discarding a draft, with its owned subject locked in the same transaction. */
export async function removeUnusedImportSource(tx: Transaction, userId: string, subjectID: string, sourceID: string) {
  const source = (await tx.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID), eq(sources.id, sourceID))).for("update"))[0];
  if (!source) return false;
  // Match the complete JSON string value, not a UUID substring. Conservatively retain
  // any reference, including retired knowledge, immutable versions and learning history.
  // rereadOf is provenance only. The new source references the file directly.
  const reference = '%"' + sourceID + '"%';
  const [usage] = await tx.select({ retained: sql<boolean>`
    EXISTS(SELECT 1 FROM ${imports} WHERE ${imports.userId}=${userId} AND
      (${imports.sourceId}=${sourceID} OR ${imports.draft}::text LIKE ${reference} OR ${imports.checkpoint}::text LIKE ${reference}))
    OR EXISTS(SELECT 1 FROM ${entities} WHERE ${entities.userId}=${userId} AND ${entities.record}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${entityVersions} WHERE ${entityVersions.userId}=${userId} AND ${entityVersions.payload}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${revisions} WHERE ${revisions.userId}=${userId} AND ${revisions.changes}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${recallMaterials} WHERE ${recallMaterials.userId}=${userId} AND
      (${recallMaterials.snapshot}::text LIKE ${reference} OR ${recallMaterials.bank}::text LIKE ${reference}))
    OR EXISTS(SELECT 1 FROM ${recallSessions} WHERE ${recallSessions.userId}=${userId} AND ${recallSessions.state}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${learningEvents} WHERE ${learningEvents.userId}=${userId} AND ${learningEvents.payload}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${materialSessions} WHERE ${materialSessions.userId}=${userId} AND ${materialSessions.subjectId}=${subjectID} AND ${materialSessions.state}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${practiceSessions} WHERE ${practiceSessions.userId}=${userId} AND ${practiceSessions.subjectId}=${subjectID} AND ${practiceSessions.state}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${tutorSessions} WHERE ${tutorSessions.userId}=${userId} AND ${tutorSessions.subjectId}=${subjectID} AND ${tutorSessions.state}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${tutorTurns} WHERE ${tutorTurns.userId}=${userId} AND ${tutorTurns.subjectId}=${subjectID} AND ${tutorTurns.payload}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${objectiveGroups} WHERE ${objectiveGroups.userId}=${userId} AND ${objectiveGroups.data}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${studyResources} WHERE ${studyResources.userId}=${userId} AND ${studyResources.subjectId}=${subjectID}
      AND ${studyResources.requirement}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${pendingDecisions} WHERE ${pendingDecisions.userId}=${userId} AND ${pendingDecisions.state}::text LIKE ${reference})
    OR EXISTS(SELECT 1 FROM ${jobs} WHERE ${jobs.userId}=${userId} AND ${jobs.kind}<>'extract' AND
      ((CASE WHEN ${jobs.kind}='import' THEN ${jobs.input} - 'rereadOf' ELSE ${jobs.input} END)::text LIKE ${reference}
        OR ${jobs.checkpoint}::text LIKE ${reference}))
  ` }).from(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID), eq(sources.id, sourceID))).limit(1);
  if (!usage || usage.retained) return false;
  // Removing source extraction jobs fences any late extraction/checkpoint writes.
  await tx.delete(jobs).where(and(eq(jobs.userId, userId), eq(jobs.subjectId, subjectID), sql`${jobs.input}->>'sourceID'=${sourceID}`));
  await tx.update(operations).set({ response: { resourceDeleted: true }, leaseId: null, leaseExpiresAt: null })
    .where(and(eq(operations.userId, userId), sql`${operations.response}->>'sourceID'=${sourceID}`));
  await tx.delete(sources).where(and(eq(sources.userId, userId), eq(sources.subjectId, subjectID), eq(sources.id, sourceID)));
  // Include archived and in-progress readings. Start the retention window
  // only when the last source referencing this file disappears.
  const [remaining] = await tx.select({ id: sources.id }).from(sources).where(eq(sources.storageKey, source.storageKey)).limit(1);
  if (!remaining) await queueSourceFileCleanup(tx, source.storageKey);
  await invalidate(tx, userId, "sources", subjectID, 1);
  await invalidate(tx, userId, "jobs", subjectID, 1);
  return true;
}

export async function queueSourceFileCleanup(tx: Transaction, storageKey: string) {
  const after = new Date(Date.now() + 86_400_000);
  await tx.insert(fileCleanup).values({ storageKey, after }).onConflictDoUpdate({ target: fileCleanup.storageKey, set: { after } });
}
