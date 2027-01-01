import rejected from "./phone-rejected.mjs";

// The learner asks for a drawing. Speech continues before the planner fails.
// The failure must leave the page intact without prompting another reply.
export default {
  ...rejected,
  whileDrawing: "The space between the two carts is getting smaller.",
};
