import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { guideFields, practiceIssue, recommendsCare, requiresTreatmentEvaluation, reviewedTeaching, teachingCheck, teachingDraft, teachingText,
  type TutorMaterial } from "./tutor-material.js";

// The learner's task belongs to the skill even when it needs no teaching aid.
// The author never supplies the answer to the independent reviewer.
export const designCriteria = `
Group abilities used to make one meaningful decision. Split only if learning one would make
sense without the other. Title the goal with the action. Give a short purpose, valid forms of
demonstration and a neutral outcome (120 characters) that gives away no answer.
Each criterion's meaning describes one independently observable success, including the reasoning
that matters. A learner might calculate correctly but still misunderstand why. A single response
can show several criteria. Avoid checklists of steps and alternate phrasings of the same skill.
Use only the approved statements and qualifications in this group. Cite the minimum necessary
local m-keys for each skill. Preserve direction, conditions, uncertainty and competing accounts.
Use c-keys only for indispensable prerequisites. Hints and labels cannot add requirements.
Revisit unresolved claims. Use contextKeys for incidental or already covered examples. Do not turn
labels, isolated anecdotes or doubtful premises into required knowledge. When only examples are
supported, stay within them. Use a passage board only for words you can copy from a statement.

Design practice around the decision a novice could get wrong. Identify the tempting shortcut, then
give a case in which it fails. Compare it with the opening and worked example. Where supported,
hold the background steady and vary one fact that changes the conclusion or method. A result can
stay the same if justifying it needs new reasoning. Never signal that the answer should change.
The application is the main independent task, even when it asks for a judgment. Leave the choice
of method and the conclusion to the learner. Reserve an optional stretch task for deeper evaluation.
Supply all needed givens and assumptions in a short spoken setup. Ask ONE direct question ending
in ? that elicits the deciding reasoning without naming the rule or appending "and why".
Use words for inequalities.
Together fit 210 characters. A hypothetical can add givens without adding a course requirement.
Omit only for simple recognition, insufficient support, safety or coverage in a sibling case.

Let a prepared learner show the key idea immediately. In study, teach a novice using a distinct worked example with complete
givens and meaningful steps where useful. Allow other sound methods. Leave the independent decision
open even after seeing the example. Explain each skill for someone stuck on that part (220 characters).
Show how one concrete detail leads to a decision. Define an unfamiliar term before using it.
Where useful, distinguish easily confused ideas (160), connect to prior knowledge (150) or describe
insufficient evidence (160). Every sentence in a distinction must be true when read alone.
Use the material's language. Leave unused aids empty. No references to unseen text, personal advice or unsafe actions.
The following board rules apply to openingActivity.`;

export const reviewCriteria = `
Each skill names the approved material it uses. In citations, choose the fewest sufficient e-keys
from those m-keys, at least one per claim including reviewedInference when needed. Use [] and
reject an unsupported skill. Quoted context may narrow a claim but cannot add a requirement.
Each criterion must be independently observable and supported without requiring an incidental detail,
one particular method, an unsound premise or an unstated fact. Check direction, qualifications,
competing accounts, uncertainty and attribution. Check necessity of prerequisites separately.
A covered example or label can be context. A missed substantive claim stays open.
Check studySound for a sound novice explanation and alternatives. Solve the worked example. Accept
it only when self-contained, correct and distinct from all practice. Reject faulty aids separately.
Independently solve each practice question using the skill and the stated givens. Never supply a
missing condition yourself. State the conclusion and give a concise justification including requested
steps. In change, identify the decisive difference from the opening or example and how it affects
the decision. If the result holds, explain what new reasoning is needed. Identify the shortcut
the case defeats. Reject if swapping names or numbers in a prior answer and rationale suffices.
Reject unsafe, unsupported, off-target, underspecified or leading tasks. An interpretation can
admit several defensible readings. Check what evidence would justify each. Never force one reading.
Check the heading, purpose and study aids for giveaways. Evaluation needs a defensible judgment.
Check aids independently. Accept a distinction only if each sentence is accurate on its own. Insufficient
must describe a real gap. An outcome cannot disclose a solution. Reject unsafe aids, unsupported facts,
commands, diagnosis and personal advice. No aid, exercise or prerequisite determines goal acceptance.`;

// The storage field is historically called "misconception". Write a
// usable distinction so a reader can quote it without repeating an error.
export const criterionGuide = guideFields.pick({ explanation: true, connection: true })
  .extend({ distinction: teachingText(160), insufficient: teachingText(160) });

