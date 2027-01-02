import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExchange, inbox, next, runFolder, submit } from "./exchange.mjs";
import { learnerRecord } from "./learner-record.mjs";
import { lanes, readOptions, scenarios } from "./options.mjs";
import { assessment, checkEvidence, rubric } from "./assessment.mjs";
import { checkQuality, teachingRubric } from "./quality.mjs";
import { readScenarios, scenario } from "./scenario.mjs";

test("role packets are scoped, ordered, validated and atomically answered once", async t => {
  const root = mkdtempSync(join(tmpdir(),"tutor-exchange-"));
  t.after(() => rmSync(root,{ force:true,recursive:true }));
  assert.throws(() => runFolder("../other"));
  assert.throws(() => inbox(root,"learner/../tutor-1"));
  const exchange = createExchange(root);
  const a = exchange.ask("learner",{ profile:"only here" });
  const b = exchange.ask("tutor-1",{ task:"visible exercise" });
  assert.deepEqual((await next(root,"tutor-1",0)).input,{ task:"visible exercise" });
  assert.deepEqual(await next(root,"tutor-2",0),{ waiting:true });
  await assert.rejects(submit(root,"learner",2,{ action:"say",words:"later" }));
  await assert.rejects(submit(root,"learner",1,{ action:"delegate" }));
  await assert.rejects(submit(root,"tutor-1",1,{ action:"say",words:"",hidden:true }));
  await submit(root,"learner",1,{ action:"wait" });
  const replies = await Promise.allSettled(["first","second"].map(words =>
    submit(root,"tutor-1",1,{ action:"delegate",words })));
  assert.equal(replies.filter(r => r.status === "fulfilled").length,1);
  assert.deepEqual(await a, { action:"wait" });
  assert.equal((await b).action,"delegate");
  await assert.rejects(submit(root,"tutor-1",1,{ action:"wait" }));
  exchange.end("tutor-1");
  assert.deepEqual(await next(root,"tutor-1",0),{ closed:true });
  await assert.rejects(exchange.ask("tutor-1",{}));
  await assert.rejects(exchange.ask("planner-1",{ instructions:"expired" },{ timeout:1 }),/No local response/u);
  assert.deepEqual(await next(root,"planner-1",0),{ closed:true });
  await assert.rejects(submit(root,"planner-1",1,{}));
  const stop = new AbortController();
  const live = exchange.ask("planner-2",{ unexpected:"abort" },{ signal:stop.signal });
  stop.abort();
  await assert.rejects(live,{ name:"AbortError" });
  await assert.rejects(submit(root,"planner-2",1,{}));
});

test("prior evidence is bounded, intact, and tied to the same learner and goal", () => {
  const model = learnerRecord();
  const first = { userId:"u",subjectId:"s",objectiveID:"g",objectiveVersion:"v",criterionID:"c",sessionId:"one" };
  const second = { ...first,sessionId:"two" };
  const fact = { title:"Explanation",observation:"Needed a hint.",moments:[1,2],goals:[1] };
  const long = { ...fact,observation:"Ü".repeat(1500) };
  const report = { status:"complete",carry:[fact,long],observations:[fact,long,{}],withheld:2 };
  assert.deepEqual(model.prior(first),[]);
  assert.throws(() => model.record(first,{ ...report,status:"failed" }));
  model.record(first,report);
  assert.equal(model.snapshot().visits[0].excluded,3);
  assert.throws(() => model.record(first,report));
  assert.throws(() => model.prior(first));
  assert.deepEqual(model.prior(second),[fact]);
  model.prior(second)[0].observation = "unearned";
  assert.deepEqual(model.prior(second),[fact]);
  for (const field of ["userId","subjectId","objectiveID","objectiveVersion","criterionID"]) {
    assert.throws(() => model.prior({ ...second,[field]:"changed" }));
  }
  model.record(second,{status:"complete",carry:[],observations:[],withheld:0});
  assert.equal(model.snapshot().proficiencyUpdated,false);
  assert.equal(model.snapshot().visits.length,2);
});

