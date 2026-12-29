import { put } from "../plans.mjs";

const angle = put("elevation", "angle", ["sight.0", "sight.1", "base.2", "base.3", "sight.2", "sight.3"], "30°");
angle.object.at = [220, 273];

export default {
  topic: {
    title: "Angles of elevation",
    quote: "A line of sight above level ground forms an angle of elevation with the horizontal.",
    meaning: "Identify the side opposite the angle of elevation.",
    prompt: "A balloon is 20 meters away horizontally at an elevation of 30 degrees. Which side gives its height?",
    request: "Can you draw the sight line and the ground on my notebook?",
    followUp: "Is the balloon’s height opposite or adjacent to the marked angle?",
    answer: "It is opposite the angle, along the vertical line.",
  },
  delegated: true,
  plans: [{
    mode: "create", title: "Balloon sighting", help: "givens",
    description: "A sloping sight line from the observer to the balloon, with a dashed vertical guide and a horizontal distance.",
    operations: [
      put("sight", "ray", [100, 305, 400, 30], "", "blue"),
      put("base", "line", ["sight.0", "sight.1", "sight.2", "sight.1"], "", "teal"),
      put("vertical", "dashed", ["sight.2", "sight.3", "base.2", "base.3"], "h"),
      put("span", "measure", ["base.0", "base.1+40", "base.2", "base.3+40"], "20 m"),
      put("observer", "point", ["sight.0", "sight.1"], "O"),
      put("balloon", "ellipse", ["sight.2-20", "sight.3-48", "sight.2+20", "sight.3"], "", "blue"),
      angle,
    ],
  }],
  statuses: [200],
  expectedShapes: 7,
};
