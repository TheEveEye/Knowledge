import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { MaterialChoice } from "@knowledge/contracts";
import type { Database, Transaction } from "./database.js";
import { entities, learningEvents as e, practiceSessions as p, recallMaterials as m, recallSessions as r,
  recallTargets as t, subjects, tutorSessions as l } from "./schema.js";
import { readingResolver } from "./lesson-sources.js";
import { recentReadingFields, visibleReadingTitle } from "./recent-readings.js";
import { DomainError, hash, ownedSubject, requireValue } from "./core.js";
import { recentGuidedLesson } from "./tutor-topic-summary.js";
import { tutorCatalog } from "./tutor-catalog.js";
import { attempts, gapsFor } from "./tutor-progress.js";
import { currentFindings, objectiveState } from "./tutor-proficiency.js";

type Session = {
  id: string; subjectID: string; title: string; updatedAt: Date; finished: boolean; meaningful: boolean;
  tool: "practice" | "tutor" | "recall"; voice?: boolean;
  objectiveID?: string; objectiveVersion?: string; status?: string; proof?: string; restricted?: boolean;
  reading?: MaterialChoice;
};
type Suggestion = {
  subjectID: string; title: string; tool: "tutor" | "practice" | "recall"; reason: string;
  sessionID?: string; previousID?: string; previousTool?: string; objectiveID?: string; objectiveVersion?: string;
  conceptID?: string; criterionID?: string; revisitAt?: string; priority: number;
  reading?: MaterialChoice;
};

// Summaries never transport work, prompts, answer keys or transcripts.
// This separate read can finish after the library is already usable.
async function summaries(tx: Transaction, owner: string, subjectID?: string) {
  const sessions: Session[] = [];
  const readers = new Map<string, ReturnType<typeof readingResolver>>();
  for (const finished of [false, true]) {
    const limit = finished ? 30 : 100;
    const practice = await tx.select({ id: p.id, subjectID: p.subjectId, title: p.title, status: p.status,
      objectiveID: p.objectiveId, objectiveVersion: p.objectiveVersion, proof: p.proof, meaningful: p.meaningful,
      restricted: sql<boolean>`jsonb_array_length(${p.state}->'sourceIDs') > 0`, updatedAt: p.updatedAt,
    }).from(p).where(and(eq(p.userId, owner), subjectID ? eq(p.subjectId, subjectID) : undefined,
      finished ? sql`${p.status} not in ('working','pending')` : sql`${p.status} in ('working','pending')`))
      .orderBy(desc(p.updatedAt)).limit(limit);
    for (const row of practice) sessions.push({ ...row, tool: "practice", finished });
    const lessons = await tx.select({ id: l.id, subjectID: l.subjectId, updatedAt: l.updatedAt,
      revision: subjects.revisionId, ...recentReadingFields,
      title: sql<string>`coalesce(${l.state}#>>'{guide,title}', ${l.state}#>>'{objective,title}', 'Tutor')`,
      objectiveID: l.objectiveId, objectiveVersion: l.objectiveVersion,
      restricted: sql<boolean>`jsonb_array_length(${l.state}#>'{settings,sourceIDs}') > 0`,
      meaningful: sql<boolean>`${l.version} > 1 and (coalesce(${l.state}#>>'{current,draft}', '') <> '' or
        jsonb_path_exists(${l.state}, '$.history[*] ? (@.role == "student")') or
        ${l.state}#>'{current,lastSubmission}' <> 'null'::jsonb)`,
    }).from(l).innerJoin(subjects, and(eq(subjects.userId, l.userId), eq(subjects.id, l.subjectId)))
      .where(and(eq(l.userId, owner), subjectID ? eq(l.subjectId, subjectID) : undefined,
      eq(l.finished, finished), recentGuidedLesson, sql`not (${l.state} ? 'pendingGoal')`))
      .orderBy(desc(l.updatedAt)).limit(limit);
    for (const row of lessons) {
      let title = row.title;
      if (row.reading) {
        const resolve = readers.get(row.subjectID) ?? readingResolver(tx, owner, row.subjectID);
        readers.set(row.subjectID, resolve);
        const current = await visibleReadingTitle(resolve, row.revision, row);
        if (!current) continue;
        title = current;
      }
      const { id, subjectID, updatedAt, objectiveID, objectiveVersion, meaningful, restricted } = row;
      sessions.push({ id, subjectID, updatedAt, objectiveID, objectiveVersion, meaningful, restricted,
        ...(row.reading && { reading: { id: row.reading.id, version: row.reading.version } }),
        title, tool: "tutor", finished });
    }
    const reviews = await tx.select({ id: r.id, subjectID: r.subjectId, updatedAt: r.updatedAt,
      title: sql<string>`coalesce(${entities.record}#>>'{fields,name}', case when ${r.state} ? 'practiceID' then 'One review' else 'Recall' end)`,
      voice: sql<boolean>`coalesce(${r.state}->>'mode', 'text') = 'voice'`,
      meaningful: sql<boolean>`coalesce((${r.state}->>'index')::integer, 0) > 0 or
        coalesce(jsonb_array_length(${r.state}#>'{episode,turns}'), 0) > 0`,
    }).from(r).leftJoin(entities, and(eq(entities.userId, r.userId), eq(entities.subjectId, r.subjectId),
      sql`${entities.id} = (${r.state}->>'topicID')::uuid`)).where(and(eq(r.userId, owner), eq(r.finished, finished),
      subjectID ? eq(r.subjectId, subjectID) : undefined, sql`jsonb_array_length(${r.state}->'queue') > 0`))
      .orderBy(desc(r.updatedAt)).limit(limit);
    for (const row of reviews) sessions.push({ ...row, tool: "recall", finished });
  }
  return sessions.sort((a, b) => Number(a.finished) - Number(b.finished) || b.updatedAt.getTime() - a.updatedAt.getTime());
}

