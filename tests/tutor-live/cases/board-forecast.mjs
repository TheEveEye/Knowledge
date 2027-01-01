import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { examples } from "../../../packages/backend/test/canvas-examples.mjs";

// The forecast is a hollow orange mark. The two solid horizontal orange
// segments represent the intervals, and each should double in length.
export async function graph(path) {
  const image = await loadImage(path);
  const { width, height } = image;
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  let curve = 0, orange = 0, span = 0, run = 0, mint = 0, rows = 0, button = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    // The chart uses dark teal. A broad band of the app's brighter mint
    // checks the visible Reveal button independently of its live binding.
    if (r < 90 && g > 85 && g < 166 && b > 110 && g-r > 60 && Math.abs(b-g) < 40) curve++;
    if (r < 120 && g >= 166 && g-r > 65 && Math.abs(b-g) < 50) mint++;
    if ((i / 4 + 1) % width === 0) {
      rows = mint > width * 0.075 ? rows + 1 : 0;
      button = Math.max(button, rows);
      mint = 0;
    }
    if ((i / 4) % width === 0) run = 0;
    if (r > 140 && r-g > 45 && g-b > 60 && b < 85) {
      orange++;
      span = Math.max(span, ++run);
    } else run = 0;
  }
  assert.ok(span > width * 0.035 && curve > 150, "Missing forecast graph in " + path);
  return { curve, orange, span, button };
}

async function visibleForecast(path) {
  const result = await graph(path);
  assert.ok(result.button > 28, "Reveal observations button is offscreen or clipped on iPad in " + path);
  return result;
}

export default {
  topic: {
    title: "Predicting recall",
    quote: "A simulated forgetting curve shows recall over time.",
    meaning: "Compare declines over equal intervals.",
    prompt: "Imagine a group that just learned word pairs. How might recall change over the week?",
    request: "Can you draw an interactive prediction graph so I can estimate the missing observation and then reveal it?",
    followUp: "What did you notice about the early and late drops?",
    answer: "The early drop was much larger, even when I compared intervals of the same length.",
  },
  plans: [{ ...examples[2], mode: "create", help: "example" }],
  statuses: [200], expectedShapes: 0, checkPaper: visibleForecast,
  async checkInk({ screen, capture, live, until, changeControl }) {
    const initial = await graph(screen);
    const visible = "[0: 100, 1: 76, 5: 46]. Forecast at 6: ";
    async function change(id, index, expected, summary) {
      const start = live.events.length;
      assert.deepEqual(await changeControl({ id, index }), expected);
      await until("Live received " + id, () => live.events.slice(start).some(e =>
        (e.content ?? e.instructions ?? "").includes(summary)));
      const file = screen.slice(0, -4) + "-" + id.slice(1) + ".png";
      await capture(file);
      return graph(file);
    }
    const prediction = await change("$prediction", 10, [10,0,1], visible + "10.");
    const reveal = await change("$reveal", 1, [10,1,1], "6: 44]. Forecast at 6: 10. Change 0–1: -24. Change 5–6: -2.");
    const interval = await change("$interval", 2, [10,1,2], "Change 0–2: -36. Change 4–6: -6.");
    const reset = await change("$reset", 0, [-1,0,1], visible + "unset.");
    assert.ok(prediction.orange > initial.orange * 1.15, "Forecast mark missing");
    assert.ok(reveal.curve > prediction.curve * 1.3, "Missing revealed observations");
    assert.ok(Math.abs(interval.span / reveal.span - 2) < 0.18, "Interval bars should double");
    assert.ok(Math.abs(reset.orange / initial.orange - 1) < 0.1, "Forecast survived reset");
    assert.ok(Math.abs(reset.curve / initial.curve - 1) < 0.1, "Observations survived reset");
    return { initial, prediction, reveal, interval, reset };
  },
  checkAnswer(speech) {
    assert.deepEqual(speech.illustration.work.canvas, [-1, 0, 1], "Answers use the reset graph");
  },
};
