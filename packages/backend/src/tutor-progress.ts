import { and, desc, eq, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { JSONObject, LearningObjective } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { practiceSessions, tutorLiveReviews, tutorSessions, tutorTurns } from "./schema.js";
import { hash, ownedSubject } from "./core.js";
import { rehearsalPrompt } from "./tutor-live-support.js";
import { applicationQuestions, freshQuestion } from "./tutor-application.js";
import { repeatsExample } from "./tutor-dialogue.js";
import { localizedAssessment, practiceText, reviewLanguage, type ReviewLanguage } from "./tutor-language.js";
import { objectiveCatalog } from "./objectives.js";
import { visibleObjectives } from "./objectives-design.js";
import type { TutorReply } from "./tutor-teaching.js";
import type { Recognition, TutorLesson } from "./tutor-lesson.js";
import type { PartialEvidence } from "./tutor-live-assessment.js";
import type { Thinking } from "./tutor-reasoning.js";
import { byObjective, currentFinding, goalKey, objectiveState, summaryForGoal } from "./tutor-proficiency.js";

export { goalSummaries, objectiveState, summaryForGoal } from "./tutor-proficiency.js";

type Observation = TutorReply["assessments"][number] & {
  assisted: boolean; caseKind: TutorReply["caseKind"]; episodeID: string;
  support?: string[];
};
export type Attempt = Omit<Observation, "result"> & {
  result: Observation["result"] | Recognition["kind"] | "developing";
  part?: Pick<PartialEvidence, "covered" | "open">;
  originalApplication?: boolean;
  thinking?: Thinking;
  origin: "submission" | "conversation" | "practice";
  nextStep?: string;
  hasSample?: boolean;
  sessionID: string; version: number; objectiveID: string; objectiveVersion: string;
  appliedToSessionID?: string;
  observedAt: string; opportunityID: string;
};
type HistoryScope = {
  subjectID: string; sourceIDs: string[]; objective?: LearningObjective; sessionID?: string;
  voiceReviews?: "recap" | "previousActivity";
  mapGoals?: LearningObjective[];
  // An ordered, already verified chain. A later application can cite an
  // earlier step, but only from within this lesson.
  linked?: { earlier: string[]; current: string; goals?: LearningObjective[] };
};

// The first pilot stored one fragment per turn.
export const liveParts = sql`coalesce(${tutorLiveReviews.result}->'parts',
  case when ${tutorLiveReviews.result} ? 'partial' then jsonb_build_array(${tutorLiveReviews.result}->'partial')
    else '[]'::jsonb end)`;

// Each cited fragment or probe must still exist. Corrections, withdrawals
// and revised prompts invalidate a dependent finding even after publication.
export const liveProbeActive = sql<boolean>`not exists (
  select 1 from jsonb_array_elements(${tutorLiveReviews.result}->'dependencies') deps(dep)
  where not exists (
    select 1 from ${tutorLiveReviews} p
    where p.user_id = ${tutorLiveReviews.userId} and p.subject_id = ${tutorLiveReviews.subjectId}
      and p.session_id = ${tutorLiveReviews.sessionId} and p.version < ${tutorLiveReviews.version}
      and p.status = 'complete' and to_jsonb(p.version) = dep->'version'
      and p.input->>'episodeID' = ${tutorLiveReviews.input}->>'episodeID'
      and p.input->>'streamID' = ${tutorLiveReviews.input}->>'streamID'
      and p.input->>'promptVersion' = ${tutorLiveReviews.input}->>'promptVersion'
      and p.input#>>'{board,id}' = ${tutorLiveReviews.input}#>>'{board,id}'
      and (p.result#>>'{partial,criterionID}' = dep->>'criterionID' or
        p.result->'parts' @> jsonb_build_array(jsonb_build_object('criterionID', dep->>'criterionID')))
  )
) and (
  ${tutorLiveReviews.result}->'combined' is null or exists (
    select 1 from ${tutorLiveReviews} part
    where part.user_id = ${tutorLiveReviews.userId} and part.subject_id = ${tutorLiveReviews.subjectId}
      and part.session_id = ${tutorLiveReviews.sessionId} and part.version < ${tutorLiveReviews.version}
      and part.status = 'complete' and to_jsonb(part.version) = ${tutorLiveReviews.result}#>'{combined,version}'
      and part.input->>'episodeID' = ${tutorLiveReviews.input}->>'episodeID'
      and part.input->>'streamID' = ${tutorLiveReviews.input}->>'streamID'
      and part.result#>>'{partial,criterionID}' = ${tutorLiveReviews.result}#>>'{combined,criterionID}'
  )
) and (
  ${tutorLiveReviews.result}#>>'{recognition,kind}' is distinct from 'revisit' or exists (
    select 1 from ${tutorLiveReviews} probe
    where probe.user_id = ${tutorLiveReviews.userId} and probe.subject_id = ${tutorLiveReviews.subjectId}
      and probe.session_id = ${tutorLiveReviews.sessionId} and probe.version < ${tutorLiveReviews.version}
      and to_jsonb(probe.version) = ${tutorLiveReviews.result}->'probeVersion' and probe.status = 'complete'
      and probe.input->>'episodeID' = ${tutorLiveReviews.input}->>'episodeID'
      and probe.input->>'streamID' = ${tutorLiveReviews.input}->>'streamID'
      and probe.input->>'promptVersion' = ${tutorLiveReviews.input}->>'promptVersion'
      and probe.input#>>'{board,id}' = ${tutorLiveReviews.input}#>>'{board,id}'
      and probe.input->>'questionID' <> ${tutorLiveReviews.input}->>'questionID'
      and probe.result#>>'{recognition,kind}' is distinct from 'revisit'
      and probe.result->>'probeCriterionID' = ${tutorLiveReviews.result}#>>'{recognition,criterionIDs,0}'
  )
)`;

// Parts and links cite only this turn. Withdrawing a prerequisite for a
// combined finding must leave those direct observations independently
// visible and removable. Replacing the whole answer still retires all of it.
export const completedReview = and(
  eq(tutorTurns.action, "live"), eq(tutorLiveReviews.status, "complete"),
  eq(tutorLiveReviews.turnId, tutorTurns.id), eq(tutorLiveReviews.userId, tutorTurns.userId),
  eq(tutorLiveReviews.subjectId, tutorTurns.subjectId), eq(tutorLiveReviews.sessionId, tutorTurns.sessionId),
  eq(tutorLiveReviews.version, tutorTurns.version),
  sql`(${tutorLiveReviews.input}->>'question') !~* ${rehearsalPrompt}`,
);
const validRecognition = sql`(jsonb_typeof(${tutorLiveReviews.result}->'recognition') = 'object'
  and (${liveProbeActive}))`;
const activeLiveReview = and(completedReview, validRecognition);

// Keep quotations inside their own work viewer, even if a model repeated
// the learner's words in its explanation. Counts need no explanation.
function redacted(entry: SQL, field: "reason" | "summary", countsOnly = false) {
  const key = field === "reason" ? sql`'reason'` : sql`'summary'`;
  const words = sql`(claim.value ->> ${key})`;
  const safe = countsOnly ? sql`''` : sql`case when not exists (
    select 1 from unnest(string_to_array(concat_ws(' · ', claim.value->>'evidence', claim.value->>'earlierQuote'), ' · ')) as sample(witness)
    where lower(trim(witness)) = lower(trim(${words})) or
      (length(trim(witness)) >= 12 and strpos(lower(${words}), lower(trim(witness))) > 0)
  ) then coalesce(${words}, '') else '' end`;
  return sql`(select (claim.value - 'evidence' - 'earlierQuote') || jsonb_build_object(${key}, ${safe})
    from (values (${entry})) as claim(value))`;
}

// Keep a linked application on the ONE turn where it happened. The work
// and withdrawal route belong to this session, the rubric to the earlier
// step. A correction invalidates both via the original review row.
type ApplicationRow = {
  sessionID: string; targetSessionID: string; objectiveID: string; objectiveVersion: string;
  proof: string; topic: string; version: number; observed: Date | string; recognition: Recognition; occasion: string;
  part: Pick<PartialEvidence, "covered" | "open" | "next"> | null;
};

// Preserve the map's historical record. Older comparison turns carry
// this marker, including recovered answers and shared constructions.
const previousActivity = sql`not (${tutorTurns.payload} ? 'voiceReview')`;

async function applicationRows(db: Database | Transaction, userID: string, subjectID: string,
  scope: { sessionID?: string; version?: number; goals?: LearningObjective[]; origins?: string[]; previousOnly?: boolean }) {
  if (scope.goals && !scope.goals.length) return [];
  const proofs = scope.goals?.map(hash);
  const rows = await db.execute<ApplicationRow>(sql`
    select * from (
      select ${tutorTurns.sessionId} as "sessionID", ${tutorTurns.version} as version,
        ${tutorTurns.createdAt} as observed, target.id as "targetSessionID",
        target.objective_id as "objectiveID", target.objective_version as "objectiveVersion",
        item->>'proof' as proof, item->>'topic' as topic,
        (item->'part') - 'evidence' as part,
        coalesce(${tutorTurns.payload}#>>'{sample,exerciseKey}', encode(sha256(convert_to(
          lower(trim(regexp_replace(${tutorLiveReviews.input}->>'question', '[[:space:]]+', ' ', 'g'))), 'UTF8')), 'hex')) as occasion,
        ${scope.sessionID ? sql`item->'recognition'` :
          redacted(sql`(item->'recognition')`, "summary", !!scope.origins && !scope.goals)} as recognition,
        row_number() over (partition by target.objective_id, target.objective_version
          order by ${tutorTurns.createdAt} desc, ${tutorTurns.version} desc) as ordinal
      from ${tutorLiveReviews} join ${tutorTurns} on ${completedReview}
      join ${tutorSessions} origin on origin.id = ${tutorTurns.sessionId} and origin.user_id = ${tutorTurns.userId}
        and origin.subject_id = ${tutorTurns.subjectId} and origin.objective_id = ${tutorTurns.objectiveId}
        and origin.objective_version = ${tutorTurns.objectiveVersion}
      cross join lateral jsonb_array_elements(${tutorLiveReviews.result}->'applications') as items(item)
      join ${tutorSessions} target on target.id::text = item->>'targetSessionID'
        and target.user_id = origin.user_id and target.subject_id = origin.subject_id and target.finished
        and target.objective_id = item->>'objectiveID' and target.objective_version = item->>'objectiveVersion'
        and coalesce(target.state->>'liveRoot', target.id::text) = origin.state->>'liveRoot'
        and origin.state#>'{guide,discussedSteps}' ? target.id::text
      where ${tutorLiveReviews.userId} = ${userID} and ${tutorLiveReviews.subjectId} = ${subjectID}
        and ${tutorLiveReviews.result} ? 'applications' and item#>>'{recognition,kind}' in ('understood', 'developing')
        ${scope.previousOnly ? sql`and ${previousActivity}` : sql``}
        ${scope.sessionID ? sql`and ${tutorTurns.sessionId} = ${scope.sessionID}` : sql``}
        ${scope.origins ? sql`and ${inArray(tutorTurns.sessionId, scope.origins)}` : sql``}
        ${scope.version ? sql`and ${tutorTurns.version} = ${scope.version}` : sql``}
        ${proofs ? sql`and item->>'proof' in (select jsonb_array_elements_text(${JSON.stringify(proofs)}::jsonb))` : sql``}
    ) linked where ordinal <= ${scope.goals && scope.goals.length > 1 ? 128 : 500}
    order by observed desc, version desc limit ${scope.goals ? 128 * Math.max(4, scope.goals.length) : 500}`);
  return rows.rows;
}

export async function liveApplications(db: Database | Transaction, userID: string, subjectID: string,
  sessionID: string, version?: number) {
  return applicationRows(db, userID, subjectID, { sessionID, ...(version && { version }) });
}

export async function liveFragments(db: Database | Transaction, userID: string, sessionID: string, version?: number) {
  const rows = await db.select({ version: tutorTurns.version,
    parts: sql<PartialEvidence[]>`${liveParts}` })
    .from(tutorTurns).innerJoin(tutorLiveReviews, completedReview)
    .where(and(eq(tutorTurns.userId, userID), eq(tutorTurns.sessionId, sessionID),
      version ? eq(tutorTurns.version, version) : undefined, sql`${liveParts} <> '[]'::jsonb`))
    .orderBy(desc(tutorTurns.version)).limit(50);
  return rows.flatMap(r => r.parts.map(p => ({ ...p, version: r.version })));
}

// A brief acknowledgment can split one answer into two saved turns. The
// later turn's frozen history establishes conversational order even if a
// caption revision was written out of order. Neither a different question
// on the same board nor a separate, verified construction is a revision.
const recorded = sql`(${tutorLiveReviews.result}->'recognition')`;
const sameAnswer = sql`later.user_id = ${tutorLiveReviews.userId}
  and later.subject_id = ${tutorLiveReviews.subjectId} and later.session_id = ${tutorLiveReviews.sessionId}
  and later.version > ${tutorLiveReviews.version}
  and later.input->>'episodeID' = ${tutorLiveReviews.input}->>'episodeID'
  and later.input->>'streamID' = ${tutorLiveReviews.input}->>'streamID'
  and later.input->>'promptVersion' = ${tutorLiveReviews.input}->>'promptVersion'
  and later.input->>'questionID' = ${tutorLiveReviews.input}->>'questionID'
  and later.input#>>'{board,id}' = ${tutorLiveReviews.input}#>>'{board,id}'
  and later.input->'work' = ${tutorLiveReviews.input}->'work'
  and later.input->'illustration' is not distinct from ${tutorLiveReviews.input}->'illustration'
  and not (later.input ? 'sharedConstruction' or ${tutorLiveReviews.input} ? 'sharedConstruction')
  and case when later.input ? 'answerVersions'
    then later.input->'answerVersions' @> jsonb_build_array(${tutorLiveReviews.version})
    else later.input->'history' @> jsonb_build_array(jsonb_build_object(
      'role', 'student', 'version', ${tutorLiveReviews.version})) end`;

// Look up the few pending/conflicting turns once for the selected sessions.
// In particular, never run a correlated history scan per rubric criterion
// inside the catalog's already ranked query. No quotes leave the database.
type Withheld = Record<string, string[]>;
export async function withheldClaims(db: Database | Transaction, userID: string, sessions: string[]): Promise<Withheld> {
  if (!sessions.length) return {};
  const rows = await db.execute<{ session: string; version: number; skills: string[]; conflicts: string[] | null }>(sql`
    select ${tutorLiveReviews.sessionId} as session, ${tutorLiveReviews.version} as version,
      ${recorded}->'criterionIDs' as skills,
      case when later.status = 'complete' then coalesce(later.result->'conflictCriterionIDs',
        jsonb_build_array(later.result->>'probeCriterionID')) end as conflicts
    from ${tutorLiveReviews} join ${tutorLiveReviews} later on ${sameAnswer}
    where ${tutorLiveReviews.userId} = ${userID}
      and ${inArray(tutorLiveReviews.sessionId, [...new Set(sessions)])}
      and ${tutorLiveReviews.status} = 'complete' and ${recorded}->>'kind' = 'understood'
      and (later.status in ('queued','running','unresolved') or
        later.status = 'complete' and (later.result->>'probeCriterionID' is not null or
          later.result ? 'conflictCriterionIDs'))`);
  const held: Withheld = {};
  for (const { session, version, skills, conflicts } of rows.rows) {
    const affected = skills.filter(id => !conflicts || conflicts.includes(id));
    if (affected.length) (held[session + "/" + version] ??= []).push(...affected);
  }
  return held;
}

// A pending continuation holds the earlier spoken claim. Once assessed,
// only disputed criteria stay open. Never repeat a combined summary or
// recommendation that may still describe a withdrawn part of the answer.
function reconciled<T extends Omit<Recognition, "evidence" | "earlierQuote">>(
  note: T, session: string, held: Withheld): T | null {
  const excluded = held[session + "/" + note.version];
  if (!excluded || note.kind !== "understood") return note;
  const keep = (id: string) => !excluded.includes(id);
  const criterionIDs = note.criterionIDs.filter(keep);
  if (!criterionIDs.length) return null;
  const assistedCriterionIDs = note.assistedCriterionIDs.filter(keep);
  const supportByCriterion = Object.fromEntries(Object.entries(note.supportByCriterion ?? {}).filter(([id]) => keep(id)));
  return { ...note, criterionIDs, assistedCriterionIDs, assisted: !!assistedCriterionIDs.length,
    supportByCriterion, support: [...new Set(Object.values(supportByCriterion).flat())],
    originalApplications: note.originalApplications?.filter(keep) ?? [],
    thinkingByCriterion: Object.fromEntries(Object.entries(note.thinkingByCriterion ?? {}).filter(([id]) => keep(id))),
    summary: "", nextStep: "", alternative: "", evidence: "", earlierQuote: undefined };
}

const liveRecognition = sql<Recognition>`${recorded} || jsonb_build_object(
  'version', ${tutorTurns.version},
  'caseKind', case when ${tutorLiveReviews.input}->>'caseKind' = 'transfer'
    and ${recorded}->>'caseKind' = 'transfer' then 'transfer' else 'practice' end)`;

// Only the learner's own session review may show the quoted evidence.
export async function liveNotes(db: Database | Transaction, userID: string, sessionID: string): Promise<Recognition[]> {
  const rows = await db.select({ note: liveRecognition }).from(tutorTurns)
    .innerJoin(tutorLiveReviews, activeLiveReview)
    .where(and(eq(tutorTurns.userId, userID), eq(tutorTurns.sessionId, sessionID)))
    .orderBy(desc(tutorTurns.version)).limit(50);
  const held = rows.length ? await withheldClaims(db, userID, [sessionID]) : {};
  return rows.reverse().flatMap(row => reconciled(row.note, sessionID, held) ?? []);
}

export async function liveNote(db: Database | Transaction, userID: string, sessionID: string, version: number): Promise<Recognition | null> {
  const [row] = await db.select({ note: liveRecognition }).from(tutorTurns)
    .innerJoin(tutorLiveReviews, activeLiveReview)
    .where(and(eq(tutorTurns.userId, userID), eq(tutorTurns.sessionId, sessionID), eq(tutorTurns.version, version))).limit(1);
  return row ? reconciled(row.note, sessionID, await withheldClaims(db, userID, [sessionID])) : null;
}

// Keep raw answers, drawings and teaching transcripts out of cross-session
// lookups. A challenge is a new event, leaving the original record intact.
export async function attempts(db: Database | Transaction, userID: string, scope: HistoryScope): Promise<Attempt[]> {
  // Only a finished lesson's recap reads background voice assessments.
  // Exclude them before ranking or limiting teaching history, so even a
  // late publication cannot displace a formal check or typed observation.
  const previousOnly = scope.voiceReviews === "previousActivity" && !!scope.mapGoals;
  const withReviews = previousOnly || scope.voiceReviews === "recap" && !!(scope.sessionID || scope.linked);
  const formalOnly = scope.sessionID && !withReviews;
  const activeNote = sql`${tutorTurns.action} <> 'live' AND jsonb_typeof(${tutorTurns.payload}->'recognition') = 'object'
    AND (${tutorSessions.state}->'recognitions') @> jsonb_build_array(jsonb_build_object('version', ${tutorTurns.version}))`;
  const { linked } = scope;
  const countsOnly = !!linked && !linked.goals;
  const recognition = sql`(case ${withReviews ? sql`when ${validRecognition} then ${liveRecognition}` : sql``}
    when ${activeNote} then ${tutorTurns.payload}->'recognition' end)`;
  const note = formalOnly ? sql<null>`null` : sql<Omit<Recognition, "evidence" | "earlierQuote"> | null>`
    ${linked ? redacted(recognition, "summary", countsOnly) : sql`${recognition} - 'evidence' - 'earlierQuote'`}`;
  const partials = !withReviews ? sql<null>`null` :
    sql<(Omit<PartialEvidence, "evidence"> & { episodeID: string })[] | null>`(
      select jsonb_agg((part - 'evidence') || jsonb_build_object('episodeID', ${tutorLiveReviews.input}->>'episodeID'))
      from jsonb_array_elements(${liveParts}) fragments(part))`;
  // Keep the first-generation comparison for older samples. If a new
  // exercise also matches that older snapshot, don't invent a second
  // opportunity just because the format changed.
  const board = sql`${tutorTurns.payload}->'sample'->'board'`;
  const fingerprint = linked ? sql<string | null>`null` : sql<string | null>`case when jsonb_typeof(${board}) = 'object'
    then encode(sha256(convert_to(jsonb_build_array(
      ${board}->'kind',
      rtrim(trim(regexp_replace(coalesce(${board}->>'instructions', ''), '[[:space:]]+', ' ', 'g')), '.?。？ '),
      ${board}->'items', ${board}->'points', ${board}->'edges', ${board}->'columns', ${board}->'rows'
    )::text, 'UTF8')), 'hex') end`;
  const observations = formalOnly ? sql<JSONObject[]>`${tutorTurns.observations}` : sql<JSONObject[]>`(
    select coalesce(jsonb_agg(${linked ? redacted(sql`entry`, "reason", countsOnly) : sql`entry - 'evidence'`}), '[]'::jsonb)
    from jsonb_array_elements(${tutorTurns.observations}) as claims(entry)
  )`;
  const matchingGoals = scope.mapGoals?.map(({ id, version }) => ({ id, version }));
  const ordinal = matchingGoals ? sql<number>`row_number() over (
    partition by ${tutorTurns.objectiveId}, ${tutorTurns.objectiveVersion}
    order by ${tutorTurns.createdAt} desc, ${tutorTurns.version} desc, ${tutorTurns.id} desc)` : sql<number>`0`;
  const base = db.select({
    objectiveID: tutorTurns.objectiveId, objectiveVersion: tutorTurns.objectiveVersion, sessionID: tutorTurns.sessionId,
    version: tutorTurns.version, observed: tutorTurns.createdAt, action: tutorTurns.action,
    observations: observations.as("observations"), note: note.as("note"), fingerprint: fingerprint.as("fingerprint"),
    exercise: sql<string | null>`${tutorTurns.payload}#>>'{sample,exerciseKey}'`.as("exercise"),
    ordinal: ordinal.as("ordinal"), partials: partials.as("partials"),
  }).from(tutorTurns).innerJoin(tutorSessions, and(eq(tutorSessions.id, tutorTurns.sessionId),
    eq(tutorSessions.subjectId, tutorTurns.subjectId), eq(tutorSessions.userId, tutorTurns.userId)));
  const query = (!withReviews ? base : base.leftJoin(tutorLiveReviews, and(completedReview,
    previousOnly ? previousActivity : undefined,
    sql`(${validRecognition} or ${liveParts} <> '[]'::jsonb)`)))
    .where(and(eq(tutorTurns.userId, userID), eq(tutorTurns.subjectId, scope.subjectID),
      scope.sessionID ? eq(tutorTurns.sessionId, scope.sessionID) : undefined,
      linked ? and(inArray(tutorTurns.sessionId, linked.earlier),
        eq(tutorSessions.objectiveId, tutorTurns.objectiveId), eq(tutorSessions.objectiveVersion, tutorTurns.objectiveVersion),
        lte(tutorTurns.version, tutorSessions.version)) : undefined,
      scope.objective ? and(eq(tutorTurns.objectiveId, scope.objective.id), eq(tutorTurns.objectiveVersion, scope.objective.version)) : undefined,
      matchingGoals ? sql`(${tutorTurns.objectiveId}, ${tutorTurns.objectiveVersion}) in (
        select id, version from jsonb_to_recordset(${JSON.stringify(matchingGoals)}::jsonb) as goals(id text, version text))` : undefined,
      scope.sourceIDs.length ? sql`${tutorSessions.state}->'settings'->'sourceIDs' = ${JSON.stringify(scope.sourceIDs)}::jsonb` : undefined,
      formalOnly ? sql`${tutorTurns.observations} <> '[]'::jsonb` :
        sql`(${tutorTurns.observations} <> '[]'::jsonb OR (${activeNote})
          ${withReviews ? sql`OR ${tutorLiveReviews.turnId} is not null` : sql``})`));
  // Map activity needs a fair window for every current objective. A burst
  // of work in one chapter should not erase evidence in another chapter.
  const ranked = query.as("ranked");
  const rows = matchingGoals
    ? await db.select().from(ranked).where(lte(ranked.ordinal, 128)).orderBy(ranked.ordinal)
    : await query.orderBy(desc(tutorTurns.createdAt), desc(tutorTurns.version), desc(tutorTurns.id))
      .limit(linked ? 1000 * linked.earlier.length : scope.sessionID || scope.objective ? 1000 : 500);
  const excluded = new Set<string>(), result: Attempt[] = [];
  const occasions = new Map<string, string>();
  const legacy = new Set(rows.filter(r => !r.exercise && r.fingerprint)
    .map(r => goalKey(r.objectiveID, r.objectiveVersion) + "/" + r.fingerprint));
  const held = await withheldClaims(db, userID, rows.flatMap(r =>
    r.action === "live" && r.note?.kind === "understood" ? [r.sessionID] : []));
  for (const { observations, action, note: saved, partials, observed, exercise, fingerprint, ordinal: _ordinal, ...key } of rows) {
    const note = saved && action === "live" ? reconciled(saved, key.sessionID, held) : saved;
    const observedAt = observed.toISOString();
    const episode = note?.episodeID ?? partials?.[0]?.episodeID ?? observations[0]?.episodeID;
    if (fingerprint && typeof episode === "string") {
      const old = legacy.has(goalKey(key.objectiveID, key.objectiveVersion) + "/" + fingerprint);
      occasions.set(key.sessionID + "/" + episode, old ? fingerprint : exercise ?? fingerprint);
    }
    if (note) {
      for (const criterionID of note.criterionIDs) {
        const assisted = note.assistedCriterionIDs.includes(criterionID);
        result.push({ ...key, observedAt, opportunityID: "", origin: "conversation", result: note.kind, criterionID,
          evidence: "", hasSample: Boolean(fingerprint), assisted, blocking: note.kind === "revisit",
          ...(note.originalApplications?.includes(criterionID) && { originalApplication: true }),
          ...(note.thinkingByCriterion?.[criterionID] && { thinking: note.thinkingByCriterion[criterionID] }),
          support: note.supportByCriterion?.[criterionID] ?? (assisted ? note.support ?? [] : []),
          ...(note.hypothesis && note.kind === "revisit" ? { hypothesis: note.hypothesis } : {}),
          episodeID: note.episodeID, caseKind: note.caseKind, reason: note.summary, nextStep: note.nextStep,
          alternative: note.alternative });
      }
    }
    for (const p of partials ?? []) {
      result.push({ ...key, observedAt, opportunityID: "", origin: "conversation", result: "developing",
        criterionID: p.criterionID, part: { covered: p.covered, open: p.open }, evidence: "",
        assisted: p.assisted, support: p.assisted ? ["clue"] : [], blocking: false, hasSample: Boolean(fingerprint),
        episodeID: p.episodeID, caseKind: "practice", reason: p.summary ?? "", nextStep: p.next, alternative: "" });
    }
    for (const observation of observations) {
      if (action === "challenge") {
        excluded.add(JSON.stringify([key.sessionID, observation.version, observation.criterionID]));
      } else if ((action === "answer" || action === "check") && !excluded.has(JSON.stringify([key.sessionID, key.version, observation.criterionID]))) {
        result.push({ ...observation as Observation, ...key, observedAt, opportunityID: "",
          evidence: scope.sessionID ? String(observation.evidence ?? "") : "",
          hasSample: Boolean(fingerprint), origin: "submission" });
      }
    }
  }
  // All revisions of a task keep the earliest recorded snapshot in this
  // episode. Identical tasks across sessions also share the same identity.
  for (const item of result) item.opportunityID = occasions.get(item.sessionID + "/" + item.episodeID) ?? "unknown";
  if (withReviews && !scope.sessionID && !scope.sourceIDs.length) {
    const goals = scope.objective ? [scope.objective] : scope.mapGoals ?? linked?.goals;
    const links = await applicationRows(db, userID, scope.subjectID, {
      previousOnly, ...(goals && { goals }), ...(linked && { origins: [...linked.earlier, linked.current] }) });
    for (const link of links) {
      const { recognition: note, sessionID, version, objectiveID, objectiveVersion, targetSessionID } = link;
      const criterionID = note.criterionIDs[0];
      if (!criterionID || note.version !== version || linked && !linked.earlier.includes(targetSessionID)) continue;
      result.push({ sessionID, version, objectiveID, objectiveVersion, criterionID, appliedToSessionID: targetSessionID,
        observedAt: new Date(link.observed).toISOString(), origin: "conversation", result: link.part ? "developing" : "understood",
        ...(link.part && { part: { covered: link.part.covered, open: link.part.open }, nextStep: link.part.next }),
        evidence: "", reason: note.summary, alternative: "", hasSample: true, assisted: note.assisted,
        support: note.support ?? [], blocking: false, episodeID: note.episodeID, caseKind: "practice",
        opportunityID: "connection/" + link.occasion });
    }
    if (links.length) result.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.version - a.version);
  }
  // Practice is its own opportunity. Never insert it into a lesson's turn
  // history or count it a second time on return from a handoff.
  if (!scope.sessionID && !linked) {
    const p = practiceSessions;
    const goals = scope.objective ? [scope.objective] : scope.mapGoals;
    const saved = await db.select({ evidence: p.evidence }).from(p).where(and(
      eq(p.userId, userID), eq(p.subjectId, scope.subjectID), sql`${p.evidence} <> '[]'::jsonb`,
      goals ? inArray(p.proof, goals.map(hash)) : undefined,
      scope.sourceIDs.length ? sql`${p.state}->'sourceIDs' = ${JSON.stringify(scope.sourceIDs)}::jsonb` : undefined,
    )).orderBy(desc(p.createdAt)).limit(goals?.length === 1 ? 128 : 500);
    for (const row of saved) result.push(...row.evidence as unknown as Attempt[]);
    if (saved.length) result.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.version - a.version);
  }
  return result;
}

