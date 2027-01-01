import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { LearningObjective } from "@knowledge/contracts";
import { hash, stringValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { entities, studyResources, tutorSessions, tutorTurns } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { applicationQuestions, freshQuestion } from "./tutor-application.js";
import { contrastHistory, practiceAnswerHidden, readTutorMaterial, solutionHidden, type TutorMaterial } from "./tutor-material.js";
import { liveTeacherVersions, tutor021, uses022Teaching } from "./tutor-version.js";

export type ResourceMode = "criteria" | "study";
type Origin = "compact" | "study";
type Example = { criterionID: string; origin: Origin; role: "application" | "evaluation"; prompt: string;
  version?: string; openingContrast?: true };
type Aid = Pick<TutorMaterial, "explanation" | "misconception" | "connection"> & { criterionID: string; origin: Origin };
export type LessonResources = {
  mode: ResourceMode; proof: string; edition?: string; examples: Example[]; aids: Aid[];
};

// Decide only when starting a new lesson. A guided handoff inherits the
// original choice, including the absence of a selector on older lessons.
export function resourceMode(voiceVersion: string | undefined): ResourceMode | undefined {
  if (!uses022Teaching(voiceVersion) && voiceVersion !== tutor021) return;
  const mode = process.env.KNOWLEDGE_TUTOR_RESOURCES ?? (uses022Teaching(voiceVersion) ? "study" : undefined);
  return mode === "criteria" || mode === "study" ? mode : undefined;
}

export function recentExercises(db: Database | Transaction, userID: string, subjectID: string,
  goal: LearningObjective, restricted: boolean) {
  const sameGoal = and(eq(tutorTurns.userId, userID), eq(tutorTurns.subjectId, subjectID),
    eq(tutorTurns.objectiveId, goal.id), eq(tutorTurns.objectiveVersion, goal.version));
  // Keep a separate small window of actual openings. A long discussion
  // or an old review saved against a fragment can hide the first task.
  const start = and(sameGoal, eq(tutorTurns.action, "start"),
    sql`${tutorTurns.payload}#>>'{settings,mode}' = 'topic'`,
    sql`${tutorTurns.payload}#>>'{board,instructions}' is not null`,
    restricted ? undefined : sql`${tutorTurns.payload}#>'{settings,sourceIDs}' = '[]'::jsonb`);
  const starts = db.select({ prompt: sql<string>`${tutorTurns.payload}->'board'->>'instructions'` })
    .from(tutorTurns).where(start)
    .orderBy(desc(tutorTurns.createdAt)).limit(restricted ? 1 : 4);
  // A follow-up late in a conversation can be the next session's
  // opening. A recorded task sample establishes exposure independently
  // of whether a voice review was queued, completed or later withdrawn.
  const recent = db.select({ prompt: sql<string[]>`array[
    coalesce(${tutorTurns.payload}#>>'{sample,board,instructions}', ''),
    ${tutorTurns.payload}#>>'{sample,prompt}']` })
    .from(tutorTurns).innerJoin(tutorSessions, and(eq(tutorSessions.id, tutorTurns.sessionId),
      eq(tutorSessions.userId, userID), eq(tutorSessions.subjectId, subjectID)))
    .where(and(sameGoal, sql`${tutorSessions.state}#>>'{settings,mode}' = 'topic'`,
      sql`${tutorSessions.state}#>'{settings,sourceIDs}' = '[]'::jsonb`,
      sql`${tutorTurns.payload}#>>'{sample,prompt}' is not null`))
    .orderBy(desc(tutorTurns.createdAt)).limit(12);
  // A question can reach the learner without an answer or a task sample.
  // Check the same short window as openings and return only matches from
  // each lesson's approved applications. No dialogue leaves the query.
  function delivered(proof: string) {
    const visits = db.select({ id: tutorSessions.id, state: tutorSessions.state }).from(tutorTurns)
      .innerJoin(tutorSessions, and(eq(tutorSessions.id, tutorTurns.sessionId),
        eq(tutorSessions.userId, userID), eq(tutorSessions.subjectId, subjectID),
        eq(tutorSessions.objectiveId, goal.id), eq(tutorSessions.objectiveVersion, goal.version)))
      .where(start).orderBy(desc(tutorTurns.createdAt)).limit(4);
    const board = db.select({ id: tutorTurns.id }).from(tutorTurns).where(and(sameGoal,
      sql`${tutorTurns.sessionId} = s.id and ${tutorTurns.action} in ('ask','next')`,
      sql`${tutorTurns.payload}->>'move' = 'moveOn'`,
      sql`${tutorTurns.payload}->'nextTargets' = jsonb_build_array(e->>'criterionID')`,
      sql`${tutorTurns.payload}#>>'{nextBoard,kind}' = 'prompt'`,
      sql`${tutorTurns.payload}#>>'{nextBoard,instructions}' = e->>'prompt'`));
    return sql<string[][]>`array(
      select distinct array[e->>'criterionID', e->>'prompt']
      from ${visits} s
      cross join lateral jsonb_array_elements(s.state#>'{resources,examples}') e
      where s.state#>>'{resources,proof}' = ${proof} and s.state#>>'{resources,mode}' = 'study'
        and s.state#>>'{settings,voiceVersion}' in ${liveTeacherVersions.filter(uses022Teaching)}
        and s.state#>'{settings,sourceIDs}' = '[]'::jsonb and e->>'role' = 'application'
        and (exists ${board} or ${spokenApplication(sql`s.state->'history'`, sql`e->>'prompt'`)})
    )`;
  }
  return { starts, recent, delivered };
}

// The bounded lesson history has the corrected captions. An old journal
// entry can still contain words that were withdrawn. Require the whole
// task at the start of a clear turn or across two adjacent captions.
function spokenApplication(history: SQL, prompt: SQL) {
  const clear = (m: SQL) => sql`${m} @> '{"role":"tutor","action":"live","live":{"uncertain":false}}'
    and not (${m}->'live' ?| array['withdrawn','blocked','visual','requestedVisual','endedWithConnection','continued','releasedTransitionID'])
    and ${m}#>'{live,promptVersion}' > '0'::jsonb
    and ${m}#>'{live,endMs}' > ${m}#>'{live,startMs}'`;
  return sql`exists (
    select 1 from jsonb_array_elements(${history}) with ordinality as h(line, n)
    cross join lateral (select ${history}->(n::int-2) as prior) p
    where ${clear(sql`line`)} and (
      line->>'text' = ${prompt} or starts_with(line->>'text', (${prompt}) || ' ')
      or (n > 1 and ${clear(sql`prior`)}
        and prior#>'{live,streamID}' = line#>'{live,streamID}'
        and prior#>'{live,promptVersion}' = line#>'{live,promptVersion}'
        and (line#>>'{live,startMs}')::bigint - (prior#>>'{live,endMs}')::bigint between 0 and 2999
        and (prior->>'text') || ' ' || (line->>'text') = ${prompt})
    )
  )`;
}

// Load once, inside the checked launch transaction. Keep only the public
// fields that can actually be spoken. No answers, probes, previous learner
// text or private evidence travel into the lesson or the Live context.
export async function pinResources(tx: Transaction, userID: string, subjectID: string,
  lesson: TutorLesson, mode: ResourceMode | undefined) {
  const { settings, objective: goal, material, guide } = lesson;
  if (!mode || settings.sourceIDs.length || settings.mode === "problem" || "pendingGoal" in lesson) return;
  const proof = hash(goal);
  const { starts, recent, delivered } = recentExercises(tx, userID, subjectID, goal, false);
  const [context] = await tx.select({
    topic: sql<string>`${entities.record}->'fields'->>'name'`,
    starts: sql<string[]>`array(${starts})`, recent: sql<string[][]>`array(${recent})`,
    delivered: mode === "study" && settings.mode === "topic" && uses022Teaching(settings.voiceVersion)
      ? delivered(proof) : sql<null>`null`,
    resource: studyResources.resource, solutions: studyResources.solutions,
  }).from(entities).leftJoin(studyResources, and(eq(studyResources.userId, userID),
    eq(studyResources.subjectId, subjectID), eq(studyResources.conceptId, goal.conceptID),
    eq(studyResources.proof, proof)))
    .where(and(eq(entities.id, goal.conceptID), eq(entities.subjectId, subjectID),
      eq(entities.userId, userID), eq(entities.kind, "concept")))
    .orderBy(desc(studyResources.createdAt), desc(studyResources.version)).limit(1);
  if (!context) return;
  const { topic, resource: study, solutions } = context;
  const previous = [...context.starts, ...context.recent.flat().filter(Boolean).reverse()];
  const seen = (skill: string, text: string) => context.delivered?.some(([id, prompt]) => id === skill && prompt === text);
  const pin: LessonResources = { mode, proof, examples: [], aids: [] };
  lesson.resources = pin;
  if (study) {
    if (study.objectiveID !== goal.id || study.objectiveVersion !== goal.version || study.conceptID !== goal.conceptID ||
        study.requirement?.scope === "optional" && settings.scope === "required") return;
    pin.edition = study.version;
  }

  function include(note: TutorMaterial | undefined, origin: Origin) {
    if (!note) return;
    const criterion = goal.criteria[note.criterionIndices[0]!];
    if (!criterion) return;
    const criterionID = criterion.id;
    const { explanation, misconception, connection } = note;
    if ((explanation || misconception || connection) && !pin.aids.some(a => a.criterionID === criterionID)) {
      pin.aids.push({ criterionID, origin, explanation, misconception, connection });
    }
    const reviewed = applicationQuestions(goal, criterion, note, topic);
    if (!reviewed) return;
    for (const role of ["application", "evaluation"] as const) {
      const prompt = role === "application" ? reviewed.application : reviewed.review;
      if (!prompt || prompt === goal.openingActivity?.prompt || pin.examples.some(t => t.prompt === prompt) ||
          (role === "application" && seen(criterionID, prompt))) continue;
      // Older compact notes and explicit activity refreshes can stand on
      // their own. When a matching edition exists, apply the same check in
      // both arms. A compact copy must not bypass a rejected study case.
      const linked = study?.tasks.filter(t => t.prompt === prompt) ?? [];
      let version: string | undefined;
      let paired = false;
      for (const task of linked) {
        if (task.role !== role || task.criterionIDs.length !== 1 || task.criterionIDs[0] !== criterionID ||
            task.representations.length !== 1 || task.representations[0] !== "prompt") continue;
        const key = solutions?.[task.version];
        if (!key || typeof key !== "object" || Array.isArray(key)) continue;
        const answer = stringValue(key.answer).trim();
        // A grouped answer includes its derivation. Check the conclusion
        // alone against the headings that have been added since review.
        const hidden = key.probe ? practiceAnswerHidden : solutionHidden;
        if (!answer || !hidden(answer, topic, goal.title, material?.outcome ?? "",
          guide?.outcome ?? "", guide?.currentTopic ?? "", lesson.current.board.title, prompt)) continue;
        version = task.version;
        // Only a proof-matched study key can establish the relation to the
        // opening. No text from the private comparison enters the lesson.
        const { probe } = key, opening = goal.openingActivity;
        paired = mode === "study" && role === "application" && opening?.kind === "prompt" &&
          opening.criterionIndices[0] === note.criterionIndices[0] && !!probe && typeof probe === "object" &&
          !Array.isArray(probe) && probe.openingContrast === true;
        break;
      }
      if (!version && (origin === "study" || linked.length)) continue;
      if (!freshQuestion(contrastHistory(previous, paired ? goal.openingActivity?.prompt : undefined), prompt)) continue;
      pin.examples.push({ criterionID, origin, role, prompt, ...(version && { version }),
        ...(paired && { openingContrast: true }) });
    }
  }

  include(material, "compact");
  // The matched-pool comparison deliberately has exactly the old choices.
  if (mode !== "study" || !study) return;
  const empty = { outcome: "", application: "", evaluation: "", explanation: "", misconception: "", connection: "" };
  for (const help of study.guides ?? []) {
    const index = goal.criteria.findIndex(c => c.id === help.criterionID);
    include(readTutorMaterial({ ...empty, criterionIndices: [index], explanation: help.explanation,
      misconception: help.contrast, connection: help.connection }, goal), "study");
  }
  for (const task of study.tasks) {
    if (task.role === "opening") continue;
    const index = goal.criteria.findIndex(c => c.id === task.criterionIDs[0]);
    include(readTutorMaterial({ ...empty, criterionIndices: [index], [task.role]: task.prompt }, goal), "study");
  }
  const { current } = lesson;
  return current.targetCriterionIDs?.length === 1 && current.prompt.supplemental && current.board.instructions === material?.application &&
    seen(current.targetCriterionIDs[0]!, current.board.instructions);
}
