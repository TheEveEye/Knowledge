import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonObject, ownedSubject } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorLiveReviews as reviews, tutorSessions, tutorTurns } from "./schema.js";
import { checkObjective } from "./tutor.js";
import { relatedGoals } from "./tutor-topic-summary.js";
import { liveParts, liveProbeActive, withheldClaims } from "./tutor-progress.js";
import { reviewFailure } from "./tutor-live-recovery.js";
import type { Recognition, TutorLesson } from "./tutor-lesson.js";
import { describeWork } from "./tutor-board.js";
import { matchGroups } from "./tutor-activity.js";
import { assessLiveAnswer, boardEvidence, shouldAssessLiveAnswer, type LiveAssessment, type LiveAssessmentInput,
  type PartialEvidence, type PriorEvidence } from "./tutor-live-assessment.js";

type Review = typeof reviews.$inferSelect;
type Claim = Review & { leaseId: string };
type Input = LiveAssessmentInput & {
  episodeID: string; questionID: string; supportByCriterion: NonNullable<Recognition["supportByCriterion"]>;
  precedingVersion?: number; evidenceVersions?: number[]; streamID?: string; promptVersion: number;
  checkConnections?: boolean;
};
const released = { leaseId: null, leaseExpiresAt: null };
const owns = (r: Claim, status: "queued" | "running") => and(
  eq(reviews.turnId, r.turnId), eq(reviews.userId, r.userId), eq(reviews.subjectId, r.subjectId),
  eq(reviews.sessionId, r.sessionId), eq(reviews.version, r.version), eq(reviews.status, status),
  eq(reviews.leaseId, r.leaseId), gt(reviews.leaseExpiresAt, new Date()));

// Keep preflight and inference distinct. An expired preflight lease can be
// reclaimed. Once the model may have received the answer, never replay the
// request on restart. The original turn remains available in either case.
async function claim(db: Database): Promise<Claim | null> {
  return db.transaction(async tx => {
    const now = new Date();
    // Two worker processes can review different sessions. Within a session,
    // preserve order so a follow-up cannot race its preceding observation.
    const [row] = await tx.select().from(reviews)
      .where(and(inArray(reviews.status, ["queued", "running"]),
        or(isNull(reviews.leaseExpiresAt), lt(reviews.leaseExpiresAt, now)),
        sql`not exists (select 1 from ${reviews} older where older.user_id = ${reviews.userId}
          and older.subject_id = ${reviews.subjectId} and older.session_id = ${reviews.sessionId}
          and older.version < ${reviews.version} and older.status in ('queued','running'))`))
      .orderBy(asc(reviews.createdAt), asc(reviews.version)).limit(1).for("update", { skipLocked: true });
    if (!row) return null;
    if (row.status === "running" || row.attempts >= 3) {
      await tx.update(reviews).set({ ...released, status: "unresolved", result: { failure: "interrupted" }, updatedAt: now })
        .where(eq(reviews.turnId, row.turnId));
      return null;
    }
    const leaseId = randomUUID(), attempts = row.attempts + 1;
    await tx.update(reviews).set({ leaseId, attempts, leaseExpiresAt: new Date(now.getTime() + 30_000), updatedAt: now })
      .where(eq(reviews.turnId, row.turnId));
    return { ...row, leaseId, attempts };
  });
}

// Follow the same subject → session → review lock order as capture and
// correction. Never hold a transaction open while waiting for inference.
async function snapshot(tx: Transaction, row: Claim, input: Input, status: "queued" | "running") {
  await ownedSubject(tx, row.userId, row.subjectId, true);
  const [session] = await tx.select().from(tutorSessions).where(and(eq(tutorSessions.userId, row.userId),
    eq(tutorSessions.subjectId, row.subjectId), eq(tutorSessions.id, row.sessionId))).for("share");
  const [current] = await tx.select({ turnId: reviews.turnId }).from(reviews).where(owns(row, status)).for("update");
  if (!session || !current) return null;
  const lesson = session.state as unknown as TutorLesson;
  // The learner can finish or advance while a check runs. Compare with
  // the saved turn's task and its course proofs, never today's open board.
  if (lesson.selection.funding !== "chatgpt" || !lesson.selection.connectionID ||
      lesson.settings.sourceIDs.length || "pendingGoal" in lesson ||
      session.objectiveId !== input.objective.id || session.objectiveVersion !== input.objective.version ||
      hash(lesson.objective) !== hash(input.objective)) return null;
  const [turn] = await tx.select({ id: tutorTurns.id }).from(tutorTurns).where(and(eq(tutorTurns.id, row.turnId),
    eq(tutorTurns.userId, row.userId), eq(tutorTurns.subjectId, row.subjectId), eq(tutorTurns.sessionId, row.sessionId),
    eq(tutorTurns.version, row.version), eq(tutorTurns.action, "live"), eq(tutorTurns.objectiveId, input.objective.id),
    eq(tutorTurns.objectiveVersion, input.objective.version), eq(tutorTurns.boardId, input.board.id)));
  if (!turn) return null;
  await checkObjective(tx, row.userId, row.subjectId, lesson);
  // An explicit retry targets the selected ChatGPT account only for
  // this check. The original conversation and its funding stay immutable.
  const connectionID = row.result?.retryConnectionID;
  return typeof connectionID === "string" ? { ...lesson, selection: { ...lesson.selection, connectionID } } : lesson;
}

