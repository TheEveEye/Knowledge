import { z } from "zod";
const text = z.string().min(1), nullable = z.string().nullable(), option = z.strictObject({ id: text, text });
// Each branch has a distinct literal kind, so anyOf retains unambiguous parsing
// while emitting the provider-supported union instead of JSON Schema oneOf.
export const answerInputSchema = z.union([
  z.strictObject({ kind: z.literal("text") }),
  z.strictObject({ kind: z.literal("choice"), options: z.array(option).min(3).max(5), correctOptionID: text }),
  z.strictObject({ kind: z.literal("number"), unit: z.string(), expectedValue: z.number(), tolerance: z.number().nonnegative() }),
  z.strictObject({ kind: z.literal("slider"), unit: z.string(), expectedValue: z.number(), tolerance: z.number().nonnegative(), minimum: z.number(), maximum: z.number(), step: z.number().positive() }),
  z.strictObject({ kind: z.literal("ordering"), options: z.array(option).min(3).max(6), correctOrder: z.array(text).min(3).max(6) }),
  z.strictObject({ kind: z.literal("matching"), options: z.array(option).min(4).max(10), matches: z.array(z.strictObject({ leftID: text, rightID: text, criterionID: text })).min(2).max(5) }),
]);
const criterionSchema = z.strictObject({ id: text, unitKey: text, point: text, givenQuote: z.string(), requiredMeaning: text, requestedPart: text, evidenceIDs: z.array(text).min(1).max(6), acceptedExamples: z.array(text).min(1).max(3), essentialReason: z.string().optional(), promptGivens: z.array(z.string()).optional() });
export const questionSchema = z.strictObject({
  goal: z.enum(["definition", "explanation", "scalarQuantity", "distinction", "sequence", "association"]), practiceValue: z.enum(["substantive", "organizational"]),
  kind: z.enum(["focused", "integrated", "connection"]), facet: text, prompt: text, givenContext: z.string(), expectedAnswer: text,
  criteria: z.array(criterionSchema).min(1).max(6), acceptableWording: z.string(), input: answerInputSchema,
  precisionNotes: z.array(z.strictObject({ id: text, unitKey: text, text, evidenceIDs: z.array(text) })),
});
export type Question = z.infer<typeof questionSchema> & { id: string; verified: boolean; verification?: Record<string, unknown>; designVersion?: string; preparationModel?: string; evidenceCatalog?: Record<string, unknown>; targetSignatures?: Record<string, string>;
  voicePrompts?: { version: string; criteria: Record<string, { prompt: string; clarification: string }[]> } };
