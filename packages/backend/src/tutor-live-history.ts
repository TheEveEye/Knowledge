import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { CredentialVault } from "./ai.js";
import { DomainError, expected, hash, jsonObject, mutation, ownedSubject, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorLiveReviews as reviews, tutorSessions, tutorTurns } from "./schema.js";
import { mutationSchema, uuid } from "./structured.js";
import { boardSnapshot, boardWorkSchema, validateWork } from "./tutor-board.js";
import { matchGroups, presentsActivity } from "./tutor-activity.js";
import { preparedQuestion } from "./tutor-application.js";
import { matchesLine } from "./tutor-plot.js";
import { taskSample, type TutorTurn } from "./tutor-lesson.js";
import { correctionToSpeech, tutorCue } from "./tutor-conversation.js";
import type { TutorDiagnostics } from "./tutor-diagnostics.js";
import { restrictedVoice, retainSpokenHelp, retainVisualHelp, supportBefore, type TutorLesson } from "./tutor-lesson.js";
import { backchannel, incompleteRequest, presentsEntry, shouldAssessLiveAnswer, unfinishedClaim,
  type LiveAssessmentInput } from "./tutor-live-assessment.js";
import { sessionIntent } from "./tutor-session-intent.js";
import { liveParts, liveProbeActive } from "./tutor-progress.js";
import { reviewIssues } from "./tutor-live-recovery.js";
import { openingExplanation, spokenTaskVersion } from "./tutor-live-support.js";
import { activeQuestion, continuesSpokenTask, isSpokenTask, resumedAnswer } from "./tutor-live-question.js";
import { continuationAnchor, continuesExplanation, reconnectCandidate, unfinishedSpeech, type ContinuationAnchor } from "./tutor-live-continuation.js";
import { activeBoundary, guidedTurn, heldQuestion, interruptMove, isReservedQuestion, liveRepair, trackSpokenBoundary, transitionID } from "./tutor-guided-handoff.js";
import { reviewLanguage } from "./tutor-language.js";
import { displayedIllustration, prepareIllustration, readIllustration } from "./tutor-illustration.js";
import { conversationRepair, extendsVisualRequest, helpRequest, teachingNeed, visualTail } from "./tutor-live-focus.js";
import { checkedVisualInk, graphInk, visualInk } from "./tutor-graph-ink.js";
import { hasSpokenClose } from "./tutor-closing.js";

type Row = typeof tutorSessions.$inferSelect;
type Message = TutorLesson["history"][number];
const clock = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const liveEventSchema = mutationSchema.extend({
  receiptToken: z.string().min(20).max(2048), phraseID: uuid, streamID: uuid,
  releasedTransitionID: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  displayedCheckVersion: z.number().int().positive().optional(),
  requestGraph: z.literal(true).optional(),
  requestPrevious: z.literal(true).optional(),
  stepControls: z.literal(true).optional(),
  visualOutcomes: z.array(z.strictObject({ phraseID: uuid, revision: z.number().int().positive(),
    outcome: z.enum(["shown", "unavailable", "cancelled"]) })).max(8).optional(),
  sharedBoardID: uuid.optional(),
  visualInk: visualInk.optional(),
  revision: z.number().int().positive(), startMs: clock, endMs: clock,
  role: z.enum(["student", "tutor"]), text: z.string().max(6000).trim().min(1)
    .refine(t => t.isWellFormed() && !t.includes("\0")),
  origin: z.enum(["speech", "typed", "handoff"]), boardID: uuid, promptVersion: z.number().int().positive(),
  cleanTail: z.string().trim().max(6000).optional(),
  cleanTailAfterMs: clock.optional(),
  confirmationOverlap: z.literal(true).optional(),
  endedWithConnection: z.literal(true).optional(),
  clearPrefix: z.strictObject({ beforeMs: clock, length: z.number().int().positive().max(6000) }).optional(),
  acknowledgments: z.array(z.strictObject({ text: z.string().max(32).trim().min(1)
    .refine(t => t.isWellFormed() && !t.includes("\0")), startMs: clock, endMs: clock })).max(8).optional(),
  work: boardWorkSchema.optional(), illustration: displayedIllustration.optional(),
  uncertain: z.boolean(), visual: z.boolean(), liveAssistance: z.boolean(),
}).refine(value => value.endMs >= value.startMs && (value.role === "student" || value.origin !== "typed"));
export type LiveEvent = z.output<typeof liveEventSchema>;

// Only an ordered, complete sentence wholly before the other speaker
// started can supply evidence. The trailing clause still matters if it
// contradicts, corrects or qualifies the earlier claim.
function beforeOverlap(event: LiveEvent) {
  const { clearPrefix: prefix, text } = event;
  if (!prefix || !event.uncertain || prefix.beforeMs - event.startMs < 1000 ||
      prefix.beforeMs >= event.endMs || event.endMs - prefix.beforeMs > 800 ||
      prefix.length >= text.length || !text.slice(0, prefix.length).isWellFormed() ||
      !/[\p{L}\p{N}]/u.test(text.slice(prefix.length))) return null;
  const marks = [...text.matchAll(/(?<![.])[.!。！](?=\s|\p{Lu}\p{Ll}|$)/gu)];
  const end = marks.findLast(mark => mark.index < prefix.length)?.index;
  if (end === undefined) return null;
  const answer = text.slice(0, end + 1), remainder = text.slice(end + 1).trim();
  if (!remainder || /[?？؟]/u.test(answer) || sessionIntent(remainder) || correctionToSpeech(remainder) !== null ||
      /^(?:(?:uh|um|oh|well|so|and)[, ]+)*(?:no|not|but|wait|hold on|except|unless|nein|aber|warte)\b/iu.test(remainder) ||
      /\b(?:actually|scratch that|i mean|i meant|take that back|i was wrong|on second thought|ich meinte)\b/iu.test(remainder) ||
      !/[\p{L}\p{N}].+[\p{L}\p{N}]/u.test(answer)) return null;
  return { answer, remainder };
}

const bySession = (userID: string, id: string) => and(eq(reviews.userId, userID), eq(reviews.sessionId, id));
const sessionKey = (userID: string, id: string) => and(eq(tutorSessions.userId, userID), eq(tutorSessions.id, id));
const tokenKey = (row: Row, lesson: TutorLesson) =>
  ["tutor-live-v1", row.userId, row.subjectId, lesson.liveRoot ?? row.id].join("/");

// Only a successfully connected natural Live call can enqueue observations.
// The receipt follows explicit next-goal handoffs, never an unrelated lesson.
export function liveReceipt(vault: CredentialVault, row: Row, lesson: TutorLesson) {
  const now = Date.now();
  return vault.seal({ expires: now + 12 * 60 * 60 * 1000, continuation: continuationAnchor(row, lesson, now) },
    tokenKey(row, lesson));
}

export function verifyReceipt(vault: CredentialVault, row: Row, lesson: TutorLesson, token: string) {
  try {
    const receipt = vault.open<{ expires: number; continuation?: ContinuationAnchor }>(token, tokenKey(row, lesson));
    if (Number.isSafeInteger(receipt.expires) && receipt.expires > Date.now()) return receipt.continuation;
  } catch { /* Do not expose details of the credential envelope. */ }
  throw new DomainError("TUTOR_LIVE_EXPIRED", "Reconnect voice to save further conversation.", 409);
}

// A continuation may supersede an incomplete caption, never a published
// finding, withdrawal or failed request. The session lock prevents a worker
// from publishing new evidence while the two fragments are being joined.
async function continuation(tx: Transaction, row: Row, lesson: TutorLesson, input: LiveEvent,
  anchor: ContinuationAnchor | undefined, existing: Message | undefined) {
  const match = reconnectCandidate(row, lesson, input, anchor, existing);
  if (!match) return;
  const versions = existing ? [match.prefix.version, existing.version] : [match.prefix.version];
  const saved = await tx.select({ version: tutorTurns.version, payload: tutorTurns.payload,
    status: reviews.status, result: reviews.result }).from(tutorTurns)
    .leftJoin(reviews, eq(reviews.turnId, tutorTurns.id)).where(and(eq(tutorTurns.userId, row.userId),
      eq(tutorTurns.subjectId, row.subjectId), eq(tutorTurns.sessionId, row.id), eq(tutorTurns.action, "live"),
      eq(tutorTurns.boardId, input.boardID), eq(tutorTurns.objectiveId, row.objectiveId),
      eq(tutorTurns.objectiveVersion, row.objectiveVersion), inArray(tutorTurns.version, versions)));
  if (saved.length !== versions.length || saved.some(({ version, payload, status, result }) =>
    payload.inputAction !== "voice" || payload.episodeID !== lesson.current.episodeID ||
    payload.promptVersion !== input.promptVersion || payload.liveAssistance === true ||
    (version === match.prefix.version && payload.questionID !== String(match.task.version)) ||
    (status !== null && !["queued", "running", "complete"].includes(status)) ||
    result?.recognition || result?.partial || result?.parts || result?.applications ||
    result?.probeCriterionID || result?.retryConnectionID)) return;
  return match;
}

