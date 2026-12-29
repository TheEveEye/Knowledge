// Technical regression only. Re-use a finished session's recorded
// decisions through the real app. Never ask an actor, guess a missing
// response or assign this execution a teaching score.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { replayOpening } from "./course-input.mjs";
import { labConfig } from "./lab.mjs";
import { auditSession } from "./audit.mjs";
import { inbox, runFolder, write } from "./exchange.mjs";
import { scenario, scenarioName } from "./scenario.mjs";

export function loadReplay(slot) {
  const root = runFolder(slot);
  const read = name => JSON.parse(readFileSync(join(root,name+".json"),"utf8"));
  const spec = read("scenario"), lesson = read("lesson"), result = read("result");
  const stopped = read("stopped");
  assert.ok(stopped.completed === true && stopped.network.blocked === 0 && result.mode === "single",
    "Replay requires one completed dynamic session");
  auditSession(root,spec,lesson,result);
  const turns = result.learnerBudget;
  assert.ok(Number.isInteger(turns) && turns >= 2 && turns <= 20);
  assert.ok(["iPhone-16-Pro","iPad-Pro-11-inch-M5-12GB"].includes(spec.device),
    "Replay requires a recorded device type");
  return { slot,root,lesson,turns,phone:spec.device.startsWith("iPhone"),
    spec:{ id:scenarioName.parse(spec.id),course:scenario.parse(spec.course),...(spec.lab && {lab:labConfig.parse(spec.lab)}) } };
}

function signature(lesson) {
  return lesson.turns.map(t => ({
    turn:t.index,role:t.role,action:t.action,version:t.version,attempts:t.attempts,
    delivery:t.delivery,http:t.http,frame:t.frame,seen:t.seen,earlierScreens:t.earlierScreens,
    // The simulator applies normalized strokes to these dimensions. A
    // different page can place the same stroke outside the visible paper.
    ...(t.ink && { ink:[t.ink.before,t.ink.after,t.ink.sharing,t.ink.width,t.ink.height] }),
    ...(t.dynamics && { heard:t.dynamics.heard }),
    errors:t.rejections?.map(r=>r.code),
    attached:t.words ? lesson.saved.find(s=>s.version===t.version)?.drawingAttached : undefined,
  }));
}

export function replayExchange(source) {
  const sequence = source.lesson.turns.flatMap(t => [
    { role:t.role === "tutor" ? "tutor-1" : "learner", turn:t.index },
    ...Array.from({ length:t.attempts ?? 0 },()=>({role:"planner-1",turn:t.index})),
  ]);
  let cursor = 0;
  const counts = new Map();
  async function ask(role,input,{signal}={}) {
    signal?.throwIfAborted();
    const expected = sequence[cursor++];
    assert.equal(role,expected?.role,"Recorded action sequence changed at packet " + cursor);
    const id = (counts.get(role) ?? 0) + 1;
    counts.set(role,id);
    const base = join(inbox(source.root,role),String(id).padStart(3,"0"));
    const request = JSON.parse(readFileSync(base+".input.json","utf8"));
    const response = JSON.parse(readFileSync(base+".output.json","utf8"));
    assert.ok(request.role===role && request.id===id && response.id===id);
    // App-generated identifiers change across runs. Only reuse a plan
    // for the identical exercise, request, parent, history and repair.
    const key = role === "planner-1" ? "input" : "transcript";
    assert.ok(Array.isArray(input[key]) && isDeepStrictEqual(request.input[key],input[key]),
      "Changed " + role + " context at turn " + expected.turn + ". No recorded decision can apply.");
    if (source.spec?.lab) {
      if (role === "learner") assert.deepEqual(input.state,request.input.state,"Different simulated learner state");
      if (role === "tutor-1") {
        if (source.lesson.imported) {
          assert.deepEqual(input.updates,request.input.updates,"Different Live updates");
          if (id === 1) assert.deepEqual(replayOpening({instructions:input.instructions,input:input.input}),
            replayOpening({instructions:request.input.instructions,input:request.input.input}),"Different imported opening");
        }
        assert.equal(!!input.sharedPage,!!request.input.sharedPage,"Different page sharing");
        if (input.sharedPage) assert.ok(readFileSync(input.sharedPage).equals(readFileSync(request.input.sharedPage)),
          "Different shared image. Refusing to reuse a response to other work.");
      }
    }
    return response.value;
  }
  function verify(root,run) {
    // Compare persisted representations. Optional undefined properties
    // are absent from the source JSON, including unused visual fields.
    const lesson = JSON.parse(JSON.stringify(run));
    const expected = signature(source.lesson), actual = signature(lesson);
    const checks = {
      allDecisions:cursor === sequence.length,
      turns:isDeepStrictEqual(expected,actual),
      ...(source.spec?.lab && {memory:readFileSync(join(root,"learner-state.json")).equals(
        readFileSync(join(source.root,"learner-state.json")))}),
      journal:isDeepStrictEqual(lesson.journal,source.lesson.journal),
      saved:isDeepStrictEqual(lesson.saved,source.lesson.saved),
      stop:lesson.stopReason === source.lesson.stopReason && lesson.finalVersion === source.lesson.finalVersion,
    };
    const differences = [];
    for (let i=0;i<Math.max(expected.length,actual.length);i++) {
      if (!isDeepStrictEqual(expected[i],actual[i])) differences.push({ turn:i+1,expected:expected[i],actual:actual[i] });
    }
    const matched = Object.values(checks).every(Boolean);
    write(join(root,"replay.json"),{ source:source.slot,matched,checks,differences,
      rejections:lesson.turns.filter(t=>t.rejections).map(t=>({turn:t.index,errors:t.rejections})) });
    assert.ok(matched,"Replay diverged. Inspect replay.json and frames before updating expectations.");
  }
  return { ask, verify, end() {} };
}
