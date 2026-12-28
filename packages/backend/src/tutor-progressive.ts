import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { TutorActivityUI } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { validateActivity } from "./tutor-activity.js";
import { initialWork, validateGeneratedBoard, validateWork, type TutorBoard, type TutorBoardWork } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { helpRequest, conversationRepair } from "./tutor-live-focus.js";
import { sessionIntent } from "./tutor-session-intent.js";
import { secantSteps } from "./tutor-secant-steps.js";
import { activeQuestion } from "./tutor-live-question.js";
import { spokenTaskVersion } from "./tutor-live-support.js";

// Each line shows something already given or established, then leaves
// ONE new decision open. There is deliberately no field for a grade.
const line = z.strictObject({
  label: z.string().min(1).max(80), detail: z.string().min(1).max(280),
  question: z.string().min(2).max(200), field: z.string().min(1).max(40),
});
export const walkthrough = z.strictObject({
  title: z.string().min(1).max(100), kind: z.enum(["equation", "steps"]),
  lines: z.array(line).min(1).max(6),
});
type Line = z.output<typeof line>;
type Plan = z.output<typeof walkthrough>;
export type VisibleSheet = {
  board: TutorBoard; work: TutorBoardWork; restoredAt?: number; suppliedCriterionIDs?: string[];
  // A read-only reference, even when opened later from a recorded moment.
  topicOverview?: true;
};
// The remaining lines live only inside the existing authenticated,
// opaque reference. They are never presented, summarized or assessed.
export type StepSheet = VisibleSheet & { remaining?: Line[]; document?: import("./tutor-canvas.js").CanvasDocument };

const shared = [
  "Use the conversation language. Keep the exact task, givens and units. Use equation for notation, steps for a process. No medical advice.",
  "Use plain labels and Unicode or LaTeX inside \\(…\\) or \\[…\\] for math. No macros, HTML, URLs, code, grades or claim the learner produced any line.",
].join("\n");

export const stepInstructions = [
  shared,
  "Build a short editable walkthrough. Each line starts with established information and leaves one specific question ending in a question mark. Name the blank field briefly.",
  "A later line can show the previous result. Avoid duplicate lines. Keep the answer to each active question hidden until the learner has tried it or requested help.",
].join("\n");

// A formula, written reminder or explicitly requested demonstration can
// stand on its own. It has no answer field or privileged advance signal.
export const reference = walkthrough.pick({ title: true, kind: true }).extend({
  caption: z.string().min(1).max(200),
  items: z.array(line.pick({ label: true, detail: true })).min(1).max(6),
  helpedIndices: z.array(z.number().int().nonnegative()),
});

export function referenceInstructions(demonstration: boolean) {
  return [shared, "Give only the requested reference with a short caption. No quiz or blank fields.",
    demonstration ? "Show the requested worked solution through its conclusion. Check each step."
      : "Show just the requested formula or established detail. Preserve any practice decision for the learner.",
    "List only the target indices for which you supply a clue, step or result. Givens alone supply no help.",
  ].join("\n");
}

function safeLine(text: string) {
  return !!text.trim() && text.isWellFormed() &&
    !/[\p{Cc}]|<\/?[a-z][^>]*>|https?:\/\/|\\(?:input|include|href|def|require|newcommand)\b/iu.test(text);
}

export function referenceSheet(draft: z.output<typeof reference>, targets: string[], worked = false): StepSheet {
  const { title, kind, caption, items, helpedIndices } = draft;
  if (![title, caption, ...items.flatMap(item => [item.label, item.detail])].every(safeLine)) {
    throw new DomainError("INVALID_TUTOR_BOARD", "Use plain reference lines.");
  }
  const board: TutorBoard = { id: randomUUID(), title, kind, instructions: caption, items,
    columns: [], rows: [], axes: null, plot: null, edges: [], points: [], showSlopes: false };
  validateGeneratedBoard({ ...board, showSlopes: false, plot: null });
  return withVisualHelp({ board, work: initialWork(board) }, targets, helpedIndices, worked);
}

