import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database, Transaction } from "./database.js";
import { tutorLiveReviews as reviews } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { RelatedGoal } from "./tutor-topic-summary.js";
import { attempts, liveProbeActive, nextPractice, type Attempt } from "./tutor-progress.js";
import { practiceText, reviewLanguage } from "./tutor-language.js";
import { checkTeachingQuestion } from "./tutor-conversation.js";
import { currentFinding } from "./tutor-proficiency.js";
import { checkCurrentWork } from "./tutor-guided-handoff.js";

type Practice = {
  sessionID: string; objectiveID: string; conceptID: string; criterionID: string;
  suggestion: string | null; topic: string;
};

// A conflict can leave a question open without justifying a diagnosis or
// even a partial mark. Retain its practice target separately from grades.
// Current partial observations already come through attempts().
async function openParts(db: Database | Transaction, userID: string, subjectID: string, sessions: string[]) {
  const rows = await db.select({ sessionID: reviews.sessionId, at: reviews.createdAt,
    episode: sql<string>`${reviews.input}->>'episodeID'`,
    board: sql<string>`${reviews.input}#>>'{board,id}'`,
    guidance: sql<string | null>`${reviews.result}->>'guidance'`,
    conflicts: sql<string[]>`coalesce(${reviews.result}->'conflictCriterionIDs',
      jsonb_build_array(${reviews.result}->>'probeCriterionID'))`,
    skills: sql<string[]>`array(select skill->>'id' from jsonb_array_elements(
      ${reviews.input}#>'{objective,criteria}') as skills(skill))` })
    .from(reviews).where(and(eq(reviews.userId, userID), eq(reviews.subjectId, subjectID),
      inArray(reviews.sessionId, sessions), eq(reviews.status, "complete"), liveProbeActive,
      sql`(${reviews.result}->>'probeCriterionID' is not null or ${reviews.result} ? 'conflictCriterionIDs' or
        (not (${reviews.input} ? 'evidenceVersions') and not (${reviews.result} ? 'partial')
          and ${reviews.result}->>'guidance' like '% addressed, % still open.%'))`))
    .orderBy(desc(reviews.createdAt), desc(reviews.version)).limit(128);
  return rows.flatMap(row => {
    const source = { sessionID: row.sessionID, at: row.at, episode: row.episode, board: row.board };
    const conflicts = row.skills.filter(id => row.conflicts.includes(id));
    if (conflicts.length) return conflicts.map(criterionID => ({ ...source, criterionID, conflict: true }));
    // Older releases stored this fixed, server-generated cue only. It
    // can prioritize practice, never create or change an observation.
    const cue = row.guidance?.match(/\bC([1-9]\d?) [a-z ]+ addressed, [a-z ]+ still open\./u);
    const criterionID = cue && row.skills[Number(cue[1]) - 1];
    return criterionID ? [{ ...source, criterionID, conflict: false }] : [];
  });
}

function practiceQuestion(text: string | undefined) {
  if (!text?.trim()) return;
  try { checkTeachingQuestion(text, true, false); return text; }
  catch { return; }
}

// Rank the actual connected exercises, independently of the order in
// which Live chose to teach them. Preserve the earlier step's ID so the
// follow-up starts with the same board, source scope and criterion.
export async function reviewPractice(db: Database | Transaction, userID: string, subjectID: string,
  sessionID: string, lesson: TutorLesson, checks: Attempt[], focused: Attempt[],
  earlier: RelatedGoal[] = [], currentTopic?: string): Promise<Practice | null> {
  const { objective, settings } = lesson;
  const language = reviewLanguage(lesson);
  const current = { sessionID, objective, topic: currentTopic || lesson.guide?.currentTopic ||
    lesson.guide?.startTopic || objective.title };
  const route = (step: typeof current) => ({ sessionID: step.sessionID, objectiveID: step.objective.id,
    conceptID: step.objective.conceptID, topic: step.topic });
  const fallback = nextPractice(lesson, checks, focused);
  const standard = fallback && { ...route(current), ...fallback };
  if (!lesson.guide || settings.sourceIDs.length) return standard;
  const steps = [...earlier, current];
  const parts = await openParts(db, userID, subjectID, steps.map(s => s.sessionID));
  const history = earlier.length ? [...focused, ...await attempts(db, userID,
    { subjectID, sourceIDs: [], mapGoals: earlier.map(s => s.objective) })] : focused;
  const choices: { rank: number; shownBefore: boolean; practice: Practice }[] = [];
  for (const step of steps.toReversed()) {
    const goal = step.objective;
    for (const skill of goal.criteria) {
      const recent = history.filter(a => a.objectiveID === goal.id && a.objectiveVersion === goal.version &&
        a.criterionID === skill.id && a.result !== "unclear");
      const own = recent.filter(a => (a.appliedToSessionID ?? a.sessionID) === step.sessionID);
      const part = parts.find(p => p.sessionID === step.sessionID && p.criterionID === skill.id);
      const last = currentFinding(own);
      if (!last && !part) continue;
      const independent = (item: Attempt) => !item.assisted && ["met", "understood"].includes(item.result);
      // Do not reopen a resolved skill when viewing an old review, or
      // mistake a later, incomplete aside for losing an earlier success.
      const strongest = currentFinding(recent);
      if (last && independent(last) || strongest && independent(strongest) &&
          (!part || strongest.observedAt >= part.at.toISOString())) continue;
      const revisit = last && last.hypothesis?.kind !== "slip" &&
        ["revisit", "partial", "contradicted"].includes(last.result);
      const missing = last?.result === "developing" || part && !own.some(independent) &&
        (!last || last.observedAt <= part.at.toISOString());
      const open = last?.part?.open;
      const repeated = open && new Set(own.filter(a => a.hasSample && a.part?.open === open)
        .map(a => a.opportunityID)).size > 1;
      const rank = revisit ? 0 : missing ? (part?.conflict || repeated ? 1 : 2) : last?.assisted ? 3 : null;
      if (rank == null) continue;
      // The earlier partial may ask about a step already completed. Use
      // the same concrete check as the call only for this exact exercise.
      const currentConflict = part?.conflict && step.sessionID === sessionID && part.board === lesson.current.board.id &&
        part.episode === lesson.current.episodeID && (!last || last.observedAt <= part.at.toISOString());
      const question = currentConflict ? checkCurrentWork(lesson)
        : missing ? practiceQuestion(last?.result === "developing" ? last.nextStep : undefined)
        : last?.nextStep?.trim() || undefined;
      // Older reviews may have no suggested question. The rubric can spell
      // out the answer. Show the goal, leaving its proof to the teacher.
      const suggestion = practiceText(question, goal.title, last?.reason ?? goal.title, language);
      choices.push({ rank, shownBefore: recent.some(independent),
        practice: { ...route(step), criterionID: skill.id, suggestion } });
    }
  }
  // For equally persistent gaps prefer a skill never yet demonstrated
  // independently to an omission in a skill the learner has already used.
  return choices.sort((a, b) => a.rank - b.rank || Number(a.shownBefore) - Number(b.shownBefore))[0]?.practice ?? standard;
}
