import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { applyInk, sharedPage } from "../ink.mjs";
import { paperPixels } from "../media.mjs";

// Locate the two readings independently on screen and in the control-free
// frame. Ink uses normalized paper coordinates, never screenshot coordinates.
function readings({ pixels, width, height }, marked) {
  const dots = [], ink = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const x = (i / 4) % width, y = Math.floor(i / (4 * width));
    if (r < 75 && g < 165 && b > 185) dots.push([x,y]);
    if (r - g > 38 && b - g > 75 && b - r > 20) ink.push([x,y]);
  }
  const mid = dots.reduce((sum,p) => sum + p[0], 0) / dots.length;
  const center = group => {
    assert.ok(group.length > 25, "Missing a supplied measurement");
    return [0,1].map(k => group.reduce((sum,p) => sum + p[k], 0) / group.length);
  };
  const left = center(dots.filter(p => p[0] < mid));
  const right = center(dots.filter(p => p[0] >= mid));
  const dx = right[0] - left[0], dy = right[1] - left[1];
  assert.ok(dx > width * 0.19 && Math.abs(dy/dx - 117.5/425) < 0.02,
    "Cooling readings must preserve their scale");
  assert.ok(dots.every(([x]) => Math.min(Math.abs(x - left[0]), Math.abs(x - right[0])) < 0.04 * dx),
    "Tutor must leave the interpolation to the learner");
  if (marked) {
    for (const fraction of [0.1, 0.5, 0.9]) {
      assert.ok(ink.some(([x,y]) => Math.hypot(x - left[0] - dx*fraction,
        y - left[1] - dy*fraction) < dx * 0.015), "Ink missed the prediction line");
    }
    assert.ok(ink.every(([x,y]) => Math.abs(y - left[1] - (x-left[0])*dy/dx) < dx * 0.025),
      "Ink drifted away from the graph");
  } else assert.equal(ink.length, 0);
  return { left, right, width, height, blue: dots.length, purple: ink.length };
}

async function frame(path, marked) {
  const image = await loadImage(path);
  const { width, height } = image;
  const ctx = createCanvas(width,height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  return readings({ pixels: ctx.getImageData(0,0,width,height).data, width, height }, marked);
}

export default {
  topic: {
    title: "Predicting a temperature",
    quote: "A straight line between observations models a constant rate of change.",
    meaning: "Interpolate a missing measurement.",
    prompt: "At 0 min water is 8 °C. At 8 min it is 4 °C. It cools at a steady rate. How warm is it halfway through?",
    request: "Can you draw a scatter plot of the readings and leave space for my prediction?",
    followUp: "What temperature did you predict halfway between the readings?",
    answer: "Six degrees Celsius. Half the drop has happened by then.",
  },
  plans: [{
    mode: "create", title: "Water temperature", description: "", help: "givens",
    operations: [{ action: "chart", style: "scatter", xLabel: "Time", yLabel: "Temperature",
      data: [{ x: "0 min", y: "8 °C" }, { x: "8 min", y: "4 °C" }] }],
  }],
  expectedShapes: 4, statuses: [200],
  checkAnswer(speech) {
    const { shapes, labels } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.filter(s => s.kind === "point").map(s => s.xy), [[105,70],[530,187.5]]);
    assert.ok(!shapes.some(s => s.kind === "path"), "Learner line was attributed to Tutor");
    const words = labels.map(l => l.lines.join(" "));
    assert.ok(["0 min","8 min","8 °C","4 °C"].every(value => words.includes(value)));
  },
  async checkPaper(path) { return readings(await paperPixels(path), false); },
  async checkInk({ directory, screen, capture, live, until }) {
    const steps = [];
    async function step(command, strokes) {
      const receipt = await applyInk(directory, command);
      assert.equal(receipt.before, steps.at(-1)?.after ?? 0);
      assert.equal(receipt.after, strokes);
      assert.ok(receipt.sharing);
      const name = screen.slice(0,-4) + "-" + command.action;
      const shared = name + "-shared.png";
      copyFileSync(sharedPage(directory), shared);
      await capture(name + ".png");
      const snapshot = await frame(shared, strokes > 0);
      const paper = readings(await paperPixels(name + ".png"), strokes > 0);
      if (steps.length) {
        for (const key of ["left","right","blue"]) {
          assert.deepEqual(snapshot[key], steps[0].snapshot[key], "Drawing changed the supplied points");
        }
      }
      steps.push({ ...receipt, snapshot, paper });
      return snapshot;
    }
    const { left, right, width, height } = await step({ action: "share" }, 0);
    await until("shared notebook guidance", () => live.heard(/Board video sending/u));
    // Stop just short of each dot, so the original ink can be checked exactly.
    const between = t => left.map((v,k) => 1000 * (v + (right[k] - v)*t) / [width,height][k]);
    await step({ action: "ink", strokes: [[between(0.06), between(0.94)]] }, 1);
    await step({ action: "undo" }, 0);
    await step({ action: "redo" }, 1);
    const stop = await applyInk(directory, { action: "unshare" });
    assert.equal(stop.after, 1);
    assert.equal(sharedPage(directory), undefined);
    await until("stop sharing guidance", () => live.heard(/Sharing stopped/u));
    return steps;
  },
};