test("a paired evaluation must cite real turns, moments and observer items", () => {
  const example = { timeline:[{ T:1 }],journal:[{ M:2,role:"learner" }],observations:[{}] };
  const examples = { A:[example,example],B:[example,example] };
  const visit = { scores:Object.fromEntries(Object.keys(rubric).map(k => [k,null])),teaching:"T1 asked.",
    visual:"T1 had no display.",grading:"M2 counted.",unsupported:[1],missed:[2],leakage:[] };
  const arm = { visits:[visit,visit],transfer:"unobserved",basis:"No attempt." };
  const value = { A:arm,B:arm,comparison:"Both omitted.",priority:"Check transfer." };
  assert.deepEqual(checkEvidence(value,examples),assessment.parse(value));
  for (const invalid of [{ teaching:"T8 asked." },{ grading:"M4 counted." },{ missed:[1] },{ unsupported:[2] },
    { scores:{ ...visit.scores,visualUse:2 } },{ scores:{ ...visit.scores,continuity:1 } }]) {
    const changed = structuredClone(value);
    Object.assign(changed.A.visits[0],invalid);
    assert.throws(() => checkEvidence(changed,examples));
  }
});

test("single-session cases can repeat with isolated IDs and cannot override transport or script roles", () => {
  const cases = readScenarios();
  assert.throws(() => scenario.parse({ ...cases.lever,endpoint:"https://example.invalid" }));
  assert.throws(() => scenario.parse({ ...cases.scale,dialogue:[] }));
  const config = new URL("scenarios.json",import.meta.url).pathname;
  const check = readOptions(["--validate","tone,pond,pond,causes","--config",config]);
  assert.deepEqual(check.validate.map(s=>s.id),["tone","pond","causes"]);
  assert.throws(() => readOptions(["--validate","pond","--config",config,"--audio"]));
  assert.throws(() => readOptions(["--validate","absent"]));
  const options = readOptions(["--session","lever,lever,causes","--jobs","2","--run","group"]);
  assert.deepEqual(options.names,["group-01","group-02","group-03"]);
  assert.deepEqual(lanes(options).map(l => l.queue),[["group-01","group-03"],["group-02"]]);
  assert.ok(lanes(readOptions(["--session","scale","--run","demo","--phone"]))[0].type.startsWith("iPhone"));
  for (const flags of [["--audio"],["--all"],["--teach","lever"],["--turns","1"],["--jobs","10"]]) {
    assert.throws(() => readOptions(["--session","lever","--run","example",...flags]));
  }
});

test("one lesson requires valid teaching evidence separate from drawing receipts", () => {
  const sample = { timeline:[{ turn:1,role:"tutor" },{ turn:2,role:"tutor",delivery:"failed" }], visualTurns:[2] };
  const rating = {
    scores:Object.fromEntries(Object.keys(teachingRubric).map(k => [k,k === "visualUse" ? null : 1])),
    findings:[{ turns:[1],evidence:"Asked a question." },{ turns:[2],evidence:"No drawing appeared." }],
    decisions:[{ turn:2,trigger:"requested",effect:"unavailable",evidence:"Empty screen." }],
    reasoning:[1,2].map(turn=>({turn,kind:"neither",evidence:"Invites a response."})),
    missedVisuals:[], unnecessaryVisuals:[], leakage:[], nextChange:"Acknowledge the missing picture.",
  };
  assert.deepEqual(checkQuality(rating,sample),rating);
  assert.throws(() => checkQuality({ ...rating,decisions:[] },sample));
  assert.throws(() => checkQuality({ ...rating,missedVisuals:[3] },sample));
  assert.throws(() => checkQuality({ ...rating,scores:{...rating.scores,visualUse:2} },sample));
  assert.throws(() => checkQuality({ ...rating,decisions:[{...rating.decisions[0],effect:"helpful"}] },sample));
});

test("the fleet never silently skips a case or launches audio in teaching mode", () => {
  for (const jobs of [1,2,3,4]) {
    const pool = lanes(readOptions(["--all","--jobs",String(jobs)]));
    assert.deepEqual(pool.flatMap(l => l.queue).sort(),scenarios.toSorted());
    for (const lane of pool) assert.ok(lane.queue.every(n => n.startsWith("phone-") === lane.type.startsWith("iPhone")));
  }
  assert.equal(readOptions([]).audio,false);
  assert.equal(readOptions(["--teach","scale","review","--run","abc"]).course,"scale");
  for (const flags of [["--teach","lever","review","--audio","--run","a"],["--teach","bad","current"],
    ["--audio","timing-replay"],["--jobs","5"],["valid","valid"],["--port","1"],["--run","../bad"]]) {
    assert.throws(() => readOptions(flags));
  }
});
