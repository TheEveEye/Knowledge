import assert from "node:assert/strict";
import { checkBeam, mark } from "./board-prism.mjs";

// brook-02 T3–7. The second question actually replaces the right-hand distance.
export default {
  topic: {
    title: "Turning effects",
    quote: "A turning effect depends on force and the perpendicular distance from the pivot to the line of action. Opposing effects can balance.",
    meaning: "Compare opposing turning effects using both the force and its lever arm.",
    prompt: "Hi! Today you’ll learn to predict which way a seesaw tips around its pivot, the point it turns about. A horizontal beam has a pivot. A 6 N weight hangs 1 m to its left and a 4 N weight hangs 2 m to its right. Which side, if any, starts to drop?",
    request: "I think the left drops because the 6 N one’s heavier. Is that the one closer to the pivot? I keep getting the sides mixed up.",
    delegation: "Yes, the 6 N weight is closer, 1 m to the left of the pivot. Let’s lay out the horizontal beam with both weights and their distances from the pivot.",
    followUp: "You spotted the stronger pull in blue. The orange weight has twice the reach. For these downward pulls, multiply each force by its distance from the pivot to compare their turning effects. What do you get for blue and orange?",
    answer: "Oh, I see the triangle now. Blue on the left is 6 times 1, so 6. Orange on the right is 4 times 2, so 8. Does that mean the lighter one goes down?",
    changedPrompt: "Yes. The lighter orange weight pulls the right side down because its 8 newton-metres beat the left’s 6. Now keep blue at 6 N, 1 m left of the pivot, and move the 4 N orange weight to 1.5 m right of it. Which side, if either, drops now, and why?",
    changedAnswer: "If I move it in, that’s 4 plus half of 4, so 6. Blue is still 6. Would they balance?",
  },
  delegated: true,
  plans: [{
    mode: "create", title: "The horizontal beam", help: "givens",
    description: "A triangular pivot supports a horizontal beam. Above the beam, measures show the distance from the pivot to each weight. Below, downward arrows show the weights. The shorter span and longer arrow are blue on the left. The longer span and shorter arrow are orange on the right.",
    operations: [
      mark("beam", "bar", [54, 150, 546, 150], "", "primary", ""),
      mark("pivot", "polygon", [230, 150, 195, 211, 265, 211], "Pivot", "primary", "", [230, 239], true),
      mark("leftDistance", "measure", [90, 98, 230, 98], "1 m", "blue", "left", [160, 67]),
      mark("rightDistance", "measure", [230, 98, 510, 98], "2 m", "orange", "right", [370, 67]),
      mark("leftWeight", "arrow", [90, 150, 90, 294], "6 N", "blue", "left", [90, 327]),
      mark("rightWeight", "arrow", [510, 150, 510, 246], "4 N", "orange", "right", [510, 279]),
    ],
  }],
  statuses: [200],
  expectedShapes: 6,
  checkPaper: checkBeam,
  checkAnswer(speech) {
    const { shapes, labels } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.find(s => s.id === "rightDistance").xy, [230, 98, 510, 98]);
    assert.ok(labels.some(label => label.lines.join(" ") === "2 m"));
  },
};
