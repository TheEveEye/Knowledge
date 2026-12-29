import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { speech } from "../media.mjs";
import { valid } from "../plans.mjs";

// Wait for the app's idle publication in the middle of "Because". Both
// revisions must still allow the first planner response and its receipt.
export default {
  topic: motion,
  plans: [valid],
  statuses: [200],
  delays: [6000],
  async afterRequest({ live, attempts, state, until, play, directory, question }) {
    await until("first drawing in progress", () => attempts.length > 0);
    const parts = [" Bec", "ause that helps me."];
    const words = parts.join("");
    const clip = question.pcm ? await speech("student", words) : { role: "student", words };
    const readRevision = suffix => until("saved caption ending in " + suffix, async () =>
      (await state()).state.history.find(m => m.role === "student" && m.text === motion.request + suffix));
    await play(live, directory, clip, parts, async count => {
      if (count === 1) {
        const partial = await readRevision(parts[0]);
        assert.equal(partial.live.revision, 2);
        assert.equal(partial.live.requestedVisual, true);
      }
    });
    const complete = await readRevision(words);
    assert.equal(complete.live.revision, 3);
    assert.equal(complete.live.requestedVisual, true);
    await until("original drawing delivered", () => live.heard(/Drawing visible/));
    await until("Tutor invited to use the drawing", () => live.heard(/Use the confirmed visual/), 4000);
  },
};
