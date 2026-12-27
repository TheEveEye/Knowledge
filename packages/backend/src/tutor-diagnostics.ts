import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { CredentialVault } from "./ai.js";
import { DomainError, hash, mutation, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { operations, tutorDiagnosticBatches as batches, tutorSessions, tutorTurns } from "./schema.js";
import { uuid } from "./structured.js";
import { linkAssessments, planEntry, recoveredLinks, resourceEntry, type PlanObservation, type TraceEntry } from "./tutor-diagnostic-trace.js";

const header = {
  id: tutorSessions.id, userId: tutorSessions.userId, subjectId: tutorSessions.subjectId,
  diagnosticCaptureId: tutorSessions.diagnosticCaptureId, diagnosticUntil: tutorSessions.diagnosticUntil,
  finished: tutorSessions.finished,
};
type Session = Pick<typeof tutorSessions.$inferSelect, keyof typeof header>;
const retention = 7 * 86_400_000, maximumBytes = 3 * 1024 * 1024;
const ms = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const eventFields = {
  at: ms, version: z.number().int().nonnegative(), boardID: uuid.nullable(),
  text: z.string().max(6000).refine(t => t.isWellFormed() && !t.includes("\0")),
  startMs: ms.nullable().optional(), endMs: ms.nullable().optional(),
  streamID: uuid.nullable().optional(),
};
// App receipts are untrusted observations, scoped to one diagnostic
// capture. They can never populate a server decision or learner record.
const delivery = z.strictObject({
  id: uuid, state: z.enum(["connected", "held", "sent", "failed", "accepted", "rejected", "output", "unconfirmed"]),
  channel: z.enum(["handshake", "plan", "option", "guidance", "response", "instruction"]),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  groupID: uuid.optional(), optionID: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  focusID: z.string().regex(/^[a-f0-9]{64}$/).optional(), chunk: ms.optional(), chunks: ms.optional(),
  speech: z.boolean().optional(),
  sentVersion: ms.optional(), sentBoard: uuid.optional(), afterOutput: z.boolean().optional(),
  part: ms.optional(), parts: ms.optional(), elapsedMs: ms.optional(), promptVersion: ms.optional(),
});
// Never accept raw event envelopes, arbitrary attachments, SDP or API logs.
// Only the server can append teaching decisions and assessment records.
const recorded = z.strictObject({
  ...eventFields, kind: z.enum(["student", "tutor", "interruption", "connection", "sharing", "microphone", "delegation",
    "edit", "board", "presented", "request", "prepared", "discarded", "error", "submitted", "response", "decision",
    "recognition", "assessment", "focus", "revisit", "cue", "marker", "resources", "brief", "exercise", "learning", "delivery"]),
  trace: z.record(z.string(), z.json()).optional(), delivery: delivery.optional(),
});
type RecordEvent = z.output<typeof recorded>;
const clientEvent = z.discriminatedUnion("kind", [
  z.strictObject({ ...eventFields, kind: z.enum(["student", "tutor", "interruption", "connection", "sharing",
    "microphone", "delegation", "edit", "board", "presented", "request", "prepared", "discarded", "error", "cue", "marker"]) }),
  z.strictObject({ ...eventFields, kind: z.literal("delivery"), streamID: uuid, delivery }),
]);
export const diagnosticBatch = z.strictObject({
  batchID: uuid, captureID: uuid, events: z.array(clientEvent).min(1).max(64),
});
export const diagnosticChange = z.strictObject({
  operationID: uuid, action: z.enum(["enable", "disable", "delete"]), captureID: uuid.nullable(),
});

export function newCapture() {
  return { diagnosticCaptureId: randomUUID(), diagnosticUntil: new Date(Date.now() + retention) };
}
export function diagnosticStatus(row: Session) {
  const until = row.diagnosticUntil && row.diagnosticUntil.getTime() > Date.now() ? row.diagnosticUntil : null;
  return { captureID: until ? row.diagnosticCaptureId : null, expiresAt: until?.toISOString() ?? null,
    enabled: Boolean(until && row.diagnosticCaptureId && !row.finished), traceVersion: 1 };
}

const byOwner = (userID: string, id: string) => and(eq(tutorSessions.userId, userID), eq(tutorSessions.id, id));
const records = (s: Session) => and(eq(batches.userId, s.userId), eq(batches.subjectId, s.subjectId), eq(batches.sessionId, s.id));
const binding = (user: string, session: string, capture: string, batch: string) =>
  ["tutor-diagnostics-v1", user, session, capture, batch].join("/");

async function insert(tx: Transaction, vault: CredentialVault, row: Session, id: string, captureID: string, events: RecordEvent[]) {
  const status = diagnosticStatus(row);
  if (!row.diagnosticUntil || status.captureID !== captureID) {
    throw new DomainError("TUTOR_DIAGNOSTICS_OFF", "Diagnostics are off or this capture expired.", 409);
  }
  if (row.finished) {
    // Reviewing a note later changes updatedAt. Only the original finish
    // event can authorize the final in-flight client batches.
    const [finish] = await tx.select({ at: tutorTurns.createdAt }).from(tutorTurns)
      .where(and(eq(tutorTurns.userId, row.userId), eq(tutorTurns.subjectId, row.subjectId),
        eq(tutorTurns.sessionId, row.id), eq(tutorTurns.action, "finish"))).limit(1);
    if (!finish || Date.now() - finish.at.getTime() > 120_000) {
      throw new DomainError("TUTOR_DIAGNOSTICS_OFF", "This diagnostic capture ended.", 409);
    }
  }
  const existing = (await tx.select({ id: batches.id, capture: batches.captureId }).from(batches)
    .where(and(records(row), eq(batches.id, id))))[0];
  if (existing?.capture === captureID) return;
  const sealed = vault.seal(events, binding(row.userId, row.id, captureID, id));
  const [usage] = await tx.select({ bytes: sql<number>`coalesce(sum(octet_length(${batches.sealed})),0)` }).from(batches)
    .where(and(records(row), gt(batches.expiresAt, new Date())));
  if (Number(usage?.bytes ?? 0) + Buffer.byteLength(sealed) > maximumBytes) {
    throw new DomainError("TUTOR_DIAGNOSTIC_LIMIT", "This session’s diagnostic log is full. You can still continue the lesson.", 409);
  }
  await tx.insert(batches).values({ id, userId: row.userId, subjectId: row.subjectId, sessionId: row.id,
    captureId: captureID, sealed, expiresAt: row.diagnosticUntil });
}

export class TutorDiagnostics {
  constructor(private readonly db: Database, private readonly vault: CredentialVault) {}

  // This bounded queue is independent of every lesson transaction. Only
  // hashes survive a write. Repeated reads of the same plan cost no writes.
  private readonly last = new Map<string, string>();
  private writes = Promise.resolve();
  private pending = 0;
  private closing = false;

  async close() {
    this.closing = true;
    await this.writes;
    this.last.clear();
  }

  observe(row: Session & { version: number }, observation: PlanObservation) {
    const capture = diagnosticStatus(row);
    if (!capture.enabled || !capture.captureID || this.closing) return;
    if (this.pending >= 32) {
      process.stderr.write('{"event":"tutor_diagnostic_observation_skipped"}\n');
      return;
    }
    const captureID = capture.captureID, at = new Date(), { lesson } = observation;
    if (lesson.settings.sourceIDs.length || "pendingGoal" in lesson) return;
    this.pending++;
    this.writes = this.writes.then(async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
      const boardID = lesson.current.board.id, key = row.id + "/" + captureID;
      const entry = planEntry(observation);
      const inventory = hash([observation.revisionID, lesson.objective, lesson.material ?? null]);
      const prior = this.last.get(key);
      const signature = inventory + "/" + hash([boardID, JSON.stringify(entry.trace)]);
      if (prior === signature) return;
      const entries: TraceEntry[] = [entry];
      if (!prior?.startsWith(inventory + "/")) {
        entries.unshift(await resourceEntry(this.db, row, observation, at));
      }
      const events = entries.map(e => recorded.parse({ ...e, at: at.getTime(), version: row.version, boardID,
        text: e.text.slice(0, 6000).toWellFormed() }));
      const recordedNow = await this.db.transaction(async tx => {
        const [live] = await tx.select(header).from(tutorSessions).where(byOwner(row.userId, row.id)).for("update");
        if (!live || live.subjectId !== row.subjectId || diagnosticStatus(live).captureID !== captureID) return false;
        await insert(tx, this.vault, live, randomUUID(), captureID, events);
        return true;
      });
      if (!recordedNow) return;
      this.last.delete(key);
      this.last.set(key, signature);
      if (this.last.size > 128) this.last.delete(this.last.keys().next().value!);
    }).catch(() => {
      process.stderr.write('{"event":"tutor_diagnostic_observation_failed"}\n');
    }).finally(() => { this.pending--; });
  }

  async prune() {
    const now = new Date();
    await this.db.delete(batches).where(lte(batches.expiresAt, now));
    await this.db.update(tutorSessions).set({ diagnosticCaptureId: null, diagnosticUntil: null })
      .where(lte(tutorSessions.diagnosticUntil, now));
    // Keep idempotency receipts, but no longer retain encrypted proposals
    // for interrupted speech once they can no longer be committed.
    await this.db.update(operations).set({ response: sql`${operations.response} - 'proposal'` })
      .where(sql`${operations.response} ? 'tutorPlanExpiresAt' AND ${operations.response} ? 'proposal'
        AND ${operations.response}->>'tutorPlanExpiresAt' <= ${now.toISOString()}`);
  }

  async change(userID: string, id: string, request: z.output<typeof diagnosticChange>) {
    const row = requireValue((await this.db.select({ subjectID: tutorSessions.subjectId }).from(tutorSessions).where(byOwner(userID, id)))[0]);
    return mutation(this.db, userID, request.operationID, { resource: "tutorDiagnosticChange", id, subjectID: row.subjectID, request }, async tx => {
      const current = requireValue((await tx.select(header).from(tutorSessions).where(byOwner(userID, id)).for("update"))[0]);
      if (request.captureID !== diagnosticStatus(current).captureID) {
        throw new DomainError("TUTOR_DIAGNOSTIC_CHANGED", "Diagnostics changed on another device. Refresh to see the current setting.", 409);
      }
      if (request.action === "enable" && current.finished) {
        throw new DomainError("TUTOR_FINISHED", "This session has ended.", 409);
      }
      if (request.action === "delete") await tx.delete(batches).where(records(current));
      const patch = request.action === "enable" ? newCapture() :
        { diagnosticCaptureId: null, ...(request.action === "delete" ? { diagnosticUntil: null } : {}) };
      const [updated] = await tx.update(tutorSessions).set(patch).where(byOwner(userID, id)).returning(header);
      if (current.diagnosticCaptureId) this.last.delete(id + "/" + current.diagnosticCaptureId);
      return { applied: true, status: diagnosticStatus(requireValue(updated)) };
    });
  }

  async append(userID: string, id: string, data: z.output<typeof diagnosticBatch>) {
    return this.db.transaction(async tx => {
      const current = requireValue((await tx.select(header).from(tutorSessions).where(byOwner(userID, id)).for("update"))[0]);
      await insert(tx, this.vault, current, data.batchID, data.captureID, data.events);
      return { batchID: data.batchID };
    });
  }

  async read(userID: string, id: string) {
    return this.db.transaction(async tx => {
      const current = requireValue((await tx.select(header).from(tutorSessions).where(byOwner(userID, id)))[0]);
      const status = diagnosticStatus(current);
      const rows = status.expiresAt ? await tx.select().from(batches).where(and(records(current), gt(batches.expiresAt, new Date())))
        .orderBy(asc(batches.createdAt), asc(batches.id)) : [];
      const events: RecordEvent[] = [];
      for (const row of rows) {
        try {
          const value = this.vault.open<unknown>(row.sealed, binding(userID, id, row.captureId, row.id));
          events.push(...z.array(recorded).parse(value));
        } catch {
          events.push({ kind: "error", at: row.createdAt.getTime(), version: 0, boardID: null, text: "One saved batch could not be read." });
        }
      }
      // The stored log remains readable even when its optional read-time
      // annotations cannot be resolved.
      if (events.some(e => e.kind === "learning" || e.kind === "exercise")) {
        try {
          await tx.transaction(async inner => {
            events.push(...await recoveredLinks(inner, current, events));
            await linkAssessments(inner, current, events);
          });
        } catch {
          events.push({ kind: "error", at: Date.now(), version: 0, boardID: null,
            text: "Assessment links could not be refreshed. The saved timeline is still available." });
        }
      }
      return { status, sessionID: id, events: events.sort((a,b) => a.at - b.at) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }

  // Called under the same row lock as the lesson commit. A failed trace
  // write must never roll back a student's work or cause another AI call.
  async record(tx: Transaction, row: Session, version: number, boardID: string,
    entries: Pick<RecordEvent, "kind" | "text" | "trace" | "streamID" | "startMs" | "endMs">[]) {
    const { captureID, enabled } = diagnosticStatus(row);
    if (!enabled || !captureID || !entries.length) return;
    const at = Date.now();
    const events = entries.map(e => ({ ...e, text: e.text.slice(0, 6000).toWellFormed(), at, version, boardID }));
    try { await tx.transaction(inner => insert(inner, this.vault, row, randomUUID(), captureID, events)); }
    catch { process.stderr.write('{"event":"tutor_diagnostic_write_failed"}\n'); }
  }
}
