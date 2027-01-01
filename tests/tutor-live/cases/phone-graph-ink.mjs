import graph from "./board-graph-ink.mjs";

// The same learner task, stroke geometry and pixel assertions as iPad.
// The phone exercises the figure's drawing actions and its own undo stack.
export default { ...graph, phone: true };
