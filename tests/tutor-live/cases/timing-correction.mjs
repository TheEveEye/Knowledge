import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { put, valid } from "../plans.mjs";

// Unlike a late explanation, a different subject must replace the
// unfinished plan. The saved answer must refer to the three new shapes.
const fragments = [motion.request, " Actually, show only cart A with its arrow."];
const corrected = {
  ...valid, title: "Cart A", description: "Cart A moving right on a straight track.",
  operations: [put("track", "line", [50, 222, 550, 222], ""),
    put("a", "box", [196, 152, 291, 217], "A", "blue"),
    put("right", "arrow", [244, 113, 405, 113], "", "teal")],
};

export default {
  topic: { ...motion, request: fragments.join(""), followUp: "Which direction does cart A move?" },
  fragments,
  planAfterFragment: 1,
  plans: [valid, corrected],
  delays: [3600, 100],
  statuses: [200],
  expectedAborts: 1,
  expectedShapes: 3,
  async afterRequest({ attempts, until }) {
    await until("replacement drawing request", () => attempts.length > 1);
    assert.equal(attempts[0].request, motion.request);
    assert.equal(attempts[1].request, fragments.join(""));
  },
};
