import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { circuit, meter } from "./units-rejected.mjs";

export default {
  topic: circuit,
  plans: [meter("3 A"), meter("3 mA")],
  statuses: [200],
  expectedShapes: 1,
  async checkPaper(path) {
    // SwiftUI raises the contrast of small glyphs. Detect the dark teal
    // reading inside the blue frame separately from the line itself.
    const { pixels } = await paperPixels(path);
    let frame = 0, ink = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
      if (r < 75 && b - g > 55) frame++;
      if (g - r > 55 && Math.abs(b - g) < 20) ink++;
    }
    assert.ok(frame > 500 && ink > 160, "The reading must be visible inside its frame");
    return { frame, ink };
  },
  checkDisplay(live) {
    assert.ok(live.heard(/3 mA\b/));
    assert.ok(!live.heard(/3\s*A\b/), "The rejected proposal reached the Tutor");
  },
  checkAnswer(speech) {
    const { labels } = speech.illustration.board.sketch.scene;
    assert.deepEqual(labels.map(l => l.lines.join(" ")), ["3 mA"]);
    assert.doesNotMatch(JSON.stringify(speech), /3\s*A\b/);
  },
};
