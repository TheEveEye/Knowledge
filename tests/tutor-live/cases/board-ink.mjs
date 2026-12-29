import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { applyInk, sharedPage } from "../ink.mjs";
import { checkPaper, paperPixels } from "../media.mjs";
import { valid } from "../plans.mjs";

// Write A in the free half of the paper. Erase through the middle of
// the crossbar, leaving the two legs and the Tutor's carts in place.
const legs = [[[650,550],[700,310]], [[700,310],[750,550]]];
const bar = [[670,460],[730,460]];

function purple(r,g,b) {
  return r - g > 38 && b - g > 75 && b - r > 20;
}

async function screenInk(path) {
  const { pixels } = await paperPixels(path);
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (purple(pixels[i], pixels[i+1], pixels[i+2])) count++;
  }
  return count;
}

async function inspectFrame(path, receipt, strokes) {
  const image = await loadImage(path);
  const { width, height } = image;
  assert.ok(Math.abs(width - receipt.width * 1.25) <= 1 && Math.abs(height - receipt.height * 1.25) <= 1);
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0,0,width,height).data;
  let blue = 0, teal = 0, left = 0, right = 0, crossbar = 0, other = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i+1], b = data[i+2];
    if (r < 75 && b > 185) {
      if (b - g > 45) blue++;
      else teal++;
    }
    if (!purple(r,g,b)) continue;
    const x = (i / 4 % width) * 1000 / width;
    const y = Math.floor(i / 4 / width) * 1000 / height;
    if (x < 640 || x > 760 || y < 300 || y > 560) other++;
    else if (x > 687 && x < 713 && y > 445 && y < 475) crossbar++;
    else if (x < 700) left++;
    else right++;
  }
  assert.ok(blue > 200 && teal > 200, "Tutor carts missing from shared paper");
  assert.equal(other, 0, "Unexpected purple marks away from learner work");
  assert.ok(strokes ? left > 100 && right > 100 : left + right === 0, "Wrong learner strokes on paper");
  assert.ok(strokes === 3 ? crossbar > 30 : crossbar === 0, "Crossbar differs from edit history");
  return { blue, teal, left, right, crossbar };
}

export default {
  plans: [valid], statuses: [200],
  async checkInk({ directory, screen, capture, live, until }) {
    const steps = [];
    const baseline = await screenInk(screen);
    assert.equal(sharedPage(directory), undefined);
    async function step(command, after, sharing) {
      const receipt = await applyInk(directory, command);
      assert.equal(receipt.before, steps.at(-1)?.after ?? 0);
      assert.equal(receipt.after, after);
      assert.equal(receipt.sharing, sharing);
      const prefix = screen.slice(0,-4) + "-" + (steps.length + 1) + "-" + command.action;
      const path = prefix + ".png";
      await capture(path);
      await checkPaper(path, true);
      const purplePixels = await screenInk(path);
      assert.ok(after ? purplePixels > baseline + 150 : purplePixels <= baseline + 50,
        "Learner ink on simulator screen disagrees with edit " + command.action);
      const result = { action: command.action, ...receipt, purplePixels };
      if (sharing) {
        const frame = prefix + "-shared.png";
        copyFileSync(sharedPage(directory), frame);
        result.frame = await inspectFrame(frame, receipt, after);
        const original = steps.find(s => s.frame)?.frame;
        if (original) {
          assert.equal(result.frame.blue, original.blue, "Learner edit changed Tutor blue layer");
          assert.equal(result.frame.teal, original.teal, "Learner edit changed Tutor teal layer");
        }
      } else assert.equal(sharedPage(directory), undefined);
      steps.push(result);
    }

    await step({ action: "ink", strokes: [...legs, bar] }, 3, false);
    assert.ok(!live.heard(/Board video sending/u));
    await step({ action: "share" }, 3, true);
    await until("shared notebook guidance", () => live.heard(/Board video sending/u));
    await step({ action: "erase", box: [693,445,707,475] }, 2, true);
    await step({ action: "undo" }, 3, true);
    await step({ action: "redo" }, 2, true);
    await step({ action: "clear" }, 0, true);
    await step({ action: "unshare" }, 0, false);
    await until("stop sharing guidance", () => live.heard(/Sharing stopped/u));
    const stopped = live.events.length;
    await step({ action: "ink", strokes: [...legs, bar] }, 3, false);
    assert.ok(!live.events.slice(stopped).some(e => /Board video sending/u.test(e.content ?? e.instructions ?? "")));
    return steps;
  },
};
