import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { valid } from "../plans.mjs";

// Transport retries the same delegation with fresh event IDs. It can attach
// to the learner's in-flight drawing, but has no second turn to spend.
export default {
  topic: motion,
  plans: [valid],
  statuses: [200],
  delays: [1800],
  async afterRequest({ live, attempts, until }) {
    await until("first drawing in progress", () => attempts.length > 0);
    const id = "retry-same-delegation";
    const signal = { type: "session.delegation.created", offset_ms: live.sent * 10,
      delegation: { id, target: "client" } };
    live.emit(signal);
    live.emit(signal);
    await until("notebook receipt", () => live.heard(/Drawing visible/));
    const replies = () => live.events.filter(e => e.delegation_id === id);
    assert.equal(replies().filter(e => e.content === "").length, 1, "Acknowledge this delegation once");
    const receipts = replies().filter(e => /Drawing visible/.test(e.content));
    assert.equal(receipts.length, 1);
    live.emit({ type: "session.thinking.appended", client_event_id: receipts[0].event_id, delegation_id: id });
    await until("Tutor invited to use the drawing", () => live.heard(/Use the confirmed visual/), 4000);
    assert.equal(replies().filter(e => /Use the confirmed visual/.test(e.content)).length, 1);
  },
};
