import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { auditSession } from "./audit.mjs";
import { inbox, next, write } from "./exchange.mjs";
import { displayRetirements, evidencePacket, teachingRubric } from "./quality.mjs";
import { expand, report } from "./report.mjs";
import { replayExchange } from "./replay.mjs";

// Exercise evidence integrity independently of the simulator. The small
// generated frames here are never used as lesson observations.
function example(t) {
  const prior = process.cwd();
  const temp = mkdtempSync(join(tmpdir(),"tutor-audit-"));
  process.chdir(temp);
  t.after(() => { process.chdir(prior); rmSync(temp,{recursive:true,force:true}); });
  const root = join(temp,".data/outputs/tutor-live/probe");
  mkdirSync(join(root,"frames"),{recursive:true});
  const profile = { goal:"role",knowledge:"starting idea",behaviour:"uncertain" };
  const course = { lesson:{ title:"<script>alert(1)</script>",prompt:"Why?",quote:"One example." },
    profile,criteria:["Check the response."] };
  const spec = { id:"example",batch:"probe",course };
  const opening = { instructions:"private prompt token",input:["first question"],transcript:[] };
  const heard = [{role:"tutor",words:"Consider this."}];
  const context = [{text:"Current visual confirmed."}];
  const first = "frames/1-01-view.png", second = "frames/1-02-view.png";
  for (const name of [first,second]) writeFileSync(join(root,name),createCanvas(4,4).toBuffer("image/png"));
  for (const role of ["learner","tutor-1","planner-1"]) {
    mkdirSync(inbox(root,role),{ recursive:true });
    write(join(inbox(root,role),"closed.json"),{closed:true});
  }
  function decision(role,id,input,value) {
    const stem = join(inbox(root,role),String(id).padStart(3,"0"));
    write(stem+".input.json",{ role,id,input });
    write(stem+".output.json",{ id,value });
    return value;
  }
  const turns = [
    { index:1,role:"tutor",...decision("tutor-1",1,{...opening,updates:[]},{ action:"delegate",words:"Consider this." }),
      attempts:1,delivery:"confirmed",frame:first,version:2 },
    { index:2,role:"tutor",...decision("tutor-1",2,{ transcript:heard,updates:context }, { action:"say",words:"Why?" }),
      frame:second,version:3,updates:[{ text:"The current drawing is out of view" }] },
    { index:3,role:"learner",...decision("learner",1,{ transcript:[...heard,{role:"tutor",words:"Why?"}],profile,screenshot:join(root,second),
      earlierScreens:[join(root,first)] }, { action:"say",words:"An idea." }),seen:second,earlierScreens:[first],version:4 },
  ];
  decision("planner-1",1,{instructions:"planner prompt token",schema:{},input:[{ content:'{"validationIssues":[]}' }]},
    { mode:"create",description:"A <drawing>.",title:"Example" });
  const saved = [1,2,3,4,5].map(version=>({version,action:version===5?"finish":version===1?"start":"live"}));
  const lesson = { opening,turns,saved,journal:[{role:"student",text:"An idea.",version:4}],attempts:[{mode:"create"}],
    initialVersion:1,finalVersion:5,finished:true,shutdown:true,task:course.lesson.prompt,context };
  const network = { blocked:0,postgresConnectAttempts:1,loopbackListens:1,livePosts:1,responsePosts:1 };
  const result = { mode:"single",scenario:spec.id,finished:true,turns:3,tutor:2,learner:1,learnerBudget:2,
    delegations:1,confirmed:1,failures:0,plans:1,attachments:0,audio:"unavailable",network };
  return { root,spec,lesson,result };
}

test("all spoken decisions, screen handoffs and saved turns must agree",t=>{
  const { root,spec,lesson,result } = example(t);
  const audit = (l=lesson,r=result) => auditSession(root,spec,l,r);
  const {screens,learnerScreens,proposals} = audit();
  assert.equal(screens,2);
  assert.equal(learnerScreens,2);
  assert.equal(proposals[0].turn,1);
  assert.deepEqual(displayRetirements(lesson.turns),[{confirmed:1,retired:2}]);
  for (const corrupt of [
    l => l.turns[2].earlierScreens=[],
    l => l.turns[2].seen=l.turns[0].frame,
    l => l.turns[1].words="Changed prompt",
    l => l.turns[1].version=2,
    l => l.turns[0].frame="../unexpected.png",
    l => l.saved.pop(),
    l => l.journal=[],
    l => l.context=[{text:"Display unconfirmed"}],
    l => l.shutdown=false,
  ]) {
    const copy = structuredClone(lesson);
    corrupt(copy);
    assert.throws(()=>audit(copy));
  }
  assert.throws(()=>audit(lesson,{...result,network:{...result.network,blocked:1}}));
  assert.throws(()=>audit(lesson,{...result,network:{...result.network,responsePosts:2}}));
  assert.throws(()=>audit(lesson,{...result,attachments:2}));
  const refs = evidencePacket(root,spec,lesson);
  assert.deepEqual(refs.visualTurns,[1]);
  assert.equal(refs.timeline[0].screen,join(root,lesson.turns[0].frame));
});

