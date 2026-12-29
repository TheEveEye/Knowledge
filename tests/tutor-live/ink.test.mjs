import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyInk, inkAction, sharedPage } from "./ink.mjs";

const mark = { action: "ink", strokes: [[[0,0],[1000,1000]], [[0,1000],[1000,0]]] };

test("paper commands bound path size, coordinates, edit regions and speech", () => {
  for (const valid of [mark, { ...mark, words: "here" }, { action: "erase", box: [400,400,600,600] },
    ...["undo","redo","clear","share","unshare"].map(action => ({ action }))]) {
    assert.deepEqual(inkAction.parse(valid), valid);
  }
  for (const invalid of [{ ...mark, words: " " }, { ...mark, page: "previous" }, { action: "share", includeNew: true },
    { action: "erase", box: [600,200,400,500] }, { action: "erase", box: [10,10,20,10] },
    ...[[], [[[1,2]]], [[[0,0],[0,0]]], [[[-1,0],[0,1]]], [[[0,0],[0,1001]]],
      Array(33).fill(mark.strokes[0]), [Array(129).fill([1,1])]].map(strokes => ({ action: "ink", strokes }))]) {
    assert.equal(inkAction.safeParse(invalid).success, false);
  }
});

test("one request per simulator, no speech replay, confirmed sharing only", async t => {
  const dir = mkdtempSync(join(tmpdir(), "tutor-ink-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const request = join(dir, "ink.json");
  function answer(result) {
    const { id, ...command } = JSON.parse(readFileSync(request));
    rmSync(request);
    writeFileSync(join(dir, id + ".json"), JSON.stringify({ id, ...result }));
    return command;
  }
  const pending = applyInk(dir, { ...mark, words: "spoken separately" });
  await assert.rejects(applyInk(dir, { action: "clear" }), { code: "EEXIST" });
  const state = { width: 1280, height: 568, before: 0, after: 2, sharing: false };
  assert.deepEqual(answer(state), mark);
  assert.equal((await pending).after, 2);
  assert.equal(sharedPage(dir), undefined);
  const share = applyInk(dir, { action: "share" });
  answer({ ...state, before: 2, sharing: true });
  await assert.rejects(share, /sharing disagree/u);
  const failed = applyInk(dir, { action: "undo" });
  answer({ error: true });
  await assert.rejects(failed, /rejected undo/u);
  assert.deepEqual(readdirSync(dir), []);
  const page = join(dir, "shared-page.png");
  const shared = applyInk(dir, { action: "share" });
  writeFileSync(page, "frame");
  answer({ ...state, before: 2, sharing: true });
  assert.equal((await shared).sharing, true);
  assert.equal(sharedPage(dir), page);
});
