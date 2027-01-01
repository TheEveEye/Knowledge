import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AISelection, Evidence, JSONObject, LearningObjective } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import { mutationSchema, selectionSchema, uuid } from "./structured.js";
import { boardSnapshot, boardWorkSchema, describeWork, initialWork, problemGraphSchema, validateWork,
  type BoardSnapshot, type TutorBoard, type TutorBoardWork } from "./tutor-board.js";
import { differentApplication, requestedSkill } from "./tutor-conversation.js";
import { questionFacts } from "./tutor-dialogue.js";
import { spokenClues } from "./tutor-live-support.js";
import type { Thinking } from "./tutor-reasoning.js";
import type { TutorReply } from "./tutor-teaching.js";
import type { GuidedTopic } from "./tutor-topic-guide.js";
import type { TutorMaterial } from "./tutor-material.js";
import type { LessonResources } from "./tutor-resources.js";
import { tutorSelection } from "./tutor-model.js";
import { liveTeacherVersions } from "./tutor-version.js";
import type { PreparedLesson } from "./tutor-planning.js";

const text = (size: number) => z.string().max(size).refine(s => s.isWellFormed() && !s.includes("\0"));
const key = z.string().regex(/^[a-f0-9]{64}$/);
const focus = z.strictObject({
  topicID: uuid.nullable(), conceptID: uuid.nullable(), objectiveID: key.nullable(),
  sourceIDs: z.array(uuid).max(12).refine(ids => new Set(ids).size === ids.length).transform(ids => ids.sort()),
});
const style = z.strictObject({
  scope: z.enum(["required", "further", "explore"]), practice: z.enum(["consolidate", "adaptive", "stretch"]),
  feedback: z.enum(["direct", "perspective", "supportive"]),
});
const reading = z.strictObject({ id: uuid, version: key }).optional();
const noCurriculum = (value: z.output<typeof focus>) =>
  !value.topicID && !value.conceptID && !value.objectiveID && !value.sourceIDs.length;
export const tutorCatalogSchema = focus.extend({ query: text(3000), reading, previewReading:z.literal(true).optional() })
  .refine(value => value.reading ? noCurriculum(value) && !value.query : !value.previewReading);
export const tutorStartSchema = focus.extend({
  ...style.shape, operationID: uuid, selection: selectionSchema, mode: z.enum(["topic", "problem", "gaps"]),
  question: text(3000).transform(s => s.trim()), gapCriterionID: key.nullable(),
  reading,
  // A client that previewed the book can require those exact passages.
  readingVersion: key.optional(),
  // A link from a section to one verified skill. This selects a goal,
  // never grants permission to use the section as evidence.
  skill: z.strictObject({ id: uuid, version: key, objectiveVersion: key }).optional(),
  askByVoice: z.literal(true).optional(),
  // Frozen at launch. Live reconnects and guided handoffs inherit it.
  voiceVersion: z.enum([...liveTeacherVersions, "c21", "baseline", "experimental", "c30"]).optional(),
  guidedTopic: z.literal(true).optional(),
  curveControls: z.literal(true).optional(),
  activityControls: z.literal(true).optional(),
  workspaceControls: z.literal(true).optional(),
  continueFrom: uuid.optional(),
  diagnostics: z.boolean().optional(),
  audioReview: z.union([z.literal(true), z.literal("onVoice")]).optional(),
  sketch: boardWorkSchema.shape.strokes.min(1).optional(),
  graph: problemGraphSchema.optional(),
}).refine(value => (!value.audioReview || !value.sourceIDs.length)
  && (!value.readingVersion || !!value.reading)
  && (!value.reading || (value.mode === "topic" && noCurriculum(value) && !value.question && !value.guidedTopic && !value.continueFrom && !value.gapCriterionID))
  && (!value.skill || (value.mode === "topic" && !!value.objectiveID && !value.topicID && !value.conceptID &&
    !value.sourceIDs.length && !value.guidedTopic && !value.continueFrom && !value.question))
  && (!value.askByVoice || (value.mode === "problem" && !value.question && !value.sourceIDs.length))
  && (!value.guidedTopic || (value.mode === "topic" && !value.continueFrom && !value.question && !value.gapCriterionID))
  && (!(value.sketch || value.graph) || value.mode === "problem") && (!value.continueFrom || (value.mode === "topic" && Boolean(value.objectiveID)))
  && (value.mode === "gaps" ? Boolean(value.objectiveID && value.gapCriterionID) : !value.gapCriterionID));
export const tutorTurnSchema = mutationSchema.extend({
  action: z.enum(["ask", "answer", "check", "voice", "hint", "explain", "next", "detour", "stay", "return",
    "restore", "finish", "save", "challenge", "preferences", "later", "showStep"]),
  boardID: uuid, work: boardWorkSchema, message: text(6000).transform(s => s.trim()).default(""),
  draft: text(6000).optional(), liveAssistance: z.boolean().default(false),
  sharedGraph: z.strictObject({ streamID: uuid, receiptToken: z.string().min(20).max(2048) }).optional(),
  addReading: reading.unwrap().extend({ reviewed:z.literal(true) }).optional(),
  challenge: z.strictObject({ version: z.number().int().positive(), criterionID: key, targetSessionID: uuid.optional(),
    part: z.literal(true).optional() }).refine(c => !(c.part && c.targetSessionID)).optional(),
  preferences: style.optional(),
  deferGap: key.optional(),
  interruptedVoice: z.literal(true).optional(),
  undoCorrection: z.literal(true).optional(),
  preview: z.literal(true).optional(), proposal: z.string().min(20).max(200_000).optional(),
}).refine(t => !t.sharedGraph || t.action === "save" && !t.message && !t.draft)
  // Adding a reading saves the whole workspace. Require the current
  // draft (including an intentional clear) so omission cannot erase it.
  .refine(t => !t.addReading || t.action === "save" && t.draft != null &&
    !t.message && !t.sharedGraph && !t.challenge && !t.preferences)
  .refine(t => t.action !== "showStep" || !t.message && !t.draft && !t.preferences && !t.challenge)
  .refine(t => !t.preview && !t.proposal || t.action === "voice" && !(t.preview && t.proposal))
  .refine(t => !t.interruptedVoice || t.action === "restore")
  .refine(t => !t.undoCorrection || t.interruptedVoice === true)
  .refine(t => (t.action === "later") === Boolean(t.deferGap))
  .transform(t => ({ ...t, draft:t.draft ?? "" }));
