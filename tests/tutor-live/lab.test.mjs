import assert from "node:assert/strict";
import test from "node:test";
import { cadence } from "./lab.mjs";
import { dynamicsConfig, planTurn } from "./dynamics.mjs";
import { createLearnerState } from "./learner-state.mjs";
import { courses } from "./courses.mjs";
import { readOptions } from "./options.mjs";
import { calibrate, demonstration } from "./calibrate.mjs";

test("a learner can explain an edit without converting silent ink to evidence",()=>{
  const learner = createLearnerState(courses.scale.profile);
  const note = {knowledge:"Two equal halves",evidence:{source:"learner",quote:"Two equal halves"}};
  learner.record({index:1,role:"learner",action:"ink"},note);
  learner.record({index:2,role:"learner",action:"ink",words:"Two equal halves!"},note);
  assert.deepEqual(learner.snapshot().trajectory.map(t=>t.status),["unsupported","applied"]);
});

test("replay only matching speaker cadence with new words and no original identifiers",()=>{
  const out = calibrate(demonstration(),{consent:true});
  const config = dynamicsConfig({...out.dynamics,cadence:cadence(out.replay)});
  const history = [{role:"tutor",words:"Your thoughts?"}];
  const turn = {role:"student",index:2,words:"My own ideas",history};
  const match = planTurn(400,turn,config);
  assert.equal(match.startMs,4800);
  assert.equal(match.heard,turn.words);
  assert.equal(match.events[0].type,"cadence");
  assert.equal(planTurn(400,{...turn,role:"tutor"},config).events[0].type,"fallback");
  assert.ok(!JSON.stringify(config).includes("stream"));
});
const args = ["--lab","--session","shares","--config",new URL("./labs.json",import.meta.url).pathname,"--run","pair"];
test("pair by scenario and seed with an uncontaminated timing control",()=>{
  const { sessions } = readOptions([...args,"--strategies","standard,contrast","--seed","411"]);
  const [a,b] = Object.values(sessions);
  assert.deepEqual(a.course,b.course);
  assert.ok(a.course.resource.transfer);
  assert.equal(b.lab.strategy,"contrast");
  assert.equal(a.lab.dynamics.seed,411);
  assert.equal(a.lab.dynamics.overlapRate,0);
  assert.deepEqual(a.lab.dynamics,b.lab.dynamics);
  for (const extra of [["--seed","NaN"],["--speed","-1"],["--strategies","standard,standard"],["--strategies","invented"]])
    assert.throws(()=>readOptions([...args,...extra]));
  assert.throws(()=>readOptions(["--lab","--validate","pond","--config",new URL("./scenarios.json",import.meta.url).pathname]));
});
test("calibration counts speech with handwriting but excludes silent edits",()=>{
  const lesson = {turns:[{role:"learner",action:"ink",words:"Four",index:1,startMs:100,endMs:800},
    {role:"learner",action:"share",index:2}]};
  const data = calibrate(demonstration(),{consent:true,lesson});
  assert.equal(data.comparison.differences.studentTurns,-1);
});
