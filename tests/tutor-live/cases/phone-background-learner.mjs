import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";
import { checkPaper } from "./phone-carts.mjs";

// The learner finishes their thought after a brief reply. Keep the
// drawing, but never let its receipt take the new speech turn.
export default {
  phone: true, delegated: true,
  topic: { ...motion, request: "I would have to know the exact setup, but I would assume um" },
  plans: [valid], statuses: [200], checkPaper,
  whileDrawing: "Fair question.",
  learnerTail: ["doesn't", " explain the direction."],
  async afterRequest({ attempts }) {
    assert.deepEqual(attempts[0].conversation, []);
    assert.equal(attempts[0].exercise, motion.prompt);
    assert.doesNotMatch(attempts[0].request, /assume/);
  },
};
