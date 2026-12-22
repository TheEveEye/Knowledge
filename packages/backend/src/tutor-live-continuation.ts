import { correctionToSpeech, requestedSkill, tutorCue } from "./tutor-conversation.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { backchannel } from "./tutor-live-assessment.js";
import type { LiveEvent } from "./tutor-live-history.js";
import { activeQuestion } from "./tutor-live-question.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { sessionIntent } from "./tutor-session-intent.js";

type Message = TutorLesson["history"][number];
type Session = { id: string; version: number; updatedAt: Date };
export type ContinuationAnchor = { sessionID: string; version: number; expires: number };

// Offsets belong to a single Live connection. Use server time for the
// gap between connections, never the difference between their offsets.
const recent = 120_000;
const unfinished = /(?:[,;:…—–-]|\.{2,}|\b(?:a|an|the|their|your|my|and|or|but|to|of|for|that|with|because|so that|if|when|where|which|how|und|oder|aber|weil|wenn|dass|mit|der|die|das)(?:\s+(?:i|we|you|they|he|she|it|ich|wir|du|man))?)$/iu;
const relative = /^(?:where|when|which|what|how|why|who|whose|wo|wenn|wie|was|warum)\b\s*/iu;
const question = /^(?:am|is|are|was|were|do|does|did|have|has|had|can|could|will|would|should|might|shall|must|ist|sind|kann|soll|muss|hat)\b/iu;
const link = /^(?:and|or|but|because|that|so that|in which|for which|und|oder|aber|weil|dass|wobei)\s+/iu;
const request = /^(?:(?:well|so|um|uh|yeah|okay|please|also|ähm) )*(?:wait|hold on|stop|pause|help|skip|finish|repeat|explain|show me|tell me|give me|i said|i meant|scratch that|start over|new question|kannst du|warte|stopp|ich meinte)\b/iu;

function conversational(text: string) {
  const words = text.replace(/[,.]\s*/gu, " ").trim();
  const opener = relative.exec(words);
  return /[?？؟]/u.test(text) || backchannel(text) || !!sessionIntent(text) ||
    !!tutorCue(text, null, false, false) || !!requestedSkill(text) || correctionToSpeech(text) !== null ||
    request.test(words) || /^(?:(?:well|so|um|uh|yeah|okay|please) )*(?:can|could|would|will) (?:you|we)\b/iu.test(words) ||
    !!opener && question.test(words.slice(opener[0].length));
}

export function unfinishedSpeech(text: string) {
  return unfinished.test(text.trim()) && !conversational(text);
}

function openTask(lesson: TutorLesson) {
  const { current } = lesson;
  return current.board.kind === "prompt" && !current.wrapped && !current.draft.trim() &&
    !current.work.strokes.length && !lesson.spokenBoundary && !lesson.suspended && !lesson.suggestion &&
    !lesson.detour && !("pendingGoal" in lesson) && !lesson.settings.sourceIDs.length;
}

// The authenticated receipt binds the next connection to exactly the
// learner turn that was still open at the handshake. No history is sent
// back by the client, and a receipt carried to a new goal cannot match.
export function continuationAnchor(row: Session, lesson: TutorLesson, now: number): ContinuationAnchor | undefined {
  const last = lesson.history.at(-1), live = last?.live;
  if (!last || !live || last.role !== "student" || last.version !== row.version ||
      live.promptVersion !== spokenTaskVersion(lesson) || live.endMs <= live.startMs ||
      live.uncertain || live.blocked || live.visual || live.withdrawn || live.continued ||
      now - row.updatedAt.getTime() > recent || !openTask(lesson) || conversational(last.text) ||
      (!live.endedWithConnection && !unfinished.test(last.text)) ||
      /(?:[!。！]|(?<!\.)\.)$/u.test(last.text)) return;
  return { sessionID: row.id, version: row.version, expires: row.updatedAt.getTime() + recent };
}

export function continuesExplanation(prefix: string, suffix: string) {
  if (conversational(suffix) || prefix.length + suffix.length >= 6000) return false;
  const words = suffix.replace(/^[,;…—–\s]+/u, "").replace(/\s+/gu, " ");
  if (!/[\p{L}\p{N}]/u.test(words) ||
      /^(?:actually|i mean|let['’]s|what if|how about|what about|(?:what|where|when|how|who)['’]s)\b/iu.test(words)) return false;
  // “where they …” can finish a clause. “where do I …” asks a new
  // question. Keep ambiguous question words out of standalone grading.
  const lead = relative.exec(words);
  if (lead) {
    const rest = words.slice(lead[0].length);
    return !question.test(rest) && !request.test(rest) && rest.split(" ").length >= 2;
  }
  if (question.test(words)) return false;
  return unfinished.test(prefix) || link.test(words);
}

export function reconnectCandidate(row: Session, lesson: TutorLesson, event: LiveEvent,
  anchor: ContinuationAnchor | undefined, existing: Message | undefined) {
  if (!anchor || anchor.sessionID !== row.id || anchor.expires < Date.now() ||
      event.role !== "student" || event.origin !== "speech" || event.uncertain || event.visual ||
      event.liveAssistance || event.startMs > 30_000 || event.endMs <= event.startMs ||
      event.promptVersion !== spokenTaskVersion(lesson) || event.boardID !== lesson.current.board.id ||
      event.work?.strokes.length || !openTask(lesson)) return;
  // A partial caption may have arrived first on the new connection.
  // Only an extension of that exact caption can still complete the join.
  if (existing && (existing !== lesson.history.at(-1) || existing.version !== row.version ||
      !existing.live || existing.live.continued || existing.live.blocked || existing.live.withdrawn ||
      existing.live.visual || existing.live.startMs !== event.startMs)) return;
  const prefix = lesson.history.at(existing ? -2 : -1);
  if (!prefix?.live || prefix.version !== anchor.version || prefix.role !== "student" ||
      (!existing && prefix.version !== row.version) || prefix.live.streamID === event.streamID ||
      prefix.live.promptVersion !== event.promptVersion || prefix.live.withdrawn || prefix.live.blocked ||
      prefix.live.visual || prefix.live.uncertain || !continuesExplanation(prefix.text, event.text)) return;
  const task = activeQuestion(lesson, lesson.history.slice(0, lesson.history.indexOf(prefix)), prefix.live.streamID);
  if (task.uncertain || task.reserved || !task.question.trim()) return;
  return { prefix, task, source: { version: prefix.version, streamID: prefix.live.streamID, prefixLength: prefix.text.length } };
}
