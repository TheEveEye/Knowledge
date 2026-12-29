import { motion } from "../fixture.mjs";
import { checkPaper } from "../media.mjs";
import { valid } from "../plans.mjs";

// A direct learner request is itself the new action. No Tutor
// delegation can arrive later to rescue a discarded request.
export default {
  topic: {
    ...motion,
    firstAnswer: "They are heading toward each other, in opposite directions.",
    invitation: "Right. Do you have any other questions?",
  },
  fragments: false,
  plans: [valid],
  statuses: [200],
  checkPaper,
};
