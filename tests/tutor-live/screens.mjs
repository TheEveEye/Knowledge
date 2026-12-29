import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";

// A review cue for the two portrait simulators. Ignore chrome, captions
// and monochrome paper dots. Losing color does not prove a blank page.
// A deliberate task switch can remove work, and black ink needs inspection.
async function color(root,frame,pen = false) {
  const shot = await loadImage(readFileSync(join(root,frame)));
  const {width,height} = shot;
  const [top,bottom] = height / width > 1.8 ? [.41,.84] : [.14,.75];
  const canvas = createCanvas(width,height);
  const c = canvas.getContext("2d");
  c.drawImage(shot,0,0);
  const pixels = c.getImageData(0,Math.floor(top*height),width,Math.floor((bottom-top)*height)).data;
  let count = 0;
  for (let i=0;i<pixels.length;i+=4) {
    const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
    if (pixels[i+3] < 180) continue;
    if (pen ? r-g > 38 && b-g > 75 && b-r > 20 : Math.max(r,g,b) - Math.min(r,g,b) > 60) count++;
  }
  return count;
}

// A replay can match the drawing receipt while one tile disappears.
// Compare the actual frames supplied to the learner. Changes in scale,
// scrolling, or purple diagrams can also cause this cue. Never grade it.
export async function inkLoss(root, turns) {
  const losses = [];
  let paper, previous;
  for (const t of turns) {
    const version = t.paper?.version;
    if (version == null || version !== paper || ["erase","undo","redo","clear"].includes(t.action)) {
      paper = previous = undefined;
    }
    if (t.ink && version != null) paper = t.ink.after ? version : undefined;
    if (paper == null || !t.frame) continue;
    const count = await color(root,t.frame,true);
    if (previous?.count >= 60 && count < previous.count * .65) {
      losses.push({reference:previous.turn,observed:t.index,before:previous.count,after:count});
    }
    previous = { turn:t.index, count };
  }
  return losses;
}

// Check the display the learner can actually respond to. Ignore changes
// after a learner reply or another confirmed display. Never infer a score.
export async function colorLoss(root,turns) {
  const losses = [];
  let active;
  for (const turn of turns) {
    if (turn.role === "learner") active = undefined;
    if (turn.delivery === "confirmed") active = turn;
    else if (active && turn.frame) {
      const before = await color(root,active.frame);
      const after = await color(root,turn.frame);
      if (before >= 200 && after < before * .05) {
        losses.push({ confirmed:active.index, observed:turn.index, before, after });
        active = undefined;
      }
    }
  }
  return losses;
}
