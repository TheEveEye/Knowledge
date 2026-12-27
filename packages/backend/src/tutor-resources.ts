import { and, desc, eq, sql } from "drizzle-orm";
import type { LearningObjective } from "@knowledge/contracts";
import { hash, stringValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { entities, studyResources, tutorSessions, tutorTurns } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { applicationQuestions, freshQuestion } from "./tutor-application.js";
import { readTutorMaterial, solutionHidden, type TutorMaterial } from "./tutor-material.js";
import { tutor021, tutor022 } from "./tutor-version.js";

export type ResourceMode = "criteria" | "study";
type Origin = "compact" | "study";
type Example = { criterionID: string; origin: Origin; role: "application" | "evaluation"; prompt: string; version?: string };
type Aid = Pick<TutorMaterial, "explanation" | "misconception" | "connection"> & { criterionID: string; origin: Origin };
export type LessonResources = {
  mode: ResourceMode; proof: string; edition?: string; examples: Example[]; aids: Aid[];
};

// Decide only when starting a new lesson. A guided handoff inherits the
// original choice, including the absence of a selector on older lessons.
export function resourceMode(voiceVersion: string | undefined): ResourceMode | undefined {
  if (voiceVersion !== tutor022 && voiceVersion !== tutor021) return;
  const mode = process.env.KNOWLEDGE_TUTOR_RESOURCES ?? (voiceVersion === tutor022 ? "study" : undefined);
  return mode === "criteria" || mode === "study" ? mode : undefined;
}

export function recentExercises(db: Database | Transaction, userID: string, subjectID: string,
  goal: LearningObjective, restricted: boolean) {
  const sameGoal = and(eq(tutorTurns.userId, userID), eq(tutorTurns.subjectId, subjectID),
    eq(tutorTurns.objectiveId, goal.id), eq(tutorTurns.objectiveVersion, goal.version));
  // Keep a separate small window of actual openings. A long discussion
  // or an old review saved against a fragment can hide the first task.
  const starts = db.select({ prompt: sql<string>`${tutorTurns.payload}->'board'->>'instructions'` })
    .from(tutorTurns).where(and(sameGoal, eq(tutorTurns.action, "start"),
      sql`${tutorTurns.payload}#>>'{settings,mode}' = 'topic'`,
      sql`${tutorTurns.payload}#>>'{board,instructions}' is not null`,
      restricted ? undefined : sql`${tutorTurns.payload}#>'{settings,sourceIDs}' = '[]'::jsonb`))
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
  return { starts, recent };
}

// Load once, inside the checked launch transaction. Keep only the public
// fields that can actually be spoken. No answers, probes, previous learner
// text or private evidence travel into the lesson or the Live context.
export async function pinResources(tx: Transaction, userID: string, subjectID: string,
  lesson: TutorLesson, mode: ResourceMode | undefined) {
  const { settings, objective: goal, material, guide } = lesson;
  if (!mode || settings.sourceIDs.length || settings.mode === "problem" || "pendingGoal" in lesson) return;
  const proof = hash(goal);
  const { starts, recent } = recentExercises(tx, userID, subjectID, goal, false);
  const [context] = await tx.select({
    topic: sql<string>`${entities.record}->'fields'->>'name'`,
    starts: sql<string[]>`array(${starts})`, recent: sql<string[][]>`array(${recent})`,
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
          !freshQuestion(previous, prompt)) continue;
      // Older compact notes and explicit activity refreshes can stand on
      // their own. When a matching edition exists, apply the same check in
      // both arms. A compact copy must not bypass a rejected study case.
      const linked = study?.tasks.filter(t => t.prompt === prompt) ?? [];
      const version = linked.find(task => {
        if (task.role !== role || task.criterionIDs.length !== 1 || task.criterionIDs[0] !== criterionID ||
            task.representations.length !== 1 || task.representations[0] !== "prompt") return false;
        const key = solutions?.[task.version];
        if (!key || typeof key !== "object" || Array.isArray(key)) return false;
        const answer = stringValue(key.answer).trim();
        return !!answer && solutionHidden(answer, topic, goal.title, material?.outcome ?? "",
          guide?.outcome ?? "", guide?.currentTopic ?? "", lesson.current.board.title, prompt);
      })?.version;
      if (!version && (origin === "study" || linked.length)) continue;
      pin.examples.push({ criterionID, origin, role, prompt, ...(version && { version }) });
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
}
