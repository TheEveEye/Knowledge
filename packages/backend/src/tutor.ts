import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { JSONObject, LearningObjective, ObjectiveActivity } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { TutorVoiceOptions } from "./tutor-voice-options.js";
import { DomainError, expected, hash, jsonArray, jsonObject, learningCommand, mutation, ownedSubject,
  requireValue, stringValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { aiConnections, entities, objectiveGroups, tutorLiveReviews, tutorSessions, tutorTurns } from "./schema.js";
import { describeWork, graphAtFirstQuestion, problemGraph, validateWork } from "./tutor-board.js";
import { matchesLine, presentedBoard, plotLabels } from "./tutor-plot.js";
import { topicStep, tutorCatalog } from "./tutor-catalog.js";
import { correctionToSpeech, tutorCue } from "./tutor-conversation.js";
import { TutorDiagnostics, diagnosticStatus, newCapture } from "./tutor-diagnostics.js";
import { diagnosticAudioReview, TutorRecordings } from "./tutor-recordings.js";
import type { RecordingHandshake } from "./tutor-recording-capture.js";
import { BriefTrace, exerciseEntry, type OpeningTrace } from "./tutor-diagnostic-trace.js";
import { advanceLesson, advancePreparedBoard, reaffirmQuestion, beforeLastVoice, checkTurn, newLesson, nextPreparedCase,
  problemOpening, restrictedVoice, retainSpokenHelp, supportBefore, taskSample, type TutorLesson, type TutorSettings,
  type TutorStart, type TutorTurn, type tutorCatalogSchema } from "./tutor-lesson.js";
import { attempts, gapsFor, goalSummaries, lessonProgress, liveApplications, liveFragments, liveNote, liveNotes, objectiveState, planGoals, teachingEvidence, tutorMapActivity } from "./tutor-progress.js";
import { reviewPractice } from "./tutor-practice.js";
import { voiceRecap } from "./tutor-voice-recap.js";
import { difficultyGuidance, learningDifficulties } from "./tutor-difficulty.js";
import { teach, type TutorContext, type TutorReply } from "./tutor-teaching.js";
import { offerFirstCase, practiceExample, topicOpening } from "./tutor-opening.js";
import { exampleAfterHelp, requestsExample, textExample, textHelp } from "./tutor-resource-selection.js";
import { prepareMathActivity } from "./tutor-math-visual.js";
import { liveAdjustment, liveBrief, liveCoverage, livePlan, openingReference } from "./tutor-live-brief.js";
import * as c21 from "./tutor-live-c21-brief.js";
import { lessonNotes, openingNotes, pinLivePurpose } from "./tutor-live-notes.js";
import { courseIntroduction, coursePlan, plannedTopic, selectPreparation, teachingBrief } from "./tutor-planning.js";
import { preparedVisit, queuePlanning } from "./tutor-planning-worker.js";
import { pinResources, recentExercises, resourceMode } from "./tutor-resources.js";
import { additionUnavailable, lessonReadings, lessonSources, quotationAccess, readingResolver, resolveLessonSources,
  resolveReading, reviewPassage } from "./lesson-sources.js";
import { recentReadingFields, visibleReadingTitle } from "./recent-readings.js";
import { checkedReadingPin, discussReading, offerReadingCase, readingGoal, readingOpening, startReading } from "./source-lesson.js";
import { tracesLesson, uses022Teaching, usesLiveTeacher, voiceProtocol } from "./tutor-version.js";
import { voiceDisplay } from "./tutor-live-question.js";
import { notebookPage } from "./tutor-notebook.js";
import { sketchFigures } from "./tutor-sketch-figures.js";
import { reviewIssues } from "./tutor-live-recovery.js";
import { earlierFeedback, spokenTaskVersion } from "./tutor-live-support.js";
import { closingLine } from "./tutor-closing.js";
import { liveGoalMove, boundedHistory, captureLive, captureSharedGraph, liveContext, liveProgress, liveReceipt, reviewHistory, retireVisualRequests, reviseLive, verifyReceipt, withdrawApplication, withdrawLiveReview, withdrawPart,
  type LiveEvent, type reviseLiveSchema } from "./tutor-live-history.js";
import { localizedRecognition, reviewLanguage } from "./tutor-language.js";
import { guidedBridge, guidedPath, nextGuidedTopic, startGuidedTopic } from "./tutor-topic-guide.js";
import { dialogueProgress } from "./tutor-dialogue.js";
import { guidedSessionSummary, recentGuidedLesson } from "./tutor-topic-summary.js";
import { currentFindings } from "./tutor-proficiency.js";
import { canResolveTransition, guidedTurn, liveRepair, reservedStep } from "./tutor-guided-handoff.js";
import { availableInvitation, planInvitation } from "./tutor-course-invitation.js";
import { linkHeldAnswers } from "./tutor-transition-review.js";
import { selectionSchema } from "./structured.js";
import { readTutorMaterial, type TutorMaterial } from "./tutor-material.js";
import { tutorSelection } from "./tutor-model.js";
import { controlText, demonstratedCriterionIDs, finalExchange, sessionArc, sessionOutcome, settledCriterionIDs, teachingPhase } from "./tutor-session-arc.js";
import { askAdviser, currentAdvice, offersAdvice, type AdviserRequest } from "./tutor-live-adviser.js";
import { teachingNeed } from "./tutor-live-focus.js";
import { graphInk } from "./tutor-graph-ink.js";
import { resumeRequest, sessionIntent } from "./tutor-session-intent.js";
import { finalConnection } from "./tutor-connections.js";
import { designIllustration, illustrationAnchor, readIllustration, sealIllustration, type IllustrationRequest } from "./tutor-illustration.js";
import { overviewNotes, requestsOverview } from "./tutor-overview.js";
import { canShowStep, preparedTextStep } from "./tutor-progressive.js";

type CatalogQuery = z.output<typeof tutorCatalogSchema>;
type TopicChange = { operationID: string; expectedVersion: number; boardID: string; objectiveID: string; objectiveVersion: string;
  diagnostics: boolean; liveVersion?: number | undefined; guidedSkip?: true | undefined; transitionID?: string | undefined;
  resolveTransition?: "current" | "next" | undefined };
type Row = typeof tutorSessions.$inferSelect;
type Receipt = { sessionID: string; version: number; proposal?: string; tutorPlanExpiresAt?: string };
type VoicePlan = { expires: number; reply: TutorReply | null; firstGoalHash?: string };
const sessionWhere = (userID: string, id: string) => and(eq(tutorSessions.userId, userID), eq(tutorSessions.id, id));
const stale = () => new DomainError("TUTOR_STALE", "The material for this goal changed. Start a new session to use the current notes.", 409);
const readOnly = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const liveChannelID = 4;

function diagnosticBoard(board: TutorLesson["current"]["board"], adapted = false) {
  const label = (index: number) => board.items[index]?.label ?? board.points[index]?.label ?? String(index + 1);
  return [
    board.title + " · " + board.kind, board.instructions,
    ...(board.ui ? [
      (adapted ? "Adapted verified exercise" : "Authored activity") + " · " + board.ui.layout + " · " + board.ui.links + " links",
      board.ui.pieces.map(p => p.label + " × " + p.count).join(", "),
      board.ui.workspace ? board.ui.workspace.fields.map(f => f.label + " (" + f.kind + ")").join(", ")
        : board.ui.groups.length + " groups · " + board.ui.fields.length + " fields",
    ] : []),
    ...(board.plot ? [...plotLabels(board.plot), ...board.plot.annotations.map(a => a.text + " (" + a.x + ", " + a.y + ")"),
      "Point motion " + board.plot.motion.join(", ")] : []),
    ...board.items.map(item => [item.label, item.detail].filter(Boolean).join(" — ")),
    ...board.points.map(p => p.label + " (" + p.x + ", " + p.y + ")" + (p.movable ? " · movable" : "")),
    ...board.edges.map(e => label(e.from) + " → " + label(e.to)),
    board.columns.join(" | "), ...board.rows.map(row => row.join(" | ")),
  ].filter(Boolean).join("\n");
}

function storedLesson(row: Row): TutorLesson {
  const lesson = row.state as unknown as TutorLesson;
  if (lesson.objective.id !== row.objectiveId || lesson.objective.version !== row.objectiveVersion) throw stale();
  return { ...lesson, selection: tutorSelection(lesson.selection) };
}

function available(row: Row, version: number, reviewing = false) {
  expected(row.version, version);
  if (row.finished && !reviewing) throw new DomainError("TUTOR_FINISHED", "This session is finished. You can still view your work.", 409);
}

function readingClosed(row: Row, lesson: TutorLesson) {
  // Spoken sign-off precedes the finish mutation. A direct reading is
  // always a single ungraded goal, with no pending assessments.
  return row.finished || lesson.current.wrapped || (lesson.lastLiveVersion === row.version &&
    sessionArc(lesson, [], { version:row.version, finished:false, outdated:false, finalGoal:true }).closeVersion === row.version);
}

// A teacher inventing the first example needs the verified skill notes
// before speaking if no complete reading can accompany the greeting.
function canDeferOpening(lesson: TutorLesson) {
  return !offerFirstCase(lesson) || !!lesson.sourcePin?.items.length;
}

export async function checkObjective(db: Database | Transaction, userID: string, subjectID: string, lesson: TutorLesson) {
  const { topicID, conceptID, sourceIDs } = lesson.settings;
  const goal = lesson.objective;
  try {
    if (lesson.settings.reading || goal.reading) {
      const reading = lesson.settings.reading;
      const check = async (tx: Transaction) => {
        if (!reading || sourceIDs.length || !lesson.sourcePin || topicID || conceptID) throw stale();
        const subject = await ownedSubject(tx, userID, subjectID);
        lesson.sourcePin = await checkedReadingPin(readingResolver(tx, userID, subjectID), subject.revisionId,
          reading, goal, lesson.sourcePin);
        return { revisionID: subject.revisionId, lesson };
      };
      return await ("rollback" in db ? check(db) : db.transaction(check, readOnly));
    }
    const data = await tutorCatalog(db, userID, subjectID, { topicID, conceptID, sourceIDs, query: "", objectiveID: goal.id }, "selected");
    // The curriculum version intentionally does not change for added or
    // removed quotations. Check the actual proofs sent for this lesson too.
    if (!data.objectives[0] || hash(data.objectives[0]) !== hash(goal)) throw stale();
    return { revisionID: data.revisionID, lesson };
  } catch (error) {
    if (error instanceof DomainError && error.code === "NOT_FOUND") throw stale();
    throw error;
  }
}

function strategy(settings: TutorSettings, objectives: LearningObjective[], preparation?: TutorLesson["preparation"]) {
  const { mode, question, feedback, practice, scope, sourceIDs, gapCriterionID } = settings;
  const gap = objectives[0]?.criteria.find(c => c.id === gapCriterionID)?.meaning ?? null;
  return { mode, question, feedback, practice, scope, objectives, restricted: sourceIDs.length > 0, gap, gapCriterionID,
    ...(plannedTopic(settings) && { courseVisit: {
      ...(settings.voiceVersion && { voiceVersion:settings.voiceVersion }),
      ...(preparation && { returnCase:preparation.returnCase, reviewed:preparation.reviewed }),
    } }),
    activityControls: settings.activityControls === true, workspaceControls: settings.workspaceControls === true };
}

export class TutorService {
  readonly diagnostics: TutorDiagnostics;
  readonly recordings: TutorRecordings;
  constructor(private readonly db: Database, private readonly ai: AIService) {
    this.diagnostics = new TutorDiagnostics(db, ai.vault);
    this.recordings = new TutorRecordings(db, ai);
  }

  private async session(userID: string, id: string, db: Database | Transaction = this.db): Promise<Row> {
    return requireValue((await db.select().from(tutorSessions).where(sessionWhere(userID, id)))[0],
      "This Tutor session is unavailable.");
  }

  // Admission and a rejected response can each take long enough for an
  // edit on another device. Check again at dispatch without holding locks
  // across a provider request. A visual can survive intervening speech.
  private readingCheck(row: Row, lesson: TutorLesson, visual?: (saved: Row) => TutorLesson) {
    const { userId, subjectId, id, version } = row;
    return () => this.db.transaction(async tx => {
      const saved = await this.session(userId,id,tx);
      if (!visual) available(saved,version);
      const current = visual ? visual(saved) : storedLesson(saved);
      if (saved.subjectId !== subjectId || !current.settings.reading || !lesson.sourcePin ||
          current.sourcePin?.proof !== lesson.sourcePin.proof) throw stale();
      await checkObjective(tx,userId,subjectId,current);
    },readOnly);
  }

  async readings(userID: string, id: string, options: {choices?: "1" | undefined; preview?: string | undefined} = {}) {
    return this.db.transaction(async tx => {
      const row = await this.session(userID,id,tx);
      const lesson = storedLesson(row);
      const { objective, settings, sourcePin } = lesson;
      if (!settings.reading || !sourcePin || settings.sourceIDs.length || settings.topicID || settings.conceptID ||
          settings.reading.id !== objective.reading?.id || settings.reading.version !== objective.reading.version) throw stale();
      await ownedSubject(tx,userID,row.subjectId);
      const closed = readingClosed(row,lesson);
      if (closed && options.preview) throw additionUnavailable();
      const book = await lessonReadings(tx,userID,row.subjectId,objective,sourcePin,closed ? {} : options);
      if (closed && options.choices) return { version:row.version, readingVersion:objective.version, ...book, choices:[] };
      return { version: row.version, readingVersion: objective.version, ...book };
    },readOnly);
  }

  private async shortlist(tx: Transaction, userID: string, subjectID: string, input: CatalogQuery, mode: "catalog" | "start",
    following?: TutorLesson) {
    const history = input.reading ? [] : await attempts(tx, userID, { subjectID, sourceIDs: input.sourceIDs });
    const recent = await tx.select({
      objectiveID: tutorSessions.objectiveId, objectiveVersion: tutorSessions.objectiveVersion,
      id: tutorSessions.id, title: sql<string>`CASE WHEN ${tutorSessions.state} ? 'pendingGoal'
        THEN 'Your problem' ELSE coalesce(${tutorSessions.state}#>>'{guide,title}', ${tutorSessions.state}->'objective'->>'title') END`,
      ...recentReadingFields,
      restricted: sql<boolean>`jsonb_array_length(${tutorSessions.state}->'settings'->'sourceIDs') > 0`,
      voiceVersion: sql<string | null>`case when ${tutorSessions.state} ? 'lastLiveVersion' or ${tutorSessions.state} ? 'spokenOpening'
        then ${tutorSessions.state}#>>'{settings,voiceVersion}' end`,
      updatedAt: tutorSessions.updatedAt, finished: tutorSessions.finished,
      hasAudioReview: sql<boolean>`exists (select 1 from knowledge.tutor_recordings r
        where r.user_id = ${userID} and r.subject_id = ${subjectID} and r.latest_id = ${tutorSessions}.id and r.expires_at > now())`,
    }).from(tutorSessions).where(and(eq(tutorSessions.userId, userID), eq(tutorSessions.subjectId, subjectID), recentGuidedLesson,
      // Keep untouched blank Problem sessions from displacing lessons in Recent.
      sql`not (${tutorSessions.state} ? 'pendingGoal' and ${tutorSessions.version} = 1
        and ${tutorSessions.diagnosticCaptureId} is null and ${tutorSessions.state}->'current'->'board'->>'kind' = 'prompt'
        and not exists (select 1 from knowledge.tutor_recordings r where r.session_id = ${tutorSessions}.id and r.expires_at > now()))`,
      input.reading ? sql`${tutorSessions.state}#>'{settings,reading}' = ${JSON.stringify(input.reading)}::jsonb` : undefined,
      input.conceptID ? sql`(${tutorSessions.state}->'objective'->'conceptIDs' ? ${input.conceptID} or
        ${tutorSessions.state}#>'{guide,visitedConceptIDs}' ? ${input.conceptID})` : undefined,
      input.topicID ? sql`(${tutorSessions.state}->'settings'->>'topicID' = ${input.topicID} or
        ${tutorSessions.state}#>'{guide,visitedTopicIDs}' ? ${input.topicID})` : undefined,
      input.sourceIDs.length ? sql`${tutorSessions.state}->'settings'->'sourceIDs' = ${JSON.stringify(input.sourceIDs)}::jsonb` : undefined,
    )).orderBy(desc(tutorSessions.updatedAt)).limit(12);
    const subject = input.reading || recent.some(r => r.reading) ? await ownedSubject(tx, userID, subjectID) : null;
    const resolve = readingResolver(tx, userID, subjectID);
    const sessions = [];
    for (const row of recent) {
      const { objectiveID, objectiveVersion, reading, readingPin, readingGoal, readingTitle, ...summary } = row;
      if (!reading) {
        sessions.push(summary);
        continue;
      }
      const title = await visibleReadingTitle(resolve, subject!.revisionId, row);
      if (title) sessions.push({ ...summary, title, reading });
    }
    if (input.reading) {
      // The book for a new lesson can differ from a resumable one with
      // an extra passage. Never copy a previous session into this preview.
      const current = input.previewReading || !sessions.length ? await resolve(input.reading,undefined,input.previewReading) : undefined;
      const goal = current?.book && readingGoal(current);
      return { data: { revisionID: subject!.revisionId, objectives: [], pendingConceptIDs: [],
        ...(goal && { readingPreview:{ readingVersion:goal.version,scope:goal.reading,items:current!.book } }) }, history, sessions };
    }
    const data = await tutorCatalog(tx, userID, subjectID, following ? { ...input,
      visited: new Set(following.topicTrail), following: following.objective,
      ...(following.guide?.outline ? { objectiveIDs: new Set(following.guide.outline.map(item => item.id)) } : {}),
      ...(following.guide ? { visitedConcepts: new Set(following.guide.visitedConceptIDs) } : {}) } : input, mode,
      planGoals(history, recent, input.objectiveID));
    return { data, history, sessions };
  }

  async mapActivity(userID: string, subjectID: string) {
    return this.db.transaction(tx => tutorMapActivity(tx, userID, subjectID), readOnly);
  }

  async recordSpeech(userID: string, id: string, input: LiveEvent) {
    const row = await this.session(userID, id);
    const result = await captureLive(this.db, this.ai.vault, this.diagnostics, userID, id, row.subjectId, input);
    // A replayed mutation receipt may include an earlier sealed drawing.
    // Recheck the reading before decoding or restoring it for this peer.
    if (result.visualReference || input.requestPrevious) {
      const lesson = storedLesson(row);
      if (lesson.settings.reading) await checkObjective(this.db, userID, row.subjectId, lesson);
    }
    if (result.clarifyVisual) {
      // Only public topic labels travel in this question. The prepared
      // exercise, its givens and any answer key stay private.
      const lesson = storedLesson(row), label = lesson.guide?.currentTopic ?? lesson.guide?.startTopic;
      const topic = reservedStep(lesson)?.topic;
      const name = label && topic && label !== topic && label.length < 65 && topic.length < 65;
      const question = {
        en: name ? `Do you mean the current problem on ${label}, or the next one on ${topic}?`
          : "Do you mean the current problem or the next one?",
        de: "Meinst du die aktuelle Aufgabe oder die nächste?",
        es: "¿Te refieres al ejercicio actual o al siguiente?",
        fr: "Tu parles de l’exercice en cours ou du suivant ?",
        it: "Intendi l’esercizio attuale o il prossimo?",
        pt: "Você quer ver o exercício atual ou o próximo?",
      }[reviewLanguage(lesson) ?? "en"];
      return { sessionID: id, version: result.version, visualQuestion: question };
    }
    // Reopen the exact earlier workspace as a reference. The current task
    // keeps its own draft, answers and assessment targets. Only the server
    // can choose the previous session. Never regenerate it from speech.
    if (input.requestPrevious && !input.visual && !input.uncertain && input.origin !== "handoff" &&
        result.version === input.expectedVersion + 1 && (row.version === input.expectedVersion || row.version === result.version)) {
      try {
        // Capture may have retired an announcement. Bind restore to the
        // committed request, never to the pre-capture copy or a later turn.
        const saved = row.version === result.version ? row : await this.session(userID, id);
        if (saved.version !== result.version) return result;
        const lesson = storedLesson(saved);
        const request = lesson.history.at(-1)?.live;
        if (!request?.requestedVisual || request.phraseID !== input.phraseID || request.revision !== input.revision ||
            request.streamID !== input.streamID || request.visualOutcome || request.blocked || request.withdrawn) return result;
        if (lesson.current.board.id !== input.boardID || spokenTaskVersion(lesson) !== input.promptVersion ||
            lesson.settings.sourceIDs.length || lesson.suspended || lesson.detour || lesson.suggestion ||
            lesson.current.wrapped || lesson.spokenBoundary || "pendingGoal" in lesson) return result;
        let prior = lesson.current.previous;
        if ((!prior || prior.board.kind === "prompt") && lesson.previousBoardSessionID && lesson.liveRoot) {
          const previous = await this.session(userID, lesson.previousBoardSessionID);
          const earlier = storedLesson(previous);
          if (!previous.finished || previous.subjectId !== row.subjectId || earlier.settings.sourceIDs.length ||
              (earlier.liveRoot ?? previous.id) !== lesson.liveRoot) return result;
          await checkObjective(this.db, userID, row.subjectId, earlier);
          prior = earlier.current;
        }
        if (!prior || prior.board.kind === "prompt" || prior.board.id === input.boardID) return result;
        const { board, work } = prior;
        validateWork(board, work);
        const reference = sealIllustration(this.ai.vault, saved, lesson, input.streamID, {
          board, work: { ...work, strokes: [] }, restoredAt: result.version,
        });
        return { ...result, readyVisual: { sessionID: id, version: result.version, streamID: input.streamID,
          boardID: input.boardID, promptVersion: input.promptVersion, phraseID: input.phraseID, revision: input.revision,
          reference, board: presentedBoard(board), work, restored: true } };
      } catch {
        // The caption is already saved. An expired or invalid reference
        // cannot undo it or cause a second inference request.
        return result;
      }
    }
    if (!result.visualReference) return result;
    const { visualReference: reference, ...receipt } = result;
    try {
      const { board, work } = readIllustration(this.ai.vault, row, storedLesson(row), input.streamID, reference);
      return { ...receipt, readyVisual: { ...receipt, streamID: input.streamID, boardID: input.boardID,
        promptVersion: input.promptVersion, phraseID: input.phraseID, revision: input.revision,
        reference, board: presentedBoard(board), work } };
    } catch { return receipt; }
  }

  // One short-lived request per session. A late or unavailable adviser
  // cannot block a journal write, spend API funds or change lesson state.
  private readonly advising = new Set<string>();
  async advise(userID: string, id: string, input: AdviserRequest, signal: AbortSignal) {
    const row = await this.session(userID, id);
    const lesson = storedLesson(row);
    verifyReceipt(this.ai.vault, row, lesson, input.receiptToken);
    if (row.finished || !currentAdvice(lesson, input) || this.advising.has(id)) return { note: null };
    this.advising.add(id);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const recheck = async () => {
      const saved = await this.session(userID, id);
      const current = storedLesson(saved);
      if (saved.finished || current.selection.connectionID !== lesson.selection.connectionID ||
          !currentAdvice(current, input)) throw stale();
      await checkObjective(this.db, userID, saved.subjectId, current);
      deadline.throwIfAborted();
    };
    try {
      const note = await askAdviser(this.ai, userID, lesson, input, deadline, recheck);
      if (note) await recheck();
      return { note };
    } finally { this.advising.delete(id); }
  }

  private visualDispatch(row: Row, lesson: TutorLesson, check: (saved: Row) => TutorLesson) {
    if (lesson.settings.reading) return this.readingCheck(row, lesson, check);
    // The initial request already checked the anchor. Before spending a
    // repair, allow intervening speech only while the same drawing applies.
    let first = true;
    return async () => {
      if (!first) check(await this.session(row.userId, row.id));
      first = false;
    };
  }

  // An illustration is a reversible teaching aid. Reserve the operation
  // once and keep its sealed result for retries, but never advance the
  // lesson, block the journal, or create a synthetic learner turn.
  async illustrate(userID: string, id: string, input: IllustrationRequest, signal: AbortSignal) {
    const row = await this.session(userID, id);
    const { subjectId: subjectID } = row;
    const check = (saved: Row) => {
      if (saved.finished) throw new DomainError("TUTOR_FINISHED", "The session is finished.", 409);
      const lesson = storedLesson(saved);
      verifyReceipt(this.ai.vault, saved, lesson, input.receiptToken);
      illustrationAnchor(lesson, input);
      return lesson;
    };
    const lesson = check(row);
    await checkObjective(this.db, userID, subjectID, lesson);
    // Never seal image bytes into a client receipt or include them in the
    // assessment history. Re-resolve the pinned, visibility-filtered crop
    // on a retry and bind it to the same digest as the document.
    let crop: Promise<Buffer | undefined> | undefined;
    const loadCrop = (active: AbortSignal) => crop ??= lesson.sourcePin && !lesson.suspended && !lesson.detour
      ? lessonSources(this.db, userID, subjectID, lesson.objective, lesson.settings.sourceIDs, active,
        lesson.sourcePin, lesson.current.targetCriterionIDs).then(s => s.image)
      : Promise.resolve(undefined);
    const receipt = await this.run(userID, subjectID, input.operationID, { resource: "tutorIllustration", subjectID, id, input },
      signal, async active => {
        const notes = requestsOverview(lesson, illustrationAnchor(lesson, input)) && lesson.selection.funding === "chatgpt" &&
          lesson.selection.connectionID ? await this.db.transaction(tx => overviewNotes(tx, row, lesson), readOnly) : undefined;
        const { sheet, origin } = await designIllustration(this.ai, row, lesson, input, active, notes,
          () => this.db.transaction(tx => sketchFigures(tx, row, lesson), readOnly), () => loadCrop(active),
          this.visualDispatch(row, lesson, check));
        const proposal = sealIllustration(this.ai.vault, row, lesson, input.streamID, sheet);
        return async tx => {
          const saved = await this.session(userID, id, tx);
          const current = check(saved);
          // A spoken variation can change the notebook without changing
          // the prepared board while a drawing is being generated.
          if (sheet.board.sketch) readIllustration(this.ai.vault, saved, current, input.streamID, proposal);
          await checkObjective(tx, userID, subjectID, current);
          active.throwIfAborted();
          // Preparing a visual does not prove that the phone displayed
          // it. Correlate with the device's separate visibility receipt.
          const { ui, kind, progression } = sheet.board;
          await this.diagnostics.record(tx, saved, input.expectedVersion, sheet.board.id, [
            { kind: "decision", text: origin + " ready · " + kind + " · " + sheet.board.id.slice(0, 8) +
              (progression ? " · step " + progression.index + "/" + progression.count :
                ui ? " · " + ui.layout + " · " + ui.groups.length + " groups · " + ui.fields.length + " fields" : "") },
          ]);
          return { sessionID: id, version: input.expectedVersion, proposal };
        };
      });
    const reference = stringValue(receipt.proposal);
    const { board, work } = readIllustration(this.ai.vault, row, lesson, input.streamID, reference);
    const scene = board.sketch?.scene;
    const referenceImage = scene?.shapes.some(s => s.kind === "reference") ? (await loadCrop(signal))?.toString("base64") : undefined;
    if (scene?.shapes.some(s => s.kind === "reference") && (!referenceImage || hash(referenceImage) !== scene.sourceHash)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The course figure is unavailable.", 409);
    }
    const display = referenceImage ? { ...board, sketch: { ...board.sketch!, referenceImage } } : board;
    return { sessionID: id, version: input.expectedVersion, streamID: input.streamID, boardID: input.boardID,
      promptVersion: input.promptVersion, phraseID: input.phraseID, revision: input.revision,
      reference, board: presentedBoard(display), work };
  }

  async correctSpeech(userID: string, id: string, input: z.output<typeof reviseLiveSchema>) {
    const { subjectId } = await this.session(userID, id);
    return reviseLive(this.db, userID, id, subjectId, input, this.diagnostics);
  }

  async speechProgress(userID: string, id: string) {
    return this.db.transaction(async tx => {
      const row = await this.session(userID, id, tx);
      const lesson = storedLesson(row);
      if (lesson.settings.reading) await checkObjective(tx, userID, row.subjectId, lesson);
      const summary = await guidedSessionSummary(tx, row, lesson);
      return { sessionID: id, version: row.version,
        liveProgress: await liveProgress(tx, row, lesson, summary?.earlier.map(step => step.sessionID)),
        earlierPending: summary?.earlier.reduce((sum, item) => sum + item.pending, 0) ?? 0 };
    }, readOnly);
  }

  // Only an explicit confirmation on a finished lesson can retry speech.
  // A new connection can recover a depleted plan without changing the
  // account that owns the lesson, its transcript, or any completed review.
  async retrySpeech(userID: string, id: string, input: {
    operationID: string; expectedVersion: number; connectionID: string; token: string;
  }) {
    const { subjectId: subjectID } = await this.session(userID, id);
    return mutation(this.db, userID, input.operationID, { resource: "retryTutorSpeech", subjectID, id, input }, async tx => {
      await ownedSubject(tx, userID, subjectID, true);
      const row = requireValue((await tx.select().from(tutorSessions).where(sessionWhere(userID, id)).for("update"))[0]);
      expected(row.version, input.expectedVersion);
      const lesson = storedLesson(row);
      if (!row.finished || lesson.settings.sourceIDs.length || "pendingGoal" in lesson) throw stale();
      const [connection] = await tx.select({ id: aiConnections.id }).from(aiConnections)
        .where(and(eq(aiConnections.userId, userID), eq(aiConnections.id, input.connectionID),
          eq(aiConnections.provider, "chatgpt"), eq(aiConnections.status, "active"))).for("share");
      if (!connection) throw new DomainError("AI_DISCONNECTED", "Choose an active ChatGPT connection to retry.", 409);
      await checkObjective(tx, userID, subjectID, lesson);
      const summary = await guidedSessionSummary(tx, row, lesson);
      const earlier = summary?.earlier.map(s => s.sessionID) ?? [];
      const batch = await reviewIssues(tx, row, earlier);
      const changed = () => new DomainError("VERSION_CONFLICT", "The assessment results changed. Reload this review.", 409);
      if (!batch.retry || batch.retry.token !== input.token) throw changed();
      const updated = await tx.update(tutorLiveReviews).set({ status: "queued", attempts: 0, leaseId: null,
        leaseExpiresAt: null, updatedAt: new Date(), result: { retryConnectionID: connection.id } })
        .where(and(eq(tutorLiveReviews.userId, userID), eq(tutorLiveReviews.subjectId, subjectID),
          inArray(tutorLiveReviews.sessionId, [id, ...earlier]), eq(tutorLiveReviews.status, "unresolved"),
          inArray(tutorLiveReviews.turnId, batch.turnIDs))).returning({ id: tutorLiveReviews.turnId });
      if (updated.length !== batch.retry.count) throw changed();
      await tx.execute(sql`select pg_notify('knowledge_tutor_review', '')`);
      return { sessionID: id, version: row.version, queued: updated.length };
    });
  }

  async catalog(userID: string, subjectID: string, input: CatalogQuery) {
    return this.db.transaction(async tx => {
      const { data, history, sessions } = await this.shortlist(tx, userID, subjectID, input, "catalog");
      // Match the history window of a directly linked session. A busy subject
      // can push an older opportunity outside the subject-wide shortlist.
      const explicit = data.objectives.find(o => o.id === input.objectiveID);
      const reviewed = explicit ? [
        ...await attempts(tx, userID, { subjectID, sourceIDs: input.sourceIDs, objective: explicit }),
        ...history.filter(item => item.objectiveID !== explicit.id),
      ] : history;
      const objectives = data.objectives.slice(0, 24);
      const durable = diagnosticAudioReview(userID);
      return { ...data, objectives, sessions, temporaryAudioReview: !durable, diagnosticAudioReview: durable,
        proficiency: goalSummaries(reviewed, objectives),
        gaps: gapsFor(reviewed, data.objectives, input.objectiveID) };
    }, readOnly);
  }

  // Use one decision about postponed difficulties in the call and on
  // screen. A previously deferred suggestion cannot hide a valid next task
  // from just one side of the same lesson.
  private async activeGaps(tx: Transaction, row: Row, suggestions: ReturnType<typeof gapsFor>) {
    if (!suggestions.length) return [];
    const deferred = sql<string>`${tutorTurns.payload}->>'deferGap'`;
    const postponed = await tx.select({ id: deferred }).from(tutorTurns)
      .where(and(eq(tutorTurns.userId, row.userId), eq(tutorTurns.subjectId, row.subjectId),
        eq(tutorTurns.action, "later"), eq(tutorTurns.objectiveId, row.objectiveId), eq(tutorTurns.objectiveVersion, row.objectiveVersion),
        inArray(deferred, suggestions.map(g => g.evidenceID))));
    return suggestions.filter(gap => !postponed.some(p => p.id === gap.evidenceID));
  }

  async presentation(userID: string, id: string) {
    // Board, evidence and curriculum must describe the same point in time,
    // even while another device submits an answer or revises the material.
    return this.db.transaction(async tx => {
      const row = await this.session(userID, id, tx), lesson = storedLesson(row);
      const { objective, current, history, settings, detour, suggestion } = lesson;
      let outdated = false;
      let checked: Awaited<ReturnType<typeof checkObjective>> | undefined;
      try { checked = await checkObjective(tx, userID, row.subjectId, lesson); }
      catch (error) {
        if (settings.reading || !(error instanceof DomainError) || error.code !== "TUTOR_STALE") throw error;
        outdated = true;
      }
      const scope = { subjectID: row.subjectId, sourceIDs: settings.sourceIDs, objective };
      const language = reviewLanguage({ objective, history });
      // Revision one contains only the start event. No formal check can
      // exist yet. Keep the cross-session history for personalization.
      const own = row.version === 1 || settings.reading ? [] : await attempts(tx, userID, { ...scope, sessionID: id });
      const awaitingProblem = "pendingGoal" in lesson;
      const focusedHistory = outdated || awaitingProblem || settings.reading ? null : await attempts(tx, userID, scope);
      const proficiency = focusedHistory ? objectiveState(focusedHistory, objective) : null;
      const difficulties = focusedHistory ? learningDifficulties(focusedHistory, objective, language) : [];
      const suggestions = focusedHistory ? gapsFor(focusedHistory, [objective], null, language) : [];
      const gaps = await this.activeGaps(tx, row, suggestions);
      const spokenNotes = row.finished && lesson.lastLiveVersion ? await liveNotes(tx, userID, id) : [];
      const recognitions = [...(lesson.recognitions ?? []), ...spokenNotes]
        .map(note => localizedRecognition(note, objective, language)).sort((a,b) => a.version - b.version);
      const naturalVoice = !outdated && !row.finished && !settings.sourceIDs.length;
      // Keep the accepted geometry separate from the latest autosaved
      // coordinates. An edit should enable another check, undo should not.
      const checkedLine = current.checkedConstruction && current.lineCheck &&
        matchesLine(current.lineCheck, current.work.points) ? current.lineCheck : null;
      const checkedPoints = checkedLine ? current.work.points :
        current.board.kind === "graph" && current.instructionActive === false &&
        current.lastShared?.boardID === current.board.id && current.lastShared.version === current.prompt.version &&
        history.some(m => m.role === "tutor" && m.action === "check" && m.version === current.prompt.version)
          ? current.lastShared.points : null;
      const { available: liveAvailable, turn, offer: liveGoal, lastStudent, stopping } =
        await this.liveOffer(tx, row, lesson, naturalVoice);
      const nextGoal = !stopping && !row.finished && !outdated && !gaps.length && current.wrapped
        ? (await this.followingGoal(tx, row, lesson, focusedHistory ?? []))?.offer ?? null : null;
      const restored = settings.voiceVersion === "c21";
      const teacher = usesLiveTeacher(settings.voiceVersion);
      const progress = naturalVoice && !teacher && !awaitingProblem && !settings.reading
        ? dialogueProgress(lesson, proficiency, id, restored ? "c21" : undefined) : undefined;
      // On a guided handoff include one still-valid example. Use the same
      // source, withdrawal and assistance checks as the end-of-lesson recap.
      const entering = naturalVoice && row.version === 1 && !!lesson.liveRoot;
      const guided = await guidedSessionSummary(tx, row, lesson, entering || (row.finished && !outdated));
      const applications = row.finished && guided?.approved?.length && lesson.lastLiveVersion
        ? (await liveApplications(tx, userID, row.subjectId, id)).flatMap(link => {
          const target = guided.approved?.find(g => g.sessionID === link.targetSessionID && hash(g.objective) === link.proof);
          return target ? [{ targetSessionID: target.sessionID, topic: target.topic,
            recognition: link.part ? link.recognition : localizedRecognition(link.recognition, target.objective, language) }] : [];
        }) : [];
      const progressReceipt = await liveProgress(tx, row, lesson, guided?.earlier.map(s => s.sessionID),
        !outdated && !awaitingProblem && !settings.sourceIDs.length);
      // Practice can seed the next lesson. Use the same evidence as a fresh
      // launch, even when the recap below also displays voice assessments.
      const practice = row.finished && !outdated && !awaitingProblem && !settings.reading
        ? await reviewPractice(tx, userID, row.subjectId, id, lesson, own, focusedHistory ?? [],
          guided?.approved, guided?.currentTopic) : null;
      // Later lessons can push this session out of the personalization window.
      const contributions = !focusedHistory ? own : row.finished
        ? await attempts(tx, userID, { ...scope, sessionID: id, voiceReviews: "recap" })
        : focusedHistory.filter(item => item.sessionID === id);
      const currentSkills = new Map(currentFindings(contributions).map(a => [a.criterionID, a]));
      // Keep every original note inspectable. Only present a combined
      // sentence as current when all the claims it describes still stand.
      const reviewNotes = recognitions.map(note => ({ ...note, current: note.criterionIDs.every(skill => {
        const item = currentSkills.get(skill);
        return item?.origin === "conversation" && item.version === note.version && item.result === note.kind;
      }) }));
      const partialObservations = row.finished && !outdated && lesson.lastLiveVersion && contributions.some(a => a.part)
        ? (await liveFragments(tx, userID, id)).flatMap(p => {
          const item = contributions.find(a => a.criterionID === p.criterionID && a.version === p.version && a.part?.covered === p.covered);
          const latest = currentSkills.get(p.criterionID);
          return item ? [{ ...p, current: latest?.result === "developing" && item.episodeID === latest.episodeID }] : [];
        }) : [];
      const arc = sessionArc(lesson, contributions, { version: row.version, finished: row.finished, outdated,
        sessionID: row.id, goals: guided?.goals, pending: progressReceipt?.pending,
        finalGoal: !nextGoal && (!liveGoal || !!lesson.courseInvitation) && !turn, progress, earlier: guided?.recap,
        currentTopic: guided?.currentTopic, next: practice?.suggestion });
      const closing = arc.phase === "closing";
      const display = naturalVoice && !awaitingProblem ? voiceDisplay(lesson) : null;
      const liveQuestionRetired = closing || !!arc.invitingQuestions || !!display?.retired;
      // Only a verified ending for this revision supersedes a pending
      // handoff on the phone. Keep the saved boundary and its evidence
      // intact in case the learner interrupts before playback finishes.
      const confirmedClose = closing && arc.closeVersion === row.version;
      if (practice && guided && practice.sessionID !== id) arc.nextTopic = practice.topic;
      const opening = row.version === 1 && !lesson.liveRoot;
      const trace = naturalVoice && tracesLesson(settings.voiceVersion) && !awaitingProblem && diagnosticStatus(row).enabled ? new BriefTrace() : undefined;
      const plan = !naturalVoice || !checked ? null : teacher || settings.reading
        ? lessonNotes(checked, id, contributions, proficiency, liveGoal, guided?.recap, trace,
          closing || !!arc.invitingQuestions || row.finished || outdated || !!stopping)
        : restored
        ? c21.livePlan(lesson, proficiency, focusedHistory ? difficultyGuidance(focusedHistory, objective) : [],
          liveGoal, opening, progress, arc.phase, trace)
        : livePlan(lesson, proficiency, liveGoal, opening, arc.phase, guided?.recap);
      if (trace && plan && checked) this.diagnostics.observe(row, {
        revisionID: checked.revisionID, lesson, decisions: trace, phase: arc.phase, plan,
      });
      const transcript = boundedHistory(row.finished ? reviewHistory(history) : history, current.prompt.version);
      // This is a read of the saved conversation, separate from observations,
      // the teaching brief, assessment and future practice selection.
      const spoken = row.finished && !outdated && !awaitingProblem && lesson.lastLiveVersion &&
        !arc.summary && !contributions.length && !recognitions.length && !applications.length && !progressReceipt?.pending
        ? await voiceRecap(tx, userID, row.subjectId, id, lesson, transcript,
          practice?.sessionID === id ? practice.criterionID : undefined,
          guided?.approved?.filter(step =>
            guided.goals?.some(g => g.sessionID === step.sessionID && g.kind === "unassessed"))) : undefined;
      // The unassessed fallback can be the marking rubric itself. Preserve
      // the routing IDs without suggesting that text as the next exercise.
      if (spoken && practice?.sessionID === id &&
          objective.criteria.some(c => c.id === practice.criterionID && c.meaning === practice.suggestion)) {
        practice.suggestion = null;
        delete arc.next;
      }
      const goalSource = row.finished && checked && !awaitingProblem && !settings.reading
        ? await reviewPassage(tx,userID,row.subjectId,objective,settings.sourceIDs,lesson.sourcePin) : undefined;
      return { id, version: row.version, subjectID: row.subjectId, finished: row.finished, outdated,
        ...(goalSource && { goalSource }),
        settings: { ...settings, ...voiceProtocol(settings.voiceVersion) },
        ...(settings.reading && !outdated && { readingItems: lesson.sourcePin!.items.map(({ id, version }) => ({ id, version })) }),
        objective: outdated ? { ...objective, criteria: objective.criteria.map(c => ({ ...c, evidence: [] })) } : objective,
        ...(spoken && { voiceRecap: spoken }),
        sessionArc: arc, guidedTopic: guided ? { title: guided.title, steps: guided.steps, earlier: guided.earlier } : null,
        history: transcript.map(({ copiedFrom: _origin, live, ...message }) => ({
          ...message, ...(outdated && { citations: [] }),
          ...(live && { phraseID: live.phraseID, phraseRevision: live.revision,
            ...(live.acknowledgments?.length && { acknowledgments: live.acknowledgments.map(a => a.text) }) }),
        })),
        liveProgress: progressReceipt, naturalVoice, liveGoal: confirmedClose ? null : liveGoal,
        liveQuestionRetired,
        notebookPage: display && !current.wrapped ? notebookPage(lesson, display) : null,
        liveQuestion: liveAvailable && !current.wrapped && !current.board.progression && !liveQuestionRetired && display?.question
          ? { version: display.version, ...display.question } : null,
        liveAdviser: naturalVoice && offersAdvice(lesson),
        liveIllustrations: naturalVoice && !awaitingProblem && !settings.sourceIDs.length &&
          lesson.selection.funding === "chatgpt" && Boolean(lesson.selection.connectionID),
        reuseOpeningPlan: naturalVoice && !awaitingProblem && row.version === 1 && !lesson.liveRoot && !!plan,
        liveFocus: liveAvailable && !closing ? teachingNeed(lesson)?.kind ?? (arc.invitingQuestions ? "questions" : null) : null,
        ...(liveAvailable && !closing && current.groupCheck && current.instructionActive !== false && {
          checksGrouping: true,
          presentedGrouping: lastStudent?.live?.presentedGroups && lastStudent.version === row.version &&
            current.lastShared?.version === row.version && current.work.activity &&
            hash(current.work.activity) === lastStudent.live.presentedGroups ? row.version : null,
        }),
        graphInk: liveAvailable && !closing ? graphInk(current.board, current.work) : undefined,
        liveTaskPending: liveAvailable && !closing && !!turn,
        pendingTransitionID: liveAvailable && !confirmedClose ? turn?.boundary?.transitionID ?? null : null,
        ...(liveAvailable && !closing && canResolveTransition(lesson, turn) && { canResolveTransition: true }),
        liveRepair: liveAvailable && !closing && !turn?.spoken
          ? liveRepair(lesson, row.version, Boolean(liveGoal) && !lesson.courseInvitation) : null,
        liveCoverage: !teacher && !settings.reading && liveAvailable && !closing && !turn?.spoken ? liveCoverage(lesson, contributions, progressReceipt?.attention) : null,
        liveChannelID: naturalVoice ? liveChannelID : null,
        liveBrief: plan ? liveBrief(plan) : null,
        // The combined brief remains readable by previous app versions.
        livePlan: teacher || settings.reading || plan?.transition || plan?.synthesis || plan?.application || plan?.practice ? plan : null,
        liveSignoff: naturalVoice ? closingLine(language) : null,
        liveAdjustment: !naturalVoice || closing || settings.reading || teacher && teachingNeed(lesson)?.kind !== "target" ? null : restored && !teachingNeed(lesson)
          ? c21.liveAdjustment(lesson, row.version, progress, liveGoal, arc.phase)
          : liveAdjustment(lesson, row.version, progress),
        board: { ...presentedBoard(current.board),
          ...(current.board.progression && current.stepResponses && { stepResponses: current.stepResponses }) },
        work: current.work, draft: current.draft, caseKind: current.caseKind, canRestore: Boolean(current.previous),
        awaitingProblem, canCorrectVoice: !row.finished && lesson.voiceRecovery?.version === row.version,
        correctableVoiceVersion: lesson.voiceRecovery?.messageVersion ?? lesson.voiceRecovery?.version ?? null,
        canUndoCorrection: !row.finished && lesson.correctionRecovery?.version === row.version,
        nextPractice: practice, applications, partialObservations,
        nextGoal,
        wrapped: Boolean(current.wrapped), instructionActive: current.instructionActive !== false,
        canShowStep: !row.finished && !outdated && !closing && canShowStep(lesson),
        ...(!row.finished && !outdated && !closing && (settings.reading ? offerReadingCase(lesson) : offerFirstCase(lesson) || exampleAfterHelp(lesson)) &&
          { canTryExample: true }),
        acceptsConstruction: Boolean(current.lineCheck && !current.checkedConstruction && current.instructionActive !== false && !row.finished),
        sharedConstruction: current.checkedConstruction?.version ?? null,
        checkedPoints, constructionQuestion: checkedLine?.followUp ?? null,
        constructionNeedsReasoning: Boolean(checkedLine && current.constructionCriterionIDs?.length ||
          current.groupCheck && !current.groupCheck.whole),
        targetCriterionIDs: current.targetCriterionIDs ?? objective.criteria.map(c => c.id),
        detour, detourReason: lesson.detourOrigin?.reason ?? null, suggestion, recognitions: reviewNotes,
        progress: lessonProgress(own, objective, language), proficiency, difficulties, gaps,
        audioReview: await this.recordings.summary(tx, userID, row.subjectId, lesson.liveRoot ?? row.id),
        diagnostics: diagnosticStatus(row) };
    }, readOnly);
  }

  /** Show the work that led to a judgment, never a draft, diagnostic or an
   * abandoned proposal. A disputed or withdrawn observation loses its link. */
  async example(userID: string, id: string, version: number) {
    return this.db.transaction(async tx => {
      const row = await this.session(userID, id, tx);
      const lesson = storedLesson(row);
      const note = lesson.recognitions?.find(item => item.version === version) ??
        (row.finished && lesson.lastLiveVersion ? await liveNote(tx, userID, id, version) : null);
      const active = note || (row.finished && lesson.lastLiveVersion && ((await liveApplications(tx, userID, row.subjectId, id, version)).length ||
        (await liveFragments(tx, userID, id, version)).length)) ||
        (await attempts(tx, userID, { subjectID: row.subjectId, sessionID: id, sourceIDs: lesson.settings.sourceIDs,
          objective: lesson.objective })).some(a => a.version === version);
      if (!active) throw new DomainError("NOT_FOUND", "This observation is no longer active.", 404);
      const saved = requireValue((await tx.select().from(tutorTurns).where(and(eq(tutorTurns.userId, userID),
        eq(tutorTurns.subjectId, row.subjectId), eq(tutorTurns.sessionId, id), eq(tutorTurns.version, version),
        eq(tutorTurns.objectiveId, row.objectiveId), eq(tutorTurns.objectiveVersion, row.objectiveVersion))))[0]);
      const { payload } = saved;
      const sample = jsonObject(requireValue(payload.sample, "This work is unavailable."));
      const student = jsonArray(payload.messages).map(jsonObject).find(m => m.role === "student");
      const opening = saved.action === "live" && row.finished
        ? reviewHistory(lesson.history).find(m => m.live && m.role === "tutor" && String(m.version) === payload.questionID &&
          m.text.endsWith(" " + stringValue(sample.prompt))) : undefined;
      const board = sample.board as TutorLesson["current"]["board"];
      const field = board.progression && sample.work ? stringValue(sample.entry).trim() : "";
      const response = field || (payload.inputAction === "board" ? describeWork(board, payload.work as TutorLesson["current"]["work"])
        .movedPoints.map(p => board.points[p.index]!.label + " → (" + p.x + ", " + p.y + ")").join(", ")
        : stringValue(student?.text));
      return { sessionID: id, version, observedAt: saved.createdAt.toISOString(), board: presentedBoard(board),
        work: field ? sample.work : payload.work,
        prompt: opening?.text ?? sample.prompt, instructionActive: sample.instructionActive !== false,
        response, earlierQuote: note?.earlierQuote ?? null,
        spoken: !field && payload.inputAction === "voice" };
    }, readOnly);
  }

  // Reserve the operation before paid reasoning. An HTTP retry retrieves a
  // compact receipt. No long-running model call holds a PostgreSQL lock.
  private async run(userID: string, subjectID: string, operationID: string, request: unknown, signal: AbortSignal,
    prepare: (signal: AbortSignal) => Promise<(tx: Transaction) => Promise<Receipt>>) {
    return learningCommand(this.db, "tutorSessions", userID, subjectID, operationID, request, signal, prepare);
  }

  private async initialGoals(userID: string, subjectID: string, query: CatalogQuery) {
    const result = await this.db.transaction(async tx => {
      if (!query.objectiveID) {
        const { data, history } = await this.shortlist(tx, userID, subjectID, query, "start");
        return { goals: data.objectives, prior: history };
      }
      const { objectives: goals } = await tutorCatalog(tx, userID, subjectID, query, "selected");
      const goal = goals[0];
      const prior = goal ? await attempts(tx, userID, { subjectID, sourceIDs: query.sourceIDs, objective: goal }) : [];
      return { goals, prior };
    }, readOnly);
    if (!result.goals.length || query.objectiveID && result.goals[0]?.id !== query.objectiveID) {
      throw new DomainError("TUTOR_NO_OBJECTIVE", "No verified goal is available for this selection. Refresh the goals or change the selection.", 422);
    }
    return result;
  }

  private async material(db: Database | Transaction, userID: string, subjectID: string, goal: LearningObjective) {
    const [row] = await db.select({
      value: sql<unknown>`${objectiveGroups.data}->'teaching'->${hash(goal)}::text`,
    }).from(objectiveGroups).where(and(eq(objectiveGroups.userId, userID), eq(objectiveGroups.subjectId, subjectID),
      eq(objectiveGroups.conceptId, goal.conceptID)));
    return readTutorMaterial(row?.value, goal);
  }

  private async initialExercise(db: Database | Transaction, userID: string, subjectID: string,
    goal: LearningObjective, context: TutorContext, curveControls = false, observation?: OpeningTrace) {
    // A better exercise must never change the goal a saved session is
    // checked against. Read it only on a fresh start, for this exact proof.
    const { starts, recent } = recentExercises(db, userID, subjectID, goal, context.restricted);
    const [opening] = await db.select({
      starts: sql<string[]>`array(${starts})`,
      recent: context.restricted ? sql<null>`null` : sql<string[][]>`array(${recent})`,
      label: sql<string>`${entities.record}->'fields'->>'name'`,
      teaching: context.restricted ? sql<null>`null`
        : sql<unknown>`${objectiveGroups.data}->'teaching'->${hash(goal)}::text`,
      refreshed: context.restricted ? sql<null>`null`
        : sql<ObjectiveActivity | null>`${objectiveGroups.data}->'openings'->${hash(goal)}::text`,
    }).from(objectiveGroups).innerJoin(entities, and(eq(entities.id, objectiveGroups.conceptId),
      eq(entities.subjectId, objectiveGroups.subjectId), eq(entities.userId, objectiveGroups.userId)))
      .where(and(eq(objectiveGroups.userId, userID), eq(objectiveGroups.subjectId, subjectID),
        eq(objectiveGroups.conceptId, goal.conceptID)));
    const [last, ...older] = opening?.starts ?? [];
    const workedOn = [...new Set(opening?.recent?.flat().filter(Boolean))].reverse();
    const material = readTutorMaterial(opening?.teaching, goal);
    const native = curveControls && !context.restricted;
    if (observation) observation.refreshed = opening?.refreshed ?? null;
    const activity = topicOpening(context, goal, last, opening?.refreshed, opening?.label ?? "",
      workedOn, older.reverse(), material, native, observation);
    const reply = native ? prepareMathActivity(activity) : activity;
    // The opening already has the concept label. A one-step lesson has
    // no successor to plan, but still needs this name for its greeting.
    const startTopic = opening?.label?.trim().replace(/\s+/gu, " ").slice(0, 100).toWellFormed();
    return { reply, material, startTopic };
  }

  private async insertSession(tx: Transaction, userID: string, subjectID: string,
    lesson: TutorLesson, reply: TutorReply, diagnostics: boolean, selectionTrace?: OpeningTrace) {
    const { objective, selection, settings } = lesson;
    const sessionID = randomUUID(), version = 1;
    const identity = { userId: userID, subjectId: subjectID, objectiveId: objective.id, objectiveVersion: objective.version, version };
    const [created] = await tx.insert(tutorSessions).values({ ...identity, id: sessionID, state: jsonObject(lesson),
      ...(diagnostics ? newCapture() : {}) }).returning();
    await tx.insert(tutorTurns).values({ ...identity, sessionId: sessionID, boardId: lesson.current.board.id, action: "start",
      payload: jsonObject({ settings: lesson.settings, messages: lesson.history, board: lesson.current.board,
        work: lesson.current.work, helped: reply.helpedCriterionIDs }) });
    if (diagnostics) await this.diagnostics.record(tx, requireValue(created), version, lesson.current.board.id, [
      { kind: "decision", text: "Opened " + objective.title + " · " + settings.mode + " · " + selection.model +
          (settings.voiceVersion ? " · Voice " + settings.voiceVersion : "") +
          (!settings.sourceIDs.length ? " · Voice journal without automatic grading" : "") },
      ...(selectionTrace ? [exerciseEntry(lesson, selectionTrace, "lesson engine")] : []),
      ...lesson.history.map(m => ({ kind: m.role === "student" ? "submitted" as const : "response" as const, text: m.text })),
      { kind: "board", text: diagnosticBoard(lesson.current.board, !!lesson.current.groupCheck) },
    ]);
    return { sessionID, version };
  }

  // Gaps remain available for voluntary practice. Publication of a review
  // cannot retract a Live option on a read, during a turn or on reconnect.
  private async liveOffer(tx: Transaction, row: Row, lesson: TutorLesson, natural: boolean) {
    const lastStudent = lesson.history.findLast(m => m.role === "student");
    const stopping = lastStudent && !lastStudent.live?.uncertain && !lastStudent.live?.withdrawn &&
      !lastStudent.live?.blocked && sessionIntent(lastStudent.text) === "finish";
    const available = natural && !stopping && !lesson.suspended && !lesson.detour && !lesson.suggestion;
    const turn = guidedTurn(lesson, row.version);
    const offer = !available ? null : lesson.guide ? turn?.offer ?? availableInvitation(lesson)?.offer ?? null
      : (await this.followingGoal(tx, row, lesson, undefined, true))?.offer ?? null;
    return { available, turn, offer, lastStudent, stopping };
  }

  /** One verified activity ahead. This is decided on an activity boundary
   * from the learner's plan, not re-ranked while either person is speaking. */
  private async planNext(tx: Transaction, userID: string, subjectID: string, lesson: TutorLesson, trace?: OpeningTrace) {
    const { guide, settings, objective } = lesson;
    if (!guide || (guide.seedConceptID && !guide.topicID)) return;
    if (guide.outline?.every(item => item.id === objective.id)) {
      guide.outline = [];
      return planInvitation(tx, userID, subjectID, lesson);
    }
    const { data, history } = await this.shortlist(tx, userID, subjectID, {
      topicID: settings.topicID, conceptID: null, sourceIDs: settings.sourceIDs, objectiveID: null, query: "",
    }, "start", lesson);
    const path = await guidedPath(tx, userID, subjectID, guide, objective, data.objectives, settings.sourceIDs);
    // Keep a finite promise from the start. Only verified related goals
    // can survive a handoff, even if an import adds more while we talk.
    guide.outline = path.map(({ id, version }) => ({ id, version }));
    const goal = path[0];
    if (!goal) return planInvitation(tx, userID, subjectID, lesson);
    const topics = await tx.select({ id: entities.id, name: sql<string>`${entities.record}->'fields'->>'name'` })
      .from(entities).where(and(eq(entities.userId, userID), eq(entities.subjectId, subjectID),
        inArray(entities.id, path.map(item => item.conceptID)), eq(entities.kind, "concept")));
    const labels = new Map(topics.map(item => [item.id, item.name?.trim().replace(/\s+/gu, " ").slice(0, 100).toWellFormed()]));
    const topic = labels.get(goal.conceptID);
    if (!topic) return;
    const outlook = path.slice(1).flatMap((step, index) => {
      const label = labels.get(step.conceptID);
      return label ? [{ topic: label, focus: step.title, bridge: guidedBridge(path[index]!, step) }] : [];
    });
    const reserved: OpeningTrace | undefined = trace ? {} : undefined;
    const visit = plannedTopic(settings) && coursePlan(goal)
      ? await preparedVisit(tx, { userId: userID, subjectId: subjectID }, lesson.selection, settings.voiceVersion) : undefined;
    const preparation = visit && selectPreparation(visit.plans, goal, visit.from, visit.reviewed);
    const { reply: opening, material } = await this.initialExercise(tx, userID, subjectID, goal, {
      ...strategy(settings, [goal], preparation), action: "start", message: "", board: null, work: null, history: [], detour: null,
      earlierTasks: [...guide.earlierPrompts, lesson.current.prompt.text], assistedCriterionIDs: [],
      previousEvidence: settings.sourceIDs.length ? [] : teachingEvidence(history, [goal]),
      proficiency: objectiveState(history, goal),
    }, settings.curveControls, reserved);
    // The automatic transition must deliver a real exercise. An invitation
    // is useful at manual entry but cannot be heard as a reserved task.
    if (!opening.board || opening.firstCase) {
      guide.outline = [];
      return;
    }
    if (trace && reserved) trace.reserved = reserved.origin ?? reserved.path ?? "unknown";
    const guidedPrompt = opening.board.kind === "prompt" ? opening.text : "Let’s look at " + topic + " on the board.";
    lesson.guidedNext = { objectiveID: goal.id, objectiveVersion: goal.version, proof: hash(goal), topic, guidedPrompt, opening,
      ...(preparation && { preparation }),
      ...(material ? { material } : {}), bridge: guidedBridge(objective, goal), outlook };
  }

  // Recheck the selected scope (or explicitly invited destination) on acceptance
  // so an edit, another device or a correction can withdraw the suggestion.
  private async followingGoal(tx: Transaction, row: Row, lesson: TutorLesson, focused?: Awaited<ReturnType<typeof attempts>>, natural = false) {
    const { userId, subjectId } = row, { settings, current, topicTrail } = lesson;
    if (row.finished || settings.reading || !topicTrail?.length || settings.mode !== "topic" || (!natural && !current.wrapped) ||
        lesson.suspended || lesson.detour || lesson.suggestion || "pendingGoal" in lesson) return null;
    const student = lesson.history.findLast(m => m.role === "student")?.text.trim() ?? "";
    if ((!student && !natural) || sessionIntent(student) === "finish" ||
        /^(?:(?:please|let's|can we|i'm|i am) )?(?:stop|enough|finish|done|no more|that's all|that’s all|end the session|aufhören|genug)\b/iu.test(student)) return null;
    const { topicID, conceptID, sourceIDs } = settings;
    // Keep an explicit skip separate. Otherwise require a current success
    // here and coverage of the remaining essential parts. Earlier supported
    // work alone never authorizes a new conversation's handoff.
    if (!natural && tutorCue(student, null, false, false) !== "next") {
      const evidence = focused ?? await attempts(tx, userId, { subjectID: subjectId, sourceIDs, objective: lesson.objective });
      const settled = settledCriterionIDs(lesson, evidence.filter(a => a.sessionID === row.id));
      if (!settled.length || !objectiveState(evidence, lesson.objective).criteria.every(c =>
          settled.includes(c.criterionID) || c.current && !c.current.assisted &&
            (c.current.result === "met" || c.current.result === "understood"))) return null;
    }
    if (lesson.guide) {
      if (reservedStep(lesson)?.objectiveID === lesson.objective.id) return null;
      const invitation = natural ? availableInvitation(lesson) : undefined;
      const step = lesson.guidedNext ?? invitation;
      const offer = guidedTurn(lesson, row.version)?.offer ?? invitation?.offer;
      if (!step || !offer) return null;
      const { objectives } = await tutorCatalog(tx, userId, subjectId,
        { topicID: invitation?.topicID ?? topicID, conceptID, sourceIDs, objectiveID: offer.objectiveID, query: "" }, "selected")
        .catch(error => {
          if (invitation && error instanceof DomainError && error.code === "NOT_FOUND") return { objectives: [] };
          throw error;
        });
      const goal = objectives[0];
      if (!goal || hash(goal) !== step.proof || lesson.guide.visitedConceptIDs.includes(goal.conceptID)) return null;
      return { goal, history: [], more: true, offer };
    }
    const { data, history } = await this.shortlist(tx, userId, subjectId,
      { topicID, conceptID, sourceIDs, objectiveID: null, query: "" }, "start", lesson);
    const goal = data.objectives[0];
    if (!goal) return null;
    const [entity] = await tx.select({ name: sql<string>`${entities.record}->'fields'->>'name'` })
      .from(entities).where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectId),
        eq(entities.id, goal.conceptID), eq(entities.kind, "concept")));
    const topic = entity?.name?.trim().slice(0, 100).toWellFormed();
    if (!topic) return null;
    const question = goal.conceptID === lesson.objective.conceptID
      ? "Want to try another part of " + topic + "?" : "Want to move on to " + topic + "?";
    return { goal, history, more: data.objectives.some(g => topicStep(g) !== topicStep(goal)),
      offer: { objectiveID: goal.id, objectiveVersion: goal.version, topic, question } };
  }

  // Finish one goal and open the next in a single idempotent transaction.
  // Each keeps its exact rubric, review and correction history. This does
  // not generate a lesson, open a microphone or change the funding choice.
  async advanceTopic(userID: string, id: string, input: TopicChange, signal: AbortSignal) {
    const { subjectId } = await this.session(userID, id);
    const request = { resource: "tutorAdvance", subjectId, id, input };
    return this.run(userID, subjectId, input.operationID, request, signal, async active => async tx => {
      const row = requireValue((await tx.select().from(tutorSessions).where(sessionWhere(userID, id)).for("update"))[0]);
      available(row, input.expectedVersion);
      const saved = storedLesson(row), { settings, current, selection } = saved;
      if (current.board.id !== input.boardID || current.draft.trim()) {
        throw new DomainError("VERSION_CONFLICT", "The current task or draft changed. Reload the lesson.", 409);
      }
      await checkObjective(tx, userID, subjectId, saved);
      const turn = guidedTurn(saved, row.version);
      const reserved = turn?.step;
      if (input.transitionID && input.transitionID !== turn?.offer.transitionID) {
        throw new DomainError("TUTOR_OFFER_EXPIRED", "The planned activity changed. Continue with the current exercise.", 409);
      }
      if (input.resolveTransition) {
        if (!input.transitionID || input.liveVersion !== undefined || input.guidedSkip ||
            !canResolveTransition(saved, turn) || input.objectiveID !== reserved?.objectiveID ||
            input.objectiveVersion !== reserved.objectiveVersion) {
          throw new DomainError("TUTOR_OFFER_EXPIRED", "The question changed. Check the current exercise.", 409);
        }
        if (input.resolveTransition === "current") {
          const version = row.version + 1;
          retireVisualRequests(saved);
          const { next, additions } = reaffirmQuestion(saved, version);
          active.throwIfAborted();
          await tx.update(tutorSessions).set({ state: jsonObject(next), version, updatedAt: new Date() }).where(sessionWhere(userID, id));
          await tx.insert(tutorTurns).values({ userId: userID, subjectId, sessionId: id, version, action: "restore",
            objectiveId: saved.objective.id, objectiveVersion: saved.objective.version, boardId: current.board.id,
            payload: jsonObject({ messages: additions, work: current.work, episodeID: current.episodeID,
              transitionID: input.transitionID, resolveTransition: "current" }) });
          if (input.diagnostics) await this.diagnostics.record(tx, row, version, current.board.id, [
            { kind: "decision", text: "Learner kept the current question after an unconfirmed transition." },
          ]);
          return { sessionID: id, version, transitionID: input.transitionID };
        }
      }
      const openNext = input.resolveTransition === "next";
      const confirmed = input.transitionID && input.liveVersion === turn?.confirmed?.version ? turn?.confirmed : undefined;
      const delivered = confirmed ?? (input.liveVersion === row.version && turn?.offer.spokenVersion === row.version
        ? turn.spoken : null);
      if (reserved && reserved.objectiveID === saved.objective.id && input.objectiveID === saved.objective.id) {
        const requested = input.liveVersion === row.version && liveGoalMove(saved, row.version, reserved.topic);
        if (input.objectiveVersion !== saved.objective.version || (!delivered && !requested && !input.guidedSkip && !openNext) ||
            ((input.guidedSkip || openNext) && (current.work.strokes.length || describeWork(current.board, current.work).changed))) {
          throw new DomainError("TUTOR_OFFER_EXPIRED", "The graph changed. Continue with the current exercise.", 409);
        }
        const version = row.version + 1;
        const { next, additions } = advancePreparedBoard(saved, version);
        active.throwIfAborted();
        await tx.update(tutorSessions).set({ state: jsonObject(next), version, updatedAt: new Date() }).where(sessionWhere(userID, id));
        await tx.insert(tutorTurns).values({ userId: userID, subjectId, sessionId: id, version, action: "next",
          objectiveId: saved.objective.id, objectiveVersion: saved.objective.version, boardId: current.board.id,
          payload: jsonObject({ messages: additions, work: current.work, nextBoard: next.current.board, move: "next",
            ...(openNext && { resolveTransition: "next", transitionID: input.transitionID }),
            targets: current.targetCriterionIDs ?? [], nextTargets: next.current.targetCriterionIDs ?? [],
            inputAction: "next", episodeID: current.episodeID, caseKind: current.caseKind }) });
        if (input.diagnostics) await this.diagnostics.record(tx, row, version, next.current.board.id, [
          { kind: "decision", text: "Confirmed a new case within the current goal." },
          ...(tracesLesson(saved.settings.voiceVersion) && diagnosticStatus(row).enabled && !saved.settings.sourceIDs.length
            ? [exerciseEntry(next, undefined, "prepared board case")] : []),
          { kind: "board", text: diagnosticBoard(next.current.board, !!next.current.groupCheck) },
          { kind: "response", text: next.current.prompt.text },
        ]);
        return { sessionID: id, version, ...(input.transitionID && { transitionID: input.transitionID }) };
      }
      if ((input.guidedSkip || openNext) && (!saved.guide || !saved.guidedNext || current.work.strokes.length ||
          describeWork(current.board, current.work).changed)) {
        throw new DomainError("TUTOR_OFFER_EXPIRED", "The current task has changed. Check your work before moving on.", 409);
      }
      const target = await this.followingGoal(tx, row, saved, undefined,
        openNext || input.liveVersion !== undefined || input.guidedSkip === true);
      if (!target || target.goal.id !== input.objectiveID || target.goal.version !== input.objectiveVersion) {
        throw new DomainError("TUTOR_OFFER_EXPIRED", "The suggested goal changed. Choose the next topic again.", 409);
      }
      const move = input.liveVersion !== undefined && !delivered ? liveGoalMove(saved, input.liveVersion, target.offer.topic)
        : input.guidedSkip ? "skip" : "advance";
      const invitation = availableInvitation(saved);
      if (!move || invitation && (input.liveVersion !== row.version || move !== "advance" || delivered)) {
        throw new DomainError("TUTOR_OFFER_EXPIRED", "The active question changed. Choose the next topic again.", 409);
      }
      const { goal, history } = target;
      const visit = invitation && await preparedVisit(tx, { userId: userID, subjectId }, selection, settings.voiceVersion);
      const preparation = saved.guidedNext?.preparation ?? (visit && selectPreparation(visit.plans, goal, visit.from, visit.reviewed));
      const trace: OpeningTrace | undefined = input.diagnostics && diagnosticStatus(row).enabled &&
        tracesLesson(settings.voiceVersion) && !settings.sourceIDs.length
        ? { previousSessionID: row.id, ...(saved.guidedNext && { path: "reserved handoff" }) } : undefined;
      const context: TutorContext = {
        ...strategy(settings, [goal], preparation), action: "start", message: "", board: null, work: null, history: [], detour: null,
        assistedCriterionIDs: [], previousEvidence: settings.sourceIDs.length ? [] : teachingEvidence(history, [goal]),
        proficiency: objectiveState(history, goal),
      };
      const { reply: prepared, material } = saved.guidedNext
        ? { reply: saved.guidedNext.opening, material: saved.guidedNext.material }
        : await this.initialExercise(tx, userID, subjectId, goal, context, settings.curveControls, trace);
      // The next question was already spoken naturally. Match its actual
      // wording and retain the original citations and assessment targets.
      const opening = delivered && !delivered.present && prepared.board?.kind === "prompt"
        ? { ...prepared, text: delivered.question, board: { ...prepared.board, instructions: delivered.question } } : prepared;
      const diagnostics = input.diagnostics && diagnosticStatus(row).enabled;
      if (trace && opening !== prepared) trace.path = "spoken handoff";
      const lesson = newLesson({ ...settings, selection: selectionSchema.parse(selection), operationID: input.operationID, diagnostics,
        voiceVersion: settings.voiceVersion ?? "baseline",
        ...(invitation && { topicID: invitation.topicID, conceptID: null }),
        objectiveID: goal.id, question: "", gapCriterionID: null }, goal, opening);
      if (preparation) lesson.preparation = preparation;
      if (saved.enrolledForReview) lesson.enrolledForReview = saved.enrolledForReview;
      const spoken = delivered && !delivered.present && prepared.board?.kind === "prompt"
        ? confirmed ?? saved.history.at(-1)?.live : undefined;
      if (spoken && delivered) {
        const previousFeedback = delivered.lead ? earlierFeedback(delivered.lead, saved, goal, target.offer.topic) : [];
        lesson.spokenOpening = { streamID: spoken.streamID, endMs: spoken.endMs,
          episodeID: lesson.current.episodeID, ...(delivered.lead && { lead: delivered.lead }),
          ...(previousFeedback.length && { previousFeedback }) };
        retainSpokenHelp(lesson);
      }
      if (material) lesson.material = material;
      if (target.more) lesson.topicTrail = [...saved.topicTrail!, topicStep(goal)];
      lesson.liveRoot = saved.liveRoot ?? row.id;
      if (!settings.sourceIDs.length && saved.guide) {
        if (current.board.kind !== "prompt") lesson.previousBoardSessionID = row.id;
        else if (saved.previousBoardSessionID) lesson.previousBoardSessionID = saved.previousBoardSessionID;
      }
      if (saved.guide) {
        const discussed = !settings.sourceIDs.length && !input.guidedSkip &&
          (input.liveVersion === undefined || !!invitation || !!delivered && !delivered.unanswered) &&
          saved.history.some(m => m.role === "student" && (!invitation || m.version !== input.liveVersion) && !m.live?.uncertain && !m.live?.visual &&
            !m.live?.blocked && !m.live?.withdrawn && !sessionIntent(m.text) && !tutorCue(m.text, null, false, false));
        lesson.guide = nextGuidedTopic(saved.guide, goal, current.prompt.text, target.offer.topic,
          discussed ? saved.objective : null, row.id);
        if (invitation && saved.guide.topicID) {
          const guide = lesson.guide;
          guide.visitedTopicIDs = [...new Set([...(guide.visitedTopicIDs ?? []), saved.guide.topicID, invitation.fromTopicID])];
          guide.topicID = invitation.topicID;
          guide.title = invitation.title;
          guide.outcome = material?.outcome || goal.title;
          guide.startTopic = target.offer.topic;
          delete guide.livePurpose;
          delete guide.outline;
        }
        await this.planNext(tx, userID, subjectId, lesson, trace);
      }
      active.throwIfAborted();
      await pinResources(tx, userID, subjectId, lesson, saved.resources?.mode);
      lesson.sourcePin = (await resolveLessonSources(tx,userID,subjectId,lesson.objective,settings.sourceIDs,undefined,lesson.current.targetCriterionIDs)).pin;
      const receipt = await this.insertSession(tx, userID, subjectId, lesson, opening, diagnostics, trace);
      await this.recordings.handoff(tx, userID, subjectId, lesson.liveRoot, row.id, receipt.sessionID);
      const recovered = confirmed && input.transitionID && move !== "skip"
        ? await linkHeldAnswers(tx, row, saved, receipt.sessionID, lesson, input.transitionID) : 0;
      const version = row.version + 1;
      await tx.update(tutorSessions).set({ finished: true, version, updatedAt: new Date() }).where(sessionWhere(userID, id));
      await tx.insert(tutorTurns).values({ userId: userID, subjectId, sessionId: id, version, action: "finish",
        objectiveId: saved.objective.id, objectiveVersion: saved.objective.version, boardId: current.board.id,
        payload: jsonObject({ nextSessionID: receipt.sessionID, messages: [], move,
          ...(invitation && { acceptedTopicID: invitation.topicID }),
          transitionID: input.transitionID, spokenVersion: confirmed?.version, recovered, work: current.work,
          ...(openNext && { resolveTransition: "next" }) }) });
      if (diagnostics) await this.diagnostics.record(tx, row, version, current.board.id, [
        { kind: "decision", text: (openNext ? "Learner opened the prepared task after an unconfirmed transition to " :
          invitation ? "Learner accepted the invitation to explore " :
          saved.guide ? "Continued within the topic to " : "The learner chose to continue with ") +
          target.offer.topic + "." + (lesson.spokenOpening?.lead
            ? " Preserved the spoken introduction. " + lesson.current.assistedCriterionIDs.length + " criteria cued before the question." : "") },
      ]);
      if (diagnostics && recovered) await this.diagnostics.record(tx, row, version, current.board.id, [
        { kind: "decision", text: "Linked " + recovered + " held answer(s) to the confirmed objective." },
      ]);
      return input.transitionID ? { ...receipt, version: receipt.version + recovered, recovered, transitionID: input.transitionID } : receipt;
    });
  }

  async start(userID: string, subjectID: string, input: TutorStart, signal: AbortSignal) {
    await ownedSubject(this.db, userID, subjectID);
    if (input.audioReview === "onVoice" && !diagnosticAudioReview(userID)) throw stale();
    return this.run(userID, subjectID, input.operationID, { resource: "tutorStart", subjectID, input }, signal, async active => {
      const { reading } = input;
      // Resolve while the subject lock is held. This opening uses only
      // the approved public projection and needs no generation or grading.
      if (reading) return async tx => {
        const { revisionId: revisionID } = await ownedSubject(tx, userID, subjectID);
        const resolved = await resolveReading(tx, userID, subjectID, reading);
        const goal = readingGoal(resolved);
        if (input.readingVersion && input.readingVersion !== goal.version) throw stale();
        const reply = startReading(resolved, goal);
        const lesson = newLesson(input, goal, reply);
        lesson.sourcePin = { revisionID, proof: hash(goal), items: resolved.items };
        active.throwIfAborted();
        const receipt = await this.insertSession(tx, userID, subjectID, lesson, reply, input.diagnostics === true);
        if (input.audioReview) await this.recordings.enroll(tx, userID, subjectID, receipt.sessionID);
        return receipt;
      };
      const { goals, prior } = await this.initialGoals(userID, subjectID, { ...input, query: input.question });
      let followUp: TutorContext["followUp"];
      let earlierTasks: string[] = [];
      if (input.continueFrom) {
        const previous = await this.session(userID, input.continueFrom);
        const saved = storedLesson(previous);
        if (!previous.finished || previous.subjectId !== subjectID || "pendingGoal" in saved ||
            hash(saved.objective) !== hash(goals[0]) || hash(saved.settings.sourceIDs) !== hash(input.sourceIDs)) throw stale();
        const checks = prior.filter(a => a.sessionID === previous.id && a.origin === "submission");
        const practice = await reviewPractice(this.db, userID, subjectID, previous.id, saved, checks, prior);
        if (practice) followUp = { criterionID: practice.criterionID, suggestion: practice.suggestion, board: saved.current.board };
        earlierTasks = [...(saved.earlierTasks ?? []), saved.current.board.title + " · " + saved.current.board.instructions].slice(-8);
      }
      if (input.gapCriterionID && !gapsFor(prior, goals).some(g => g.criterionID === input.gapCriterionID)) {
        throw new DomainError("TUTOR_GAP_CHANGED", "That difficulty is no longer suggested. Refresh your goals.", 409);
      }
      const workspace = input.graph ? problemGraph(input.graph, input.sketch ?? []) : { board: null, work: null };
      const visit = plannedTopic(input) && goals[0] && coursePlan(goals[0])
        ? await preparedVisit(this.db, { userId: userID, subjectId: subjectID }, input.selection, input.voiceVersion) : undefined;
      // Planning can order verified options within a selected topic. A
      // specific concept or objective always wins over a recommendation.
      if (visit && input.topicID && !input.objectiveID && !input.conceptID && goals.every(goal => coursePlan(goal, input.voiceVersion))) {
        const preferred = visit.plans.find(p => goals.some(g => g.courseKey === p.code));
        if (preferred) goals.sort((a,b) => Number(b.courseKey === preferred.code) - Number(a.courseKey === preferred.code));
      }
      const goal = goals[0]!;
      const preparation = visit && selectPreparation(visit.plans, goal, visit.from, visit.reviewed);
      const context: TutorContext = {
        ...strategy(input, goals, preparation), action: "start", message: "", ...workspace, history: [], detour: null,
        ...(followUp ? { followUp, earlierTasks } : {}),
        startingStrokeCount: input.sketch?.length ?? 0,
        ...(!input.sourceIDs.length && input.mode !== "problem" ? {
          proficiency: objectiveState(prior, goal), difficulties: difficultyGuidance(prior, goal),
        } : {}),
        assistedCriterionIDs: [], previousEvidence: input.sourceIDs.length ? [] : teachingEvidence(prior, goals),
      };
      let reply: TutorReply, material: TutorMaterial | undefined, startTopic: string | undefined;
      const trace: OpeningTrace | undefined = input.diagnostics && tracesLesson(input.voiceVersion ?? "c21") &&
        !input.sourceIDs.length && input.mode !== "problem" ? {} : undefined;
      if (input.mode === "problem" && !input.question) {
        reply = problemOpening(goal, Boolean(input.sketch?.length), workspace.board);
      } else if (input.mode === "topic" && !input.continueFrom && !input.question) {
        ({ reply, material, startTopic } = await this.initialExercise(this.db, userID, subjectID, goal, context, input.curveControls, trace));
      } else {
        // Follow-ups, targeted gap practice and older clients that supplied
        // a problem up front need an actual new exercise or explanation.
        if (!context.restricted && goals.length === 1) {
          material = await this.material(this.db, userID, subjectID, goal);
          context.material = material;
        }
        context.phase = "orientation";
        context.sources = goals.length === 1 ? await lessonSources(this.db,userID,subjectID,goal,input.sourceIDs,active)
          : await quotationAccess(this.db,userID,subjectID,input.sourceIDs);
        reply = await teach(this.ai, userID, tutorSelection(input.selection), context, active);
      }
      const objective = requireValue(goals.find(goal => goal.id === reply.objectiveID));
      const lesson = newLesson(input, objective, reply);
      if (preparation && objective.id === goal.id) lesson.preparation = preparation;
      if (input.mode === "topic" && !input.sourceIDs.length && !input.continueFrom && !input.question &&
          uses022Teaching(lesson.settings.voiceVersion)) {
        // Use the same scoped, checked work that selected this opening.
        // No extra history read on the time-critical voice handshake.
        const known = currentFindings(prior.filter(a => a.objectiveID === objective.id &&
          a.objectiveVersion === objective.version && a.origin !== "conversation"));
        const targets = reply.targetCriterionIDs.length ? reply.targetCriterionIDs : objective.criteria.map(c => c.id);
        if (!targets.length || !targets.every(id => known.some(a => a.criterionID === id && a.result === "met"))) {
          lesson.introducePrerequisite = true;
        }
      }
      if (material) lesson.material = material;
      else if (!input.sourceIDs.length && goals.length > 1 && input.mode === "problem" && input.question) {
        const selected = await this.material(this.db, userID, subjectID, objective);
        if (selected) lesson.material = selected;
      }
      if (input.mode === "topic" && !input.objectiveID && !input.continueFrom && !input.question &&
          goals.some(g => topicStep(g) !== topicStep(objective))) {
        lesson.topicTrail = [topicStep(objective)];
      }
      if (earlierTasks.length) lesson.earlierTasks = earlierTasks;
      return async tx => {
        await checkObjective(tx, userID, subjectID, lesson);
        if (input.guidedTopic) {
          const guide = await startGuidedTopic(tx, userID, subjectID, input, objective);
          if (startTopic) guide.startTopic = startTopic;
          guide.outcome = lesson.material?.outcome || objective.title;
          lesson.guide = guide;
          lesson.topicTrail = [topicStep(objective)];
          lesson.settings = { ...lesson.settings, topicID: guide.topicID,
            conceptID: guide.topicID ? null : input.conceptID };
        }
        active.throwIfAborted();
        const repeated = await pinResources(tx, userID, subjectID, lesson, resourceMode(lesson.settings.voiceVersion));
        if (!("pendingGoal" in lesson)) lesson.sourcePin = (await resolveLessonSources(tx,userID,subjectID,objective,
          input.sourceIDs,context.sources?.pin,lesson.current.targetCriterionIDs,input.skill)).pin;
        // A compact application can be the default return exercise even
        // though it was delivered without an answer. Swap only for an
        // eligible application on the same skill before planning a handoff.
        const other = repeated && !input.continueFrom && !input.question && textExample(lesson);
        let opening = reply;
        if (other && lesson.resources?.examples.some(e => e.role === "application" && e.prompt === other.prompt)) {
          opening = { ...practiceExample(objective, other), move: "stay" };
          const fresh = newLesson(input, objective, opening);
          lesson.current = fresh.current;
          lesson.history = fresh.history;
          if (trace) trace.origin = "return application";
        }
        if (input.guidedTopic) {
          await this.planNext(tx, userID, subjectID, lesson, trace);
          pinLivePurpose(lesson);
        }
        const receipt = await this.insertSession(tx, userID, subjectID, lesson, opening, input.diagnostics === true, trace);
        if (input.audioReview) await this.recordings.enroll(tx, userID, subjectID, receipt.sessionID);
        return receipt;
      };
    });
  }

  async turn(userID: string, id: string, incoming: TutorTurn, signal: AbortSignal) {
    const row = await this.session(userID, id), subjectID = row.subjectId;
    const request = { resource: "tutorTurn", subjectID, sessionID: id, turn: incoming };
    return this.run(userID, subjectID, incoming.operationID, request, signal, async active => {
      const reviewing = incoming.action === "challenge" || incoming.action === "later";
      available(row, incoming.expectedVersion, reviewing);
      const saved = storedLesson(row);
      checkTurn(saved, incoming);
      // Only a direct correction of the last voice turn can return to its
      // question. Never overwrite work or drafts edited after that turn.
      // A joined utterance includes the unfinished answer on THIS question.
      // Its correction must never withdraw a preceding, completed question.
      const replacement = incoming.action === "voice" && saved.voiceRecovery?.version === row.version &&
        !incoming.message.includes("\n") && !incoming.liveAssistance &&
        incoming.draft === saved.current.draft && hash(incoming.work) === hash(saved.current.work)
        ? correctionToSpeech(incoming.message) : null;
      const correctedVersion = saved.voiceRecovery?.messageVersion ?? row.version;
      const lesson = replacement ? beforeLastVoice(saved) : saved;
      if (!reviewing && !["save", "voice", "preferences"].includes(incoming.action)) retireVisualRequests(lesson);
      const { settings, objective, current } = lesson;
      const turn = replacement ? { ...incoming, message: replacement, boardID: current.board.id, work: current.work, draft: current.draft }
        : replacement === "" ? { ...incoming, interruptedVoice: true as const } : incoming;
      if (row.finished && (turn.liveAssistance || turn.message || turn.draft !== current.draft || hash(turn.work) !== hash(current.work))) {
        throw new DomainError("TUTOR_FINISHED", "The work in a finished session cannot be edited.", 409);
      }
      const lastPhrase = turn.action === "voice" ? turn.message.split("\n").at(-1)! : turn.message;
      const conversation = ["voice", "ask", "answer"].includes(turn.action);
      const intent = (conversation || turn.action === "check") && replacement === null ? sessionIntent(turn.message) : null;
      const control = intent === "finish" || intent === "status" ? intent :
        intent === "continue" && "pendingGoal" in lesson ? "status" : null;
      const opening = !control && "pendingGoal" in lesson && conversation;
      const resume = intent === "continue" && !current.wrapped && !lesson.suggestion && resumeRequest(turn.message);
      const cue = !control && !opening && conversation
        ? resume ? "continue" : tutorCue(lastPhrase, lesson.suggestion?.skill ?? null, Boolean(lesson.suspended), settings.mode === "problem") : null;
      const action = replacement === "" ? "restore" : cue === "accept" ? "detour" :
        cue === "decline" ? "stay" : cue === "return" ? "return" : turn.action;
      const version = row.version + 1;
      const heard = liveContext(lesson, turn.action === "voice" ? turn.message : "");
      const example = !turn.draft && !turn.work.strokes.length && !turn.liveAssistance &&
        (action === "next" && !turn.message ? exampleAfterHelp(lesson)
          : action === "ask" && requestsExample(cue, turn.message) &&
            (!current.draft || current.draft.trim() === turn.message) && textExample(lesson));
      const binding = () => "tutor-voice:" + hash([userID, id, row.version, incoming.boardID, incoming.work, incoming.message,
        incoming.draft, incoming.liveAssistance, action]);
      let reply: TutorReply | null = null;
      let replySource = "lesson engine";
      let firstGoal: LearningObjective | undefined;
      let challengedLive: number | null = null;
      if (turn.proposal) {
        // A prepared plan grants no ability to change its decision, the
        // transcript, the work or the activity it was made against.
        let plan: VoicePlan;
        try { plan = this.ai.vault.open<VoicePlan>(turn.proposal, binding()); }
        catch { throw new DomainError("INVALID_TUTOR_PLAN", "That voice reply is no longer current.", 409); }
        if (plan.expires < Date.now()) throw new DomainError("TUTOR_PLAN_EXPIRED", "That reply expired. Please continue from the current board.", 409);
        reply = plan.reply;
        replySource = "confirmed lesson proposal";
        if (opening) {
          if (!reply || (lesson.pendingGoal && lesson.pendingGoal !== reply.objectiveID)) throw stale();
          const { objectives } = await tutorCatalog(this.db, userID, subjectID,
            { ...settings, query: "", objectiveID: reply.objectiveID }, "selected");
          firstGoal = objectives[0];
          if (!firstGoal || hash(firstGoal) !== plan.firstGoalHash) throw stale();
        }
      } else if (action === "showStep") {
        replySource = "prepared step";
        const board = preparedTextStep(lesson, turn.work);
        const targets = current.targetCriterionIDs ?? [];
        reply = { objectiveID: objective.id, move: "step", caseKind: current.caseKind,
          text: board.instructions, board, edit: null, pointer: null, probeCriterionID: null,
          targetCriterionIDs: targets, boardEvidenceCriterionIDs: [],
          helpedCriterionIDs: current.board.progression ? targets : [], recognition: null, assessments: [],
          suggestion: null, citations: objective.criteria.filter(c => targets.includes(c.id)).flatMap(c => c.evidence),
          supplemental: false };
      } else if (control) {
        replySource = "session control";
        const checks = settings.reading || "pendingGoal" in lesson ? [] : await attempts(this.db, userID,
          { subjectID, sourceIDs: settings.sourceIDs, objective });
        const text = controlText(lesson, control, checks.filter(item => item.sessionID === id),
          !reservedStep(lesson), heard.question);
        reply = { objectiveID: objective.id, move: control === "finish" ? "wrap" : "stay", caseKind: current.caseKind,
          text, board: null, edit: null, pointer: null, probeCriterionID: null, targetCriterionIDs: [],
          boardEvidenceCriterionIDs: [], helpedCriterionIDs: [], recognition: null, assessments: [],
          suggestion: null, citations: [], supplemental: false };
      } else if (opening) {
        // A spoken question can change which approved goal is relevant.
        // Re-rank only inside the chosen scope, honoring an explicit objective.
        const { goals, prior } = await this.initialGoals(userID, subjectID,
          { ...settings, query: turn.message, objectiveID: lesson.pendingGoal ?? null });
        reply = await teach(this.ai, userID, lesson.selection, {
          sources: goals.length === 1 ? await lessonSources(this.db,userID,subjectID,goals[0]!,settings.sourceIDs,active)
            : await quotationAccess(this.db,userID,subjectID,settings.sourceIDs),
          ...strategy({ ...settings, question: turn.message }, goals), action: "start", message: "", phase: "diagnosis",
          material: goals.length === 1 && !settings.sourceIDs.length
            ? await this.material(this.db, userID, subjectID, goals[0]!) : undefined,
          ...graphAtFirstQuestion(current.board, turn.work), startingStrokeCount: turn.work.strokes.length, history: [], detour: null,
          assistedCriterionIDs: [], previousEvidence: settings.sourceIDs.length ? [] : teachingEvidence(prior, goals),
        }, active);
        const selected = reply.objectiveID;
        firstGoal = requireValue(goals.find(goal => goal.id === selected));
      } else if (action === "next" && current.boardCases?.length && !lesson.suspended && !lesson.detour &&
          !lesson.suggestion && settings.mode === "topic" && !settings.sourceIDs.length) {
        replySource = "prepared board case";
        reply = nextPreparedCase(lesson);
      } else if (example) {
        replySource = "prepared practice example";
        reply = practiceExample(objective, example);
      } else if (action === "check" && !turn.message && !turn.draft && !turn.work.strokes.length &&
          current.board.kind === "graph" && current.lineCheck?.followUp && current.instructionActive !== false &&
          current.constructionCriterionIDs?.length && !lesson.suspended && !lesson.detour && !lesson.suggestion &&
          !current.wrapped && matchesLine(current.lineCheck, turn.work.points)) {
        // A correct intermediate construction has a prepared follow-up.
        // This advances the prompt, never awards the entire criterion.
        replySource = "prepared construction follow-up";
        const ids = current.constructionCriterionIDs;
        reply = { objectiveID: objective.id, move: "step", caseKind: current.caseKind,
          text: current.lineCheck.followUp, board: null, edit: null, pointer: null, probeCriterionID: null,
          targetCriterionIDs: ids, boardEvidenceCriterionIDs: [], helpedCriterionIDs: [],
          recognition: null, assessments: [], suggestion: null,
          citations: objective.criteria.filter(c => ids.includes(c.id)).flatMap(c => c.evidence), supplemental: false };
      } else if (action === "later") {
        const history = await attempts(this.db, userID, { subjectID, sourceIDs: settings.sourceIDs, objective });
        if (!gapsFor(history, [objective]).some(g => g.evidenceID === turn.deferGap)) {
          throw new DomainError("TUTOR_GAP_CHANGED", "This suggestion has changed. Reload the session.", 409);
        }
      } else if (action === "challenge" && turn.challenge?.part) {
        if (!row.finished || !lesson.lastLiveVersion || !objective.criteria.some(c => c.id === turn.challenge?.criterionID)) {
          throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
        }
      } else if (action === "challenge" && turn.challenge?.targetSessionID) {
        if (!row.finished || !lesson.guide?.discussedSteps?.includes(turn.challenge.targetSessionID)) {
          throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
        }
      } else if (action === "challenge") {
        const history = await attempts(this.db, userID, { subjectID, sessionID: id, sourceIDs: settings.sourceIDs, objective });
        const recognition = lesson.recognitions?.some(item => item.version === turn.challenge!.version &&
          item.criterionIDs.includes(turn.challenge!.criterionID));
        if (row.finished && !recognition && lesson.lastLiveVersion && (await liveNote(this.db, userID, id,
            turn.challenge!.version))?.criterionIDs.includes(turn.challenge!.criterionID)) {
          challengedLive = turn.challenge!.version;
        }
        if (!recognition && challengedLive === null && !history.some(a => a.version === turn.challenge!.version && a.criterionID === turn.challenge!.criterionID)) {
          throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
        }
      } else if (settings.reading && ["voice", "ask", "answer", "check", "hint", "explain", "next"].includes(action)) {
        if (!lesson.sourcePin) throw stale();
        const sources = await lessonSources(this.db, userID, subjectID, objective, settings.sourceIDs, active, lesson.sourcePin);
        reply = await discussReading(this.ai, userID, lesson, turn, heard, sources, active, this.readingCheck(row,lesson));
      } else if (action !== "save" && action !== "finish" && action !== "return" && action !== "restore" && action !== "preferences") {
        await checkObjective(this.db, userID, subjectID, lesson);
        const history = await attempts(this.db, userID, { subjectID, sourceIDs: settings.sourceIDs, objective });
        const applicable = replacement ? history.filter(a => a.sessionID !== id || a.version !== correctedVersion) : history;
        const own = applicable.filter(a => a.sessionID === id);
        const previousEvidence = settings.sourceIDs.length ? [] : teachingEvidence(applicable, [objective]);
        const earlier = !cue && !replacement && current.continuationVersion && (action === "ask" || action === "voice")
          ? lesson.history.find(m => m.role === "student" && m.version === current.continuationVersion) : undefined;
        const proficiency = settings.sourceIDs.length ? null : objectiveState(applicable, objective);
        const progress = !replacement && proficiency ? dialogueProgress(lesson, proficiency, id) : undefined;
        const canAdvance = !lesson.suspended && !lesson.suggestion && !lesson.detour && settings.mode === "topic";
        const successor = canAdvance && (lesson.guide ? Boolean(reservedStep(lesson))
          : Boolean(lesson.topicTrail && await this.db.transaction(tx =>
              this.followingGoal(tx, row, lesson, applicable, true), readOnly)));
        // The text model does not share Live's running conversation.
        // At the last step give it one still-valid example, never the
        // transcript, an old grade or the solution to the next task.
        const guided = canAdvance && lesson.guide && !settings.sourceIDs.length;
        const recap = guided && lesson.liveRoot && (!successor || lesson.history.length <= 3) &&
          (action === "ask" || action === "answer" || action === "check")
          ? await this.db.transaction(tx => guidedSessionSummary(tx, row, lesson, true), readOnly) : null;
        const choices = (action === "explain" || action === "ask") && !turn.work.strokes.length
          ? textHelp(lesson, turn.message) : undefined;
        const plan = !lesson.suspended && !lesson.detour && !lesson.suggestion && !current.wrapped && teachingBrief(lesson);
        const context: TutorContext = {
          ...strategy(settings, [objective]), action, message: turn.message, board: current.board, work: turn.work,
          ...(plan && { teachingPlan: plan }),
          checksGrouping: !!current.groupCheck,
          mayOfferNextGoal: successor, guidedTopic: Boolean(lesson.guide && successor),
          ...(guided ? { lessonThread: {
            purpose: sessionOutcome(lesson),
            connection: !successor ? finalConnection(lesson, turn.message) : null,
            ...(lesson.guidedNext ? { nextTopic: lesson.guidedNext.topic } : {}),
            ...(recap?.recap?.demonstrated ? { earlierExample: recap.recap.demonstrated }
              : recap?.recap?.assisted ? { earlierExample: { ...recap.recap.assisted, assisted: true } } : {}),
          } } : {}),
          finalGoal: !successor && !lesson.detour && !lesson.suspended && !lesson.suggestion,
          phase: teachingPhase(lesson, own, !successor, progress),
          demonstratedCriterionIDs: demonstratedCriterionIDs(lesson, own),
          settledCriterionIDs: settledCriterionIDs(lesson, own),
          ...(intent === "continue" ? { sessionIntent: intent } : {}),
          material: settings.sourceIDs.length || lesson.suspended || lesson.detour ? undefined : lesson.material,
          textChoices: choices,
          guidance: progress?.direction,
          wrapped: current.wrapped === true,
          ...(current.lastShared ? { lastShared: current.lastShared } : {}),
          ...(proficiency ? {
            proficiency, difficulties: difficultyGuidance(applicable, objective),
          } : {}),
          ...(earlier ? { earlierContribution: earlier.text.slice(-1200).toWellFormed() } : {}),
          cue, probed: Boolean(current.probed), probedCriterionID: current.probedCriterionID ?? null,
          conversationalProgress: (lesson.recognitions ?? []).toSorted((a,b) => a.version - b.version).slice(-50),
          targetCriterionIDs: current.targetCriterionIDs ?? objective.criteria.map(c => c.id),
          boardEvidenceCriterionIDs: current.boardEvidenceCriterionIDs ?? [],
          pendingOffer: lesson.suggestion, earlierTasks: lesson.earlierTasks ?? [],
          declinedCriterionIDs: lesson.declined, currentPrompt: heard.question, livePrompt: heard.spoken,
          instructionActive: !heard.spoken && current.instructionActive !== false,
          history: heard.history, assistedCriterionIDs: supportBefore(lesson, turn),
          detour: action === "detour" || action === "stay" ? lesson.suggestion!.skill : lesson.detour, previousEvidence,
        };
        context.sources = !lesson.suspended && !context.detour && lesson.sourcePin
          ? await lessonSources(this.db,userID,subjectID,objective,settings.sourceIDs,active,lesson.sourcePin,current.targetCriterionIDs)
          : await quotationAccess(this.db,userID,subjectID,settings.sourceIDs);
        reply = await teach(this.ai, userID, lesson.selection, context, active);
      }
      // Include prepared replies as well as fresh ones. A delegated tool
      // request cannot assess journaled words twice or infer a weakness
      // from an answer given on the far side of an unconfirmed transition.
      if (reply && ((action === "voice" && lesson.history.at(-1)?.live && lesson.history.at(-1)?.role === "student") ||
          heard.uncertain || lesson.spokenBoundary?.promptVersion === spokenTaskVersion(lesson))) {
        reply = { ...reply, assessments: [], recognition: null, probeCriterionID: null };
      }
      if (turn.preview) {
        // The student can keep talking or editing during inference. The
        // client accepts only the still-current utterance, without another
        // generation. Discarded plans never change lesson or learner history.
        const expires = Date.now() + 180_000;
        const proposal = this.ai.vault.seal({ expires, reply,
          ...(firstGoal ? { firstGoalHash: hash(firstGoal) } : {}) } satisfies VoicePlan, binding());
        return async tx => {
          available(await this.session(userID, id, tx), turn.expectedVersion);
          if (settings.reading) await checkObjective(tx, userID, subjectID, lesson);
          return { sessionID: id, version: row.version, proposal, tutorPlanExpiresAt: new Date(expires).toISOString() };
        };
      }
      const { next, additions, observations } = advanceLesson(lesson, { ...turn, action }, reply, turn.action === "voice", firstGoal, control);
      if (firstGoal) next.sourcePin = (await lessonSources(this.db,userID,subjectID,firstGoal,settings.sourceIDs,active)).pin;
      if (firstGoal && !settings.sourceIDs.length) {
        const material = await this.material(this.db, userID, subjectID, firstGoal);
        if (material) next.material = material;
      }
      if (challengedLive !== null) observations.length = 0;
      if (next.lastLiveVersion) {
        // A delegated tool request may already have been captured as speech.
        // Its response belongs to the tool but the student spoke only once.
        const last = lesson.history.at(-1);
        if (last?.live && last.role === "student" && last.text === turn.message && turn.action === "voice") {
          next.history = next.history.filter(m => !(m.role === "student" && m.version === version));
        }
        const anchor = lesson.history.findLast(m => !m.live && m.role === "tutor");
        next.history = boundedHistory(next.history.some(m => !m.live && m.role === "tutor") ? next.history :
          [anchor ?? { ...next.current.prompt, role: "tutor", action: "restore" }, ...next.history], next.current.prompt.version);
      }
      if (replacement !== null) {
        const { correctionRecovery: _older, ...before } = saved;
        next.correctionRecovery = { version, before };
      }
      return async tx => {
        const locked = requireValue((await tx.select().from(tutorSessions).where(sessionWhere(userID, id)).for("update"))[0]);
        available(locked, turn.expectedVersion, reviewing);
        if (action === "challenge" && turn.challenge?.part) {
          await withdrawPart(tx, userID, id, turn.challenge.version, turn.challenge.criterionID);
        }
        if (action === "challenge" && turn.challenge?.targetSessionID) {
          await withdrawApplication(tx, userID, id, turn.challenge.version, turn.challenge.targetSessionID, turn.challenge.criterionID);
        }
        if (challengedLive !== null && !(await withdrawLiveReview(tx, userID, id, challengedLive, "withdrawn")).length) {
          throw new DomainError("TUTOR_OBSERVATION", "This observation isn't active.", 409);
        }
        if (reply || settings.reading) await checkObjective(tx, userID, subjectID, next);
        if (turn.addReading) {
          if (!settings.reading || !next.sourcePin || !objective.reading || objective.reading.additional ||
              objective.reading.kind === "question" || readingClosed(locked,lesson)) throw additionUnavailable();
          const { id, version } = turn.addReading;
          const resolve = readingResolver(tx,userID,subjectID);
          const updated = await resolve(settings.reading,{ id,version }).catch(error => {
            if (error instanceof DomainError && error.code === "TUTOR_STALE") throw additionUnavailable();
            throw error;
          });
          // A picked reading can extend, never silently replace the prior scope.
          if (hash(updated.items.slice(0,-1)) !== objective.version) throw stale();
          next.objective = readingGoal(updated);
          next.sourcePin = { ...next.sourcePin, proof:hash(next.objective), items:updated.items };
        }
        if (action === "save" && turn.sharedGraph) await captureSharedGraph(tx, this.ai.vault, this.diagnostics, locked, next, turn);
        active.throwIfAborted();
        if (action === "finish" && !row.finished && next.enrolledForReview === "onVoice" &&
            !next.history.some(m => m.live) && await this.recordings.releaseUnused(tx, userID, subjectID, next.liveRoot ?? id, id)) {
          delete next.enrolledForReview;
        }
        const values = { state: jsonObject(next), finished: row.finished || action === "finish", version, updatedAt: new Date(),
          objectiveId: next.objective.id, objectiveVersion: next.objective.version };
        await tx.update(tutorSessions).set(values).where(sessionWhere(userID, id));
        if (action === "finish" && !row.finished) await queuePlanning(tx, row, id, next);
        if (action !== "save") {
          const recognition = next.recognitions?.find(r => r.version === version) ?? null;
          const payload: JSONObject = jsonObject({
            messages: additions, episodeID: current.episodeID, caseKind: current.caseKind, detour: lesson.detour,
            detourOrigin: next.detourOrigin ?? lesson.detourOrigin ?? null,
            helped: reply?.helpedCriterionIDs ?? [], suggestion: next.suggestion, assistanceBefore: supportBefore(lesson, turn),
            preferences: turn.preferences ?? null, work: turn.work, nextBoard: reply?.board ?? null,
            inputAction: turn.action, move: reply?.move ?? action, recognition, deferGap: turn.deferGap ?? null,
            sample: recognition || (observations.length && action !== "challenge") ?
              taskSample(current.board, heard.question, !heard.spoken && current.instructionActive !== false) : null,
            targets: current.targetCriterionIDs ?? objective.criteria.map(c => c.id), nextTargets: next.current.targetCriterionIDs ?? [],
            boardEvidence: current.boardEvidenceCriterionIDs ?? [], nextBoardEvidence: next.current.boardEvidenceCriterionIDs ?? [],
            probedCriterionID: reply?.probeCriterionID ?? null,
            pointer: reply?.pointer ?? null, edit: reply?.edit ?? null,
            retiredVoice: turn.undoCorrection ? turn.expectedVersion : turn.interruptedVoice || replacement ? correctedVersion : null,
            disputed: turn.challenge ?? null,
          });
          await tx.insert(tutorTurns).values({ userId: userID, subjectId: subjectID, sessionId: id, version,
            objectiveId: next.objective.id, objectiveVersion: next.objective.version, boardId: current.board.id, action, payload, observations });
          if (locked.diagnosticCaptureId && row.diagnosticCaptureId === locked.diagnosticCaptureId) {
            const change = reply?.edit ? " · " + reply.edit.kind :
              current.board.id !== next.current.board.id ? " · changed board" : " · same board";
            const helped = reply?.helpedCriterionIDs.length ?? 0;
            await this.diagnostics.record(tx, locked, version, current.board.id, [
              ...(tracesLesson(settings.voiceVersion) && !settings.sourceIDs.length && !("pendingGoal" in lesson) ? [{
                kind: "learning" as const, text: "Saved lesson turn · " + action,
                trace: jsonObject({ episodeID: current.episodeID, objectiveID: objective.id, objectiveVersion: objective.version,
                  action, question: heard.question, questionVersion: heard.questionVersion, uncertain: heard.uncertain,
                  assigned: payload.targets, assistedBefore: payload.assistanceBefore, supportBefore: current.support ?? {},
                  assistanceInReply: payload.helped, recognition, observations, retiredVoice: payload.retiredVoice,
                  disputed: payload.disputed, replySource: reply ? replySource : null, nextTargets: payload.nextTargets }),
              }] : []),
              ...additions.map(m => ({ kind: m.role === "student" ? "submitted" as const : "response" as const, text: m.text })),
              { kind: "decision", text: [turn.action, cue, action !== turn.action ? action : null, reply?.move].filter(Boolean).join(" → ")
                + change + (helped ? " · help given for " + helped + (helped === 1 ? " criterion" : " criteria") : "")
                + (replacement !== null ? " · corrected the previous transcript" : turn.interruptedVoice ? " · interrupted reply withdrawn" : "") },
              ...(reply?.recognition ? [{ kind: reply.recognition.kind === "understood" ? "recognition" as const : "revisit" as const,
                text: reply.recognition.summary + "\n“" + reply.recognition.evidence + "”\n" + reply.recognition.nextStep }] : []),
              ...(reply?.pointer ? [{ kind: "focus" as const, text: "Tutor indicated " + reply.pointer.kind + " " + (reply.pointer.index + 1) + "." }] : []),
              ...observations.map(o => ({ kind: "assessment" as const, text: action === "challenge" ? "Excluded an earlier observation." :
                [o.result, o.assisted ? "with help" : null, o.reason, o.evidence].filter(Boolean).join(" · ") })),
            ]);
            if (next.current.board.id !== current.board.id) {
              await this.diagnostics.record(tx, locked, version, next.current.board.id, [
                { kind: "board", text: diagnosticBoard(next.current.board, !!next.current.groupCheck) },
              ]);
            }
          }
        }
        const ink = action === "save" && !next.settings.sourceIDs.length
          ? graphInk(next.current.board, next.current.work) : undefined;
        return { sessionID: id, version, ...(ink && { graphInk: ink }) };
      };
    });
  }

  async voice(userID: string, id: string, version: number, sdp: string, signal: AbortSignal, greet = false, natural = false,
    dcid?: number, planMode?: "staged" | "focused" | "local", illustrations = false, resume = false,
    voiceOptions?: TutorVoiceOptions, recording?: RecordingHandshake, sketchControls = false) {
    signal.throwIfAborted();
    if (dcid !== undefined && (!natural || dcid !== liveChannelID)) {
      throw new DomainError("INVALID_TUTOR_OFFER", "The voice channel changed. Reopen this session.");
    }
    const start = performance.now();
    // Validate the active task once in a coherent snapshot. Recaps, samples,
    // previous steps and pending assessments are not needed to connect.
    let trace: { revisionID: string; decisions: BriefTrace; phase: string | null } | undefined;
    const { row, lesson, plan, reuse = false } = await this.db.transaction(async tx => {
      const row = await this.session(userID, id, tx);
      available(row, version);
      const lesson = storedLesson(row), { settings, objective } = lesson;
      if (settings.sourceIDs.length) throw restrictedVoice();
      const checked = await checkObjective(tx, userID, row.subjectId, lesson);
      if (!natural) return { row, lesson, plan: null };
      // This snapshot prepares a new peer. Its first authenticated write
      // also retires orphaned requests on the stored lesson.
      retireVisualRequests(lesson);
      if ("pendingGoal" in lesson) return { row, lesson,
        plan: usesLiveTeacher(settings.voiceVersion) ? lessonNotes(checked, id, [], null, null) :
          settings.voiceVersion === "c21" ? c21.livePlan(lesson) : livePlan(lesson) };
      if (tracesLesson(settings.voiceVersion) && diagnosticStatus(row).enabled) {
        trace = { revisionID: checked.revisionID, decisions: new BriefTrace(), phase: null };
      }
      // The launch response has already computed this exact plan. Reuse
      // it on the phone only for a pristine, freshly opened lesson. No
      // user-supplied policy, permissions or objectives are accepted.
      if (planMode === "local" && greet && version === 1 && lesson.history.length === 1 && canDeferOpening(lesson) &&
          !lesson.suggestion && !lesson.suspended && !lesson.detour && !lesson.liveRoot &&
          !settings.continueFrom && !settings.question && !lesson.current.draft.trim() &&
          Date.now() - row.createdAt.getTime() < 15_000) {
        return { row, lesson, plan: null, reuse: true };
      }
      if (settings.reading) return { row, lesson, plan: lessonNotes(checked, id, [], null, null) };
      const evidence = await attempts(tx, userID, { subjectID: row.subjectId, sourceIDs: settings.sourceIDs, objective });
      const { turn, offer, stopping } = await this.liveOffer(tx, row, lesson, true);
      const state = objectiveState(evidence, objective);
      if (usesLiveTeacher(settings.voiceVersion)) {
        const earlier = lesson.liveRoot && lesson.guide ? await guidedSessionSummary(tx, row, lesson, true) : null;
        const ending = finalExchange(lesson);
        return { row, lesson, plan: lessonNotes(checked, id, evidence, state, offer, earlier?.recap, trace?.decisions,
          !!stopping || ending === "inviting" || ending === "declined") };
      }
      const progress = dialogueProgress(lesson, state, id, settings.voiceVersion === "c21" ? "c21" : undefined);
      const phase = teachingPhase(lesson, evidence.filter(item => item.sessionID === id), !offer && !turn, progress);
      if (settings.voiceVersion === "c21") {
        if (trace) trace.phase = phase;
        return { row, lesson, plan: c21.livePlan(lesson, state, difficultyGuidance(evidence, objective), offer, true, progress, phase, trace?.decisions) };
      }
      const earlier = lesson.liveRoot && lesson.guide ? await guidedSessionSummary(tx, row, lesson, true) : null;
      return { row, lesson, plan: livePlan(lesson, state, offer, true, phase, earlier?.recap) };
    }, readOnly);
    signal.throwIfAborted();
    const { settings, current } = lesson;
    const opening = greet && version === 1 && (natural || current.board.kind === "prompt") &&
      lesson.history.length === 1 && !lesson.suggestion && !lesson.suspended && !lesson.detour &&
      !lesson.liveRoot && !settings.continueFrom && !settings.question && !current.draft.trim();
    const receiptToken = natural ? liveReceipt(this.ai.vault, row, lesson) : null;
    const resuming = resume && natural && !opening;
    const heard = liveContext(lesson);
    // A reconnect can happen after the givens but before the question.
    // Keep the active presentation separate from assessment history.
    const display = natural && !opening ? voiceDisplay(lesson) : null;
    const setup = display?.page?.setupOnly && !display.retired ? display.page.text : null;
    const deferPlan = !!planMode && opening && natural && !("pendingGoal" in lesson) && canDeferOpening(lesson);
    // On reconnect the focus goes straight into Live, but only the phone
    // receives the reserved question. Never release it for a thinking pause.
    const focused = (planMode === "focused" || planMode === "local") && natural;
    const language = "pendingGoal" in lesson ? undefined : reviewLanguage({ objective: lesson.objective, history: heard.history });
    const openingContext = settings.reading || usesLiveTeacher(settings.voiceVersion) ? openingNotes :
      settings.voiceVersion === "c21" ? c21.openingReference : openingReference;
    const notes = deferPlan ? openingContext(lesson) : !plan ? "" : focused ? plan.focus : liveBrief(plan);
    // A starting concept can be the answer to a classification question.
    // The wider title frames the greeting. Private notes retain the target.
    const topic = opening && natural && settings.mode === "topic" && usesLiveTeacher(settings.voiceVersion)
      ? (uses022Teaching(settings.voiceVersion) && lesson.guide?.title) ||
        lesson.guide?.startTopic || lesson.guide?.title || lesson.objective.title : undefined;
    const introduction = topic && !("pendingGoal" in lesson) ? courseIntroduction(lesson) : undefined;
    const brief = topic ? "Topic " + JSON.stringify(topic) + "\n" +
      (introduction ? "Opening context " + JSON.stringify(introduction) + "\n" : "") + notes : notes;
    const course = lesson.sourcePin && !lesson.suspended && !lesson.detour && !("pendingGoal" in lesson)
      ? await lessonSources(this.db,userID,row.subjectId,lesson.objective,settings.sourceIDs,signal,lesson.sourcePin,current.targetCriterionIDs)
      : undefined;
    const planned = performance.now();
    const voiceVersion = settings.voiceVersion ?? "baseline";
    const connection = await this.ai.createTutorVoiceSession(userID, sdp, {
      opening, resuming, natural, voiceVersion, guided: Boolean(lesson.guide), brief, shortOpening: deferPlan,
      ...(settings.reading && { readingLesson: true, readingOpening: readingOpening(lesson.objective) }),
      ...((opening || resuming) && offerFirstCase(lesson) && { firstCase: true }),
      ...(course?.evidence && { courseSources: course.evidence }),
      ...(course?.image && { courseFigure: "data:image/jpeg;base64," + course.image.toString("base64") }),
      ...(opening && lesson.introducePrerequisite && { introducePrerequisite: true }),
      illustrations: illustrations && natural && lesson.selection.funding === "chatgpt" &&
        Boolean(lesson.selection.connectionID) && !("pendingGoal" in lesson),
      workspaceControls: settings.workspaceControls === true && settings.activityControls === true,
      sketchControls: natural && sketchControls && !settings.sourceIDs.length,
      language: language ?? null,
      topic: lesson.guide?.title ?? null,
      objective: "pendingGoal" in lesson ? "Hear the learner's own problem. They may also show it by camera or photo." : lesson.objective.title,
      mode: settings.mode, scope: settings.scope, practice: settings.practice,
      question: settings.question, feedback: settings.feedback, detour: lesson.detour,
      board: describeWork(current.board, current.work), currentPrompt: setup ?? heard.question,
      instructionActive: !setup && !heard.spoken && current.instructionActive !== false,
      history: heard.history,
    }, signal, dcid, voiceOptions, settings.reading ? this.readingCheck(row,lesson) : undefined);
    // A recorder failure must never abandon a billable peer or trigger a
    // second handshake. Missing consent on this device skips the attachment.
    const recordingAttached = await this.recordings.capture.connect(userID, row.subjectId, lesson.liveRoot ?? row.id,
      row.id, connection.sessionID, recording).catch(() => {
        process.stderr.write('{"event":"tutor_recording_attach_failed"}\n');
        return false;
      });
    // The local identifier is issued only after admission. Neither it nor
    // the diagnostic trace is included in the Live request or saved lesson.
    const diagnosticHandshakeID = trace ? randomUUID() : null;
    if (trace && diagnosticHandshakeID) this.diagnostics.observe(row, {
      ...trace, lesson, plan, handshake: { id: diagnosticHandshakeID, brief, prompt: heard.question,
        model: connection.model, contextBytes: connection.contextBytes,
        routing: reuse ? "local launch plan" : deferPlan ? "deferred plan" : focused ? "focus at connection" : "combined brief" },
    });
    return { ...connection, opening: opening || resuming, natural, voiceVersion, ...voiceProtocol(voiceVersion),
      receiptToken, reusedPlan: reuse, workspaceIncluded: true,
      ...(recording && { recordingAttached }),
      ...(focused && !deferPlan && plan?.practice && { heldPractice: plan.practice, practiceAfterHelp: plan.afterHelp }),
      ...(focused && !deferPlan && plan?.record && { lessonRecord: plan.record }),
      ...(diagnosticHandshakeID && { diagnosticHandshakeID }),
      ...(deferPlan && plan ? focused ? { openingPlan: plan } : { deferredPlan: liveBrief(plan) }
        : focused && plan?.transition ? { heldTransition: plan.transition, ...(plan.application && { heldApplication: plan.application }) }
        : focused && plan?.synthesis ? { heldSynthesis: plan.synthesis }
        : focused && plan?.application ? { heldApplication: plan.application } : {}),
      planMs: Math.round(planned - start),
      admissionMs: Math.round(performance.now() - planned) };
  }
}
