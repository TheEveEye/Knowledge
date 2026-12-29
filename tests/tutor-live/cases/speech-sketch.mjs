import { letter } from "../fixture.mjs";
import { journey } from "../plans.mjs";

// The learner asks for a sketch without naming a screen or notebook.
const fragments = ["Would you mind sket", "ching the path", " of the letter for me?"];
export default {
  topic: { ...letter, request: fragments.join("") },
  fragments,
  plans: [journey],
  statuses: [200],
  finish: "Thanks, you can end this lesson now.",
};
