import { randomUUID } from "node:crypto";
import { existsSync, linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const coordinate = z.number().min(0).max(1000);
const point = z.tuple([coordinate, coordinate]);
const stroke = z.array(point).min(2).max(128).refine(points =>
  points.some(([x, y]) => x !== points[0][0] || y !== points[0][1]));
const words = z.string().trim().min(1).max(1700).optional();
export const inkAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("ink"), words, strokes: z.array(stroke).min(1).max(32) }),
  z.strictObject({ action: z.literal("erase"), words,
    box: z.tuple([coordinate, coordinate, coordinate, coordinate]).refine(([l,t,r,b]) => l < r && t < b) }),
  ...["undo", "redo", "clear", "share", "unshare"].map(action => z.strictObject({ action: z.literal(action), words })),
]);

export const inkFormat = 'On iPad when paper is visible you may handwrite {"action":"ink","strokes":[[[100,200],[130,230],[180,140]]]} (1–32 paths of 2–128 [x,y] points, both axes 0–1000 across the dotted paper only, top left origin). Use your own strokes for numbers, symbols, diagrams or annotations. {"action":"erase","box":[left,top,right,bottom]} removes whole learner strokes crossing a rectangle. Other actions are undo or redo one edit, clear all learner ink, share the current page with Tutor, or unshare. Ink is private until shared. Optional words may accompany any of these actions. Omit words to work silently.';

export function sharedPage(directory) {
  const path = join(directory, "shared-page.png");
  return existsSync(path) ? path : undefined;
}

export const receipt = z.strictObject({
  id: z.uuid(), before: z.int().nonnegative(), after: z.int().nonnegative(),
  width: z.number().positive(), height: z.number().positive(), sharing: z.boolean(),
});

export async function applyInk(directory, action) {
  const { words: _, ...command } = inkAction.parse(action);
  const id = randomUUID();
  const request = join(directory, "ink.json");
  const reply = join(directory, id + ".json");
  const temp = request + "." + id;
  writeFileSync(temp, JSON.stringify({ ...command, id }), { flag: "wx", mode: 0o600 });
  try { linkSync(temp, request); } finally { rmSync(temp); }
  try {
    for (let i = 0; i < 160; i++) {
      await delay(50);
      if (!existsSync(reply)) continue;
      const result = JSON.parse(readFileSync(reply, "utf8"));
      if (result.id !== id || result.error) throw new Error("Notebook rejected " + command.action);
      const value = receipt.parse(result);
      if (value.sharing !== Boolean(sharedPage(directory))) throw new Error("Notebook frame and sharing disagree");
      return value;
    }
    throw new Error("No notebook receipt for " + command.action);
  } finally {
    rmSync(reply, { force: true });
    if (existsSync(request) && JSON.parse(readFileSync(request, "utf8")).id === id) rmSync(request, { force: true });
  }
}
