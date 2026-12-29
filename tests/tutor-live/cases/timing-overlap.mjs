import assert from "node:assert/strict";
import { letter } from "../fixture.mjs";
import { journey } from "../plans.mjs";

// The provider delivers a split, overlapping acknowledgment after the
// learner's full turn. It is not a new question or a change of request.
export default {
  topic: letter,
  plans: [journey],
  statuses: [200],
  delays: [3500],
  async afterRequest({ live, attempts, state, until }) {
    await until("first drawing in progress", () => attempts.length > 0);
    const request = (await state()).state.history.find(m => m.role === "student" && m.live?.requestedVisual);
    const { endMs, phraseID } = request.live;
    live.say("tutor", "Mm-", endMs - 170, endMs - 60);
    live.say("tutor", "hm.", endMs - 60, endMs + 80);
    await until("split acknowledgment saved", async () =>
      (await state()).state.history.some(m => m.role === "tutor" && m.text === "Mm-hm."));
    const current = (await state()).state.history.find(m => m.live?.phraseID === phraseID);
    assert.equal(current.text, letter.request);
    assert.equal(current.live.uncertain, false, "A brief acknowledgment must preserve the clear request");
  },
};
