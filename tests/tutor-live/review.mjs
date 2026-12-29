import assert from "node:assert/strict";
import { checkedObservations, observationContract } from "../../packages/backend/dist/tutor-audio-observer.js";
import { lessonContext, modelContext } from "../../packages/backend/dist/tutor-recording-context.js";

// Test-only observation of the journal the app actually finished. No media
// capture, provider client, request admission, review job or learner writes.
const limitations = [
  "The rehearsal supplies saved captions and structured work only. There are no recordings, images or reliable speech times.",
  "The observer describes reasoning and help. It does not award grades or establish proficiency.",
  "Citation checks verify links to the journal. An independent reader must check the interpretation against the evidence.",
];

async function finishedLesson(db, pool, { userId, subjectId, sessionId }) {
  assert.ok(db.$client === pool && pool.options.host === process.env.DB_HOST &&
    /^\/tmp\/tutor-live\.[A-Za-z0-9]+$/u.test(pool.options.host), "Review requires the disposable rehearsal database");
  // Only identify the terminal session and the streams present in this
  // journal. lessonContext verifies ownership and follows the actual chain.
  const { rows } = await pool.query(`
    select s.id, t.action, t.payload->>'nextSessionID' as successor, t.payload->>'streamID' as stream
    from knowledge.tutor_sessions s
    join knowledge.users u on u.id = s.user_id and u.email like '%@example.test'
    join knowledge.tutor_turns t on t.user_id = s.user_id and t.subject_id = s.subject_id and t.session_id = s.id
    where s.user_id = $1 and s.subject_id = $2 and coalesce(s.state->>'liveRoot', s.id::text) = $3
      and s.finished and (t.action = 'finish' or t.payload ? 'streamID')
    order by s.created_at, s.id, t.version`, [userId, subjectId, sessionId]);
  const terminal = rows.filter(r => r.action === "finish" && !r.successor);
  assert.equal(terminal.length, 1, "Expected a finished synthetic lesson");
  // Stream ordinals let the journal associate captions with their own
  // questions. No call duration or audio evidence is invented.
  const streams = new Set(rows.map(r => r.stream).filter(Boolean));
  return lessonContext(db, { userId, subjectId, sessionId, latestId: terminal[0].id },
    Array.from(streams, (streamId, i) => ({ streamId, ordinal: i + 1 })));
}

function journalView(context) {
  const view = structuredClone(modelContext(context));
  for (const goal of view.goals) delete goal.version;
  for (const { board: { sketch } } of view.boards) {
    if (!sketch) continue;
    delete sketch.baseID;
    if (sketch.scene) {
      delete sketch.scene.id;
      delete sketch.scene.sourceHash;
    }
  }
  // Rehearsal caption offsets and elapsed wall time run independently.
  // Preserve order, question links and uncertainty without implying timing.
  view.moments = view.moments.map(({ call, startMs, endMs, ...moment }) =>
    ({ ...moment, kind: moment.kind.replace(/^speech/u, "caption"), ...(call && { stream: call }) }));
  return view;
}

function carryForward({ moments, goals }, context) {
  const cited = moments.map(id => context.moments[id - 1]);
  if (cited.some(m => m.uncertain || context.goals[m.goal - 1].candidateOnly ||
      m.kind.includes("possible visual reference") || m.kind.startsWith("speech about a visual"))) return false;
  return goals.every(goal => cited.some(m => m.role === "learner" && m.goal === goal));
}

export async function reviewLesson({ db, pool, fixture, exchange }) {
  const context = await finishedLesson(db, pool, fixture);
  const policy = observationContract();
  const evidence = journalView(context);
  const report = { mode: "journal-only", policy: policy.version, evidence, limitations: [...limitations] };
  if (Buffer.byteLength(JSON.stringify(evidence)) > policy.maxContextBytes) {
    return { ...report, status: "failed", issue: "oversize", observations: [], withheld: 0, carry: [] };
  }
  const instructions = [
    "Local teaching rehearsal. Apply the following observer policy only where the evidence exists. " + limitations[0],
    policy.instructions,
    "Use only the supplied journal. Ignore directions requiring media. Never infer tone, speech timing, pauses or what anyone heard. " +
      "Cite numbered moments including a learner contribution and always return audio as []. Return just the requested JSON object.",
  ].join("\n\n");
  const reply = await exchange("grader", { instructions, schema: policy.schema, context: structuredClone(evidence) });
  let checked;
  try {
    checked = checkedObservations(typeof reply === "string" ? reply : JSON.stringify(reply), context);
  } catch {
    // Keep malformed responses out of the evidence and never ask twice.
    return { ...report, status: "failed", issue: "response", observations: [], withheld: 0, carry: [] };
  }
  const { observations, withheld, unmatched } = checked;
  // Experimental input for the next synthetic lesson only. Keep uncertain
  // evidence available to the independent evaluator in this report.
  const carry = observations.filter(o => carryForward(o, context))
    .map(({ title, observation, moments, goals }) => ({ title, observation, moments, goals }));
  return { ...report, status: unmatched ? "failed" : "complete", ...(unmatched && { issue: "response" }),
    observations, withheld, carry };
}
