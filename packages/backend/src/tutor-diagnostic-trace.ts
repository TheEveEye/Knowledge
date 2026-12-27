import { createHash } from "node:crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { JSONObject, ObjectiveActivity } from "@knowledge/contracts";
import { hash, jsonObject } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { studyResources, tutorLiveReviews, tutorTurns } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { LivePlan } from "./tutor-live-brief.js";
import { spokenTaskVersion } from "./tutor-live-support.js";

// Observations travel only to the encrypted diagnostic log. Never attach
// these fields to a TutorLesson, provider message, exercise or assessment.
export type TraceEntry = {
  kind: "resources" | "brief" | "exercise" | "learning";
  text: string;
  trace: JSONObject;
  streamID?: string;
};
type Owner = { userId: string; subjectId: string; id: string };
export type PlanObservation = {
  revisionID: string; lesson: TutorLesson; plan: LivePlan | null; decisions: BriefTrace;
  phase: string | null;
  handshake?: { id: string; brief: string; prompt: string; routing: string; model: string; contextBytes: number };
};
// Raw UTF-8 rather than canonical JSON. The app can identify a plan it
// actually dispatched even when it reused the earlier launch response.
const fingerprint = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export class BriefTrace {
  limit = 0;
  skipped: { field: string; line: string; bytes: number; remaining: number }[] = [];
  target: string | null = null;
  hasExcerpt = false;
  matched = false;
  connection = false;
  practice = "";
  evaluate = false;
  application = "ineligible";
  evaluation = "ineligible";
  resource?: { mode: string; edition: string | null; reason: string; role: string | null;
    origin: string | null; taskVersion: string | null; text: string; bytes: number };
}

function scope(lesson: TutorLesson) {
  return {
    objectiveID: lesson.objective.id, objectiveVersion: lesson.objective.version,
    episodeID: lesson.current.episodeID, promptVersion: spokenTaskVersion(lesson),
    targets: lesson.current.targetCriterionIDs ?? lesson.objective.criteria.map(c => c.id),
  };
}

export function planEntry(observation: PlanObservation): TraceEntry {
  const { lesson, plan, decisions: d, phase, revisionID, handshake } = observation;
  const material = lesson.material;
  const blocked = lesson.detour ? "detour" : lesson.suggestion ? "pending practice" :
    lesson.current.wrapped ? "closed task" : !d.hasExcerpt ? "no excerpt fitted" :
    !material ? "no compact note" : !d.matched ? "different target criterion" : null;
  const practice = d.practice || (lesson.detour ? "detour" : d.connection ? "connecting case" :
    !d.hasExcerpt ? "no excerpt fitted" : lesson.suggestion ? "pending practice" :
    lesson.current.wrapped ? "closed task" : phase === "closing" || phase === "consolidation" ? phase :
    "repetition or next step");
  const omitted = d.skipped.slice(0, 40).map(({ field, line, bytes, remaining }) => ({
    field, digest: fingerprint(line), bytes, remaining,
  }));
  const skipped = (field: string) => d.skipped.some(x => x.field === field);
  const selected = d.resource;
  const disposition = (field: "explanation" | "misconception" | "connection") => {
    if (selected) return selected.role === field ? (selected.bytes ? "included" : "budget") : "not selected";
    return !material?.[field] ? "absent" : blocked ?? (skipped(field) ? "budget" : "included");
  };
  const option = (field: "application" | "evaluation") => {
    if (selected) return selected.role === field ? { origin: selected.origin, reason: selected.reason,
      included: selected.bytes > 0 } : "not selected";
    if (practice !== "considered") return practice;
    if (field === "evaluation" && !d.evaluate) return "scope or practice setting";
    const origin = d[field] === "prepared" ? "prepared" : "fallback";
    const reason = origin === "prepared" ? null : blocked ?? (!material?.[field] ? "absent" : d[field]);
    return { origin, reason, included: !skipped(field) };
  };
  const selection = plan ? {
    target: d.target, limitBytes: d.limit, usedBytes: Buffer.byteLength(plan.focus) + (selected?.bytes ?? 0),
    ...(selected && { resource: { mode: selected.mode, edition: selected.edition, origin: selected.origin,
      role: selected.role, reason: selected.reason, taskVersion: selected.taskVersion,
      contentID: selected.text ? fingerprint(selected.text) : null, channel: "record", included: selected.bytes > 0 } }),
    explanation: disposition("explanation"), misconception: disposition("misconception"),
    connection: disposition("connection"), application: option("application"), evaluation: option("evaluation"),
    budgetOmissions: omitted, totalBudgetOmissions: d.skipped.length,
  } : null;
  const held = plan?.transition ?? plan?.synthesis ?? plan?.application;
  return { kind: "brief", text: handshake
    ? "Voice connection prepared · " + handshake.routing
    : "Teaching brief prepared" + (d.skipped.length ? " · " + d.skipped.length + " over budget" : ""),
    trace: jsonObject({ ...scope(lesson), revisionID, voiceVersion: lesson.settings.voiceVersion, phase, selection, handshake: handshake ?? null,
      ...(lesson.guide?.livePurpose && { livePurposeVersion: lesson.guide.livePurpose.version }),
      scope: lesson.settings.scope, practice: lesson.settings.practice, feedback: lesson.settings.feedback,
      ...(plan && { focus: plan.focus, focusID: fingerprint(plan.focus),
        ...(plan.record && { record: plan.record, recordID: fingerprint(plan.record) }),
        ...(plan.practice && { practiceOption: { id: fingerprint(plan.practice), text: plan.practice, afterHelp: plan.afterHelp } }),
        held: held ? { id: fingerprint(held), text: held, kind: plan.transition ? "transition" :
          plan.synthesis ? "synthesis" : "application" } : null }),
    }) };
}

