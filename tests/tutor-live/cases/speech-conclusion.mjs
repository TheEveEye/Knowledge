import { letter } from "../fixture.mjs";

// "Draw" can ask for reasoning without requesting a picture.
export default {
  topic: {
    ...letter,
    request: "Could you draw a conclusion about Joel's role from that?",
    fallback: "Joel is the messenger. Who actually wrote the letter?",
    answer: "Mira wrote it. Joel just passed it on.",
  },
  plans: [],
  statuses: [],
  finish: "Please finish this lesson.",
};
