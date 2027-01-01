import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { JSONObject } from "@knowledge/contracts";
import type { AIService, CredentialVault } from "./ai.js";
import { DomainError, hash } from "./core.js";
import { canvasInstructions, canvasPlan, canvasPlanner, fromSketch } from "./tutor-canvas.js";
import { liveCanvasInstructions, liveCanvasPlan, setupCaption, visibleLabels } from "./tutor-live-canvas.js";
import { mutationSchema, structured, uuid } from "./structured.js";
import { availableEdits, boardEditSchema, boardInstructions, boardWorkSchema, describeWork, editBoard, openingBoard,
  boardOutput, generatedBoardSchema, initialWork, pointerOptions, requestedSurface, requestsCanvasInteraction, tutorPointerSchema, validateGeneratedBoard, validatePointer, validateWork,
  type TutorBoardWork } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { drawingQuestion, isSpokenTask, voiceDisplay } from "./tutor-live-question.js";
import { notebookTask } from "./tutor-notebook.js";
import { uses023Workspace } from "./tutor-version.js";
import { isReservedQuestion } from "./tutor-guided-handoff.js";
import { at } from "./tutor-plot.js";
import { oneSidedActivity, requestedGraph } from "./tutor-math-visual.js";
import { exerciseSketch } from "./tutor-diagram.js";
import { diagramFacts } from "./tutor-diagram-facts.js";
import { diagramClaim, diagramPremises, diagramValues, inexactMeasure } from "./tutor-sketch-values.js";
import { recommendsCare, requiresTreatmentEvaluation } from "./tutor-material.js";
import { editSketch, isSketchEditRequest } from "./tutor-sketch-edit.js";
import { relevantFigures, type sketchFigures } from "./tutor-sketch-figures.js";
import { reactionFromText } from "./tutor-reaction.js";
import { teachingNeed, visualTail } from "./tutor-live-focus.js";
import { sessionIntent } from "./tutor-session-intent.js";
import { overviewDraft, overviewInstructions, overviewMembers, requestsOverview, type overviewNotes } from "./tutor-overview.js";
import { firstStep, nextStep, preparedSteps, reference, referenceInstructions, referenceSheet, stepInstructions, stepPurpose,
  walkthrough, wantsSteps, withVisualHelp,
  type StepSheet as Sheet, type VisibleSheet } from "./tutor-progressive.js";

// Separate from the graded board. Only a server-issued specification can
// become the parent of an edit or the visual context of a later answer.
export const displayedIllustration = z.strictObject({
  reference: z.string().min(20).max(100_000), work: boardWorkSchema,
});
export const illustrationRequest = mutationSchema.extend({
  boardID: uuid, streamID: uuid, promptVersion: z.number().int().positive(),
  receiptToken: z.string().min(20).max(2048), phraseID: uuid, revision: z.number().int().positive(),
  parent: displayedIllustration.optional(),
  resumeSketch: z.strictObject({
    streamID: uuid, reference: displayedIllustration.shape.reference, pageVersion: z.number().int().positive(),
  }).optional(),
  curveControls: z.literal(true).optional(),
  activityControls: z.literal(true).optional(),
  workspaceControls: z.literal(true).optional(),
  stepControls: z.literal(true).optional(),
  sketchControls: z.literal(true).optional(),
  advanceLine: z.literal(true).optional(),
  delegated: z.literal(true).optional(),
});
export type IllustrationRequest = z.output<typeof illustrationRequest>;
type Binding = { id: string; userId: string; subjectId: string };
const context = (row: Binding, lesson: TutorLesson, stream: string) =>
  ["tutor-illustration-v1", row.userId, row.subjectId, row.id, lesson.objective.id, lesson.objective.version,
    lesson.current.episodeID, lesson.current.board.id, spokenTaskVersion(lesson), stream].join("/");

// A spoken variation can replace the task without changing the graded
// prompt. A native graph or table is as specific to that page as a
// diagram. Overviews and restored work have their own scope.
function sketchPage(lesson: TutorLesson) {
  const display = voiceDisplay(lesson);
  if (!notebookTask(lesson, display)) throw new DomainError("TUTOR_VISUAL_CHANGED", "The page is no longer active.", 409);
  return display.page?.version ?? display.promptVersion;
}

export function sealIllustration(vault: CredentialVault, row: Binding, lesson: TutorLesson, stream: string, sheet: Sheet) {
  const drawing = sheet.board.sketch || !sheet.topicOverview && !sheet.restoredAt &&
    uses023Workspace(lesson.settings.voiceVersion) && lesson.current.board.kind === "prompt";
  const reference = vault.seal({ ...sheet, ...(drawing && { pageVersion: sketchPage(lesson) }),
    expires: Date.now() + 12 * 60 * 60 * 1000 }, context(row, lesson, stream));
  if (reference.length > 100_000) throw new DomainError("INVALID_TUTOR_BOARD", "Use a smaller visual.");
  return reference;
}

function openSheet(vault: CredentialVault, row: Binding, lesson: TutorLesson, stream: string,
  reference: string, work?: TutorBoardWork): Sheet {
  try {
    const saved = vault.open<Sheet & { expires: number; pageVersion?: number }>(reference, context(row, lesson, stream));
    // Older native boards were issued without a page version. A sketch
    // has always required one, even when resuming an interrupted stream.
    const bound = saved.board.sketch || saved.pageVersion !== undefined;
    if (Number.isSafeInteger(saved.expires) && saved.expires > Date.now() &&
        (!bound || saved.pageVersion === sketchPage(lesson))) {
      const current = work ?? saved.work;
      validateWork(saved.board, current);
      return { board: saved.board, work: current, ...(saved.restoredAt && { restoredAt: saved.restoredAt }),
        ...(saved.suppliedCriterionIDs && { suppliedCriterionIDs: saved.suppliedCriterionIDs }),
        ...(saved.topicOverview && { topicOverview: true }),
        ...(saved.remaining && { remaining: saved.remaining }), ...(saved.document && { document: saved.document }) };
    }
  } catch { /* A stale sheet is never evidence for the next task. */ }
  throw new DomainError("TUTOR_VISUAL_CHANGED", "The visual belongs to a different exercise.", 409);
}

export function readIllustration(vault: CredentialVault, row: Binding, lesson: TutorLesson, stream: string,
  reference: string, work?: TutorBoardWork): VisibleSheet {
  const { remaining: _held, document: _document, ...visible } = openSheet(vault, row, lesson, stream, reference, work);
  return visible;
}