export function teachingEvidence(history: Attempt[], objectives: LearningObjective[]): JSONObject[] {
  const candidates = new Map(objectives.map(o => [o.id, o.version]));
  const eligible = history.filter(a => candidates.get(a.objectiveID) === a.objectiveVersion && a.result !== "unclear");
  const occasions = Map.groupBy(eligible, a => a.objectiveID + "/" + a.opportunityID + "/" + a.criterionID);
  return [...occasions.values()].slice(0, 12).flatMap(items => currentFinding(items) ?? [])
    .map(({ objectiveID, criterionID, result, assisted, caseKind }) => ({ objectiveID, criterionID, result, assisted, caseKind }));
}

// Personal activity is an optional read model, separate from the shared
// concept graph. Never attach a grade to a node or propagate it to neighbors.
export async function tutorMapActivity(tx: Transaction, userID: string, subjectID: string) {
  const subject = await ownedSubject(tx, userID, subjectID);
  const keys = [tutorSessions.objectiveId, tutorSessions.objectiveVersion];
  const latest = await tx.selectDistinctOn(keys, {
    objectiveID: tutorSessions.objectiveId, objectiveVersion: tutorSessions.objectiveVersion,
    sessionID: tutorSessions.id, finished: tutorSessions.finished, updatedAt: tutorSessions.updatedAt,
    sessionCount: sql<number>`(count(*) over (partition by ${tutorSessions.objectiveId}, ${tutorSessions.objectiveVersion}))::int`,
  }).from(tutorSessions).where(and(eq(tutorSessions.userId, userID), eq(tutorSessions.subjectId, subjectID),
    sql`not (${tutorSessions.state} ? 'pendingGoal')`))
    .orderBy(...keys, desc(tutorSessions.updatedAt), desc(tutorSessions.id));
  const p = practiceSessions;
  const independent = await tx.selectDistinctOn([p.objectiveId, p.objectiveVersion, p.proof], {
    objectiveID: p.objectiveId, objectiveVersion: p.objectiveVersion, proof: p.proof, sessionID: p.id,
    finished: sql<boolean>`${p.status} not in ('working','pending')`, updatedAt: p.updatedAt,
    sessionCount: sql<number>`(count(*) over (partition by ${p.objectiveId}, ${p.objectiveVersion}, ${p.proof}))::int`,
  }).from(p).where(and(eq(p.userId, userID), eq(p.subjectId, subjectID), eq(p.meaningful, true),
    sql`${p.status} <> 'skipped'`)).orderBy(p.objectiveId, p.objectiveVersion, p.proof, desc(p.updatedAt), desc(p.id));
  if (!latest.length && !independent.length) return { subjectID, revisionID: subject.revisionId, goals: [] };
  const current = new Map<string, LearningObjective>();
  for (const { row } of await objectiveCatalog(tx, userID, subjectID, "list")) {
    if (!row) continue;
    for (const goal of visibleObjectives(row.parts, row.hidden)) {
      current.set(goalKey(goal.id, goal.version), goal);
    }
  }
  // Keep the map compact and link to work without exposing its contents.
  const recent = new Map(latest.map(item => [goalKey(item.objectiveID, item.objectiveVersion), { ...item, tool: "tutor" }]));
  for (const { proof, ...item } of independent) {
    const key = goalKey(item.objectiveID, item.objectiveVersion);
    const goal = current.get(key);
    if (!goal || hash(goal) !== proof) continue;
    const previous = recent.get(key);
    const newest = previous && previous.updatedAt >= item.updatedAt ? previous : { ...item, tool: "practice" };
    recent.set(key, { ...newest, sessionCount: item.sessionCount + (previous?.sessionCount ?? 0) });
  }
  const active = [...recent.values()].flatMap(({ updatedAt: _updated, ...item }) => {
    const goal = current.get(goalKey(item.objectiveID, item.objectiveVersion));
    return goal ? [{ item, goal }] : [];
  });
  const now = Date.now();
  const summarize = ({ item, goal }: typeof active[number], history: Attempt[]) => {
    const { criteria, ...proficiency } = objectiveState(history, goal, now);
    const observations = criteria.flatMap(({ criterionID, latest, current: selected, independent, transfer, retention, revisit,
      discussedIndependently, discussedWithHelp, discussedTransfer, discussedRetention }) => {
      if (!latest) return [];
      const chosen = selected ?? latest;
      const current = history.find(a => a.criterionID === criterionID && a.sessionID === chosen.sessionID && a.version === chosen.version);
      const earlier = history.find(a => a.criterionID === criterionID && a.result === "met" && !a.assisted &&
        a.hasSample && current?.hasSample && a.observedAt < current.observedAt && a.opportunityID !== current.opportunityID);
      const priorIndependent = earlier ? { sessionID: earlier.sessionID, version: earlier.version, origin: earlier.origin } : null;
      return [{ ...chosen, criterionID, independentCases: independent, transfer, retention, revisit, priorIndependent,
        discussedIndependently, discussedWithHelp, discussedTransfer, discussedRetention }];
    });
    return { ...item, conceptID: goal.conceptID, conceptIDs: [...new Set([goal.conceptID, ...goal.conceptIDs])],
      observations, proficiency };
  };
  const goals = [];
  for (let i = 0; i < active.length; i += 24) {
    const batch = active.slice(i, i + 24);
    const recent = byObjective(await attempts(tx, userID, { subjectID, sourceIDs: [],
      mapGoals: batch.map(e => e.goal), voiceReviews: "previousActivity" }));
    for (const entry of batch) goals.push(summarize(entry, recent.get(goalKey(entry.goal.id, entry.goal.version)) ?? []));
  }
  return { subjectID, revisionID: subject.revisionId, goals };
}

