import { and, eq, inArray, sql } from "drizzle-orm";
import { DomainError, hash } from "./core.js";
import type { Transaction } from "./database.js";
import { tutorSessions as sessions, tutorTurns as turns } from "./schema.js";
import { freshQuestion, leadingQuestion } from "./tutor-application.js";
import { declinedInvitation, invitesQuestions } from "./tutor-closing.js";
import { checkTeachingQuestion } from "./tutor-conversation.js";
import { asksForSuppliedAnswer, repeatsExample, repeatsSetup } from "./tutor-dialogue.js";
import { reviewLanguage } from "./tutor-language.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { nonAnswer } from "./tutor-live-assessment.js";
import { isSpokenTask } from "./tutor-spoken-task.js";
import { boundedHistory, reviewHistory } from "./tutor-live-history.js";
import type { RelatedGoal } from "./tutor-topic-summary.js";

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
function candidates(sessionID: string, lesson: TutorLesson, transcript: Message[]) {
  return transcript.flatMap((answer, i) => {
    const question = transcript[i - 1];
    if (answer.role !== "student" || question?.role !== "tutor" || !clear(answer) || !clear(question) ||
        !answer.live || !question.live || question.live.streamID !== answer.live.streamID ||
        question.live.promptVersion !== answer.live.promptVersion || question.live.endMs > answer.live.startMs ||
        question.version >= answer.version || question.text.length > 360 || answer.text.length > 360 ||
        !isSpokenTask(question.text) || invitesQuestions(question.text) || nonAnswer(answer.text, question.text) ||
        declinedInvitation(answer.text) || /[?？؟]/u.test(answer.text) || answer.text.trim().split(/\s+/u).length < 3 ||
        /\b(?:i need (?:some |more )?time|(?:it|that|this) makes sense(?: to me)?)[.! ]*$/iu.test(answer.text)) return [];
    return [{ sessionID, objective: lesson.objective, question, answer }];
  });
}

export async function voiceRecap(tx: Transaction, userID: string, subjectID: string, sessionID: string,
  lesson: TutorLesson, transcript: Message[], target?: string, earlier: RelatedGoal[] = []) {
  const pairs = candidates(sessionID, lesson, transcript);
  // IDs come from the verified chain of committed guided steps. Never
  // search the account by topic, root alone or a shared stream number.
  if (lesson.liveRoot && earlier.length && !lesson.settings.sourceIDs.length) {
    const records = await tx.select({ id: sessions.id, state: sessions.state,
      objective: sessions.objectiveId, version: sessions.objectiveVersion })
      .from(sessions).where(and(eq(sessions.userId, userID), eq(sessions.subjectId, subjectID),
        eq(sessions.finished, true), inArray(sessions.id, earlier.map(s => s.sessionID))));
    for (const step of [...earlier].reverse()) {
      const row = records.find(r => r.id === step.sessionID);
      if (!row || row.id === sessionID || row.objective !== step.objective.id || row.version !== step.objective.version) continue;
      const previous = row.state as unknown as TutorLesson;
      if ((previous.liveRoot ?? row.id) !== lesson.liveRoot || !previous.lastLiveVersion ||
          previous.settings.sourceIDs.length || hash(previous.objective) !== hash(step.objective)) continue;
      pairs.unshift(...candidates(row.id, previous, boundedHistory(reviewHistory(previous.history), previous.current.prompt.version)));
    }
  }
  if (!pairs.length) return { exchanges: [] };
  const links = await tx.select({ id: turns.sessionId, objective: turns.objectiveId,
    objectiveVersion: turns.objectiveVersion, version: turns.version,
    questionID: sql<string>`${turns.payload}->>'questionID'`,
    question: sql<string>`${turns.payload}#>>'{speech,question}'`,
    answer: sql<string>`${turns.payload}#>>'{messages,0,text}'`,
  }).from(turns).where(and(eq(turns.userId, userID), eq(turns.subjectId, subjectID),
    inArray(turns.sessionId, [...new Set(pairs.map(p => p.sessionID))]),
    eq(turns.action, "live"), inArray(turns.version, [...new Set(pairs.map(p => p.answer.version))]),
    sql`${turns.payload}->>'inputAction' = 'voice' and ${turns.payload}#>>'{speech,timingUncertain}' = 'false'
      and ${turns.payload}->>'replaces' is null and ${turns.payload}->'heldTransition' is null`));
  const verified = pairs.filter(({ sessionID: id, objective, question, answer }) =>
    links.some(link => link.id === id && link.objective === objective.id && link.objectiveVersion === objective.version &&
      link.version === answer.version && link.questionID === String(question.version) &&
      link.question === question.text && link.answer === answer.text));
  // Prefer one excerpt from each of two goals. Versions are local to
  // each record. Older apps resolve only the current record's pointers.
  const last = verified.at(-1);
  const prior = verified.findLast(p => p.sessionID !== last?.sessionID) ?? verified.at(-2);
  const chosen = [prior, last].flatMap(p => p ? [p] : []);
  const previous = chosen.filter(p => p.sessionID !== sessionID).map(p => ({
    sessionID: p.sessionID, questionVersion: p.question.version, replyVersion: p.answer.version,
    question: p.question.text, reply: p.answer.text,
  }));
  const exchanges = chosen.filter(p => p.sessionID === sessionID)
    .map(({ question, answer }) => ({ questionVersion: question.version, replyVersion: answer.version }));
  if (previous.length) return { exchanges, previous };
  return { exchanges, ...(exchanges.length && { reflection: reflection(lesson, target) }) };
}
