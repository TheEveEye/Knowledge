import { z } from "zod";
import type { LearningObjective, MaterialDelivery, MaterialPart, ReadingKind } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash } from "./core.js";
import type { LessonInput, readingResolver, resolveReading, SourcePin } from "./lesson-sources.js";
import { inseparable, isFigureLocator, isPrompt, taskLabel } from "./material-reading.js";
import { solutionWarning } from "./material-warnings.js";
import { asJSON, structured } from "./structured.js";
import { openingBoard } from "./tutor-board.js";
import type { TutorLesson, TutorTurn } from "./tutor-lesson.js";
import { courseConnection, croppedDiagramGuidance, teachingCore, teachingPreferences } from "./tutor-reasoning.js";
import type { TutorReply } from "./tutor-teaching.js";

type Reading = Awaited<ReturnType<typeof resolveReading>>;

function prompt(text: string) {
  return openingBoard({ kind: "prompt", prompt: text, labels: [], points: [], criterionIndices: [] });
}

function ungraded(goal: LearningObjective, text: string, newBoard: boolean): TutorReply {
  return {
    objectiveID: goal.id, text, move: "stay", caseKind: "practice", board: newBoard ? prompt(text) : null,
    pointer: null, edit: null, probeCriterionID: null, targetCriterionIDs: [], helpedCriterionIDs: [],
    boardEvidenceCriterionIDs: [], assessments: [], recognition: null, suggestion: null, citations: [], supplemental: false,
  };
}

// These purposes can travel in a private Live instruction. Course words,
// including the learner's corrections, belong only in the public task.
const purpose = {
  question: "Work through the original question using its givens and support each conclusion with evidence.",
  example: "Explain the setup of the selected example and predict how a changed condition would affect the method.",
  data: "Use a visible feature to support a prediction and check its limits.",
  accounts: "Compare the accounts and explain which evidence supports or limits each claim.",
  application: "Apply the focal idea in a new situation and justify the decision with a specific detail.",
  passage: "Explain a claim in your own words and test it against a different case.",
  check: "Verify the uncertain wording against the original before reasoning from it.",
} satisfies Record<ReadingKind,string>;

export function readingOpening(goal: LearningObjective) {
  const kind = goal.reading?.kind;
  return kind === "application" || kind === "question" || kind === "example" ? kind : "source";
}

// Ordinary reading starts remain instant. Offer a scenario on the
// existing, learner-requested example turn only, under this session's
// own model and funding selection. Do not replace an assigned problem.
export function offerReadingCase({ settings, objective, history, current }: TutorLesson) {
  return !!settings.reading && !!objective.reading && history.length === 1 &&
    history[0]?.role === "tutor" && history[0].text === current.board.instructions &&
    current.board.kind === "prompt" && !current.draft && !current.wrapped &&
    (objective.reading.kind === "application" || objective.reading.kind === "passage");
}

const certain = (p: MaterialPart) => p.visibility === "open" && !p.context && !p.correction && !p.concern &&
  !p.addition && !p.reading?.uncertainty && !inseparable(p);
const worked = (p: MaterialPart) => p.role === "example" || p.reading?.role === "step";
const asked = (p: MaterialPart) => !p.context && !worked(p) && (isPrompt(p.role) || p.reading?.role === "question" ||
  !p.label && p.reading?.role !== "heading" && /[?？؟]\s*$/u.test(p.text));

function topic(parts: MaterialPart[]) {
  return parts.find(p => p.focus && p.focus.length <= 100 && p.focus.trim() &&
    p.text.includes(p.focus) && certain(p) && !asked(p) && !p.label && !isFigureLocator(p.text, p.reading))?.focus;
}

function section({ delivery, items, companions }: Reading) {
  const { item, parts } = delivery;
  const focus = parts.find(p => p.segmentID === items[0]?.segmentID && !p.context);
  if (!focus) throw new DomainError("TUTOR_STALE", "Reopen this section from the subject.", 409);
  const name = topic(parts);
  const comparison = item.role === "account" && companions.find(c =>
    c.relation === "compares" && c.delivery.item.role === "account");
  const kind: ReadingKind = item.role === "example" ? "example" :
    isPrompt(item.role) || asked(focus) || !name && parts.some(asked) ? "question" :
    focus.concern ? "check" : worked(focus) ? "example" :
    focus.role === "figure" || focus.role === "table" ? "data" :
    comparison ? "accounts" :
    name && (!item.issue || parts.some(p => p !== focus && p.concern === item.issue)) &&
      !focus.correction && ["reading", "reference"].includes(item.role) ? "application" : "passage";
  return { focus, name, comparison, kind };
}