const bankSchema = z.strictObject({ questions: z.array(questionSchema).max(6), blocked: z.array(z.strictObject({ key: text, reason: text })) });
export const learningPlanSchema = z.strictObject({ disposition: z.enum(["practice", "context", "duplicate", "sourceIssue"]), objective: z.string(), essentialMeanings: z.array(text).max(6), contextualMeanings: z.array(text).max(4), optionalPrecision: z.array(text).max(4), reason: text, evidenceQuotes: z.array(text).min(1).max(3), equivalentKey: nullable });
export function keyed<T extends z.ZodType>(keys: string[], value: T) { return z.strictObject(Object.fromEntries(keys.map(key => [key, value]))); }
export function verificationSchema(question: Question, unitKeys: string[]) {
  const ids = question.criteria.map(c => c.id), byCriterion = <T extends z.ZodType>(schema: T) => keyed(ids, schema);
  const pairs = question.input.kind === "matching" ? question.input.matches : [];
  return z.strictObject({
    issues: z.array(z.strictObject({ gate: text, basis: text, problem: text, counterexample: z.string(), repair: text })),
    omitPrecisionNoteIDs: z.array(text), practiceValue: z.enum(["substantive", "organizational"]), promptRepair: nullable, optionalCriteriaRequested: z.boolean(),
    disclosures: z.array(z.strictObject({ materialID: text, visibleQuotes: z.array(text).min(1).max(3), evidenceQuotes: z.array(text).min(1).max(3), necessary: z.boolean(), reason: text })).max(4),
    quality: z.strictObject({ objective: text, combination: z.enum(["single", "contrast", "relationship", "bundle"]), comparisonAxis: z.string(), integrationBenefit: z.string(), focused: z.boolean(), usefulRetrieval: z.boolean(), cueSafe: z.boolean(), reason: text, manageable: z.boolean(), meaningfulCues: z.boolean(), singleTargetCoherent: z.boolean() }),
    matchingAnswers: keyed(pairs.map(p => p.leftID), z.array(text)), matchingDimensions: keyed(pairs.map(p => p.leftID), z.enum(["definition", "effect", "mechanism", "role", "quantity", "sequence", "classification", "example", "name", "analogy"])),
    scopeCheck: z.strictObject({ alternativeAnswer: z.string(), validUnderPrompt: z.boolean(), coveredByRubric: z.boolean(), sourceSupported: z.boolean(), supportingQuotes: z.array(text).max(3) }),
    contextualAnswers: byCriterion(text), requiredMeanings: byCriterion(text), independentParts: byCriterion(z.array(text).min(1).max(6)), acceptedAnswers: byCriterion(z.array(text).min(1).max(3)),
    promptGivens: byCriterion(z.array(text).max(4)), criterionSupport: byCriterion(z.strictObject({ supported: z.boolean(), reason: text })),
    voiceScopes: byCriterion(z.array(text.max(160)).max(2)),
    criterionEssentials: byCriterion(z.strictObject({ essential: z.boolean(), reason: text })),
    coverage: keyed(unitKeys, z.strictObject({ status: z.enum(["complete", "partial", "none"]), missingParts: z.array(text), reason: text })), creditSubjects: keyed(unitKeys, z.array(text).min(1).max(4)),
  });
}
const judgmentDecision = z.strictObject({ status: z.enum(["met", "partial", "missing"]), evidenceQuotes: z.array(text).max(3), missingMeaning: nullable, completionTurn: z.number().int().nonnegative().nullable() });
// Canonical assessment assembled from compact Mini judgments or selected-model
// verification. Original answers and evidence indices remain app-owned.
export const voiceJudgmentSchema = z.strictObject({
  disposition: z.enum(["answer", "not_answer"]).optional(), inputIDs: z.array(text.max(160)).max(20).optional(),
  taskID: text.max(240), answerTurn: z.number().int().min(0).max(2), feedback: text.max(1600),
  decisions: z.array(z.strictObject({ criterionID: text.max(160), status: z.enum(["met", "partial", "missing"]),
    evidenceTurn: z.number().int().min(0).max(2).nullable(), quote: z.string().max(400), missingMeaning: nullable,
    retractionReason: z.string().min(1).max(600).optional() })).max(6),
  revealedCriterionIDs: z.array(text.max(160)).max(6).default([]),
  uncertainty: nullable, followUp: z.strictObject({ prompt: text.max(1500), criterionID: text.max(160), kind: z.enum(["clarification", "furtherAssessment", "hint"]), clarificationPrompt: text.max(1500).optional() }).nullable(),
  understandingCheck: z.strictObject({ prompt: text.max(500) }).nullable().optional(),
  answerInput: z.strictObject({ optionID: z.string().max(160).nullable(), number: z.number().nullable(), order: z.array(z.string().max(160)).max(30),
    pairs: z.array(z.strictObject({ leftID: z.string().max(160), rightID: z.string().max(160) })).max(30) }).optional(),
});
export const extraDecisionSchema = (ids: string[]) => z.strictObject({ contextConsistent: z.boolean(), decisions: keyed(ids, judgmentDecision) });
export function judgmentSchema(ids: string[], allowFollowUp: boolean, extras: { key: string; criteria: { id: string }[] }[] = []) {
  const followUp = z.strictObject({ prompt: text, kind: z.enum(["clarification", "furtherAssessment", "hint"]), criterionID: text, interpretations: z.array(text), input: answerInputSchema.nullable() });
  return z.strictObject({ taskFairness: z.strictObject({ status: z.enum(["fair", "ambiguous", "answerGiven"]), reason: nullable, alternativeAnswer: nullable }), additionalRecall: z.strictObject(Object.fromEntries(extras.map(e => [e.key, extraDecisionSchema(e.criteria.map(c => c.id))]))),
    creditRetractions: z.array(z.strictObject({ criterionID: text, reason: text })), interpretedAnswer: text.max(1200), decisions: keyed(ids, judgmentDecision), ambiguities: keyed(ids, z.array(text).max(2)),
    contradictions: z.array(text.max(1500)).max(6), feedback: text.max(3000), followUp: allowFollowUp ? followUp.nullable() : z.null(), sourceConcern: nullable, sourceConcernEvidence: z.array(text).max(2) });
}

// Only an undisputed first text answer has a known evidence turn and no prior
// credit. Expand its wire format before running the same checks as a full grade.
export function initialJudgmentSchema(ids: string[], answer: string, extras: { key: string; criteria: { id: string }[] }[]) {
  const full = judgmentSchema(ids, true, extras);
  return z.strictObject({
    taskFairness: full.shape.taskFairness.nullable(),
    decisions: keyed(ids, judgmentDecision.omit({ completionTurn: true })),
    ambiguities: full.shape.ambiguities.nullable(),
    contradictions: full.shape.contradictions,
    sourceConcern: z.strictObject({ reason: text, evidence: full.shape.sourceConcernEvidence }).nullable(),
    ...(extras.length ? { additionalRecall: full.shape.additionalRecall } : {}),
    feedback: full.shape.feedback,
    followUp: full.shape.followUp,
  }).transform(value => full.parse({
    ...value,
    taskFairness: value.taskFairness ?? { status: "fair" as const, reason: null, alternativeAnswer: null },
    decisions: Object.fromEntries(ids.map(id => {
      const decision = value.decisions[id]!;
      return [id, { ...decision, completionTurn: decision.status === "met" ? 0 : null }];
    })),
    ambiguities: value.ambiguities ?? Object.fromEntries(ids.map(id => [id, []])),
    sourceConcern: value.sourceConcern?.reason ?? null,
    sourceConcernEvidence: value.sourceConcern?.evidence ?? [],
    additionalRecall: value.additionalRecall ?? {},
    creditRetractions: [],
    interpretedAnswer: answer.slice(0, 1200),
  }));
}

export function designBankSchema(maximum: number, keys: string[], format: "number" | null = null) {
  const criterion = criterionSchema.omit({ essentialReason: true, promptGivens: true }).extend({ unitKey: z.enum(keys as [string, ...string[]]) });
  const question = questionSchema.extend({ criteria: z.array(criterion).min(1).max(6), input: format ? z.strictObject({ kind: z.literal("number"), unit: z.string(), expectedValue: z.number(), tolerance: z.number().nonnegative() }) : answerInputSchema });
  return bankSchema.extend({ questions: z.array(question).max(maximum) });
}