async function previousProbe(tx: Transaction, row: Claim, input: Input) {
  // A requested follow-up is only a possible lead. The assessor also needs
  // evidence that Live actually asked it before recording a difficulty.
  // A dependent revisit cannot itself start a chain of dependent notes.
  if (!input.streamID || input.recovery || input.correction || input.sharedConstruction || input.illustration) return null;
  const [prior] = await tx.select({
    version: reviews.version, status: reviews.status, episode: sql<string>`${reviews.input}->>'episodeID'`,
    stream: sql<string>`${reviews.input}->>'streamID'`, prompt: sql<string>`${reviews.input}->>'promptVersion'`,
    board: sql<string>`${reviews.input}#>>'{board,id}'`,
    kind: sql<string | null>`${reviews.result}#>>'{recognition,kind}'`,
    question: sql<string>`${reviews.input}->>'questionID'`, probe: sql<string | null>`${reviews.result}->>'probeCriterionID'`,
  }).from(reviews).where(and(eq(reviews.userId, row.userId), eq(reviews.subjectId, row.subjectId),
    eq(reviews.sessionId, row.sessionId), lt(reviews.version, row.version)))
    .orderBy(desc(reviews.version)).limit(1).for("share");
  if (prior?.status !== "complete" || prior.kind === "revisit" || prior.episode !== input.episodeID ||
      prior.stream !== input.streamID || prior.prompt !== String(input.promptVersion) || prior.board !== input.board.id ||
      input.history.findLast(m => m.role === "student")?.version !== prior.version ||
      !prior.question || !input.questionID || prior.question === input.questionID ||
      !prior.probe || !input.targetCriterionIDs.includes(prior.probe)) return null;
  return { version: prior.version, criterionID: prior.probe };
}

