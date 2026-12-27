import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { LearningObjective } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import type { Database, Transaction } from "./database.js";
import { DomainError, expected, hash, invalidate, jsonObject, learningCommand, mutation, normalizeName,
  ownedSubject, requireValue } from "./core.js";
import { practiceSessions as p, recallSessions, tutorSessions } from "./schema.js";
import { asJSON, mutationSchema, selectionSchema, uuid } from "./structured.js";
import { tutorCatalog } from "./tutor-catalog.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { attempts, gapsFor, planGoals, type Attempt } from "./tutor-progress.js";
import { objectiveState } from "./tutor-proficiency.js";
import type { PracticeReservation, RecallService } from "./recall.js";
import { checkPractice, designPractice, formatSchema, practiceHelp, type PracticeProgress, type PracticeReference, type PracticeState } from "./practice-design.js";
import { comparePractice, evidenceFor, helpedFields } from "./practice-evidence.js";
import { draftSchema, solutionSchema, taskKey, validateDraft } from "./practice-workspace.js";

const key = z.string().regex(/^[a-f0-9]{64}$/u);
const message = z.string().trim().max(1200).refine(s => s.isWellFormed() && !s.includes("\0"));
export const practiceScope = z.strictObject({ topicID: uuid.nullable().default(null), conceptID: uuid.nullable().default(null) });
export const practiceStart = practiceScope.extend({
  operationID: uuid, selection: selectionSchema,
  functionGraphs: z.boolean().optional(),
  objectiveID: key, objectiveVersion: key, criterionID: key.optional(), lessonID: uuid.optional(), previousID: uuid.optional(),
  format: formatSchema.default("automatic"), preference: message.default(""), revisitAt: z.iso.datetime().optional(),
}).refine(value => !(value.lessonID && value.previousID) && (!value.revisitAt || !!value.previousID));
export const practiceEdit = z.discriminatedUnion("action", [
  mutationSchema.extend({ action: z.enum(["save", "submit"]), draft: draftSchema }),
  mutationSchema.extend({ action: z.enum(["skip", "retry", "sources", "plan", "unplan"]) }),
  mutationSchema.extend({ action: z.literal("recall"), selection: selectionSchema }),
]);
export const practiceTurn = mutationSchema.extend({
  action: z.enum(["help", "explain", "check", "question"]), selection: selectionSchema, message: message.default(""),
});
type Row = typeof p.$inferSelect;
type Scope = z.output<typeof practiceScope> & { sourceIDs: string[] };
type Saved = ReturnType<typeof solutionSchema.parse> & { review?: PracticeReservation };
const json = (value: unknown) => jsonObject(asJSON(value));
const stateOf = (row: Row) => row.state as unknown as PracticeState;
const solutionOf = (row: Row) => row.solution as unknown as Saved;
function variation(state: PracticeState, solution: Saved) {
  const response = state.responses.at(-1), findings = response?.checks.at(-1)?.findings;
  const outcomes = solution.rules.map(({ criterion }, index) => ({
    criterion, result: findings?.[index]?.result ?? null,
    assisted: response ? state.responses.length > 1 || response.helped.includes(index) : state.hints.some(h => h.helped.includes(index)),
  }));
  const focus = outcomes.find(o => o.result && o.result !== "met") ?? outcomes.find(o => o.assisted) ?? outcomes[0]!;
  return { reference: { workspace: state.workspace, outcomes }, criterion: focus.criterion };
}
const changed = () => new DomainError("PRACTICE_STALE", "The material for this task changed. Your work is saved. Start a new example to continue.", 409);
const where = (owner: string, id: string) => and(eq(p.userId, owner), eq(p.id, id));
const wrongState = () => new DomainError("PRACTICE_CHANGED", "This task has changed. Open the saved task to continue.", 409);
function verifyRevisit(row: Row, at: string, criterionID?: string) {
  const plan = stateOf(row).revisit;
  if (row.status !== "checked" || !plan || plan.at !== at || plan.criterionID !== criterionID || Date.parse(at) > Date.now()) {
    throw new DomainError("PRACTICE_CHANGED", "That plan changed. Refresh Today to see the current options.", 409);
  }
}
async function read(db: Transaction | Database, owner: string, id: string) {
  return requireValue((await db.select().from(p).where(where(owner, id)))[0], "This practice session is unavailable.");
}
async function selected(db: Transaction | Database, userID: string, subjectID: string, objectiveID: string, version: string,
  scope: Scope, proof?: string) {
  try {
    const { topicID, conceptID, sourceIDs } = scope;
    const { objectives } = await tutorCatalog(db, userID, subjectID, { topicID, conceptID, sourceIDs, query: "", objectiveID }, "selected");
    const goal = objectives[0];
    if (!goal || goal.version !== version || (proof && hash(goal) !== proof)) throw changed();
    return goal;
  } catch (error) {
    if (error instanceof DomainError && error.code === "NOT_FOUND") throw changed();
    throw error;
  }
}
function current(db: Transaction | Database, row: Row) {
  return selected(db, row.userId, row.subjectId, row.objectiveId, row.objectiveVersion, stateOf(row), row.proof);
}