export type TutorStart = z.output<typeof tutorStartSchema>;
export type TutorTurn = z.output<typeof tutorTurnSchema>;
export type TutorSettings = Omit<TutorStart, "operationID" | "selection" | "objectiveID" | "skill" | "readingVersion" |
  "sketch" | "graph" | "diagnostics" | "audioReview" | "askByVoice">;
type Prompt = { version: number; text: string; citations: Evidence[]; supplemental: boolean };
type Support = "notes" | "hint" | "explanation" | "practice" | "step" | "comparison" | "slope" | "clue";
type SupportByCriterion = Record<string, Support[]>;
type DetourOrigin = { criterionID: string; reason?: string };
type Visual = {
  board: TutorBoard; work: TutorBoardWork; prompt: Prompt;
  // Learner drafts from earlier lines are for display only. Keep them out
  // of the board specification, the current field and grading witnesses.
  stepResponses?: Record<string, string>;
  supportingGraph?: TutorBoard;
  lastShared?: BoardSnapshot;
  targetCriterionIDs?: string[];
  firstCase?: true;
  boardEvidenceCriterionIDs?: string[];
  constructionCriterionIDs?: string[];
  lineCheck?: TutorReply["lineCheck"];
  groupCheck?: TutorReply["groupCheck"];
  checkedConstruction?: { version: number; streamID: string; promptVersion: number; contextVersions?: number[]; prior?: BoardSnapshot };
  boardCases?: TutorReply[];
  instructionActive?: boolean;
  lastSubmission: { fingerprint: string; version: number } | null;
  // When auto-advancing, make the preceding task recoverable without
  // permitting a representation change to wash away assistance.
  priorTask?: { episodeID: string; caseKind: TutorReply["caseKind"]; draft: string; assistedCriterionIDs: string[];
    support?: SupportByCriterion; probed: boolean; wrapped?: boolean };
};
type Activity = Visual & {
  episodeID: string; caseKind: TutorReply["caseKind"]; draft: string; previous: Visual | null; assistedCriterionIDs: string[];
  continuationVersion?: number;
  support?: SupportByCriterion;
  exposures?: { task: string; support: SupportByCriterion }[];
  probed?: boolean;
  probedCriterionID?: string | null;
  wrapped?: boolean;
};
export type Recognition = NonNullable<TutorReply["recognition"]> & {
  originalApplications?: string[];
  thinkingByCriterion?: Record<string, Thinking>;
  version: number; episodeID: string; assisted: boolean; caseKind: TutorReply["caseKind"];
  assistedCriterionIDs: string[];
  support?: Support[];
  supportByCriterion?: SupportByCriterion;
};
export type SpokenDelivery = {
  question: string; lead: string; unanswered: boolean; present?: boolean;
};
export type TopicBoundary = {
  streamID: string; promptVersion: number; phraseIDs: string[];
  // Older saved sessions only have the three fields above.
  transitionID?: string; anchorVersion?: number; anchorEndMs?: number;
  mayRepair?: boolean; repairVersion?: number;
  // Only a question the server actually verified can own earlier work.
  delivery?: SpokenDelivery & { version: number; phraseID: string; revision: number; endMs: number };
};
type Message = Prompt & { role: "student" | "tutor"; action: string; copiedFrom?: number;
  live?: { phraseID: string; streamID: string; revision: number; startMs: number; endMs: number;
    releasedTransitionID?: string; requestedVisual?: boolean;
    // Start of a current-task follow-up after a withdrawn announcement.
    // The full caption remains intact for corrections and help accounting.
    currentQuestionAt?: number;
    // A revision displaced a spoken task. Keep the end of its verbatim
    // prefix for context, or null if the question itself was removed.
    displacedQuestionEnd?: number | null;
    visualAnchor?: { length: number; receipts: { version: number; revision: number }[] };
    visualOutcome?: "shown" | "unavailable" | "cancelled";
    visualOnly?: boolean;
    // Hash of the exact arrangement the learner presented for feedback.
    // Independent of whether other words in the utterance were usable.
    presentedGroups?: string;
    visibleStep?: { boardID: string; index: number; count: number };
    confirmationOverlap?: true;
    displayedCheckVersion?: number;
    // Frozen once at a proposed handoff. A later worker receipt cannot
    // interrupt a reply or undo a question the learner already heard.
    checkpoint?: { answer: number; kind: "reason" | "apply" | "verify" | "step" };
    uncertain: boolean; promptVersion?: number; withdrawn?: boolean;
    // A clear learner utterance can answer a control question even if
    // the academic task is uncertain. Never use this to unlock evidence.
    clearSpeech?: true;
    cleanTail?: string; cleanTailAfterMs?: number; visual?: boolean; blocked?: boolean; heldForTransition?: boolean;
    endedWithConnection?: boolean; continued?: { version: number; streamID: string; prefixLength: number };
    acknowledgments?: { text: string; startMs: number; endMs: number }[] } };
