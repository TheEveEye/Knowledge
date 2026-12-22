import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { DomainError, hash } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { tutorLiveReviews as reviews, tutorTurns } from "./schema.js";

// Store only these categories. Raw provider messages can include student
// words, source material, account identifiers or request details.
const reasons = ["allowance", "rateLimit", "connection", "timeout", "interrupted", "unavailable",
  "invalidResponse", "configuration", "declined", "contextChanged", "sourceChanged", "unknown"] as const;
type Reason = typeof reasons[number];
const retryable = new Set<Reason>(["allowance", "rateLimit", "connection", "timeout", "interrupted",
  "unavailable", "invalidResponse", "unknown"]);

export function reviewFailure(error: unknown): Reason {
  if (error instanceof DomainError) {
    switch (error.code) {
      case "AI_SUBSCRIPTION_LIMIT": return "allowance";
      case "AI_LIMIT": return "rateLimit";
      case "AI_UNAUTHORIZED": case "AI_DISCONNECTED": case "AI_UNCONFIGURED": case "CHATGPT_DISABLED": return "connection";
      case "AI_SCHEMA_INVALID": case "AI_VALIDATION": return "configuration";
      case "AI_REFUSED": return "declined";
      case "INVALID_AI_RESPONSE": case "INCOMPLETE_AI_RESPONSE": return "invalidResponse";
      case "PROVIDER_UNAVAILABLE": return "unavailable";
      case "TUTOR_STALE": return "sourceChanged";
      case "NOT_FOUND": return "connection";
    }
  }
  if (error instanceof Error && error.name === "TimeoutError") return "timeout";
  if (error instanceof Error && error.name === "AbortError") return "interrupted";
  return "unknown";
}

type Owner = { id: string; userId: string; subjectId: string };
type Issue = { sessionID: string; reason: Reason; count: number };

// Scope comes from the verified chain of handoffs, never from client IDs.
// Old unresolved rows predate reason codes. A revision of their question
// or surrounding speech still makes their frozen input unsafe to replay.
export async function reviewIssues(db: Database | Transaction, owner: Owner, earlier: string[]) {
  const rows = await db.select({
    sessionID: reviews.sessionId, turn: reviews.turnId, at: reviews.updatedAt, status: reviews.status,
    reason: sql<string | null>`case when ${reviews.status} <> 'unresolved' then null when exists (
      select 1 from ${tutorTurns} t where t.user_id = ${reviews.userId} and t.subject_id = ${reviews.subjectId}
        and t.session_id = ${reviews.sessionId} and t.action = 'live' and t.version > ${reviews.version}
        and t.payload->>'replaces' is not null and (
          t.payload->>'replaces' = ${reviews.input}->>'questionID' or
          t.payload->'replaces' = to_jsonb(${reviews.version}) or
          ${reviews.input}->'contextVersions' @> jsonb_build_array(t.payload->'replaces'))
    ) then 'contextChanged' else ${reviews.result}->>'failure' end`,
  }).from(reviews).where(and(eq(reviews.userId, owner.userId), eq(reviews.subjectId, owner.subjectId),
    inArray(reviews.sessionId, [...earlier, owner.id]), inArray(reviews.status, ["unresolved", "queued", "running"])))
    .orderBy(asc(reviews.createdAt), asc(reviews.turnId));
  const issues: Issue[] = [];
  const eligible = [];
  let pending = 0, unresolved = 0;
  for (const row of rows) {
    if (row.status !== "unresolved") {
      if (row.sessionID === owner.id) pending++;
      continue;
    }
    unresolved++;
    const reason = reasons.find(r => r === row.reason) ?? "unknown";
    const existing = issues.find(i => i.sessionID === row.sessionID && i.reason === reason);
    if (existing) existing.count++;
    else issues.push({ sessionID: row.sessionID, reason, count: 1 });
    if (retryable.has(reason)) eligible.push({ turn: row.turn, at: row.at.toISOString() });
  }
  // A stale confirmation from another device cannot dispatch the same
  // batch again, even if a new attempt has already failed.
  const retry = eligible.length && unresolved === rows.length
    ? { count: eligible.length, token: hash([owner.id, eligible]) } : null;
  return { pending, unresolved, issues, retry, turnIDs: eligible.map(row => row.turn) };
}
