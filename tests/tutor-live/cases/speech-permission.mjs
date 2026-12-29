import { motion } from "../fixture.mjs";

// The first question leaves the lesson open for an answer. Only the
// later direct request can finish the lesson and close the connection.
export default {
  topic: {
    ...motion,
    prompt: "Cart A starts to the left of B and they approach each other. Which cart moves to the right?",
    request: "You can finish the lesson now?",
    fallback: "Yes, when you ask me to. Which cart moves to the right?",
  },
  plans: [],
  statuses: [],
  finish: "Could you finish the lesson now, please?",
};