// Several follow-ups, hints or new visualizations of one task constitute a
// single opportunity. An independent success retires earlier suggestions for
// this exact version. History is newest first.
function blockers(history: Attempt[], preferred: string | null) {
  const bySkill = new Map<string, { goal: string; objectiveID: string; criterionID: string;
    episodes: Map<string, Attempt>; firstEpisodes: Map<string, string> }>();
  const resolved = new Set<string>(), applied = new Map<string, Set<string>>();
  for (const item of history) {
    const goal = goalKey(item.objectiveID, item.objectiveVersion), key = goal + "/" + item.criterionID;
    if ((item.result === "met" || item.result === "understood") && !item.assisted) {
      resolved.add(key);
      if (item.hasSample && item.caseKind === "transfer") {
        const successes = applied.get(key) ?? new Set<string>();
        successes.add(item.opportunityID);
        applied.set(key, successes);
      }
    } else if (item.hasSample && item.blocking && item.hypothesis?.kind !== "slip" &&
        (item.result === "contradicted" || item.result === "partial" || item.result === "revisit")) {
      // Solving another familiar task does not settle a problem applying
      // the skill under a changed condition.
      if (item.hypothesis?.kind === "transfer") {
        const successes = applied.get(key);
        if (item.caseKind !== "transfer" || (successes && (successes.size > 1 || !successes.has(item.opportunityID)))) continue;
      } else if (resolved.has(key)) continue;
      const gap = bySkill.get(key) ?? { goal, objectiveID: item.objectiveID, criterionID: item.criterionID,
        episodes: new Map<string, Attempt>(), firstEpisodes: new Map<string, string>() };
      if (!gap.episodes.has(item.opportunityID)) gap.episodes.set(item.opportunityID, item);
      gap.firstEpisodes.set(item.opportunityID, item.episodeID);
      bySkill.set(key, gap);
    }
  }
  return [...bySkill.values()].filter(gap => gap.episodes.size >= 2)
    .sort((a, b) => Number(b.objectiveID === preferred) - Number(a.objectiveID === preferred) || b.episodes.size - a.episodes.size);
}

