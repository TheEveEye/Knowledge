import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { TutorService } from "../dist/tutor.js";
import { illustrationAnchor } from "../dist/tutor-illustration.js";
import { newLesson, problemOpening } from "../dist/tutor-lesson.js";

test("visual repair checks the current request without blocking same-task speech", async () => {
  const service = new TutorService({}, {});
  const goal = { id: randomUUID(), title: "Focus", version: 1, criteria: [] };
  const lesson = newLesson({ sourceIDs: [], mode: "topic", question: "", voiceVersion: "0.6.0" },
    goal, problemOpening(goal, false, null));
  const turn = { streamID: randomUUID(), phraseID: randomUUID(), promptVersion: 1, revision: 1 };
  const input = { ...turn, expectedVersion: 2, boardID: lesson.current.board.id, sketchControls: true };
  lesson.history.push({ role: "student", action: "live", version: 2, text: "Can you draw this?",
    live: { ...turn, startMs: 1000, endMs: 2300, requestedVisual: true } });
  for (const replaced of [false, true]) {
    const saved = structuredClone(lesson);
    let reads = 0;
    service.session = async () => { reads++; return { state: saved }; };
    const send = service.visualDispatch({}, lesson, row => illustrationAnchor(row.state, input));
    await send();
    assert.equal(reads, 0);
    saved.history.push({ role: "tutor", action: "live", version: 3,
      text: replaced ? "I'll draw a different example instead." : "Sure.",
      live: { ...turn, phraseID: randomUUID(), startMs: 2500, endMs: 2900, requestedVisual: replaced } });
    if (replaced) await assert.rejects(send(), { code: "TUTOR_VISUAL_CHANGED" });
    else await send();
    assert.equal(reads, 1);
  }
});
