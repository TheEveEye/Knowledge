import assert from "node:assert/strict";
import { practiceAnswerHidden } from "../../packages/backend/dist/tutor-material.js";

// Inspect lesson content, never incidental digits in a path, identifier,
// timestamp or schema. The caller constructs history only from the actual
// decisions. A learner can legitimately say the exact reference answer.
export function participantInput(packet,course,spoken = []) {
  const { transcript,screenshot,earlierScreens,sharedPage,format,schema,...content } = packet;
  if (transcript) assert.deepEqual(transcript,spoken,"Unexpected dialogue in the participant packet");
  const lines = [];
  function inspect(value) {
    if (typeof value === "string") {
      let nested;
      if (/^\s*[[{]/u.test(value)) {
        try { nested = JSON.parse(value); } catch {}
      }
      if (nested) return inspect(nested);
      assert.ok(!/"(?:openingAnswer|answerKey|referenceAnswer|answer|rubric)"\s*:/iu.test(value),
        "Private field in role input");
      lines.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) inspect(item);
    } else if (value && typeof value === "object") {
      for (const [key,item] of Object.entries(value)) {
        assert.ok(!/^(?:openingAnswer|answerKey|referenceAnswer|answer|rubric)$/iu.test(key),"Private field in role input");
        if (!/^(?:id|[a-zA-Z]+ID|proof|version|objectiveVersion)$/u.test(key)) inspect(item);
      }
    }
  }
  inspect(content);
  const probe = course.resource.transfer;
  if (probe) assert.ok(!lines.some(line=>line.includes(probe.prompt)), "Withheld transfer question in participant packet");
  for (const criterion of course.criteria) {
    assert.ok(!lines.some(line=>line.includes(criterion)),"Withheld criteria in role input");
  }
  for (const key of [course.resource.openingAnswer,course.resource.application.answer,...(probe ? [probe.answer] : [])]) {
    const alreadySpoken = spoken.some(t => t.words && !practiceAnswerHidden(key,t.words));
    assert.ok(alreadySpoken || practiceAnswerHidden(key,...lines),"Withheld answer in role input");
  }
  return packet;
}
