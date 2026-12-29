import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

// A Tutor-initiated drawing uses the full width of the phone's figure.
// Measure the rendered arrows, including the tip on the page boundary.
export default {
  phone: true,
  delegated: true,
  topic: {
    title: "Comparing average speeds",
    quote: "Over equal time intervals, the runner covering more distance has the higher average speed.",
    meaning: "Compare average speeds using relative distances and a common time.",
    prompt: "Two runners start together. A goes twice as far as B before the whistle. Who has the higher average speed?",
    request: "Can you draw the distances for me?",
    followUp: "How do the two arrows compare?",
    answer: "A's arrow is twice as long. A runs twice as fast on average.",
  },
  plans: [{
    mode: "create", title: "Distances before the whistle", help: "givens",
    description: "The blue arrow for A covers twice the distance of the teal arrow for B.",
    operations: [
      put("a", "arrow", [0, 100, 600, 100], "A", "blue"),
      put("b", "arrow", [0, 240, 300, 240], "B", "teal"),
    ],
  }],
  statuses: [200],
  expectedShapes: 2,
  async checkPaper(path) {
    const { width, pixels } = await paperPixels(path);
    // An antialiased blue edge can have a green component over 165.
    // The difference between blue and green still distinguishes the inks.
    const blue = { left: width, right: -1 }, teal = { left: width, right: -1 };
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] >= 75 || pixels[i + 2] <= 185) continue;
      const x = (i / 4) % width;
      const arrow = pixels[i + 2] - pixels[i + 1] > 45 ? blue : teal;
      arrow.left = Math.min(arrow.left, x);
      arrow.right = Math.max(arrow.right, x);
    }
    const a = blue.right - blue.left, b = teal.right - teal.left;
    assert.ok(a > 0.8 * width && blue.right < width - 1, "The longer arrow should fit across the page");
    assert.ok(Math.abs(blue.left - teal.left) < width * 0.01, "Both runners should start together");
    assert.ok(Math.abs(a / b - 2) < 0.03, `Expected a 2:1 distance comparison, saw ${a} and ${b} pixels`);
    return { blueWidth: a, tealWidth: b };
  },
};
