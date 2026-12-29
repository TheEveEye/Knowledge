import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { JSONObject, LearningObjective, LibraryEntity, SourceReading } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { Database, Transaction } from "./database.js";
import { loadMaterialEvidence } from "./material-evidence.js";
import { divider } from "./document-tables.js";
import { hash, invalidate, jsonArray, jsonObject, ownedSubject, requireValue, stringValue } from "./core.js";
import { importMetrics, recordImportReuse, withImportBatch, withImportStage } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { designObjectives, objectiveInputs, objectivePolicy, objectiveText, recordObjectives, sourceKey, visibleObjectives, type ObjectiveGroup, type ObjectiveHistory, type ObjectiveInput } from "./objectives-design.js";
import { attachReadings, type ReadingContext } from "./objective-readings.js";
import { entities, jobs, objectiveGroups, passages, recallMaterials, sources, subjects } from "./schema.js";
import { asJSON } from "./structured.js";
import { publishResources, type ResourceDraft } from "./study-resources.js";
import { readTutorMaterial } from "./tutor-material.js";

type Scope = Record<string, string>;
type Prepared = { openings: JSONObject; teaching: JSONObject };
type StoredHistory = Pick<ObjectiveHistory, "parts" | "recheck"> & Partial<Pick<ObjectiveHistory, "identities"> & Prepared>;
type Owner = Pick<ClaimedJob, "userId" | "subjectId">;
const active = (job: Owner) => and(eq(entities.userId, job.userId), eq(entities.subjectId, job.subjectId),
  sql`${entities.record}->>'isRetired' = 'false'`);
const groupScope = (job: ClaimedJob) => and(eq(objectiveGroups.userId, job.userId), eq(objectiveGroups.subjectId, job.subjectId));

// The same active subtree defines a scoped request and the priority order
// of ordinary subject-wide work. A queued job may outlive its priority topic.
export async function objectiveTopicConcepts(tx: Transaction, userId: string, subjectID: string, topic: string) {
  const rows = await tx.select({ id: entities.id, kind: entities.kind,
    parentID: sql<string | null>`${entities.record}->'fields'->>'parentID'`,
    topicID: sql<string | null>`${entities.record}->'fields'->>'topicID'`,
    conceptID: sql<string | null>`${entities.record}->'fields'->>'conceptID'`,
  }).from(entities)
    .where(and(active({ userId, subjectId: subjectID }), inArray(entities.kind, ["topic", "placement"])));
  const parents = new Map(rows.filter(r => r.kind === "topic").map(r => [r.id, r.parentID]));
  if (!parents.has(topic)) return null;
  const members = new Set<string>();
  for (const row of rows) if (row.kind === "placement" && row.conceptID) {
    let id = row.topicID;
    for (let depth = 0; id && depth < 3; depth++) {
      if (id === topic) { members.add(row.conceptID); break; }
      id = parents.get(id) ?? null;
    }
  }
  return members;
}

