import { put } from "../plans.mjs";

export default {
  topic: {
    title: "Reading a timeline",
    quote: "A vertical line crossing several intervals marks a time when those intervals overlap.",
    meaning: "Use a shared event to identify overlapping periods of use.",
    prompt: "A fort opened before the market. A road opened before the fort closed, and the market closed last. Which places were open when the road opened?",
    request: "Can you draw a timeline diagram on my notebook?",
    followUp: "Which bars does the road opening cross?",
    answer: "It crosses both bars, so the fort and market were both open.",
  },
  plans: [{
    mode: "create", title: "Town timeline", help: "givens",
    description: "A schematic timeline with bars for the fort and market. A highlighted dashed line marks the road opening.",
    operations: [
      put("fort", "bar", [100, 100, 455, 100], "", "blue"),
      put("market", "bar", [245, 220, 520, 220], "", "teal"),
      put("road", "dashed", [360, 55, 360, 285], ""),
      put("fortLabel", "text", [145, 65], "Fort"),
      put("marketLabel", "text", [180, 220], "Market"),
      put("roadLabel", "text", [360, 320], "Road opens"),
      { action: "highlight", id: "road" },
    ],
  }],
  statuses: [200],
  expectedShapes: 3,
};
