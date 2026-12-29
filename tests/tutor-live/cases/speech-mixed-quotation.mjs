import { letter } from "../fixture.mjs";

// A learner reading a German instruction aloud asks for its meaning.
// The quoted imperative belongs to the student, even without quote marks.
const fragments = ["My worksheet says,", " zeichne den Weg des Briefes.", " What does that mean?"];
export default {
  topic: {
    ...letter,
    request: fragments.join(""),
    fallback: "It asks you to draw the path of the letter. Who passed it to Sam?",
  },
  fragments,
  plans: [],
  statuses: [],
  finish: "Thanks, could you close the lesson now, please?",
};