// Read bounded, already validated fragments only. A matching timestamp
// or the same topic name cannot join two exercises. Never follow a chain
// of judgments based on earlier judgments.
async function precedingEvidence(tx: Transaction, row: Claim, input: Input): Promise<PriorEvidence[]> {
  const versions = (input.evidenceVersions ?? (input.precedingVersion ? [input.precedingVersion] : []))
    .filter(v => Number.isInteger(v) && v > 0 && v < row.version).slice(0, 6);
  if (!versions.length || !input.streamID || input.correction || input.illustration || input.sharedConstruction ||
      input.work.strokes.length || input.recovery && input.recovery.kind !== "confirmation") return [];
  const previous = await tx.select({ version: reviews.version,
    parts: sql<PartialEvidence[]>`${liveParts}`,
    answer: sql<string>`${reviews.input}->>'answer'`,
    question: sql<string>`${reviews.input}->>'question'`,
    questionID: sql<string>`${reviews.input}->>'questionID'`,
    construction: sql<Pick<Input, "work" | "lastShared" | "groupCheck" | "sharedConstruction"> | null>`case
      when ${reviews.input}#>>'{board,kind}' <> 'prompt' then
      jsonb_build_object('work', ${reviews.input}->'work', 'lastShared', ${reviews.input}->'lastShared',
        'sharedConstruction', ${reviews.input}->'sharedConstruction',
        'groupCheck', ${reviews.input}->'groupCheck') end`,
    probe: sql<string | null>`${reviews.result}->>'probeCriterionID'`,
    shown: sql<string[] | null>`case when ${liveProbeActive} then ${reviews.result}#>'{recognition,criterionIDs}' end` })
    .from(reviews).where(and(eq(reviews.userId, row.userId), eq(reviews.subjectId, row.subjectId),
      eq(reviews.sessionId, row.sessionId), inArray(reviews.version, versions), eq(reviews.status, "complete"),
      sql`${reviews.input}->>'episodeID' = ${input.episodeID} and ${reviews.input}->>'streamID' = ${input.streamID}
        and ${reviews.input}->>'promptVersion' = ${String(input.promptVersion)} and ${reviews.input}#>>'{board,id}' = ${input.board.id}
        and ${reviews.input}->'illustration' is null and ${reviews.input}->'correction' is null
        and ${reviews.input}#>>'{objective,id}' = ${input.objective.id}
        and ${reviews.input}#>>'{objective,version}' = ${input.objective.version}`))
    .orderBy(desc(reviews.version)).for("share");
  const parts: PriorEvidence[] = [];
  const held = previous.some(p => p.shown?.length) ? await withheldClaims(tx, row.userId, [row.sessionId]) : {};
  const closed = new Set<string>(), seen = new Set<string>();
  // Revisions keep the speaker's place in the exchange even though they
  // have a newer database version. Follow the frozen conversational order.
  for (const prior of previous.sort((a, b) => versions.indexOf(a.version) - versions.indexOf(b.version))) {
    for (const id of prior.shown ?? []) if (!held[row.sessionId + "/" + prior.version]?.includes(id)) closed.add(id);
    if (prior.probe) closed.add(prior.probe);
    const index = input.history.findLastIndex(m => m.role === "student" && m.text === prior.answer &&
      (m.version === undefined || m.version === prior.version));
    // A learner can present a construction and explain it in the next
    // utterance. Rebuild only the cited, unchanged work from that turn.
    // An edited layout cannot inherit an earlier arrangement's evidence.
    const saved = prior.construction;
    if (!saved?.sharedConstruction && prior.questionID !== input.questionID &&
        prior.questionID !== String(input.promptVersion) && !input.history.some(m => m.role === "tutor" &&
          String(m.version) === prior.questionID && m.text.endsWith(prior.question))) continue;
    const same = saved && hash(saved.work) === hash(input.work);
    const edits = saved && same && !saved.groupCheck
      ? boardEvidence(describeWork(input.board, saved.work, saved.lastShared ?? undefined)) : [];
    // Board-only presentations have no speech witness. Recompute the
    // verified counts from the unchanged, still visible construction.
    // Never use the saved key itself as a model input or learner quote.
    const groups = saved && same ? matchGroups(input.board.ui, saved.work.activity, saved.groupCheck) : undefined;
    if (groups) edits.push(groups.evidence);
    if (index < 0 && !(saved?.sharedConstruction && edits.length)) continue;
    for (const part of prior.parts) {
      const key = part.criterionID + "/" + part.covered;
      if (closed.has(part.criterionID) || seen.has(key) || !input.targetCriterionIDs.includes(part.criterionID) ||
          !part.evidence.length || !part.evidence.every(w => w.trim() &&
            (edits.includes(w) || index >= 0 && prior.answer.includes(w)))) continue;
      const construction = part.evidence.some(w => edits.includes(w));
      if (construction && !input.boardEvidenceCriterionIDs.includes(part.criterionID) &&
          !input.constructionCriterionIDs?.includes(part.criterionID)) continue;
      const reply = input.history[index + 1]?.text;
      const possibleEcho = !construction && !part.assisted && !input.directHelp?.includes(part.criterionID) &&
        input.history.length === index + 2 && reply === input.question &&
        /^(?:yes|right|correct|exactly|ja|genau|richtig)[, !.]+[^.!?？]{1,140}[.!]\s+(?:what|how|why|which|was|wie|warum)\b[^.!?？]{1,160}[?？]$/iu.test(reply) &&
        !/\b(?:hint|remember|try|think of|for example|such as|zum beispiel|denk an)\b|[=⇒]/iu.test(reply) &&
        input.supportByCriterion[part.criterionID]?.every(kind => kind === "clue") === true;
      seen.add(key);
      parts.push({ ...part, version: prior.version, possibleEcho, ...(construction && { construction: true }),
        ...(prior.question !== input.question && { question: prior.question }) });
      if (parts.length >= 6) return parts.reverse();
    }
  }
  return parts.reverse();
}