export async function resourceEntry(db: Database, row: Owner, observation: PlanObservation, at: Date): Promise<TraceEntry> {
  const { lesson, revisionID } = observation;
  const { objective, material } = lesson;
  const proof = hash(objective);
  // Resolve only the edition bound to this exact proof. Its creation
  // revision may predate the current subject head. Never read solutions.
  const [edition] = await db.select({ revisionID: studyResources.revisionId, resource: studyResources.resource })
    .from(studyResources).where(and(eq(studyResources.userId, row.userId), eq(studyResources.subjectId, row.subjectId),
      eq(studyResources.conceptId, objective.conceptID), eq(studyResources.proof, proof),
      lesson.resources?.edition ? eq(studyResources.version, lesson.resources.edition) : undefined,
      lte(studyResources.createdAt, at))).orderBy(desc(studyResources.createdAt), desc(studyResources.version)).limit(1);
  const study = edition?.resource;
  const inventory = study ? {
    id: study.id, version: study.version, revisionID: edition.revisionID, origin: study.origin,
    exposure: "study only unless separately selected", explanation: study.explanation,
    workedSteps: study.workedSteps.length, table: !!study.table, alternative: !!study.alternatives,
    tasks: study.tasks.map(t => ({ id: t.id, version: t.version, role: t.role, representations: t.representations,
      criterionIDs: t.criterionIDs, prompt: t.prompt, promptID: fingerprint(t.prompt) })),
  } : null;
  return { kind: "resources", text: objective.title + " · " + objective.criteria.length + " criteria · " +
    (study ? study.tasks.length + " study tasks" : "no matching study edition"),
    trace: jsonObject({ subjectID: row.subjectId, revisionID, ...scope(lesson), proof, conceptID: objective.conceptID,
      dimension: objective.dimension, materialIDs: objective.materialIDs, material: material ?? null, inventory,
      ...(lesson.resources && { resourceMode: lesson.resources.mode,
        eligibleCases: lesson.resources.examples.map(e => ({ criterionID: e.criterionID, role: e.role,
          origin: e.origin, version: e.version ?? null, promptID: fingerprint(e.prompt) })),
        guidance: lesson.resources.aids.map(a => ({ criterionID: a.criterionID, origin: a.origin })) }),
      criteria: objective.criteria.map((c, i) => ({ key: "C" + (i + 1), id: c.id, meaning: c.meaning,
        sources: c.evidence.map(e => ({ sourceID: e.sourceID, segmentID: e.segmentID, quoteID: fingerprint(e.quote) })) })),
    }) };
}

