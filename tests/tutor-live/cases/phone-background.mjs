import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";
import { checkPaper } from "./phone-carts.mjs";

// Live delegates after feedback. Hold the planner open long enough to
// save the next spoken explanation before the phone receives the drawing.
export default {
  phone: true, delegated: true,
  topic: {
    ...motion,
    request: "I think the carts get closer together.",
    delegation: "Right, the space between the two carts gets smaller.",
    followUp: "Which arrow is pointing to the right?",
  },
  plans: [valid], statuses: [200], checkPaper,
  whileDrawing: " Think about the gap from the perspective of each cart.",
};
