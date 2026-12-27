import { and, eq, inArray, sql } from "drizzle-orm";
import { DomainError, hash } from "./core.js";
import type { Transaction } from "./database.js";
import { tutorTurns as turns } from "./schema.js";
import { freshQuestion, leadingQuestion } from "./tutor-application.js";
import { declinedInvitation, invitesQuestions } from "./tutor-closing.js";
import { checkTeachingQuestion } from "./tutor-conversation.js";
import { asksForSuppliedAnswer, repeatsExample, repeatsSetup } from "./tutor-dialogue.js";
import { reviewLanguage } from "./tutor-language.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { nonAnswer } from "./tutor-live-assessment.js";
import { isSpokenTask } from "./tutor-spoken-task.js";

type Message = TutorLesson["history"][number];

function clear(message: Message) {
  const { live } = message;
  return message.action === "live" && !message.copiedFrom && live?.promptVersion &&
    live.endMs > live.startMs && !live.uncertain && !live.withdrawn && !live.blocked && !live.visual &&
    !live.visualOnly && !live.requestedVisual && !live.heldForTransition && !live.continued &&
    !live.endedWithConnection && !live.acknowledgments?.length && live.displacedQuestionEnd === undefined;
}

// Only an unused, independently solved application pinned to this objective
// can be offered. Never fall back to a marking criterion or teaching cue.
function reflection(lesson: TutorLesson, target?: string) {
  const { settings, objective, current, history, resources } = lesson;
  if (!target || settings.mode !== "topic" || settings.sourceIDs.length || lesson.detour || lesson.liveRoot ||
      lesson.declined.includes(target) || current.targetCriterionIDs?.length && !current.targetCriterionIDs.includes(target) ||
      resources?.mode !== "study" || resources.proof !== hash(objective) || history.length >= 40 ||
      history[0]?.action !== "start") return;
  const skill = objective.criteria.find(c => c.id === target);
  const language = reviewLanguage(lesson);
  if (!skill || !language) return;
  const lines = history.map(m => m.text);
  const previous = [...(lesson.guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []),
    current.board.instructions, current.prompt.text, ...lines, lines.join(" ")];
  for (const { criterionID, version, role, prompt } of resources.examples) {
    if (!version || role !== "application" || criterionID !== target || leadingQuestion(prompt) ||
        asksForSuppliedAnswer(prompt, history) || reviewLanguage({ objective, question: prompt }) !== language ||
        !freshQuestion(previous, prompt) || repeatsSetup(prompt, previous) ||
        repeatsExample(prompt, previous, objective.title + " " + skill.meaning)) continue;
    try {
      checkTeachingQuestion(prompt, true, false);
      return prompt;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== "INVALID_TUTOR_REPLY") throw error;
    }
  }
}

// Point into the displayed transcript. Adjacency alone cannot establish
// which spoken question a turn belonged to, especially after corrections.
export async function voiceRecap(tx: Transaction, userID: string, subjectID: string, sessionID: string,
  lesson: TutorLesson, transcript: Message[], target?: string) {
  const pairs = transcript.flatMap((answer, i) => {
    const question = transcript[i - 1];
    if (answer.role !== "student" || question?.role !== "tutor" || !clear(answer) || !clear(question) ||
        !answer.live || !question.live || question.live.streamID !== answer.live.streamID ||
        question.live.promptVersion !== answer.live.promptVersion || question.live.endMs > answer.live.startMs ||
        question.version >= answer.version || question.text.length > 360 || answer.text.length > 360 ||
        !isSpokenTask(question.text) || invitesQuestions(question.text) || nonAnswer(answer.text, question.text) ||
        declinedInvitation(answer.text) || /[?？؟]/u.test(answer.text) || answer.text.trim().split(/\s+/u).length < 3 ||
        /\b(?:i need (?:some |more )?time|(?:it|that|this) makes sense(?: to me)?)[.! ]*$/iu.test(answer.text)) return [];
    return [{ question, answer }];
  });
  if (!pairs.length) return { exchanges: [] };
  const links = await tx.select({ version: turns.version,
    questionID: sql<string>`${turns.payload}->>'questionID'`,
    question: sql<string>`${turns.payload}#>>'{speech,question}'`,
    answer: sql<string>`${turns.payload}#>>'{messages,0,text}'`,
  }).from(turns).where(and(eq(turns.userId, userID), eq(turns.subjectId, subjectID), eq(turns.sessionId, sessionID),
    eq(turns.objectiveId, lesson.objective.id), eq(turns.objectiveVersion, lesson.objective.version),
    eq(turns.action, "live"), inArray(turns.version, pairs.map(p => p.answer.version)),
    sql`${turns.payload}->>'inputAction' = 'voice' and ${turns.payload}#>>'{speech,timingUncertain}' = 'false'
      and ${turns.payload}->>'replaces' is null and ${turns.payload}->'heldTransition' is null`));
  const exchanges = pairs.filter(({ question, answer }) => links.some(link => link.version === answer.version &&
    link.questionID === String(question.version) && link.question === question.text && link.answer === answer.text))
    .slice(-2).map(({ question, answer }) => ({ questionVersion: question.version, replyVersion: answer.version }));
  return { exchanges, ...(exchanges.length && { reflection: reflection(lesson, target) }) };
}
