import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

export function mark(id, kind, xy, label, ink, group, at = [], fill = false) {
  const operation = put(id, kind, xy, label, ink);
  Object.assign(operation.object, { group, at, fill });
  return operation;
}

export async function checkBeam(path, visible) {
  const { pixels } = await paperPixels(path);
  let blue = 0, orange = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    if (r < 75 && b > 185 && b - g > 45) blue++;
    if (r > 200 && g > 70 && g < 180 && b < 70) orange++;
  }
  assert.ok(visible ? blue > 500 && orange > 500 : blue < 60 && orange < 60,
    `Expected beam visibility ${visible} in ${path}, saw ${blue} blue and ${orange} orange pixels`);
  return { blue, orange };
}

// prism-01 T3–5. Imagining a shorter arm still needs the original beam for comparison.
export default {
  topic: {
    title: "Turning effects",
    quote: "A turning effect depends on force and the perpendicular distance from the pivot to the line of action. Opposing effects can balance.",
    meaning: "Compare opposing turning effects using both the force and its lever arm.",
    prompt: "Hi! Today you'll learn to predict which way a seesaw will tip. The point it turns around is called the pivot. A horizontal beam has a pivot. A 6 N weight hangs 1 m to its left and a 4 N weight hangs 2 m to its right. Which side, if any, starts to drop?",
    request: "I'd guess the left drops because 6 N is heavier. But I'm trying to picture it. The 6 is close to the pivot and the 4 is farther out on the right, right?",
    delegation: "Yes, you've placed them correctly. Let’s sketch the horizontal beam with the pivot, the 6 N weight 1 m to its left and the 4 N weight 2 m to its right.",
    followUp: "The blue weight does pull harder. Now look at the orange 2 m span. Imagine sliding that same 4 N weight inward until it hangs just 1 m from the pivot. Would it be easier or harder for it to tip the beam, and why?",
    answer: "The 4 N still pulls just as hard, but it would be harder to tip the beam from closer in.",
  },
  delegated: true,
  plans: [{
    mode: "create", title: "Weights on a horizontal beam", help: "givens",
    description: "A horizontal beam rests on a triangular pivot. The blue 6 N weight hangs 1 m to the left of the pivot. The orange 4 N weight hangs 2 m to the right. The distances shown above the beam are in proportion.",
    operations: [
      mark("beam", "bar", [54, 172, 546, 172], "", "primary", ""),
      mark("pivot", "polygon", [230, 172, 194, 228, 266, 228], "Pivot", "teal", "", [230, 259], true),
      mark("leftSpan", "measure", [90, 111, 230, 111], "1 m", "blue", "left", [160, 74]),
      mark("rightSpan", "measure", [230, 111, 510, 111], "2 m", "orange", "right", [370, 74]),
      mark("leftCord", "line", [90, 172, 90, 252], "", "blue", "left"),
      mark("leftWeight", "box", [40, 252, 140, 328], "6 N", "blue", "left", [90, 290], true),
      mark("rightCord", "line", [510, 172, 510, 252], "", "orange", "right"),
      mark("rightWeight", "box", [460, 252, 560, 328], "4 N", "orange", "right", [510, 290], true),
    ],
  }],
  statuses: [200],
  expectedSaved: ["shown"],
  expectedShapes: 8,
  checkPaper: checkBeam,
  checkAnswer(speech) {
    const { shapes, labels } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.find(s => s.id === "rightSpan").xy, [230, 111, 510, 111]);
    assert.ok(labels.some(label => label.lines.join(" ") === "2 m"));
  },
};