export async function withdrawLiveReview(tx: Transaction, userID: string, id: string,
  version: number, status: "withdrawn" | "replaced") {
  return tx.update(reviews).set({ status, leaseId: null, leaseExpiresAt: null, result: null, updatedAt: new Date() })
    .where(and(bySession(userID, id), eq(reviews.version, version),
      inArray(reviews.status, status === "withdrawn" ? ["complete"] : ["queued", "running", "complete", "unresolved", "ignored"])))
    .returning({ id: reviews.turnId });
}

// Targeted removal keeps other applications of this answer intact. The
// challenge receipt is retained alongside the original turn as usual.
export async function withdrawApplication(tx: Transaction, userID: string, id: string,
  version: number, targetSessionID: string, criterionID: string) {
  const entry = sql`item->>'targetSessionID' = ${targetSessionID}
    and item#>>'{recognition,criterionIDs,0}' = ${criterionID}`;
  const items = sql`jsonb_array_elements(${reviews.result}->'applications') links(item)`;
  const [changed] = await tx.update(reviews).set({ updatedAt: new Date(), result: sql`jsonb_set(${reviews.result},
    '{applications}', (select coalesce(jsonb_agg(item), '[]'::jsonb) from ${items} where not (${entry})))` })
    .where(and(bySession(userID, id), eq(reviews.version, version), eq(reviews.status, "complete"),
      sql`exists (select 1 from ${items} where ${entry})`)).returning({ id: reviews.turnId });
  if (!changed) throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
}

export async function withdrawPart(tx: Transaction, userID: string, id: string, version: number, criterionID: string) {
  const [changed] = await tx.update(reviews).set({ updatedAt: new Date(), result: sql`jsonb_set(
    ${reviews.result} - 'partial' - 'guidance' - 'attention', '{parts}', (select coalesce(jsonb_agg(part), '[]'::jsonb)
      from jsonb_array_elements(${liveParts}) fragments(part) where part->>'criterionID' <> ${criterionID}))` })
    .where(and(bySession(userID, id), eq(reviews.version, version), eq(reviews.status, "complete"),
      sql`${liveParts} @> ${JSON.stringify([{ criterionID }])}::jsonb`)).returning({ id: reviews.turnId });
  if (!changed) throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
}

// A transcript is a record of what was said. The app's current exercise
// remains a separate, stable marker even when the discussion grows long.
export function boundedHistory(messages: Message[], promptVersion: number) {
  promptVersion = messages.findLast(m => !m.live && m.role === "tutor")?.version ?? promptVersion;
  const recent = messages.slice(-40);
  if (recent.some(m => m.role === "tutor" && m.version === promptVersion)) return recent;
  const prompt = messages.find(m => m.role === "tutor" && m.version === promptVersion);
  if (!prompt) return recent;
  // A run of interleaved acknowledgments can fill the window without
  // introducing any new task. Keep the actual follow-up as well.
  const spoken = messages.findLast(m => m.role === "tutor" && m.live?.promptVersion === promptVersion &&
    !m.live.withdrawn && isSpokenTask(m.text));
  if (spoken && !recent.slice(-39).includes(spoken)) return [prompt, spoken, ...recent.slice(-38)];
  return [prompt, ...recent.slice(-39)];
}

// Earlier clients could split a spoken prompt at a microphone packet that
// contained only whitespace. Join adjacent pieces for display only when
// the recorded words together exactly match the prepared question.
export function reviewHistory(messages: Message[]) {
  const display: Message[] = [];
  for (const message of messages) {
    const first = display.at(-1), prompt = display.at(-2);
    if (message.role === "tutor" && message.live && first?.role === "tutor" && first.live &&
        prompt?.role === "tutor" && !prompt.live && prompt.version === message.live.promptVersion &&
        first.live.promptVersion === prompt.version && first.live.streamID === message.live.streamID &&
        first.live.endMs <= message.live.startMs && message.live.startMs - first.live.endMs < 3000 &&
        first.text.trim() + " " + message.text.trim() === prompt.text.trim()) {
      display.pop();
      display.push({ ...message, text: prompt.text });
    } else display.push(message);
  }
  return display;
}

function lastAnswer(lesson: TutorLesson) {
  const message = lesson.history.findLast(m => m.role === "student");
  const task = spokenTaskVersion(lesson);
  return message?.live?.promptVersion === task && message.version > task ? message : null;
}

// Unlike the broader evidence window, this contains only the learner's
// uninterrupted answer. A short acknowledgment ("Yes—") gives the floor
// back. A hint, follow-up, display request or new stream ends the answer.
function answerVersions(before: Message[], streamID: string, task: number) {
  const versions: number[] = [];
  for (const m of before.slice(-18).reverse()) {
    const live = m.live;
    if (!live || live.streamID !== streamID || live.promptVersion !== task || live.visual || live.blocked ||
        live.withdrawn || live.requestedVisual || live.endedWithConnection || live.continued) break;
    if (m.role === "tutor") {
      if (!backchannel(m.text) || live.endMs - live.startMs > 1000) break;
    } else {
      if (live.uncertain || sessionIntent(m.text) || helpRequest(m.text) || conversationRepair(m.text)) break;
      if (!backchannel(m.text)) versions.push(m.version);
    }
  }
  return versions;
}

// Freeze the opportunity before the worker runs. An acknowledgment must
// neither consume a slot nor bridge a real interruption, edit or topic change.
function evidenceWindow(before: Message[], input: LiveEvent, task: number, built?: number) {
  const answers: number[] = [], context: number[] = [];
  let latest = input.startMs;
  for (const m of before.slice(-18).reverse()) {
    // A matched graph has a journal version but no invented student
    // message. Insert it at that point, only if no boundary came first.
    if (built && m.version < built) {
      answers.push(built);
      if (answers.length === 6) break;
      built = undefined;
    }
    const live = m.live;
    if (!live || live.promptVersion !== task || live.streamID !== input.streamID ||
        live.blocked || live.visual || live.withdrawn || live.requestedVisual || live.visibleStep ||
        live.continued || live.endedWithConnection || live.endMs > latest) break;
    latest = live.startMs;
    if (live.uncertain) {
      // Only a verified board witness can cross this speech boundary.
      // The worker checks the same saved arrangement and cited group counts.
      if (m.role === "student" && live.presentedGroups) answers.push(m.version);
      break;
    }
    if (m.role === "tutor") {
      if (!continuesSpokenTask(m.text)) break;
      context.push(m.version);
    }
    else {
      if (backchannel(m.text)) { context.push(m.version); continue; }
      if (sessionIntent(m.text) || correctionToSpeech(m.text) !== null || conversationRepair(m.text) ||
          helpRequest(m.text) || /^(?:(?:well|sorry|wait)[, ]+)*(?:actually|scratch that|i mean|i meant|i was wrong|ich meinte)\b/iu.test(m.text)) break;
      answers.push(m.version);
      if (answers.length === 6) break;
    }
  }
  return { answers, context };
}

