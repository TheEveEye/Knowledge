import assert from "node:assert/strict";
import { put } from "../plans.mjs";

export const circuit = {
  title: "Current in a circuit",
  quote: "A milliampere is one thousandth of an ampere.",
  meaning: "Read a labelled ammeter without dropping the prefix.",
  prompt: "The ammeter reads 3 mA. Which prefix is used on the meter?",
  request: "Can you draw the ammeter reading on my notebook?",
  followUp: "What does the prefix on the reading mean?",
  fallback: "Use the reading in the question. What does its prefix mean?",
  answer: "It means one thousandth of an ampere.",
};

export const meter = reading => ({
  mode: "create", title: "Ammeter", description: "Current on a meter.", help: "givens",
  operations: [put("meter", "box", [130,80,470,280], "", "blue"),
    put("reading", "text", [300,180], reading, "teal")],
});

export default {
  topic: circuit,
  plans: [meter("3 A"), meter("3 A")],
  statuses: [400],
  checkDisplay(live) {
    assert.ok(!live.heard(/3\s*A\b/), "Invalid reading reached the Tutor");
  },
  checkAnswer(speech) {
    assert.ok(!speech.illustration, "The wrong reading reached the next answer");
    assert.doesNotMatch(JSON.stringify(speech), /3\s*A\b/);
  },
};
