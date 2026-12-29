import { put } from "../plans.mjs";

export default {
  topic: {
    title: "Water cycle",
    quote: "Water evaporates from lakes, condenses in clouds and returns to the ground as precipitation.",
    meaning: "Relate changes of state to the movement of water.",
    prompt: "Water rises from a lake, forms clouds and falls as rain. Where does it become a gas?",
    request: "Can you draw a diagram of the water cycle on my notebook?",
    followUp: "What happens to liquid water along the upward arrow?",
    answer: "It evaporates and becomes water vapor.",
  },
  plans: [{
    mode: "create", title: "Water cycle", help: "hint",
    description: "An upward evaporation arrow, a horizontal condensation arrow and a downward precipitation arrow.",
    operations: [
      put("up", "arrow", [100, 310, 100, 90], "Evaporation", "blue"),
      put("down", "arrow", [470, 90, 470, 310], "Precipitation", "teal"),
      put("cloud", "arrow", [135, 65, 435, 65], "Condensation", "blue"),
    ],
  }],
  statuses: [200],
  expectedShapes: 3,
};
