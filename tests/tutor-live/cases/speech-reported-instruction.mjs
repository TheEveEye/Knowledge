import { letter } from "../fixture.mjs";

// Speech transcription can preserve a pause without adding quotation marks.
const fragments = ["My teacher said,", " draw the route on my notebook.", " What does that mean?"];
export default {
  topic: {
    ...letter,
    request: fragments.join(""),
    fallback: "She wants you to trace each handoff. Who received the letter first?",
  },
  fragments,
  plans: [],
  statuses: [],
  finish: "Thanks, can you please finish this lesson?",
};
