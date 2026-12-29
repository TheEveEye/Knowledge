import assert from "node:assert/strict";
import { checkPaper } from "../media.mjs";
import { put } from "../plans.mjs";

// Condensed cove-01. The learner asks about a new scale after the original
// exercise has ended. The first request for a drawing comes from Tutor.
export default {
  topic: {
    title: "Scale drawings",
    quote: "Area counts unit squares. In a scaled copy both perpendicular dimensions change by the linear factor.",
    meaning: "Relate a linear scale factor to the change in area.",
    prompt: "A rectangular stamp is 2 cm by 3 cm. An enlarged copy doubles every length. How many times as much paper does the copy cover?",
    firstAnswer: "Two stamps fit across and two fit down, so it takes four times as much paper.",
    invitation: "Right. Two rows of two make four. Anything you'd like to clear up before we finish?",
    request: "What if the printer says half size? How many copies would fit on the original piece of paper?",
    delegation: "Let’s turn the comparison around. We’ll use the original 3 cm wide, 2 cm tall piece of paper as the frame and put one stamp with half the width and half the height in its top left corner.",
    followUp: "How many copies of the teal stamp fit across the blue frame and how many rows fit down?",
    answer: "Two fit across and two rows fit down, so four little copies fit.",
    changedPrompt: "Right, you tracked both dimensions. Let’s set the stamp aside. Does one photo at 100% fill the printable area of your sheet exactly, or is it a different size?",
    changedAnswer: "Let's say one fills the whole sheet. Does 50% mean half the sheet or half of each side?",
  },
  delegated: true,
  plans: [{
    mode: "create", title: "Half-size stamp", help: "givens",
    description: "A blue frame marks the original sheet. A teal stamp in the top left has half its width and half its height.",
    operations: [
      put("sheet", "box", [90, 60, 510, 340], "", "blue"),
      put("stamp", "box", [90, 60, 300, 200], "", "teal"),
    ],
  }],
  statuses: [200],
  expectedShapes: 2,
  checkPaper,
  checkAnswer(speech) {
    const { shapes } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.map(s => [s.id, s.xy]), [
      ["sheet", [90, 60, 510, 340]], ["stamp", [90, 60, 300, 200]],
    ]);
  },
};
