import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { contradictoryRewrite } from "./objective-equations.js";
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
sourceForms, when present, describes how a claim was presented. It supplies no additional givens.
Preserve the decision behind a diagram, table or calculation. Name the relevant reference points,
directions, quantities or column meanings. Distinguish interpreting the setup from doing the arithmetic.
If the arrangement matters, give a case that can be reconstructed from its own words. Do not require
the learner to remember an unseen figure or treat an illustrated special case as a universal rule.

Give openingActivity one decision with complete facts. Where the arrangement matters, specify
what acts where and relative to what. Leave the inference or construction to the learner.
Teach the method on a separate worked example. Give its setup and question before the steps.
Check the arithmetic, signs and units. Do not copy the opening with substituted values. Assume
the learner has seen both solutions. Reserve a decision neither solution gives away.
For application, expose a tempting shortcut. When one condition changes the reasoning, keep
the other givens and the question fixed. Restate the complete setup with that condition changed.
Otherwise give a fresh case, such as a plausible claim or attempt to judge. Keep the verdict open.
Check the proposed shortcut against the actual givens. If copying the worked steps or just
renaming the objects suffices, replace the case. A learner might instead need to decide which
model applies, find a missing constraint, or explain why two accounts predict different results.
In alternative, assume they got help with application too. Test the SAME skill from a new
direction. Recover a missing input, construct a counterexample or give new evidence and ask
how it changes a specific judgment. Supply the evidence instead of asking the learner to
name it. Prefer a second independent case at the same level when the evidence allows it.
Use role application at the same level, evaluation only for stretch.
When the material supports multiple representations, use a different one in the worked example
or alternative. Keep each case understandable aloud. A renamed example or a new calculation
with the same steps is repetitive. Use null if no fair alternative.
Omit practice for recognition, insufficient support, safety or coverage in a sibling case.
Give every needed fact in the setup. Hypotheticals can add givens, never course requirements.
Ask ONE spoken question ending in ? that needs these particular facts. No label choices,
unseen references, appended requests or hints. Aim for 150 characters total (max 210).

Let a prepared learner show the key idea immediately. Use complete givens and explain each step
for a novice. Allow other sound methods. Explain each skill for someone stuck on it (220 characters).
Show how one concrete detail leads to a decision. Define an unfamiliar term before using it.
Where useful, distinguish easily confused ideas (160), connect to prior knowledge (150) or describe
insufficient evidence (160). Every sentence in a distinction must be true when read alone.
Use the material's language. Leave unused aids empty. No references to unseen text, personal advice or unsafe actions.
The following board rules apply to openingActivity.`;

export const reviewCriteria = `
Each skill names the approved material it uses. In citations, choose the fewest sufficient e-keys
from those m-keys, at least one per claim including reviewedInference when needed. Include the
relevant depiction when a relationship depends on its arrangement. Prefer one matching the
opening and, when needed, a contrasting case. Use [] and reject an unsupported skill.
Quoted context may narrow a claim but cannot add a requirement.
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
reasoning. Identify the shortcut defeated. Reject if the same solution works by substitution.
Use openingContrast only if one condition in the opening prompt changes the reasoning for this
same skill and every other word stays fixed. Copy the exact short phrase replaced in before
and its replacement in after (unique, up to 60 characters each). Otherwise use null.
Check direction, reference points and units from each case's own givens. Never carry a
missing detail over from a different case.
Reject if the wording signals the answer or a restatement of the question would suffice.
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
  z.strictObject({ conclusion: z.string(), reasoning: z.string(), change: z.string(), shortcut: z.string(),
    openingContrast: z.strictObject({ before: z.string(), after: z.string() }).nullable() }),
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

type Solution = { answer: string; probe?: { reasoning: string; change: string; shortcut: string; openingContrast?: true } };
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

// A close contrast deliberately reuses most of the opening. The reviewer
// checks the change in reasoning. Here verify that the two actual prompts
// differ only by the quoted condition, without rewriting either prompt.
function exactContrast(opening: string, prompt: string, pair: { before: string; after: string }) {
  const { before, after } = pair;
  const phrase = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
  if (before.length * 2 > opening.length || after.length * 2 > prompt.length ||
      [before, after].some(s => s.length > 60 || !/[\p{L}\p{N}]/u.test(s) ||
        (s.match(new RegExp(scalar, "gu"))?.length ?? 0) > 1) || phrase(before) === phrase(after)) return false;
  const left = opening.split(before), right = prompt.split(after);
  return left.length === 2 && right.length === 2 && left[0] === right[0] && left[1] === right[1];
}

function solved(value: z.output<typeof decision> | null, prompt: string, opening?: string): Solution | null {
  if (!value || "reject" in value) return null;
  // Keep the conclusion separate for disclosure checks. Private reasoning
  // can contain mathematical relations that are unsuitable as spoken text.
  const answer = value.conclusion.trim(), reasoning = value.reasoning.trim();
  const change = value.change.trim(), shortcut = value.shortcut.trim();
  if (change === shortcut || /[\r\n]/u.test(answer) || [answer, reasoning, change, shortcut].some(s =>
      s.length > 420 || !s.isWellFormed() || s.includes("\0") || !/[\p{L}\p{N}]/u.test(s))) return null;
  if (contradictsKey(answer, reasoning) || contradictoryRewrite(reasoning)) return null;
  const paired = opening && value.openingContrast && exactContrast(opening, prompt, value.openingContrast);
  return { answer, probe: { reasoning, change, shortcut, ...(paired && { openingContrast: true }) } };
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
    const opening = goal.openingActivity;
    const cases = (["application", "alternative"] as const).flatMap(slot => {
      const item = criterion.practice[slot];
      if (!item || !safe(item.prompt)) return [];
      const paired = item.role === "application" && opening?.kind === "prompt" && opening.criterionIndices[0] === index;
      const solution = solved(check[slot], item.prompt, paired ? opening.prompt : undefined);
      return solution ? [{ ...item, ...solution }] : [];
    });
    const note = { criterionIndices: [index], outcome: safe(purpose) ? purpose : "", application: "", evaluation: "",
      explanation: field("explanation"), misconception: field("distinction"), connection: field("connection") };
    const insufficient = field("insufficient");
    if (!cases.length && !insufficient && !note.explanation && !note.misconception && !note.connection) return [];
    return [{ note, cases, insufficient }];
  });
}