// The joins enforce both owner and subject even for IDs from stored JSON.
// Only exact, cited passages go into the proof map. Keep optional context
// separate, and never borrow a learner response, doubtful mark or answer key.
export async function objectiveMaterial(tx: Transaction, job: Owner, ids: string[],
  scope: { revisionID: string; prepareTables?: boolean } | { sourceIDs: string[] }) {
  const rows = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), inArray(entities.kind, ["fact", "connection"]),
    or(inArray(sql<string>`coalesce(${entities.record}->'fields'->>'conceptID', ${entities.record}->'fields'->>'fromConceptID')`, ids),
      sql`${entities.record}->'fields'->'curriculumConceptIDs' ?| ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`)));
  const claims = new Map(rows.map(({ entry }) => [entry.id, entry]));
  const supporting = new Set(rows.flatMap(({ entry }) => jsonArray(entry.fields.supportingFactIDs).map(stringValue).filter(id => id && !claims.has(id))));
  if (supporting.size) {
    const facts = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), eq(entities.kind, "fact"),
      inArray(entities.id, [...supporting])));
    for (const { entry } of facts) claims.set(entry.id, entry);
  }
  const conceptIDs = new Set(ids), references = new Map<string, { source: string; segment: string }>();
  for (const { fields } of claims.values()) {
    for (const id of [fields.conceptID, fields.fromConceptID, fields.toConceptID]) if (typeof id === "string") conceptIDs.add(id);
  }
  const concepts = await tx.select({ entry: entities.record }).from(entities).where(and(active(job), eq(entities.kind, "concept"),
    inArray(entities.id, [...conceptIDs])));
  const records: LibraryEntity[] = [...claims.values(), ...concepts.map(r => r.entry)];
  for (const { fields } of records) {
    const review = jsonObject(fields.inferenceReview ?? {});
    for (const raw of [...jsonArray(fields.evidence), ...jsonArray(review.evidence)]) {
      const ref = jsonObject(raw), source = stringValue(ref.sourceID), segment = stringValue(ref.segmentID);
      references.set(sourceKey(source, segment), { source, segment });
    }
  }
  const originals = new Map<string, string>(), context = new Map<string, ReadingContext>();
  if (references.size) {
    const preparing = "revisionID" in scope;
    type Neighbor = { id: string; text: string; reading: SourceReading | null };
    const cited = await tx.select({ source: passages.sourceId, segment: passages.id, text: passages.text,
      page: passages.page, reading: passages.reading,
      parent: preparing ? sql<Neighbor | null>`(SELECT jsonb_build_object('id', p.id, 'text', p.text, 'reading', p.reading) FROM ${passages} AS p
          WHERE p.user_id = ${passages.userId} AND p.subject_id = ${passages.subjectId} AND p.source_id = ${passages.sourceId}
            AND p.id = ${passages.reading}->>'parentID' AND p.ordinal < ${passages.ordinal} AND length(p.text) <= 480
            AND p.reading->>'role' IN ('heading','body','table','figure','equation','step','given')
            AND p.reading->>'uncertainty' IS NULL)` : sql<null>`null`,
      // An unparented fragment must not borrow a nested body line from a
      // different figure, question, answer key or response as its subject.
      previous: preparing ? sql<Neighbor[] | null>`CASE WHEN length(${passages.text}) <= 240 AND ${passages.reading}->>'parentID' IS NULL THEN ARRAY(
          SELECT jsonb_build_object('id', p.id, 'text', p.text, 'reading', p.reading)
          FROM ${passages} AS p WHERE p.user_id = ${passages.userId} AND p.subject_id = ${passages.subjectId}
            AND p.source_id = ${passages.sourceId} AND p.ordinal BETWEEN ${passages.ordinal} - 8 AND ${passages.ordinal} - 1
            AND length(p.text) <= 180 AND p.section IS NOT DISTINCT FROM ${passages.section} AND p.page IS NOT DISTINCT FROM ${passages.page}
            AND (p.reading IS NULL OR p.reading->>'role' IN ('heading','body')) AND p.reading->>'uncertainty' IS NULL
            AND (p.reading->>'method' IS DISTINCT FROM 'vision' OR p.reading->>'parentID' IS NULL)
          ORDER BY p.ordinal DESC LIMIT 8) END` : sql<null>`null`,
    }).from(passages)
      .innerJoin(sources, and(eq(sources.userId, passages.userId), eq(sources.subjectId, passages.subjectId), eq(sources.id, passages.sourceId)))
      .where(and(eq(passages.userId, job.userId), eq(passages.subjectId, job.subjectId), eq(sources.status, "ready"), eq(sources.archived, false),
        "sourceIDs" in scope ? inArray(sources.id, scope.sourceIDs) : undefined,
        sql`(${passages.sourceId}::text, ${passages.id}) IN (SELECT source, segment FROM jsonb_to_recordset(${JSON.stringify([...references.values()])}::jsonb) AS refs(source text, segment text))`));
    const permits = await loadMaterialEvidence(tx, job, cited.map(p => p.source),
      preparing ? undefined : cited.map(p => p.segment));
    for (const p of cited) {
      if (!permits(p.source, p.segment, p.text, p.reading)) continue;
      const key = sourceKey(p.source, p.segment), original = objectiveText(p.text);
      originals.set(key, original);
      if (!preparing) continue;
      // Section names are unversioned strings. Use only a locatable,
      // independently approved parent or nearby heading for context.
      const allowed = (n: Neighbor) => permits(p.source, n.id, n.text, n.reading);
      context.set(key, { original, page: p.page, reading: p.reading, section: null,
        parent: p.parent && allowed(p.parent) ? p.parent.text : null,
        previous: p.previous?.filter(allowed).map(n => n.text) ?? null });
    }
    // Check completeness in one owner-scoped pass. Only fetch identifiers,
    // never the contents of an uncited row. A missing child blocks the aid.
    const headers = preparing && scope.prepareTables ? cited.flatMap(p => context.has(sourceKey(p.source, p.segment)) && p.reading?.role === "table" && p.reading.cells?.length
      ? [{ source: p.source, segment: p.segment }] : []) : [];
    if (headers.length) {
      const parent = sql<string>`${passages.reading}->>'parentID'`;
      const children = await tx.select({ source: passages.sourceId, id: passages.id, parent }).from(passages)
        .where(and(eq(passages.userId, job.userId), eq(passages.subjectId, job.subjectId),
          sql`(${passages.sourceId}::text, ${parent}) IN (SELECT source, segment FROM jsonb_to_recordset(${JSON.stringify(headers)}::jsonb) AS refs(source text, segment text))`,
          sql`NOT (${passages.reading} @> ${JSON.stringify(divider)}::jsonb)`))
        .orderBy(asc(passages.ordinal));
      for (const child of children) (context.get(sourceKey(child.source, child.parent))!.children ??= []).push(child.id);
    }
  }
  // Verified Recall plans, if available, are compact planning hints only.
  // Never read targets, histories, questions or grades, or wait for Recall.
  const hints = new Map<string, string[]>();
  if ("revisionID" in scope && claims.size) {
    const prepared = await tx.select({ id: recallMaterials.entityId,
      meanings: sql<string[]>`${recallMaterials.snapshot}->'learningPlan'->'essentialMeanings'`,
    }).from(recallMaterials).where(and(eq(recallMaterials.userId, job.userId), eq(recallMaterials.subjectId, job.subjectId),
      eq(recallMaterials.revisionId, scope.revisionID), eq(recallMaterials.status, "ready"), inArray(recallMaterials.entityId, [...claims.keys()])));
    for (const p of prepared) if (Array.isArray(p.meanings)) hints.set(p.id, p.meanings.filter(x => typeof x === "string").slice(0, 3));
  }
  // A concept explanation is included even when only a child fact is
  // cited. Do not send it to the verifier if its own witnesses are stale.
  const safe = records.filter(r => r.kind !== "concept" || jsonArray(r.fields.evidence).every(raw => {
    const ref = jsonObject(raw), quote = objectiveText(stringValue(ref.quote));
    return quote && originals.get(sourceKey(stringValue(ref.sourceID), stringValue(ref.segmentID)))?.includes(quote);
  }));
  return { records: safe, originals, hints, context };
}