const scope = { topicID: null, conceptID: null, sourceIDs: [], query: "" };
async function suggest(tx: Transaction, owner: string, subjectID: string, sessions: Session[]): Promise<Suggestion | null> {
  const paused = sessions.find(s => !s.finished && s.meaningful);
  if (paused) {
    if (paused.tool === "practice" && paused.objectiveID) {
      const current = await tutorCatalog(tx, owner, subjectID, { ...scope, objectiveID: paused.objectiveID }, "selected");
      if (!current.objectives[0] || hash(current.objectives[0]) !== paused.proof) return null;
    }
    return { subjectID, title: paused.title, tool: paused.tool, reason: "resume", sessionID: paused.id, priority: 0,
      ...(paused.reading && { reading: paused.reading }) };
  }
  const last = sessions.find(s => s.finished && s.tool !== "recall" && s.meaningful && !s.restricted);
  if (!last?.objectiveID || last.status === "skipped") return null;
  const { objectives } = await tutorCatalog(tx, owner, subjectID, { ...scope, objectiveID: last.objectiveID }, "selected");
  const goal = objectives[0];
  if (!goal || goal.version !== last.objectiveVersion || last.proof && last.proof !== hash(goal)) return null;
  const history = await attempts(tx, owner, { subjectID, sourceIDs: [], objective: goal });
  const result = objectiveState(history, goal);
  const gap = gapsFor(history, [goal])[0];
  const previous = currentFindings(history).find(a => a.criterionID === (gap?.criterionID ?? result.nextCriterionID));
  if (!previous) return null;
  const [concept] = await tx.select({ name: sql<string>`${entities.record}#>>'{fields,name}'` }).from(entities)
    .where(and(eq(entities.userId, owner), eq(entities.subjectId, subjectID), eq(entities.id, goal.conceptID)));
  const base = { subjectID, objectiveID: goal.id, objectiveVersion: goal.version, conceptID: goal.conceptID,
    criterionID: previous.criterionID,
    title: concept?.name || goal.title, previousID: previous.sessionID, previousTool: previous.origin === "practice" ? "practice" : "tutor" };
  // Do not refill Today as soon as the learner taps Done. Wait for a
  // separate visit. A new task never supplies another retrieval rating.
  if (last.tool === "practice" && Date.now() - last.updatedAt.getTime() < 86_400_000) return null;
  if (gap) return { ...base, tool: "tutor", reason: "difficulty", priority: 1 };
  if (previous.assisted) return { ...base, tool: "practice", reason: "help", priority: 2 };
  if (result.next === "retention") return { ...base, tool: "practice", reason: "later", priority: 3 };
  if (result.next === "resolve" || previous.result === "developing") return { ...base, tool: "practice", reason: "retry", priority: 4 };
  if (last.tool === "tutor" && result.next === "transfer") return { ...base, tool: "practice", reason: "apply", priority: 5 };
  return null;
}

// Read the oldest eligible explicit request first, even if its parent is
// outside the recent history window. Only generate on a deliberate tap.
async function revisit(tx: Transaction, owner: string, subjectID?: string): Promise<Suggestion | null> {
  const at = sql<string>`${p.state}#>>'{revisit,at}'`;
  const plans = await tx.select({ at, id: p.id, subjectID: p.subjectId, title: p.title,
    proof: p.proof, objectiveID: p.objectiveId, objectiveVersion: p.objectiveVersion,
    criterionID: sql<string>`${p.state}#>>'{revisit,criterionID}'`,
    sourceIDs: sql<string[]>`${p.state}->'sourceIDs'`,
    topicID: sql<string | null>`${p.state}->>'topicID'`, conceptID: sql<string | null>`${p.state}->>'conceptID'`,
  }).from(p).where(and(eq(p.userId, owner), subjectID ? eq(p.subjectId, subjectID) : undefined,
    eq(p.status, "checked"), sql`${at} <= ${new Date().toISOString()}`)).orderBy(at, p.id).limit(10);
  for (const plan of plans) {
    try {
      const { objectives } = await tutorCatalog(tx, owner, plan.subjectID, { query: "", objectiveID: plan.objectiveID,
        topicID: plan.topicID, conceptID: plan.conceptID, sourceIDs: plan.sourceIDs }, "selected");
      const goal = objectives[0];
      if (!goal || hash(goal) !== plan.proof || !goal.criteria.some(c => c.id === plan.criterionID)) continue;
      return { tool: "practice", reason: "planned", previousTool: "practice", previousID: plan.id, priority: 1,
        subjectID: plan.subjectID, title: plan.title, criterionID: plan.criterionID, revisitAt: plan.at,
        objectiveID: goal.id, objectiveVersion: goal.version, conceptID: goal.conceptID };
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "NOT_FOUND")) throw error;
    }
  }
  return null;
}

