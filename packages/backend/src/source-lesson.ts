import { z } from "zod";
import type { LearningObjective, MaterialDelivery, MaterialPart } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash } from "./core.js";
import type { LessonInput, readingResolver, resolveReading, SourcePin } from "./lesson-sources.js";
import { isPrompt } from "./material-reading.js";
import { asJSON, structured } from "./structured.js";
import { openingBoard } from "./tutor-board.js";
import type { TutorLesson, TutorTurn } from "./tutor-lesson.js";
import { teachingCore, teachingPreferences } from "./tutor-reasoning.js";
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

// A saved reading is a session focus. The wire format requires one UUID
// even without a curriculum, so conceptID holds the item ID on this variant.
// No concept membership, marking criteria or independent work is implied.
export function readingGoal({ delivery: { item, parts }, items, companions }: Reading): LearningObjective {
  const reading = { id: item.id, version: item.version };
  const focus = parts.find(p => p.segmentID === items[0]?.segmentID && !p.context);
  const label = focus?.concern ? "Reading to check" : focus?.correction ? "Corrected reading" : item.title;
  const title = focus?.page == null ? label : label + " · p. " + focus.page;
  return {
    id: hash(["reading", item.id]), version: hash(items), reading, title,
    dimension: isPrompt(item.role) ? "application" : "explanation",
    teachingIntent: isPrompt(item.role) ? "Choose a way to approach the question and justify each step."
      : item.role === "example" ? "Explain why a step works and decide whether it transfers to a changed case."
      : item.role === "figure" || item.role === "table" ? "Use a visible feature to support a prediction and check its limits."
      : companions.some(c => c.relation === "compares") ? "Compare the claims and explain what evidence distinguishes them."
      : "Explain a claim in your own words and test it against a different case.",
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
  if (hash(readingGoal(await resolve(reading))) !== pin.proof) throw stale();
  return { ...pin, revisionID };
}

function openingText({ item, parts }: MaterialDelivery, focus: MaterialPart, comparison?: MaterialDelivery) {
  const page = focus.page == null ? "" : " on page " + focus.page;
  const text = focus.text.trim();
  if (focus.concern) return "The wording" + page + " may be unclear. Which detail should we check against the original first?";
  if (item.role === "example" || focus.role === "example" || focus.reading?.role === "step") {
    return "In the worked example" + page + ", what makes the first step valid?";
  }
  if (isPrompt(focus.role) || focus.reading?.role === "question") {
    // Plain-text stems, choices and subparts often lack a structural
    // role. Preserve their order and never clip a condition to fit.
    if (item.issue || parts.some(p => p.concern || p.role === "example" || p.reading?.role === "step")) {
      return "Which details in the original question" + page + " should we verify before choosing a method?";
    }
    const task = parts.map(p => (p.correction ? "Your correction — " : "") + p.text.trim()).join("\n");
    if (task.length <= 360 && text) return task;
    return "Which of the givens in the question" + page + " would you use first, and why?";
  }
  if (focus.role === "figure" || focus.role === "table") {
    const labels = focus.role === "table" && focus.reading?.role === "table" ? focus.reading.cells :
      parts.filter(p => p.label && !p.context && !p.concern && p.reading?.parentID === focus.segmentID).map(p => p.text);
    const names = labels?.filter(s => s.trim() && s.length <= 50);
    if (names && names.length >= 2) return "How would you use “" + names[0] + "” and “" + names[1] + "” to explain the " + focus.role + page + "?";
    return "Which two features of the " + focus.role + page + " would you compare first, and what would that tell you?";
  }
  if (text && text.length <= 235) {
    if (focus.correction) return "Your correction reads “" + text + "”\nHow does that change your interpretation?";
    if (/[?？؟]$/u.test(text)) return text;
    if (focus.reading?.role === "equation") return "“" + text + "”\nWhich quantity could you change to test this relationship?";
    const other = comparison?.parts.find(p => !p.context && !p.label && !p.concern && !p.correction &&
      (p.role === "account" || p.role === "reading") && p.reading?.role !== "step" && p.reading?.role !== "heading");
    if (other && comparison?.item.role !== "example" && other.text.length + text.length <= 255) {
      return "“" + text + "”\n“" + other.text + "”\nWhere do these two accounts agree or differ?";
    }
    return "“" + text + "”\nWhat’s an example of this in your own words?";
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

export function startReading({ delivery, items, companions }: Reading, goal: LearningObjective) {
  const focus = delivery.parts.find(p => p.segmentID === items[0]?.segmentID && !p.context);
  if (!focus) throw new DomainError("TUTOR_STALE", "Reopen this section from the subject.", 409);
  try {
    return ungraded(goal, openingText(delivery, focus, companions.find(c => c.relation === "compares")?.delivery), true);
  } catch (error) {
    // An approved source can still contain unsupported board markup.
    if (!(error instanceof DomainError) || error.code !== "INVALID_TUTOR_BOARD") throw error;
    return ungraded(goal, "Which detail in the section would you use first, and why?", true);
  }
}

// The response format has no slots for marks, new targets or citations.
// A follow-up question stays inside the same reading even after a skip.
const response = z.strictObject({
  text: z.string().trim().min(1).max(1600).refine(t => t.isWellFormed() && !t.includes("\0")),
  supplemental: z.boolean(),
});

export async function discussReading(ai: AIService, userID: string, lesson: TutorLesson, turn: TutorTurn,
  heard: { question: string; history: { role: string; text: string }[] }, sources: LessonInput, signal: AbortSignal) {
  const { objective, selection, settings } = lesson;
  if (!sources.evidence) throw new DomainError("TUTOR_STALE", "Reopen this section from the subject.", 409);
  const next = turn.action === "next";
  const policy = [
    teachingCore, teachingPreferences(settings),
    "This is ungraded. Respond to their actual reasoning without scores, mastery claims or implied checks against an answer key.",
    "Use the specific evidence and preserve conditions and uncertainty. Distinguish the source from your own examples. Set supplemental for added material.",
    "Never quote machine interpretations or learner corrections as original wording. Check uncertain details with the learner. Avoid inferring missing material from excerpts.",
    "Keep explanations short. For a hint offer one clue. For an explanation teach the missing idea. Never solve an independent question for them.",
    "Discuss a visible worked step when asked, without reciting the result. Invite a prediction before the next step.",
    "Ask one concrete question at a time. If stuck, use a simpler contrast. Keep supplied numbers, units and symbols intact.",
    "Stay with the current section. Never promise a display or another goal. Use plain text. For voice keep it speakable.",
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
  }, sources.image);
  return { ...ungraded(objective, text, next), supplemental };
}