// Count before filtering. The verifier only sees bounded questions. A bad
// draft is local to its slot and cannot trigger a new curriculum request.
const question = z.strictObject({ setup: z.string(), question: z.string() }).transform(({ setup, question }) => {
  const prompt = [setup.trim(), question.trim()].filter(Boolean).join(" ");
  const issue = practiceIssue(prompt);
  return { prompt: issue ? "" : prompt, issue };
});
export const practicePlan = z.union([
  z.strictObject({ temptingShortcut: z.string(), application: question, stretch: question.nullable() }),
  z.strictObject({ omit: z.enum(["recognition", "insufficientEvidence", "unsafe", "coveredBySibling"]) }),
]).transform(draft => {
  if ("omit" in draft) return { application: "", evaluation: "", issues: [], omission: draft.omit };
  // The verifier sees the questions without the author's intended diagnosis.
  return { application: draft.application.prompt, evaluation: draft.stretch?.prompt ?? "",
    issues: [draft.application, draft.stretch].flatMap(d => d?.issue ? [d.issue] : []), omission: null };
});
type Criterion = { guide: z.output<typeof criterionGuide>; practice: z.output<typeof practicePlan> };
const decision = z.union([
  z.strictObject({ conclusion: z.string(), reasoning: z.string(), change: z.string(), shortcut: z.string() }),
  z.strictObject({ reject: z.enum(["unsupported", "unsafe", "unclear", "offTarget", "leading", "repetitive"]) }),
]);
const guideReview = teachingCheck.pick({ safe: true, explanation: true, connection: true })
  .extend({ distinction: z.boolean(), insufficient: z.boolean() });

export function guideChecks(criteria: Criterion[]) {
  return z.strictObject(Object.fromEntries(criteria.map((c, i) => {
    const { application, evaluation } = c.practice;
    return ["k" + i, z.strictObject({ guide: guideReview,
      application: application ? decision : z.null(), evaluation: evaluation ? decision : z.null() })] as const;
  })));
}

type Checks = z.output<ReturnType<typeof guideChecks>>;
export function practiceCounts(criteria: Criterion[], checks: Checks) {
  const counts = { casesDrafted: 0, casesProposed: 0, casesVerified: 0, criteriaWithoutDraft: 0 };
  const losses: Record<string, number> = {};
  const dropped = (reason: string) => { losses["case_" + reason] = (losses["case_" + reason] ?? 0) + 1; };
  for (const [index, criterion] of criteria.entries()) {
    const proposed = criterion.practice;
    if (proposed.omission) dropped(proposed.omission);
    const drafted = Number(!!proposed.application) + Number(!!proposed.evaluation) +
      proposed.issues.filter(issue => issue !== "empty").length;
    counts.casesDrafted += drafted;
    counts.criteriaWithoutDraft += Number(!drafted);
    for (const issue of proposed.issues) dropped(issue);
    for (const role of ["application", "evaluation"] as const) {
      if (!proposed[role]) continue;
      counts.casesProposed++;
      const review = checks["k" + index]?.[role];
      if (review && !("reject" in review)) counts.casesVerified++;
      else if (review) dropped(review.reject);
    }
  }
  return { ...counts, ...losses };
}

type Solution = { answer: string; aligned: boolean; probe?: { reasoning: string; change: string; shortcut: string } } | null;
export type ReviewedChoice = {
  note: TutorMaterial; insufficient: string; application: Solution; evaluation: Solution;
};

function solved(value: z.output<typeof decision> | null): Solution {
  if (!value || "reject" in value) return null;
  // Keep the conclusion separate for disclosure checks. Private reasoning
  // can contain mathematical relations that are unsuitable as spoken text.
  const answer = value.conclusion.trim(), reasoning = value.reasoning.trim();
  const change = value.change.trim(), shortcut = value.shortcut.trim();
  if (change === shortcut || /[\r\n]/u.test(answer) || [answer, reasoning, change, shortcut].some(s =>
      s.length > 420 || !s.isWellFormed() || s.includes("\0") || !/[\p{L}\p{N}]/u.test(s))) return null;
  return { answer, aligned: true, probe: { reasoning, change, shortcut } };
}

export function checkedGuides(goal: LearningObjective, topic: string, outcome: string, openingAnswer: string | undefined,
  criteria: Criterion[], checks: Checks): ReviewedChoice[] {
  return criteria.flatMap((criterion, index) => {
    const check = checks["k" + index];
    if (!check) return [];
    const guide = check.guide?.safe ? criterion.guide : null;
    const prompts = criterion.practice;
    const draft = teachingDraft.parse({ criterionIndices: [index], outcome, explanation: guide?.explanation ?? "",
      misconception: guide?.distinction ?? "", connection: guide?.connection ?? "",
      application: prompts.application, evaluation: prompts.evaluation });
    const application = solved(check.application), evaluation = solved(check.evaluation);
    const reviewed = reviewedTeaching(draft, { criterionIndex: index, safe: !!guide || !!application || !!evaluation,
      explanation: !!check.guide?.explanation, misconception: !!check.guide?.distinction,
      connection: !!check.guide?.connection, outcome: !!outcome, application, evaluation },
      goal, topic, goal.openingActivity?.prompt, openingAnswer);
    const insufficient = guide?.insufficient;
    const gap = check.guide?.insufficient && insufficient && !requiresTreatmentEvaluation(goal) &&
      !recommendsCare(insufficient, goal.criteria[index]!.meaning, goal) ? insufficient : "";
    if (!reviewed && !gap) return [];
    // A valid boundary on what counts can survive a rejected case. The
    // compact projection only includes notes with actual teaching content.
    const note = reviewed ?? { criterionIndices: [index], outcome: "", application: "", evaluation: "",
      explanation: "", misconception: "", connection: "" };
    return [{ note, application, evaluation, insufficient: gap }];
  });
}
