import assert from "node:assert/strict";
import { examples } from "../../../packages/backend/test/canvas-examples.mjs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

// The simulated models agree at both endpoints. At the midpoint linear
// loss has fallen halfway, while exponential loss has fallen four fifths.
async function traces(path, selection) {
  // The phone's picker and question push the plot below the midpoint
  // of the screen. Keep the whole trace, excluding the call controls.
  const image = await loadImage(path);
  const { width, height } = image;
  const context = createCanvas(width, height).getContext("2d");
  context.drawImage(image, 0, 0);
  // The compact menu uses the same teal as the second curve. On the
  // phone this fixture's plot is below the menu and the repeated prompt.
  const top = height / width > 2 ? 0.48 : 0.145;
  const pixels = context.getImageData(0, Math.round(height * top), width, Math.round(height * (0.865 - top))).data;
  const linear = [], decay = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const trace = r > 215 && g > 95 && g < 190 && b < 80 ? linear :
      r < 75 && b > 185 && g > 140 && Math.abs(b-g) < 45 ? decay : null;
    if (trace) trace.push([(i / 4) % width, Math.floor(i / (4 * width))]);
  }
  function midpoint(points, expected) {
    if (!expected) {
      assert.ok(points.length < 0.0001 * width * height, "Hidden curve still visible in " + path);
      return null;
    }
    assert.ok(points.length > 0.0002 * width * height, "Missing curve in " + path);
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const left = Math.min(...xs), top = Math.min(...ys);
    const w = Math.max(...xs) - left, h = Math.max(...ys) - top;
    assert.ok(w > width * 0.28 && h > height * 0.08, "Plot occupies too little space in " + path);
    const middle = points.filter(([x]) => Math.abs((x-left)/w - 0.5) < 0.02);
    const drop = middle.reduce((s,[,y]) => s + (y-top)/h, 0) / middle.length;
    assert.ok(Math.abs(drop - expected) < 0.08, `Unexpected midpoint ${drop} in ${path}`);
    return drop;
  }
  return { linear: midpoint(linear, selection !== 1 && 0.5), decay: midpoint(decay, selection !== 0 && 0.8) };
}

export default {
  topic: {
    title: "Comparing forgetting curves",
    quote: "A constant fraction and a constant amount can produce different patterns of forgetting.",
    meaning: "Compare how rapidly recall falls at the beginning of each model.",
    prompt: "These models begin and end at the same levels of recall. How could we tell them apart?",
    request: "Can you draw an interactive forgetting curve so I can switch between the models?",
    followUp: "How do they compare halfway through?",
    answer: "The constant fraction curve has already lost much more recall halfway through.",
  },
  plans: [{ ...examples[3], mode: "create", help: "example" }],
  statuses: [200], expectedShapes: 12,
  checkPaper: path => traces(path, 0),
  async checkInk({ screen, capture, live, until, changeControl }) {
    const changes = [];
    for (const [index, model] of [[1, "Constant fraction"], [2, "Both"]]) {
      const start = live.events.length;
      assert.deepEqual(await changeControl({ id: "pattern", index }), [index]);
      await until("Live received " + model, () => live.events.slice(start).some(event =>
        (event.content ?? event.instructions ?? "").includes("Model: " + model)));
      const file = screen.slice(0, -4) + "-model-" + index + ".png";
      // The state update reaches Live separately from the next rendered frame.
      let error;
      const observed = await until("render " + model, async () => {
        await capture(file);
        try { return await traces(file, index); }
        catch (failure) {
          if (!(failure instanceof assert.AssertionError)) throw failure;
          error = failure;
        }
      }, 4000).catch(failure => { throw error ?? failure; });
      changes.push({ model, ...observed });
    }
    return changes;
  },
  checkAnswer(speech) {
    assert.deepEqual(speech.illustration.work.canvas, [2], "Answer should refer to both visible curves");
  },
};