export function gapsFor(history: Attempt[], objectives: LearningObjective[], preferred: string | null = null,
  language?: ReviewLanguage) {
  const eligible = new Map(objectives.map(o => [goalKey(o.id, o.version), o]));
  return blockers(history, preferred).flatMap(({ goal, objectiveID, criterionID, episodes, firstEpisodes }) => {
    const objective = eligible.get(goal), criterion = objective?.criteria.find(c => c.id === criterionID);
    if (!objective || !criterion) return [];
    const target = language ?? reviewLanguage({ objective });
    const examples = [...episodes.values()].filter(item => item.hasSample).slice(0, 3)
      .map(item => localizedAssessment(item, objective, target))
      .map(({ sessionID, version, reason, origin }) => ({ sessionID, version, reason, origin }));
    const reason = examples[0]?.reason ?? criterion.meaning;
    return [{ objectiveID, criterionID, title: objective.title, skill: criterion.meaning, reason, episodes: episodes.size,
      // Preserve a learner's existing "Later" choice when the same original
      // episodes are still the supporting evidence.
      evidenceID: hash([goal, criterionID, [...firstEpisodes.values()].sort()]), examples }];
  }).slice(0, 10);
}

// These numbers order tasks only. They are never presented as scores.
function priorityStage(state: ReturnType<typeof summaryForGoal> | undefined, gap: boolean) {
  if (gap) return 0;
  if (state?.next === "retention") return 1;
  if (state?.next === "resolve") return 2;
  if (state?.next === "independent" && (state.supported || state.discussedWithHelp || state.developing)) return 3;
  if (!state || state.next === "introduce") return 4;
  if (state.next === "independent") return 5;
  return state.next === "transfer" ? 6 : 7;
}

