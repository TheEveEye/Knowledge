import type { TutorLesson } from "./tutor-lesson.js";
import { drawingQuestion, voiceDisplay } from "./tutor-live-question.js";
import { exerciseSketch } from "./tutor-diagram.js";
import { recommendsCare, requiresTreatmentEvaluation } from "./tutor-material.js";

// Presentation only. Never promote a caption, an inferred diagram or a
// learner's private notebook to an assigned exercise or evidence of work.
export function notebookTask(lesson: TutorLesson, display = voiceDisplay(lesson)): string {
  const { current, settings } = lesson;
  if (display.retired || "pendingGoal" in lesson || current.wrapped || current.board.progression ||
      lesson.suspended || lesson.suggestion || lesson.spokenBoundary || settings.sourceIDs.length) return "";
  if (display.page) return display.page.text;
  // Older saved displays may have a different exercise but no page identity.
  if (display.page === undefined && display.question && !display.question.sameCase) return display.question.text;
  return (current.instructionActive !== false && current.board.instructions.trim()) || current.prompt.text;
}

export function notebookPage(lesson: TutorLesson, display = voiceDisplay(lesson)) {
  const { board } = lesson.current;
  const version = display.page?.version ?? display.promptVersion;
  const text = board.kind === "prompt" ? notebookTask(lesson, display) : "";
  // Rebuild solely from the public exercise. The same task must have the
  // same identity across refreshes, caption saves and reconnects.
  const figure = text && !requiresTreatmentEvaluation(lesson.objective) && !recommendsCare(text, text, lesson.objective)
    ? exerciseSketch(text, display.page?.phraseID ?? board.id, drawingQuestion(text, display)) : undefined;
  const reference = display.page?.reference ?? (display.page && display.question && display.page.text !== display.question.text
    ? display.page.text : undefined);
  const setup = display.page?.setupOnly && !display.retired ? text : undefined;
  return { version, ...(setup && { setup }), ...(reference && { reference }), ...(figure && { figure }) };
}
