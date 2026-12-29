import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// Replay an earlier timed packet with a new transport ID after later
// words already triggered planning. The two genuine "please" packets
// have distinct times and both belong in the learner's request.
const fragments = ["Can you", " please", " please", " draw a diagram of the two carts", " on my notebook?"];
export default {
  topic: { ...motion, request: fragments.join("") },
  fragments,
  plans: [valid],
  statuses: [200],
  delays: [1800],
  async afterRequest({ live, attempts, state, until, fragments: packets }) {
    await until("first drawing in progress", () => attempts.length > 0);
    const { delta, start_ms, end_ms } = packets[3];
    assert.equal(delta, fragments[3]);
    assert.ok(end_ms > start_ms);
    live.say("student", delta, start_ms, end_ms);
    await until("original drawing delivered", () => live.heard(/Drawing visible/));
    const requests = (await state()).state.history.filter(m => m.role === "student");
    assert.deepEqual(requests.map(m => m.text), [fragments.join("")]);
    assert.equal(requests[0].live.revision, 1, "A retransmission cannot revise the utterance");
  },
};
