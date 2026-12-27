// Offline, read-only comparison. Type-only imports let a resource author try this
// on synthetic text with Node 24, without a provider, server or database.
import type { AudioRun } from "../src/tutor-audio-observer.js";
import type { ReviewContext } from "../src/tutor-recording-context.js";

export type Observation = NonNullable<AudioRun["observations"]>[number];
type Scope = {
  userId: string; subjectId: string; revisionId: string; proof: string;
  objectiveVersion: string; criterionID: string;
};

// One opportunity can have corrected editions and several observer runs. Only
// the authoritative, complete set for this decision may influence the proposal.
type Source = {
  scope: Scope; lessonID: string; opportunityID: string; revision: number;
  observedAt: number; task: string;
};
type Note = {
  observation: Observation; context: Pick<ReviewContext, "moments" | "goals">;
  goalNumber: number; learnerMoment: number; questionMoment: number;
  // Must come from the task and support history. A caption cannot settle this.
  helpBefore: readonly string[] | null;
};
export type Evidence = Source & (
  { note: Note } | { checked: { exercise: string; answer: string; key: string } } |
  { offered: string; edition?: string }
);
export type EvidenceWindow = {
  since: number; now: number; active: ReadonlyMap<string, Pick<Source, "lessonID" | "revision">>;
  items: readonly Evidence[];
};

// Local alternatives for this task only. No global misconception taxonomy.
// The observer cannot author questions, instructions or response predictions.
export type TeachingChoice = {
  ask: string; explain: string;
  // Review the question and possible reply together. A question can
  // supply the deciding step even if the turn was recorded as a probe.
  alternative?: {
    afterQuestion: string; earlierExplanation: string; instead: string;
    earlierCheck?: { task: string; question: string };
  };
  // Short prior utterances, accepted only as literal, attributed excerpts.
  excerpts: readonly string[];
  // A full contribution on the CURRENT problem can justify teaching a step.
  current: readonly string[];
  // Predictions keyed by the exact exercise in practiceParts, including
  // labels, options and keys. The coarser opportunity ID is for deduplication.
  examples: ReadonlyMap<string, string>;
};
export type TeachingPlan = {
  scope: Scope; prompt: string;
  // Exact short responses for which the ordinary tutor would seek a reason.
  // An adequate short answer or a request for help does not belong here.
  askAbout: readonly string[];
  choices: readonly TeachingChoice[];
};
export type DecisionPoint = {
  scope: Scope; lessonID: string; version: number; prompt: string;
  learner: string; ordinary: string; canAsk: boolean; alreadyTeaching?: boolean; question?: string; edition?: string;
};
type Reference = Pick<Source, "lessonID" | "opportunityID" | "revision"> & { moment?: number };
type Suggestion = { text: string; from: Reference[] };
const same = (a: Scope, b: Scope) => a.userId === b.userId && a.subjectId === b.subjectId &&
  a.revisionId === b.revisionId && a.proof === b.proof && a.objectiveVersion === b.objectiveVersion &&
  a.criterionID === b.criterionID;
const clean = (s: string) => s.normalize("NFC").trim().replace(/\s+/gu, " ");
const utterance = (s: string) => clean(s).replace(/[.!?]$/u, "").trimEnd();

// Only an unqualified attribution can be read automatically by this literal
// prototype. A quotation can be the very claim the surrounding prose disputes.
// Leave longer accounts intact for inspection and decline to interpret them.
function attributedSpeech(prose: string) {
  const match = /^(?:the )?(?:learner|student) (?:said|wrote|answered|replied)[, ]+["“]([^"“”]+)["”][.!]?$/iu.exec(clean(prose));
  return match && utterance(match[1]!);
}