function record(input: Input, version: number, result: LiveAssessment, probeVersion: number | null) {
  const note = result.recognition;
  let recognition: Recognition | null = null;
  if (note) {
    const assistedCriterionIDs = note.criterionIDs.filter(id => result.assistedCriterionIDs.includes(id) ||
      input.directHelp?.includes(id) || (!input.directHelp && input.assistedCriterionIDs.includes(id) &&
        !result.dependencies?.some(d => d.criterionID === id) && !result.originalApplications?.includes(id)));
    const supportByCriterion: NonNullable<Recognition["supportByCriterion"]> = {};
    for (const id of assistedCriterionIDs) {
      const support = input.supportByCriterion?.[id];
      supportByCriterion[id] = support?.length ? support : ["clue"];
    }
    const caseKind = note.kind === "understood" && !result.demonstratedTransfer ? "practice" : input.caseKind;
    recognition = { ...note, episodeID: input.episodeID, version, caseKind,
      ...(result.originalApplications?.length && { originalApplications: result.originalApplications }),
      ...(result.thinkingByCriterion && { thinkingByCriterion: result.thinkingByCriterion }),
      assisted: assistedCriterionIDs.length > 0, assistedCriterionIDs, supportByCriterion,
      support: [...new Set(Object.values(supportByCriterion).flat())] };
  }
  const applications = result.applications?.map(({ note, goal, assisted, part }) => {
    const support: NonNullable<Recognition["support"]> = assisted ? ["clue"] : [];
    const recognition: Recognition = { ...note, version, episodeID: input.episodeID, caseKind: "practice",
      assisted, assistedCriterionIDs: assisted ? note.criterionIDs : [], support };
    return { targetSessionID: goal.sessionID, objectiveID: goal.objective.id, objectiveVersion: goal.objective.version,
      proof: hash(goal.objective), topic: goal.topic,
      recognition: part ? { ...recognition, kind: "developing" } : recognition, ...(part && { part }) };
  });
  return jsonObject({ recognition, probeCriterionID: result.probeCriterionID,
    ...(result.conflictCriterionIDs?.length && { conflictCriterionIDs: result.conflictCriterionIDs }),
    ...(result.attention && { attention: result.attention }),
    ...(applications?.length && { applications }),
    ...(result.parts?.length && { parts: result.parts }),
    ...(result.dependencies?.length && { dependencies: result.dependencies }),
    ...(note?.kind === "revisit" ? { probeVersion } : {}) });
}

async function prepareReview(tx: Transaction, row: Claim, input: Input, signal: AbortSignal) {
  const lesson = await snapshot(tx, row, input, "queued");
  if (!lesson || !shouldAssessLiveAnswer(input)) {
    await tx.update(reviews).set({ ...released, status: "ignored", result: null, updatedAt: new Date() }).where(owns(row, "queued"));
    return null;
  }
  const probe = input.groupCheck ? null : await previousProbe(tx, row, input);
  const prior = input.groupCheck ? [] : await precedingEvidence(tx, row, input);
  const owner = { id: row.sessionId, userId: row.userId, subjectId: row.subjectId };
  const related = input.checkConnections && !input.correction && input.earlierIdeas?.length
    ? await relatedGoals(tx, owner, lesson) : [];
  signal.throwIfAborted();
  const [started] = await tx.update(reviews).set({ status: "running",
    leaseExpiresAt: new Date(Date.now() + 90_000), updatedAt: new Date() })
    .where(owns(row, "queued")).returning({ id: reviews.turnId });
  return started ? { selection: lesson.selection, probe, prior, related, owner } : null;
}

type Prepared = NonNullable<Awaited<ReturnType<typeof prepareReview>>>;

