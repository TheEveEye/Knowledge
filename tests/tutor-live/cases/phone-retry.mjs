import assert from "node:assert/strict";
import { letter } from "../fixture.mjs";
import { journey } from "../plans.mjs";
import { checkPaper } from "./phone-carts.mjs";

// The first attempt needs clarification. An explicit action then succeeds,
// so the learner's next answer must include the newly visible drawing.
export default {
  phone: true,
  retry: true,
  topic: { ...letter, request: "Can you draw a diagram of the handoff?" },
  plans: [{ ...journey, mode: "clarify", operations: [] }, journey],
  statuses: [409, 200],
  expectedShapes: 5,
  checkPaper,
  checkDisplay(live) {
    const messages = live.events.map(event => event.content ?? event.instructions ?? "");
    const failed = messages.findIndex(text => text.includes("No new visual appeared"));
    const shown = messages.findIndex(text => text.includes("Current visual confirmed"));
    assert.ok(failed >= 0 && shown > failed, "A new figure should be confirmed only after the retry");
  },
};