export type OpeningTrace = {
  path?: string;
  origin?: string;
  previousSessionID?: string;
  reserved?: string;
  refreshed?: ObjectiveActivity | null;
};

export function exerciseEntry(lesson: TutorLesson, selection: OpeningTrace | undefined, route: string): TraceEntry {
  const { objective, current, material } = lesson;
  const candidates = [
    ["refreshed", selection?.refreshed?.prompt], ["approved", objective.openingActivity?.prompt],
    ["application", material?.application], ["evaluation", material?.evaluation],
    ...(objective.openingActivity?.cases ?? []).map(c => ["prepared case", c.prompt]),
    ...(selection?.refreshed?.cases ?? []).map(c => ["refreshed case", c.prompt]),
  ] as const;
  const available = candidates.flatMap(([kind, prompt]) => prompt ? [{ kind, promptID: fingerprint(prompt), prompt }] : []);
  const promptID = fingerprint(current.prompt.text);
  const matches = available.filter(t => t.promptID === promptID).map(t => t.kind);
  const source = selection?.path ?? route;
  return { kind: "exercise", text: "Exercise selected · " + source + (matches.length ? " · " + matches.join(", ") : ""),
    trace: jsonObject({ ...scope(lesson), source, origin: selection?.origin ?? source, promptID, matches, available, boardKind: current.board.kind,
      assistedBefore: current.assistedCriterionIDs, rootSessionID: lesson.liveRoot ?? null,
      previousSessionID: selection?.previousSessionID ?? null,
      ...(lesson.guidedNext && { reserved: { origin: selection?.reserved ?? null, objectiveID: lesson.guidedNext.objectiveID,
        objectiveVersion: lesson.guidedNext.objectiveVersion, promptID: fingerprint(lesson.guidedNext.opening.text) } }),
    }) };
}

// Speech can rephrase a case or combine two prompts. A wording match is
// evidence of overlap only. Never assign an unmatched utterance to a
// resource or infer that a particular cue caused it.
export function spokenMatch(lesson: TutorLesson, words: string) {
  const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
  const said = normalize(words);
  const prompts = {
    current: lesson.current.prompt.text, board: lesson.current.board.instructions,
    approved: lesson.objective.openingActivity?.prompt, application: lesson.material?.application,
    evaluation: lesson.material?.evaluation, reserved: lesson.guidedNext?.guidedPrompt,
  };
  const found = Object.entries(prompts).flatMap(([kind, prompt]) => {
    if (!prompt?.trim()) return [];
    const text = normalize(prompt);
    const match = said === text ? "exact" : text.length >= 16 && said.endsWith(text) ? "suffix" : null;
    return match ? [{ kind, promptID: fingerprint(prompt), match }] : [];
  });
  return found.length ? found : "unattributed";
}

type LinkedEvent = {
  kind: string; version: number; boardID: string | null; trace?: JSONObject | undefined;
};

// An answer spoken during a handoff stays in the first transcript. The
// destination has the assessment, but no second copy in its lesson history.
// Only a captured handoff can authorize this link on the destination.
export async function recoveredLinks(tx: Transaction, owner: Owner, events: LinkedEvent[]) {
  const start = events.find(e => e.kind === "exercise" && e.version === 1 && e.trace?.previousSessionID);
  if (!start?.boardID) return [];
  const rows = await tx.select({ turnID: tutorTurns.id, version: tutorTurns.version,
    at: tutorTurns.createdAt, objectiveID: tutorTurns.objectiveId, objectiveVersion: tutorTurns.objectiveVersion,
    original: sql<JSONObject>`${tutorTurns.payload}->'recoveredFrom'`,
    streamID: sql<string>`${tutorTurns.payload}->>'streamID'`,
    episodeID: sql<string>`${tutorTurns.payload}->>'episodeID'`,
  }).from(tutorTurns).where(and(eq(tutorTurns.userId, owner.userId), eq(tutorTurns.subjectId, owner.subjectId),
    eq(tutorTurns.sessionId, owner.id), eq(tutorTurns.boardId, start.boardID), eq(tutorTurns.action, "live"),
    sql`${tutorTurns.payload}#>>'{recoveredFrom,sessionID}' = ${String(start.trace?.previousSessionID)}`));
  return rows.map(({ version, at, streamID, ...trace }) => ({
    kind: "learning" as const, text: "Assessment linked to a contribution during handoff",
    at: at.getTime(), version, streamID, boardID: start.boardID, trace: jsonObject(trace),
  }));
}