// Live can delegate a sketch while the learner is still thinking aloud.
// The delegation authorizes only a new drawing of the public setup. It
// cannot turn their tentative answer into a given or authorize an edit.
function delegatedSetup(lesson: TutorLesson, input: IllustrationRequest, message: TutorLesson["history"][number]) {
  return input.delegated && input.sketchControls && !input.parent && !input.resumeSketch && !input.advanceLine &&
    lesson.current.board.kind === "prompt" && message.role === "student" && !message.live?.requestedVisual &&
    /\b(?:set[ -]?up|arrangement|layout|aufbau|anordnung)\b/iu.test(message.text) && !asksForCourseFigure(message.text);
}

const redirectsSetup = /\b(?:instead|cancel|stop|forget|never ?mind|wrong|different|another|new|change|replace|switch|hide|remove|redraw|skip|move on|doch nicht|vergiss|stopp|nein|(?:no|without)(?: a| the)? (?:sketch|visual|drawing|diagram)|(?:don['’]?t|do not|never) (?:want|show|draw|sketch|display|make))\b/iu;

// A caption may be followed by brief tutor speech while the visual is
// prepared. Never carry it over a learner correction, revised caption,
// new question, delegation to another task, or a switch to shared media.
export function illustrationAnchor(lesson: TutorLesson, input: IllustrationRequest) {
  const { current, history } = lesson;
  const display = input.sketchControls ? voiceDisplay(lesson) : undefined;
  const index = history.findIndex(m => m.live?.phraseID === input.phraseID && m.live.streamID === input.streamID &&
    ((m.version === input.expectedVersion && m.live.revision === input.revision) ||
      m.live.visualAnchor?.receipts.some(r => r.version === input.expectedVersion && r.revision === input.revision)));
  const message = history[index], live = message?.live;
  const setup = message && delegatedSetup(lesson, input, message);
  // One short continuation of the same thought can follow a backchannel.
  // Check again on commit, including anything spoken during generation.
  function continuation(m: TutorLesson["history"][number]) {
    return live && m.live && m.live.startMs >= live.endMs && m.live.startMs - live.endMs < 3000 &&
      m.live.endMs > m.live.startMs && !m.live.endedWithConnection && !m.live.continued &&
      m.text.length <= 240 && !sessionIntent(m.text) && !redirectsSetup.test(m.text) &&
      !/[\d=+*/^<>|?？؟]|\b(?:actually|rather|wait|don['’]?t|do not|clear|no|not|but|draw|show|add|move|plot|sketch|make|can you|could you|would you)\b/iu.test(m.text);
  }
  // A short confirmation can overlap the last syllable of "screen".
  // Permit only a receipt of the same display request, never new content.
  function acknowledgment(m: TutorLesson["history"][number]) {
    return message?.role === "student" && live?.requestedVisual && m.role === "tutor" && m.live &&
      m.live.startMs >= Math.max(live.startMs, live.endMs - 800) && m.live.startMs <= live.endMs + 2000 &&
      m.live.endMs - m.live.startMs <= 2000 &&
      /^(?:sure|ok(?:ay)?|of course|yes|absolutely|all right|klar|gerne)[,.!…]*$/iu.test(m.text.trim());
  }
  if (!message || !live || current.board.id !== input.boardID || current.wrapped ||
      lesson.settings.sourceIDs.length || "pendingGoal" in lesson || lesson.suspended || lesson.suggestion ||
      lesson.spokenBoundary || current.draft.trim() || live.streamID !== input.streamID ||
      live.withdrawn ||
      (live.uncertain && !live.visualOnly && !(setup && live.clearSpeech)) ||
      (setup && (lesson.detour || !notebookTask(lesson, display) || live.endedWithConnection || live.continued ||
        live.endMs <= live.startMs || redirectsSetup.test(message.text) || sessionIntent(message.text))) ||
      live.visual || live.visualOutcome || live.blocked || live.promptVersion !== input.promptVersion ||
      input.promptVersion !== spokenTaskVersion(lesson) || sessionIntent(message.text) === "finish" ||
      display?.retired || (display?.page?.version ?? 0) > input.expectedVersion ||
      history.slice(index + 1).some(m => m.live?.streamID !== input.streamID ||
        m.live.promptVersion !== input.promptVersion || m.live.blocked || m.live.visual ||
        ((m.live.uncertain || m.live.requestedVisual) && !acknowledgment(m)) ||
        m.live.withdrawn || (m.role === "tutor" ? isSpokenTask(m.text) : setup ? !continuation(m) :
          !live.requestedVisual || !visualTail(m.text) || teachingNeed(lesson)?.version !== message.version))) {
    throw new DomainError("TUTOR_VISUAL_CHANGED", "The conversation has moved on.", 409);
  }
  return message;
}

const draft = z.strictObject({
  board: generatedBoardSchema.nullable(), edit: boardEditSchema.nullable(), pointer: tutorPointerSchema.nullable(),
});

function bind(result: z.output<typeof draft>, parent: Sheet): Sheet {
  const { board, edit, pointer } = result;
  if (board && edit || board?.kind === "prompt" || !board && !edit && !pointer) {
    throw new DomainError("INVALID_TUTOR_BOARD", "Supply one usable visual, edit or pointer.");
  }
  const content = board ?? (edit ? editBoard(parent.board, parent.work, edit) : parent.board);
  if (content.kind === "prompt") throw new DomainError("INVALID_TUTOR_BOARD", "A verbal task needs a visual first.");
  if ("progression" in content && content.progression) {
    // A pointer can change the focus, never the active question or the
    // learner response. Only nextStep can extend a staged board.
    if (edit || board || !pointer) throw new DomainError("INVALID_TUTOR_BOARD", "Point to an existing step.");
    validatePointer(parent.board, pointer);
    return { ...parent, board: { ...parent.board, pointer, id: randomUUID() } };
  }
  validateGeneratedBoard({ ...content, showSlopes: content.showSlopes ?? false, plot: content.plot ?? null });
  validatePointer(content, pointer);
  const next = { ...content, pointer, id: randomUUID() };
  const work = board ? initialWork(next) : {
    ...parent.work, strokes: [], cells: [...parent.work.cells, ...next.rows.slice(parent.work.cells.length)],
  };
  validateWork(next, work);
  return { board: next, work, ...(!board && parent.restoredAt && { restoredAt: parent.restoredAt }),
    ...(!board && parent.suppliedCriterionIDs && { suppliedCriterionIDs: parent.suppliedCriterionIDs }) };
}

// Distinguish an existing course figure from a request to create an
// original drawing. A block slides, notes can be musical, and a light
// source can be part of the setup. Require attribution for these words.
const figure = /\b(?:figure|image|diagram|photo(?:graph)?|picture|chart|flowchart|drawing|illustration|graph|map|plot|schematic)s?\b/iu;
const attributedFigure = new RegExp(
  String.raw`\b(?:(?<!\b(?:an|own|another) )original(?: [\p{L}-]+)?|source|course|imported|textbook|printed|scanned) ` + figure.source, "iu");
const fromSource = new RegExp(figure.source +
  String.raw` (?:that(?:['’]s| is) |shown |taken )?(?:in|from|on) (?:the |my |our |your )?source\b(?! to\b)`, "iu");
const excludedFigure = new RegExp(String.raw`\b(?:instead of|rather than|without) (?:using|copying|showing) (?:[\p{L}-]+ ){0,3}` +
  figure.source + "[^.,;!?]*", "giu");
function asksForCourseFigure(request: string) {
  const text = request.normalize("NFC").replace(/\s+/gu, " ").replace(excludedFigure, "");
  if (figure.test(text) && (attributedFigure.test(text) || fromSource.test(text) ||
      /\b(?:textbook|handout|worksheet|pdf|course book|(?:source|course) materials?|(?:page|slide) \d+)\b/iu.test(text) ||
      /\b(?:lecture|class|course|lesson|study|my|our|your) (?:slides?|(?:[\p{L}-]+ )?notes)\b/iu.test(text) ||
      /\b(?:in|from|on|off) (?:the |my |our |your |that |this |these )?(?:book|chapter|reading|printed page|presentation|course|notes|slides?)\b/iu.test(text))) return true;
  return /\b(?:original)?(?:abbildung|schaubild|bild|diagramm|grafik|karte|zeichnung|graph(?:en)?)\b/iu.test(text) &&
    /\b(?:original\w+|notizen|skript|lehrbuch|arbeitsblatt|pdf|(?:aus|in) (?:der )?quelle|(?:vorlesungs)?folien?)\b/iu.test(text);
}

// Preserve the original numbers, coordinates and selections for local edits.
function directEdit(lesson: TutorLesson, message: TutorLesson["history"][number], input: IllustrationRequest, parent: Sheet): Sheet | undefined {
  const surface = input.sketchControls && requestedSurface(message.text, !!input.activityControls, !!input.workspaceControls);
  if (!parent.document && input.sketchControls && !input.delegated && isSketchEditRequest(message) &&
      (!surface || surface === "diagram")) {
    const sketch = editSketch(lesson, message, input.parent ? parent : undefined);
    if (sketch) return sketch;
  }
  const { text } = message;
  const { board, work } = parent;
  const request = text.normalize("NFC").trim().toLowerCase().replace(/’/gu, "'")
    .replace(/[?!.,]+$/u, "").replace(/\s+/gu, " ")
    .replace(/^(?:(?:can you|could you|would you|please|let me|let's|i'll|just|now|can we|show me) )+/u, "")
    .replace(/,? please$/u, "");
  const blank = /^(?:(?:open|give|bring up|create|make|show|use|can i have|can i get|i need|i want|i'd like) (?:me )?)?(?:(?:a|an|the) )?(?:(?:(?:blank|empty|clean|new|editable) )?(?:sketch ?pad|drawing (?:space|board|pad)|canvas|whiteboard)|(?:new|blank|empty|clean|editable) (?:board|page))(?: please| to (?:draw|write)(?: on)?)?$/u;
  const own = /^(?:can i|could i|i'd like to|i want to|let me) (?:quickly |just )?(?:draw|sketch|write)(?: (?:it|this|that|something|my answer|my solution|the (?:diagram|figure|map|triangle|flowchart|setup))(?: out| down)?)?(?: here| myself| please)?$/u;
  if (blank.test(request) || message.role === "student" && board.kind === "prompt" && own.test(text.trim().toLowerCase().replace(/’/gu, "'").replace(/[.!?]+$/u, ""))) {
    const paper = openingBoard({ kind: "canvas", prompt: "Sketch your idea.", labels: [], points: [], criterionIndices: [] });
    return { board: paper, work: initialWork(paper) };
  }
  const focus = /^(?:highlight|point to|mark) (?:the )?(point|row|item|step) ([\p{L}\d_]{1,8})$/u.exec(request);
  if (focus && !board.sketch) {
    const kind = focus[1] === "point" ? "point" : focus[1] === "row" ? "row" : "item";
    const reference = focus[2]!;
    const index = kind === "point" ? board.points.findIndex(p => p.label.toLowerCase() === reference) : Number(reference) - 1;
    if (Number.isInteger(index) && index >= 0 && index < (kind === "point" ? board.points : kind === "row" ? board.rows : board.items).length) {
      return bind({ board: null, edit: null, pointer: { kind, index } }, parent);
    }
  }
  if (board.kind !== "graph") return;
  if (/^(?:(?:show|reveal|display|turn on) )?(?:the )?(?:segment |line )?slopes?(?: on (?:the )?graph)?$/u.test(request) &&
      /\b(?:show|reveal|display|turn on)\b/iu.test(text) && availableEdits(board, work).includes("revealSlopes")) {
    return bind({ board: null, edit: { kind: "revealSlopes", values: [] }, pointer: null }, parent);
  }
  const shift = /^(?:(?:move|shift|translate) (?:it|this|that|(?:the |this |that )?(?:curve|graph|function))|(?:the |this |that )?(?:curve|graph|function) shifted) (up|down) (?:by )?(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?: units?)?$/u.exec(request);
  const { plot, axes } = board;
  if (!shift || !axes || !plot || plot.curves.length !== 1 || plot.motion.some(m => m !== "fixed") ||
      board.edges.length || work.strokes.length) return;
  const magnitude = Number(shift[2]) || "zero one two three four five six seven eight nine ten".split(" ").indexOf(shift[2]!);
  if (!(magnitude > 0 && magnitude <= 10_000)) return;
  const displacement = shift[1] === "up" ? magnitude : -magnitude;
  const curve = plot.curves[0]!, coefficients = [...curve.coefficients];
  const constant = curve.family === "polynomial" ? 0 : 3;
  coefficients[constant] = coefficients[constant]! + displacement;
  const translated = { ...curve, coefficients };
  // Keep the original in the visual history. Translate the existing
  // anchors together on the same scale with room to see the old heights.
  const points = board.points.map(p => ({ ...p, y: p.y + displacement }));
  const bounds = { ...axes, yMin: Math.min(axes.yMin, axes.yMin + displacement),
    yMax: Math.max(axes.yMax, axes.yMax + displacement) };
  if (bounds.yMin < -10_000 || bounds.yMax > 10_000 || Math.abs(coefficients[constant]!) > 10_000 ||
      !Number.isSafeInteger(coefficients[constant]! * 1_000) ||
      !points.every(p => Number.isSafeInteger(p.y * 1_000)) ||
      (curve.tangentAt !== null && !Number.isFinite(at(translated, curve.tangentAt)[1]))) return;
  const { id: _id, pointer: _pointer, ...content } = board;
  return bind({ board: { ...content, title: "Graph", instructions: `Shifted ${shift[1]} by ${magnitude} ${magnitude === 1 ? "unit" : "units"}.`,
    axes: bounds, showSlopes: false, points, plot: { ...plot, curves: [translated], annotations: [] } },
    edit: null, pointer: null }, parent);
}

// A new spoken case can keep the same board ID. Treat it as a fresh
// prompt for both routes, never as an edit of the previous graph, table
// or learner work. This presentation is not installed on the lesson.
function visualBase(lesson: TutorLesson, input: IllustrationRequest) {
  const page = input.sketchControls ? voiceDisplay(lesson).page : undefined;
  if (!page) return { page, base: lesson.current };
  const board: Sheet["board"] = {
    id: page.phraseID, kind: "prompt", title: "Question", instructions: page.text,
    axes: null, columns: [], rows: [], items: [], points: [], edges: [], showSlopes: false,
  };
  return { page, base: { board, work: initialWork(board) } };
}

// Both the local graph resolver and the generator see only this exercise.
// Keep a withdrawn announcement in the transcript, never as graph data.
function visualHistory(lesson: TutorLesson, message: TutorLesson["history"][number], pageID?: string) {
  const start = pageID ? lesson.history.findIndex(m => m.live?.phraseID === pageID) : 0;
  const prior = lesson.history.slice(Math.max(0, start), lesson.history.indexOf(message));
  return prior.flatMap(({ live, role, text }) => {
    if (!live || live.streamID !== message.live?.streamID || live.promptVersion !== message.live.promptVersion ||
        live.visual || live.withdrawn || live.blocked || live.uncertain) return [];
    const content = text.slice(live.currentQuestionAt ?? 0);
    if (role === "tutor" && isReservedQuestion(lesson, content)) return [];
    return [{ role, text: content }];
  });
}

// Live can split a measurement and “I'll draw that” across two turns.
// Only the immediately adjacent, confirmed observation from this page
// can supply readings. Never search backwards for missing measurements.
function priorReadings(lesson: TutorLesson, anchor: TutorLesson["history"][number], last?: { role: string; text: string }) {
  const index = lesson.history.indexOf(anchor);
  const previous = lesson.history[index - 1], live = previous?.live;
  if (!previous || !live || !anchor.live || previous.role !== "tutor" || last?.role !== "tutor" || last.text !== previous.text ||
      live.streamID !== anchor.live.streamID || live.promptVersion !== anchor.live.promptVersion ||
      live.endMs > anchor.live.startMs || live.uncertain || live.blocked || live.withdrawn || live.visual ||
      live.endedWithConnection || live.continued || live.currentQuestionAt !== undefined || live.displacedQuestionEnd !== undefined ||
      anchor.live.uncertain || lesson.detour || diagramValues(anchor.text).size || redirectsSetup.test(anchor.text)) return [];
  const text = previous.text;
  if (!text.endsWith(".") || /[?？؟!;]|[.]\s/u.test(text) || diagramPremises(text) !== text ||
      diagramClaim.test(text) || inexactMeasure.test(text) || isSpokenTask(text) ||
      !/\b(?:measure[ds]|record(?:ed|s)|read(?:s|ings?)?|start(?:ed|s) at|initially)\b/iu.test(text) ||
      /\b(?:if|assume|suppose|imagine|might|could|would|should|maybe|perhaps|probably|think|you|your|said|so|thus|means|must|not|instead|previous|earlier)\b/iu.test(text)) return [];
  const values = diagramValues(text);
  if (values.size < 2) return [];
  // An echoed learner estimate is still an estimate, even when spoken
  // fluently by Tutor in the next caption.
  const learner = lesson.history[index - 2];
  if (learner?.role === "student" && diagramValues(learner.text).size) return [];
  return [text];
}

function explicitSetup(text: string) {
  return /^(?:(?:(?:can|could|would|will) you|(?:can|could|may) (?:i|we)|please|let me|let['’]s|i['’]ll|i will|just|now) )*(?:redraw|draw|sketch|illustrate|visuali[sz]e|show|make|display|see|give)(?: me| us| you)?(?: (?:an? |the )?(?:diagram|drawing|picture|flowchart|map|illustration|sketch|schematic)(?: of| for)?)?[:,]? (.+)$/iu.exec(text.trim())?.[1]?.replace(/\?$/u, "");
}

const drawingWord = /^(?:redraw|draw|sketch|illustrate|visuali[sz]e|show|display|put|see|give|make|can|could|would|will|may|you|i|i'll|we|let|let's|together|now|just|please|this|that|it|one|me|us|again|here|in|into|on|to|of|for|a|an|the|our|my|notebook|screen|board|page)$/u;
const currentDrawing = /^(?:diagram|picture|visual|figure|drawing|illustration|schematic|setup|example|situation|problem|exercise|question|givens?|information|simple|current)$/u;

// Qualify "show the map" against the displayed drawing independently of
// the assigned problem. They need not be about the same thing.
function refersTo(command: string, text: string, title?: string) {
  const context = (title ?? text).toLowerCase();
  return command.replace(/\bright[ -]triangle\b/u, "triangle").split(" ").every(w => {
    if (drawingWord.test(w) || currentDrawing.test(w)) return true;
    if (/^(?:flow|flowchart|sequence)$/u.test(w)) return title ? /\bflow\b/u.test(context) : diagramFacts(text)?.kind === "flow";
    if (/^(?:map|positions)$/u.test(w)) {
      if (title) return /\b(?:map|positions)\b/u.test(context);
      const facts = diagramFacts(text);
      return facts?.kind === "positions" && !facts.outline;
    }
    if (/^(?:bar|lever|beam)$/u.test(w)) return /\b(?:bar|lever|beam|pivot|fulcrum)\b/u.test(context);
    return /^(?:pivot|force|weight|triangle|rectangle)$/u.test(w) && context.includes(w);
  });
}

const drawingVerb = /\b(?:redraw|draw|sketch|illustrate|visuali[sz]e|show|display|put|see|give|make)\b/u;
const repeatQuestion = /^(?:(?:can you|could you|would you|please|now) )*(?:ask|say|repeat) (?:me )?(?:the|that|this) question(?: again)?(?: please)?$/u;
const drawingAside = /^(?:ok|okay|thanks|thank you|what do you notice|(?:it|(?:the|that|this) (?:diagram|sketch|picture|drawing)) (?:still )?(?:(?:didn't|did not|failed to) (?:load|appear|show(?: up)?|work)|(?:is not|isn't) visible)|i (?:still )?(?:can't|cannot) see (?:it|the (?:drawing|diagram|picture)))$/u;

// "A is above B. Draw that." and "Draw this: A is above B." name
// their own setup. Only split off a standalone request. A receipt or
// short report that the picture failed supplies no replacement facts.
function drawingRequest(text: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/’/gu, "'").replace(/[,?!.:;-]/gu, " ")
    .trim().replace(/\s+/gu, " ").replace(/^(?:okay|ok|thanks) /u, "")
    // "Don't solve it" qualifies the requested help. Never strip a
    // cancellation of the drawing itself or a change to the givens.
    .replace(/(?:^| )(?:(?:but|and) )?(?:please )?(?:without (?:(?:giving|revealing|showing|telling)(?: me)? )?|(?:don't|do not) (?:give|reveal|show|tell)(?: me)? )(?:(?:the |an? )?(?:answer|solution))(?: please)?$/u, "")
    .replace(/(?:^| )(?:(?:but|and) )?(?:please )?(?:without solving|(?:don't|do not) solve) (?:it|this|the problem)(?: for me)?(?: please)?$/u, "");
  const parts = text.trim().split(/(?<=[.!?:;])\s+|\s+(?=(?:can|could|would|will) you (?:please )?(?:draw|sketch|show|illustrate|visuali[sz]e)\b)/iu);
  if (parts.length > 1) for (const i of [0, parts.length - 1]) {
    const clause = normalize(parts[i]!).replace(/\bfollowing /u, "");
    const command = i === 0 ? clause.replace(/ the following$/u, " this") : clause;
    if (!drawingVerb.test(command)) continue;
    const body = (i ? parts.slice(0, -1) : parts.slice(1)).join(" ").replace(/,$/u, "");
    if (!refersTo(command, body)) continue;
    const aside = normalize(body);
    if (!aside || repeatQuestion.test(aside) || drawingAside.test(aside)) return { command };
    return { command, body };
  }
  return { command: normalize(text) };
}

// Resolve "draw that" against the question on screen. The underlying
// exercise can survive several entirely different spoken cases. Do not
// paste its old givens into a new request or speculate about a revision.
function notebookSketch(lesson: TutorLesson, message: TutorLesson["history"][number], parent?: Sheet): Sheet | undefined {
  const { text } = message;
  const { command, body } = drawingRequest(text);
  const explicit = requestedSurface(body ? command : text, true, true);
  if (explicit && explicit !== "diagram") return;
  const display = voiceDisplay(lesson);
  const task = notebookTask(lesson, display);
  if (!task) return;
  const words = (body ?? "").toLowerCase().replace(/’/gu, "'") + " " + command;
  if (/\b(?:redraw|draw(?:ing)?|sketch|show|display|visuali[sz]e|diagram|figure|picture|schematic|illustrat\w*)\b/u.test(command) &&
      (/\b(?:do not|don't|never|cancel|(?<!\b(?:a|the) )stop|you said)\b/u.test(words) ||
       (message.role === "student" ? /\b(?:i'll|i will|let me|can i|could i|i want to) (?:draw|sketch)\b/u.test(words) :
         /^(?:(?:now|please|can you|could you|will you|would you) )*(?:draw|sketch|show me)\b/u.test(command)))) {
    throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The drawing is left to the learner.", 409);
  }
  if (!drawingVerb.test(command)) return;
  if (/\b(?:i (?:think|got|guess|believe)|my (?:answer|solution|guess)|the (?:answer|solution|guess) (?:is|was|may|could|would)|assumed)\b/u.test(words) ||
      /\b(?:draw|show|give|sketch|illustrate) (?:me )?(?:a|an|the) (?:answer|solution)\b/u.test(command)) {
    throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "Draw from the stated setup only.", 409);
  }
  // A request to repeat the current drawing can include a report of
  // trouble. Require a definite redraw, with no replacement premises.
  const repeat = /\b(?:ask|repeat|say) (?:me )?(?:the |that )?question again\b.*\b(?:draw|show|sketch) (?:me )?(?:the|that|this) (?:diagram|picture|drawing)(?: (?:try )?again)?$/u;
  const redraw = repeat.test(command) && !/\d|[=°]|\b(?:change|instead|another|new|different|replace|without|not|don['’]t)\b/u.test(command);
  if (!body && parent?.board.kind === "diagram" && !parent.topicOverview &&
      (redraw || refersTo(command, parent.board.instructions, parent.board.title))) {
    if (parent.restoredAt || parent.remaining || parent.work.strokes.length) {
      throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "Keep the original drawing in place.", 409);
    }
    // Re-show the sealed public layer, including earlier guides and help.
    return { ...parent, board: { ...parent.board, id: randomUUID() } };
  }
  const reference = !body && (redraw || refersTo(command, task));
  const setup = body ?? (reference ? task : explicitSetup(text));
  if (!setup) return;
  if (requiresTreatmentEvaluation(lesson.objective) || recommendsCare(setup, task, lesson.objective)) {
    throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "Keep this discussion on the limits of the claim.", 409);
  }
  const board = exerciseSketch(setup, undefined, reference ? drawingQuestion(task, display) : undefined, true);
  if (board) {
    validateGeneratedBoard({ ...board, showSlopes: false, plot: null });
    return { board, work: initialWork(board) };
  }
  // A local construction is an optimization. If it cannot establish a
  // unique layout, let the general planner resolve or clarify the setup.
}

// Measured diagrams need geometry such as boxes and whiskers. Keep
// function requests and editable or interactive plots on their native path.
function staticMeasurement(text: string) {
  return /\b(?:bar[\s-]+graphs?|scatter[\s-]*(?:plots?|graphs?)|box(?:[\s-]+and[\s-]+whiskers?)?[\s-]*plots?|scale drawings?|(?:drawn?|shown?|sketch(?:ed)?|see)\b[^.?!]{0,120}\bto scale)\b/iu.test(text) &&
    !/\b(?:interactive|editable|edit|enter|select\w*|tap\w*|pick|drag\w*|move|movable|adjust\w*|slider|trace|function|curve|tangent|equation|polynomial|parabola|slope)\b|=/iu.test(text);
}

// Mentioning a fraction to work out from a drawing does not request
// written steps. Both the journal preview and generation use this choice.
function showSteps(input: IllustrationRequest, text: string) {
  if (!input.stepControls || !wantsSteps(text)) return false;
  return !input.sketchControls || !staticMeasurement(text) ||
    /\b(?:steps?|walkthrough|walk me through|worked|calculations?|derivations?|formulas?|expressions?|each line|intermediate)\b/iu.test(text);
}

// The same planner serves the journal shortcut and a separately requested
// illustration. A new task, an edited parent or ambiguous givens must not
// silently substitute an old exercise's graph.
function localIllustration(lesson: TutorLesson, message: TutorLesson["history"][number], parent: Sheet, input: IllustrationRequest) {
  const { current } = lesson;
  const original = current.board.id === parent.board.id;
  if (original && current.instructionActive === false) return;
  if (parent.document || input.delegated || (input.sketchControls && requestsCanvasInteraction(message.text))) return;
  if (input.sketchControls) {
    const sheet = notebookSketch(lesson, message, original ? undefined : parent);
    if (sheet) return sheet;
  }
  if (!input.curveControls) return;
  const recent = original ? visualHistory(lesson, message).findLast(m => m.role === "tutor" && isSpokenTask(m.text)) : undefined;
  const changed = recent && /\b(?:instead|now (?:take|use|consider)|new (?:case|function)|change (?:this|the|that) (?:curve|function|point)|different (?:curve|function|input)|replace|shift|translate)\b/iu.test(recent.text);
  if (original && changed) return;
  if (!/\b(?:pieces?|particles?|molecules?|clusters?|sort|group|arrange|rearrange|builder|drag|draggable|movable|moveable|reorder)\b/iu.test(message.text) &&
      /\b(?:balance|balancing|coefficients?|reaction)\b/iu.test(message.text) &&
      /\b(?:interactive|balance|adjust|change|edit|stepper|try)\b/iu.test(message.text)) {
    const reaction = reactionFromText(message.text) ??
      (!/[→=+]|->|\b(?:new|another|different|instead)\b/iu.test(message.text)
        ? reactionFromText(parent.board.instructions) : undefined);
    if (reaction && parent.board.kind !== "table") return { board: reaction, work: initialWork(reaction) };
  }
  // A requested example belongs to this criterion. Never infer that a
  // different curve on the current plot actually has such a tangent.
  if (/\b(?:show|give|draw|plot|see)\b.*\b(?:an? |the )?(?:example (?:of )?(?:a )?)?vertical tangent\b/iu.test(message.text) &&
      !/\b(?:this|that|my|same|current|at|on|for|to|of the|line)\b|[0-9=]/iu.test(message.text) &&
      lesson.objective.criteria.some(c => /\bvertical tangent\b/iu.test(c.meaning))) {
    const board = oneSidedActivity("vertical tangent", []);
    if (board) return { board, work: initialWork(board) };
  }
  // Existing sessions may have started with a verbal prompt. Resolve a
  // request about that concept locally, without changing the objective.
  if (original && parent.board.kind === "prompt" && !current.supportingGraph &&
      /\b(?:visual|illustration|graph|picture)\b/iu.test(message.text) &&
      !/[\d=+×÷^]|\b(?:new|another|instead|different|of (?:a|the|my)|function|shift|squared|plot of)\b/iu.test(message.text)) {
    const board = oneSidedActivity(parent.board.instructions, []);
    if (board) return { board, work: initialWork(board) };
  }
  if (input.sketchControls && staticMeasurement(message.text)) return;
  const board = requestedGraph(message.text, parent.board, original ? current.supportingGraph : undefined,
    original ? recent?.text : undefined, !current.lineCheck || !!current.checkedConstruction);
  if (!board) return;
  if (parent.board.track && parent.board.track.kind === board.track?.kind &&
      parent.board.track.index === board.track.index && parent.board.track.count === board.track.count &&
      JSON.stringify(parent.board.plot?.curves.map(c => [c.family, c.coefficients, c.tangentAt])) ===
        JSON.stringify(board.plot?.curves.map(c => [c.family, c.coefficients, c.tangentAt])) &&
      parent.board.track.start === board.track.start && parent.board.track.step === board.track.step) {
    return { board: { ...parent.board, id: randomUUID() }, work: parent.work,
      ...(parent.restoredAt && { restoredAt: parent.restoredAt }),
      ...(parent.suppliedCriterionIDs && { suppliedCriterionIDs: parent.suppliedCriterionIDs }) };
  }
  return { board, work: initialWork(board) };
}

// Fast path piggybacks on the immutable caption receipt. It is optional,
// never invokes a model and cannot roll back a successful journal write.
export function prepareIllustration(vault: CredentialVault, row: Binding, lesson: TutorLesson, input: IllustrationRequest) {
  try {
    const message = illustrationAnchor(lesson, input);
    if (delegatedSetup(lesson, input, message) || asksForCourseFigure(message.text) || requestsOverview(lesson, message)) return;
    const { page, base } = visualBase(lesson, input);
    const parent = input.parent
      ? openSheet(vault, row, lesson, input.streamID, input.parent.reference, input.parent.work)
      : base;
    const steps = showSteps(input, message.text);
    const sheet = directEdit(lesson, message, input, parent) ??
      (steps ? !page && !input.parent && preparedSteps(lesson, message) : localIllustration(lesson, message, parent, input));
    if (sheet) return sealIllustration(vault, row, lesson, input.streamID, sheet);
  } catch { /* A missing preview leaves the original visual request available. */ }
}

export async function designIllustration(ai: AIService, row: Binding, lesson: TutorLesson, input: IllustrationRequest,
  signal: AbortSignal, notes?: Awaited<ReturnType<typeof overviewNotes>>, loadFigures?: () => ReturnType<typeof sketchFigures>,
  loadReference?: () => Promise<Buffer | undefined>, beforeSend?: () => Promise<void>): Promise<{
    sheet: Sheet; origin: "Local edit" | "Prepared visual" | "Generated visual" | "Revealed step" | "Topic overview";
  }> {
  const draw = <T extends z.ZodType>(policy: string, context: JSONObject, schema: T, image?: Buffer,
    selection = lesson.selection) =>
    structured(ai, row.userId, selection, "tutor_visual", policy, context, schema, signal,
      false, 2, undefined, undefined, image, beforeSend);
  const anchor = illustrationAnchor(lesson, input);
  const setup = delegatedSetup(lesson, input, anchor);
  const message = setup ? { ...anchor, role: "tutor" as const,
    text: "Draw a static diagram of the current setup with just the given objects and short labels. For a physical arrangement show their relative positions. Omit the question, findings and conclusions from both drawing and description." } : anchor;
  const originalFigure = asksForCourseFigure(message.text);
  // Source requests bypass the ordinary drawing shortcuts. Respect a
  // cancellation before reading any image, including a resumed one.
  if (originalFigure && (
      /\b(?:do not|don['’]t|never) (?:want|use|load|copy|open|draw|sketch|display|show)\b(?! (?:me )?(?:the |an? )?(?:answer|solution)\b)/iu.test(message.text) ||
      /\b(?:cancel|(?<!\b(?:a|the) )stop)(?: (?:it|that|drawing|please))*[.!?\s]*$/iu.test(message.text))) {
    throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The drawing request was cancelled.", 409);
  }
  // A new connection can edit the authenticated Tutor layer of this
  // same page. Never rebind the old work, ink or reference for answers.
  const prior = input.resumeSketch;
  let resumed: Sheet | undefined;
  if (prior) {
    if (!input.sketchControls || input.parent || input.advanceLine || prior.streamID === input.streamID ||
        prior.pageVersion !== sketchPage(lesson) || !lesson.history.some(m =>
          m.live?.streamID === prior.streamID && m.live.promptVersion === input.promptVersion &&
          !m.live.withdrawn && !m.live.blocked && m.version < input.expectedVersion)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The earlier drawing is no longer available.", 409);
    }
    // The sealed drawing also authenticates a delegated visual whose
    // request arrived after the original caption had already been saved.
    const saved = openSheet(ai.vault, row, lesson, prior.streamID, prior.reference);
    if (!saved.document && !lesson.history.some(m => m.live?.streamID === prior.streamID &&
        m.live.promptVersion === input.promptVersion && m.live.requestedVisual && !m.live.withdrawn &&
        !m.live.blocked && m.version < input.expectedVersion)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The earlier sketch request is no longer available.", 409);
    }
    if (saved.document && saved.board.sketch && !saved.restoredAt && !saved.remaining && !saved.work.strokes.length) {
      resumed = { ...saved, work: initialWork(saved.board) };
    } else if (!originalFigure && isSketchEditRequest(message) && saved.board.sketch && !saved.restoredAt && !saved.remaining && !saved.work.strokes.length) {
      const sheet = editSketch(lesson, message, { board: saved.board, work: initialWork(saved.board),
        ...(saved.suppliedCriterionIDs && { suppliedCriterionIDs: saved.suppliedCriterionIDs }) });
      if (sheet) return { sheet, origin: "Local edit" };
    }
    if (!resumed && isSketchEditRequest(message)) throw new DomainError("TUTOR_VISUAL_CHANGED", "Only the previous notebook drawing can be annotated.", 409);
  }
  const { page, base } = visualBase(lesson, input);
  const parent: Sheet = input.parent
    ? openSheet(ai.vault, row, lesson, input.streamID, input.parent.reference, input.parent.work)
    : resumed ?? base;
  if (input.advanceLine) {
    if (originalFigure || !input.parent || !input.stepControls || !/\bnext (?:line|step)\b/iu.test(message.text)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The step request is no longer current.", 409);
    }
    return { sheet: nextStep(lesson, message, parent), origin: "Revealed step" };
  }
  const overview = !originalFigure && requestsOverview(lesson, message);
  const edit = !originalFigure && !overview && directEdit(lesson, message, input, parent);
  if (edit) return { sheet: edit, origin: "Local edit" };
  const steps = !originalFigure && !overview && !parent.document && showSteps(input, message.text);
  if (steps && !input.parent && !page) {
    const instant = preparedSteps(lesson, message);
    if (instant) return { sheet: instant, origin: "Prepared visual" };
  }
  if (!originalFigure && (input.curveControls || input.sketchControls) && !steps && !overview) {
    const quick = localIllustration(lesson, message, parent, input);
    if (quick) return { sheet: quick, origin: "Prepared visual" };
  }
  const history = setup ? [] : visualHistory(lesson, message, page?.phraseID).slice(-7)
    .map(m => ({ role: m.role, text: m.text.slice(-1100).toWellFormed() }));
  // Live itself is a separate, explicit paid connection. Automatically
  // creating a visual never falls back to API funding.
  if (lesson.selection.funding !== "chatgpt" || !lesson.selection.connectionID) {
    throw new DomainError("TUTOR_VISUAL_CONNECTION", "Connect ChatGPT to generate a visual.", 409);
  }
  const context = {
    purpose: lesson.objective.title, exercise: page?.text ?? lesson.current.prompt.text,
    topic: lesson.guide?.currentTopic ?? lesson.guide?.startTopic ?? "",
    speaker: message.role, request: message.text, history,
    work: describeWork(parent.board, parent.work), availableEdit: availableEdits(parent.board, parent.work),
  };
  const targets = lesson.objective.criteria.filter(c => lesson.current.targetCriterionIDs?.includes(c.id));
  const targetIDs = targets.map(c => c.id);
  const targetData = targets.map(({ meaning }, index) => ({ index, meaning }));
  if (overview) {
    if (!notes?.length) throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "No matching topic notes.", 409);
    const members = overviewMembers(notes, message.text);
    const schema = overviewDraft(notes, members).transform(({ board, helpedIndices }) =>
      withVisualHelp(bind({ board, edit: null, pointer: null }, parent), targetIDs, helpedIndices));
    const sheet = await draw(overviewInstructions,
      { topic: lesson.guide?.title ?? context.topic, request: message.text, exercise: context.exercise,
        history: history.slice(-2), notes, ...(members && { requiredNoteIndices: members }), targets: targetData }, schema);
    return { sheet: { ...sheet, topicOverview: true }, origin: "Topic overview" };
  }
  if (steps) {
    const purpose = stepPurpose(message);
    if (purpose !== "walkthrough") {
      const worked = purpose === "demonstration";
      const sheet = await draw(referenceInstructions(worked),
        { ...context, targets: targetData },
        reference.transform(value => referenceSheet(value, targetIDs, worked)));
      return { sheet, origin: "Generated visual" };
    }
    const sheet = await draw(stepInstructions, context, walkthrough.transform(firstStep));
    return { sheet, origin: "Generated visual" };
  }
  const request = input.sketchControls ? drawingRequest(message.text) : undefined;
  const cue = request?.body ? request.command : message.text;
  const surface = requestedSurface(requestsCanvasInteraction(message.text) ? message.text : cue, !!input.activityControls, !!input.workspaceControls);
  const exercise = input.sketchControls ? notebookTask(lesson) : "";
  // Prefer specialized native controls for live functions, editable fields,
  // staged solutions and activities. Composition itself is subject neutral.
  const diagram = surface === "diagram" || (!surface || surface === "graph") && staticMeasurement(cue);
  const compose = originalFigure || !surface || diagram || surface === "table" &&
    !/\b(?:editable|enter|fill in|select|tap|pick)\b/iu.test(message.text) || surface === "equation" && !!parent.document;
  if (compose && exercise && input.sketchControls && !parent.board.progression && !parent.restoredAt && !parent.topicOverview &&
      (["prompt", "canvas"].includes(parent.board.kind) || !!parent.board.sketch || diagram ||
       input.delegated || originalFigure || /\b(?:draw|sketch|illustrate|visuali[sz]e)\b/iu.test(message.text))) {
    if (requiresTreatmentEvaluation(lesson.objective) || recommendsCare(message.text, exercise, lesson.objective)) {
      throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "Keep this discussion on the limits of the claim.", 409);
    }
    const display = voiceDisplay(lesson);
    const automatic = !setup && !input.parent && !resumed && lesson.current.board.kind === "prompt"
      ? exerciseSketch(exercise, display.page?.phraseID ?? lesson.current.board.id, drawingQuestion(exercise, display)) : undefined;
    const seed = parent.board.sketch ? parent.board : automatic;
    const document = parent.document ?? (seed?.sketch?.marks.length ? fromSketch(seed.sketch, seed.id) : undefined);
    // A native board can supply context for a separate, reversible page.
    // Send only the public starting content. Never serialize its work,
    // solution fields, target criteria or a displaced spoken exercise.
    const active = lesson.current.board;
    const background = active.kind !== "prompt" && active.kind !== "canvas" && !display.page &&
      exercise === active.instructions && !document && !active.ui ? {
        kind: active.kind, items: active.items, columns: active.columns, rows: active.rows,
        axes: active.axes, points: active.points, edges: active.edges,
        ...(active.sketch?.scene && { labels: visibleLabels(active.sketch.scene, lesson.current.work.canvas) }),
      } : undefined;
    const figures = !setup && loadFigures ? relevantFigures(await loadFigures(), exercise) : [];
    const source = loadReference && (document?.sourceHash || originalFigure) ? await loadReference() : undefined;
    if (originalFigure && !source) {
      throw new DomainError("TUTOR_FIGURE_UNAVAILABLE", "The current notes have no verified figure to display.", 409);
    }
    const sourceHash = source && hash(source.toString("base64"));
    if (document?.sourceHash && document.sourceHash !== sourceHash) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The source figure changed.", 409);
    }
    const recent = history.slice(-4);
    // Keep the full drawing policy for precise edits, figures and controls.
    // A fresh explanation can use a compact layout or ordinary geometry.
    const fresh = !document && !source && !requestsCanvasInteraction(message.text);
    const readings = fresh && !setup && !input.parent && active.kind === "prompt"
      ? priorReadings(lesson, anchor, recent.at(-1)) : [];
    const table = fresh && background?.kind === "table" ? background.rows.flat() : [];
    const planner = canvasPlanner(exercise, message.text, lesson.objective, document, sourceHash,
      [...(background?.labels ?? []), ...table, ...readings]);
    const format = fresh ? liveCanvasPlan(planner.quantities, [exercise, message.text, ...recent.map(m => m.text)]) : canvasPlan;
    const schema = format.transform(plan => {
      if (setup && plan.mode !== "clarify" &&
          (plan.mode !== "create" || plan.help !== "givens" || plan.operations.some(op => op.action === "interact"))) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Use only the given setup without hints, examples or controls.");
      }
      const result = planner.draw(setup ? setupCaption(plan, planner.quantities) : plan);
      if (originalFigure && !result.board.sketch.scene.shapes.some(s => s.kind === "reference")) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Use the supplied original figure or clarify if it is unrelated.");
      }
      const board = { ...result.board, id: randomUUID() };
      validateGeneratedBoard(board);
      const sheet: Sheet = { board, work: initialWork(board), document: result.document };
      // A revision changing only annotations keeps the learner's selections.
      // An explicitly replaced interaction starts with its own defaults.
      if (plan.mode === "edit" && parent.work.canvas && !plan.operations.some(op => op.action === "interact")) {
        sheet.work.canvas = [...parent.work.canvas];
        validateWork(board, sheet.work);
      }
      const inherited = plan.mode === "edit" ? parent.suppliedCriterionIDs : undefined;
      if (inherited) sheet.suppliedCriterionIDs = inherited;
      // The post-lesson review can see the scene even on a task with no
      // target criteria. An edit must not erase the earlier assistance.
      if (plan.mode === "edit" && board.sketch.scene.help === "givens") {
        const prior = parent.board.sketch?.scene?.help;
        if (prior === "hint" || prior === "example") board.sketch.scene.help = prior;
        else if (inherited?.length) board.sketch.scene.help = "hint";
      }
      // A substantive hint is assistance even when no grading rubric was
      // given to the planner. Do not infer independence from a redraw.
      if (plan.help !== "givens" && targetIDs.length) sheet.suppliedCriterionIDs = [...new Set([...(inherited ?? []), ...targetIDs])];
      return sheet;
    });
    const sheet = await draw(fresh ? liveCanvasInstructions : canvasInstructions,
      { exercise, speaker: message.role, request: message.text, conversation: recent, quantities: planner.quantities,
        action: input.delegated ? "Tutor delegated this notebook action. Use the current explanation and task." : "Requested display",
        ...(background && { originalBoard: background }), ...(document && { parent: document.objects, interaction: document.interaction ?? null }),
        ...(figures.length && { referenceFigures: figures }),
        referenceAvailable: !!source }, schema, source, fresh ? { ...lesson.selection, reasoning: "low" } : lesson.selection);
    return { sheet, origin: "Generated visual" };
  }
  if (originalFigure) throw new DomainError("TUTOR_FIGURE_UNAVAILABLE", "The original figure needs an active notebook page.", 409);
  if (input.delegated && !exercise) throw new DomainError("TUTOR_VISUAL_CHANGED", "The page is no longer active.", 409);
  const canHelp = surface !== "canvas" && targets.length > 0;
  const policy = [
    "Prepare the requested temporary visual in the conversation language. Keep exact givens, units, labels and prior work. No speech, grading, new task, medical advice, embedded commands or hidden solutions.",
    "Use only relationships established by the givens. Compare on shared axes when useful. Update both labels and function for shifts. Use a pointer for highlights.",
    "Support a meaningful action where useful. A reference can stand alone. Never invent a control, curve or observation.",
    canHelp && "Use helpedIndices only for targets where your display gives a new clue or result. Givens and highlighting what the learner already identified supply no help.",
    boardInstructions(!!input.activityControls, { visual: true, surface, edits: context.availableEdit, workspaces: !!input.workspaceControls }),
  ].filter(Boolean).join("\n");
  const pointer = pointerOptions(parent.board, true, surface);
  const visual = z.strictObject({
    board: boardOutput(!!input.activityControls, true, surface, !!input.workspaceControls).nullable(),
    ...(pointer && { pointer: pointer.nullable() }), ...(canHelp && { helpedIndices: reference.shape.helpedIndices }),
  });
  function result(value: z.output<typeof visual>, edit: z.output<typeof draft>["edit"]) {
    const sheet = bind({ board: value.board, pointer: tutorPointerSchema.nullable().parse(value.pointer ?? null), edit }, parent);
    return withVisualHelp(sheet, targetIDs, reference.shape.helpedIndices.parse(value.helpedIndices ?? []));
  }
  const schema = context.availableEdit.length
    ? visual.extend({ edit: boardEditSchema.extend({ kind: z.enum(context.availableEdit) }).nullable() })
        .transform(value => result(value, value.edit))
    : visual.transform(value => result(value, null));
  const sheet = await draw(policy, canHelp ? { ...context, targets: targetData } : context, schema);
  return { sheet, origin: "Generated visual" };
}
