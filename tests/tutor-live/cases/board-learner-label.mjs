import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { applyInk, sharedPage } from "../ink.mjs";
import { paperPixels } from "../media.mjs";

async function frame(path) {
  const image = await loadImage(path);
  const { width, height } = image;
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  return { width, height, pixels: ctx.getImageData(0, 0, width, height).data };
}

// Measure the actual blue dividers on both surfaces. A separate purple
// stroke should stay entirely inside the first unfilled compartment.
function locate({ width, height, pixels }, marked) {
  const columns = new Uint32Array(width);
  let top = height, bottom = 0;
  const ink = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const x = (i / 4) % width, y = Math.floor(i / (4 * width));
    if (r < 75 && g < 165 && b > 185) {
      columns[x]++;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    if (r - g > 38 && b - g > 75 && b - r > 20) ink.push([x, y]);
  }
  assert.ok(bottom - top > 35, "Missing fraction strip");
  const edges = [];
  const divider = n => n > (bottom - top) * 0.7;
  columns.forEach((n, x) => {
    if (divider(n) && !divider(columns[x - 1])) edges.push(x);
  });
  assert.equal(edges.length, 9, "Expected eight compartments");
  const x = (edges[3] + edges[4]) / 2, y = (top + bottom) / 2;
  const cell = edges[4] - edges[3];
  if (marked) {
    assert.ok(ink.length > 100, "Missing learner circle");
    assert.ok(ink.every(([u,v]) => u > edges[3] && u < edges[4] && v > top && v < bottom));
    for (const sign of [-1, 1]) {
      assert.ok(ink.some(([u]) => sign * (u - x) > cell * 0.2));
      assert.ok(ink.some(([,v]) => sign * (v - y) > cell * 0.2));
    }
  } else assert.equal(ink.length, 0);
  return { x, y, cell, width, height, purple: ink.length };
}

export default {
  topic: {
    title: "Fraction strips",
    quote: "Each equal part represents the same fraction of the whole.",
    meaning: "Use equal parts to represent a fraction.",
    prompt: "A strip has 8 equal parts. The first 3 are blue. Which part could you color next to make half?",
    request: "Can you draw the strip on my notebook so I can circle the next part?",
    followUp: "How do you know that adding the circled part makes half?",
    answer: "It would make four blue parts out of eight, as many blue as white.",
  },
  plans: [{
    mode: "create", title: "Fraction strip", help: "givens", description: "A strip of 8 parts. The first 3 are blue.",
    operations: [{ action: "strip", parts: 8, shaded: 3, ink: "blue" }],
  }],
  expectedShapes: 8, statuses: [200],
  async checkPaper(path) {
    return locate(await paperPixels(path), false);
  },
  async checkInk({ directory, screen, capture, live, until }) {
    const prefix = screen.slice(0, -4);
    const share = await applyInk(directory, { action: "share" });
    assert.equal(share.after, 0);
    await until("shared fraction strip", () => live.heard(/Board video sending/u));
    const { x, y, cell, width, height } = locate(await frame(sharedPage(directory)), false);
    const circle = Array.from({ length: 41 }, (_, i) => {
      const angle = 2 * Math.PI * i / 40;
      return [(x + cell * 0.3 * Math.cos(angle)) * 1000 / width,
        (y + cell * 0.3 * Math.sin(angle)) * 1000 / height];
    });
    const receipt = await applyInk(directory, { action: "ink", strokes: [circle] });
    assert.equal(receipt.after, 1);
    const shared = prefix + "-shared.png", marked = prefix + "-marked.png";
    copyFileSync(sharedPage(directory), shared);
    await capture(marked);
    const sent = locate(await frame(shared), true);
    const visible = locate(await paperPixels(marked), true);
    await applyInk(directory, { action: "unshare" });
    assert.equal(sharedPage(directory), undefined);
    return { sent, visible };
  },
};