export async function studyActivity(db: Database, owner: string, subjectID?: string) {
  return db.transaction(async tx => {
    if (subjectID) await ownedSubject(tx, owner, subjectID);
    const sessions = await summaries(tx, owner, subjectID);
    const suggestions: Suggestion[] = [];
    // Bound source checks on the global screen. A subject always gets a
    // scoped lookup irrespective of its position in global recency order.
    // Keep unopened exercises in Sessions without letting them or completed
    // Recall batches crowd meaningful work out of the source-check budget.
    const candidates = sessions.filter(s => s.meaningful && (!s.finished || s.tool !== "recall" && !s.restricted));
    for (const [subject, list] of [...Map.groupBy(candidates, s => s.subjectID)].slice(0, 4)) {
      try {
        const suggestion = await suggest(tx, owner, subject, list);
        if (suggestion) suggestions.push(suggestion);
      } catch (error) {
        if (!(error instanceof DomainError && error.code === "NOT_FOUND")) throw error;
      }
    }
    const planned = await revisit(tx, owner, subjectID);
    if (planned) suggestions.unshift(planned);
    return { suggestions: suggestions.sort((a, b) => a.priority - b.priority),
      sessions: sessions.map(({ id, subjectID, title, tool, voice, finished, updatedAt, status }) =>
        ({ id, subjectID, title, tool, voice, finished, updatedAt: updatedAt.toISOString(), status })) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

// Offer a change of task only after distinct, fair reasoning misses.
// Ignore recognition, labels, skips, undo, extra credit, and superseded attempts.
export async function afterRecall(db: Database, owner: string, id: string) {
  return db.transaction(async tx => {
    const [session] = await tx.select({ subjectID: r.subjectId, finished: r.finished,
      fromPractice: sql<boolean>`${r.state} ? 'practiceID'` }).from(r).where(and(eq(r.id, id), eq(r.userId, owner)));
    const { subjectID, finished, fromPractice } = requireValue(session);
    if (!finished || fromPractice) return { suggestion: null };
    const recent = await tx.select({ target: e.targetId, material: m.entityId, sessionID: e.sessionId, time: e.createdAt,
      concept: sql<string>`${m.snapshot}->>'conceptID'`, question: sql<string>`${e.payload}#>>'{episode,question,id}'`,
      missed: sql<boolean>`${e.payload}->>'rating' = '1' and ${e.payload}->>'supportedCorrect' = 'false'
        and ${e.payload}#>>'{episode,question,goal}' in ('distinction','explanation','sequence','association')
        and ${e.payload}#>>'{episode,assessments,0,taskFairness,status}' = 'fair'
        and ${e.payload}#>>'{episode,sourceRevealed}' = 'false' and ${e.payload}->>'recognition' = 'false'
        and coalesce(${e.payload}#>>'{episode,voiceAssistanceBeforeAnswer}', 'false') = 'false'
        and ${e.payload}#>>'{episode,signature}' = ${t.signature}`,
    }).from(e).innerJoin(t, and(eq(t.userId, e.userId), eq(t.subjectId, e.subjectId), eq(t.id, e.targetId)))
      .innerJoin(m, and(eq(m.userId, t.userId), eq(m.subjectId, t.subjectId), eq(m.id, t.materialId)))
      .where(and(eq(e.userId, owner), eq(e.subjectId, subjectID), eq(e.kind, "review"), isNull(e.relatedEventId),
        eq(t.retired, false), eq(t.excluded, false), eq(m.status, "ready"), eq(m.signature, t.signature),
        sql`not exists (select 1 from ${e} undone where undone.related_event_id = ${e.id}
          and undone.user_id = ${e.userId} and undone.kind = 'undo')`))
      .orderBy(desc(e.createdAt)).limit(100);
    for (const rows of Map.groupBy(recent, a => a.target).values()) {
      const first = rows[0], second = rows[1];
      if (!first?.missed || !second?.missed || first.sessionID !== id || !first.concept || first.question === second.question) continue;
      const { objectives } = await tutorCatalog(tx, owner, subjectID, { ...scope, conceptID: first.concept }, "catalog");
      const goal = objectives.find(g => g.materialIDs.includes(first.material) && g.dimension !== "comprehension");
      if (!goal) continue;
      const prior = await attempts(tx, owner, { subjectID, sourceIDs: [], objective: goal });
      if (prior.some(a => !a.assisted && a.result === "met" && Date.parse(a.observedAt) > first.time.getTime())) continue;
      return { suggestion: { subjectID, objectiveID: goal.id, objectiveVersion: goal.version, conceptID: first.concept,
        title: goal.title, tool: "practice", reason: "reasoning", priority: 1 } };
    }
    return { suggestion: null };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