export type TutorLesson = {
  preparation?: PreparedLesson;
  // A deleted review must never silently become a transcript assessment.
  enrolledForReview?: true | "onVoice";
  settings: TutorSettings; selection: AISelection; objective: LearningObjective; current: Activity; history: Message[];
  // Reviewed teaching aids are a snapshot for this lesson, never part of
  // the evidence or identity of the objective itself.
  material?: TutorMaterial;
  // A launch-time cue for an unfamiliar prerequisite, never a learner rating.
  introducePrerequisite?: true;
  resources?: LessonResources;
  sourcePin?: import("./lesson-sources.js").SourcePin;
  suspended: Activity | null; detour: string | null; suggestion: TutorReply["suggestion"]; declined: string[];
  detourOrigin?: DetourOrigin;
  recognitions?: Recognition[];
  resumePrompt?: Prompt;
  earlierTasks?: string[];
  topicTrail?: string[];
  guide?: GuidedTopic;
  // Crossing into another topic requires a reply to the spoken invitation.
  courseInvitation?: import("./tutor-course-invitation.js").CourseInvitation;
  // The tutor may cover the next objective without asking permission. The
  // exact activity and its source proof are fixed before it is introduced.
  guidedNext?: {
    preparation?: PreparedLesson;
    objectiveID: string; objectiveVersion: string; proof: string; topic: string; guidedPrompt: string;
    opening: TutorReply;
    material?: TutorMaterial;
    // Future ideas orient the conversation. Only the single verified
    // opening above can be matched or committed as a transition.
    bridge?: string;
    outlook?: { topic: string; focus: string; bridge: string }[];
  };
  // A single Live peer can cover several objectives within one lesson.
  liveRoot?: string;
  // A verified, spoken opening may belong to the tail of the previous
  // record. It proves which task was heard, never that it was answered.
  spokenOpening?: { streamID: string; endMs: number; episodeID?: string; lead?: string; previousFeedback?: number[] };
  // While a spoken transition is waiting for its commit, follow-ups
  // must not be assessed against the obsolete task.
  spokenBoundary?: TopicBoundary;
  // Only a server-confirmed handoff can nominate an earlier workspace.
  previousBoardSessionID?: string;
  lastLiveVersion?: number;
  // The transcript window can roll past an invitation or a case setup.
  // Never use this presentation state for answer attribution.
  voiceDisplay?: {
    boardID: string; promptVersion: number; version: number;
    retired?: true; question?: { text: string; sameCase: boolean }; givens?: string;
    // One sheet per case. Follow-up questions can change version without
    // replacing its ink or drawing. Null means the original prepared task.
    page?: { version: number; text: string; phraseID: string; setupOnly?: true; reference?: string } | null;
  };
  // Present only between opening an empty voice problem and hearing the
  // student's actual question. Null means Tutor may choose within the scope.
  pendingGoal?: string | null;
  // Only the most recent spoken turn is recoverable. Never nest snapshots.
  voiceRecovery?: {
    version: number; messageVersion?: number; current: Activity; suspended: Activity | null; detour: string | null;
    detourOrigin?: DetourOrigin;
    suggestion: TutorReply["suggestion"]; declined: string[]; resumePrompt?: Prompt;
    recognitions: Recognition[]; earlierTasks: string[];
    pendingGoal?: string | null; objective?: LearningObjective; settings?: TutorSettings;
  };
  // A correction may itself be interrupted during the commit. This single
  // snapshot restores the last confirmed answer. Manual transcript editing
  // still restores its underlying question. Never retain a chain of copies.
  correctionRecovery?: { version: number; before: Omit<TutorLesson, "correctionRecovery"> };
};

function prompt({ text, citations, supplemental }: TutorReply, version: number): Prompt {
  return { version, text, citations, supplemental };
}

// Keep only the kinds of help made available on this particular attempt.
// Never infer which one caused the student to succeed. Use fresh objects so
// an interruption or a return to a previous task restores the same history.
function withSupport(previous: SupportByCriterion = {}, ids: string[], kind: Support): SupportByCriterion {
  const updated = { ...previous };
  for (const id of ids) updated[id] = [...new Set([...(previous[id] ?? []), kind])];
  return updated;
}

// The assigned facts, before any response. Ignore display IDs, zoom,
// annotations, pointer, layout and the student's current edits.
function givens(board: TutorBoard) {
  const { kind, items, points, edges, columns, rows, plot, ui } = board;
  return hash([kind, items, points.map(p => [p.x, p.y]), edges, columns, rows, plot?.curves ?? [],
    ui?.workspace ?? (ui ? [ui.pieces, ui.groups, ui.links, ui.fields] : null)]);
}

function exerciseKey(board: TutorBoard, question: string) {
  // For a construction the diagram carries the givens. A verbal follow-up
  // with no new values cannot create another construction.
  const prompt = questionFacts(question);
  const facts = board.kind === "graph" || board.kind === "activity" || board.kind === "table"
    ? prompt.filter(word => /^[\d+\-×÷*/=<>^%√±≤≥≠]/u.test(word)) : prompt;
  return hash([givens(board), facts]);
}

export function taskSample(board: TutorBoard, prompt: string, instructionActive: boolean) {
  return { board, prompt, instructionActive, exerciseKey: exerciseKey(board, instructionActive ? board.instructions : prompt) };
}

function taskKeys({ board, prompt, instructionActive }: Visual, includeLegacy = false) {
  const instructions = instructionActive === false ? [board.instructions, prompt.text] : [board.instructions];
  const keys = new Set(instructions.map(text => exerciseKey(board, text)));
  if (includeLegacy) {
    // Read old exposures without consuming two slots per new exercise.
    const saved = [board.kind, board.items, board.points.map(p => [p.x, p.y]), board.edges, board.rows, board.columns,
      ...(board.plot ? [board.plot] : []), ...(board.ui ? [board.ui] : [])];
    for (const text of instructions) keys.add(hash([saved, text.normalize("NFC").trim().replace(/\s+/gu, " ")]));
  }
  return keys;
}

// Older sessions kept the previous case, but reset every criterion when
// launching the next one. Recover only known help for unrelated skills.
function inheritedHelp(task: Activity): SupportByCriterion {
  const prior = task.exposures ? undefined : task.previous?.priorTask;
  if (!prior) return {};
  return Object.fromEntries(prior.assistedCriterionIDs.filter(id => !task.targetCriterionIDs?.includes(id))
    .map(id => [id, prior.support?.[id] ?? []]));
}

function carryHelp(task: Activity, id: string, kinds: Support[]) {
  if (!task.assistedCriterionIDs.includes(id)) task.assistedCriterionIDs = [...task.assistedCriterionIDs, id];
  task.support = { ...task.support, [id]: [...new Set([...kinds, ...(task.support?.[id] ?? [])])] };
}

function priorSupport(current: Activity) {
  const history = current.exposures ?? [];
  if (!current.assistedCriterionIDs.length) return history;
  // Keep the ID even for a legacy session with no specific help labels.
  const support = Object.fromEntries(current.assistedCriterionIDs.map(id => [id, current.support?.[id] ?? []]));
  const keys = taskKeys(current);
  return [...history.filter(item => !keys.has(item.task)), ...[...keys].map(task => ({ task, support }))].slice(-16);
}

function usePriorSupport(task: Activity) {
  if (!task.exposures?.length) return;
  const keys = taskKeys(task, true);
  for (const previous of task.exposures) {
    if (!keys.has(previous.task)) continue;
    for (const [id, kinds] of Object.entries(previous.support)) carryHelp(task, id, kinds);
  }
}

