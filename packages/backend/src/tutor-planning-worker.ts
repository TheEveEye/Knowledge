import { setTimeout as delay } from "node:timers/promises";
import { and, asc, desc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import type { AISelection } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { hash, jsonObject } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorLessonProfiles as jobs, tutorRecordings as reviews, tutorSessions as sessions } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { assessLesson, planningEvidence, profileBinding, type LessonProfile, type ProfileRow as Job } from "./tutor-lesson-profile.js";
import { completeNote, plannedTopic, plannerFor, planningEdition,
  validatePlanning, type validateTopicPlan, type SourceStamp } from "./tutor-planning.js";
import { courseIDFor } from "./course.js";
import { tutor060, tutor062, usesInvestigation } from "./tutor-version.js";

type Owner = { userId: string; subjectId: string };
type Result = ReturnType<typeof validatePlanning> & {
  edition: string; sources: SourceStamp[]; through?: string;
  reviewedCodes?: string[];
  topicRefreshes?: Record<string, ReturnType<typeof validateTopicPlan>>;
};

export async function queuePlanning(tx: Transaction, owner: Owner, sessionId: string, lesson: TutorLesson) {
  const courseID = lesson.objective.courseKey && courseIDFor(lesson.objective.courseKey);
  if (!plannedTopic(lesson.settings) || !courseID ||
      lesson.selection.funding !== "chatgpt" || !lesson.selection.connectionID) return;
  const root = lesson.liveRoot ?? sessionId;
  // A guided move closes a segment. Observe the complete visit once, in
  // the same order used for the goal numbers in the audio review.
  const members = await tx.select({ id:sessions.id, version:sessions.version,
    code:sql<string>`${sessions.state}#>>'{objective,courseKey}'` }).from(sessions)
    .where(and(eq(sessions.userId, owner.userId), eq(sessions.subjectId, owner.subjectId),
      eq(sessions.finished,true), or(eq(sessions.id,root), sql`${sessions.state}->>'liveRoot' = ${root}`),
      sql`${sessions.state}#>>'{settings,mode}' = 'topic'
        and ${sessions.state}#>'{settings,sourceIDs}' = '[]'::jsonb
        and ${sessions.state}#>>'{selection,connectionID}' = ${lesson.selection.connectionID}`))
    .orderBy(asc(sessions.createdAt));
  if (members[0]?.id !== root || members.at(-1)?.id !== sessionId ||
      !members.every(m => courseIDFor(m.code) === courseID)) return;
  const [review] = await tx.select({ id: reviews.id }).from(reviews).where(and(eq(reviews.userId,owner.userId),
    eq(reviews.subjectId,owner.subjectId),eq(reviews.sessionId,root),eq(reviews.latestId,sessionId),
    gt(reviews.expiresAt,new Date()))).for("share");
  if (lesson.enrolledForReview && !review) return;
  await tx.insert(jobs).values({ userId: owner.userId, subjectId: owner.subjectId, sessionId, members,
    reviewId:review?.id ?? null }).onConflictDoNothing();
}

const scope = (owner: Owner) => and(eq(jobs.userId, owner.userId), eq(jobs.subjectId, owner.subjectId));
// A changed or challenged segment invalidates the whole lesson account.
const intact = sql`not exists (select 1 from jsonb_array_elements(${jobs.members}) member
  left join knowledge.tutor_sessions s on s.id=(member->>'id')::uuid and s.user_id=${jobs.userId}
    and s.subject_id=${jobs.subjectId} and s.finished
  where s.id is null or s.version <> (member->>'version')::integer or exists
    (select 1 from knowledge.tutor_turns t where t.session_id=s.id and t.user_id=s.user_id and t.action='challenge'))`;

const stamp = (row: Pick<Job, "sessionId" | "members">) => ({ id:row.sessionId, version:hash(row.members) });

// Retain the first and latest comparisons for every objective in a linked
// visit, alongside recent work. Initial encounters must never crowd out the
// newest assessment or a late recovery. Read only the selected profiles.
async function sources(db: Database, job: Job, connectionID: string) {
  const rows = await db.select({ sessionId: jobs.sessionId, members: jobs.members, date: sessions.createdAt })
    .from(jobs).innerJoin(sessions,eq(sessions.id,jobs.sessionId)).where(and(scope(job),intact,
    sql`${sessions.state}#>>'{selection,connectionID}' = ${connectionID}
      and ${jobs.observations} is not null`))
    .orderBy(asc(sessions.createdAt),asc(sessions.id));
  const selected = new Set([job.sessionId, ...rows.slice(-12).map(row => row.sessionId)]);
  const last = new Map<string,string>();
  for (const row of rows) for (const { code } of row.members) {
    if (!last.has(code)) selected.add(row.sessionId);
    last.set(code, row.sessionId);
  }
  for (const id of last.values()) selected.add(id);
  return rows.filter(row => selected.has(row.sessionId));
}

