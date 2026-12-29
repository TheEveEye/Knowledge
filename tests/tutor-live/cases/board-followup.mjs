import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// A delivery can fall between two halves of one Tutor caption. Repeating
// the accepted request prefix in the revision is not a second request.
export default {
  topic: { ...motion,
    prompt:"Two carts A and B move toward each other on a straight track. Let’s sketch those two arrows.",
    followUp:"Follow the blue and teal arrows. Which cart moves to the right?" },
  plans:[valid], statuses:[200], delegated:true, expectedSaved:["shown"],
  async checkFollowUp({ capture, state, trace }) {
    await capture();
    const latest = (await state()).state.history.at(-1);
    assert.ok(latest.text.includes("sketch those two arrows.") && latest.text.includes("Follow the blue"));
    assert.equal(latest.live.visualOutcome,"shown");
    assert.ok(!(await trace()).some(event => event.text.includes("Notebook request was not authorized")),
      "A delivered drawing was called unclear on the very next turn");
  },
};