// Launching a case for B cannot erase a clue already given for A. A later
// step may come back to A, even when it wasn't a target of the new case.
function beginCase(previous: Activity, next: Activity) {
  next.exposures = priorSupport(previous);
  const earlier = [previous.board.instructions];
  if (previous.instructionActive === false) earlier.push(previous.prompt.text);
  // Two graphs or tables can require the same operation on new values.
  // This can be independent practice without establishing transfer.
  const changedGivens = next.board.kind === previous.board.kind && givens(next.board) !== givens(previous.board);
  const fresh = previous.episodeID !== next.episodeID &&
    (changedGivens || differentApplication(earlier, next.board.instructions));
  for (const id of previous.assistedCriterionIDs) {
    if (fresh && next.targetCriterionIDs?.includes(id) && !next.assistedCriterionIDs.includes(id)) continue;
    carryHelp(next, id, previous.support?.[id] ?? []);
  }
  usePriorSupport(next);
}

function supportKind(action: TutorTurn["action"], reply: TutorReply): Support {
  if (action === "showStep") return "step";
  if (reply.edit?.kind === "revealSlopes") return "slope";
  if (reply.edit?.kind === "addStep") return "step";
  if (reply.edit?.kind === "addRow") return "comparison";
  if (action === "hint") return "hint";
  if (action === "explain") return "explanation";
  return "clue";
}

function activity(board: TutorBoard, reply: TutorReply, version: number, strokes?: TutorBoardWork["strokes"]): Activity {
  const work = initialWork(board);
  if (strokes) work.strokes = strokes;
  return { board, work, lastShared: boardSnapshot(board, work, version), episodeID: board.id, caseKind: reply.caseKind, prompt: prompt(reply, version),
    draft: "", assistedCriterionIDs: reply.helpedCriterionIDs, targetCriterionIDs: reply.targetCriterionIDs,
    ...(reply.firstCase && { firstCase: true }),
    boardEvidenceCriterionIDs: reply.boardEvidenceCriterionIDs,
    ...(reply.constructionCriterionIDs && { constructionCriterionIDs: reply.constructionCriterionIDs }),
    ...(reply.lineCheck && { lineCheck: reply.lineCheck }),
    ...(reply.groupCheck && { groupCheck: reply.groupCheck }),
    ...(reply.boardCases?.length && { boardCases: reply.boardCases }),
    ...(reply.supportingGraph && { supportingGraph: reply.supportingGraph }),
    support: withSupport({}, reply.helpedCriterionIDs, "clue"),
    lastSubmission: null, previous: null };
}
function visual({ board, work, stepResponses, lastShared, prompt, lastSubmission, episodeID, caseKind, draft, assistedCriterionIDs, targetCriterionIDs, support,
  boardEvidenceCriterionIDs, constructionCriterionIDs, lineCheck, groupCheck, checkedConstruction, boardCases, supportingGraph,
  probed, wrapped, instructionActive }: Activity, task = false): Visual {
  return { board, work, prompt, lastSubmission, instructionActive: instructionActive !== false,
    ...(stepResponses && board.progression && { stepResponses }),
    ...(lastShared ? { lastShared } : {}),
    ...(targetCriterionIDs ? { targetCriterionIDs } : {}), boardEvidenceCriterionIDs: boardEvidenceCriterionIDs ?? [],
    ...(constructionCriterionIDs && { constructionCriterionIDs }), ...(lineCheck && { lineCheck }),
    ...(groupCheck && { groupCheck }),
    ...(checkedConstruction && { checkedConstruction }), ...(boardCases && { boardCases }),
    ...(supportingGraph && { supportingGraph }),
    ...(task ? { priorTask: { episodeID, caseKind, draft, assistedCriterionIDs, support: support ?? {},
      probed: Boolean(probed), wrapped: Boolean(wrapped) } } : {}) };
}
function messages(action: string, version: number, student: string, reply: Prompt, spoken = false): Message[] {
  const result: Message[] = [];
  if (student) result.push({ action: spoken ? "voice" : action, version, role: "student", text: student, citations: [], supplemental: false });
  result.push({ ...reply, action, version, role: "tutor", ...(reply.version === version ? {} : { copiedFrom: reply.version }) });
  return result;
}

/** Both the explicit "New example" action and a spoken handoff use the
 * same next exercise. Neither one needs inference to redraw the board. */
export function nextPreparedCase(lesson: TutorLesson) {
  const { current, objective } = lesson;
  const [reply, ...remaining] = current.boardCases ?? [];
  if (!reply?.board || reply.board.id === current.board.id || reply.objectiveID !== objective.id ||
      reply.board.kind !== "graph" || !reply.targetCriterionIDs.length ||
      !reply.targetCriterionIDs.every(id => objective.criteria.some(c => c.id === id && c.evidence.length))) {
    throw new DomainError("TUTOR_OFFER_EXPIRED", "The next board is no longer available.", 409);
  }
  return { ...reply, board: reply.board, boardCases: remaining };
}

// Restore the question that was actually on screen. The new presentation
// fences late speech from the abandoned transition. Preserve the same
// exercise, work, episode and all support already provided.
export function reaffirmQuestion(lesson: TutorLesson, version: number) {
  const additions = messages("restore", version, "", lesson.current.prompt);
  const next = { ...lesson, history: [...lesson.history, ...additions].slice(-40) };
  delete next.spokenBoundary;
  delete next.voiceRecovery;
  delete next.correctionRecovery;
  return { next, additions };
}

/** Install only an already verified question. Its presentation is a new
 * board revision, never an answer or a change to the learner's score. */
export function advancePreparedBoard(lesson: TutorLesson, version: number) {
  const { current } = lesson;
  const reply = nextPreparedCase(lesson);
  const upcoming = activity(reply.board, reply, version);
  beginCase(current, upcoming);
  upcoming.previous = visual(current, true);
  const additions = messages("next", version, "", upcoming.prompt);
  const next = { ...lesson, current: upcoming, history: [...lesson.history, ...additions].slice(-40),
    earlierTasks: [...(lesson.earlierTasks ?? []), current.board.instructions].slice(-8) };
  delete next.spokenBoundary;
  delete next.spokenOpening;
  delete next.voiceRecovery;
  delete next.correctionRecovery;
  return { next, additions };
}