// Never turn the first matching sentence of a longer argument into a
// standalone claim. Tables, figures and corrections have their own views.
function showPassage({ item, parts, excerpt }: Reading["delivery"]) {
  return !excerpt && !item.issue && parts.length <= 10 && parts.reduce((n,p) => n + p.text.length,0) <= 740 &&
    parts.some(p => p.reading?.role !== "heading") &&
    parts.every(p => certain(p) && !p.excerpt && !p.label && !asked(p) &&
      ["reading","reference"].includes(p.role) && ["heading","body","given","equation"].includes(p.reading?.role ?? "body"));
}

// A saved reading is a session focus. The wire format requires one UUID
// even without a curriculum, so conceptID holds the item ID on this variant.
// No concept membership, marking criteria or independent work is implied.
export function readingGoal(resolved: Reading): LearningObjective {
  const { delivery: { item }, items } = resolved;
  const { focus, name, kind } = section(resolved);
  // Pins can include a companion that didn't fit. Describe only what
  // Tutor can see, using the very same projection as the book.
  const rows = [resolved.delivery, ...resolved.companions.map(c => c.delivery)];
  const parts = rows.flatMap(r => r.parts);
  const files = new Set(parts.map(p => p.sourceID)).size;
  const pages = files === 1 ? [...new Set(parts.flatMap(p => p.page == null ? [] : [p.page]))].sort((a,b) => a-b) : [];
  const reading: NonNullable<LearningObjective["reading"]> = { id: item.id, version: item.version, kind,
    count:rows.length, files, pages,
    ...(rows.some(r => r.excerpt) && { excerpt:true }),
    ...(kind === "application" && showPassage(resolved.delivery) && { showPassage:true }),
    ...(resolved.additional && { additional:resolved.additional }) };
  const label = focus.concern ? "Reading to check" : focus.correction ? "Corrected reading" :
    kind === "question" ? "Source task" : name ?? item.title;
  const title = focus.page == null ? label : label + " · p. " + focus.page;
  return {
    id: hash(["reading", item.id]), version: hash(items), reading, title,
    dimension: kind === "question" || kind === "application" ? "application" : "explanation",
    teachingIntent: purpose[kind],
    demonstrationForms: [], conceptID: item.id, conceptIDs: [], materialIDs: [item.id],
    prerequisiteConceptIDs: [], criteria: [],
  };
}

// Revision IDs only accelerate checks inside an owned subject snapshot.
// The exact item, companions and focus still define the edition. A change
// elsewhere in the subject can refresh the stamp without changing the goal.
export async function checkedReadingPin(resolve: ReturnType<typeof readingResolver>, revisionID: string,
  reading: NonNullable<TutorLesson["settings"]["reading"]>, goal: LearningObjective, pin: SourcePin | null | undefined) {
  const stale = () => new DomainError("TUTOR_STALE", "This reading changed. Reopen it from the subject.", 409);
  if (!goal.reading || !pin?.items?.length || goal.reading.id !== reading.id || goal.reading.version !== reading.version ||
      pin.items[0]?.id !== reading.id || pin.items[0].version !== reading.version ||
      pin.proof !== hash(goal) || goal.version !== hash(pin.items)) throw stale();
  if (revisionID && pin.revisionID === revisionID) return pin;
  if (hash(readingGoal(await resolve(reading,goal.reading.additional))) !== pin.proof) throw stale();
  return { ...pin, revisionID };
}