// A late assessment may have completed, been corrected or been withdrawn
// since capture. Join only to the actual captured turn, never to the newest
// lesson or the closest timestamp. Read no previous turns or provider input.
export async function linkAssessments(tx: Transaction, owner: Owner, events: LinkedEvent[]) {
  const captured = events.filter(e => e.kind === "learning" && typeof e.trace?.turnID === "string");
  if (!captured.length) return;
  const turns = await tx.select({ id: tutorTurns.id, version: tutorTurns.version, boardID: tutorTurns.boardId,
    objectiveID: tutorTurns.objectiveId, objectiveVersion: tutorTurns.objectiveVersion,
    status: tutorLiveReviews.status, updated: tutorLiveReviews.updatedAt, result: tutorLiveReviews.result,
    assigned: sql<unknown>`${tutorLiveReviews.input}->'assignedCriterionIDs'`,
    assessed: sql<unknown>`${tutorLiveReviews.input}->'targetCriterionIDs'`,
    assisted: sql<unknown>`${tutorLiveReviews.input}->'assistedCriterionIDs'`,
    support: sql<unknown>`${tutorLiveReviews.input}->'supportByCriterion'`,
    evidence: sql<unknown>`${tutorLiveReviews.input}->'evidenceVersions'`,
    directHelp: sql<unknown>`${tutorLiveReviews.input}->'directHelp'`,
    caseKind: sql<unknown>`${tutorLiveReviews.input}->>'caseKind'`,
    recovery: sql<unknown>`${tutorLiveReviews.input}#>>'{recovery,kind}'`,
    answer: sql<unknown>`${tutorLiveReviews.input}->>'answer'`,
    correction: sql<unknown>`${tutorLiveReviews.input}#>>'{correction,text}'`,
    question: sql<unknown>`${tutorLiveReviews.input}->>'question'`,
  }).from(tutorTurns).leftJoin(tutorLiveReviews, and(eq(tutorLiveReviews.userId, tutorTurns.userId),
    eq(tutorLiveReviews.subjectId, tutorTurns.subjectId), eq(tutorLiveReviews.sessionId, tutorTurns.sessionId),
    eq(tutorLiveReviews.version, tutorTurns.version), eq(tutorLiveReviews.turnId, tutorTurns.id)))
    .where(and(eq(tutorTurns.userId, owner.userId), eq(tutorTurns.subjectId, owner.subjectId),
      eq(tutorTurns.sessionId, owner.id), inArray(tutorTurns.id, captured.map(e => String(e.trace!.turnID)))));
  const byID = new Map(turns.map(t => [t.id, t]));
  for (const event of captured) {
    const info = event.trace!, turn = byID.get(String(info.turnID));
    if (!turn || turn.version !== event.version || turn.boardID !== event.boardID ||
        turn.objectiveID !== info.objectiveID || turn.objectiveVersion !== info.objectiveVersion) continue;
    const { status, result } = turn;
    info.review = status ? jsonObject({ status, updatedAt: turn.updated?.toISOString(), assigned: turn.assigned,
      assessed: turn.assessed, assisted: turn.assisted, support: turn.support, question: turn.question, evidenceVersions: turn.evidence,
      directHelp: turn.directHelp, caseKind: turn.caseKind, recovery: turn.recovery,
      ...(status === "complete" && { answer: turn.answer, correction: turn.correction,
        recognition: result?.recognition ?? null, partial: result?.parts ?? [],
        dependencies: result?.dependencies ?? [], conflicts: result?.conflictCriterionIDs ?? [],
        applications: result?.applications ?? [],
        probe: result?.probeCriterionID ?? null, timingMs: result?.timingMs ?? null }),
    }) : null;
  }
}