// Store only the affected criteria in the sealed sheet. A pointer or edit
// can add a clue, but cannot undo help still visible on the same display.
export function withVisualHelp(sheet: StepSheet, targets: string[], indices: number[], worked = false): StepSheet {
  if (new Set(indices).size !== indices.length || indices.some(i => !Number.isInteger(i) || !targets[i]) ||
      worked && targets.length > 1 && !indices.length) {
    throw new DomainError("INVALID_TUTOR_BOARD", "Identify the specific targets helped using distinct target indices.");
  }
  const supplied = worked && targets.length === 1 ? targets : indices.map(i => targets[i]!);
  if (!supplied.length) return sheet;
  return { ...sheet, suppliedCriterionIDs: [...new Set([...(sheet.suppliedCriterionIDs ?? []), ...supplied])] };
}

function stepUI(field: string): TutorActivityUI {
  const ui: TutorActivityUI = { layout: "list", links: "none", pieces: [], groups: [],
    fields: [{ kind: "text", label: field, min: 0, max: 0, options: [] }] };
  validateActivity(ui);
  return ui;
}

function stageContent(title: string, kind: Plan["kind"], visible: TutorBoard["items"], active: Line) {
  const { label, detail, question, field } = active;
  const items = [...visible, { label, detail }];
  const content = { kind, title, instructions: question, items, columns: [], rows: [], axes: null,
    plot: null, edges: [], points: [], showSlopes: false };
  validateGeneratedBoard(content);
  return { ...content, ui: stepUI(field) };
}

function stage(title: string, kind: Plan["kind"], visible: TutorBoard["items"], lines: Line[],
  selection: number[]): StepSheet {
  const [active, ...remaining] = lines;
  if (!active) throw new DomainError("TUTOR_VISUAL_CHANGED", "The last step is already visible.", 409);
  const board: TutorBoard = { ...stageContent(title, kind, visible, active), id: randomUUID(),
    progression: { index: visible.length + 1, count: visible.length + lines.length } };
  const work = { ...initialWork(board), selected: selection };
  validateWork(board, work);
  return { board, work, remaining };
}

function reveal(plan: Plan, index: number, selection: number[] = []): StepSheet {
  const { lines, title, kind } = walkthrough.parse(plan);
  const seen = new Set<string>();
  const visible: TutorBoard["items"] = [];
  for (const [i, l] of lines.entries()) {
    const key = l.detail.normalize("NFC").replace(/\s+/gu, "");
    if (!key || seen.has(key) || !/^[^?？؟]+[?？؟]$/u.test(l.question.trim()) ||
        ![title, l.label, l.detail, l.question].every(safeLine)) {
      throw new DomainError("INVALID_TUTOR_BOARD", "Use distinct short steps with one open question and plain labels.");
    }
    // Validate even the initially hidden parts before issuing a reference.
    seen.add(key);
    if (i !== index) stageContent(title, kind, visible, l);
    visible.push({ label: l.label, detail: l.detail });
  }
  return stage(title, kind, visible.slice(0, index), lines.slice(index), selection);
}

export function firstStep(plan: Plan): StepSheet { return reveal(plan, 0); }