// Retain the immutable turn and help already supplied. A learner may
// resubmit the disputed answer, even after switching boards or returning.
function challenge(activity: Activity, version: number): Activity {
  const revise = (item: Visual) => ({
    lastSubmission: item.lastSubmission?.version === version ? null : item.lastSubmission,
    prompt: item.prompt.version === version ? { ...item.prompt, text: item.board.instructions, citations: [] } : item.prompt,
  });
  const previous = activity.previous && { ...activity.previous, ...revise(activity.previous) };
  const updated = { ...activity, ...revise(activity), previous };
  if (activity.prompt.version === version) {
    updated.probedCriterionID = null;
    delete updated.continuationVersion;
  }
  return updated;
}

/** No teaching request or assessment is needed just to let the learner talk. */
export function problemOpening(objective: LearningObjective, sketch: boolean, graph: TutorBoard | null): TutorReply {
  const text = graph ? "What would you like to work out on this graph?" :
    sketch ? "What would you like to work out from your sketch?" : "What would you like to work through?";
  return {
    objectiveID: objective.id, text, move: "stay", caseKind: "practice", pointer: null, edit: null, probeCriterionID: null,
    board: graph ?? { id: randomUUID(), kind: sketch ? "canvas" : "prompt", title: "Your problem", instructions: text,
      axes: null, columns: [], rows: [], items: [], points: [], edges: [], showSlopes: false },
    targetCriterionIDs: [], boardEvidenceCriterionIDs: [], helpedCriterionIDs: [], assessments: [], recognition: null,
    suggestion: null, citations: [], supplemental: false,
  };
}

export function newLesson(input: TutorStart, objective: LearningObjective, reply: TutorReply): TutorLesson {
  if (!reply.board) throw new DomainError("INVALID_TUTOR_BOARD", "Tutor couldn't prepare an activity. Try again.", 502);
  const { selection, operationID: _operation, objectiveID, skill: _skill, readingVersion: _edition,
    askByVoice, sketch, graph: _graph, diagnostics: _diagnostics, audioReview: _review, ...settings } = input;
  if (!settings.sourceIDs.length) settings.voiceVersion ??= "c21";
  else delete settings.voiceVersion;
  const current = activity(reply.board, reply, 1, sketch);
  return { settings, selection: tutorSelection(selection), objective, current,
    ...(_review && { enrolledForReview: _review }),
    ...(input.mode === "problem" && !input.question ? { pendingGoal: objectiveID } : {}),
    history: messages("start", 1, input.question, prompt(reply, 1)),
    suspended: null, detour: null, suggestion: null, declined: [] };
}

function submission(turn: TutorTurn) {
  const { cells, points, selected, links } = turn.work;
  const original = [turn.boardID, turn.message, cells, points, [...selected].sort()];
  if (turn.work.canvas) return hash([...original, turn.work.canvas]);
  if (turn.work.activity) return hash([...original, turn.work.activity]);
  // Drawing the same arrows in a different order does not change the answer.
  return hash(links ? [...original, links.map(e => [e.from, e.to]).sort()] : original);
}

export function checkTurn(lesson: TutorLesson, turn: TutorTurn) {
  const { current, suspended, suggestion, settings } = lesson;
  if (current.board.id !== turn.boardID) throw new DomainError("VERSION_CONFLICT", "The board changed. Reopen this session.", 409);
  validateWork(current.board, turn.work);
  const rollback = turn.undoCorrection ? lesson.correctionRecovery : lesson.voiceRecovery;
  if (turn.interruptedVoice && rollback?.version !== turn.expectedVersion) {
    throw new DomainError("VERSION_CONFLICT", "The spoken turn is no longer current. Reopen this session.", 409);
  }
  if (["ask", "answer", "voice"].includes(turn.action) && !turn.message) {
    throw new DomainError("TUTOR_MESSAGE", "Enter a question or answer.");
  }
  if (turn.action === "check" && !turn.message && current.board.track) {
    throw new DomainError("TUTOR_WORK", "Explain what changed on the graph before checking your answer.");
  }
  if (turn.action === "check" && !turn.message && !describeWork(current.board, turn.work).changed) {
    throw new DomainError("TUTOR_WORK", "Explain your drawing or make a change on the board before submitting.");
  }
  if (["answer", "check"].includes(turn.action) && current.lastSubmission?.fingerprint === submission(turn)) {
    throw new DomainError("TUTOR_DUPLICATE", "This answer was checked. Change your work or ask for help.");
  }
  if (turn.action === "voice" && settings.sourceIDs.length) throw restrictedVoice();
  if ("pendingGoal" in lesson && !turn.undoCorrection && !["voice", "ask", "answer", "preferences", "save", "finish"].includes(turn.action)) {
    throw new DomainError("TUTOR_QUESTION", "Tell Tutor what you want to work through first.", 409);
  }
  if ((turn.action === "detour" || turn.action === "stay") && (!suggestion || suspended)
    || turn.action === "return" && !suspended || turn.action === "next" && suspended
    || turn.action === "restore" && !current.previous && !turn.interruptedVoice || turn.action === "preferences" && !turn.preferences
    || turn.action === "challenge" && !turn.challenge) {
    throw new DomainError("TUTOR_ACTION", "That option isn't available on this activity.", 409);
  }
}

export function restrictedVoice() {
  return new DomainError("TUTOR_RESTRICTED_VOICE", "Sessions limited to selected notes use checked text and board content.", 403);
}

function revealedNotes(lesson: TutorLesson, turn: TutorTurn) {
  if (!turn.liveAssistance) return [];
  const targets = lesson.current.targetCriterionIDs ?? lesson.objective.criteria.map(c => c.id);
  const passages = new Set(lesson.current.prompt.citations.map(hash));
  // An opened passage can disclose an idea that the learner will need on
  // the next step of this problem, even if it is not being checked yet.
  return passages.size ? lesson.objective.criteria
    .filter(c => c.evidence.some(ref => passages.has(hash(ref))))
    .map(c => c.id) : targets;
}

// Preserve actual disclosures even when the rolling transcript is later
// trimmed or a revised caption supersedes text the learner may have heard.
export function retainSpokenHelp(lesson: TutorLesson): void {
  const ids = spokenClues(lesson, lesson.lastLiveVersion ?? Number.MAX_SAFE_INTEGER);
  if (!ids.length) return;
  const current = lesson.current;
  lesson.current = { ...current, assistedCriterionIDs: [...new Set([...current.assistedCriterionIDs, ...ids])],
    support: withSupport(current.support, ids, "clue") };
}