async function latest(db: Database | Transaction, owner: Owner, connectionID: string) {
  const [row] = await db.select({ id: jobs.sessionId, result: jobs.result, date: sessions.createdAt,
    version: sql<string>`${sessions.state}#>>'{settings,voiceVersion}'` }).from(jobs)
    .innerJoin(sessions, eq(sessions.id, jobs.sessionId))
    .where(and(scope(owner), eq(jobs.status, "ready"),
      sql`${sessions.state}#>>'{selection,connectionID}' = ${connectionID}`))
    // A replay can finish after a more recent visit. Its new plan includes
    // both visits, in lesson order, without changing either lesson's date.
    .orderBy(desc(sql`coalesce((${jobs.result}->>'plannedAt')::timestamptz, ${sessions.createdAt})`)).limit(1);
  if (!row?.result) return;
  const result = row.result as Result;
  if (result.edition !== planningEdition(result.plans, row.version)) return;
  return { from: row.id, result, date:result.through ? new Date(result.through) : row.date };
}

export async function preparedVisit(db: Database | Transaction, owner: Owner, selection: AISelection, version?: string) {
  if (selection.funding !== "chatgpt" || !selection.connectionID) return;
  const ready = await latest(db, owner, selection.connectionID);
  if (!ready) return;
  const { sources: prior, plans: original, topicRefreshes } = ready.result;
  const current = await db.select({ sessionId:jobs.sessionId, members:jobs.members, date:sessions.createdAt })
    .from(jobs).innerJoin(sessions,eq(sessions.id,jobs.sessionId)).where(and(scope(owner),intact,
      sql`${sessions.state}#>>'{selection,connectionID}' = ${selection.connectionID}`,
      or(inArray(jobs.sessionId,prior.map(s=>s.id)),gt(sessions.createdAt,ready.date))));
  const valid = new Map(current.map(row => [row.sessionId, stamp(row).version]));
  if (!prior.every(s => valid.get(s.id) === s.version)) return;
  // Each refreshed objective shares the reviewed history but has its own
  // course edition. Preparing another topic leaves existing choices intact.
  const plans = (version === tutor060 || usesInvestigation(version)) && topicRefreshes ? original.map(p => {
    const refresh = topicRefreshes[p.code];
    return refresh?.plan.code === p.code && refresh.edition === planningEdition([refresh.plan]) ? refresh.plan : p;
  }) : original;
  const additional = current.filter(row => row.date > ready.date);
  // An entry in the planner exists even for untouched objectives. Only
  // an intact reviewed source can support referring to a previous encounter.
  // Older reviews can identify a single objective without inferring which
  // part of a multi-objective lesson the learner spoke about.
  const reviewed = version === tutor062 ? new Set(ready.result.reviewedCodes ??
    current.flatMap(r => r.members.length === 1 && prior.some(s=>s.id===r.sessionId) ? [r.members[0]!.code] : [])) : undefined;
  if (!additional.length) return { from: ready.from, plans, reviewed };
  const recent = new Set(additional.flatMap(row => row.members.map(m => m.code)));
  return { from: ready.from, reviewed, plans: plans.map(p => ({ ...p,
    learner: "Earlier evidence only. A more recent visit is unreviewed. Check afresh. " + p.learner,
  })).sort((a,b) => Number(recent.has(a.code)) - Number(recent.has(b.code))) };
}

const owns = (job: Job) => and(scope(job),eq(jobs.sessionId,job.sessionId),
  eq(jobs.attempts,job.attempts),eq(jobs.status,"running"));

