import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// The learner withdraws the request before the planner can respond.
// A late delegation from before the correction must not resurrect it.
const fragments = [motion.request, " Actually, cancel that."];
export default {
  topic: { ...motion, request: fragments.join(""), fallback: "Let's do this in words. Which cart is moving to the right?" },
  fragments,
  planAfterFragment: 1,
  plans: [valid],
  delays: [2700],
  statuses: [],
  expectedAborts: 1,
  expectedShown: false,
  expectedReceipts: 0,
  expectedSaved: [],
  async afterRequest({ live, attempts, state, until, fragments: packets }) {
    await until("first drawing in progress", () => attempts.length > 0);
    assert.equal(attempts[0].request, motion.request);
    const revised = await until("cancelled drawing request", async () =>
      (await state()).state.history.find(m => m.role === "student" && m.text === fragments.join("")));
    assert.ok(revised.live.revision > 1);
    assert.ok(!revised.live.requestedVisual);
    await until("cancellation communicated silently", () => live.events.some(e =>
      e.type === "session.thinking.append" && e.content?.includes("pending drawing was canceled")));
    const id = "withdrawn-delegation";
    live.emit({ type: "session.delegation.created", offset_ms: packets[0].end_ms,
      delegation: { id, target: "client" } });
    await until("old delegation acknowledged", () => live.events.some(e => e.delegation_id === id));
    assert.ok(!live.heard(/Drawing visible|No new visual appeared/));
  },
};