// Publication is local and can be retried under the existing lease. A
// withdrawn dependency invalidates a combined claim, not a separately
// witnessed part or a verified link to another goal.
async function publishReview(tx: Transaction, row: Claim, input: Input, task: Prepared,
  result: LiveAssessment, started: number, assessed: number) {
  const current = await snapshot(tx, row, input, "running");
  if (!current || hash(current.selection) !== hash(task.selection)) {
    await tx.update(reviews).set({ ...released, status: "ignored", result: null, updatedAt: new Date() })
      .where(owns(row, "running"));
    return;
  }
  const note = result.recognition;
  const prior = note?.kind === "revisit" ? await previousProbe(tx, row, input) : null;
  const dependencies = result.dependencies ?? [];
  const remaining = dependencies.length ? await precedingEvidence(tx, row, input) : [];
  const paired = dependencies.every(d => remaining.some(p => p.version === d.version && p.criterionID === d.criterionID));
  const confirmed = note?.kind !== "revisit" || prior && prior.version === task.probe?.version &&
    prior.criterionID === task.probe.criterionID && note.criterionIDs.length === 1 && note.criterionIDs[0] === prior.criterionID;
  const valid = result.applications?.length ? await relatedGoals(tx, task.owner, current) : [];
  const applications = result.applications?.filter(({ goal }) => valid.some(g =>
    g.sessionID === goal.sessionID && hash(g.objective) === hash(goal.objective))) ?? [];
  const checked = paired && confirmed ? result : { ...result, recognition: null, dependencies: [] };
  await tx.update(reviews).set({ ...released, status: "complete", updatedAt: new Date(),
    result: { ...record(input, row.version, { ...checked, applications }, prior?.version ?? null),
      ...(input.groupCheck && { method: "verifiedGroups" }),
      timingMs: { queued: Math.max(0, started - row.createdAt.getTime()), assessment: assessed - started,
        publication: Date.now() - assessed } } }).where(owns(row, "running"));
}

async function review(db: Database, ai: AIService, row: Claim, signal: AbortSignal) {
  const input = row.input as unknown as Input;
  let dispatched = false;
  let budget: AbortSignal | undefined;
  try {
    const task = await db.transaction(tx => prepareReview(tx, row, input, signal));
    if (!task) return;
    dispatched = true;
    const started = Date.now();
    budget = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
    const result = await assessLiveAnswer(ai, row.userId, task.selection,
      { ...input, prior: task.prior, related: task.related, previouslyProbed: task.probe?.criterionID ?? null }, budget);
    const assessed = Date.now();
    // Retry only the local publication. The provider call is outside this
    // loop and the lease check makes an uncertain commit idempotent.
    for (let attempt = 0; ; attempt++) {
      try {
        await db.transaction(tx => publishReview(tx, row, input, task, result, started, assessed));
        return;
      } catch (error) {
        if (error instanceof DomainError || signal.aborted || attempt >= 2) throw error;
        await delay(250 * (attempt + 1));
      }
    }
  } catch (error) {
    const retry = !dispatched && !(error instanceof DomainError) && row.attempts < 3;
    const failure = reviewFailure(budget?.aborted ? budget.reason : error);
    await db.update(reviews).set({ leaseId: null, leaseExpiresAt: retry ? new Date(Date.now() + row.attempts * 2_000) : null,
      status: retry ? "queued" : "unresolved", result: retry ? row.result : { failure }, updatedAt: new Date() })
      .where(owns(row, dispatched ? "running" : "queued"));
  }
}

// Notifications contain no identity or learner data. Postgres delivers
// them after commit. Always claim from the table, including on startup,
// after reconnecting and periodically in case a notification was lost.
export async function runLiveReviews(db: Database, ai: AIService, signal: AbortSignal) {
  let wake = new AbortController();
  let listener: PoolClient | undefined;
  let retryAfter = 0;
  const notify = () => wake.abort();
  const disconnected = () => {
    const client = listener;
    listener = undefined;
    if (client) {
      client.off("notification", notify);
      client.off("error", disconnected);
      client.off("end", disconnected);
      // LISTEN is connection-local. Do not return this socket to other jobs.
      client.release(true);
    }
    retryAfter = Date.now() + 10_000;
    notify();
  };
  try {
    while (!signal.aborted) {
      if (!listener && Date.now() >= retryAfter) {
        try {
          listener = await db.$client.connect();
          listener.on("notification", notify);
          listener.on("error", disconnected);
          listener.on("end", disconnected);
          await listener.query("LISTEN knowledge_tutor_review");
        } catch { disconnected(); }
      }
      if (signal.aborted) return;
      // Arm before checking the queue, not between the query and sleep.
      if (wake.signal.aborted) wake = new AbortController();
      try {
        const row = await claim(db);
        if (row) { await review(db, ai, row, signal); continue; }
      } catch {
        if (signal.aborted) return;
        process.stderr.write('{"event":"tutor_live_review_worker_unavailable"}\n');
        await delay(3_000, undefined, { signal }).catch(() => {});
        continue;
      }
      await delay(listener ? 1_000 : 250, undefined, { signal: AbortSignal.any([signal, wake.signal]) }).catch(() => {});
    }
  } finally {
    disconnected();
  }
}