/** Relevance and explicit choices take precedence over this ordering. A recent
 * session breaks ties only. Opening a task never demonstrates a criterion. */
export function planGoals(history: Attempt[], recent: { objectiveID: string; objectiveVersion: string }[], preferred: string | null) {
  const recency = new Map<string, number>(), gapOrder = new Map<string, number>();
  const historyByGoal = byObjective(history), now = Date.now();
  for (const entry of [...recent, ...history]) {
    const key = goalKey(entry.objectiveID, entry.objectiveVersion);
    if (!recency.has(key)) recency.set(key, recency.size);
  }
  for (const { goal } of blockers(history, preferred)) if (!gapOrder.has(goal)) gapOrder.set(goal, gapOrder.size);
  return (goal: LearningObjective) => {
    const key = goalKey(goal.id, goal.version), attempts = historyByGoal.get(key);
    const state = attempts && summaryForGoal(attempts, goal, now);
    // Relevance and a deliberate choice are already handled by the catalog.
    // A due check or a known obstacle gets attention before new material.
    // A conversation can guide that choice without recording a grade.
    const stage = priorityStage(state, gapOrder.has(key));
    return { stage, unassessed: !attempts?.length, distance: recency.get(key) ?? recency.size, gapOrder: gapOrder.get(key) };
  };
}

