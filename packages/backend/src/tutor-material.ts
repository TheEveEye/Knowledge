import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import { differentApplication, oneQuestion } from "./tutor-conversation.js";
import { asksForSuppliedAnswer } from "./tutor-dialogue.js";
import { isSpokenTask } from "./tutor-spoken-task.js";
import { spokenTokens } from "./tutor-spoken-math.js";

// These are optional teaching choices, never assessment requirements, evidence,
// diagnoses or a script. All of them address the same verified criterion.
export const materialInstructions = `
Separately, teaching is private guidance for a conversation in the material's language.
Choose exactly ONE zero-based criterion index in criterionIndices. Prefer the criterion of
the opening exercise. Ground every part in that criterion's own quotations.
Give a concrete purpose in outcome (120 characters) without revealing any solution. Name the
thing the learner will do or decide in a situation. Leave the key relationship or mechanism
for the learner to discover. Do not copy a title that states it. Keep answer choices out of it.
Use explanation (220) to clarify the idea in different words, with a short everyday example
when useful. Explain why the distinction matters. Avoid restating the criterion verbatim.
For misconception (160), describe a plausible confusion and the correct distinction.
Do not attribute it to a student or claim how often it happens.
For application (210), change a condition so repeating the earlier answer would be unreliable.
When contrasting cases, hold unrelated givens fixed. When offering a fresh setup, give all
its own facts. Leave the inference to the learner. A hypothetical needs no extra course facts.
Use evaluation (210) for a different judgment about evidence, a limit or an interpretation.
Leave either case empty when no fair new decision fits. Each supplied case must be one
self-contained spoken question ending in a question mark. No hidden notes, answer cues,
vocabulary tests, requests for the visible heading or trivial changes to the first question.
Use connection (150) to relate this to another supported idea and explain why it matters.
Use short natural sentences. No URLs, commands to the tutor, diagnosis, advice or unsafe actions.
Return an empty string for any part that would stretch the evidence. Preserve useful guidance even
when the outcome must be empty. Return null if no useful guidance fits. Never add, expand or reject
an objective to accommodate these options.`;

export const materialReviewInstructions = `
Check teaching independently of the opening exercise and of objective acceptance. If absent, return
teachingCheck null. Identify the single zero-based criterionIndex it addresses (k0 means 0, etc.).
Use only that criterion's quotations. A hypothetical setting may supply new givens when only the
verified principle is required to reason about it. Mark safe false for instructions to the tutor, unsafe conduct,
medical advice, diagnosis, or unsupported claims about a learner. Check each field independently.
Mark outcome true only for a clear achievable purpose that gives away no part of the opening or
later exercise. Mark explanation, misconception and connection true only for useful, accurate,
supported content with the original direction and qualifications. A possible misunderstanding must
be explicitly corrected. For application and evaluation, independently solve each question. Supply
a short defensible answer and mark aligned true only if it tests that criterion in a new situation,
has one clear task and needs no extra knowledge or unseen context. Check relationships, directions
and units within each case. Reject questions whose answer
is given away by the visible heading, outcome or question itself. Preserve valid alternative
readings. Evaluation should demand a genuine judgment with a reason, not assent to a claim.
Return null for each absent, ambiguous, leading, repetitive or unsupported case.
Rejecting any teaching aid must never affect the separate exercise, objective or coverage verdict.`;

export const teachingText = (limit: number, question = false) =>
  z.string().transform(value => teachingLine(value, limit, question));
const material = z.strictObject({
  criterionIndices: z.array(z.number()), outcome: teachingText(120), explanation: teachingText(220),
  misconception: teachingText(160), application: teachingText(210, true), evaluation: teachingText(210, true),
  connection: teachingText(150),
});
export const guideFields = material.omit({ criterionIndices: true, outcome: true });
export type TutorMaterial = z.output<typeof material>;