export function stepPurpose(message: TutorLesson["history"][number]) {
  const text = message.text;
  // A tutor announcement or a request for a first step is never permission
  // to reveal the completed exercise.
  if (message.role === "student" && !/\b(?:without|don['’]t|do not|not|hint|first step|no solution|ohne|nicht)\b/iu.test(text) &&
      /\b(?:fully worked|worked (?:example|solution)|(?:complete|full|entire) (?:solution|derivation|calculation)|(?:solve|work) (?:it|this) (?:out )?for me|show me (?:the |how to get (?:to )?the )?(?:final )?(?:answer|solution)|vollständige (?:lösung|herleitung))\b/iu.test(text)) {
    return "demonstration";
  }
  if (/\b(?:walk(?:through| me through)|step[- ]by[- ]step|intermediate|each (?:line|step)|next (?:line|step)|derivation|workings?|worked steps?|schritt für schritt|rechenweg)\b/iu.test(text)) return "walkthrough";
  return /\b(?:formulas?|formulae|equations?|expressions?|difference quotient|reference|formeln?|gleichung(?:en)?)\b/iu.test(text)
    ? "reference" : "walkthrough";
}

export function wantsSteps(text: string) {
  if (/\b(?:balanc(?:e|ing)|coefficients?|reaction|builder|drag|link|connect|rearrange)\b/iu.test(text) &&
      !/\b(?:derivation|step[- ]by[- ]step|intermediate steps?)\b/iu.test(text)) return false;
  if (/\b(?:plot|graph|draw|chart|sketch|table|sort|diagram|canvas|pieces|builder|highlight|reorder)\b/iu.test(text) &&
      !/\b(?:formulas?|equations?|expressions?) (?:on (?:the |my )?screen|in writing)\b/iu.test(text)) return false;
  return /\b(?:formula(?:s|e)?|equations?|expressions?|derivations?|algebra|calculations?|expansions?|workings?|substitutions?|numerators?|denominators?|fractions?|quotients?|intermediate steps?|step[- ]by[- ]step|worked (?:example|steps?|solution)|each (?:line|step)|formeln?|gleichung(?:en)?|rechenweg)\b/iu.test(text);
}

function preparedPlan(board: TutorBoard) {
  if (board.track?.kind === "secant" &&
      /\b(?:change from A to B|secant|nonzero h|slope of AB)\b/u.test(board.instructions)) return secantSteps(board);
}

// Text sessions use the same verified graph and reveal one line per
// explicit request. Keep the original graph and edits available to switch
// back to. Never resume a plan on a different case or altered prefix.
function textPlan(lesson: TutorLesson) {
  const { current, settings } = lesson;
  const { board, previous } = current;
  if (lesson.spokenBoundary || settings.sourceIDs.length || settings.mode !== "topic" ||
      lesson.suspended || lesson.detour || lesson.suggestion || current.wrapped || current.instructionActive === false ||
      !current.targetCriterionIDs?.length || !settings.activityControls || "pendingGoal" in lesson) return;
  // A past call alone cannot retire a written exercise. A different
  // spoken assignment on this same board must not inherit its walkthrough.
  const prompt = spokenTaskVersion(lesson);
  if (lesson.lastLiveVersion && lesson.lastLiveVersion >= prompt) {
    const active = activeQuestion(lesson);
    if (active.reserved || active.uncertain ||
        active.spoken && !active.question.trim().endsWith(board.instructions.trim())) return;
    if (lesson.history.some(m => m.live?.promptVersion === prompt && !m.live.withdrawn &&
        (m.live.visibleStep || m.live.requestedVisual && !m.live.visualOutcome))) return;
  }
  if (!board.progression) return previous?.board.progression ? undefined : preparedPlan(board);
  const { index, count } = board.progression;
  if (!previous || previous.priorTask || index < 1 || index >= count || board.items.length !== index) return;
  const plan = preparedPlan(previous.board);
  const line = plan?.lines[index - 1];
  if (plan && line && plan.lines.length === count && board.title === plan.title && board.kind === plan.kind &&
      board.items.every(({ label, detail }, i) => label === plan.lines[i]?.label && detail === plan.lines[i]?.detail) &&
      board.instructions === line.question && board.ui?.fields.length === 1 &&
      board.ui.fields[0]?.label === line.field) return plan;
}

export function canShowStep(lesson: TutorLesson) { return !!textPlan(lesson); }

export function preparedTextStep(lesson: TutorLesson, work: TutorBoardWork) {
  const plan = textPlan(lesson);
  if (!plan || work.strokes.length) {
    throw new DomainError("TUTOR_ACTION", "Finish the current work before showing another step.", 409);
  }
  return reveal(plan, lesson.current.board.progression?.index ?? 0, work.selected).board;
}

// Only an anchored request about THIS graph gets the instant version.
// New quantities or changed examples use the actual conversation instead.
export function preparedSteps(lesson: TutorLesson, message: TutorLesson["history"][number]) {
  const { board, instructionActive } = lesson.current;
  if (instructionActive === false || !wantsSteps(message.text) ||
      /[\d=+×÷^]|\b(?:new|another|different|example|instead|shift|replace|area|integral|tangent line|other function)\b/iu.test(message.text)) return;
  const index = lesson.history.indexOf(message);
  if (index < 0 || lesson.history.slice(0, index).some(m => m.live && m.live.streamID === message.live?.streamID &&
      m.live.promptVersion === message.live?.promptVersion && !m.live.withdrawn &&
      /\b(?:instead use|new (?:case|example|function)|now (?:take|consider|suppose)|another (?:case|example)|different (?:function|input)|what if|replace|shift|translate)\b/iu.test(m.text))) return;
  const plan = preparedPlan(board);
  if (!plan) return;
  // Use the focused generator for specific requests that go beyond
  // setting up this graph. A stock first line could be a step backwards
  // or answer a different question.
  if (/\b(?:expand(?:ed|ing)?|expansions?|simplif\w*|cancel\w*|numerators?|denominators?|substitut\w*|general (?:rule|formula)|my (?:formula|equation|quotient))\b/iu.test(message.text)) return;
  const purpose = stepPurpose(message);
  if (purpose === "demonstration") return;
  if (purpose === "reference" && !/\b(?:first step|without|don't|do not)\b/iu.test(message.text)) {
    const targets = lesson.current.targetCriterionIDs ?? [];
    if (targets.length > 1) return;
    return referenceSheet({ title: plan.title, kind: plan.kind, caption: plan.lines[1]!.label,
      items: plan.lines.slice(0, 2).map(({ label, detail }) => ({ label, detail })),
      helpedIndices: targets.length ? [0] : [] }, targets);
  }
  return reveal(plan, 0);
}

export function nextStep(lesson: TutorLesson, message: TutorLesson["history"][number], parent: StepSheet): StepSheet {
  const { board, work, remaining } = parent;
  const current = board.progression;
  const reject = () => new DomainError("TUTOR_VISUAL_CHANGED", "Stay on the visible step until the learner has tried it or requested help.", 409);
  if (!current || (board.kind !== "equation" && board.kind !== "steps") || !remaining?.length ||
      remaining.length + current.index !== current.count || parent.restoredAt ||
      !message.live?.requestedVisual || message.live.uncertain || message.live.visual || message.live.withdrawn ||
      /\b(?:don't|do not|not yet|hold on|cancel|wait|stop|nicht)\b/iu.test(message.text)) throw reject();
  // A direct learner request is always help. A tutor can reveal its own
  // next line only after a response on this exact displayed stage.
  if (message.role === "tutor") {
    const answer = lesson.history.slice(0, lesson.history.indexOf(message)).findLast(m => m.role === "student");
    const live = answer?.live;
    if (!answer || !live || live.streamID !== message.live.streamID || live.promptVersion !== message.live.promptVersion ||
        live.visibleStep?.boardID !== board.id || live.blocked || live.visual || live.withdrawn ||
        live.uncertain || live.requestedVisual || live.endMs > message.live.startMs + (live.confirmationOverlap ? 300 : 0) ||
        sessionIntent(answer.text) ||
        helpRequest(answer.text) || conversationRepair(answer.text) ||
        /^(?:(?:please|bitte)[, ]+)*(?:yes|sure|okay|ok|yeah|thanks|thank you|got it|i see|i understand|ja|genau|right|wait|hold on|one second|one moment|warte|danke)(?:[, ]+(?:please|bitte|thanks))?[,.!\s]*$/iu.test(answer.text)) throw reject();
  }
  const next = stage(board.title, board.kind, board.items, remaining, work.selected);
  if (parent.suppliedCriterionIDs) next.suppliedCriterionIDs = parent.suppliedCriterionIDs;
  return next;
}
