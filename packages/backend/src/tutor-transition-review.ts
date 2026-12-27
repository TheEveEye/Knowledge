import { and, eq, gt, or, sql } from "drizzle-orm";
import { jsonObject } from "./core.js";
import type { Transaction } from "./database.js";
import { tutorSessions, tutorTurns } from "./schema.js";
import { activeBoundary, confirmedStep, heldQuestion } from "./tutor-guided-handoff.js";
import { taskSample, type TutorLesson } from "./tutor-lesson.js";
import type { VisibleSheet } from "./tutor-progressive.js";
import { spokenTaskVersion } from "./tutor-live-support.js";

type Source = typeof tutorSessions.$inferSelect;
type Held = {
  id: string; anchor: number; question: string; versions: number[]; illustration?: VisibleSheet;
};
type Saved = {
  messages?: TutorLesson["history"]; promptVersion?: number; streamID?: string; episodeID?: string;
  heldTransition?: Held; sample?: { prompt: string }; liveAssistance?: boolean; inputAction?: string;
  replaces?: number; retiredVoice?: number;
};

// Run inside the same idempotent transaction that closes the source and
// opens the verified destination. Link the original journal contribution
// once. Never replay it, grade it or let a subsequent hint alter its context.
export async function linkHeldAnswers(tx: Transaction, source: Source, previous: TutorLesson,
  sessionId: string, lesson: TutorLesson, transitionID: string) {
  const boundary = activeBoundary(previous), delivery = confirmedStep(previous);
  const { objective, current } = lesson;
  if (!boundary?.anchorVersion || !delivery || delivery.present || delivery.transitionID !== transitionID ||
      lesson.settings.sourceIDs.length ||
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
    const origin = { sessionID: source.id, version: record.version, transitionID,
      phraseID: message.live.phraseID, revision: message.live.revision };
    const board = { ...current.board, instructions: held.question };
    await tx.insert(tutorTurns).values({ userId, subjectId, sessionId, version: ++version, action: "live",
      objectiveId: objective.id, objectiveVersion: objective.version, boardId: current.board.id,
      payload: jsonObject({ messages: [], recoveredFrom: origin, inputAction: item.inputAction,
        episodeID: current.episodeID, questionID: String(promptVersion), promptVersion, streamID: delivery.streamID,
        speech: { question: held.question, contextVersions: [], answerVersions: [], timingUncertain: false,
          assistedCriterionIDs: item.liveAssistance ? targets : current.assistedCriterionIDs,
          supportByCriterion: current.support ?? {}, ...(held.illustration && { illustration: held.illustration }) },
        sample: taskSample(board, held.question, false) }) });
  }
  if (version > 1) {
    lesson.lastLiveVersion = version;
    await tx.update(tutorSessions).set({ state: jsonObject(lesson), version, updatedAt: new Date() })
      .where(and(eq(tutorSessions.userId, userId), eq(tutorSessions.subjectId, subjectId), eq(tutorSessions.id, sessionId)));
  }
  return version - 1;
}