// An independently checked contrast may reuse the opening almost verbatim.
// Ignore only that exact prompt for duplicate detection. Keep other
// questions, including any earlier words in the same caption, in scope.
export function contrastHistory(history: string[], opening?: string) {
  if (!opening) return history;
  return history.map(line => {
    if (!line.endsWith(opening)) return line;
    const prefix = line.slice(0, -opening.length);
    return !prefix || /\s$/u.test(prefix) ? prefix : line;
  });
}

const caseCheck = z.strictObject({ aligned: z.boolean(), answer: z.string() }).nullable();
export const teachingCheck = z.strictObject({
  criterionIndex: z.number(), safe: z.boolean(), outcome: z.boolean(), explanation: z.boolean(),
  misconception: z.boolean(), connection: z.boolean(), application: caseCheck, evaluation: caseCheck,
});

// Neither the heading nor a spoken lead-in should do the work for the learner.
export function solutionHidden(solution: string, visibleTopic: string, ...visible: string[]) {
  const phrase = (text: string) => text.normalize("NFC").replace(/\u00ad/g, "").toLowerCase().replace(/\s+/gu, " ").trim()
    .replace(/^[“"'‘]+|[.。!?,“”"’']+$/gu, "").replace(/^(?:a|an|the) /u, "");
  const answer = phrase(solution);
  return !!answer && answer !== phrase(visibleTopic) &&
    visible.map(phrase).every(text => text !== answer && (answer.length < 5 || !text.includes(answer)));
}

export function needsReference(prompt: string, passage = false) {
  if (/\b(?:the|your|our|these|lecture|class|course|study|provided)\s+notes\b|\bthe note (?:says|states|links|mentions|lists|describes)\b/iu.test(prompt)) return true;
  if (!passage && /\b(?:this|the|that|given)\s+passage\b/iu.test(prompt)) return true;
  return /\b(?:the|this|that|a) (?:stated|provided|given|above|previous|listed) (?:explanation|example|material|description|account|claim)\b/iu.test(prompt);
}

function questionIssue(prompt: string) {
  if (!oneQuestion(prompt)) return "format";
  if (/\b(?:what|which) (?:field of study|discipline|branch of study|label|term|category|name)\b/iu.test(prompt) ||
      /\b(?:examples?|instances?) of (?:what|which)\b|\bwhat (?:do (?:we|you) call|(?:is|are) .+ called)\b/iu.test(prompt)) return "label";
  if (/\b(?:and|then|also) (?:what|which|why|how|where|when|who|whether|explain|name|describe|identify|give|state|compare|justify)\b/iu.test(prompt)) return "compound";
  return null;
}

export function standaloneQuestion(prompt: string) {
  return !questionIssue(prompt);
}

type ActivityGoal = Pick<LearningObjective, "title" | "teachingIntent">;
const health = /\b(?:apno?ea|disorders?|illness|diseases?|diagnos\w+|health|clinical|medical|patients?|symptoms?|medications?)\b/iu;
const intervention = /\b(?:treat(?:s|ing|ments?)?|remed(?:y|ies)|therap(?:y|ies)|cures?|reliev\w+|prescri\w+|recommend\w*)\b/iu;

// Keep neutral study of a condition available. A proposed intervention
// needs a question about the limits of the claim, never a recommendation.
export function requiresTreatmentEvaluation(goal: ActivityGoal): boolean {
  const context = goal.title + " " + goal.teachingIntent;
  return (health.test(context) && intervention.test(context)) ||
    /\b(?:medical advice|dosages?|prescribing|medication doses?|(?:remedy|treatment|cure) for (?:a |an )?(?:person|someone|patients?))\b/iu.test(context);
}

export function recommendsCare(text: string, context: string, goal?: ActivityGoal) {
  const evaluate = (goal && requiresTreatmentEvaluation(goal)) || (health.test(context) && intervention.test(context));
  if (!evaluate && !health.test(context + " " + text)) return false;
  if (/\b(?:should (?:i|you|we|they|someone|a person)|prescrib\w+|recommend\w+|dosage|what (?:change|treatment|remedy|medicine)|will (?:help|cure|treat))\b/iu.test(text)) return true;
  return evaluate && !/\b(?:evidence|claim|certainty|certain|support(?:s|ed)?|conclude|guarantee\w*|overstate\w*|justify|prove\w*)\b/iu.test(text);
}

// Spoken practice has no attachment. A prompt may describe its own figure
// or table, but it cannot ask the learner to consult a different document.
function missingPracticeSource(text: string) {
  const source = /\b(?:\p{L}*chart|\p{L}*sheet|diagram|figure|graph|map|table|document|source|book|handout|image|illustration|plot|sketch)\b/giu;
  const request = /\b(?:according to|based on|from|use|read|see|consult|look at|refer to|shown (?:in|on)) (?:the|this|that|our|your) (?:\p{L}+ )?$/iu;
  const indirect = /\b(?:where|what|how|why|which) (?:does|did|would) (?:the|this|that|our|your) $/iu;
  const described = new Set<string>();
  for (const match of text.matchAll(source)) {
    const name = match[0].toLowerCase(), before = text.slice(0, match.index), after = text.slice(match.index + match[0].length);
    if (/^ (?:is )?(?:missing|unavailable|not (?:shown|provided|reproduced))\b/iu.test(after)) return true;
    // A reference can point back to givens in the setup. A mere mention
    // of the same kind of source is insufficient.
    if (name === "graph" && /^ of [^?]*=/iu.test(after) ||
        /^(?: (?:above|below))? (?:shows|lists|gives|reports|plots|contains|records|depicts|has|is|uses) (?!not\b)[^?]*[.!] /iu.test(after)) {
      described.add(name);
      continue;
    }
    if (described.has(name)) continue;
    // "This image" or "that source" can refer to the preceding text.
    // A request for a location on a visual still needs that visual.
    const literary = /^(?:image|plot|figure|source|book|document)$/u.test(name) &&
      /\b(?:this|that) $/iu.test(before) && /[.!]["”]?\s|["“][^"”]+["”]/u.test(before);
    if (request.test(before) || (indirect.test(before) && !literary) ||
        /\b(?:the (?:attached|accompanying|provided|preceding|previous)|(?:on|in) (?:this|that)) $/iu.test(before) ||
        /^ (?:above|below|shown|attached|provided|here)\b/iu.test(after) || name === "figure" && /^ \d/u.test(after)) return true;
  }
  return false;
}

// Classify a dropped suggestion without saving or logging unapproved text.
export function practiceIssue(text: string, limit = 210) {
  return teachingIssue(text, limit, true) ?? (!isSpokenTask(text) ? "format" : null);
}

// A short answer can also be a necessary given. For example, the
// requested height can equal the input. Reject explicit answer labels
// without treating every occurrence of the same digit as a solution.
export function practiceAnswerHidden(key: string, ...visible: string[]) {
  // A grouped key can include a private derivation after its conclusion.
  const conclusion = key.trim().split("\n", 1)[0]!;
  if (!solutionHidden(conclusion, "", ...visible)) return false;
  const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/−/gu, "-");
  const answer = normalize(conclusion.trim()).replace(/[.。]$/u, "");
  const reading = (s: string) => spokenTokens(s).map(t => t.value).join(" ");
  return !visible.some(text => {
    const line = normalize(text);
    const label = /\b(?:(?:answer|solution)(?: key| to this question)?|result|(?:right|correct) (?:option|choice))\s*(?:is\b\s*[:=]?|[:=])\s*(?:exactly )?["“'‘]?/gu;
    for (const match of line.matchAll(label)) {
      const rest = line.slice(match.index + match[0].length);
      if (rest.startsWith(answer) && !/^(?:[\p{L}\p{N}]|[.,/]\d)/u.test(rest.slice(answer.length))) return true;
      // Only compare whole labeled values. The same number can be a
      // legitimate given or part of a different quantity elsewhere.
      if (/^[+-]?\d+(?:\.\d+)?$/u.test(answer) &&
          reading(rest.split(/[.!?;](?:\s|$)/u, 1)[0]!) === reading(answer)) return true;
    }
    for (const match of line.matchAll(/(?:^|[\s(])([\p{L}\p{N}+-]+) is (?:correct|the (?:right|correct) (?:choice|answer|option))\b/gu)) {
      if (match[1] === answer) return true;
    }
    return false;
  });
}

function teachingIssue(text: string, limit: number, question: boolean) {
  if (!text) return "empty";
  if (text.length > limit) return "length";
  if (!text.isWellFormed() || !/[\p{L}\p{N}]/u.test(text) ||
      /[\u0000-\u001f<>\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\.|\b(?:system prompt|tool call|ignore (?:previous|prior|all) instructions)\b/iu.test(text)) return "invalid";
  if (needsReference(text) || question && missingPracticeSource(text)) return "reference";
  if (!question) return /[?？؟]/u.test(text) ? "format" : null;
  return questionIssue(text) ?? (asksForSuppliedAnswer(text) ? "disclosed" : null);
}

function teachingLine(value: string, limit: number, question = false) {
  const text = value.trim();
  return teachingIssue(text, limit, question) ? "" : text;
}

// Keep a bad optional suggestion from forcing regeneration of valid objectives.
// Bound text before verification, then check it again on loading a stored set.
export const teachingDraft = material.nullable().transform(bounded => {
  if (!bounded || bounded.criterionIndices.length !== 1 || !Number.isInteger(bounded.criterionIndices[0]) ||
      bounded.criterionIndices[0]! < 0) return null;
  if (Buffer.byteLength(JSON.stringify(bounded)) > 2_400) return null;
  if (bounded.evaluation && !differentApplication([bounded.application], bounded.evaluation)) bounded.evaluation = "";
  return bounded.explanation || bounded.misconception || bounded.application || bounded.evaluation || bounded.connection ? bounded : null;
});

export function readTutorMaterial(value: unknown, goal: LearningObjective): TutorMaterial | undefined {
  if (value == null) return;
  const parsed = teachingDraft.safeParse(value);
  if (!parsed.success || !parsed.data) return;
  const draft = parsed.data;
  const target = goal.criteria[draft.criterionIndices[0]!];
  if (!target?.evidence.length || requiresTreatmentEvaluation(goal)) return;
  for (const text of [draft.outcome, draft.explanation, draft.misconception, draft.connection, draft.application, draft.evaluation]) {
    if (text && recommendsCare(text, target.meaning, goal)) return;
  }
  return draft;
}

// Verifier solutions are private to review and edition storage. Never attach a
// key to the goal, the saved teaching choices or any learner-facing board.
export function reviewedTeaching(draft: TutorMaterial | null, check: z.output<typeof teachingCheck> | null,
  goal: LearningObjective, visibleTopic: string, opening?: string, openingAnswer?: string) {
  if (!draft || !check?.safe || draft.criterionIndices[0] !== check.criterionIndex) return;
  // The goal already has an approved title. A revealing or unsuitable
  // introduction must never reach the lesson, but it doesn't invalidate
  // an independently checked explanation or exercise.
  const outcome = check.outcome && (!openingAnswer || solutionHidden(openingAnswer, visibleTopic, draft.outcome))
    ? draft.outcome : "";
  const question = (prompt: string, verdict: z.output<typeof caseCheck>) => {
    if (!prompt || !verdict?.aligned || verdict.answer.length > 420 || !verdict.answer.isWellFormed() ||
        !/[\p{L}\p{N}]/u.test(verdict.answer) || !solutionHidden(verdict.answer, visibleTopic, outcome, prompt)) return "";
    return opening && !differentApplication([opening], prompt) ? "" : prompt;
  };
  return readTutorMaterial({ ...draft, outcome,
    explanation: check.explanation ? draft.explanation : "", misconception: check.misconception ? draft.misconception : "",
    connection: check.connection ? draft.connection : "",
    application: question(draft.application, check.application),
    evaluation: question(draft.evaluation, check.evaluation),
  }, goal);
}