function visibleAssessment(item?: Attempt) {
  if (!item) return null;
  const { opportunityID: _private, ...fields } = item;
  return fields;
}

export function lessonProgress(history: Attempt[], objective: LearningObjective, language?: ReviewLanguage) {
  const formal = history.filter(e => e.origin === "submission" && e.objectiveID === objective.id && e.objectiveVersion === objective.version);
  const skills = objectiveState(formal, objective).criteria;
  return objective.criteria.map(({ id, meaning }) => {
    const skill = skills.find(s => s.criterionID === id)!;
    const attempt = formal.find(e => e.criterionID === id);
    const latest = visibleAssessment(attempt && localizedAssessment(attempt, objective, language));
    return { criterionID: id, meaning, independent: skill.independent > 0,
      transfer: skill.transfer, supported: skill.supported > 0, latest };
  });
}

/** This is an ordering for choosing a task, never a student score. */
export function practicePriority(result?: string, assisted?: boolean, caseKind?: string) {
  if (result === "revisit" || result === "partial" || result === "contradicted") return 0;
  if (assisted || result === "developing") return 1;
  if (result !== "met" && result !== "understood") return 2;
  return caseKind === "transfer" ? 4 : 3;
}

/** Pick one useful next opportunity. A single supported solution can call
 * for a fresh case without ever being reported as a recurring difficulty. */
