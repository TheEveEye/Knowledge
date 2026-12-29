import assert from "node:assert/strict";
import { motion } from "../fixture.mjs";
import { paperPixels } from "../media.mjs";
import { valid } from "../plans.mjs";

// Both phone fixtures place the blue box before the teal one. Check
// their positions too, so blue controls can't stand in for the figure.
export async function checkPaper(path, expected) {
  const { width, height, pixels } = await paperPixels(path);
  let blue = 0, teal = 0, blueX = 0, tealX = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] >= 75 || pixels[i + 2] <= 185) continue;
    const x = (i / 4) % width;
    if (pixels[i + 2] - pixels[i + 1] > 45) {
      blue++;
      blueX += x;
    } else {
      teal++;
      tealX += x;
    }
  }
  const area = width * height;
  if (expected) {
    assert.ok(blue > area * 0.0004 && teal > area * 0.0004,
      `Missing phone figure in ${path}, saw ${blue} blue and ${teal} teal pixels`);
    assert.ok(tealX / teal - blueX / blue > width * 0.2, "The blue box should be left of the teal box");
  } else {
    assert.ok(blue < area * 0.0001 && teal < area * 0.0001,
      `Unexpected figure in ${path}, saw ${blue} blue and ${teal} teal pixels`);
  }
  return { blue, teal };
}

const fragments = ["Can you draw the two carts", " with arrows", " on my screen?"];
export default {
  phone: true,
  topic: { ...motion, request: fragments.join("") },
  fragments,
  plans: [valid],
  statuses: [200],
  expectedShapes: 5,
  checkPaper,
};
