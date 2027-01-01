import assert from "node:assert/strict";
import test from "node:test";
import { applyCanvas } from "../dist/tutor-canvas.js";
import { liveCanvasPlan } from "../dist/tutor-live-canvas.js";

function mark(source, text, focus) {
  const plan = liveCanvasPlan([], [source]).parse({
    mode: "create", title: "Language", description: "", help: "hint",
    operations: [{ action: "annotate", excerpts: [{ text, focus }] }],
  });
  return applyCanvas(plan).scene;
}

test("the underline includes exactly the focus, with neighboring punctuation on the same line", () => {
  for (const [source, focus] of [["She called it “liquid gold.”", "liquid gold"],
    ["El río cantaba.", "cantaba"], ["海面平静如镜。", "如镜"]]) {
    const { labels, emphasis } = mark(source, source, focus);
    assert.equal(emphasis.length, 1);
    const target = labels.find(l => l.id === emphasis[0].id);
    assert.deepEqual(target.lines, [focus]);
    assert.equal(labels.at(-1).y, target.y);
    assert.ok(labels.at(-1).x > target.x + target.width);
    assert.equal(labels.flatMap(l => l.lines).join("").replaceAll(" ", ""), source.replaceAll(" ", ""));
  }
});

test("match whole phrases in both the excerpt and source, including repeated substrings", () => {
  assert.throws(() => mark("The earth moved.", "earth moved", "art"), /unique/);
  assert.throws(() => mark("The earth moved.", "art", "art"), /verbatim/);
  assert.throws(() => mark("A train passes.", "rain passes", "passes"), /verbatim/);
  assert.throws(() => mark("Rain and rain and rain.", "rain and rain", "rain"), /unique/);
  const { labels, emphasis } = mark("The train in the rain.", "train in the rain", "rain");
  assert.deepEqual(labels.find(l => l.id === emphasis[0].id).lines, ["rain"]);
});
