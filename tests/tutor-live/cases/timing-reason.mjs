import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// A learner explains why a drawing helps. The original drawing must
// survive multiple late fragments, even when they split a word.
const fragments = [motion.request, " Bec", "ause I keep", " confusing", " the directions."];
export default {
  topic: { ...motion, request: fragments.join("") },
  fragments,
  planAfterFragment: 1,
  plans: [valid],
  statuses: [200],
  delays: [4500],
  async afterRequest({ live, attempts, state, until }) {
    await until("first drawing in progress", () => attempts.length > 0);
    assert.equal(attempts[0].request, motion.request);
    const revised = await until("explanation added to original request", async () =>
      (await state()).state.history.find(m => m.role === "student" && m.text === fragments.join("")));
    assert.ok(revised.live.revision > 1);
    assert.equal(revised.live.requestedVisual, true);
    await until("drawing delivered", () => live.heard(/Drawing visible/));
    await until("Tutor invited to use the drawing", () => live.heard(/Use the confirmed visual/), 4000);
  },
};
