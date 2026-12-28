import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AIService, CredentialVault } from "./ai.js";
import { DomainError } from "./core.js";
import { mutationSchema, structured, uuid } from "./structured.js";
import { availableEdits, boardEditSchema, boardInstructions, boardWorkSchema, describeWork, editBoard, openingBoard,
  boardOutput, generatedBoardSchema, initialWork, pointerOptions, requestedSurface, tutorPointerSchema, validateGeneratedBoard, validatePointer, validateWork,
  type TutorBoardWork } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { drawingQuestion, isSpokenTask, voiceDisplay } from "./tutor-live-question.js";
import { notebookTask } from "./tutor-notebook.js";
import { tutor023 } from "./tutor-version.js";
import { isReservedQuestion } from "./tutor-guided-handoff.js";
import { at } from "./tutor-plot.js";
import { oneSidedActivity, requestedGraph } from "./tutor-math-visual.js";
import { sketchDraft, sketchInstructions, textArt } from "./tutor-sketch.js";
import { exerciseSketch } from "./tutor-diagram.js";
import { diagramFacts, statedDiagram } from "./tutor-diagram-facts.js";
import { recommendsCare, requiresTreatmentEvaluation } from "./tutor-material.js";
import { editSketch, isSketchEditRequest } from "./tutor-sketch-edit.js";
import { relevantFigures, type sketchFigures } from "./tutor-sketch-figures.js";
import { diagramGrounding, diagramPremises, diagramValues } from "./tutor-sketch-values.js";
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
});
export type IllustrationRequest = z.output<typeof illustrationRequest>;
type Binding = { id: string; userId: string; subjectId: string };
const context = (row: Binding, lesson: TutorLesson, stream: string) =>
  ["tutor-illustration-v1", row.userId, row.subjectId, row.id, lesson.objective.id, lesson.objective.version,
    lesson.current.episodeID, lesson.current.board.id, spokenTaskVersion(lesson), stream].join("/");

// A spoken variation can replace the diagram without changing the graded
// prompt. Bind new drawing references, including a branch or merge that
// uses the native diagram. Overviews and restored work have their own scope.
function sketchPage(lesson: TutorLesson) {
  const display = voiceDisplay(lesson);
  if (!notebookTask(lesson, display)) throw new DomainError("TUTOR_VISUAL_CHANGED", "The page is no longer active.", 409);
  return display.page?.version ?? display.promptVersion;
}

export function sealIllustration(vault: CredentialVault, row: Binding, lesson: TutorLesson, stream: string, sheet: Sheet) {
  const drawing = sheet.board.sketch || sheet.board.kind === "diagram" && !sheet.topicOverview && !sheet.restoredAt &&
    lesson.settings.voiceVersion === tutor023 && lesson.current.board.kind === "prompt";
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
        ...(saved.remaining && { remaining: saved.remaining }) };
    }
  } catch { /* A stale sheet is never evidence for the next task. */ }
  throw new DomainError("TUTOR_VISUAL_CHANGED", "The visual belongs to a different exercise.", 409);
}

export function readIllustration(vault: CredentialVault, row: Binding, lesson: TutorLesson, stream: string,
  reference: string, work?: TutorBoardWork): VisibleSheet {
  const { remaining: _held, ...visible } = openSheet(vault, row, lesson, stream, reference, work);
  return visible;
}

