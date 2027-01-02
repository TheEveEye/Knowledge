import psychology from "./courses/ap-psychology-openings.json" with { type: "json" };

// These are opening resources. They do not change the identity of the
// published material, its criteria or previously assessed work.
export const foundations = new Map<string, string>(Object.entries(psychology));

export const firstExamples = new Map([
  ["3.8.A", {
    criterion: 0,
    question: "Pip the dog salivates when a chime signals dinner. At a second feeder, food appears only when Pip presses a pad. Soon Pip presses more often. How is what Pip learned at the two feeders different?",
    investigation: "Compare what brings about food at the two feeders. At one the chime predicts food. At the other an action changes the outcome. Food can reinforce pressing if pressing becomes more likely.",
    afterHelp: "A cat runs to the kitchen at a familiar sound and paws a lever to release a snack. How could you find out whether pawing depends on getting the snack?",
    extend: "Could a consequence intended as a reward fail to reinforce pressing? What would you look for across later meals?",
    independentUse: "Use the history of the action and what follows it to explain which behavior a consequence strengthened.",
  }],
]);

// The visuals and the assessment criteria stay fixed. These revised
// questions make the role and information available in each case explicit.
export const returnQuestions = new Map([
  ["3.7.A", [
    "A seal once salivated at a lamp that predicted feeding. After many flashes alone, salivation faded. A week later it returned at the flash. You have the feeding log. What would you check before explaining that return, and why?",
  ]],
  ["3.8.A", [
    "In a game, Alma twirls her character just before a meteor shower on three nights. She thinks twirling triggers it. You can replay the same night and control her character. How would you test whether the shower would happen anyway?",
    "A parrot pulls one cord to earn beads it can trade for seeds. A second cord gives seeds directly. Beads can no longer be traded. What change in pulling would you expect over many turns, and why?",
  ]],
]);