test("comparison links point to real turns, escape speech and omit private role packets",t=>{
  const { root,spec,lesson,result } = example(t);
  const quality = {
    scores:Object.fromEntries(Object.keys(teachingRubric).map(k=>[k,1])),
    decisions:[{turn:1,trigger:"proactive",effect:"neutral",evidence:"Removed before the answer."}],
    findings:[{turns:[2],evidence:"Question was visible."},{turns:[1,3],evidence:"A response followed."}],
    nextChange:"Ask for a reason.",missedVisuals:[],unnecessaryVisuals:[],leakage:[],
  };
  const stopped = {completed:true,network:result.network};
  for (const [file,body] of Object.entries({quality,scenario:spec,lesson,result,stopped})) write(join(root,file+".json"),body);
  const path = join(root,"report.html");
  report(["probe"],path);
  const html = readFileSync(path,"utf8");
  assert.doesNotMatch(html,/<script|prompt token|https?:\/\/|file:\/\//u);
  assert.match(html,/&lt;script&gt;/u);
  assert.equal(html.match(/data:image\/png;base64/g)?.length,2);
  for (const [,anchor] of html.matchAll(/href="#([^"]+)"/gu)) assert.ok(html.includes('id="'+anchor+'"'));
  assert.throws(()=>report(["probe"],path));
  write(join(root,"run.json"),{complete:false,results:[{name:"probe",scenario:"example",passed:true}]});
  assert.throws(()=>expand(["probe"]));
});

test("technical replay cannot improvise a missing turn or apply a proposal to different work",async t=>{
  const { root,lesson } = example(t);
  const create = () => replayExchange({slot:"probe",root,lesson});
  const first = { transcript:[] };
  const planner = { input:[{ content:'{"validationIssues":[]}' }] };
  const mismatch = create();
  await assert.rejects(mismatch.ask("learner",first),/sequence changed/);
  const changed = create();
  await changed.ask("tutor-1",first);
  await assert.rejects(changed.ask("planner-1",{ input:[] }),/context/);
  const exchange = create();
  assert.equal((await exchange.ask("tutor-1",first)).action,"delegate");
  assert.equal((await exchange.ask("planner-1",planner)).mode,"create");
  const seen = [{role:"tutor",words:"Consider this."}];
  assert.equal((await exchange.ask("tutor-1",{transcript:seen})).words,"Why?");
  seen.push({role:"tutor",words:"Why?"});
  assert.equal((await exchange.ask("learner",{transcript:seen})).words,"An idea.");
  const output = join(root,"result");
  mkdirSync(output);
  exchange.verify(output,lesson);
  assert.equal(JSON.parse(readFileSync(join(output,"replay.json"))).matched,true);
  const different = structuredClone(lesson);
  different.turns[0].delivery = "failed";
  assert.throws(()=>exchange.verify(root,different),/diverged/);
  assert.equal(JSON.parse(readFileSync(join(root,"replay.json"))).differences[0].turn,1);
  await assert.rejects(exchange.ask("planner-1",planner),/sequence changed/);
});

test("short keys can appear in paths, IDs and genuine answers without exposing a marking key",async ()=>{
  const { participantInput } = await import("./participant.mjs");
  const { pulse } = JSON.parse(readFileSync(new URL("./scenarios.json",import.meta.url)));
  const visible = { profile:pulse.profile, screenshot:"/example/4/1-12-view.png",earlierScreens:["/4.png"],transcript:[] };
  assert.equal(participantInput(visible,pulse),visible);
  assert.throws(()=>participantInput({ ...visible,profile:{ ...visible.profile,knowledge:"Answer: 4" } },pulse));
  assert.throws(()=>participantInput({ updates:[{text:'{"answerKey":"4"}'}] },pulse));
  assert.throws(()=>participantInput({ updates:[{text:'Current material {"answer":"12"}'}] },pulse));
  assert.throws(()=>participantInput({ input:[{text:pulse.criteria[1]}] },pulse));
  const history = [{ role:"learner",words:"4" }];
  assert.throws(()=>participantInput({ ...visible,transcript:history },pulse));
  const next = { input:[{ content:'{"id":"4","conversation":[{"text":"4"}]}' }] };
  assert.equal(participantInput(next,pulse,history),next);
  assert.throws(()=>participantInput({input:[{answer:4}]},pulse,history));
});

test("a stale drawing records only state flags from the matching synthetic owner",async ()=>{
  const {changedConversation} = await import("./visual-trace.mjs");
  const input = {
    boardID:"fake-board-id",streamID:"fake-stream",phraseID:"fake-phrase",expectedVersion:2,
    revision:1,promptVersion:1,sketchControls:true,receiptToken:"fake-receipt",
  };
  const request = { knowledgeUserID:"test-owner",params:{sessionID:"test-session"},body:input };
  const state = {
    current:{board:{id:input.boardID},prompt:{version:1},draft:""},settings:{sourceIDs:[]},
    history:[{role:"tutor",text:"private caption",version:2,live:{
      phraseID:input.phraseID,streamID:input.streamID,revision:1,promptVersion:1,
    }}],voiceDisplay:{boardID:input.boardID,promptVersion:1,version:2,retired:true},
  };
  let owner;
  const pool = { query:async (_,params) => { owner=params; return {rows:[{version:2,state}]}; } };
  const flags = await changedConversation(pool,request);
  assert.deepEqual(owner,["test-owner","test-session"]);
  assert.deepEqual(flags,{available:true,stillRejected:true,expected:2,saved:2,observations:["retired"]});
  assert.doesNotMatch(JSON.stringify(flags),/private|fake-|test-/u);
  state.voiceDisplay.retired = false;
  assert.equal((await changedConversation(pool,request)).stillRejected,false);
  assert.deepEqual(await changedConversation({query:async()=>({rows:[]})},request),{available:false});
  assert.deepEqual(await changedConversation({query:async()=>{throw Error("private");}},request),{available:false});
});

test("a failed launch closes every role even before the first packet",async t=>{
  const root = mkdtempSync(join(tmpdir(),"tutor-closed-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  write(join(root,"failed.json"),{failed:true});
  for (const role of ["tutor-1","learner","planner-1","evaluator"]) {
    assert.deepEqual(await next(root,role,0),{closed:true});
  }
});
