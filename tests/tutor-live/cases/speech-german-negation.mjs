import { motion } from "../fixture.mjs";

const fragments = ["Bitte zeichne", " kein Diagramm ins Heft.", " Ich möchte es selbst versuchen."];
export default {
  topic: {
    ...motion,
    prompt: "Wagen A steht links von B. Sie fahren aufeinander zu. Wohin fährt A?",
    request: fragments.join(""),
    fallback: "Gut. In welche Richtung fährt A?",
    answer: "Wagen A fährt nach rechts auf Wagen B zu.",
  },
  fragments,
  plans: [],
  statuses: [],
  finish: "Beende bitte die Stunde.",
};
