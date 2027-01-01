import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";

// A compact chart goes through the full request, notebook and visibility
// receipt path. The second sample is a quarter of the way along the time axis.
export default {
  phone: true,
  topic: {
    title: "Cooling water",
    quote: "A graph places measurements according to the time between them.",
    meaning: "Use the slope of a graph to compare rates of cooling.",
    prompt: "At 0 min the water is 8 °C. At 2 min it is 4 °C. At 8 min it is 2 °C. When does it cool fastest?",
    request: "Can you draw a line chart in the notebook with time along the bottom?",
    followUp: "Where do you see the steepest drop?",
    answer: "It drops faster at the start because it falls further in less time.",
  },
  plans: [{
    mode: "create", title: "Cooling water", description: "", help: "givens",
    operations: [{ action: "chart", style: "line", xLabel: "Time", yLabel: "Temperature",
      data: [{ x: "0 min", y: "8 °C" }, { x: "2 min", y: "4 °C" }, { x: "8 min", y: "2 °C" }] }],
  }],
  expectedShapes: 6, statuses: [200],
  async checkPaper(path) {
    const { width, height, pixels } = await paperPixels(path);
    const line = [];
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 75 && pixels[i + 1] < 165 && pixels[i + 2] > 185) {
        line.push([(i / 4) % width, Math.floor(i / (4 * width))]);
      }
    }
    assert.ok(line.length > width * height * 0.0004, "Missing blue trace");
    const xs = line.map(([x]) => x), ys = line.map(([,y]) => y);
    const left = Math.min(...xs), top = Math.min(...ys);
    const w = Math.max(...xs) - left, h = Math.max(...ys) - top;
    assert.ok(w > width * 0.4 && h > height * 0.1);
    // The bend is at (1/4, 2/3). An evenly spaced chart gets this wrong.
    const near = (u, v) => line.filter(([x,y]) =>
      Math.abs((x-left)/w - u) < 0.04 && Math.abs((y-top)/h - v) < 0.07).length;
    assert.ok(near(0,0) && near(0.25,2/3) && near(1,1), "Incorrect projection of the readings");
    assert.equal(near(0.25,1/3), 0);
    return { tracePixels: line.length, w, h };
  },
};