// This is deliberately a small literal reader, not semantic validation.
// Resolve the cited episode before searching. A second speaker, a different
// problem, an earlier reference, a retired phrase or unknown timing can matter.
function citedExchange(row: Source & { note: Note }) {
  const { observation: note, context, goalNumber, learnerMoment, questionMoment, helpBefore } = row.note;
  const goal = context.goals[goalNumber - 1];
  const q = context.moments[questionMoment - 1], a = context.moments[learnerMoment - 1];
  if (!goal || goal.id !== goalNumber || goal.candidateOnly || goal.version !== row.scope.objectiveVersion ||
      note.audio.length || note.goals.length !== 1 || note.goals[0] !== goalNumber ||
      !note.moments.includes(learnerMoment) || !note.moments.includes(questionMoment) ||
      !q || q.role !== "tutor" || q.text !== row.task || !a || a.role !== "learner" ||
      q.id >= a.id || q.version >= a.version || helpBefore === null ||
      ((a.kind.startsWith("speech") || a.questionVersion !== undefined) && a.questionVersion !== q.version) ||
      /uncertain|additional live caption/iu.test(a.kind)) return;
  for (const id of note.moments) {
    const m = context.moments[id - 1];
    if (!m || m.id !== id || m.retired || m.uncertain || m.goal !== goalNumber) return;
  }
  // A correction may arrive after the next question. Without interpreting the
  // whole exchange, abstain even if the later contribution has a different ID.
  if (context.moments.slice(learnerMoment).some(m => m.role === "learner" && !m.retired &&
      m.goal === goalNumber)) return;
  const between = context.moments.slice(questionMoment, learnerMoment - 1);
  return { q, a, between, helpBefore, note };
}

function excerpt(row: Source & { note: Note }, choices: readonly TeachingChoice[]) {
  const exchange = citedExchange(row);
  if (!exchange) return;
  const { q, a, between, helpBefore, note } = exchange;
  if (helpBefore.length || /support|reference|visual/iu.test(a.kind) ||
      between.some(m => m.role === "tutor" && !m.retired)) return;
  const statement = attributedSpeech(note.observation);
  const matches = choices.filter(c => c.excerpts.some(raw => {
    const phrase = utterance(raw);
    return phrase && utterance(a.text) === phrase && statement === phrase &&
      !clean(q.text).toLowerCase().includes(phrase.toLowerCase());
  }));
  return matches.length === 1 ? matches[0] : undefined;
}

function activeRows(point: DecisionPoint, window: EvidenceWindow) {
  const { items, active, since, now } = window;
  if (!Number.isFinite(since) || !Number.isFinite(now) || since > now) return;
  const seen = new Map<string, Evidence>();
  for (const row of items) {
    const ref = active.get(row.opportunityID);
    if (!same(point.scope, row.scope) || ref?.lessonID !== row.lessonID || ref.revision !== row.revision) continue;
    // A guide can change while the objective itself is unchanged.
    if ("offered" in row && row.edition !== point.edition) return;
    if (!row.opportunityID || !row.lessonID || !row.task || row.lessonID === point.lessonID ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        !Number.isFinite(row.observedAt) || row.observedAt < since || row.observedAt > now) return;
    if (seen.has(row.opportunityID)) {
      if (JSON.stringify(seen.get(row.opportunityID)) !== JSON.stringify(row)) return;
      continue;
    }
    seen.set(row.opportunityID, row);
  }
  if (seen.size === active.size) return [...seen.values()].sort((a, b) => b.observedAt - a.observedAt);
}

