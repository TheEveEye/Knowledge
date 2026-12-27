import type { Database, Transaction } from "./database.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { RelatedGoal } from "./tutor-topic-summary.js";
import { attempts, nextPractice, type Attempt } from "./tutor-progress.js";
import { practiceText, reviewLanguage } from "./tutor-language.js";
import { checkTeachingQuestion } from "./tutor-conversation.js";
import { currentFinding } from "./tutor-proficiency.js";

type Practice = {
  sessionID: string; objectiveID: string; objectiveVersion: string; conceptID: string; criterionID: string;
  suggestion: string | null; topic: string;
};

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
    objectiveVersion: step.objective.version, conceptID: step.objective.conceptID, topic: step.topic });
  const fallback = nextPractice(lesson, checks, focused);
  const standard = fallback && { ...route(current), ...fallback };
  if (!lesson.guide || settings.sourceIDs.length) return standard;
  const steps = [...earlier, current];
  const history = earlier.length ? [...focused, ...await attempts(db, userID,
    { subjectID, sourceIDs: [], mapGoals: earlier.map(s => s.objective) })] : focused;
  const choices: { rank: number; shownBefore: boolean; practice: Practice }[] = [];
  for (const step of steps.toReversed()) {
    const goal = step.objective;
    for (const skill of goal.criteria) {
      const recent = history.filter(a => a.objectiveID === goal.id && a.objectiveVersion === goal.version &&
        a.criterionID === skill.id && a.result !== "unclear");
      const own = recent.filter(a => (a.appliedToSessionID ?? a.sessionID) === step.sessionID);
      const last = currentFinding(own);
      if (!last) continue;
      const independent = (item: Attempt) => !item.assisted && ["met", "understood"].includes(item.result);
      // Do not reopen a resolved skill when viewing an old review, or
      // mistake a later, incomplete aside for losing an earlier success.
      const strongest = currentFinding(recent);
      if (independent(last) || strongest && independent(strongest)) continue;
      const revisit = last.hypothesis?.kind !== "slip" &&
        ["revisit", "partial", "contradicted"].includes(last.result);
      const missing = last.result === "developing";
      const open = last.part?.open;
      const repeated = open && new Set(own.filter(a => a.hasSample && a.part?.open === open)
        .map(a => a.opportunityID)).size > 1;
      const rank = revisit ? 0 : missing ? (repeated ? 1 : 2) : last.assisted ? 3 : null;
      if (rank == null) continue;
      const question = missing ? practiceQuestion(last.nextStep) : last.nextStep?.trim() || undefined;
      // Older reviews may have no suggested question. The rubric can spell
      // out the answer. Show the goal, leaving its proof to the teacher.
      const suggestion = practiceText(question, goal.title, last.reason ?? goal.title, language);
      choices.push({ rank, shownBefore: recent.some(independent),
        practice: { ...route(step), criterionID: skill.id, suggestion } });
    }
  }
  // For equally persistent gaps prefer a skill never yet demonstrated
  // independently to an omission in a skill the learner has already used.
  return choices.sort((a, b) => a.rank - b.rank || Number(a.shownBefore) - Number(b.shownBefore))[0]?.practice ?? standard;
}