function receipt(sessionID: string, version: number) { return { sessionID, version }; }
async function save(tx: Transaction, row: Row, status: string, state: PracticeState, solution: Saved,
  evidence = row.evidence, meaningful = true) {
  const version = row.version + 1;
  await tx.update(p).set({ state: json(state), solution: json(solution), evidence, status, version, meaningful,
    updatedAt: new Date() }).where(where(row.userId, row.id));
  return receipt(row.id, version);
}

export class PracticeService {
  constructor(private readonly db: Database, private readonly ai: AIService, private readonly recall: RecallService) {}

  async catalog(userID: string, subjectID: string, scope: z.output<typeof practiceScope>) {
    return this.db.transaction(async tx => {
      await ownedSubject(tx, userID, subjectID);
      const history = await attempts(tx, userID, { subjectID, sourceIDs: [] });
      const { objectives, pendingConceptIDs } = await tutorCatalog(tx, userID, subjectID,
        { ...scope, sourceIDs: [], query: "" }, "catalog", planGoals(history, [], null));
      const goals = objectives.slice(0, 24).map(goal => ({
        objectiveID: goal.id, objectiveVersion: goal.version, title: goal.title, conceptID: goal.conceptID,
        dimension: goal.dimension, next: objectiveState(history.filter(a => a.objectiveID === goal.id &&
          a.objectiveVersion === goal.version), goal).next,
      }));
      const open = await tx.select({ id: p.id, proof: p.proof, title: p.title, status: p.status }).from(p)
        .where(and(eq(p.userId, userID), eq(p.subjectId, subjectID), eq(p.meaningful, true),
          sql`${p.status} in ('working','pending')`, scope.topicID ? sql`${p.state}->>'topicID' = ${scope.topicID}` : undefined,
          scope.conceptID ? eq(p.conceptId, scope.conceptID) : undefined)).orderBy(desc(p.updatedAt)).limit(10);
      const proofs = new Set(objectives.map(hash));
      const resume = open.find(r => proofs.has(r.proof));
      return { goals, pendingConceptIDs, resume: resume ? { id: resume.id, title: resume.title, status: resume.status } : null };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }

  async presentation(userID: string, id: string) {
    return this.db.transaction(async tx => {
      const row = await read(tx, userID, id);
      const { sources, sourceIDs: _allowed, materialIDs: _materials, ...state } = stateOf(row);
      const solution = solutionOf(row);
      let goal: LearningObjective | undefined;
      try { goal = await current(tx, row); }
      catch (error) { if (!(error instanceof DomainError) || error.code !== "PRACTICE_STALE") throw error; }
      let review = false, recallFinished = false;
      if (state.recallID) {
        const [linked] = await tx.select({ finished: recallSessions.finished }).from(recallSessions).where(and(
          eq(recallSessions.userId, userID), eq(recallSessions.subjectId, row.subjectId), eq(recallSessions.id, state.recallID)));
        recallFinished = linked?.finished ?? true;
      } else if (goal && solution.review && row.status === "checked" && !state.sourcesOpened) {
        const choices = await this.recall.practiceReviews(tx, userID, row.subjectId, goal.materialIDs, id);
        review = choices.some(c => hash(c.reservation) === hash(solution.review));
      }
      // Recompute comparisons from the current judgments. A corrected or
      // withdrawn earlier finding must also change this result on reopening.
      let tutorGap, comparison;
      if (goal && row.status === "checked") {
        const latest = state.responses.at(-1)?.checks.at(-1);
        const blocked = new Set(latest?.findings.flatMap((f, i) =>
          ["partial", "contradicted"].includes(f.result) ? [goal.criteria[solution.rules[i]!.criterion]?.id] : []));
        const history = await attempts(tx, userID, { subjectID: row.subjectId, sourceIDs: _allowed, objective: goal });
        if (blocked.size && !review && !state.recallID) {
          const gap = gapsFor(history, [goal]).find(g => blocked.has(g.criterionID));
          if (gap) tutorGap = { criterionID: gap.criterionID, sourceIDs: _allowed };
        }
        const supported = (row.evidence as unknown as Attempt[]).filter(a => solution.rules.every((rule, i) =>
          goal.criteria[rule.criterion]?.id !== a.criterionID || latest?.findings[i]?.result === "met"));
        const previous = comparePractice(supported, history);
        if (previous) {
          const { criterionID, ...description } = previous;
          const fields = solution.rules.flatMap((rule, i) => goal.criteria[rule.criterion]?.id === criterionID
            ? [state.workspace.fields[i]!.label] : []);
          comparison = { ...description, fields };
        }
      }
      return { ...state, id, subjectID: row.subjectId, title: row.title, status: row.status, version: row.version,
        ...(tutorGap && { tutorGap }), ...(comparison && { comparison }),
        objectiveID: row.objectiveId, objectiveVersion: row.objectiveVersion, stale: !goal,
        review, recallFinished, sources: state.sourcesOpened ? sources : [],
        criteria: row.status === "checked" ? state.criteria : [],
        updatedAt: row.updatedAt.toISOString() };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }

  async start(userID: string, subjectID: string, input: z.output<typeof practiceStart>, signal: AbortSignal, progress?: PracticeProgress) {
    const request = { resource: "practiceStart", subjectID, input };
    await ownedSubject(this.db, userID, subjectID);
    return learningCommand(this.db, "practiceSessions", userID, subjectID, input.operationID, request, signal, async active => {
      let scope: Scope = { topicID: input.topicID, conceptID: input.conceptID, sourceIDs: [] };
      let lessonID = input.lessonID ?? null, lessonPrompt: string | null = null, proof: string | undefined;
      let reference: PracticeReference | undefined, previousCriterion: number | undefined;
      if (input.previousID) {
        const last = await read(this.db, userID, input.previousID);
        if (input.revisitAt) verifyRevisit(last, input.revisitAt, input.criterionID);
        if (last.subjectId !== subjectID || last.objectiveId !== input.objectiveID || last.objectiveVersion !== input.objectiveVersion) throw changed();
        const previous = stateOf(last);
        ({ reference, criterion: previousCriterion } = variation(previous, solutionOf(last)));
        scope = { topicID: previous.topicID, conceptID: previous.conceptID, sourceIDs: previous.sourceIDs };
        lessonID = previous.lessonID;
        proof = last.proof;
      } else if (lessonID) {
        const [lessonRow] = await this.db.select({ state: tutorSessions.state }).from(tutorSessions)
          .where(and(eq(tutorSessions.userId, userID), eq(tutorSessions.subjectId, subjectID), eq(tutorSessions.id, lessonID)));
        const lesson = requireValue(lessonRow).state as unknown as TutorLesson;
        if ("pendingGoal" in lesson || lesson.objective.id !== input.objectiveID || lesson.objective.version !== input.objectiveVersion) throw changed();
        const { topicID, conceptID, sourceIDs } = lesson.settings;
        scope = { topicID, conceptID, sourceIDs };
        lessonPrompt = lesson.current.prompt.text;
        const workspace = lesson.current.board.ui?.workspace;
        if (workspace) reference = { workspace };
        proof = hash(lesson.objective);
      }
      const goal = await selected(this.db, userID, subjectID, input.objectiveID, input.objectiveVersion, scope, proof);
      const history = await attempts(this.db, userID, { subjectID, sourceIDs: scope.sourceIDs, objective: goal });
      if (input.criterionID && !goal.criteria.some(c => c.id === input.criterionID)) throw changed();
      const focus = input.criterionID ?? (previousCriterion === undefined ? undefined : goal.criteria[previousCriterion]?.id)
        ?? objectiveState(history, goal).nextCriterionID;
      const { workspace, solution } = await designPractice(this.db,
        { ai: this.ai, userID, goal, selection: input.selection, signal: active }, subjectID, scope.sourceIDs, history,
        input.format, input.preference, focus, lessonPrompt, reference, input.functionGraphs, progress);
      const criteria = [...new Set(solution.rules.map(r => r.criterion))].map(i => goal.criteria[i]!);
      const state: PracticeState = {
        workspace, ...scope, lessonID, materialIDs: goal.materialIDs, draft: workspace.fields.map(() => []), hints: [], responses: [],
        sources: [...new Map(criteria.flatMap(c => c.evidence).map(e => [hash(e), e])).values()],
        criteria: criteria.map(c => c.meaning),
      };
      return async tx => {
        await selected(tx, userID, subjectID, goal.id, goal.version, scope, hash(goal));
        if (input.revisitAt && input.previousID) {
          // Consume a request only when its new example actually commits.
          const previous = await read(tx, userID, input.previousID);
          verifyRevisit(previous, input.revisitAt, input.criterionID);
          await tx.update(p).set({ state: sql`${p.state} - 'revisit'`, version: previous.version + 1 })
            .where(where(userID, input.previousID));
        }
        const [saved] = await tx.insert(p).values({ userId: userID, subjectId: subjectID, conceptId: goal.conceptID,
          objectiveId: goal.id, objectiveVersion: goal.version, proof: hash(goal), title: goal.title,
          taskKey: taskKey(workspace), status: "working", state: json(state), solution: json(solution),
        }).onConflictDoNothing().returning({ id: p.id });
        if (!saved) throw new DomainError("NO_FRESH_PRACTICE", "You’ve seen that example. Try a different one.", 409);
        return receipt(saved.id, 1);
      };
    });
  }

  async edit(userID: string, id: string, input: z.output<typeof practiceEdit>) {
    const initial = await read(this.db, userID, id);
    const subjectID = initial.subjectId;
    return mutation(this.db, userID, input.operationID, { resource: "practiceEdit", id, subjectID, input }, async tx => {
      await ownedSubject(tx, userID, subjectID, true);
      const row = await read(tx, userID, id);
      expected(row.version, input.expectedVersion);
      const state = stateOf(row), solution = solutionOf(row);
      let status = row.status;
      switch (input.action) {
        case "save":
        case "submit":
          if (status !== "working") throw wrongState();
          validateDraft(state.workspace, input.draft, input.action === "save");
          state.draft = input.draft;
          if (input.action === "submit") {
            await current(tx, row);
            status = "pending";
          }
          break;
        case "skip":
          if (status !== "working") throw wrongState();
          status = "skipped";
          break;
        case "retry":
          if (status !== "checked" || state.responses.length >= 3 || state.recallID || state.hints.some(h => h.solved)) throw wrongState();
          await current(tx, row);
          status = "working";
          delete solution.review;
          break;
        case "plan": {
          if (status !== "checked" || state.revisit) throw wrongState();
          const goal = await current(tx, row);
          if (!state.responses.length) throw wrongState();
          const criterionID = goal.criteria[variation(state, solution).criterion]!.id;
          state.revisit = { at: new Date(Date.now() + 86_400_000).toISOString(), criterionID };
          break;
        }
        case "unplan":
          if (!state.revisit) throw wrongState();
          delete state.revisit;
          break;
        case "sources":
          if (status !== "checked" && status !== "explained") throw wrongState();
          if (state.recallID) await this.recall.discloseToPracticeReview(tx, userID, subjectID, id, state.recallID);
          state.sourcesOpened = true;
          delete solution.review;
          break;
        case "recall": {
          if (status !== "checked" || state.recallID || !solution.review || state.sourcesOpened) throw wrongState();
          const goal = await current(tx, row);
          state.recallID = await this.recall.reservePracticeReview(tx, userID, subjectID, goal.materialIDs, id,
            solution.review, input.selection);
          delete solution.review;
          break;
        }
      }
      const meaningful = row.meaningful || state.draft.some(a => a.some(v => !!v.trim()));
      const result = await save(tx, row, status, state, solution, row.evidence, meaningful);
      if (input.action !== "save" || meaningful !== row.meaningful) await invalidate(tx, userID, "practiceSessions", subjectID, result.version);
      return result;
    });
  }

  async turn(userID: string, id: string, input: z.output<typeof practiceTurn>, signal: AbortSignal) {
    const row = await read(this.db, userID, id), subjectID = row.subjectId;
    const request = { resource: "practiceTurn", subjectID, id, input };
    return learningCommand(this.db, "practiceSessions", userID, subjectID, input.operationID, request, signal, async active => {
      expected(row.version, input.expectedVersion);
      const goal = await current(this.db, row);
      const state = stateOf(row), solution = solutionOf(row);
      const { review: _review, ...rules } = solution;
      const task = { state, solution: solutionSchema.parse(rules) };
      const context = { ai: this.ai, userID, goal, selection: input.selection, signal: active };
      let status = row.status;
      let evidence = row.evidence;
      if (input.action === "help" || input.action === "explain") {
        const explaining = input.action === "explain";
        if (row.status !== (explaining ? "checked" : "working") || state.hints.length >= 12) throw wrongState();
        const hint = await practiceHelp(context, task, input.message, explaining);
        state.hints.push(hint);
        if (explaining) delete solution.review;
        else if (hint.solved) status = "explained";
      } else {
        const dispute = input.action === "question";
        const last = state.responses.at(-1);
        if (dispute ? row.status !== "checked" || !last || last.checks.length >= 3 || !input.message
          : row.status !== "pending" || !!input.message) throw wrongState();
        validateDraft(state.workspace, state.draft);
        const choices = !state.recallID && !state.sourcesOpened && !state.sourceIDs.length && !state.responses.length &&
          !state.hints.length ? await this.recall.practiceReviews(this.db, userID, subjectID, goal.materialIDs, id) : [];
        delete solution.review;
        const { check, review } = await checkPractice(context, task, input.message, choices.map(c =>
          ({ prompt: c.prompt, answer: c.answer, meanings: c.meanings })));
        if (dispute && last) last.checks.push(check);
        else state.responses.push({ draft: state.draft, checks: [check], helped: helpedFields(state, solution),
          // A pending row was last written by submit. Finishing a delayed
          // check must not turn a same-day attempt into a later demonstration.
          submittedAt: row.updatedAt.toISOString(), assessedAt: new Date().toISOString(), version: row.version + 1 });
        evidence = evidenceFor(id, goal, state, solution).map(json);
        const candidate = review === null ? undefined : choices[review];
        if (candidate && check.findings.every(f => f.result === "met")) {
          // A second, deterministic guard protects literal disclosures even
          // when the semantic check did not notice the same answer wording.
          const visible = normalizeName(JSON.stringify([row.title, state.workspace, state.responses, state.criteria]));
          if (![candidate.answer, ...candidate.meanings].some(s => visible.includes(normalizeName(s)))) {
            solution.review = candidate.reservation;
          }
        }
        status = "checked";
      }
      return async tx => {
        const locked = await read(tx, userID, id);
        expected(locked.version, row.version);
        await current(tx, locked);
        if (state.recallID && (input.action === "explain" || input.action === "question")) {
          await this.recall.discloseToPracticeReview(tx, userID, subjectID, id, state.recallID);
        }
        return save(tx, row, status, state, solution, evidence);
      };
    });
  }
}