function proposal(plan: TeachingPlan, rows: Evidence[], withNotes: boolean, minimum: number): Suggestion | undefined {
  const tasks = new Set<string>(), lessons = new Set<string>();
  const question = (s: string) => utterance(s).toLowerCase();
  const from: Reference[] = [];
  let candidates = [...plan.choices];
  for (const row of rows) {
    const { lessonID, opportunityID, revision } = row;
    if ("offered" in row) continue;
    if ("note" in row) {
      if (!withNotes) continue;
      const choice = excerpt(row, plan.choices);
      if (!choice) return;
      candidates = candidates.filter(c => c === choice);
      from.push({ lessonID, opportunityID, revision, moment: row.note.learnerMoment });
    } else {
      const { exercise, answer, key } = row.checked;
      if (!exercise || !answer.trim() || !key.trim() || key === answer || !plan.choices.every(c => c.examples.has(exercise))) return;
      candidates = candidates.filter(c => c.examples.get(exercise) === answer);
      from.push({ lessonID, opportunityID, revision });
    }
    tasks.add(question(row.task));
    lessons.add(lessonID);
  }
  if (candidates.length !== 1 || lessons.size < minimum || tasks.size < minimum) return;
  // The earlier case may be outside the current lesson's recent tasks.
  // It can inform a follow-up, never double as that follow-up.
  const text = candidates[0]!.ask;
  if (!tasks.has(question(text))) return { text, from };
}

// Only vary an explanation already called for by the current turn. Evidence
// of prior help says what was offered, never what was understood or forgotten.
function varyExplanation(row: Evidence, choice: TeachingChoice): Suggestion | undefined {
  if (!choice.alternative) return;
  const { earlierExplanation, instead } = choice.alternative;
  if (!earlierExplanation.trim() || !choice.explain.startsWith(earlierExplanation) ||
      !instead.trim() || clean(instead).toLowerCase().includes(utterance(earlierExplanation).toLowerCase())) return;
  const { lessonID, opportunityID, revision } = row;
  if ("offered" in row && row.offered === earlierExplanation) {
    return { text: instead, from: [{ lessonID, opportunityID, revision }] };
  }
  if (!("note" in row)) return;
  const exchange = citedExchange(row);
  if (!exchange) return;
  const { between, note, helpBefore, a } = exchange;
  const prior = between.find(m => m.role === "tutor" && m.text === earlierExplanation &&
    note.moments.includes(m.id) && m.version < a.version);
  if (!prior || !helpBefore.includes(earlierExplanation) ||
      attributedSpeech(note.observation) !== utterance(a.text)) return;
  return { text: instead, from: [{ lessonID, opportunityID, revision, moment: prior.id }] };
}

// Recompute on the current version. Never append a proposal to the conversation,
// save it in the lesson, promote it to an assessment, or queue it for delivery.
export function teachingShadow(plan: TeachingPlan, point: DecisionPoint, window: EvidenceWindow | null) {
  const ordinary: Suggestion = { text: point.ordinary, from: [] };
  const unchanged = { current: ordinary, work: ordinary, single: ordinary, repeated: ordinary, vary: ordinary };
  if ((!point.canAsk && !point.alreadyTeaching) || !point.learner.trim() || !point.ordinary.trim() ||
      !same(plan.scope, point.scope) || point.prompt !== plan.prompt) return unchanged;
  const rows = window && activeRows(point, window);
  if (!rows?.length) return unchanged;
  const matches = plan.choices.filter(c => c.current.some(s => clean(s) === clean(point.learner)));
  if (point.alreadyTeaching) {
    const [latest] = rows;
    if (!latest || rows[1]?.observedAt === latest.observedAt) return unchanged;
    // A repeat identifies what Tutor offered. Today's learner contribution
    // must independently warrant this step, even when the ordinary reply
    // repeats it verbatim. A correction can make both proposals obsolete.
    const [choice] = matches;
    if (matches.length !== 1 || choice?.explain !== point.ordinary || !point.question?.trim() ||
        choice.alternative?.afterQuestion !== point.question) return unchanged;
    return { ...unchanged, vary: varyExplanation(latest, choice) ?? ordinary };
  }
  if (matches.length || !plan.askAbout.some(s => clean(s) === clean(point.learner))) return unchanged;
  return {
    ...unchanged, work: proposal(plan, rows, false, 1) ?? ordinary,
    single: proposal(plan, rows, true, 1) ?? ordinary,
    repeated: proposal(plan, rows, true, 2) ?? ordinary,
  };
}