// A legacy or late packet can still arrive as its own phrase. Only the
// phone can join audio fragments. Keep a dangling tail in the transcript
// without treating it as another opportunity on the same question.
function interruptedTail(input: LiveEvent, before: Message[]) {
  if (input.origin !== "speech" || input.role !== "student" || input.text.split(/\s+/u).length > 3) return false;
  const ack = before.at(-1), earlier = before.at(-2);
  if (ack?.role !== "tutor" || !ack.live || earlier?.role !== "student" || !earlier.live ||
      ack.live.streamID !== input.streamID || earlier.live.streamID !== input.streamID ||
      ack.live.promptVersion !== input.promptVersion || earlier.live.promptVersion !== input.promptVersion ||
      ack.live.endMs - ack.live.startMs > 700 || ack.live.startMs < earlier.live.endMs ||
      ack.live.startMs - earlier.live.endMs > 600 || input.startMs - ack.live.endMs > 600 ||
      input.startMs < ack.live.startMs || /[.!?。！？؟]$/u.test(earlier.text)) return false;
  return /^(?:that fits|that works|that['’]?s (?:it|right|correct)|makes sense|exactly|yes|right|good|okay|ok|correct|mhm|mm hmm|genau|ja|das (?:passt|stimmt))[,!.:。！]*$/iu.test(ack.text) &&
    (/\b(?:the|a|an|their|your|our|my|to|of|with|and|der|die|dem|den|eine|einen)$/iu.test(earlier.text) ||
      /^\p{Ll}+[.!。！]*$/u.test(input.text));
}

// A display belongs to one peer and presentation. A new peer or explicit
// text action cannot complete an old display. Expire the request without
// inventing a transcript event or treating it as delivered.
export function retireVisualRequests(lesson: TutorLesson, stream?: string) {
  const task = spokenTaskVersion(lesson);
  for (const { live } of lesson.history) {
    if (live?.requestedVisual && live.promptVersion === task && !live.visualOutcome &&
        live.streamID !== stream) live.visualOutcome = "cancelled";
  }
}

/** The confirmed board version remains stable while Live teaches. Use the
 * words actually delivered on that task for follow-ups, checks and resume. */
export function liveContext(lesson: TutorLesson, delegated = "") {
  const lines = lesson.history.filter(m => !m.live || m.live.promptVersion !== 0);
  const last = lines.at(-1);
  if (delegated && last?.live && last.role === "student" && last.text.trim() === delegated.trim()) lines.pop();
  const { question, version, spoken, uncertain, reserved } = activeQuestion(lesson, lines, last?.live?.streamID);
  const history = lines.map(({ role, text }) => ({ role, text }));
  const lead = openingExplanation(lesson);
  if (lead && history.length < 10) history.unshift({ role: "tutor", text: lead });
  // A reconnect or a delegated request must see the real current task.
  // The unconfirmed question remains in history, never as the new prompt.
  return reserved ? { question: lesson.current.prompt.text, questionVersion: spokenTaskVersion(lesson),
    spoken: false, uncertain: true, history } : { question, questionVersion: version, spoken, uncertain, history };
}

// An explicit skip is independent of evidence. A bare affirmative must
// follow the actual invitation to this goal in the same live stream.
export function acceptsLiveGoal(lesson: TutorLesson, version: number, topic: string): boolean {
  const reply = lesson.history.at(-1), offer = lesson.history.at(-2);
  const held = reply?.live?.heldForTransition && activeBoundary(lesson)?.streamID === reply.live.streamID;
  if (!reply?.live || reply.live.uncertain && !held || reply.live.visual || reply.live.withdrawn ||
      reply.role !== "student" || reply.version !== version ||
      reply.live.promptVersion !== spokenTaskVersion(lesson) || lesson.settings.sourceIDs.length) return false;
  const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
    .replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, " ").replace(/[,\s]+/gu, " ").trim();
  const phrase = normalize(reply.text).replace(/[.!。！]+$/u, "");
  const skip = phrase.replace(/[?？]+$/u, "").replace(/^(?:(?:well|please|okay|ok|yes|sure|yeah|can we|could we|let's|lets|i want to|i'd like to|bitte) )+/u, "");
  if (/^(?:move on(?: to the next (?:one|topic|goal))?|skip(?: this| this one| this topic| this question)?|(?:go to the )?next (?:topic|goal)|weiter zum nächsten (?:thema|lernziel)|nächstes (?:thema|lernziel)|(?:(?:können wir|lass uns) (?:das )?)?überspringen)(?: please| now| or what's next| bitte)?$/u.test(skip)) return true;
  if (held || teachingNeed(lesson) || !offer?.live || offer.role !== "tutor" || offer.live.uncertain || offer.live.streamID !== reply.live.streamID ||
      offer.live.promptVersion !== reply.live.promptVersion ||
      offer.version <= lesson.current.prompt.version || !/^(?:yes(?: please| let's| next goal| please continue| move on| go ahead| let's move on)?|sure(?: please| let's move on| go ahead)?|yeah|yep|sounds good|go ahead|let's do it|ja|ja bitte|ja gerne|gerne|klar|lass uns weitermachen)$/u.test(phrase)) return false;
  const spoken = normalize(offer.text).replace(/[.!?。！？]+$/u, "").split(/[.!?。！？]\s+/u).at(-1) ?? "";
  const name = normalize(topic);
  const index = spoken.lastIndexOf(" " + name);
  return index > 0 && /^(?:| next| now| weitermachen| übergehen| wechseln)$/u.test(spoken.slice(index + 1 + name.length)) &&
    /^(?:(?:now|so|okay|ok|great|also) )?(?:(?:want to|do you want to|would you like to|ready to|are you ready to|shall we|should we|can we) (?:move on to|go on to|switch to|continue with|continue to|try another part of|explore|tackle|try|study|start|cover)|want another part of|(?:are you )?ready for(?: another part of)?|bist du bereit für|bereit für|(?:sollen wir|wollen wir|möchtest du) (?:jetzt )?(?:mit|zu))$/u.test(spoken.slice(0, index));
}

export const reviseLiveSchema = mutationSchema.extend({ version: z.number().int().positive(), boardID: uuid });

export async function reviseLive(db: Database, userID: string, id: string, subjectID: string,
  input: z.output<typeof reviseLiveSchema>) {
  return mutation(db, userID, input.operationID, { resource: "reviseTutorLive", subjectID, id, input }, async tx => {
    await ownedSubject(tx, userID, subjectID, true);
    const row = requireValue((await tx.select().from(tutorSessions).where(sessionKey(userID, id)).for("update"))[0]);
    expected(row.version, input.expectedVersion);
    const lesson = row.state as unknown as TutorLesson, last = lastAnswer(lesson);
    if (row.finished || !last || last.version !== input.version || lesson.current.board.id !== input.boardID ||
        lesson.current.draft.trim() || lesson.history.some(m => m.version > last.version && !m.live)) {
      throw new DomainError("VERSION_CONFLICT", "The last spoken contribution changed. Reload this session.", 409);
    }
    const version = row.version + 1;
    await withdrawLiveReview(tx, userID, id, last.version, "replaced");
    // Late transcript revisions change a message's version but preserve
    // its position. Keep the question that was actually asked.
    lesson.history = lesson.history.slice(0, lesson.history.indexOf(last));
    lesson.current.draft = last.text;
    await tx.update(tutorSessions).set({ state: jsonObject(lesson), version, updatedAt: new Date() }).where(sessionKey(userID, id));
    await tx.insert(tutorTurns).values({ userId: userID, subjectId: subjectID, sessionId: id, version, action: "restore",
      objectiveId: row.objectiveId, objectiveVersion: row.objectiveVersion, boardId: input.boardID,
      payload: { messages: [], retiredVoice: last.version } });
    return { sessionID: id, version };
  });
}

export async function liveProgress(tx: Transaction | Database, row: Row, lesson: TutorLesson,
  earlier: string[] = [], allowRetry = false) {
  if (!lesson.lastLiveVersion && !earlier.length) return null;
  const answer = lastAnswer(lesson);
  const { pending, unresolved, issues, retry } = await reviewIssues(tx, row, earlier);
  const [latest] = answer ? await tx.select({ status: reviews.status, version: reviews.version,
    prompt: sql<number>`(${reviews.input}->>'promptVersion')::int`,
    questionID: sql<string>`${reviews.input}->>'questionID'`,
    attention: sql<string | null>`${reviews.result}->>'attention'` })
    .from(reviews).where(and(bySession(row.userId, row.id), eq(reviews.version, answer.version), liveProbeActive)).limit(1) : [];
  // An old contribution still belongs in history. Its guidance expires on
  // the next learner contribution or a change to the actual task.
  const active = activeQuestion(lesson);
  const relevant = !row.finished && !lesson.current.wrapped && !lesson.spokenBoundary && !lesson.current.draft.trim() &&
    latest?.status === "complete" && latest.prompt === spokenTaskVersion(lesson) &&
    lesson.history.at(-1)?.version === latest.version && latest.questionID === String(active.version) &&
    !active.uncertain && !active.reserved && !teachingNeed(lesson);
  // Keep the older response key as an alias. Earlier stored guidance may
  // contain routine labels and is used only by the legacy practice reader.
  const attention = relevant ? latest.attention : null;
  return { pending, unresolved, issues, retry: allowRetry && row.finished ? retry : null,
    lastVersion: latest?.version ?? null, guidance: attention, attention,
    correctableVersion: !row.finished ? answer?.version ?? null : null };
}

// Only an exact match on a live, assigned construction can open an
// opportunity without words. The worker independently reviews what it
// demonstrates. Never grade an exploratory drag or invent learner speech.
export async function captureSharedGraph(tx: Transaction, vault: CredentialVault, diagnostics: TutorDiagnostics,
  row: Row, lesson: TutorLesson, turn: TutorTurn) {
  const { current, objective, settings, selection } = lesson;
  const shared = turn.sharedGraph;
  if (!shared || current.board.kind !== "graph" || !current.lineCheck || current.checkedConstruction ||
      current.work.strokes.length || current.draft || current.wrapped || current.instructionActive === false ||
      lesson.detour || lesson.suspended || lesson.suggestion || lesson.spokenBoundary || "pendingGoal" in lesson ||
      settings.sourceIDs.length || selection.funding !== "chatgpt" || !selection.connectionID ||
      current.board.id !== turn.boardID || !matchesLine(current.lineCheck, current.work.points)) return;
  const promptVersion = spokenTaskVersion(lesson);
  // Restoring an existing board gives the presentation a new version.
  // The prompt keeps its old identity for corrections. Bind the new edit
  // to the current presentation only when it copied that exact prompt.
  if (promptVersion !== current.prompt.version && !lesson.history.some(m =>
      m.version === promptVersion && !m.live && m.role === "tutor" && m.action === "restore" &&
      m.copiedFrom === current.prompt.version && m.text === current.prompt.text)) return;
  try { verifyReceipt(vault, row, lesson, shared.receiptToken); }
  catch { return; } // A disconnected call must not prevent a draft save.
  const active = activeQuestion(lesson, lesson.history, shared.streamID);
  if (active.reserved) return;
  const targetCriterionIDs = current.targetCriterionIDs ?? [];
  const version = row.version + 1;
  const history = lesson.history.filter(m => !m.live ? m.version === promptVersion :
    m.live.promptVersion === promptVersion && m.live.streamID === shared.streamID &&
      !m.live.withdrawn && !m.live.visual && !m.live.blocked)
    .slice(-18).map(({ role, text, version }) => ({ role, text, version }));
  const snapshot: LiveAssessmentInput = {
    objective, history, board: current.board, work: current.work, question: current.board.instructions,
    answer: "", sharedConstruction: true, targetCriterionIDs, assignedCriterionIDs: targetCriterionIDs,
    assistedCriterionIDs: current.assistedCriterionIDs, directHelp: current.assistedCriterionIDs.filter(id =>
      !current.support?.[id]?.length || current.support[id]!.some(kind => kind !== "clue")),
    boardEvidenceCriterionIDs: current.boardEvidenceCriterionIDs ?? [],
    constructionCriterionIDs: current.constructionCriterionIDs ?? [], caseKind: current.caseKind,
    ...(current.lastShared && { lastShared: current.lastShared }),
  };
  if (!shouldAssessLiveAnswer(snapshot)) return;
  const identity = { userId: row.userId, subjectId: row.subjectId, sessionId: row.id, version };
  const turnId = randomUUID(), questionID = String(active.version);
  await tx.insert(tutorTurns).values({ ...identity, id: turnId, action: "live", objectiveId: objective.id,
    objectiveVersion: objective.version, boardId: current.board.id, payload: jsonObject({
      work: current.work, messages: [], inputAction: "board", promptVersion, streamID: shared.streamID,
      questionID, episodeID: current.episodeID,
      sample: taskSample(current.board, current.board.instructions, true),
    }) });
  await tx.insert(reviews).values({ ...identity, turnId, status: "queued", input: jsonObject({
    ...snapshot, episodeID: current.episodeID, questionID, promptVersion, streamID: shared.streamID,
    supportByCriterion: current.support ?? {}, contextVersions: active.contextVersions, evidenceVersions: [],
  }) });
  current.checkedConstruction = { version, streamID: shared.streamID, promptVersion };
  await tx.execute(sql`select pg_notify('knowledge_tutor_review', '')`);
  current.lastShared = boardSnapshot(current.board, current.work, version);
  lesson.lastLiveVersion = version;
  await diagnostics.record(tx, row, version, current.board.id, [
    { kind: "decision", text: "Shared graph matched the assigned construction · assessment pending" },
  ]);
}

// Check unfinished work on the current exercise synchronously. A review
// can offer the quiet check after an early goodbye, never veto a switch.
async function checkpoint(tx: Transaction, row: Row, lesson: TutorLesson, message: Message, before: Message[]) {
  const live = message.live, task = spokenTaskVersion(lesson);
  if (!live || !lesson.guide || live.promptVersion !== task || message.role !== "tutor" ||
      live.visual || live.uncertain || live.withdrawn || live.blocked || live.requestedVisual ||
      lesson.spokenBoundary?.delivery || lesson.current.wrapped || lesson.detour || lesson.suspended ||
      lesson.suggestion || lesson.settings.mode !== "topic" || lesson.settings.sourceIDs.length ||
      /[?？؟]/u.test(message.text) ||
      !hasSpokenClose(message.text) && !isReservedQuestion(lesson, message.text)) return;
  const same = (m: Message) => m.live?.streamID === live.streamID && m.live.promptVersion === task && !m.live.withdrawn;
  if (before.some(m => same(m) && m.live?.checkpoint)) return;
  const answer = before.findLast(m => m.role === "student");
  if (!answer?.live || !same(answer) || answer.live.visual || answer.live.blocked ||
      answer.live.requestedVisual || answer.live.endMs > live.startMs || sessionIntent(answer.text) ||
      tutorCue(answer.text, null, false, false) === "next" || conversationRepair(answer.text) || correctionToSpeech(answer.text) !== null ||
      before.slice(before.indexOf(answer) + 1).some(m => !same(m) || m.live?.requestedVisual || isSpokenTask(m.text))) return;
  const active = lesson.current;
  const hold = (kind: NonNullable<NonNullable<Message["live"]>["checkpoint"]>["kind"]) => {
    live.checkpoint = { answer: answer.version, kind };
  };
  // An early working line is intermediate, unless the learner has gone
  // beyond it. Don't confuse acknowledging a reveal with supplying it.
  const step = answer.live.visibleStep;
  const simple = backchannel(answer.text) || presentsActivity(answer.text);
  if (step && step.index < step.count && simple) return hold("step");
  if (active.groupCheck && !active.groupCheck.whole && answer.live.presentedGroups &&
      active.work.activity && hash(active.work.activity) === answer.live.presentedGroups &&
      matchGroups(active.board.ui, active.work.activity, active.groupCheck)) return hold("reason");
  if (answer.live.uncertain || !hasSpokenClose(message.text) || isReservedQuestion(lesson, message.text)) return;
  const targets = active.targetCriterionIDs ?? [];
  if (!targets.length) return;
  const [published] = await tx.select({ result: reviews.result }).from(reviews)
    .where(and(bySession(row.userId, row.id), eq(reviews.subjectId, row.subjectId),
      eq(reviews.version, answer.version), eq(reviews.status, "complete"), liveProbeActive,
      sql`${reviews.input}->>'streamID' = ${live.streamID} and ${reviews.input}->>'promptVersion' = ${String(task)}
        and ${reviews.input}->>'episodeID' = ${active.episodeID} and ${reviews.input}#>>'{board,id}' = ${active.board.id}`))
    .limit(1);
  const finding = published?.result;
  if (!finding) return;
  // Supported success can finish a task. Keep the assistance in the
  // record without creating a compulsory repeat on the speech path.
  if (finding.attention && typeof finding.probeCriterionID === "string" && targets.includes(finding.probeCriterionID)) {
    return hold("verify");
  }
}

// This command has no dependency on a valid AI output. Insert the exact
// contribution, its task snapshot and the optional work item atomically.
export async function captureLive(db: Database, vault: CredentialVault, diagnostics: TutorDiagnostics,
  userID: string, id: string, subjectID: string, input: LiveEvent) {
  return mutation(db, userID, input.operationID, { resource: "tutorLiveEvent", subjectID, id, input }, async tx => {
    await ownedSubject(tx, userID, subjectID, true);
    const row = requireValue((await tx.select().from(tutorSessions).where(sessionKey(userID, id)).for("update"))[0]);
    expected(row.version, input.expectedVersion);
    if (row.finished) throw new DomainError("TUTOR_FINISHED", "The lesson is finished.", 409);
    const lesson = row.state as unknown as TutorLesson;
    if (lesson.settings.sourceIDs.length) throw restrictedVoice();
    const anchor = verifyReceipt(vault, row, lesson, input.receiptToken);
    const { current, objective } = lesson;
    const version = row.version + 1, turnId = randomUUID();
    const { role, streamID, phraseID, revision, startMs, endMs } = input;
    const existing = lesson.history.find(m => m.live?.streamID === streamID && m.live.phraseID === phraseID);
    // History is a window for speech, not the idempotency boundary.
    const [persisted] = await tx.select({ version: tutorTurns.version,
      work: sql<TutorLesson["current"]["work"] | null>`${tutorTurns.payload}->'work'`,
      boardID: tutorTurns.boardId,
      graphInk: sql<LiveAssessmentInput["graphInk"] | null>`${tutorTurns.payload}->'graphInk'`,
      questionID: sql<string | null>`${tutorTurns.payload}->>'questionID'`,
    }).from(tutorTurns)
      .where(and(eq(tutorTurns.userId, userID), eq(tutorTurns.sessionId, id), eq(tutorTurns.action, "live"),
        sql`${tutorTurns.payload}->>'phraseID' = ${phraseID} and ${tutorTurns.payload}->>'streamID' = ${streamID}`))
      .orderBy(desc(tutorTurns.version)).limit(1);
    if (existing?.version !== persisted?.version || revision !== (existing?.live?.revision ?? 0) + 1 ||
        existing && existing.role !== role) {
      throw new DomainError("VERSION_CONFLICT", "The transcript has already changed.", 409);
    }
    const task = spokenTaskVersion(lesson);
    const sameTask = input.origin !== "handoff" && current.board.id === input.boardID && task === input.promptVersion;
    if (sameTask && !existing) retireVisualRequests(lesson, streamID);
    // The device sees layout, cancellation and failure. Its next ordinary
    // journal write can settle only the exact request on this presentation.
    // This is a delivery receipt, never learner work or evidence of mastery.
    if (sameTask && !input.visual && input.visualOutcomes?.length) {
      for (const receipt of input.visualOutcomes) {
        const request = lesson.history.find(m => m.live?.streamID === streamID &&
          m.live.phraseID === receipt.phraseID && (m.live.revision === receipt.revision ||
            m.live.visualAnchor?.revision === receipt.revision))?.live;
        if (request?.requestedVisual && request.promptVersion === task && !request.visualOutcome &&
            !request.withdrawn && !request.blocked) request.visualOutcome = receipt.outcome;
      }
    }
    let illustration: LiveAssessmentInput["illustration"];
    let visualExpired = false;
    if (sameTask && role === "student" && !input.visual && input.illustration) {
      try {
        illustration = readIllustration(vault, row, lesson, streamID, input.illustration.reference, input.illustration.work);
      } catch {
        // Never lose the transcript because an auxiliary surface expired.
        // Do not infer the student's answer from the primary board alone.
        visualExpired = true;
      }
    }
    const work = (sameTask && input.work) || current.work;
    if (sameTask && input.work) validateWork(current.board, work);
    const last = lastAnswer(lesson);
    const correction = role === "student" && !existing && sameTask && !input.visual && !input.uncertain &&
      last?.live?.streamID === streamID && !last.live.uncertain
      ? correctionToSpeech(input.text) ?? input.text.match(/^I said[, ]+([0-9][0-9., –-]*)[.!]?$/iu)?.[1] ?? null : null;
    const joined = correction === null ? await continuation(tx, row, lesson, input, anchor, existing) : undefined;
    // A revision replaces just the new stream's suffix. Derive the prefix
    // from the immutable, already saved words, never a second client copy.
    const continued = joined?.source ?? existing?.live?.continued;
    const first = joined?.prefix.text ?? (continued && existing?.text.slice(0, continued.prefixLength));
    const text = first ? first + " " + input.text : input.text;
    // A final question mark or correction can reverse an earlier reading.
    // Keep both pieces for the transcript, but retire that interpretation.
    const changedMeaning = existing?.live?.continued && (!first || input.origin !== "speech" ||
      input.liveAssistance || existing.live.startMs !== startMs || !continuesExplanation(first, input.text));
    const replaces = existing ?? (correction !== null ? last : joined?.prefix);
    const previous = replaces && replaces.role === "student" ? (await tx.select({ input: reviews.input, status: reviews.status })
      .from(reviews).where(and(bySession(userID, id), eq(reviews.version, replaces.version))).limit(1))[0] : null;
    // A withdrawn judgment stays withdrawn across *every* subsequent
    // transcript revision, including revisions that created no review row.
    const retired = replaces?.live?.withdrawn === true || previous?.status === "withdrawn" || previous?.status === "replaced";
    const original = previous?.input as unknown as (LiveAssessmentInput & {
      questionID: string; promptVersion: number; contextVersions?: number[]; evidenceVersions?: number[]; answerVersions?: number[];
      supportByCriterion?: TutorLesson["current"]["support"];
    }) | undefined;
    if (replaces?.role === "student") await withdrawLiveReview(tx, userID, id, replaces.version, "replaced");
    if (joined && existing) await withdrawLiveReview(tx, userID, id, joined.prefix.version, "replaced");
    if (existing) {
      // Revisions can arrive after the next speaker started. Do not retain
      // a judgment tied to a superseded question, disclosure, or learner
      // interruption whose timing was needed to identify the exchange.
      await tx.update(reviews).set({ status: "unresolved", result: { failure: "contextChanged" }, leaseId: null,
        leaseExpiresAt: null, updatedAt: new Date() }).where(and(bySession(userID, id),
        sql`(${reviews.input}->>'questionID' = ${String(existing.version)}
          or (${reviews.input}->'contextVersions') @> ${JSON.stringify([existing.version])}::jsonb)`,
        inArray(reviews.status, ["queued", "running", "complete", "unresolved"])));
    }
    const start = joined?.prefix ?? replaces;
    const before = start ? lesson.history.slice(0, lesson.history.indexOf(start)) : lesson.history;
    const questionStream = continued?.streamID ?? streamID;
    const prior = before.filter(m => !m.live || (m.live.promptVersion === task &&
      m.live.streamID === questionStream && !m.live.withdrawn));
    const asked = prior.findLast(m => m.role === "tutor");
    const active = joined?.task ?? activeQuestion(lesson, before, questionStream);
    // The device acknowledges the server's own check only after layout.
    // Keep that follow-up out of the spoken transcript. A subsequent
    // contribution can show supported work, never unaided repair.
    const displayedCheck = role === "student" && sameTask && !existing && !joined && correction === null &&
      !input.visual && !input.uncertain && input.displayedCheckVersion === row.version &&
      asked?.version === row.version && asked.live?.streamID === streamID && asked.live.endMs <= startMs &&
      asked.live.checkpoint?.kind === "verify" && hash(work) === hash(current.work)
      ? liveRepair(lesson, row.version, false)?.learnerCheck : undefined;
    const checkVersion = displayedCheck ? row.version : existing?.live?.displayedCheckVersion;
    const questionID = joined ? String(active.version) : original?.questionID ?? String(checkVersion ?? active.version);
    const question = joined ? active.question : original?.question ?? displayedCheck ?? active.question;
    const contextVersions = joined ? active.contextVersions : original?.contextVersions ?? active.contextVersions;
    const stale = !sameTask || !!existing && existing.version <= task ||
      !!original && (original.board.id !== current.board.id || original.promptVersion !== task);
    // An overlap affects that exchange only. Never copy uncertainty from
    // one tutor utterance to the next independent question.
    const invalidated = previous?.status === "unresolved" && original &&
      (original.questionID !== String(active.version) ||
       original.contextVersions?.some(id => !lesson.history.some(m => m.version === id)));
    // Decide the destination before excluding a cross-task answer. A clean
    // help request can cancel a proposal. It cannot confer credit on either
    // side, or revise a later turn that has already taken the floor.
    const between = role === "student" && (active.reserved || !!guidedTurn(lesson, row.version)?.spoken);
    const interruption = between && !stale && !retired && !invalidated && !input.visual && !input.uncertain &&
      !visualExpired && !changedMeaning && !continued && (!existing || lesson.history.at(-1) === existing)
      ? interruptMove(lesson, text, !!input.requestGraph, !!input.requestPrevious) : undefined;
    const crossing = between && !interruption;
    const recoverable = role === "student" && !continued && input.origin === "speech" && sameTask && !stale && !between &&
      !retired && !invalidated && !input.visual && !input.liveAssistance && !original?.correction &&
      !original?.timingUncertain && correction === null &&
      !input.illustration && !lesson.detour && !lesson.suspended && !lesson.suggestion &&
      !current.wrapped && !lesson.spokenBoundary && !("pendingGoal" in lesson) &&
      (!asked?.live || asked.live.endMs <= startMs);
    // A longer caption of that same answer must still pass the original
    // interruption checks. Losing one of its anchors closes the opportunity.
    const resumed = recoverable && !input.uncertain &&
      (!original || original.recovery?.kind === "resumed" && original.questionID === String(active.version)) &&
      (!existing || existing.live?.startMs === startMs)
      ? resumedAnswer(lesson, before, active, streamID, startMs, work.strokes.length > 0, text) : null;
    const prefix = recoverable && !active.uncertain && !work.strokes.length ? beforeOverlap(input) : null;
    const uncertain = stale || visualExpired || Boolean(crossing) || !!changedMeaning || input.uncertain || input.visual || (role === "student" &&
      (active.uncertain && !interruption && !resumed || !!original?.timingUncertain || !!invalidated ||
       (input.origin === "speech" && !original && asked?.live?.streamID === streamID && asked.live.endMs > startMs)));
    // Keep the overlapping exchange uncertain. A later complete question
    // can establish what a subsequent, non-overlapping answer addressed.
    const tail = input.cleanTail;
    const cleanTail = !stale && !input.visual && input.uncertain && input.origin === "speech" &&
      role === "tutor" && tail && tail.length < input.text.length && input.text.endsWith(tail) &&
      /[.!?。！？؟\n]\s*$/u.test(input.text.slice(0, -tail.length)) ? tail : null;
    // These are annotations on uninterrupted tutor speech, never turns.
    // No action, question, consent or learner evidence can come from one.
    const acknowledgments = role === "tutor" && input.origin === "speech"
      ? input.acknowledgments?.filter(a => a.startMs > startMs && a.endMs <= endMs &&
        a.endMs >= a.startMs && a.endMs - a.startMs <= 1000 && !/[?？؟]/u.test(a.text)) : undefined;
    const endedWithConnection = role === "student" && input.origin === "speech" && input.endedWithConnection;
    // Uncertain *assessment context* does not invalidate a separate
    // explicit request to display something. No uncertain utterance can
    // change the task, earn credit, or authorize camera/board sharing.
    const request = interruption !== "clarify" && sameTask && !input.visual && !stale && !crossing && !retired && !invalidated &&
      !visualExpired && !changedMeaning && correction === null && !lesson.spokenBoundary &&
      (input.requestGraph || input.requestPrevious) && !(role === "tutor" && hasSpokenClose(text));
    const visualOnly = !!(request && role === "student" && uncertain && input.origin !== "handoff" &&
      !input.uncertain && !continued && !sessionIntent(text) && text.length <= 420 &&
      /\b(?:draw|plot|visuali[sz]e|sketch|show|display|graph|restore|bring back|go back|give me|make|build|create|set up|interactive|draggable|movable|zeig|zeichne)\b/iu.test(text) &&
      !/\b(?:never|cancel|don['’]?t|do not|forget|instead|ignore|stop|nicht)\b/iu.test(text));
    const captured = existing && !stale && role === "student" && persisted?.boardID === current.board.id &&
      existing.live?.promptVersion === task && persisted.work ? persisted : undefined;
    const answerWork = original?.work ?? captured?.work ?? work;
    // The response can be a model the student built, even if an earlier
    // interruption makes the *spoken* question unsafe to grade. Require a
    // clear request to look at this exact work, not an edit or a timeout.
    const presented = role === "student" && current.board.kind === "activity" && !!current.board.ui && !!answerWork.activity && !!input.work &&
      sameTask && !stale && !crossing && !continued && !input.uncertain && !input.visual && !input.illustration &&
      !input.requestGraph && !input.requestPrevious && !retired && !invalidated && !changedMeaning && !endedWithConnection &&
      !current.wrapped && current.instructionActive !== false && !current.draft.trim() && !answerWork.strokes.length &&
      !lesson.spokenBoundary && !lesson.suspended && !lesson.detour && !lesson.suggestion && !("pendingGoal" in lesson) &&
      !original?.correction && correction === null && !sessionIntent(text) && presentsActivity(text) &&
      (!existing || !!captured && existing.live?.startMs === startMs) &&
      (!asked?.live || asked.live.endMs <= startMs || input.origin === "typed") &&
      (!existing || hash(answerWork.activity) === hash(current.work.activity ?? null));
    const proof = presented && current.groupCheck && current.targetCriterionIDs?.includes(current.groupCheck.criterionID) &&
      matchGroups(current.board.ui, answerWork.activity, current.groupCheck) ? current.groupCheck : undefined;
    // The sealed reference identifies just this displayed step. A late
    // caption must never adopt a field edited after the original turn.
    const step = illustration?.board.progression;
    const visibleStep = role === "student" && step && illustration && !illustration.restoredAt &&
      !uncertain && !retired && !continued && !endedWithConnection &&
      !input.requestGraph && !input.requestPrevious && correction === null && !original?.correction &&
      !current.wrapped && !lesson.spokenBoundary && !lesson.suspended && !lesson.detour && !lesson.suggestion &&
      !("pendingGoal" in lesson) && (!existing || existing.live?.startMs === startMs &&
        existing.live.visibleStep?.boardID === illustration.board.id && existing.live.visibleStep.index === step.index)
      ? { boardID: illustration.board.id, index: step.index, count: step.count } : undefined;
    const entry = visibleStep && illustration && presentsEntry(text, illustration) &&
      (!existing || original?.recovery?.kind === "entry" && original.illustration && hash(original.illustration) === hash(illustration))
      ? illustration.work.activity!.fields[0]!.trim() : undefined;
    // Keep an already running visual bound to its first complete request
    // through punctuation and an explanation of why a display helps.
    // A changed target, cancellation or new utterance gets no such alias.
    const base = existing?.live?.visualAnchor;
    const sameVisual = existing?.live?.requestedVisual && role === "student" && input.requestGraph &&
      existing.live.startMs === startMs && existing.live.promptVersion === task && !existing.live.withdrawn &&
      !existing.live.blocked && text.startsWith(existing.text) &&
      extendsVisualRequest(text.slice(base?.length ?? existing.text.length));
    const live = { phraseID, streamID, revision, startMs, endMs, uncertain, promptVersion: sameTask ? input.promptVersion : 0,
      ...(checkVersion && { displayedCheckVersion: checkVersion }),
      ...(visibleStep && { visibleStep }),
      ...(interruption === "clarify" && { visualOutcome: "cancelled" as const }),
      ...(visibleStep && input.confirmationOverlap && input.origin === "speech" && { confirmationOverlap: true as const }),
      ...(proof && { presentedGroups: hash(answerWork.activity) }),
      ...(request && (!uncertain || visualOnly) && { requestedVisual: true,
        ...(visualOnly && { visualOnly: true }),
        ...(sameVisual && existing.live && { visualAnchor: base ?? { version: existing.version,
          revision: existing.live.revision, length: existing.text.length } }),
        ...(existing?.live?.visualOutcome && (sameVisual || role === "tutor") && { visualOutcome: existing.live.visualOutcome }) }),
      ...(role === "tutor" && sameTask && input.releasedTransitionID && input.releasedTransitionID === transitionID(lesson) &&
        { releasedTransitionID: input.releasedTransitionID }),
      ...(endedWithConnection && { endedWithConnection: true }), ...(continued && { continued }),
      ...(acknowledgments?.length && { acknowledgments }),
      ...(cleanTail && input.cleanTailAfterMs !== undefined && startMs <= input.cleanTailAfterMs &&
        input.cleanTailAfterMs < endMs && { cleanTailAfterMs: input.cleanTailAfterMs }),
      ...(cleanTail ? { cleanTail } : {}), ...(input.visual ? { visual: true } : {}),
      ...(stale || crossing || correction !== null ? { blocked: true } : {}),
      ...(crossing && !stale && correction === null && !input.visual && !input.uncertain && !changedMeaning &&
        !invalidated && !retired && (!asked?.live || asked.live.endMs <= startMs) && { heldForTransition: true }),
      ...(retired ? { withdrawn: true } : {}) };
    const message: Message = { role, text, action: "live", version, citations: [], supplemental: false, live };
    if (sameTask && role === "tutor" && (!existing || lesson.history.at(-1) === existing)) {
      await checkpoint(tx, row, lesson, message, before);
    }
    const messages = joined ? [...before, message] : existing
      ? lesson.history.map(m => m.version === existing.version ? message : m)
      : input.origin === "handoff" ? [...lesson.history.slice(0, -1), message, ...lesson.history.slice(-1)]
      : [...lesson.history, message];
    const next: TutorLesson = { ...lesson, current: { ...current }, lastLiveVersion: version,
      history: boundedHistory(messages, task) };
    if (role === "student" && sameTask && !replaces && input.work) next.current.work = input.work;
    if (sameTask) trackSpokenBoundary(next, message);
    // expectedVersion fences another device's edits. A newer local draft
    // stays in the composer and is saved separately after this receipt.
    if (role === "student" && sameTask && input.origin === "typed" && !existing) {
      next.current.draft = "";
    }
    if (role === "tutor" && !stale) retainSpokenHelp(next);
    if (role === "student" && !stale && !crossing && !existing && !illustration?.restoredAt && illustration?.suppliedCriterionIDs) {
      retainVisualHelp(next, illustration.suppliedCriterionIDs);
    }
    // Future voice tools must not undo a later natural exchange.
    delete next.voiceRecovery;
    delete next.correctionRecovery;
    // A longer caption revises the original words, not the snapshot at
    // the time they were spoken. Never attach a later drawing to it.
    const sharedInk = existing && !stale && !retired && !invalidated && !input.visual &&
      !visualExpired && !correction && !continued && existing.live?.streamID === streamID &&
      (original?.questionID ?? captured?.questionID) === String(active.version) &&
      (!input.illustration || original?.illustration?.board.id === illustration?.board.id)
      ? original?.graphInk ?? (!input.illustration && !original?.illustration && captured?.graphInk || undefined)
      : sameTask && !existing && !correction && !input.visual && role === "student" &&
      input.sharedBoardID && !visualExpired
      ? illustration && input.sharedBoardID === illustration.board.id && input.visualInk
        ? checkedVisualInk(illustration.board, input.visualInk)
        : !input.illustration && input.sharedBoardID === current.board.id && input.work
          ? graphInk(current.board, answerWork) : undefined
      : undefined;
    const student = role === "student";
    const boundary = activeBoundary(next);
    const heard = prior.find(m => m.version === active.version && m.role === "tutor")?.live;
    const held = live.heldForTransition === true && boundary?.transitionID && boundary.streamID === streamID &&
      boundary.anchorVersion !== undefined && active.version >= boundary.anchorVersion && active.version === Number(questionID) &&
      heard && !heard.uncertain && !heard.visual && !heard.blocked && heard.endMs <= startMs &&
      !visualExpired && !unfinishedSpeech(text) && !endedWithConnection && !work.strokes.length && !input.confirmationOverlap &&
      !continued && !joined && !active.joined && !interruptedTail(input, before) && !correctionToSpeech(text) &&
      heldQuestion(lesson, question);
    // Keep what was actually available before the answer. A later hint,
    // the repair and a subsequent board must never become part of it.
    const heldContext = held ? prior.slice(-18).map(({ role, text, version }) => ({ role, text, version })) : [];
    const displayed = illustration ?? (current.board.kind !== "prompt" ? { board: current.board, work: answerWork } : undefined);
    await tx.insert(tutorTurns).values({ id: turnId, userId: userID, subjectId: subjectID, sessionId: id,
      version, action: "live", objectiveId: objective.id, objectiveVersion: objective.version, boardId: current.board.id,
      payload: jsonObject({ messages: [message], streamID, phraseID, revision, inputAction: input.origin === "speech" ? "voice" : "ask",
        replaces: replaces?.version ?? null, episodeID: current.episodeID, questionID, promptVersion: input.promptVersion,
        ...(input.liveAssistance && { liveAssistance: true }),
        ...(held && { heldTransition: { id: boundary.transitionID, anchor: boundary.anchorVersion, question: held,
          history: heldContext, versions: [...new Set([active.version, ...contextVersions, ...heldContext.map(m => m.version)])],
          ...(displayed && { illustration: displayed }) } }),
        work: student && !stale ? answerWork : null,
        ...(student && sharedInk && !illustration && !original?.illustration && { graphInk: sharedInk }),
        sample: entry && illustration ? { ...taskSample(illustration.board, illustration.board.instructions, true),
          work: illustration.work, entry } : student && !stale ?
          taskSample(current.board, presented ? current.board.instructions : question, presented) : null }) });
    const assistance = supportBefore(lesson, { action: "voice", message: entry ?? prefix?.answer ?? text, draft: "", work,
      boardID: current.board.id, liveAssistance: input.liveAssistance, operationID: input.operationID, expectedVersion: row.version });
    for (const id of next.current.assistedCriterionIDs) if (!assistance.includes(id)) assistance.push(id);
    // Keep an interrupted hint attached to the target it concerned. A
    // fresh, clear answer can show supported reasoning after that hint.
    if (checkVersion || resumed?.hint || input.liveAssistance && lesson.settings.mode === "topic") {
      const targets = current.targetCriterionIDs?.length ? current.targetCriterionIDs : objective.criteria.map(c => c.id);
      for (const id of targets) if (!assistance.includes(id)) assistance.push(id);
    }
    const fragment = correction === null && !continued &&
      (incompleteRequest(text) || unfinishedClaim(text) && !prefix || interruptedTail(input, before));
    const unfinished = endedWithConnection && !correction && unfinishedSpeech(text);
    // Board targets describe what the prepared exercise can demonstrate.
    // An introductory question may have none. A substantive conversational
    // answer still has the active objective and its cited criteria.
    const conversation = !("pendingGoal" in lesson) && lesson.settings.mode === "topic" && !lesson.detour && input.origin !== "handoff" &&
      !input.visual && !!question.trim() && objective.criteria.some(c => c.evidence.length > 0);
    const focus = student ? teachingNeed(lesson) : undefined;
    const supportOnly = student && (interruption || !presented && !entry && helpRequest(text) || conversationRepair(text) || input.requestGraph || input.requestPrevious ||
      focus?.kind === "target" || visualTail(text) && focus);
    const eligible = student && !supportOnly && !visualExpired && !fragment && !unfinished && !crossing && !stale && !retired && !lesson.suspended && !lesson.suggestion &&
      (current.targetCriterionIDs?.length !== 0 || conversation) &&
      !("pendingGoal" in lesson) && !current.wrapped && !input.visual && (correction === null || !!(correction && original));
    let queued = false, alreadyChecked = false;
    if (eligible) {
      const history = (joined ? undefined : original?.history) ?? prior.slice(-18)
        .filter(m => !active.joined?.versions.includes(m.version) && (m.role !== "student" || !backchannel(m.text)))
        .map(({ role, text, version }) => ({ role, text: active.joined && version === active.version ? question : text, version }));
      const checked = current.checkedConstruction;
      const built = checked?.streamID === streamID && checked.promptVersion === task &&
        current.lineCheck && matchesLine(current.lineCheck, answerWork.points) ? checked.version : undefined;
      const window = !checkVersion && correction === null && !original?.correction && !uncertain && !resumed && !continued && !input.liveAssistance &&
        !illustration && !original?.illustration && !answerWork.strokes.length && !lesson.detour
        ? evidenceWindow(before, input, task, built) : { answers: [], context: [] };
      const evidenceVersions = original ? window.answers.filter(v => original.evidenceVersions?.includes(v)) : window.answers;
      const update = original && correction ? { text: correction, assistedCriterionIDs: assistance,
        interveningTutor: lesson.history.slice(before.length + 1).filter(m => m.role === "tutor")
          .map(m => m.text).slice(-3) } : original?.correction && existing
        ? { ...original.correction, text: correctionToSpeech(input.text) ?? input.text } : null;
      // Natural follow-ups can touch any verified part of this objective.
      // Formal checks still use only their explicitly declared targets.
      // Assess a deliberately offered arrangement against the displayed
      // assignment. No word from an ambiguous exchange is a witness here.
      // A corrected attempt after guidance remains supported practice.
      if (entry && visibleStep) {
        const [seen] = await tx.select({ version: reviews.version }).from(reviews)
          .where(and(bySession(userID, id), eq(reviews.subjectId, subjectID), inArray(reviews.status, ["queued", "running", "complete"]),
            sql`${reviews.input}->>'promptVersion' = ${String(task)} and ${reviews.input}->>'streamID' = ${streamID}
              and ${reviews.input}#>>'{recovery,kind}' = 'entry'
              and ${reviews.input}#>>'{illustration,board,id}' = ${visibleStep.boardID}
              and ${reviews.input}#>>'{illustration,board,progression,index}' = ${String(visibleStep.index)}
              and btrim(${reviews.input}#>>'{illustration,work,activity,fields,0}') = ${entry}`)).limit(1);
        alreadyChecked = !!seen;
      }
      if (proof) {
        const earlier = original?.lastShared ?? current.lastShared;
        if (earlier?.activity?.groups.some(g => g.length > 0) && !matchGroups(current.board.ui, earlier.activity, proof) &&
            prior.some(m => m.role === "tutor" && m.live && m.version > earlier.version &&
              m.text !== current.board.instructions && !backchannel(m.text) &&
              m.text.trim().split(/\s+/u).length >= 4 && !/[?？؟]\s*$/u.test(m.text)) &&
            !assistance.includes(proof.criterionID)) assistance.push(proof.criterionID);
        // A second "Is that right?" is a fresh conversational turn, not
        // another demonstration of the same criterion on this exercise.
        // A revised or withdrawn journal entry never blocks a replacement.
        if (prior.some(m => m.live?.presentedGroups)) {
          const [seen] = await tx.select({ version: reviews.version }).from(reviews)
            .where(and(bySession(userID, id), inArray(reviews.status, ["queued", "running", "complete"]),
              sql`${reviews.input}->>'promptVersion' = ${String(task)}
                and ${reviews.input}#>>'{board,id}' = ${current.board.id}
                and ${reviews.input}#>>'{groupCheck,criterionID}' = ${proof.criterionID}`)).limit(1);
          alreadyChecked = !!seen;
        }
      }
      // On an open-ended activity keep the learner's own explanation
      // if they followed it with a request to check their work.
      const boardOnly = presented && (proof || uncertain ||
        !/\b(?:because|therefore|so that|this means|which means|the reason|weil|deshalb)\b/iu.test(text));
      const grouped = proof && objective.criteria.find(c => c.id === proof.criterionID);
      const groupPractice = grouped && proof.whole && !lesson.settings.sourceIDs.length &&
        preparedQuestion(objective, grouped, lesson.material, [...(lesson.earlierTasks ?? []), current.board.instructions],
          false, lesson.guide?.currentTopic ?? lesson.guide?.startTopic);
      const snapshot: LiveAssessmentInput = boardOnly ? {
        objective, history: [], question: current.board.instructions, answer: "", sharedConstruction: true,
        ...(groupPractice && { groupPractice }), lessonLanguage: reviewLanguage(lesson),
        ...(proof && { groupCheck: proof }), assignedCriterionIDs: current.targetCriterionIDs,
        targetCriterionIDs: current.targetCriterionIDs ?? [], assistedCriterionIDs: assistance, directHelp: assistance,
        boardEvidenceCriterionIDs: current.boardEvidenceCriterionIDs ?? [], constructionCriterionIDs: current.constructionCriterionIDs ?? [],
        board: current.board, work: answerWork, lastShared: original?.lastShared ?? current.lastShared, caseKind: "practice",
      } : {
        lessonLanguage: original?.lessonLanguage ?? reviewLanguage({ objective, history: prior, question,
          answer: update?.text ?? text }),
        objective, question: entry && illustration ? illustration.board.instructions : question, history,
        openingExplanation: original ? original.openingExplanation : openingExplanation(lesson),
        earlierIdeas: original ? original.earlierIdeas : lesson.guide?.earlierIdeas,
        ...(original ? original.illustration && { illustration: original.illustration } : illustration && { illustration }),
        ...(presented && !current.groupCheck && { presentedActivity: true }),
        directHelp: original?.directHelp ?? assistance.filter(id => checkVersion || resumed?.hint || input.liveAssistance || entry ||
          input.origin === "typed" ||
          !next.current.support?.[id]?.length || next.current.support[id]!.some(kind => kind !== "clue")),
        answer: update && original ? original.answer : correction ?? prefix?.answer ?? text,
        ...(sharedInk && { graphInk: sharedInk }),
        ...(entry ? { recovery: { kind: "entry" as const } }
          : prefix ? { recovery: { kind: "prefix" as const, remainder: prefix.remainder } }
          : resumed ? { recovery: { kind: "resumed" as const } }
          : input.confirmationOverlap && !uncertain && !continued && !update && input.origin === "speech"
            ? { recovery: { kind: "confirmation" as const } }
          : continued ? { recovery: { kind: "continuation" as const } } : {}),
        ...(update ? { correction: update } : {}),
        assistedCriterionIDs: original?.assistedCriterionIDs ?? assistance,
        assignedCriterionIDs: original?.assignedCriterionIDs ?? current.targetCriterionIDs,
        targetCriterionIDs: objective.criteria.map(c => c.id),
        constructionCriterionIDs: current.constructionCriterionIDs ?? [],
        boardEvidenceCriterionIDs: current.boardEvidenceCriterionIDs ?? [], board: current.board, work: answerWork,
        lastShared: original?.lastShared ?? current.lastShared, caseKind: current.caseKind, timingUncertain: uncertain && !prefix,
      };
      queued = !alreadyChecked && lesson.selection.funding === "chatgpt" && !!lesson.selection.connectionID && shouldAssessLiveAnswer(snapshot);
      if (queued) {
        const recoveryContext = resumed ? before.slice(before.findLastIndex(m => m.version === active.version) + 1)
          .map(m => m.version) : [];
        const intervening = update && correction ? lesson.history.slice(before.length + 1)
          .filter(m => m.role === "tutor" && m.live).slice(-3).map(m => m.version) : [];
        const sameAnswer = boardOnly || checkVersion || joined ? [] :
          original?.answerVersions ?? answerVersions(before, streamID, task);
        await tx.insert(reviews).values({ turnId, userId: userID, subjectId: subjectID, sessionId: id,
          version, status: "queued", input: jsonObject({ ...snapshot, episodeID: current.episodeID,
            answerVersions: sameAnswer,
            questionID: boardOnly ? String(task) : questionID, streamID, evidenceVersions: boardOnly ? [] : evidenceVersions,
            ...(!boardOnly && lesson.guide?.discussedSteps?.length && !snapshot.recovery && !input.liveAssistance && !lesson.detour &&
              !lesson.suspended && !input.visual && !update &&
              !current.work.strokes.length && { checkConnections: true }),
            contextVersions: boardOnly ? [] : [...new Set([...contextVersions, ...intervening, ...recoveryContext, ...window.context])],
            promptVersion: task, supportByCriterion: original?.supportByCriterion ?? next.current.support ?? {} }) });
        await tx.execute(sql`select pg_notify('knowledge_tutor_review', '')`);
      }
      if (!snapshot.illustration && (current.board.kind !== "activity" || presented) &&
          (alreadyChecked || queued && (!replaces || boardOnly))) {
        next.current.lastShared = boardSnapshot(current.board, answerWork, version);
      }
    }
    await tx.update(tutorSessions).set({ version, state: jsonObject(next), updatedAt: new Date() }).where(sessionKey(userID, id));
    const transfer = !student && !stale && guidedTurn(next, version)?.spoken;
    const ready = request && input.requestGraph && !input.requestPrevious && !input.illustration &&
      (!uncertain || visualOnly) && !live.visualOutcome && !transfer && !next.spokenBoundary &&
      lesson.selection.funding === "chatgpt" && lesson.selection.connectionID
      ? prepareIllustration(vault, row, next, { ...input, expectedVersion: version, curveControls: true }) : undefined;
    await diagnostics.record(tx, row, version, current.board.id, [
      { kind: "decision", text: (student ? "Learner" : "Tutor") + " contribution saved" +
          (interruption ? " · withdrew uncommitted move" + (interruption === "clarify" ? ", ambiguous display" : "") : "") +
          (acknowledgments?.length ? " · preserved brief learner acknowledgment within Tutor speech" : "") +
          (student && active.joined && !uncertain ? " · recovered split question across acknowledgment" : "") +
          (changedMeaning ? " · continuation changed meaning" : continued ? " · joined explanation across reconnect" : "") +
          (replaces ? " · corrected" : "") + (queued && presented
            ? (proof ? " · checking presented groups locally" : " · assessing presented activity") +
              (uncertain ? " · speech excluded" : "") :
            alreadyChecked ? (entry ? " · field already checked on this step" : " · presented groups already checked on this exercise") :
            queued && entry ? " · assessing submitted field on visible step" :
            queued && prefix ? " · assessing complete sentences before overlap" :
            queued && resumed ? " · assessing clear answer after interruption" :
            queued && input.confirmationOverlap ? " · assessing reasoning before a brief confirmation" :
            queued ? " · assessment pending for question " + questionID :
            supportOnly ? " · request for support, staying on this task" :
            visualExpired ? " · expired visual, unassessed" :
            held ? " · held for verified transition" :
            crossing ? " · next task not confirmed, unassessed" :
            unfinished ? " · unfinished at disconnect, saved for continuation" :
            fragment ? " · unfinished request or trailing words, no separate assessment" :
            transfer ? (transfer.unanswered ? " · verified follow-up after an unanswered task, no credit" :
              " · verified follow-up heard, awaiting handoff") :
            next.spokenBoundary?.streamID === streamID && next.spokenBoundary.promptVersion === task
              ? " · pending topic change, assessment on hold" :
            cleanTail ? " · clear final sentence after overlap" :
            uncertain && input.uncertain ? " · overlapping or ambiguous audio, unassessed" :
            uncertain && active.uncertain ? " · earlier question uncertain, unassessed" :
            uncertain ? " · timing or task context uncertain, unassessed" : "") +
          (message.live?.checkpoint ? " · held move for " + message.live.checkpoint.kind +
            " after answer " + message.live.checkpoint.answer : "") +
          (ready ? " · included prepared visual" : "") +
          (visualOnly ? " · display request only" : "") +
          (sharedInk ? existing ? " · kept the original ink readings" : illustration ? " · received supporting graph readings" : " · measured shared graph ink" : "") +
          (next.spokenBoundary?.transitionID ? " · move " + next.spokenBoundary.transitionID.slice(0, 10) : "") },
    ]);
    return { sessionID: id, version, ...(ready && { visualReference: ready }),
      ...(interruption === "clarify" && { clarifyVisual: true }) };
  });
}