export function nextPractice(lesson: TutorLesson, checks: Attempt[], focused: Attempt[] = []) {
  const { objective, recognitions = [] } = lesson;
  const language = reviewLanguage({ objective, history: lesson.history });
  // An old session may have a useful recommendation which the student has
  // since resolved. Use the same scoped evidence as a fresh topic launch.
  if (focused.length) {
    const state = summaryForGoal(focused, objective);
    const criterion = objective.criteria.find(c => c.id === state.nextCriterionID);
    if (criterion && state.lastObservedAt) {
      const recent = currentFinding(focused.filter(a => a.objectiveID === objective.id &&
        a.objectiveVersion === objective.version && a.criterionID === criterion.id));
      if (state.next === "transfer") {
        const questions = !lesson.settings.sourceIDs.length && applicationQuestions(objective, criterion, lesson.material);
        const prior = [...(lesson.guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []),
          ...lesson.history.filter(m => !m.live?.withdrawn && !m.live?.uncertain).map(m => m.text)];
        const fresh = (q: string) => freshQuestion(prior, q) &&
          !repeatsExample(q, prior, objective.title + " " + criterion.meaning);
        const next = questions && [questions.application, questions.review].find(q => q && fresh(q) &&
          (!language || reviewLanguage({ objective, question: q }) === language));
        // A recheck of the same example isn't a transfer opportunity.
        // Leave the new-example action on its own if no fresh prompt fits.
        const later = recent?.nextStep?.trim();
        const separate = later && !/\b(?:the learner|the student)\b/iu.test(later) && fresh(later);
        return { criterionID: criterion.id, suggestion: next ||
          (separate ? practiceText(later, criterion.meaning, recent?.reason ?? "", language) : null) };
      }
      const suggestion = state.next === "extend" || state.next === "retention" ? null :
        practiceText(recent?.nextStep, criterion.meaning, recent?.reason ?? "", language);
      return { criterionID: criterion.id, suggestion };
    }
  }
  const skills = objective.criteria.map(c => {
    const note = recognitions.findLast(r => r.criterionIDs.includes(c.id));
    const result = checks.find(a => a.criterionID === c.id && a.origin === "submission" && a.result !== "unclear");
    const fromNote = note && (!result || note.version > result.version);
    const priority = fromNote ? practicePriority(note.kind, note.assistedCriterionIDs.includes(c.id), note.caseKind) :
      practicePriority(result?.result, result?.assisted, result?.caseKind);
    const suggestion = fromNote ? practiceText(note.nextStep, c.meaning, note.summary + " " + note.evidence, language) : c.meaning;
    return { criterionID: c.id, suggestion, priority };
  });
  const first = skills.sort((a, b) => a.priority - b.priority)[0];
  if (!first) return null;
  // When the whole goal has been demonstrated, use a different application.
  return { criterionID: first.criterionID, suggestion: first.priority === 4 ? null : first.suggestion };
}
