import { randomUUID } from "node:crypto";
import { and, eq, gt, or, sql } from "drizzle-orm";
import { jsonObject } from "./core.js";
import type { Transaction } from "./database.js";
import { tutorLiveReviews, tutorSessions, tutorTurns } from "./schema.js";
import { activeBoundary, confirmedStep, heldQuestion } from "./tutor-guided-handoff.js";
import { taskSample, type TutorLesson } from "./tutor-lesson.js";
import { shouldAssessLiveAnswer, type LiveAssessmentInput } from "./tutor-live-assessment.js";
import { reviewLanguage } from "./tutor-language.js";
import { spokenTaskVersion } from "./tutor-live-support.js";

type Source = typeof tutorSessions.$inferSelect;
type Held = {
  id: string; anchor: number; question: string; history: LiveAssessmentInput["history"];
  versions: number[]; illustration?: LiveAssessmentInput["illustration"];
};
type Saved = {
  messages?: TutorLesson["history"]; promptVersion?: number; streamID?: string; episodeID?: string;
  heldTransition?: Held; sample?: { prompt: string }; liveAssistance?: boolean; inputAction?: string;
  replaces?: number; retiredVoice?: number;
};

// Run inside the same idempotent transaction that closes the source and
// opens the verified destination. Only review rows cross over. The original
// dialogue stays in place and is never played back or sent to Live again.
export async function reviewHeldAnswers(tx: Transaction, source: Source, previous: TutorLesson,
  sessionId: string, lesson: TutorLesson, transitionID: string) {
  const boundary = activeBoundary(previous), delivery = confirmedStep(previous);
  const { objective, current, selection } = lesson;
  if (!boundary?.anchorVersion || !delivery || delivery.transitionID !== transitionID ||
      selection.funding !== "chatgpt" || !selection.connectionID || lesson.settings.sourceIDs.length ||
      previous.guidedNext?.objectiveID !== objective.id || previous.guidedNext.objectiveVersion !== objective.version ||
      current.board.kind !== "prompt" || previous.current.work.strokes.length || boundary.anchorVersion >= source.version) return 0;
  const { userId, subjectId } = source;
  const records = await tx.select({ version: tutorTurns.version, payload: tutorTurns.payload }).from(tutorTurns)
    .where(and(eq(tutorTurns.userId, userId), eq(tutorTurns.subjectId, subjectId), eq(tutorTurns.sessionId, source.id),
      eq(tutorTurns.objectiveId, previous.objective.id), eq(tutorTurns.objectiveVersion, previous.objective.version),
      eq(tutorTurns.boardId, previous.current.board.id), gt(tutorTurns.version, boundary.anchorVersion),
      or(sql`${tutorTurns.payload}->'heldTransition'->>'id' = ${transitionID}`,
        sql`${tutorTurns.payload}->>'replaces' is not null`, sql`${tutorTurns.payload}->>'retiredVoice' is not null`)))
    .orderBy(tutorTurns.version);
  const retired = new Set<number>();
  for (const { payload } of records) {
    const item = payload as unknown as Saved;
    if (item.replaces) retired.add(item.replaces);
    if (item.retiredVoice) retired.add(item.retiredVoice);
  }
  const targets = objective.criteria.map(c => c.id), promptVersion = spokenTaskVersion(lesson);
  let version = 1;
  for (const record of records) {
    const item = record.payload as unknown as Saved, held = item.heldTransition, message = item.messages?.[0];
    if (!held || held.id !== transitionID || held.anchor !== boundary.anchorVersion ||
        item.episodeID !== previous.current.episodeID || item.streamID !== boundary.streamID ||
        item.promptVersion !== boundary.promptVersion || !item.sample || heldQuestion(previous, item.sample.prompt) !== held.question ||
        retired.has(record.version) || held.versions.some(v => retired.has(v)) || !message?.live?.heldForTransition ||
        message.role !== "student" || message.version !== record.version || message.live.withdrawn || message.live.visual ||
        message.live.streamID !== delivery.streamID || message.live.startMs < (boundary.anchorEndMs ?? Infinity)) continue;
    const assisted = item.liveAssistance ? targets : previous.guidedNext.opening.helpedCriterionIDs;
    const board = { ...current.board, instructions: held.question };
    const snapshot: LiveAssessmentInput = {
      objective, question: held.question, answer: message.text, history: held.history,
      lessonLanguage: reviewLanguage({ objective, history: held.history, question: held.question, answer: message.text }),
      board, work: current.work, assistedCriterionIDs: assisted, directHelp: assisted,
      targetCriterionIDs: targets, boardEvidenceCriterionIDs: [], caseKind: "practice", recovery: { kind: "transition" },
      ...(held.illustration && { illustration: held.illustration }),
    };
    if (!shouldAssessLiveAnswer(snapshot)) continue;
    const turnId = randomUUID(), identity = { userId, subjectId, sessionId, version: ++version };
    const origin = { sessionID: source.id, version: record.version, transitionID,
      phraseID: message.live.phraseID, revision: message.live.revision };
    await tx.insert(tutorTurns).values({ ...identity, id: turnId, action: "live", objectiveId: objective.id,
      objectiveVersion: objective.version, boardId: current.board.id,
      // The example viewer reads this turn's quotation. It is intentionally
      // absent from lesson.history so the conversation never plays it twice.
      payload: jsonObject({ messages: [{ role: "student", text: message.text }], recoveredFrom: origin, inputAction: item.inputAction,
        episodeID: current.episodeID, promptVersion, streamID: delivery.streamID, work: current.work,
        sample: taskSample(board, held.question, false) }) });
    await tx.insert(tutorLiveReviews).values({ ...identity, turnId, status: "queued",
      input: jsonObject({ ...snapshot, episodeID: current.episodeID, questionID: "transition/" + record.version,
        promptVersion, streamID: delivery.streamID, recoveredFrom: origin, contextVersions: [], evidenceVersions: [],
        supportByCriterion: current.support ?? {} }) });
  }
  if (version > 1) {
    await tx.execute(sql`select pg_notify('knowledge_tutor_review', '')`);
    lesson.lastLiveVersion = version;
    await tx.update(tutorSessions).set({ state: jsonObject(lesson), version, updatedAt: new Date() })
      .where(and(eq(tutorSessions.userId, userId), eq(tutorSessions.subjectId, subjectId), eq(tutorSessions.id, sessionId)));
  }
  return version - 1;
}
