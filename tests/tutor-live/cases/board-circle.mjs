import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

const disk = put("disk", "ellipse", [345, 75, 545, 275], "", "teal");
disk.object.fill = true;

export default {
  topic: {
    title: "Circle measures",
    quote: "Circumference measures the length of a circular boundary. Area measures the surface inside it.",
    meaning: "Distinguish the units and geometric meanings of circumference and area.",
    prompt: "For a circle, C = 2πr and A = πr². Which formula measures the boundary?",
    request: "Can you draw a diagram comparing the formulas on my notebook?",
    followUp: "If you want ribbon to go around the edge, which formula would you use?",
    answer: "I would use the circumference formula because the ribbon follows the outline.",
  },
  plans: [{
    mode: "create", title: "Circle measures", help: "hint",
    description: "A circular outline on the left and a shaded disk on the right, each with its formula.",
    operations: [
      put("ring", "ellipse", [55, 75, 255, 275], "", "blue"),
      disk,
      put("circumference", "equation", [155, 320], "C = 2πr", "blue"),
      put("area", "equation", [445, 320], "A = πr²", "teal"),
    ],
  }],
  statuses: [200],
  expectedShapes: 2,
  async checkPaper(path) {
    const { pixels } = await paperPixels(path);
    // Both outlines alone would pass a simple stroke check. Also require
    // a large patch of translucent teal and no matching blue wash.
    let blue = 0, teal = 0, blueFill = 0, tealFill = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r < 75 && b > 185) {
        if (g < 165) blue++;
        else teal++;
      }
      if (r > 190 && b - r > 20) {
        if (b - g < 9) tealFill++;
        else blueFill++;
      }
    }
    assert.ok(blue > 500 && teal > 500 && tealFill > 15000 && blueFill < 3000,
      `Expected blue outline and teal disk, counted ${blueFill} blue and ${tealFill} teal fill pixels`);
    return { blue, teal, blueFill, tealFill };
  },
};
