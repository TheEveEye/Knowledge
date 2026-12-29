import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";

export default {
  topic: {
    title: "Igneous rocks",
    quote: "A slower cooling rate leaves more time for large crystals to grow.",
    meaning: "Infer relative cooling rates from crystal size.",
    prompt: "Granite has large crystals and basalt has small crystals. Which rock cooled faster?",
    request: "Can you draw a comparison table on my notebook?",
    followUp: "Which cooling rate would you put in the circled cell for basalt?",
    answer: "I would put fast cooling, because the crystals stayed small.",
  },
  plans: [{
    mode: "create", title: "Cooling rates", help: "givens",
    description: "Granite and basalt with crystal sizes and a blank cooling column. The basalt prediction is circled.",
    operations: [
      { action: "grid", id: "rocks", rows: [
        ["Rock", "Crystal size", "Cooling rate"], ["Granite", "Large", ""], ["Basalt", "Small", ""],
      ] },
      { action: "circle", id: "rocks.2.2" },
    ],
  }],
  statuses: [200],
  expectedShapes: 9,
  checkDisplay(live) {
    assert.ok(live.heard(/rocks row 2, column 1 Basalt/));
    assert.ok(live.heard(/circle rocks row 2, column 3/), "Live must get the same prediction cell the learner sees");
  },
  async checkPaper(path) {
    const { width, height, pixels } = await paperPixels(path);
    // Locate the grid by its ink. Verify the learner's cell, even when
    // blank, remains the target after conversion to screen coordinates.
    let left = width, top = height, right = 0, bottom = 0, blue = 0, orange = 0, xSum = 0, ySum = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const x = (i / 4) % width, y = Math.floor(i / (4 * width));
      if (r < 75 && g < 165 && b > 185) {
        blue++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      if (r > 215 && g > 95 && g < 190 && b < 80) {
        orange++;
        xSum += x;
        ySum += y;
      }
    }
    assert.ok(blue > 2000 && orange > 500, `Missing grid or pointer, saw ${blue} blue and ${orange} orange pixels`);
    const column = (xSum / orange - left) * 3 / (right - left);
    const row = (ySum / orange - top) * 3 / (bottom - top);
    assert.ok(Math.abs(column - 2.5) < 0.1 && Math.abs(row - 2.5) < 0.1, "Circle should surround the basalt prediction");
    return { blue, orange, column, row };
  },
};