// Only a visible, authenticated sheet can disclose help to a learner.
// Merely preparing a reference or proposing a display has no effect.
export function retainVisualHelp(lesson: TutorLesson, ids: readonly string[]) {
  for (const id of ids) {
    if (lesson.current.targetCriterionIDs?.includes(id) && lesson.objective.criteria.some(c => c.id === id)) {
      carryHelp(lesson.current, id, ["step"]);
    }
  }
}

export function availableSupport(lesson: TutorLesson, turn: TutorTurn) {
  const inherited = inheritedHelp(lesson.current), revealed = revealedNotes(lesson, turn);
  const notes = withSupport({ ...inherited, ...lesson.current.support }, revealed, "notes");
  const speech = spokenClues(lesson, turn.expectedVersion, turn.message);
  const support = withSupport(notes, speech, "clue");
  const ids = [...new Set([...lesson.current.assistedCriterionIDs, ...Object.keys(inherited), ...revealed, ...speech])];
  return { ids, support };
}

export function supportBefore(lesson: TutorLesson, turn: TutorTurn) {
  return availableSupport(lesson, turn).ids;
}

export function beforeLastVoice(lesson: TutorLesson): TutorLesson {
  const { voiceRecovery, correctionRecovery: _correction, resumePrompt: _resume, detourOrigin: _origin, ...current } = lesson;
  if (!voiceRecovery) throw new DomainError("TUTOR_ACTION", "This answer is no longer current.", 409);
  const { version, messageVersion = version, ...recovery } = voiceRecovery;
  return { ...current, ...recovery, history: current.history.filter(m => m.version !== messageVersion) };
}

// Returning at the learner's request and completing a practice exercise must
// restore the same problem. Keep the specific assistance made available on
// the detour, without turning its answer into evidence on the original task.
function resumeProblem(next: TutorLesson, reply?: TutorReply) {
  const saved = next.suspended!;
  const additional = reply?.helpedCriterionIDs ?? [];
  const ids = [...new Set([...next.current.assistedCriterionIDs, ...additional])];
  const support = withSupport(saved.support, ids, "practice");
  for (const id of ids) {
    support[id] = [...new Set([...(support[id] ?? []), ...(next.current.support?.[id] ?? [])])];
  }
  next.current = { ...saved, assistedCriterionIDs: [...new Set([...saved.assistedCriterionIDs, ...ids])],
    support: withSupport(support, additional, "clue"), probedCriterionID: null };
  // The pending answer was interrupted by a separate exercise. Its words
  // cannot be combined with a reply to the resumed question.
  delete next.current.continuationVersion;
  next.detour = null;
  next.suspended = null;
  next.suggestion = null;
  delete next.detourOrigin;
  delete next.resumePrompt;
}

// A learner can request one specific prerequisite exercise without waiting
// for an offer. Check the bound request again at commit, including a queued
// voice proposal. This action never assesses the active problem.
function agreedPractice(lesson: TutorLesson, turn: TutorTurn, reply: TutorReply) {
  const requested = reply.requestedPractice;
  if (!requested) return turn.action === "detour" ? lesson.suggestion : null;
  const { current, objective } = lesson;
  if (lesson.suspended || lesson.detour || lesson.suggestion || "pendingGoal" in lesson ||
      !["ask", "voice"].includes(turn.action) || requestedSkill(turn.message) !== requested.skill ||
      !objective.criteria.some(c => c.id === requested.criterionID) ||
      (current.targetCriterionIDs && !current.targetCriterionIDs.includes(requested.criterionID)) ||
      reply.objectiveID !== objective.id || !reply.board || reply.board.id === current.board.id || reply.move !== "stay" ||
      reply.edit || reply.suggestion || reply.recognition || reply.probeCriterionID || reply.assessments.length ||
      reply.caseKind !== "practice" || reply.helpedCriterionIDs.length || reply.targetCriterionIDs.length || reply.boardEvidenceCriterionIDs.length) {
    throw new DomainError("INVALID_TUTOR_REPLY", "Tutor couldn't match the practice exercise to your request.", 502);
  }
  return requested;
}

