import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// The captioner punctuates early. A late destination, split inside a
// word, still refers to the same drawing and should not spend a retry.
const fragments = ["Can you draw a diagram of the two carts?", " On my note", "book."];
export default {
  topic: { ...motion, request: fragments.join("") },
  fragments,
  planAfterFragment: 1,
  plans: [valid],
  statuses: [200],
  delays: [2800],
  async afterRequest({ attempts, state, until }) {
    await until("first drawing in progress", () => attempts.length > 0);
    assert.equal(attempts[0].request, fragments[0]);
    const request = await until("finished destination", async () =>
      (await state()).state.history.find(m => m.role === "student" && m.text === fragments.join("")));
    assert.equal(request.live.requestedVisual, true);
  },
};
