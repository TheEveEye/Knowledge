import { put } from "../plans.mjs";

const delta = put("delta", "polygon", [300, 290, 420, 345, 160, 345], "", "brown");
delta.object.fill = true;

export default {
  topic: {
    title: "River basins",
    quote: "A confluence is the meeting point of streams. A delta can form where a river deposits sediment at its mouth.",
    meaning: "Distinguish a river confluence from a river mouth on a map.",
    prompt: "The Ash and Elm rivers join and flow south to a delta. Where is the confluence?",
    request: "Can you draw a diagram of the rivers on my notebook?",
    followUp: "Is the confluence at the marked junction or down at the coast?",
    answer: "It is at the marked junction, where the rivers join.",
  },
  plans: [{
    mode: "create", title: "Ash and Elm basin", help: "givens",
    description: "Ash on the left and Elm on the right join at a dot. The channel runs south to a triangular delta.",
    operations: [
      delta,
      put("coast", "path", [45, 326, 90, 352, 160, 345, 420, 345, 480, 358, 550, 329], "Sea"),
      put("ash", "curve", [80, 65, 190, 50, 180, 170, 300, 185], "", "blue"),
      put("elm", "curve", [500, 60, 350, 60, 470, 200, "ash.6", "ash.7"], "", "teal"),
      put("fork", "point", ["ash.6", "ash.7"], ""),
      put("channel", "arrow", ["fork.0", "fork.1+10", "delta.0", "delta.1-5"], "", "blue"),
      put("west", "text", [82, 35], "Ash"),
      put("east", "text", [500, 32], "Elm"),
    ],
  }],
  statuses: [200],
  expectedShapes: 6,
};
