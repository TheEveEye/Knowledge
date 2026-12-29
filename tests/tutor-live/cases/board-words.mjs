import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

export default {
  topic: {
    title: "French negation",
    quote: "In formal French, ne and pas generally bracket a finite verb. Before a vowel ne contracts to n’.",
    meaning: "Identify the verb in a negative sentence with an elided particle.",
    prompt: "Compare the French phrases J’aime le thé and Je n’aime pas le thé. Which words negate the verb?",
    request: "Can you draw a diagram of the phrases in different colors on my notebook?",
    followUp: "In the second line, which verb sits between the negative markers?",
    answer: "The verb is aime. The markers go on either side.",
  },
  plans: [{
    mode: "create", title: "French phrases", help: "givens",
    description: "J’aime le thé in blue above Je n’aime pas le thé in teal.",
    operations: [
      put("affirmative", "text", [300, 120], "J’aime le thé", "blue"),
      put("negative", "text", [300, 240], "Je n’aime pas le thé", "teal"),
    ],
  }],
  statuses: [200],
  expectedShapes: 0,
  checkDisplay(live) {
    assert.ok(live.heard(/affirmative blue text \(300,120\) J’aime le thé/));
    assert.ok(live.heard(/negative teal text \(300,240\) Je n’aime pas le thé/));
  },
  // There are no colored strokes to hide missing or monochrome text.
  async checkPaper(path) {
    const { pixels, width } = await paperPixels(path);
    let blue = 0, teal = 0, lastBlue = -1, firstTeal = Infinity;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (b - r < 65) continue;
      if (b - g > 40) {
        blue++;
        lastBlue = Math.floor(i / (4 * width));
      } else if (g - r > 50) {
        teal++;
        firstTeal = Math.min(firstTeal, Math.floor(i / (4 * width)));
      }
    }
    assert.ok(blue > 250 && teal > 250 && lastBlue < firstTeal,
      `Expected blue text above teal text, saw ${blue} blue and ${teal} teal pixels`);
    return { blue, teal };
  },
};
