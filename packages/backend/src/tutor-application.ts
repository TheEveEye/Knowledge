import type { LearningObjective, ObjectiveActivity, ObjectiveCriterion } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { requiresTreatmentEvaluation, usableActivity } from "./objectives-design.js";
import { openingBoard } from "./tutor-board.js";
import { differentApplication } from "./tutor-conversation.js";
import { asksForSuppliedAnswer, repeatsReasoning } from "./tutor-dialogue.js";
import { isSpokenTask } from "./tutor-live-question.js";
import type { TutorMaterial } from "./tutor-material.js";
import type { BriefTrace } from "./tutor-diagnostic-trace.js";

type Cases = { application: string; review: string };
type Ladder = { apply: string; evaluate: string; checkedApplication?: string; checkedEvaluation?: string };

// The same check applies to an opening and to a follow-up embedded in
// feedback. A new task has to be more than a change of wording or numbers.
export function freshQuestion(previous: string[], prompt: string) {
  const match = prompt.trim().toLowerCase();
  return !!match && !previous.some(line => line.toLowerCase().includes(match)) &&
    differentApplication(previous, prompt) && !repeatsReasoning(prompt, previous);
}

// Some older openings gave the answer in a list of defining traits. A
// learner can also mistake a permission check for a change of subject.
export function leadingQuestion(prompt: string) {
  return asksForSuppliedAnswer(prompt) || (/[?？؟]\s*$/u.test(prompt) && !isSpokenTask(prompt)) ||
    /^(?:how (?:is|are|would you describe)|what (?:is|are|characteri[sz]es)|describe|define)\b[^?]*\bin terms of\b[^?]*(?:,|\band\b)/iu.test(prompt) ||
    /(?:^|[.!。！]\s+)(?:would you like|do you want|shall we|are you ready|sollen wir|möchtest du)\b/iu.test(prompt);
}

// Only a reviewed question tied to this exact criterion can be used
// verbatim. Planning guidance below must never be shown in its place.
export function applicationQuestions(goal: LearningObjective, criterion: ObjectiveCriterion,
  material?: TutorMaterial, visibleTopic = ""): Cases | null {
  if (!material || material.criterionIndices.length !== 1 || requiresTreatmentEvaluation(goal)) return null;
  const index = material.criterionIndices[0]!;
  if (!Number.isInteger(index)) return null;
  const target = goal.criteria[index];
  if (!target?.evidence.length || target.id !== criterion.id) return null;
  function checked(prompt: string) {
    if (!prompt || leadingQuestion(prompt)) return "";
    const task: ObjectiveActivity = { prompt, kind: "prompt", criterionIndices: [index], labels: [], points: [] };
    if (!usableActivity(task, goal.criteria, visibleTopic, goal)) return "";
    try {
      // A spoken follow-up has no movable points or selectable items.
      openingBoard(task);
      return prompt;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== "INVALID_TUTOR_BOARD") throw error;
      return "";
    }
  }
  const application = checked(material.application);
  const review = checked(material.evaluation);
  return application || review ? { application, review } : null;
}

// One private, pre-solved option for a new decision. An unavailable or
// stale case is a valid result. The learner may already have done enough.
export function preparedQuestion(goal: LearningObjective, criterion: ObjectiveCriterion,
  material: TutorMaterial | undefined, previous: string[], extend: boolean, visibleTopic = "") {
  const cases = applicationQuestions(goal, criterion, material, visibleTopic);
  if (!cases) return;
  const ordered = extend ? [cases.review, cases.application] : [cases.application];
  return ordered.find(question => freshQuestion(previous, question));
}

// These are teaching moves, not sample dialogue. Let the tutor build on
// the learner's actual work and the supplied course material. No subject
// lookup, fabricated course facts or extra mandatory questions.
const moves: Record<LearningObjective["dimension"], Ladder> = {
  comprehension: {
    apply: "Use a fresh example and let them identify the detail that makes it fit.",
    evaluate: "Change one clue. Ask whether their interpretation still holds.",
  },
  explanation: {
    apply: "Change one condition in their example. Ask what their explanation predicts.",
    evaluate: "Offer a plausible alternative. Ask which observation could tell the explanations apart.",
  },
  application: {
    apply: "Supply a short, solvable case with different givens. Let them choose the next step.",
    evaluate: "Ask when the procedure they used would stop working.",
  },
  analysis: {
    apply: "Offer two cases that differ in one relevant detail. Ask how it changes the interpretation.",
    evaluate: "Ask which detail best supports one of two plausible readings.",
  },
  evaluation: {
    apply: "Give a fresh claim with enough evidence to judge it. Let them defend a conclusion.",
    evaluate: "Vary the strength of the evidence. Ask what conclusion it still supports.",
  },
  creation: {
    apply: "Change one constraint in their design. Ask how they would adapt it.",
    evaluate: "Ask what would test whether their design still meets the original goal.",
  },
};

export function practiceLadder(goal: LearningObjective, criterion: ObjectiveCriterion, current: string,
  recent: string[], material?: TutorMaterial, trace?: BriefTrace): Ladder {
  if (requiresTreatmentEvaluation(goal)) return {
    apply: "Ask which part of the claim the quoted evidence supports. Keep this about the course, never personal care.",
    evaluate: "Ask what comparison would help evaluate the claim. Do not prescribe an action or invent a finding.",
  };
  const fallback = moves[goal.dimension];
  const cases = applicationQuestions(goal, criterion, material);
  if (!cases) return fallback;
  const previous = [current, ...recent];
  const apply = freshQuestion(previous, cases.application) ? cases.application : fallback.apply;
  const evaluate = freshQuestion([...previous, apply], cases.review) ? cases.review : fallback.evaluate;
  if (trace) {
    if (cases.application) trace.application = apply === cases.application ? "prepared" : "repeated";
    if (cases.review) trace.evaluation = evaluate === cases.review ? "prepared" : "repeated";
  }
  return { apply, evaluate, ...(apply === cases.application && { checkedApplication: apply }),
    ...(evaluate === cases.review && { checkedEvaluation: evaluate }) };
}
