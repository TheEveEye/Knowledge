import assert from "node:assert/strict";
import test from "node:test";
import { practiceAnswerHidden, readTutorMaterial } from "../../packages/backend/dist/tutor-material.js";
import { courses } from "./courses.mjs";
import { readScenarios, scenario } from "./scenario.mjs";

const labs = new URL("./labs.json", import.meta.url);
const full = readScenarios(labs,true);

test("transfer requires explicit opt-in for both built-in and custom courses", () => {
  const normal = readScenarios(labs);
  assert.ok(Object.keys(normal).length >= Object.keys(courses).length + 10);
  for (const [id,course] of Object.entries(full)) {
    const { transfer,...resource } = course.resource;
    assert.ok(transfer, id);
    assert.deepEqual(normal[id],{ ...course,resource });
    for (const value of Object.values(transfer)) assert.ok(!JSON.stringify(normal[id]).includes(value),id);
  }
  assert.deepEqual(readScenarios(labs,"false"),normal);
  assert.deepEqual(readScenarios(labs,true),full);
  const legacy = new URL("./scenarios.json",import.meta.url);
  assert.deepEqual(readScenarios(legacy,true).pond,readScenarios(legacy).pond);
});

test("reject malformed transfer data and copies in role-visible fields", () => {
  const course = structuredClone(full.circuits);
  const { transfer } = course.resource;
  for (const invalid of [null,{}, { ...transfer,answer:" " }, { ...transfer,dialogue:[] }]) {
    assert.throws(() => scenario.parse({ ...course,resource:{ ...course.resource,transfer:invalid } }));
  }
  for (const field of [course.lesson,course.resource,course.profile]) {
    const key = Object.keys(field)[1];
    const original = field[key];
    for (const secret of Object.values(transfer)) {
      field[key] = "Hint " + secret.toUpperCase().replaceAll(" ","  ");
      assert.throws(() => scenario.parse(course));
    }
    field[key] = original;
  }
});

test("all exercises pass the teaching guide and hidden answer checks", () => {
  for (const [id,{ lesson, resource }] of Object.entries(full)) {
    const { explanation,contrast,connection,openingAnswer,application,transfer } = resource;
    const goal = { title:lesson.title,teachingIntent:lesson.meaning,
      criteria:[{ meaning:lesson.meaning,evidence:[{ quote:lesson.quote }] }] };
    const visible = [...Object.values(lesson),explanation,contrast,connection,application.prompt,transfer.prompt];
    for (const key of [openingAnswer,application.answer,transfer.answer]) {
      assert.ok(practiceAnswerHidden(key,...visible),id);
    }
    for (const { prompt } of [application,transfer]) {
      const guide = { outcome:lesson.title, explanation, misconception:contrast, connection,
        criterionIndices:[0], application:prompt, evaluation:"" };
      assert.deepEqual(readTutorMaterial(guide,goal),guide,id + " " + prompt);
    }
  }
});