function originalTask({ parts, item }: MaterialDelivery, page: string) {
  // A linked reading can contain a complete worked example, or several
  // pages of necessary evidence. Keep it available separately. Never let
  // it replace the actual task or turn an independent question into a hint.
  const drawings = new Set(parts.filter(p => p.role === "figure").map(p => p.sourceID + "/" + p.segmentID));
  const inDrawing = (p: MaterialPart) => p.reading?.role === "body" &&
    drawings.has(p.sourceID + "/" + p.reading.parentID) && !asked(p) && !p.correction &&
    p.text.length <= 18 && p.text.trim().split(/\s+/u).length <= 3;
  const lines = parts.filter(p => !p.label && !inDrawing(p) && !isFigureLocator(p.text, p.reading) && !worked(p) &&
    (!p.context || p.reading?.role === "given"));
  const text = (list: MaterialPart[]) => list.map(p => p.correction ? "Your correction — " + p.text.trim() :
    p.reading?.role === "heading" ? p.text.trim().replace(/^#{1,6}\s+/u,"") : p.text.trim()).join("\n");
  const task = text(lines);
  // Long evidence can be supplied separately. Keep ordinary stems,
  // choices and subparts with the task even without explicit question tags.
  const body = lines.filter(p => asked(p) || !p.context && (p.reading?.role === "instruction" ||
    p.role === "reading" && p.reading?.role !== "heading"));
  const questions = text(lines.filter(p => asked(p) && !taskLabel(p)));
  const complete = [task, questions && text(body), questions].find(t => t && t.length <= 360);
  if (item.issue === solutionWarning && !parts.some(p => p.concern && !worked(p))) {
    const verify = "The supplied solution may contain a mistake. Work from the givens first.";
    if (complete) return complete.length + verify.length < 360 ? verify + "\n" + complete : complete;
    return verify + " Which detail in the question" + page + " sets the first constraint?";
  }
  if (item.issue || parts.some(p => p.concern && !worked(p))) {
    const verify = "Check the wording and supporting details against the original" + page + " before answering.";
    return complete && complete.length + verify.length < 360 ? verify + "\n" + complete : verify;
  }
  if (complete) return complete;
  return "Use the full question" + page + " in your reading. Which detail sets the first constraint on your answer?";
}

// A transcription can use a grouped subscript without math delimiters.
// Typeset only a small symbolic relation. Never reinterpret commands,
// a task's prose, a filename or the verbatim source quotation.
function showRelation(text: string) {
  const term = /\p{L}(?:_(?:[\p{L}\d]+|\{[\p{L}\d]+\}))?/gu;
  if (!text.includes("_") || !/^[\d =+−\-·×*]+$/u.test(text.replace(term,"")) ||
      /\p{L}{2,}/u.test(text.replace(/_(?:[\p{L}\d]+|\{[\p{L}\d]+\})/gu,""))) return text;
  const formula = text.replace(/_(?:([\p{L}\d]+)|\{([\p{L}\d]+)\})/gu,
    (_, plain:string, grouped:string) => "_{" + (plain ?? grouped) + "}");
  return "\\(" + formula + "\\)";
}

function exampleTask(parts: MaterialPart[], page: string, name: string | undefined, focus?: MaterialPart) {
  const local = parts.filter(p => !p.context && !p.label);
  const setup = local.find(p => certain(p) && p.text.length <= 140 && p.reading?.role === "given");
  // Only identify an intermediate relation. A lone or final equation,
  // a solved value and a step from a linked example stay off the board.
  const steps = local.filter(p => ["step", "equation"].includes(p.reading?.role ?? "") ||
    p.role === "example" && p.text.includes("="));
  const expression = (t: string) => /\p{L}/u.test(t) && /.[+−\-×·]./u.test(t);
  const relation = steps.slice(0, -1).find(p => {
    if (!certain(p) || p.text.length > 130 || !/^[^=\n]+=[^=\n]+$/u.test(p.text) ||
        /\b(?:answer|result|hence|finally|therefore)\b/iu.test(p.text)) return false;
    const [left = "", right = ""] = p.text.split("=").map(t => t.trim());
    const symbol = (s: string) => /^\p{L}(?:_(?:[\p{L}\d]+|\{[\p{L}\d]+\}))?$/u.test(s);
    const factors = right.split(/\s*[×·*]\s*|\s+/u);
    return expression(left) || left === "0" && expression(right) ||
      symbol(left) && factors.length === 2 && factors.every(symbol);
  });
  const which = name ? "the example about “" + name + "”" : "the worked example";
  if (relation) return "In " + which + page + ", what does each term in “" + showRelation(relation.text) + "” represent?";
  if (setup) return "“" + setup.text + "”\nWhich part of this setup determines the first step, and why?";
  // An illustration in prose need not be a procedure. Point to a term
  // the student can actually find, without quoting the worked reasoning.
  if (name && focus?.focus === name && focus.role === "reading" && focus.reading?.role === "body" &&
      certain(focus) && !focus.label && !asked(focus) && focus.text.includes(name) &&
      /^[\p{L}\p{M}][\p{L}\p{M} ’'-]{0,48}$/u.test(name) &&
      !local.some(p => isPrompt(p.role) || p.role === "figure" && p.segmentID === focus.reading?.parentID))
    return "Open the example" + page + ". What does “" + name + "” mean here? Pick one nearby detail that helps you explain it.";
  return "In " + which + page + ", what would you do first, and which detail justifies that step?";
}

function openingText(resolved: Reading) {
  const parts = resolved.delivery.parts.filter(p => !p.excerpt);
  const { name, kind, focus, comparison } = section(resolved);
  const page = focus.page == null ? "" : " on page " + focus.page;
  const text = focus.text.trim();
  if (focus.excerpt) return "Which detail in this excerpt" + page +
    " would you want to check in the original before drawing a conclusion?";
  if (kind === "question") return originalTask({ ...resolved.delivery, parts }, page);
  if (focus.concern) return "The wording" + page + " may be unclear. Which detail should we check against the original first?";
  if (focus.correctionFrom) {
    const change = focus.reading?.cells?.length ? focus.reading.cells.join(" · ") : text;
    const updated = change.length <= 180 ? "You changed this line to “" + change + "”. " : "";
    return updated + "Which detail in the linked update supports your change, and what difference does it make?";
  }
  if (kind === "example") return exampleTask(parts, page, name, resolved.delivery.item.issue ? undefined : focus);
  if (kind === "application") {
    if (parts.some(p => certain(p) && p.reading?.role === "equation"))
      return "When could you use “" + name + "”? What would you need to check first?";
    if (!showPassage(resolved.delivery))
      return "Would you like to try a short example of “" + name + "” or ask a question about it first?";
    return "In a new situation involving “" + name + "”, what would you look for, and what would it tell you?";
  }
  if (focus.role === "figure" || focus.role === "table") {
    const labels = focus.role === "table" && focus.reading?.role === "table" ? focus.reading.cells :
      parts.filter(p => p.label && !p.context && !p.concern && p.reading?.parentID === focus.segmentID).map(p => p.text);
    const names = labels?.filter(s => s.trim() && s.length <= 50);
    if (focus.role === "table" && names && labels && names.length === labels.length && certain(focus)) {
      const entries = parts.filter(p => p.sourceID === focus.sourceID && p.reading?.role === "row" &&
        p.reading.parentID === focus.segmentID && p.reading.cells?.length === labels.length && certain(p));
      const [a,b] = entries.map(p => p.reading?.cells?.[0]?.trim());
      if (a && b && a !== b && a.length <= 45 && b.length <= 45 && names.length >= 2) {
        const columns = "“" + names[1] + "”" + (names.length === 3 ? " and “" + names[2] + "”" : "");
        return "Compare “" + a + "” and “" + b + "” using " + columns + ". What conclusion can you support?";
      }
    }
    if (names && names.length >= 2) return "How would you use “" + names[0] + "” and “" + names[1] + "” to explain the " + focus.role + page + "?";
    return "Which two features of the " + focus.role + page + " would you compare first, and what would that tell you?";
  }
  if (comparison) {
    const claim = (p: typeof focus, account: MaterialDelivery) => certain(p) && !p.excerpt && !p.label && !worked(p) &&
      (p.role === "account" || p.role === "reading") && p.reading?.role !== "heading" && p.text.trim() !== account.item.author;
    const other = comparison.delivery.parts.find(p => p.segmentID === comparison.segmentID && !p.context);
    if (other && claim(other,comparison.delivery) && claim(focus,resolved.delivery) && other.text.length + text.length <= 255) {
      return "“" + text + "”\n“" + other.text + "”\nWhich claim can both accounts support, and where does the evidence stop?";
    }
    return "Which claim can you support with one detail from each account? Keep the limits of each source in view.";
  }
  if (text && text.length <= 235) {
    if (focus.correction) return "Your correction reads “" + text + "”\nHow does that change your interpretation?";
    if (/[?？؟]$/u.test(text)) return text;
    if (focus.reading?.role === "equation") return "“" + text + "”\nWhich quantity could you change to test this relationship?";
    return "“" + text + "”\nWhat’s an example of this, and which detail makes it fit?";
  }
  // A long section may begin with a heading or a whole sentence we can
  // point back to. Never present a clipped claim as the complete reading.
  const heading = parts.find(p => !p.context && !p.concern && !p.correction &&
    p.reading?.role === "heading" && p.role !== "example" && p.text.length <= 120);
  if (heading) return "In “" + heading.text + "”, which detail best supports the main idea, and why?";
  const first = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text).containing(0)?.segment.trim();
  if (first && !focus.correction && first.length <= 200 && /[.!。！]$/u.test(first)) {
    return "The passage begins “" + first + "”\nWhich later detail supports or qualifies that opening?";
  }
  return "Which detail in the passage" + page + " best supports its main idea, and why?";
}

export function startReading(resolved: Reading, goal: LearningObjective) {
  try {
    return ungraded(goal, openingText(resolved), true);
  } catch (error) {
    // An approved source can still contain unsupported board markup.
    if (!(error instanceof DomainError) || error.code !== "INVALID_TUTOR_BOARD") throw error;
    const kind = readingOpening(goal);
    const fallback = kind === "question" ? "Use the full original task in your reading, including its supporting details." :
      kind === "application" ? "In a new situation, which detail would decide whether the idea applies?" :
      "Which detail in the section would you use first, and why?";
    return ungraded(goal, fallback, true);
  }
}

// The response format has no slots for marks, new targets or citations.
// A follow-up question stays inside the same reading even after a skip.
const response = z.strictObject({
  text: z.string().trim().min(1).max(1600).refine(t => t.isWellFormed() && !t.includes("\0")),
  supplemental: z.boolean(),
});

export async function discussReading(ai: AIService, userID: string, lesson: TutorLesson, turn: TutorTurn,
  heard: { question: string; history: { role: string; text: string }[] }, sources: LessonInput, signal: AbortSignal,
  beforeSend: () => Promise<void>) {
  const { objective, selection, settings } = lesson;
  if (!sources.evidence) throw new DomainError("TUTOR_STALE", "Reopen this section from the subject.", 409);
  const next = turn.action === "next";
  const example = next && offerReadingCase(lesson);
  const policy = [
    teachingCore, teachingPreferences(settings), courseConnection,
    ...(sources.image ? [croppedDiagramGuidance(sources.evidence)] : []),
    "This is ungraded. Respond to their actual reasoning without scores, mastery claims or implied checks against an answer key.",
    "Use the specific evidence and preserve conditions and uncertainty. Distinguish the source from your own examples. Set supplemental for added material.",
    "Never quote machine interpretations or learner corrections as original wording. Check uncertain details with the learner. Avoid inferring missing material from excerpts.",
    "Keep explanations short. For a hint offer one clue. For an explanation teach the missing idea. Never solve an independent question for them.",
    "Use the chosen task first. Keep its exact constraints and requested evidence. Supply missing source passages when available. Ask for clarification if they are absent.",
    "Keep worked comparisons separate until after their attempt. Discuss a requested step without reciting the result. Invite a prediction before the next step.",
    "For an application, use their situation or offer one explicitly hypothetical case. Ask which detail matters and what alternative it rules out.",
    "Ask one concrete question at a time. If stuck, use a simpler contrast. Keep supplied numbers, units and symbols intact.",
    "Stay with the selected reading. When they ask about another reading they added, explain what it contributes and identify its printed page when supplied. Never promise a display or another goal. Use plain text. For voice keep it speakable.",
    "You only have the supplied sections. Distinguish evidence missing here from evidence missing from the course. Never imply that you searched other pages.",
    example ? "They chose a Tutor example instead of making up a situation. In 360 characters or fewer give one short, explicitly hypothetical case. " +
      "Use the selected reading's actual distinction or condition. Change one detail or contrast two plausible options. " +
      "Ask for one decision and a reason. Give the needed observations, with no keyword giveaway or answer. " +
      "Do not repeat a source example or assume facts, rules, or diagrams outside the reading. If a necessary premise is unclear, ask what to check first." :
      next ? "They requested a new task. Give one fresh, self-contained question in at most 360 characters, with all givens." : "",
  ].join("\n");
  const { text, supplemental } = await structured(ai, userID, selection, "tutor_exchange", policy, {
    courseSources: sources.evidence, purpose: objective.teachingIntent, scope: settings.scope, practice: settings.practice,
    feedback: settings.feedback, currentPrompt: heard.question, history: asJSON(heard.history.slice(-12)),
    action: turn.action, message: turn.message,
  }, response, signal, false, 2, undefined, value => {
    if (next) {
      if (value.text === heard.question.trim() || heard.history.some(m => m.role === "tutor" && m.text.trim() === value.text)) {
        throw new DomainError("INVALID_TUTOR_REPLY", "Use a genuinely different example for the new question.");
      }
      prompt(value.text);
    }
  }, sources.image, beforeSend);
  return { ...ungraded(objective, text, next), supplemental: next || supplemental };
}
