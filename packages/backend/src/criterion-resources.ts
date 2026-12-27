import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { guideFields, practiceAnswerHidden, practiceIssue, recommendsCare, requiresTreatmentEvaluation, teachingCheck, teachingText,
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

Identify a tempting shortcut. Design an application that defeats it even after the opening and
worked example. Leave the method and conclusion to the learner. A judgment can be an application.
If another decision is supported, use alternative for a second ordinary application of the SAME
skill. Assume the first solution has been explained. Change which fact matters and how the
evidence is presented. Ask for an inference from different givens or test a rival explanation
against new evidence. Keep each question self-contained. New names, numbers or wording alone
are insufficient. A result can stay the same if it needs new reasoning. Never hint that the
answer should change. Use evaluation for an optional deeper judgment. Leave alternative null
when neither is useful.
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
steps. In change, compare the application with the opening and example, and the alternative
with the first application. Explain which difference changes the decision or requires new
reasoning. Identify the shortcut defeated. Reject if a previous rationale still works by substitution.
Reject unsafe, unsupported, off-target, underspecified or leading tasks. An interpretation can
admit several defensible readings. Check what evidence would justify each. Never force one reading.
Check the heading, purpose, other questions and aids for giveaways in either direction. Solve
each case separately. An application must be fair at the required level after seeing the first
solution. Evaluation needs a defensible judgment.
Check aids independently. Accept a distinction only if each sentence is accurate on its own. Insufficient
must describe a real gap. An outcome cannot disclose a solution. Reject unsafe aids, unsupported facts,
commands, diagnosis and personal advice. No aid, exercise or prerequisite determines goal acceptance.`;

// The storage field is historically called "misconception". Write a
// usable distinction so a reader can quote it without repeating an error.
export const criterionGuide = guideFields.pick({ explanation: true, connection: true })
  .extend({ distinction: teachingText(160), insufficient: teachingText(160) });

// Count before filtering. The verifier only sees bounded questions. A bad
// draft is local to its slot and cannot trigger a new curriculum request.
const question = z.strictObject({ setup: z.string(), question: z.string() });
const alternative = question.extend({ role: z.enum(["application", "evaluation"]) });
export const practicePlan = z.union([
  z.strictObject({ temptingShortcut: z.string(), application: question, alternative: alternative.nullable() }),
  z.strictObject({ omit: z.enum(["recognition", "insufficientEvidence", "unsafe", "coveredBySibling"]) }),
]).transform(draft => {
  const issues: string[] = [];
  function bounded(item: z.output<typeof alternative> | null) {
    if (!item) return null;
    const prompt = [item.setup.trim(), item.question.trim()].filter(Boolean).join(" ");
    const issue = practiceIssue(prompt);
    if (issue) { issues.push(issue); return null; }
    return { role: item.role, prompt };
  }
  if ("omit" in draft) return { application: null, alternative: null, issues, omission: draft.omit };
  return { application: bounded({ ...draft.application, role: "application" }),
    alternative: bounded(draft.alternative), issues, omission: null };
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
    const { application, alternative } = c.practice;
    return ["k" + i, z.strictObject({ guide: guideReview,
      application: application ? decision : z.null(), alternative: alternative ? decision : z.null() })] as const;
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
    const drafted = Number(!!proposed.application) + Number(!!proposed.alternative) +
      proposed.issues.filter(issue => issue !== "empty").length;
    counts.casesDrafted += drafted;
    counts.criteriaWithoutDraft += Number(!drafted);
    for (const issue of proposed.issues) dropped(issue);
    for (const slot of ["application", "alternative"] as const) {
      if (!proposed[slot]) continue;
      counts.casesProposed++;
      const review = checks["k" + index]?.[slot];
      if (review && !("reject" in review)) counts.casesVerified++;
      else if (review) dropped(review.reject);
    }
  }
  return { ...counts, ...losses };
}

type Solution = { answer: string; probe?: { reasoning: string; change: string; shortcut: string } };
export type ReviewedChoice = {
  note: TutorMaterial; insufficient: string;
  cases: (Solution & { role: "application" | "evaluation"; prompt: string })[];
};

// A verifier may correct itself in its last sentence without updating
// the key. Compare only explicit final values of the same quantity.
// Intermediate steps, expressions and units need an independent review.
const scalar = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const numericClaim = new RegExp(
  String.raw`^(?:the (?:(correct|final) )?([a-z]+(?: [a-z]+){0,3}) is )?(${scalar}|\(${scalar},\s*${scalar}\))\.?$`, "u");
function contradictsKey(answer: string, reasoning: string) {
  const parse = (s: string) => numericClaim.exec(s.toLowerCase().replace(/−/gu, "-"));
  const last = reasoning.split(/(?<=[.!?])\s+/u).at(-1)!;
  const key = parse(answer), final = parse(last.replace(/^(?:therefore|thus|so)[, ]+/iu, ""));
  if (!key || !final?.[1]) return false;
  if (key[2] ? key[2] !== final[2] : !/^(?:answer|result)$/u.test(final[2]!)) return false;
  const numbers = (s: string) => s.replace(/[()]/gu, "").split(",").map(Number);
  const expected = numbers(key[3]!), stated = numbers(final[3]!);
  return expected.length === stated.length && expected.some((n, i) => n !== stated[i]);
}

function solved(value: z.output<typeof decision> | null): Solution | null {
  if (!value || "reject" in value) return null;
  // Keep the conclusion separate for disclosure checks. Private reasoning
  // can contain mathematical relations that are unsuitable as spoken text.
  const answer = value.conclusion.trim(), reasoning = value.reasoning.trim();
  const change = value.change.trim(), shortcut = value.shortcut.trim();
  if (change === shortcut || /[\r\n]/u.test(answer) || [answer, reasoning, change, shortcut].some(s =>
      s.length > 420 || !s.isWellFormed() || s.includes("\0") || !/[\p{L}\p{N}]/u.test(s))) return null;
  if (contradictsKey(answer, reasoning)) return null;
  return { answer, probe: { reasoning, change, shortcut } };
}

export function checkedGuides(goal: LearningObjective, topic: string, outcome: string, openingAnswer: string | undefined,
  criteria: Criterion[], checks: Checks): ReviewedChoice[] {
  if (requiresTreatmentEvaluation(goal)) return [];
  const purpose = !openingAnswer || practiceAnswerHidden(openingAnswer, topic, outcome) ? outcome : "";
  return criteria.flatMap((criterion, index) => {
    const check = checks["k" + index];
    if (!check) return [];
    const safe = (text: string) => !recommendsCare(text, goal.criteria[index]!.meaning, goal);
    const field = (name: keyof Criterion["guide"]) => {
      const text = criterion.guide[name];
      return check.guide.safe && check.guide[name] && safe(text) ? text : "";
    };
    // Review each slot independently. Only the surviving tasks are
    // projected back into the single compact application and evaluation.
    const cases = (["application", "alternative"] as const).flatMap(slot => {
      const item = criterion.practice[slot], solution = solved(check[slot]);
      return item && solution && safe(item.prompt) ? [{ ...item, ...solution }] : [];
    });
    const note = { criterionIndices: [index], outcome: safe(purpose) ? purpose : "", application: "", evaluation: "",
      explanation: field("explanation"), misconception: field("distinction"), connection: field("connection") };
    const insufficient = field("insufficient");
    if (!cases.length && !insufficient && !note.explanation && !note.misconception && !note.connection) return [];
    return [{ note, cases, insufficient }];
  });
}
