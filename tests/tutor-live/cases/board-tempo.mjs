import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

const marks = [80, 190, 300, 410, 520];
function row(group, make) {
  return marks.map((x, i) => {
    const operation = make(x, "ABCDE"[i]);
    operation.object.group = group;
    return operation;
  });
}

// tempo T3–5. The stopwatch question refers to the same five marks.
export default {
  topic: {
    title: "Counting intervals",
    quote: "Two successive sounds mark the beginning and end of an interval. Elapsed time is the sum of the intervals between the first and last sounds.",
    meaning: "Distinguish the number of events from the number of intervals when measuring elapsed time.",
    prompt: "Hi! Let’s work out how to time a drumbeat from the sounds you hear. A drum clicks five times, once each second. How many seconds elapse from the first click to the last?",
    request: "One, two, three, four, five. I’m counting a second for each click, so I get five seconds.",
    delegation: "You counted all five clicks. Let’s lay them out as five marks in a row, with the same space between each pair. We’ll leave the times blank.",
    followUp: "Imagine starting a stopwatch exactly at the first blue mark. What time would you put in the blank under that mark, right as you press start?",
    answer: "Zero seconds. Oh, I was saying ‘one’ as soon as I heard that first click, but the stopwatch would only just be starting.",
  },
  delegated: true,
  plans: [{
    mode: "create", title: "Drum clicks", help: "givens",
    description: "Five equally spaced blue vertical marks in a row represent the drum clicks. A short blank line below each mark leaves space for its time.",
    operations: [
      ...row("clicks", (x, id) => put("click" + id, "line", [x, 140, x, 200], "", "blue")),
      ...row("blanks", (x, id) => put("time" + id, "line", [x - 28, 263, x + 28, 263], "")),
    ],
  }],
  statuses: [200],
  expectedShapes: 10,
  async checkPaper(path) {
    const { width, pixels } = await paperPixels(path);
    const columns = new Uint32Array(width);
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 75 && pixels[i+2] > 185 && pixels[i+2] - pixels[i+1] > 45) columns[i / 4 % width]++;
    }
    const strokes = columns.reduce((count, n, x) => count + Number(n > 30 && !(columns[x-1] > 30)), 0);
    assert.equal(strokes, 5, "Expected five separate blue marks in " + path);
    return { strokes };
  },
  checkAnswer(speech) {
    const { shapes } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.map(s => s.id), this.plans[0].operations.map(op => op.object.id));
  },
};