// A caption may be followed by brief tutor speech while the visual is
// prepared. Never carry it over a learner correction, revised caption,
// new question, delegation to another task, or a switch to shared media.
export function illustrationAnchor(lesson: TutorLesson, input: IllustrationRequest) {
  const { current, history } = lesson;
  const index = history.findIndex(m => m.version === input.expectedVersion ||
    (m.live?.phraseID === input.phraseID && m.live.visualAnchor?.version === input.expectedVersion &&
      m.live.visualAnchor.revision === input.revision));
  const message = history[index], live = message?.live;
  const revision = message?.version === input.expectedVersion ? live?.revision : live?.visualAnchor?.revision;
  if (!message || !live || current.board.id !== input.boardID || current.wrapped ||
      lesson.settings.sourceIDs.length || "pendingGoal" in lesson || lesson.suspended || lesson.suggestion ||
      lesson.spokenBoundary || current.draft.trim() || live.streamID !== input.streamID ||
      live.phraseID !== input.phraseID || revision !== input.revision || live.withdrawn ||
      (live.uncertain && !live.visualOnly) || live.visual || live.visualOutcome || live.blocked || live.promptVersion !== input.promptVersion ||
      input.promptVersion !== spokenTaskVersion(lesson) || sessionIntent(message.text) === "finish" ||
      (input.sketchControls && (voiceDisplay(lesson).page?.version ?? 0) > input.expectedVersion) ||
      history.slice(index + 1).some(m => m.live?.streamID !== input.streamID ||
        m.live.promptVersion !== input.promptVersion || m.live.blocked || m.live.visual || m.live.uncertain ||
        m.live.withdrawn || (m.role === "tutor" ? isSpokenTask(m.text) :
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

// Keep unambiguous edits on the same mathematical data. Never ask a model
// to transcribe coefficients, coordinates or an existing learner selection
// just to move a pointer, display a computed value or translate a curve.
function directEdit(lesson: TutorLesson, message: TutorLesson["history"][number], input: IllustrationRequest, parent: Sheet): Sheet | undefined {
  const surface = input.sketchControls && requestedSurface(message.text, !!input.activityControls, !!input.workspaceControls);
  if (input.sketchControls && (!surface || surface === "diagram")) {
    const sketch = editSketch(lesson, message, input.parent ? parent : undefined);
    if (sketch) return sketch;
  }
  const { text } = message;
  const { board, work } = parent;
  const request = text.normalize("NFC").trim().toLowerCase().replace(/’/gu, "'")
    .replace(/[?!.,]+$/u, "").replace(/\s+/gu, " ")
    .replace(/^(?:(?:can you|could you|would you|please|let me|let's|i'll|just|now|can we|show me) )+/u, "")
    .replace(/,? please$/u, "");
  const blank = /^(?:(?:open|give|bring up|create|make|show|use|can i have|can i get|i need|i want|i'd like) (?:me )?)?(?:(?:a|an|the) )?(?:(?:(?:blank|empty|clean|new|editable) )?(?:sketch ?pad|drawing (?:space|board|pad)|canvas|whiteboard)|(?:blank|empty|clean|editable) (?:board|page))(?: please| to (?:draw|write)(?: on)?)?$/u;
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

// Both the local graph resolver and the generator see only this exercise.
// Keep a withdrawn announcement in the transcript, never as graph data.
function visualHistory(lesson: TutorLesson, message: TutorLesson["history"][number]) {
  const prior = lesson.history.slice(0, lesson.history.indexOf(message));
  return prior.flatMap(({ live, role, text }) => {
    if (!live || live.streamID !== message.live?.streamID || live.promptVersion !== message.live.promptVersion ||
        live.visual || live.withdrawn || live.blocked || live.uncertain) return [];
    const content = text.slice(live.currentQuestionAt ?? 0);
    if (role === "tutor" && isReservedQuestion(lesson, content)) return [];
    return [{ role, text: content }];
  });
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

// Unsupported subjects can still carry measurements. "Draw the water
// cycle" must not import a jug's capacity just because both mention water.
function namesNewSubject(command: string, exercise: string) {
  const words = (s: string) => s.toLowerCase().replace(/['’]s\b/gu, "").match(/[\p{L}']+/gu) ?? [];
  const known = new Set(words(exercise));
  const topic = command.replace(/\b(?:what )?(?:you|we) (?:just )?(?:said|described|discussed|mentioned)\b/gu, "");
  return words(topic).some(w => !known.has(w) && !drawingWord.test(w) && !currentDrawing.test(w) &&
    !/^(?:and|with|from|want|need|measurements?|scale|flowchart|free|body)$/u.test(w));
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
    .replace(/ without (?:(?:giving|revealing|showing) )?(?:(?:the |an? )?(?:answer|solution)|solving (?:it|this|the problem))(?: please)?$/u, "");
  const parts = text.trim().split(/(?<=[.!?:;])\s+|\s+(?=(?:can|could|would|will) you (?:please )?(?:draw|sketch|show|illustrate|visuali[sz]e)\b)/iu);
  if (parts.length > 1) for (const i of [0, parts.length - 1]) {
    const clause = normalize(parts[i]!).replace(/\bfollowing /u, "");
    const command = i === 0 ? clause.replace(/ the following$/u, " this") : clause;
    if (!drawingVerb.test(command)) continue;
    const body = (i ? parts.slice(0, -1) : parts.slice(1)).join(" ").replace(/,$/u, "");
    if (!refersTo(command, body)) continue;
    const aside = normalize(body);
    if (repeatQuestion.test(aside) || drawingAside.test(aside)) return { command };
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
      (/\b(?:do not|don't|never|cancel|stop|you said)\b/u.test(words) ||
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
  // A failed consistency or layout check is not permission to guess a
  // side, invent an omitted measurement or order an ambiguous list.
  if (statedDiagram(setup) || diagramFacts(setup) || /\b(?:pivot|fulcrum|hinge|right[ -]triangle|right[ -]angled?|right at|rectangle|(?:north|east|south|west|left|right) of|above|below|flows? (?:from|into|to)|leads? to|(?:suppl(?:y|ies)|pays?|sends?) .+ to)\b|→|->/iu.test(setup)) {
    throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The setup needs more detail for an accurate sketch.", 409);
  }
}

// The same planner serves the journal shortcut and a separately requested
// illustration. A new task, an edited parent or ambiguous givens must not
// silently substitute an old exercise's graph.
function localIllustration(lesson: TutorLesson, message: TutorLesson["history"][number], parent: Sheet, input: IllustrationRequest) {
  const { current } = lesson;
  const original = current.board.id === parent.board.id;
  if (original && current.instructionActive === false) return;
  if (input.sketchControls) {
    const sheet = notebookSketch(lesson, message, original ? undefined : parent);
    if (sheet) return sheet;
  }
  if (!input.curveControls) return;
  const recent = visualHistory(lesson, message).findLast(m => m.role === "tutor" && isSpokenTask(m.text));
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
    if (requestsOverview(lesson, message)) return;
    const parent = input.parent
      ? openSheet(vault, row, lesson, input.streamID, input.parent.reference, input.parent.work)
      : lesson.current;
    const steps = input.stepControls && wantsSteps(message.text);
    const sheet = directEdit(lesson, message, input, parent) ??
      (steps ? preparedSteps(lesson, message) : localIllustration(lesson, message, parent, input));
    if (sheet) return sealIllustration(vault, row, lesson, input.streamID, sheet);
  } catch { /* A missing preview leaves the original visual request available. */ }
}

export async function designIllustration(ai: AIService, row: Binding, lesson: TutorLesson, input: IllustrationRequest,
  signal: AbortSignal, notes?: Awaited<ReturnType<typeof overviewNotes>>, loadFigures?: () => ReturnType<typeof sketchFigures>): Promise<{
    sheet: Sheet; origin: "Local edit" | "Prepared visual" | "Generated visual" | "Revealed step" | "Topic overview";
  }> {
  const message = illustrationAnchor(lesson, input);
  // Only an explicit local construction may build on the sealed public
  // drawing from an interrupted stream. Never rebind the old reference
  // for answers, reuse the old work, or supply it to a generator.
  const prior = input.resumeSketch;
  if (prior && isSketchEditRequest(message)) {
    if (!input.sketchControls || input.parent || input.advanceLine || prior.streamID === input.streamID ||
        prior.pageVersion !== sketchPage(lesson) || !lesson.history.some(m =>
          m.live?.streamID === prior.streamID && m.live.promptVersion === input.promptVersion &&
          m.live.requestedVisual && !m.live.withdrawn && !m.live.blocked && m.version < input.expectedVersion)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The earlier drawing is no longer available.", 409);
    }
    const saved = openSheet(ai.vault, row, lesson, prior.streamID, prior.reference);
    if (saved.board.sketch && !saved.restoredAt && !saved.remaining && !saved.work.strokes.length) {
      const sheet = editSketch(lesson, message, { board: saved.board, work: initialWork(saved.board),
        ...(saved.suppliedCriterionIDs && { suppliedCriterionIDs: saved.suppliedCriterionIDs }) });
      if (sheet) return { sheet, origin: "Local edit" };
    }
    throw new DomainError("TUTOR_VISUAL_CHANGED", "Only the previous notebook drawing can be annotated.", 409);
  }
  const parent = input.parent
    ? openSheet(ai.vault, row, lesson, input.streamID, input.parent.reference, input.parent.work)
    : lesson.current;
  if (input.advanceLine) {
    if (!input.parent || !input.stepControls || !/\bnext (?:line|step)\b/iu.test(message.text)) {
      throw new DomainError("TUTOR_VISUAL_CHANGED", "The step request is no longer current.", 409);
    }
    return { sheet: nextStep(lesson, message, parent), origin: "Revealed step" };
  }
  const overview = requestsOverview(lesson, message);
  const edit = !overview && directEdit(lesson, message, input, parent);
  if (edit) return { sheet: edit, origin: "Local edit" };
  const steps = !overview && input.stepControls && wantsSteps(message.text);
  if (steps && !input.parent) {
    const instant = preparedSteps(lesson, message);
    if (instant) return { sheet: instant, origin: "Prepared visual" };
  }
  if ((input.curveControls || input.sketchControls) && !steps && !overview) {
    const quick = localIllustration(lesson, message, parent, input);
    if (quick) return { sheet: quick, origin: "Prepared visual" };
  }
  const history = visualHistory(lesson, message).slice(-7)
    .map(m => ({ role: m.role, text: m.text.slice(-1100).toWellFormed() }));
  // Live itself is a separate, explicit paid connection. Automatically
  // creating a visual never falls back to API funding.
  if (lesson.selection.funding !== "chatgpt" || !lesson.selection.connectionID) {
    throw new DomainError("TUTOR_VISUAL_CONNECTION", "Connect ChatGPT to generate a visual.", 409);
  }
  const context = {
    purpose: lesson.objective.title, exercise: lesson.current.prompt.text,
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
    const sheet = await structured(ai, row.userId, lesson.selection, "tutor_visual", overviewInstructions,
      { topic: lesson.guide?.title ?? context.topic, request: message.text, exercise: context.exercise,
        history: history.slice(-2), notes, ...(members && { requiredNoteIndices: members }), targets: targetData }, schema, signal, false, 2);
    return { sheet: { ...sheet, topicOverview: true }, origin: "Topic overview" };
  }
  if (steps) {
    const purpose = stepPurpose(message);
    if (purpose !== "walkthrough") {
      const worked = purpose === "demonstration";
      const sheet = await structured(ai, row.userId, lesson.selection, "tutor_visual", referenceInstructions(worked),
        { ...context, targets: targetData },
        reference.transform(value => referenceSheet(value, targetIDs, worked)), signal, false, 2);
      return { sheet, origin: "Generated visual" };
    }
    const sheet = await structured(ai, row.userId, lesson.selection, "tutor_visual", stepInstructions,
      context, walkthrough.transform(firstStep), signal, false, 2);
    return { sheet, origin: "Generated visual" };
  }
  const request = input.sketchControls ? drawingRequest(message.text) : undefined;
  const cue = request?.body ? request.command : message.text;
  const surface = requestedSurface(cue, !!input.activityControls, !!input.workspaceControls);
  const allowSketch = input.sketchControls && (!surface || surface === "diagram");
  const exercise = allowSketch ? notebookTask(lesson) : context.exercise;
  const body = request?.body;
  const setup = body ?? (allowSketch && (explicitSetup(message.text) ?? message.text));
  // References to a supported setup were resolved locally. A different
  // request (even one with no numbers of its own) must not inherit it.
  const separate = setup && (!!body || diagramValues(setup.replace(/\b(?:that|this|same) one\b/giu, "")).size > 0 ||
    /\b(?:another|new|different|instead|has|containing|lies|stands)\b|→|->/iu.test(setup) ||
    namesNewSubject(request?.command ?? "", exercise) || !!diagramFacts(exercise) || /\b(?:pivot|fulcrum|hinge)\b/iu.test(exercise));
  const subject = (separate ? "" : exercise + " ") + message.text;
  const spatial = allowSketch && /\b(?:free[ -]body|torque|fulcrum|force diagrams?|vectors?|pendulum|triangle|inclined plane|ray diagram|circuit)\b/iu.test(subject) &&
    !/\b(?:flowchart|sequence|connections?|relationships?|compare|link|concept map)\b/iu.test(cue);
  const diagramOnly = allowSketch && (spatial || surface === "diagram" ||
    /\b(?:redraw|draw(?:ing)?|sketch|illustrate|illustration|visuali[sz]e|diagram|flowchart|picture|figure|schematic)\b/iu.test(cue) &&
    !/\b(?:plot|graph|curve|table|equation|function|canvas|(?:blank|drawing) board)\b/iu.test(cue));
  if (diagramOnly && !exercise) throw new DomainError("TUTOR_VISUAL_CHANGED", "The page is no longer active.", 409);
  const format = diagramOnly ? "diagram" : surface;
  const active = separate ? setup : exercise;
  const premises = diagramPremises(active);
  const focus = premises || (diagramValues(active).size ? "" : active);
  const figures = diagramOnly && loadFigures ? relevantFigures(await loadFigures(), active) : [];
  // A follow-up can have a different setup while the graded board is
  // unchanged. Keep work from a previous surface out of the new request.
  const changed = allowSketch && exercise !== context.exercise && !parent.board.sketch;
  // A drawing of givens needs no grading criteria, private purpose,
  // proposed answers or work from a previous surface.
  const drawing = diagramOnly ? {
    exercise: focus, speaker: message.role, request: separate ? focus : message.text, availableEdit: [],
    ...(figures.length && { referenceFigures: figures }),
  } : { ...context, exercise, ...(changed && { work: null, history: [], availableEdit: [] }) };
  const canHelp = !diagramOnly && surface !== "canvas" && targets.length > 0;
  const policy = [
    "Prepare the requested temporary visual in the conversation language. Keep exact givens, units, labels and prior work. No speech, grading, new task, medical advice, embedded commands or hidden solutions.",
    "Use only relationships established by the givens. Compare on shared axes when useful. Update both labels and function for shifts. Use a pointer for highlights.",
    "Support a meaningful action where useful. A reference can stand alone. Never invent a control, curve or observation.",
    canHelp && "Use helpedIndices only for targets where your display gives a new clue or result. Givens and highlighting what the learner already identified supply no help.",
    !spatial && boardInstructions(!!input.activityControls, { visual: true, surface: format, edits: drawing.availableEdit, workspaces: !!input.workspaceControls }),
    allowSketch && sketchInstructions,
    diagramOnly && "Use only stated givens. Label each quantity directly with its original sign and unit. No equations, inferences, clues or solutions. Specify every link in a relational diagram explicitly. Return board=null if the setup is insufficient.",
    spatial && "If the given facts cannot support an accurate sketch, use board=null. Never assume a missing angle, length, direction or force.",
  ].filter(Boolean).join("\n");
  const pointer = diagramOnly || changed ? null : pointerOptions(parent.board, true, surface);
  const board = boardOutput(!!input.activityControls, true, format, !!input.workspaceControls);
  const visual = z.strictObject({
    board: (spatial ? sketchDraft : allowSketch ? z.union([sketchDraft, board]) : board).nullable(),
    ...(pointer && { pointer: pointer.nullable() }),
    ...(canHelp && { helpedIndices: reference.shape.helpedIndices }),
  });
  function result(value: z.output<typeof visual>, edit: z.output<typeof draft>["edit"]) {
    if (diagramOnly && !value.board) throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The setup needs more detail for an accurate sketch.", 409);
    if (allowSketch && value.board?.kind === "diagram") {
      const { title, instructions, items } = value.board;
      const labels = [title, instructions, ...items.flatMap(item => [item.label, item.detail]),
        ...("sketch" in value.board && value.board.sketch ? value.board.sketch.marks.map(m => m.label) : [])];
      if (labels.some(s => textArt.test(s))) throw new DomainError("INVALID_TUTOR_BOARD", "Use sketch marks instead of text art.");
      const grounded = diagramGrounding(active);
      if (labels.some(s => !grounded(s) || recommendsCare(s, focus, lesson.objective)) ||
          !grounded(instructions, title) || items.some(item => !grounded(item.detail, item.label))) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Use only the stated quantities with their original signs and units. Omit answers and calculations.");
      }
      if (!value.board.sketch && items.length > 1 && !value.board.edges.length) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Supply the explicit links. An empty edge list would display an implicit sequence.");
      }
      if (/\b(?:torque|pivot|fulcrum)\b/iu.test(subject) &&
          labels.some(s => /(?:τ|\btorque)\s*(?:=|is)\s*[-+−]?\d|\d\s*(?:n|newtons?)\s*[·⋅*×-]?\s*(?:[cm]?m|(?:centi|milli)?met(?:er|re)s?)\b/iu.test(s))) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Draw only the given arrangement, without a proposed or calculated torque.");
      }
    }
    const sheet = bind({ board: value.board, pointer: tutorPointerSchema.nullable().parse(value.pointer ?? null), edit }, parent);
    return withVisualHelp(sheet, targetIDs, reference.shape.helpedIndices.parse(value.helpedIndices ?? []));
  }
  const schema = !spatial && drawing.availableEdit.length
    ? visual.extend({ edit: boardEditSchema.extend({ kind: z.enum(drawing.availableEdit) }).nullable() })
        .transform(value => result(value, value.edit))
    : visual.transform(value => result(value, null));
  const sheet = await structured(ai, row.userId, lesson.selection, "tutor_visual", policy,
    canHelp ? { ...drawing, targets: targetData } : drawing, schema, signal, false, 2);
  return { sheet, origin: "Generated visual" };
}
