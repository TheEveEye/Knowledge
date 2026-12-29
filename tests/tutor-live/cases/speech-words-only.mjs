import { motion } from "../fixture.mjs";

const fragments = ["Can you draw the two carts", "? Actually, just explain it in words."];
export default {
  topic: {
    ...motion,
    request: fragments.join(""),
    fallback: "Cart A starts to the left of B and they approach each other. Which cart moves right?",
  },
  fragments,
  plans: [],
  statuses: [],
  finish: "Can we end this session, please?",
};