// Only an explicit submission on the target task can be graded. A teaching
// response can give away the next step, never a step retroactively.
export function advanceLesson(lesson: TutorLesson, turn: TutorTurn, reply: TutorReply | null,
  spoken = turn.action === "voice", firstGoal?: LearningObjective, control?: "status" | "finish" | null) {
  const { current, objective } = lesson, { action, message } = turn;
  const version = turn.expectedVersion + 1;
  const { ids: before, support } = availableSupport(lesson, turn);
  const next: TutorLesson = { ...lesson, current: { ...current, work: turn.work, draft: turn.draft, assistedCriterionIDs: before, support } };
  delete next.correctionRecovery;
  delete next.voiceRecovery;
  if (spoken) {
    next.voiceRecovery = {
      version, current: { ...next.current }, suspended: lesson.suspended, detour: lesson.detour,
      ...(lesson.detourOrigin ? { detourOrigin: lesson.detourOrigin } : {}),
      suggestion: lesson.suggestion, declined: lesson.declined, recognitions: lesson.recognitions ?? [],
      earlierTasks: lesson.earlierTasks ?? [], ...(lesson.resumePrompt ? { resumePrompt: lesson.resumePrompt } : {}),
      ...("pendingGoal" in lesson ? { pendingGoal: lesson.pendingGoal, objective, settings: lesson.settings } : {}),
    };
  }
  let additions: Message[] = [];
  const observations: JSONObject[] = [];
  if (control && reply) {
    // Keep the original question, assessment rights, clues and any paused
    // exercise intact if the student interrupts or elects to continue.
    const messagePrompt = prompt(reply, version);
    if (control === "finish") next.current.wrapped = true;
    additions = messages(action, version, message, messagePrompt, spoken);
  } else if (firstGoal && reply) {
    if (!reply.board || reply.objectiveID !== firstGoal.id) throw new DomainError("INVALID_TUTOR_BOARD", "Tutor couldn’t open this problem.", 502);
    next.settings = { ...lesson.settings, question: message };
    next.objective = firstGoal;
    delete next.material;
    next.current = activity(reply.board, reply, version, turn.work.strokes);
    next.current.draft = turn.draft;
    delete next.pendingGoal;
    additions = messages(action, version, message, next.current.prompt, spoken);
  } else if (reply) {
    const practice = agreedPractice(lesson, turn, reply);
    // Only an exchange actually shown to Tutor advances this baseline.
    // Draft saves, declined uploads and corrected speech leave it intact.
    next.current.lastShared = boardSnapshot(current.board, turn.work, version);
    const submitted = (action === "answer" || action === "check") && reply.assessments.length > 0;
    if (submitted) {
      next.current.lastSubmission = { fingerprint: submission(turn), version };
      if (!lesson.suspended) for (const claim of reply.assessments) {
        if (!objective.criteria.some(c => c.id === claim.criterionID)) throw new DomainError("INVALID_TUTOR_MARK", "Tutor could not verify the criterion.", 502);
        observations.push({ ...claim, assisted: before.includes(claim.criterionID), support: support[claim.criterionID] ?? [], episodeID: current.episodeID,
          caseKind: current.caseKind, hasSample: true });
      }
    }
    // A teaching note can guide later practice, never confer a grade.
    // Preserve ungraded steps even when another skill was explicitly checked.
    if (reply.recognition && !lesson.suspended) {
      const criterionIDs = reply.recognition.criterionIDs.filter(id => !reply.assessments.some(a => a.criterionID === id));
      if (criterionIDs.length) {
        const assistedCriterionIDs = criterionIDs.filter(id => before.includes(id));
        const item = { ...reply.recognition, criterionIDs, assistedCriterionIDs, version, episodeID: current.episodeID,
          support: [...new Set(assistedCriterionIDs.flatMap(id => support[id] ?? []))],
          supportByCriterion: Object.fromEntries(assistedCriterionIDs.map(id => [id, support[id] ?? []])),
          // A volunteered explanation can show understanding. Transfer
          // requires an assigned change of case for every claimed skill.
          caseKind: current.caseKind === "transfer" && criterionIDs.some(id => !current.targetCriterionIDs?.includes(id))
            ? "practice" as const : current.caseKind, assisted: assistedCriterionIDs.length > 0 };
        next.recognitions = [...(lesson.recognitions ?? []), item].slice(-50);
      }
    }
    const advance = ["understood", "moveOn", "teachAndApply"].includes(reply.move);
    if (lesson.suspended && ["understood", "moveOn", "wrap"].includes(reply.move)) {
      resumeProblem(next, reply);
      const resumed = next.current.prompt;
      const text = reply.text.trim().endsWith(resumed.text.trim()) ? reply.text : reply.text + "\n\n" + resumed.text;
      additions = messages(action, version, message, { ...resumed, text }, spoken);
      next.history = [...lesson.history, ...additions].slice(-40);
      return { next, additions, observations };
    }
    if (practice || action === "next" || advance) {
      if (lesson.suspended) throw new DomainError("TUTOR_ACTION", "Return to the original problem before starting another exercise.", 409);
      if (!reply.board) throw new DomainError("INVALID_TUTOR_BOARD", "Tutor couldn't prepare this activity.", 502);
      if (practice) {
        const { criterionID, reason, skill } = practice;
        const resume = action === "detour" ? lesson.resumePrompt ?? next.current.prompt : next.current.prompt;
        next.suspended = { ...next.current, prompt: resume,
          assistedCriterionIDs: [...new Set([...before, criterionID])],
          support: withSupport(support, [criterionID], "practice") };
        next.detour = skill;
        next.detourOrigin = { criterionID, reason };
      }
      const previous = advance || action === "next" && current.boardCases?.[0]?.board?.id === reply.board.id
        ? visual(next.current, true) : null;
      const upcoming = { ...activity(reply.board, reply, version), previous };
      if (!practice) beginCase(next.current, upcoming);
      next.current = upcoming;
      next.earlierTasks = [...(lesson.earlierTasks ?? []), current.board.title + " · " + current.board.instructions].slice(-8);
    } else {
      const exposures = priorSupport(next.current);
      if (reply.board) {
        const work = reply.edit ? { ...turn.work, cells: reply.edit.kind === "addRow"
          ? [...turn.work.cells, reply.edit.values] : turn.work.cells } : initialWork(reply.board);
        const revealing = action === "showStep" && current.board.progression && reply.board.progression;
        if (revealing) work.selected = turn.work.selected;
        validateWork(reply.board, work);
        next.current = { ...next.current, previous: revealing ? current.previous : visual(next.current), board: reply.board, work,
          lastShared: boardSnapshot(reply.board, work, version),
          boardEvidenceCriterionIDs: reply.edit ? current.boardEvidenceCriterionIDs ?? [] : [],
          prompt: prompt(reply, version), lastSubmission: null,
          instructionActive: !reply.edit || (current.instructionActive !== false && !["step", "wrap", "clarify", "probe"].includes(reply.move)) };
        delete next.current.supportingGraph;
        if (revealing && current.board.progression) {
          const value = turn.work.activity?.fields[0]?.trim();
          if (value) next.current.stepResponses = { ...current.stepResponses, [current.board.progression.index]: value };
        } else delete next.current.stepResponses;
        if (!reply.edit) {
          delete next.current.lineCheck;
          delete next.current.groupCheck;
          delete next.current.checkedConstruction;
          delete next.current.constructionCriterionIDs;
          delete next.current.boardCases;
        }
      } else {
        next.current.prompt = prompt(reply, version);
        next.current.board = { ...current.board, pointer: reply.pointer };
        if (["step", "wrap", "clarify", "probe"].includes(reply.move) ||
            (current.board.kind === "prompt" && !reply.suggestion && !reply.text.trim().endsWith(current.board.instructions.trim()))) {
          next.current.instructionActive = false;
          delete next.current.supportingGraph;
        }
      }
      if (reply.move === "step" || reply.move === "wrap") {
        // An optional extension can intentionally have no assessable target.
        // A conclusion never inherits the preceding task's permissions.
        next.current.targetCriterionIDs = reply.move === "wrap" ? [] : reply.targetCriterionIDs;
        next.current.boardEvidenceCriterionIDs = reply.move === "wrap" ? [] : reply.boardEvidenceCriterionIDs;
        if (reply.move === "step" && reply.constructionCriterionIDs?.length) {
          next.current.constructionCriterionIDs = reply.constructionCriterionIDs;
        } else delete next.current.constructionCriterionIDs;
        delete next.current.lineCheck;
        delete next.current.groupCheck;
        delete next.current.checkedConstruction;
        if (reply.move === "wrap") delete next.current.boardCases;
        next.current.lastSubmission = null;
      }
      // Declining practice alone discloses nothing. If the reply supplies
      // a clue, bind only that actual clue. For an explicit hint inside a
      // detour, there are no assessable targets on the practice board.
      const fallback = lesson.detourOrigin ? [lesson.detourOrigin.criterionID]
        : current.targetCriterionIDs ?? objective.criteria.map(c => c.id);
      const help = reply.helpedCriterionIDs.length || (!["hint", "explain"].includes(action) && !reply.edit)
        ? reply.helpedCriterionIDs : fallback;
      next.current.assistedCriterionIDs = [...new Set([...before, ...help])];
      next.current.support = withSupport(support, help, supportKind(action, reply));
      next.current.exposures = exposures;
      usePriorSupport(next.current);
      next.current.probed = ["step", "wrap"].includes(reply.move) ? false : current.probed || reply.move === "probe";
      // The one-probe budget lasts for the step. Permission to infer a
      // difficulty lasts for the direct answer to that particular probe.
      next.current.probedCriterionID = reply.move === "probe" ? reply.probeCriterionID : null;
      next.current.wrapped = reply.move === "wrap";
      // Only a genuinely unfinished exchange on this exact representation
      // can contribute words to the next answer. Never carry hints or a
      // quotation from a different case into the next observation.
      delete next.current.continuationVersion;
      if ((action === "voice" || action === "ask") && !lesson.suspended && !reply.suggestion && !reply.recognition &&
          !reply.board && !reply.helpedCriterionIDs.length && (reply.move === "probe" || reply.move === "stay")) {
        next.current.continuationVersion = version;
      }
    }
    if (action === "stay") next.declined = [...new Set([...lesson.declined, lesson.suggestion!.criterionID])];
    next.suggestion = !next.suspended && reply.suggestion && !next.declined.includes(reply.suggestion.criterionID) ? reply.suggestion : null;
    if (next.suggestion) {
      next.resumePrompt = reply.board && !reply.edit
        ? { ...next.current.prompt, text: reply.board.instructions }
        : lesson.resumePrompt ?? current.prompt;
    } else delete next.resumePrompt;
    additions = messages(action, version, message, prompt(reply, version), spoken);
  } else if (action === "return") {
    resumeProblem(next);
    additions = messages(action, version, message, next.current.prompt, spoken);
  } else if (action === "restore" && turn.undoCorrection) {
    const restored: TutorLesson = { ...lesson.correctionRecovery!.before };
    const prior = restored.voiceRecovery;
    if (prior) {
      restored.voiceRecovery = { ...prior, version, messageVersion: prior.messageVersion ?? prior.version };
    }
    return { next: restored, additions, observations };
  } else if (action === "restore" && turn.interruptedVoice) {
    // The correction arrived after the commit started. Restore the exact
    // lesson, including an accepted/declined detour or an in-place response.
    const restored = beforeLastVoice(lesson);
    if (spoken && turn.message) {
      const question = /das habe ich nicht gesagt/i.test(turn.message) ? "Was wolltest du sagen?" : "What did you mean to say?";
      const response = { ...restored.current.prompt, version, text: question };
      additions = messages("voice", version, turn.message, response);
      restored.history = [...restored.history, ...additions].slice(-40);
    }
    return { next: restored, additions, observations };
  } else if (action === "restore") {
    const { priorTask, ...previous } = current.previous!;
    // Optional capabilities belong to one board. Do not copy a later
    // exercise's construction key or reserved cases onto an older visual.
    const departing = visual(next.current, Boolean(priorTask));
    delete next.current.stepResponses;
    delete next.current.lineCheck;
    delete next.current.groupCheck;
    delete next.current.checkedConstruction;
    delete next.current.constructionCriterionIDs;
    delete next.current.boardCases;
    next.current = { ...next.current, ...previous, ...priorTask, previous: departing,
      exposures: priorSupport(next.current),
      lastShared: previous.lastShared ?? boardSnapshot(previous.board, previous.work, version),
      support: priorTask ? priorTask.support ?? {} : support,
      probedCriterionID: null,
      boardEvidenceCriterionIDs: previous.boardEvidenceCriterionIDs ?? [] };
    usePriorSupport(next.current);
    delete next.current.continuationVersion;
    next.suggestion = null;
    delete next.resumePrompt;
    additions = messages(action, version, "", next.current.prompt);
  } else if (action === "preferences") {
    next.settings = { ...lesson.settings, ...turn.preferences };
  } else if (action === "challenge" && (turn.challenge?.targetSessionID || turn.challenge?.part)) {
    // The challenged observation belongs to one isolated part or link. Leave
    // this question, its answer and the current objective's findings alone.
    return { next, additions, observations };
  } else if (action === "challenge") {
    const disputed = turn.challenge!;
    const conversational = lesson.recognitions?.some(r => r.version === disputed.version && r.criterionIDs.includes(disputed.criterionID));
    if (!conversational) observations.push({ version: disputed.version, criterionID: disputed.criterionID });
    if (conversational) next.recognitions = lesson.recognitions?.filter(r => r.version !== disputed.version) ?? [];
    if (next.suggestion?.criterionID === disputed.criterionID || next.resumePrompt?.version === disputed.version) {
      next.suggestion = null;
      delete next.resumePrompt;
    }
    if (next.detourOrigin?.criterionID === disputed.criterionID) {
      // The exercise was agreed, but its original explanation is disputed.
      // Keep the way back and the assistance record, not that explanation.
      next.detourOrigin = { criterionID: disputed.criterionID };
    }
    next.current = challenge(next.current, disputed.version);
    if (next.suspended) next.suspended = challenge(next.suspended, disputed.version);
    // Keep the student's work. Exclude the disputed feedback, including
    // copies that were displayed when restoring an earlier board.
    next.history = next.history.filter(m => m.role === "student" || (m.copiedFrom ?? m.version) !== disputed.version);
    if (next.current.prompt.version === disputed.version) {
      // The discarded feedback may have introduced a *new* task. Preserve
      // its actual instructions so the previous question never reappears.
      next.current.prompt = { ...next.current.prompt, version };
      additions = messages(action, version, "", next.current.prompt);
    }
  }
  if (next.current.board.id !== current.board.id) {
    delete next.spokenBoundary;
    delete next.spokenOpening;
  }
  next.history = [...next.history, ...additions].slice(-40);
  return { next, additions, observations };
}
