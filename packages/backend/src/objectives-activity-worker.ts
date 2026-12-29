import { and, eq, inArray, sql } from "drizzle-orm";
import type { JSONObject, ObjectiveActivity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { hash, invalidate, jsonArray, jsonObject, ownedSubject, requireValue } from "./core.js";
import type { Transaction } from "./database.js";
import { importMetrics, withImportBatch } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { prepareActivities, type PreparedActivity } from "./objectives-activities.js";
import { objectiveMaterial } from "./objectives-worker.js";
import { objectiveInputs, objectivePolicy, visibleObjectives, type ObjectivePart } from "./objectives-design.js";
import { entities, jobs, objectiveGroups, sources } from "./schema.js";
import { readTutorMaterial, type TutorMaterial } from "./tutor-material.js";

type Target = { conceptID: string; key: string; prior: string };
type Updates = { openings: Record<string, ObjectiveActivity>; teaching: Record<string, TutorMaterial> };

// Use the original published goal, including merged evidence, as the key.
// The optional replacement is never part of a goal or a session identity.
export async function activityTargets(tx: Transaction, userId: string, subjectId: string, ids: string[]) {
  const rows = await tx.select({ conceptID: objectiveGroups.conceptId,
    topic: sql<string>`${entities.record}->'fields'->>'name'`,
    stamp: sql<string>`${objectiveGroups.data}->>'stamp'`,
    hidden: sql<JSONObject>`coalesce(${objectiveGroups.data}->'hidden', '{}'::jsonb)`,
    openings: sql<JSONObject>`coalesce(${objectiveGroups.data}->'openings', '{}'::jsonb)`,
    teaching: sql<JSONObject>`coalesce(${objectiveGroups.data}->'teaching', '{}'::jsonb)`,
    parts: sql<ObjectivePart[]>`coalesce(${objectiveGroups.data}->'parts', '[]'::jsonb)`,
  }).from(objectiveGroups).innerJoin(entities, and(eq(entities.userId, objectiveGroups.userId),
    eq(entities.subjectId, objectiveGroups.subjectId), eq(entities.id, objectiveGroups.conceptId)))
    .where(and(eq(objectiveGroups.userId, userId), eq(objectiveGroups.subjectId, subjectId),
      inArray(objectiveGroups.conceptId, ids), inArray(objectiveGroups.status, ["ready", "needsReview"]),
      sql`${objectiveGroups.data}->>'policy' = ${objectivePolicy}`, eq(entities.kind, "concept"),
      sql`${entities.record}->>'isRetired' = 'false'`)).orderBy(objectiveGroups.conceptId);
  const allowed = (await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, userId),
    eq(sources.subjectId, subjectId), eq(sources.status, "ready"), eq(sources.archived, false)))).map(s => s.id);
  if (!rows.length || !allowed.length) return [];
  const { records, originals } = await objectiveMaterial(tx, { userId, subjectId }, ids, { sourceIDs: allowed });
  const history = new Map(rows.map(r => [r.conceptID, { parts: r.parts, hidden: r.hidden, resuming: false, recheck: [], identities: {} }]));
  const approved = new Set(objectiveInputs(ids, records, originals, history)
    .flatMap(g => visibleObjectives(g.accepted, history.get(g.conceptID)?.hidden ?? {}).map(hash)));
  return rows.flatMap(({ conceptID, topic, stamp, parts, hidden, openings, teaching }) => visibleObjectives(parts, hidden).flatMap(goal => {
    const key = hash(goal);
    if (!stamp || goal.conceptID !== conceptID || !goal.criteria.length ||
      !goal.criteria.every(c => c.evidence.length) || !approved.has(key)) return [];
    const opening = openings[key] ?? null;
    // Keep existing queued targets compatible when no teaching choices were saved.
    const prior = hash(teaching[key] ? [opening, teaching[key]] : opening);
    return [{ conceptID, topic, stamp, goal, key, prior, hasOpening: Boolean(opening || goal.openingActivity),
      hasTeaching: Boolean(readTutorMaterial(teaching[key], goal)) }];
  }));
}