async function prepare(db: Database, ai: AIService, job: Job, signal: AbortSignal) {
  const [row] = await db.select({ connection: sql<string>`${sessions.state}#>>'{selection,connectionID}'`,
    version: sql<string>`${sessions.state}#>>'{settings,voiceVersion}'` })
    .from(sessions).where(and(eq(sessions.id,job.sessionId),eq(sessions.userId,job.userId),
      eq(sessions.subjectId,job.subjectId),eq(sessions.finished,true)));
  if (!row?.connection) return;
  const recheck = async () => {
    const [active] = await db.select({ id:jobs.sessionId }).from(jobs).where(and(owns(job),intact));
    if (!active) throw Error("Lesson changed");
  };
  if (!job.observations) {
    await recheck();
    const profile = await assessLesson(db, ai, job, row.connection, signal, recheck);
    if (!profile?.observations.length) return;
    // A planning retry reuses this assessment. It cannot resend the audio
    // or re-assess a learner because the second model was unavailable.
    const [saved] = await db.update(jobs).set({ observations: ai.vault.seal(profile,profileBinding(job)) })
      .where(and(owns(job),intact)).returning({ id:jobs.sessionId });
    if (!saved) return;
  }
  const history = await sources(db,job,row.connection);
  const reviewedVisit = history.findIndex(h => h.sessionId === job.sessionId) + 1;
  if (!reviewedVisit) return;
  const notes = await db.select({ id:jobs.sessionId, observations:jobs.observations }).from(jobs)
    .where(and(scope(job),intact,inArray(jobs.sessionId,history.map(h => h.sessionId))));
  const byID = new Map(notes.map(n => [n.id,n.observations]));
  if (history.some(h => !byID.get(h.sessionId))) return;
  const evidence = planningEvidence(history.map(h => ({
    sessionID:h.sessionId, day:h.date.toISOString().slice(0,10), members:h.members,
    profile:ai.vault.open<LessonProfile>(byID.get(h.sessionId)!,profileBinding({...job, sessionId:h.sessionId})),
  })));
  if (!evidence.links.size) return;
  const previous = (await latest(db,job,row.connection))?.result;
  const stamps = history.map(stamp);
  const retained = (id: string) => previous?.sources.some(s =>
    s.id === id && stamps.some(t => t.id === s.id && t.version === s.version));
  const prior = previous && previous.sources.every(s => retained(s.id))
    ? { understanding:previous.understanding, revision:completeNote(previous.revision) } : undefined;
  const current = async () => hash((await sources(db,job,row.connection)).map(stamp)) === hash(stamps);
  const code = job.members[0]!.code;
  const { curriculum:course, instructions, schema } = plannerFor(code,row.version);
  const reviewedCodes = [...new Set(evidence.lessons.flatMap(l => l.observations.flatMap(o => o.linkedCodes)))];
  const response = await ai.respond(job.userId, {
    funding:"chatgpt", connectionID:row.connection, model:"gpt-6.3-astra", reasoning:"xhigh",
  }, "tutor_planning", instructions, [{role:"user",content:JSON.stringify({
    curriculum:course, prior, history:evidence.lessons, reviewedVisit,
  })}], schema, signal, true, undefined, undefined, async () => {
    await recheck();
    if (!await current()) throw Error("Evidence changed");
  });
  const result = validatePlanning(JSON.parse(response.text),evidence,row.version,code);
  if (!await current()) return;
  return { stamps, result:jsonObject({ ...result, reviewedCodes, sources:stamps, edition:planningEdition(result.plans, row.version),
    plannedAt:new Date().toISOString(), through:history.at(-1)!.date.toISOString() }) };
}

export async function processPlanning(db: Database, ai: AIService, signal: AbortSignal) {
  const job = await db.transaction(async tx => {
    // Wait for the audio observer without spending a retry or holding a
    // lease. Other students' completed reviews can proceed immediately.
    const [item] = await tx.select().from(jobs).where(and(inArray(jobs.status, ["queued", "running"]),
      lte(jobs.availableAt,new Date()),sql`not exists (select 1 from knowledge.tutor_recordings r
        where r.id=${jobs.reviewId} and r.expires_at>now() and r.status in ('collecting','queued','preparing','assessing'))`,
      sql`not exists (select 1 from knowledge.tutor_lesson_profiles earlier
        where earlier.user_id=${jobs.userId} and earlier.subject_id=${jobs.subjectId}
        and earlier.status in ('queued','running')
        and (earlier.created_at,earlier.session_id)<(${jobs.createdAt},${jobs.sessionId}))`))
      .orderBy(asc(jobs.createdAt)).limit(1).for("update",{skipLocked:true});
    if (!item) return;
    const [claimed] = await tx.update(jobs).set({ status:"running", attempts:item.attempts+1,
      availableAt:new Date(Date.now()+900_000) }).where(eq(jobs.sessionId,item.sessionId)).returning();
    return claimed;
  });
  if (!job) return false;
  try {
    const prepared = await prepare(db,ai,job,signal);
    signal.throwIfAborted();
    await db.transaction(async tx => {
      // Serialize publication with explicit review deletion. A withdrawn
      // earlier finding cannot survive in a newly published interpretation.
      const inputs = prepared ? await tx.select({id:jobs.sessionId}).from(jobs)
        .where(and(scope(job),intact,inArray(jobs.sessionId,prepared.stamps.map(s=>s.id)))).for("share") : [];
      const result = prepared && inputs.length === prepared.stamps.length ? prepared.result : null;
      await tx.update(jobs).set({status:result?"ready":"superseded",result}).where(owns(job));
    });
  } catch {
    await db.update(jobs).set({status:job.attempts>=2?"failed":"queued",
      availableAt:new Date(Date.now()+30_000)}).where(owns(job));
    if (!signal.aborted) process.stderr.write("Tutor planning attempt failed\n");
  }
  return true;
}

export async function runPlanning(db: Database, ai: AIService, signal: AbortSignal) {
  while (!signal.aborted) {
    try { if (await processPlanning(db,ai,signal)) continue; }
    catch { if (!signal.aborted) process.stderr.write("Tutor planning queue unavailable\n"); }
    await delay(5000,undefined,{signal}).catch(()=>{});
  }
}