async function snapshot(db: Database, job: ClaimedJob, scope: Scope) {
  const { ids, previous, records, originals, hints, context, issues, current, revisionID } = await db.transaction(async tx => {
    const subject = await ownedSubject(tx, job.userId, job.subjectId);
    const rows = await tx.select({ conceptId: objectiveGroups.conceptId, status: objectiveGroups.status,
      stamp: sql<string>`${objectiveGroups.data}->>'stamp'`, policy: sql<string>`${objectiveGroups.data}->>'policy'`,
      jobID: sql<string>`${objectiveGroups.data}->>'jobID'`,
      data: sql<StoredHistory | null>`CASE WHEN ${objectiveGroups.status} IN ('ready', 'empty') THEN NULL ELSE ${objectiveGroups.data} END`,
    }).from(objectiveGroups).where(and(groupScope(job), inArray(objectiveGroups.conceptId, Object.keys(scope))));
    const ids: string[] = [], previous = new Map<string, ObjectiveHistory & Partial<Prepared>>();
    let issues = 0, current = 0;
    for (const row of rows) {
      if (row.stamp !== scope[row.conceptId]) continue;
      current++;
      const resuming = row.jobID === job.id;
      if (row.policy === objectivePolicy) {
        if (row.status === "ready" || row.status === "empty") continue;
        if (resuming && row.status === "needsReview") { issues++; continue; }
        if (row.data) previous.set(row.conceptId, { ...row.data, resuming, identities: row.data.identities ?? {} });
      }
      ids.push(row.conceptId);
    }
    if (!ids.length) return { ids, previous, revisionID: subject.revisionId, records: [], originals: new Map<string, string>(), hints: new Map<string, string[]>(),
      context: new Map<string, ReadingContext>(), issues, current };
    const topic = stringValue(job.input.topicID);
    const high = topic ? await objectiveTopicConcepts(tx, job.userId, job.subjectId, topic) : null;
    ids.sort((a,b) => Number(high?.has(b) ?? false) - Number(high?.has(a) ?? false) || a.localeCompare(b));
    return { ids, previous, revisionID: subject.revisionId, ...await objectiveMaterial(tx, job, ids, { revisionID: subject.revisionId, prepareTables: job.input.design === "criteria" }), issues, current };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  // Release the database connection before hashing and packing the evidence.
  const groups = objectiveInputs(ids, records, originals, previous);
  // Optional context cannot displace evidence, affect eligibility or change
  // signatures. Charge it to the same part and batch limits as the quotes.
  if (context.size) for (const group of groups) for (const input of group.parts) attachReadings(input, context);
  const prepared = new Map(groups.map(({ conceptID }) => {
    const prior = previous.get(conceptID);
    return [conceptID, { openings: prior?.openings ?? {}, teaching: prior?.teaching ?? {} }] as const;
  }));
  // An archive or withdrawn neighboring line can change what verification
  // is allowed to see without changing the claim's own stamp. On a changed
  // head only, compare the affected wave with its original permission set.
  const signature = (g: ObjectiveGroup) => hash([g.accepted.map(p => p.signature), g.parts.map(p => [p.signature, p.data])]);
  const initial = new Map(groups.map(g => [g.conceptID, signature(g)]));
  async function authorized(tx: Transaction, batch: string[]) {
    const rows = await tx.select({ id: objectiveGroups.conceptId, stamp: sql<string>`${objectiveGroups.data}->>'stamp'`,
      head: subjects.revisionId }).from(objectiveGroups)
      .innerJoin(subjects, and(eq(subjects.userId, objectiveGroups.userId), eq(subjects.id, objectiveGroups.subjectId)))
      .where(and(groupScope(job), inArray(objectiveGroups.conceptId, batch)));
    const live = new Set(rows.filter(r => r.stamp === scope[r.id]).map(r => r.id));
    if (!live.size || rows[0]!.head === revisionID) return live;
    const updated = await objectiveMaterial(tx, job, [...live], { revisionID: rows[0]!.head, prepareTables: job.input.design === "criteria" });
    for (const group of objectiveInputs([...live], updated.records, updated.originals, previous)) {
      for (const input of group.parts) attachReadings(input, updated.context);
      if (initial.get(group.conceptID) !== signature(group)) live.delete(group.conceptID);
    }
    return live;
  }
  return { groups, hints, issues, current, prepared, authorized };
}

// A partial checkpoint retains individually verified bindings so a resumed
// batch can still merge proofs. Publish only exact final keys on completion.
function publishPrepared(group: ObjectiveGroup, prepared: Prepared, done: boolean) {
  const openings: JSONObject = done ? {} : prepared.openings;
  const teaching: JSONObject = done ? {} : { ...prepared.teaching };
  if (!Object.keys(prepared.openings).length && !Object.keys(prepared.teaching).length) return {};
  const merged = new Map(visibleObjectives(group.accepted, {}).map(goal => {
    const key = hash(goal);
    if (prepared.openings[key]) openings[key] = prepared.openings[key];
    if (prepared.teaching[key]) teaching[key] = prepared.teaching[key];
    return [goal.version, { goal, key }] as const;
  }));
  // Equivalent goals can cite additional sources or list their criteria
  // in different orders. Rebind by the checked criterion, never by position.
  for (const part of group.accepted) for (const original of part.objectives) {
    const published = merged.get(original.version);
    if (!published || teaching[published.key]) continue;
    const choices = readTutorMaterial(prepared.teaching[hash(original)], original);
    if (!choices) continue;
    const target = original.criteria[choices.criterionIndices[0]!]!;
    const index = published.goal.criteria.findIndex(c => c.id === target.id);
    if (index >= 0) teaching[published.key] = { ...choices, criterionIndices: [index] };
  }
  return { ...(Object.keys(openings).length ? { openings } : {}), ...(Object.keys(teaching).length ? { teaching } : {}) };
}

interface Work { group: ObjectiveGroup; input: ObjectiveInput | null }
function batches(groups: ObjectiveGroup[]) {
  const result: Work[][] = [];
  let batch: Work[] = [], bytes = 0;
  for (const group of groups) for (const input of group.parts.length ? group.parts : [null]) {
    const size = input ? Buffer.byteLength(JSON.stringify(input.data)) : 0;
    if (batch.length && (batch.length >= 5 || bytes + size > 48_000)) {
      result.push(batch); batch = []; bytes = 0;
    }
    batch.push({ group, input }); bytes += size;
  }
  if (batch.length) result.push(batch);
  return result;
}

/** Approved parts are the durable checkpoint. A retry or cooperative yield
 * resumes missing parts only. A superseded stamp can never publish a goal. */
export async function prepareObjectives(db: Database, ai: AIService, queue: JobQueue, job: ClaimedJob, signal: AbortSignal) {
  const selection = requireValue(job.selection), scope = jsonObject(job.input.scope) as Scope;
  const total = Object.keys(scope).length;
  const state = await withImportStage("objectives_sources", () => snapshot(db, job, scope));
  const work = batches(state.groups), remaining = new Map(state.groups.map(g => [g.conceptID, Math.max(g.parts.length, 1)]));
  const obsolete = new Set<string>();
  const offset = Number(job.checkpoint.batches ?? 0);
  let issues = state.issues, completed = total - state.groups.length, superseded = total - state.current;
  const progress = () => ({ stage: "preparingObjectives", completed, total, issues, superseded });
  recordImportReuse("objectives_plan", state.groups.reduce((n, g) => n + g.accepted.length, completed - superseded));
  if (work.length) await queue.report(job, progress());
  for (let start = 0; start < work.length;) {
    signal.throwIfAborted();
    // Keep the first response independent of a slower second batch. The shared
    // provider limiter also bounds requests across different users and jobs.
    const wave = work.slice(start, start + (start ? 2 : 1));
    const ids = [...new Set(wave.flat().map(w => w.group.conceptID))];
    const currentGroups = () => queue.fenced(job, tx => state.authorized(tx, ids));
    const live = await currentGroups();
    const markObsolete = (id: string) => {
      if (!obsolete.has(id)) { obsolete.add(id); superseded++; completed++; }
    };
    for (const id of ids) if (!live.has(id)) markObsolete(id);
    const results = await Promise.allSettled(wave.map((batch, index) => withImportBatch(offset + start + index, async () => {
      const entries = batch.filter(w => live.has(w.group.conceptID) && !obsolete.has(w.group.conceptID));
      const inputs = entries.flatMap(w => w.input ? [w.input] : []);
      const parts = inputs.length ? await designObjectives(ai, job.userId, selection, inputs, signal, state.hints, currentGroups,
        job.input.design === "criteria") : [];
      return { entries, parts };
    })));
    signal.throwIfAborted();
    const changed = new Set<ObjectiveGroup>(), resources = new Map<LearningObjective, ResourceDraft>();
    for (const result of results) if (result.status === "fulfilled") {
      let next = 0;
      for (const { group, input } of result.value.entries) {
        if (input) {
          const { part, teaching, resources: drafts } = requireValue(result.value.parts[next++]);
          recordObjectives(group, part);
          const prepared = state.prepared.get(group.conceptID)!;
          for (const goal of part.objectives) {
            const resource = drafts.get(goal);
            if (resource) resources.set(goal, resource);
            const choices = teaching.get(goal);
            if (choices) prepared.teaching[hash(goal)] ??= choices;
          }
        }
        remaining.set(group.conceptID, remaining.get(group.conceptID)! - 1);
        changed.add(group);
      }
    }
    start += wave.length;
    await queue.fenced(job, async (tx, current) => {
      let published = false;
      const permitted = await state.authorized(tx, ids);
      for (const group of changed) {
        if (!permitted.has(group.conceptID)) { markObsolete(group.conceptID); continue; }
        const id = group.conceptID, stamp = scope[id]!, done = remaining.get(id) === 0;
        const issue = group.issue || group.recheck.size > 0 || group.accepted.some(p => p.unresolved.length);
        const status = !done ? "stale" : issue ? "needsReview" : group.accepted.some(p => p.objectives.length) ? "ready" : "empty";
        const data = { stamp, policy: objectivePolicy, jobID: job.id, parts: asJSON(group.accepted), recheck: [...group.recheck],
          ...publishPrepared(group, state.prepared.get(id)!, done),
          ...(done ? {} : { identities: group.identities }) };
        const saved = await tx.update(objectiveGroups).set({ status, data, updatedAt: new Date(),
          signature: hash([objectivePolicy, id, group.accepted.map(p => p.signature).sort()]),
        }).where(and(groupScope(job), eq(objectiveGroups.conceptId, id), sql`${objectiveGroups.data}->>'stamp' = ${stamp}`))
          .returning({ id: objectiveGroups.conceptId });
        if (!saved.length) markObsolete(id);
        else {
          published = true;
          if (done) { completed++; if (issue) issues++; }
        }
      }
      for (const goal of resources.keys()) if (obsolete.has(goal.conceptID)) resources.delete(goal);
      const completedParts = job.input.design === "criteria" ? [...changed]
        .filter(group => !obsolete.has(group.conceptID) && remaining.get(group.conceptID) === 0)
        .map(group => group.accepted) : [];
      await publishResources(tx, job, resources, completedParts);
      const version = current.version + 1;
      await tx.update(jobs).set({ progress: { ...current.progress, ...progress(), ...importMetrics() },
        checkpoint: { batches: offset + start }, version, updatedAt: new Date() }).where(eq(jobs.id, job.id));
      await invalidate(tx, job.userId, "objectiveProgress", job.subjectId, version);
      if (published) await invalidate(tx, job.userId, "objectives", job.subjectId, version);
    }, "checkpoint");
    // A provider error must not discard the sibling batch's checked results.
    for (const result of results) if (result.status === "rejected") throw result.reason;
    if (start < work.length && await queue.yieldToForeground(job)) return;
  }
  signal.throwIfAborted();
  await queue.complete(job, async tx => {
    if (!work.length) await tx.update(jobs).set({ progress: { ...job.progress, ...progress() } }).where(eq(jobs.id, job.id));
  });
}
