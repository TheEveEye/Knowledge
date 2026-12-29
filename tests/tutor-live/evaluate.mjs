// Pair completed two-visit traces without revealing the experimental label.
// The evaluator gets the screens and the exact evidence the observer saw.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { createExchange, runFolder, write } from "./exchange.mjs";
import { courses } from "./courses.mjs";
import { checkEvidence, evaluatorInstructions, rubric } from "./assessment.mjs";

const [a,b,name] = process.argv.slice(2);
assert.ok(a && b && name, "Use node tests/tutor-live/evaluate.mjs FIRST SECOND JUDGMENT");
const arms = { A:a, B:b };
const read = (arm, file) => JSON.parse(readFileSync(join(runFolder(arms[arm]), file + ".json"), "utf8"));
const results = [read("A","result"),read("B","result")];
assert.equal(results[0].course, results[1].course);
assert.deepEqual(results.map(r => r.condition).sort(), ["current","review"]);
const course = courses[results[0].course];
for (const arm of ["A","B"]) {
  const saved = read(arm, "inbox/learner/001.input");
  assert.deepEqual(saved.input.profile, course.profile);
  assert.equal(read(arm, "stopped").network.blocked, 0);
}
const root = runFolder(name);
mkdirSync(root, { mode: 0o700 });
const exchange = createExchange(root);
function evidence(arm, visit) {
  const lesson = read(arm, "lesson-" + visit);
  const review = read(arm, "review-" + visit);
  assert.ok(lesson.finished && lesson.shutdown && review.status === "complete");
  assert.equal(lesson.task, visit === 1 ? course.lesson.prompt : course.resource.transfer.prompt);
  let lastDisplay = false;
  const timeline = lesson.turns.map(t => {
    let screen;
    // Keep decision, next turn and later references separate. A page
    // confirmed on one turn can disappear or become stale on the next.
    lastDisplay ||= t.delivery === "confirmed";
    if (t.frame && (t.index === 1 || t.delivery || t.attempts || t.action === "delegate" ||
        lastDisplay || lesson.turns[t.index - 2]?.delivery)) {
      assert.match(t.frame, /^frames\/[12]-\d\d-view\.png$/u);
      screen = join(root, arm + visit + "-T" + t.index + ".png");
      copyFileSync(join(runFolder(arms[arm]), t.frame), screen);
    }
    return { T:t.index, role:t.role, action:t.action, words:t.words, attempts:t.attempts || undefined,
      delivery:t.delivery, screen, interruption:t.interruption };
  });
  const journal = review.evidence.moments.map(m => {
    const t = timeline.find(t => t.words === m.text && t.role === m.role);
    return { M:m.id, role:m.role, kind:m.kind, ...(t ? { sameTextAsT:t.T } : { text:m.text }),
      afterM:m.precedingQuestionMoment, retired:m.retired, uncertain:m.uncertain, board:m.board };
  });
  return { visit, task:lesson.task, stop:lesson.stopReason, timeline, journal,
    attached:lesson.saved.filter(t => t.drawingAttached).map(t => ({
      T:lesson.turns.find(turn => turn.version === t.version)?.index, title:t.display })),
    suppliedResources:lesson.context.filter(u => u.text.includes("availableResource")).map(u => u.text),
    observations:review.observations.map(({title,observation,moments},i) => ({ item:i+1,title,observation,moments })),
    withheld:review.withheld, warnings:review.evidence.warnings };
}
try {
  const examples = { A:[evidence("A",1),evidence("A",2)], B:[evidence("B",1),evidence("B",2)] };
  const packet = { instructions:evaluatorInstructions, rubric, course, examples };
  const judgment = checkEvidence(await exchange.ask("evaluator", packet), examples);
  const sample = Object.fromEntries(Object.entries(arms).map(([arm,run],i) =>
    [arm, { run, condition:results[i].condition }]));
  write(join(root,"judgment.json"), { course:results[0].course, sample, judgment });
  console.log("Saved", name, judgment.comparison, judgment.priority);
} finally {
  exchange.end("evaluator");
}
