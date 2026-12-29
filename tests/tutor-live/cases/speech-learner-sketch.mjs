import { motion } from "../fixture.mjs";

export default {
  topic: {
    ...motion,
    prompt: "Cart A starts to the left of cart B. As they approach, which direction does each move?",
    request: "I can draw the carts in my notebook and label the arrows myself.",
    fallback: "All right. Which cart did you point to the right?",
  },
  plans: [],
  statuses: [],
  finish: "Let's finish the lesson now.",
};
