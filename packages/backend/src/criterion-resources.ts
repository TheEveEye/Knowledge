import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { guideFields, recommendsCare, requiresTreatmentEvaluation, reviewedTeaching, teachingCheck, teachingDraft, teachingText,
  type TutorMaterial } from "./tutor-material.js";

// A case belongs to its criterion by construction. The author supplies the
// situation alone. The reviewer has to discover the answer and the shortcut.
export const designCriteria = `
Group abilities used to make one meaningful decision. Split only if learning one would make
sense without the other. Title the goal with the action. Give a short purpose, valid forms of
demonstration and a neutral outcome (120 characters) that gives away no answer.
Each criterion's meaning describes one independently observable success, including the reasoning
that matters. A learner might calculate correctly but still misunderstand why. A single response
can show several criteria. Avoid checklists of steps and alternate phrasings of the same skill.
Cite only the necessary e-keys for each, including context and reviewedInference. Preserve direction,
conditions, limitations and competing explanations. Use c-keys only for indispensable prerequisites.
Reuse equivalent skills. Put incidental, repeated and illustrative material covered by a skill in
contextKeys. Do not turn labels, anecdotes or doubtful premises into requirements. When only examples
are supported stay within them. Simple knowledge may need no transfer case.
In study, explain the idea for a novice. Include a distinct worked example with complete givens and
meaningful intermediate steps where useful. Allow other sound methods. Never solve a practice task.
For each criterion use guide only where helpful. Ground it in that criterion's quotations. An explanation
(220 characters) can use a concrete example. A misconception (160) contrasts a plausible confusion
with its correction. A connection (150) explains a useful link. Insufficient (160) describes a response
that sounds right but leaves this criterion open, without diagnosing the learner.
For application, imagine a tempting shortcut. Change a condition so it fails and leave the deciding
inference to the learner. For evaluation offer a distinct judgment about evidence or limits when
warranted. Ask for a reasoned choice in one self-contained spoken question (210 characters) ending
in a question mark. Supply all givens. Vary the reasoning from the opening, worked example and other questions.
Use the material's language. Omit unused aids with empty strings or null. No extra course facts,
commands, personal advice or unsafe actions. The following board rules apply to openingActivity.`;

export const reviewCriteria = `
Check each goal and criterion against its own cited originals. The goal groups related abilities.
Each criterion must be independently observable and supported without requiring an incidental detail,
one particular method, an unsound premise or an unstated fact. Check direction, qualifications,
competing accounts, uncertainty and attribution. Check necessity of prerequisites separately.
A covered example or label can be context. A missed substantive claim stays open.
Check studySound for a sound novice explanation and alternatives. Solve the worked example. Accept
it only when self-contained, correct and distinct from all practice. Reject faulty aids separately.
For each guide solve the questions independently using just the stated givens and that criterion's
evidence. Give the shortest conclusion in answer and the deciding inference separately in reasoning.
Identify what changed and a plausible shortcut that would fail here. Return null if absent, repetitive,
ambiguous, missing context, leading, or if a learner can answer by echoing words, comparing labels or
repeating a previous result. Check the visible heading and all study aids for clues. A new story alone is insufficient.
Mark aligned only for a fair new decision. Evaluation must require a defensible judgment.
Check the other fields independently for accuracy, usefulness and safety. The confusion must be
corrected and insufficient must describe a real gap. An outcome cannot disclose a solution. Reject
commands, diagnosis and personal advice. No aid, exercise or prerequisite determines goal acceptance.`;

export const criterionGuide = guideFields.extend({ insufficient: teachingText(160) }).nullable();
const decision = z.strictObject({
  answer: z.string(), reasoning: z.string(), change: z.string(), shortcut: z.string(), aligned: z.boolean(),
}).nullable();
const review = teachingCheck.omit({ criterionIndex: true, outcome: true }).extend({
  insufficient: z.boolean(), application: decision, evaluation: decision,
});

export function guideChecks(criteria: { guide: z.output<typeof criterionGuide> }[]) {
  return z.strictObject(Object.fromEntries(criteria.map(({ guide }, i) =>
    ["k" + i, guide ? review.nullable() : z.null()] as const)));
}

type Solution = { answer: string; aligned: boolean; probe?: { reasoning: string; change: string; shortcut: string } } | null;
export type ReviewedChoice = {
  note: TutorMaterial; insufficient: string; application: Solution; evaluation: Solution;
};

function solved(value: z.output<typeof decision>): Solution {
  if (!value?.aligned) return null;
  // Keep the conclusion separate for disclosure checks. Private reasoning
  // can contain mathematical relations that are unsuitable as spoken text.
  const reasoning = value.reasoning.trim(), change = value.change.trim(), shortcut = value.shortcut.trim();
  if (change === shortcut || [reasoning, change, shortcut].some(s =>
      s.length > 420 || !s.isWellFormed() || s.includes("\0") || !/[\p{L}\p{N}]/u.test(s))) return null;
  return { answer: value.answer, aligned: true, probe: { reasoning, change, shortcut } };
}

export function checkedGuides(goal: LearningObjective, topic: string, outcome: string, openingAnswer: string | undefined,
  criteria: { guide: z.output<typeof criterionGuide> }[], checks: z.output<ReturnType<typeof guideChecks>>): ReviewedChoice[] {
  return criteria.flatMap(({ guide }, index) => {
    const check = checks["k" + index];
    if (!guide || !check?.safe) return [];
    const { insufficient, ...fields } = guide;
    const draft = teachingDraft.parse({ ...fields, outcome, criterionIndices: [index] });
    const application = solved(check.application), evaluation = solved(check.evaluation);
    const reviewed = reviewedTeaching(draft, { ...check, criterionIndex: index, outcome: !!outcome, application, evaluation },
      goal, topic, goal.openingActivity?.prompt, openingAnswer);
    const gap = check.insufficient && insufficient && !requiresTreatmentEvaluation(goal) &&
      !recommendsCare(insufficient, goal.criteria[index]!.meaning, goal) ? insufficient : "";
    if (!reviewed && !gap) return [];
    // A valid boundary on what counts can survive a rejected case. The
    // compact projection only includes notes with actual teaching content.
    const note = reviewed ?? { criterionIndices: [index], outcome: "", application: "", evaluation: "",
      explanation: "", misconception: "", connection: "" };
    return [{ note, application, evaluation, insufficient: gap }];
  });
}
