import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";

export default {
  topic: {
    title: "Writing with verbs",
    quote: "A single verb can suggest the mood of a passage.",
    meaning: "Relate the choice of a verb to the tone.",
    prompt: "Read these sentences. The rain whispered. The rain hammered. How does the mood change?",
    request: "Can you draw both lines side by side and underline the verbs on the notebook?",
    followUp: "What do the different verbs suggest about the rain?",
    answer: "Whispered sounds gentle and hammered makes it sound violent.",
  },
  plans: [{
    mode: "create", title: "The rain", description: "", help: "hint",
    operations: [{ action: "annotate", excerpts: [
      { text: "The rain whispered", focus: "whispered" },
      { text: "The rain hammered", focus: "hammered" },
    ] }],
  }],
  expectedShapes: 0, statuses: [200],
  checkDisplay(live) {
    assert.ok(live.heard(/underline quote0_1/u) && live.heard(/underline quote1_1/u));
  },
  async checkPaper(path) {
    const { width, pixels } = await paperPixels(path);
    const marks = [];
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 215 && pixels[i+1] > 95 && pixels[i+1] < 190 && pixels[i+2] < 80) {
        const x = (i / 4) % width;
        marks.push([x, Math.floor(i / (4 * width))]);
      }
    }
    // The tablet positions the sheet near the leading edge of the notebook.
    const xs = marks.map(([x]) => x);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    const left = [], right = [];
    for (const [x,y] of marks) {
      assert.ok(Math.abs(x - mid) > width * 0.035);
      (x < mid ? left : right).push(y);
    }
    for (const mark of [left, right]) {
      assert.ok(mark.length > 200 && Math.max(...mark) - Math.min(...mark) < width * 0.02);
    }
    assert.ok(Math.abs(Math.min(...left) - Math.min(...right)) < 3, "The underlines should align");
    return { left: left.length, right: right.length };
  },
};