// The manifest contains only IDs and fingerprints. Re-resolve the exact
// authorized goals before each request and again inside the checkpoint.
export async function refreshActivities(ai: AIService, queue: JobQueue, job: ClaimedJob, signal: AbortSignal) {
  const { userId, subjectId } = job, selection = requireValue(job.selection);
  const scope = jsonObject(job.input.scope), targets = jsonArray(job.input.targets) as Target[];
  let completed = Number(job.checkpoint.completed ?? 0);
  while (completed < targets.length) {
    signal.throwIfAborted();
    const batch = targets.slice(completed, completed + 6);
    const ids = [...new Set(batch.map(t => t.conceptID))];
    const load = async (tx: Transaction) => {
      if ((await ownedSubject(tx, userId, subjectId)).revisionId !== job.input.revisionID) return null;
      const available = await activityTargets(tx, userId, subjectId, ids);
      return available.filter(g => g.stamp === scope[g.conceptID] && batch.some(t =>
        t.conceptID === g.conceptID && t.key === g.key && t.prior === g.prior));
    };
    const live = await queue.fenced(job, load);
    const current = () => queue.fenced(job, async tx => {
      const fresh = await load(tx);
      return !!fresh && !!live && live.every(g => fresh.some(f => f.key === g.key));
    });
    const checked = live?.length ? await withImportBatch(Math.floor(completed / 6), () =>
      prepareActivities(ai, userId, selection, live.map(g => g.goal), signal, current,
        new Map(live.map(g => [g.conceptID, g.topic])))) : new Map<string, PreparedActivity>();
    signal.throwIfAborted();
    completed = await queue.fenced(job, async (tx, row) => {
      const fresh = await load(tx), updates = new Map<string, Updates>();
      const next = fresh ? completed + batch.length : targets.length;
      let refreshed = 0, teachingPrepared = 0, accepted = 0;
      for (const { conceptID, key, hasOpening, hasTeaching } of fresh ?? []) {
        const prepared = checked.get(key);
        if (!prepared) continue;
        const update: Updates = updates.get(conceptID) ?? { openings: {}, teaching: {} };
        const fill = job.input.fillMissing === true;
        if (prepared.opening && !(fill && hasOpening)) { update.openings[key] = prepared.opening; refreshed++; }
        if (prepared.teaching && !(fill && hasTeaching)) { update.teaching[key] = prepared.teaching; teachingPrepared++; }
        if (!update.openings[key] && !update.teaching[key]) continue;
        updates.set(conceptID, update);
        accepted++;
      }
      // The fence holds the subject lock for this short transaction. Merge
      // only the verified results, leaving rejected and unrelated entries intact.
      for (const [id, { openings, teaching }] of updates) {
        await tx.update(objectiveGroups).set({ updatedAt: new Date(),
          data: sql`jsonb_set(jsonb_set(${objectiveGroups.data}, '{openings}',
            coalesce(${objectiveGroups.data}->'openings', '{}'::jsonb) || ${JSON.stringify(openings)}::jsonb),
            '{teaching}', coalesce(${objectiveGroups.data}->'teaching', '{}'::jsonb) || ${JSON.stringify(teaching)}::jsonb)`,
        }).where(and(eq(objectiveGroups.userId, userId), eq(objectiveGroups.subjectId, subjectId),
          eq(objectiveGroups.conceptId, id), sql`${objectiveGroups.data}->>'stamp' = ${scope[id]}`));
      }
      const eligible = fresh?.length ?? 0, version = row.version + 1;
      const progress = { ...row.progress, completed: next, refreshed: Number(row.progress.refreshed ?? 0) + refreshed,
        teachingPrepared: Number(row.progress.teachingPrepared ?? 0) + teachingPrepared,
        issues: Number(row.progress.issues ?? 0) + eligible - accepted,
        superseded: Number(row.progress.superseded ?? 0) + next - completed - eligible, ...importMetrics() };
      await tx.update(jobs).set({ progress, checkpoint: { completed: next }, version, updatedAt: new Date() }).where(eq(jobs.id, job.id));
      await invalidate(tx, userId, "objectiveProgress", subjectId, version);
      if (accepted) await invalidate(tx, userId, "objectives", subjectId, version);
      return next;
    }, "checkpoint");
    if (completed < targets.length && await queue.yieldToForeground(job)) return;
  }
  signal.throwIfAborted();
  await queue.complete(job, async () => {});
}
