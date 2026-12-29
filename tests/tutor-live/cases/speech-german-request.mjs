import { valid } from "../plans.mjs";

// The verb that asks for a drawing arrives in the final caption.
const fragments = ["Könntest du mir bitte", " die beiden Wagen mit Richtungspfeilen", " ins Heft zeichnen?"];
export default {
  topic: {
    title: "Bewegungsrichtung",
    quote: "Zählt rechts als positive Richtung, hat ein nach rechts fahrender Wagen eine positive Geschwindigkeit.",
    meaning: "Ordne der Bewegungsrichtung das Vorzeichen der Geschwindigkeit zu.",
    prompt: "Zwei Wagen fahren auf einer geraden Strecke aufeinander zu. Wagen A startet links von B. Rechts zählt positiv. Welcher Wagen hat eine positive Geschwindigkeit?",
    request: fragments.join(""),
    followUp: "Welcher Wagen fährt in die positive Richtung? Woran erkennst du das?",
    answer: "Wagen A, denn sein Pfeil zeigt nach rechts.",
  },
  fragments,
  plans: [{
    ...valid,
    title: "Zwei Wagen",
    description: "Wagen A und B fahren auf einer geraden Strecke aufeinander zu.",
  }],
  statuses: [200],
  finish: "Bitte beende die Sitzung.",
};
