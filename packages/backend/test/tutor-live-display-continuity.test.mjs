import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { CredentialVault } from "../dist/ai.js";
import { initialWork, validateGeneratedBoard } from "../dist/tutor-board.js";
import { canvasPlan, teachingDrawing } from "../dist/tutor-canvas.js";
import { readIllustration, sealIllustration } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";
import { boundedHistory } from "../dist/tutor-live-history.js";
import { activeQuestion, trackQuestionRevision, updateVoiceDisplay } from "../dist/tutor-live-question.js";
import { notebookPage, notebookTask } from "../dist/tutor-notebook.js";

delete process.env.AI_ENCRYPTION_KEY_FILE;
process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const vault = new CredentialVault();

// Use the journal's caption and receipt boundaries without a database. The
// follow-up after a drawing can extend the phrase that requested it.
function session(task, answer) {
  const owner = { id: randomUUID(), userId: randomUUID(), subjectId: randomUUID() };
  const goal = { id: randomUUID(), version: 1, title: "Reasoning", criteria: [] };
  const opening = problemOpening(goal, false, null);
  opening.text = opening.board.instructions = task;
  const streamID = randomUUID();
  let lesson = newLesson({ sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.2.3" }, goal, opening);
  let version = 1;
  function say(text, role = "tutor", extend = false) {
    const previous = extend ? lesson.history.at(-1) : undefined;
    version++;
    const live = previous ? { ...previous.live, revision: previous.live.revision + 1, endMs: version * 2000 + 1400 }
      : { streamID, phraseID: randomUUID(), revision: 1, promptVersion: 1,
        startMs: version * 2000, endMs: version * 2000 + 1400 };
    const message = { action: "live", version, role, text: previous ? previous.text + " " + text : text, live };
    if (previous) trackQuestionRevision(lesson, previous, message);
    const history = previous ? lesson.history.slice(0, -1) : lesson.history;
    const next = { ...lesson, lastLiveVersion: version, history: boundedHistory([...history, message], 1) };
    if (role === "tutor") updateVoiceDisplay(lesson, next, message, previous);
    lesson = next;
  }
  function show(request, operations) {
    say(request);
    const plan = canvasPlan.parse({ mode: "create", title: "Setup", description: "Compare the marks.",
      help: "givens", operations });
    const drawing = teachingDrawing(plan, notebookTask(lesson), request, goal);
    const board = { ...drawing.board, id: randomUUID() };
    validateGeneratedBoard(board);
    const work = initialWork(board);
    const reference = sealIllustration(vault, owner, lesson, streamID, { board, work, document: drawing.document });
    const page = notebookPage(lesson).version;
    const read = () => readIllustration(vault, owner, lesson, streamID, reference, work);
    return {
      visible() {
        assert.equal(notebookPage(lesson).version, page);
        assert.deepEqual(read().board.sketch.scene, board.sketch.scene);
      },
      replaced() {
        assert.throws(read, { code: "TUTOR_VISUAL_CHANGED" });
        assert.ok(notebookPage(lesson).version > page);
        assert.ok(notebookTask(lesson));
      },
    };
  }
  say(task);
  say(answer, "student");
  return { say, show, extend: text => say(text, "tutor", true), task: () => notebookTask(lesson),
    question: () => activeQuestion(lesson).question,
    displayed: () => lesson.voiceDisplay?.question?.text };
}

const put = (id, kind, xy, label = "") => ({
  action: "put", object: { id, kind, xy, label, group: "", at: [], fill: false, ink: "teal" },
});
const marks = n => Array.from({ length: n }, (_, i) => put("mark" + i, "point", [60 + 90 * i, 200], "?"));
const drum = "A drum clicks five times, once each second. How many seconds elapse from the first click to the last?";
const beam = "A horizontal beam has a pivot. A 6 N weight hangs 1 m to its left and a 4 N weight hangs 2 m to its right. Which side, if any, starts to drop?";
const spans = [put("left", "measure", [150, 200, 300, 200], "1 m"), put("right", "measure", [300, 200, 550, 200], "2 m")];

test("a request for justification keeps its own question when the last word arrives separately", () => {
  const setup = "Suppose the drum still clicks five times, but at irregular intervals.";
  const request = "Would your method still work?";
  for (const revise of [true, false]) {
    const s = session(drum, "I counted four gaps.");
    s.say(setup + " " + request + (revise ? "" : " Why?"));
    if (revise) s.extend("Why?");
    assert.equal(s.displayed(), setup + " " + request + " Why?");
  }
  const fresh = session(drum, "Four seconds.");
  fresh.say("What is the first time? What is the last time?");
  assert.doesNotMatch(fresh.displayed(), /first time/);
  fresh.say("At four seconds.", "student");
  fresh.say("Why?");
  assert.doesNotMatch(fresh.displayed(), /last time/);
});

test("the stopwatch question and an inferred starting time keep the marks, changed spacing replaces them", () => {
  const s = session(drum, "I get five seconds.");
  const sheet = s.show("You counted all five clicks. Let’s lay them out as five marks in a row, with the same space between each pair. We’ll leave the times blank.", marks(5));
  s.extend("Imagine starting a stopwatch exactly at the first blue mark. What time would you put in the blank under that mark, right as you press start?");
  assert.match(s.question(), /press start\?$/);
  sheet.visible();
  s.say("Zero seconds.", "student");
  s.say("Exactly. You caught where that extra second crept in. Starting at zero, what would the stopwatch read at each of the remaining clicks?");
  sheet.visible();
  s.say("I can see four spaces between the blue marks.", "student");
  s.say("Right. Those four spaces are four one-second intervals. Suppose we still hear five clicks, but now they’re two seconds apart. How much time passes from the first click to the last?");
  sheet.replaced();
  assert.match(s.task(), /two seconds apart/);
});

test("a new number of clicks invalidates the marks even when spacing stays the same", () => {
  const s = session("Suppose we still hear five clicks, but now they’re two seconds apart. How much time passes from the first click to the last?", "I need to count the spaces.");
  const sheet = s.show("Here are the marks.", marks(5));
  s.say("Four gaps times two seconds is eight seconds.", "student");
  s.say("Eight seconds is right, and you checked it by listing the times. Now the drum clicks twelve times, still two seconds apart. How would you find the time from the first click to the last without listing them all?");
  sheet.replaced();
  assert.match(s.task(), /twelve times/);
});

test("a mental comparison explicitly using the original span keeps the reference in view", () => {
  const s = session(beam, "I think the 4 is farther out.");
  const sheet = s.show("Yes, you've placed them correctly. Let’s sketch the horizontal beam with the pivot, the 6 N weight 1 m to its left and the 4 N weight 2 m to its right.", spans);
  s.extend("The blue weight does pull harder. Now look at the orange 2 m span. Imagine sliding that same 4 N weight inward until it hangs just 1 m from the pivot. Would it be easier or harder for it to tip the beam, and why?");
  assert.match(s.question(), /easier or harder/);
  sheet.visible();
});

test("a real move invalidates the previous measurement before the learner answers", () => {
  const s = session(beam, "Is the heavier one closer?");
  const sheet = s.show("Yes, the 6 N weight is closer, 1 m to the left of the pivot. Let’s lay out the horizontal beam with both weights and their distances from the pivot.", spans);
  s.extend("You spotted the stronger pull in blue. The orange weight has twice the reach. For these downward pulls, multiply each force by its distance from the pivot to compare their turning effects. What do you get for blue and orange?");
  sheet.visible();
  s.say("Blue is 6. Orange is 8.", "student");
  s.say("Yes. The lighter orange weight pulls the right side down because its 8 newton-metres beat the left’s 6. Now keep blue at 6 N, 1 m left of the pivot, and move the 4 N orange weight to 1.5 m right of it. Which side, if either, drops now, and why?");
  sheet.replaced();
  assert.match(s.task(), /1\.5 m right/);
  s.say("Would they balance?", "student");
  sheet.replaced();
});

test("setting a case aside drops its feedback and old drawing before a clarification", () => {
  const s = session("A stamp is 2 cm by 3 cm. How much area does it cover?", "Six.");
  const sheet = s.show("Here are the original and the copy.", marks(2));
  s.extend("You noticed that 12 squares only filled half the copy. Which length doubled?");
  sheet.visible();
  s.say("The width. What about the 50% button on my printer?", "student");
  s.say("Right, you tracked both dimensions. Let’s set the stamp aside. Does one photo at 100% fill the printable area of your sheet exactly, or is it a different size?");
  sheet.replaced();
  assert.match(s.task(), /^Does one photo/);
  assert.doesNotMatch(s.task(), /12 squares|stamp|copy/);
  s.say("Yes, one fills the sheet.", "student");
  s.say("A 50% print scale halves each side of the photo. If one full-size photo fills the sheet, how many do you predict will fit?");
  sheet.replaced();
  assert.match(s.task(), /50%/);
});

test("an explicit dismissal can precede the next prompt, but a suggestion to keep the picture preserves it", () => {
  const s = session(drum, "I get five seconds.");
  const sheet = s.show("Here are the marks.", marks(5));
  s.say("Where do I start?", "student");
  s.say("Don’t set this diagram aside. Which mark comes first?");
  sheet.visible();
  s.say("I see it.", "student");
  s.say("Let's put that drawing aside.");
  assert.equal(s.task(), "");
  s.say("How many spaces do you see between the fence posts?");
  sheet.replaced();
  assert.match(s.task(), /fence posts/);
});

test("a replacement setup needs a clean page even before the question is spoken", () => {
  const s = session(beam, "I need the distances.");
  const sheet = s.show("Here are the distances from the pivot.", spans);
  s.say("I think the right side drops.", "student");
  s.say("Now move the 4 N weight to 1.5 m from the pivot.");
  sheet.replaced();
  assert.match(s.task(), /1\.5 m/);
  s.extend("What do you predict now?");
  sheet.replaced();
  assert.match(s.task(), /1\.5 m/);
});

test("an explanation of a measured answer leaves the prompts and drawing alone", () => {
  const s = session("One wire is 1 m long and another is 2 m long. How long are they together?", "Maybe 3 m.");
  const sheet = s.show("Here are the two pieces of wire.", spans);
  s.say("When I add both lengths I get 3 m.", "student");
  s.say("Yes. Now we know the sum is 3 m.");
  sheet.visible();
});

test("generalizing from width alone to every length retires the width-only illustration", () => {
  const s = session("A rectangular stamp is 2 cm by 3 cm. An enlarged copy doubles every length. How many times as much paper does the copy cover?", "Four times as much.");
  const sheet = s.show("Right. Two stamps across and two down explain why the paper order quadruples. Let’s try a case where only one length changes.",
    [put("blue", "box", [30, 140, 180, 240]), put("teal", "box", [250, 140, 550, 240])]);
  s.extend("The blue stamp is 3 cm wide and the teal one is 6 cm wide. Both are 2 cm tall. How many times as much paper does the teal stamp cover?");
  sheet.visible();
  s.say("Twice as much this time.", "student");
  s.say("You’ve pinned down exactly when your first estimate works. For a scaled copy where every length changes by the same factor, how could you use that factor to predict the paper order without counting squares?");
  sheet.replaced();
  assert.match(s.task(), /every length changes/);
});

test("counting gaps on a planting plan differs from changing the number of trees", () => {
  const s = session("A row has five trees spaced 2 m apart. How long is the row?", "I think ten metres.");
  const sheet = s.show("Here are the trees.", marks(5));
  s.extend("How many gaps do you count between the five trees?");
  sheet.visible();
  s.say("Four gaps.", "student");
  s.say("Right. Now the row has twelve trees, still 2 m apart. What is the length of the row?");
  sheet.replaced();
  assert.match(s.task(), /twelve trees/);
});

test("the same scale factor applied to both dimensions changes a width-only task", () => {
  const s = session("A poster measures 5 cm by 8 cm. Only the width changes by a factor of 3. How does its area change?", "It triples.");
  const sheet = s.show("Here is the wider poster.", [put("poster", "box", [50, 100, 530, 200])]);
  s.extend("How did you get a factor of 3 for the area?");
  sheet.visible();
  s.say("Three copies fit across.", "student");
  s.say("Now both dimensions change by a factor of 3. How does its area change?");
  sheet.replaced();
  assert.match(s.task(), /both dimensions/);
});
