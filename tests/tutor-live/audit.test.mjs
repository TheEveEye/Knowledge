import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { auditSession } from "./audit.mjs";
import { dynamicsConfig, planTurn } from "./dynamics.mjs";
import { inbox, next, runFolder, write } from "./exchange.mjs";
import { inkFormat } from "./ink.mjs";
import { createLearnerState } from "./learner-state.mjs";
import { displayRetirements, evidencePacket, teachingRubric } from "./quality.mjs";
import { expand, report } from "./report.mjs";
import { replayExchange } from "./replay.mjs";
import { colorLoss } from "./screens.mjs";

// Exercise evidence integrity independently of the simulator. The small
// generated frames here are never used as lesson observations.
function example(t) {
  const prior = process.cwd();
  const temp = mkdtempSync(join(tmpdir(),"tutor-audit-"));
  process.chdir(temp);
  t.after(() => { process.chdir(prior); rmSync(temp,{recursive:true,force:true}); });
  const root = runFolder("probe");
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
  const journal = [{role:"tutor",text:"Consider this. Why?",version:3},{role:"student",text:"An idea.",version:4}];
  const lesson = { opening,turns,saved,journal,attempts:[{mode:"create"}],
    initialVersion:1,finalVersion:5,finished:true,shutdown:true,task:course.lesson.prompt,context };
  const network = { blocked:0,postgresConnectAttempts:1,loopbackListens:1,livePosts:1,responsePosts:1 };
  const result = { mode:"single",scenario:spec.id,finished:true,turns:3,tutor:2,learner:1,learnerBudget:2,
    delegations:1,confirmed:1,failures:0,plans:1,attachments:0,audio:"unavailable",network };
  return { root,spec,lesson,result,decision };
}

test("lab reconciles dropped captions, private memory, sharing and one separate probe",t=>{
  const { root,spec,lesson,result,decision } = example(t);
  const dynamics = dynamicsConfig({seed:11,tutor:{dropRate:1},student:{degradeRate:1,repeatRate:1}});
  spec.lab = {seed:11,dynamics,strategy:"standard"};
  spec.device = "iPad";
  spec.course.resource = {transfer:{prompt:"A new question?",answer:"A withheld key."}};
  const state = createLearnerState(spec.course.profile,11);
  const [first,second,learner] = lesson.turns;
  const edit = (role,name,change) => {
    const path = join(inbox(root,role),name+".json");
    const item = JSON.parse(readFileSync(path));
    change(item);
    writeFileSync(path,JSON.stringify(item));
  };
  first.dynamics = planTurn(0,first,dynamics);
  second.dynamics = planTurn(first.dynamics.nextSent,second,dynamics);
  first.version = second.version = 1;
  edit("tutor-1","002.input",p=>p.input.transcript=[]);
  edit("learner","001.input",p=>Object.assign(p.input,{transcript:[],state:state.prompt(),inkFormat}));
  const observation = { evidence:{source:"learner",quote:"Unsupported claim."},confidence:"up" };
  edit("learner","001.output",p=>Object.assign(p.value,{action:"share",observation}));
  Object.assign(learner,{action:"share",version:2,frame:"frames/1-03-view.png",
    ink:{id:"87b31de1-f33b-43f3-a093-475ea4df5bd2",before:1,after:1,width:800,height:900,sharing:true},
    dynamics:planTurn(second.dynamics.nextSent,{...learner,role:"student"},dynamics)});
  learner.startMs = learner.dynamics.startMs;
  learner.endMs = learner.dynamics.endMs;
  state.record({...learner,transcript:[]},observation);
  const words = learner.dynamics.heard;
  assert.notEqual(words,learner.words);
  lesson.journal = [{role:"student",text:words,version:2}];
  lesson.saved = [lesson.saved[0],lesson.saved[1],{version:3,action:"finish"}];
  lesson.finalVersion = 3;
  const sharedPage = join(root,"shared","4.png");
  mkdirSync(join(root,"shared"));
  const transcript = [{role:"learner",words}];
  const wait = {index:4,role:"tutor",frame:"frames/1-04-view.png",version:2,
    ...decision("tutor-1",3,{transcript,sharedPage,updates:[]},{action:"wait"})};
  wait.dynamics = planTurn(learner.dynamics.nextSent,wait,dynamics);
  for (const path of [sharedPage,join(root,learner.frame),join(root,wait.frame)]) {
    writeFileSync(path,createCanvas(4,4).toBuffer("image/png"));
  }
  transcript.push({role:"tutor",action:"wait"});
  const finish = {index:5,role:"learner",seen:wait.frame,earlierScreens:[learner.frame],
    ...decision("learner",2,{transcript,screenshot:join(root,wait.frame),earlierScreens:[join(root,learner.frame)],
      state:state.prompt()},{action:"finish"})};
  state.record({...finish,transcript});
  lesson.turns.push(wait,finish);
  Object.assign(result,{turns:5,tutor:3,learner:2});
  write(join(root,"learner-state.json"),state.snapshot());
  const prompt = spec.course.resource.transfer.prompt;
  const response = decision("learner",3,{kind:"transfer",prompt,format:[]},{action:"finish"});
  write(join(root,"panel.json"),{transfer:{prompt,response}});
  const audit = (l=lesson) => auditSession(root,spec,l,result);
  assert.equal(audit().screens,4);
  for (const corrupt of [
    l=>l.turns[2].dynamics.packets.pop(),
    l=>l.turns[2].endMs++,
    l=>l.turns[2].dynamics.heard=learner.words,
    l=>l.journal[0].text=learner.words,
    l=>l.turns[2].ink.sharing=false,
    l=>l.turns[2].observation=observation,
    l=>delete l.turns[2].frame,
    l=>delete l.turns[3].dynamics,
  ]) {
    const copy = structuredClone(lesson);
    corrupt(copy);
    assert.throws(()=>audit(copy));
  }
  edit("tutor-1","002.input",p=>p.input.sharedPage=sharedPage);
  assert.throws(()=>audit(),/sharing receipt/);
  edit("tutor-1","002.input",p=>delete p.input.sharedPage);
  edit("learner","003.input",p=>p.input.answer=spec.course.resource.transfer.answer);
  assert.throws(()=>audit());
  edit("learner","003.input",p=>delete p.input.answer);
  edit("learner","002.input",p=>p.input.state.state.confidence=0);
  assert.throws(()=>audit(),/private state/);
  edit("learner","002.input",p=>p.input.state=state.prompt());
  edit("learner","001.output",p=>p.value.observation.confidence="down");
  assert.throws(()=>audit(),/trajectory/);
});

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
    l => l.saved.splice(1,1),
    l => l.journal[0].text="Why?",
    l => l.journal[0].text="Consider this. Consider this. Why?",
    l => l.journal[0].role="student",
    l => l.journal.pop(),
    l => l.context=[{text:"Display unconfirmed"}],
    l => l.shutdown=false,
  ]) {
    const copy = structuredClone(lesson);
    corrupt(copy);
    assert.throws(()=>audit(copy));
  }
  assert.throws(()=>audit(lesson,{...result,network:{...result.network,blocked:1}}));
  assert.throws(()=>audit(lesson,{...result,network:{...result.network,responsePosts:2}}));
  for (const key of ["attachments","failures","confirmed","delegations"]) {
    assert.throws(()=>audit(lesson,{...result,[key]:2}));
  }
  const split = structuredClone(lesson);
  split.journal.splice(0,1,{role:"tutor",text:"Consider this.",version:2},{role:"tutor",text:"Why?",version:3});
  audit(split);
  const refs = evidencePacket(root,spec,lesson);
  assert.deepEqual(refs.visualTurns,[1]);
  assert.equal(refs.timeline[0].screen,join(root,lesson.turns[0].frame));
});

test("a same-named frame from another session cannot stand in for what this learner saw",t=>{
  const { root,spec,lesson,result } = example(t);
  const input = join(inbox(root,"learner"),"001.input.json");
  const packet = JSON.parse(readFileSync(input));
  packet.input.screenshot = join(root,"..","wrong-slot",lesson.turns[1].frame);
  writeFileSync(input,JSON.stringify(packet));
  assert.throws(()=>auditSession(root,spec,lesson,result),/another slot/);
});

test("comparison links point to real turns, escape speech and omit private role packets",async t=>{
  const { root,spec,lesson,result } = example(t);
  const quality = {
    scores:Object.fromEntries(Object.keys(teachingRubric).map(k=>[k,1])),
    decisions:[{turn:1,trigger:"proactive",effect:"neutral",evidence:"Removed before the answer."}],
    findings:[{turns:[2],evidence:"Question was visible."},{turns:[1,3],evidence:"A response followed."}],
    reasoning:[1,2].map(turn=>({turn,kind:"neither",evidence:"Invites a response."})),
    nextChange:"Ask for a reason.",missedVisuals:[],unnecessaryVisuals:[],leakage:[],
  };
  const stopped = {completed:true,network:result.network};
  for (const [file,body] of Object.entries({quality,scenario:spec,lesson,result,stopped})) write(join(root,file+".json"),body);
  const dir = inbox(root,"evaluator");
  mkdirSync(dir);
  const packet = { id:1,role:"evaluator",input:evidencePacket(root,spec,lesson) };
  write(join(dir,"001.input.json"),packet);
  write(join(dir,"001.output.json"),{ id:1,value:quality });
  write(join(dir,"closed.json"),{ closed:true });
  const path = join(root,"report.html");
  await report(["probe"],path);
  const html = readFileSync(path,"utf8");
  const data = JSON.parse(readFileSync(join(root,"comparison.json")));
  assert.equal(data.totals.confirmed,1);
  assert.equal(data.totals.retirementNotices,1);
  assert.equal(data.totals.learnerScreens,2);
  assert.equal(data.totals.feedbackToTutor,1);
  assert.equal(data.sessions[0].visuals[0].turn,1);
  assert.doesNotMatch(JSON.stringify(data),/data:image|script>|prompt token|starting idea|Check the response/u);
  assert.doesNotMatch(html,/<script|prompt token|https?:\/\/|file:\/\//u);
  assert.match(html,/&lt;script&gt;/u);
  assert.equal(html.match(/<img width="4" height="4" loading="lazy"/gu)?.length,2);
  assert.equal(html.match(/data:image\/png;base64/g)?.length,2);
  for (const [,anchor] of html.matchAll(/href="#([^"]+)"/gu)) assert.ok(html.includes('id="'+anchor+'"'));
  await assert.rejects(()=>report(["probe"],path));
  write(join(root,"run.json"),{complete:false,results:[{name:"probe",scenario:"example",passed:true}]});
  assert.throws(()=>expand(["probe"]));
  // A modified review or evidence packet must fail even when each
  // would be structurally valid on its own.
  writeFileSync(join(root,"quality.json"),JSON.stringify({...quality,nextChange:"Alternate judgment."}));
  await assert.rejects(()=>report(["probe"],path),/Rating diverged/);
  packet.input.timeline[0].words = "A different lesson.";
  writeFileSync(join(dir,"001.input.json"),JSON.stringify(packet));
  await assert.rejects(()=>report(["probe"],path),/evidence changed in timeline/);
});

test("technical replay cannot improvise a missing turn or apply a proposal to different work",async t=>{
  const { root,lesson } = example(t);
  const create = () => replayExchange({slot:"probe",root,lesson});
  const first = { transcript:[] };
  const planner = { input:[{ content:'{"validationIssues":[]}' }] };
  const lab = replayExchange({slot:"probe",root,lesson,spec:{lab:{}}});
  await assert.rejects(lab.ask("tutor-1",{...first,sharedPage:"unexpected.png"}),/Different page sharing/);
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
  lesson.turns[2].ink = {before:0,after:1,width:800,height:900,sharing:false};
  for (const dimension of ["width","height"]) {
    const resized = structuredClone(lesson);
    resized.turns[2].ink[dimension]++;
    const changed = join(output,dimension);
    mkdirSync(changed);
    assert.throws(()=>exchange.verify(changed,resized),/diverged/);
    assert.equal(JSON.parse(readFileSync(join(changed,"replay.json"))).differences[0].turn,3);
  }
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

test("the paper check distinguishes loss before reply from changed chrome, a new page and normal clearing",async t=>{
  const root = mkdtempSync(join(tmpdir(),"tutor-paper-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for (const height of [150,218]) {
    const canvas = createCanvas(100,height);
    const c = canvas.getContext("2d");
    const save = name => writeFileSync(join(root,name),canvas.toBuffer("image/png"));
    c.fillStyle = "white";
    c.fillRect(0,0,100,height);
    save("blank.png");
    c.fillStyle = "red";
    c.fillRect(0,0,100,15);
    save("header.png");
    c.fillStyle = "blue";
    c.fillRect(30,Math.floor(height/2),30,10);
    save("work.png");
    const a = { index:1,role:"tutor",delivery:"confirmed",frame:"work.png" };
    const b = { index:2,role:"tutor",frame:"blank.png" };
    const test = (...turns) => colorLoss(root,turns);
    assert.deepEqual(await test(a,b),[{confirmed:1,observed:2,before:300,after:0}]);
    assert.deepEqual(await test({...a,frame:"header.png"},b),[]);
    assert.deepEqual(await test(a,{...b,frame:"work.png"}),[]);
    assert.deepEqual(await test(a,{...b,delivery:"confirmed"}),[]);
    assert.deepEqual(await test(a,{role:"learner"},b),[]);
  }
});

test("flag partial loss of pen marks on the same paper, including when a stroke was added",async t=>{
  const { inkLoss } = await import("./screens.mjs");
  const root = mkdtempSync(join(tmpdir(),"tutor-ink-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const canvas = createCanvas(200,300);
  const c = canvas.getContext("2d");
  const save = name => writeFileSync(join(root,name),canvas.toBuffer("image/png"));
  c.fillStyle = "white";
  c.fillRect(0,0,200,300);
  c.fillStyle = "#b54dda";
  c.fillRect(40,0,30,10); // chrome
  save("blank.png");
  c.fillRect(110,119,50,12);
  save("half.png");
  c.fillRect(20,119,50,12);
  save("both.png");
  const a = {index:1,action:"ink",ink:{before:0,after:2},paper:{version:3},frame:"both.png"};
  const b = {index:2,action:"say",paper:{version:3},frame:"half.png"};
  const check = next => inkLoss(root,[a,next]);
  assert.deepEqual(await check(b),[{reference:1,observed:2,before:1200,after:600}]);
  assert.equal((await check({...b,action:"ink",ink:{before:2,after:3}})).length,1);
  assert.equal((await check({...b,frame:"blank.png"}))[0].after,0);
  assert.deepEqual(await check({...b,paper:{version:4}}),[]);
  assert.deepEqual(await check({...b,frame:"both.png"}),[]);
  for (const action of ["clear","undo","redo","erase"]) {
    assert.deepEqual(await check({...b,action,ink:{before:2,after:1}}),[]);
  }
  assert.deepEqual(await inkLoss(root,[{...a,ink:undefined},b]),[]);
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

test("guided Live handoff follows the persisted successor and audits both sides of the boundary",async t=>{
  const {readVisit,speechVersion,visitTurns} = await import("./visit.mjs");
  const {root,spec,lesson,result} = example(t);
  const fixture = {userId:"owner",subjectId:"subject",sessionId:"origin"};
  const first = {id:"origin",version:4,finished:true,successor:"second",
    state:{history:[{...lesson.journal[0],live:{endMs:100}}]}};
  const second = {id:"second",version:1,finished:false,state:{liveRoot:"origin",history:[]}};
  const sessions = [second,first];
  const receipts = ["start","live","live","finish","start","live","finish"].map((action,i)=>({
    action,session_id:i<4?"origin":"second",version:i<4?i+1:i-3,payload:i===3?{nextSessionID:"second"}:{},
  }));
  const pool = {async query(sql,params){
    assert.deepEqual(params.slice(0,2),[fixture.userId,fixture.subjectId]);
    return {rows:Array.isArray(params[2])?receipts:sessions};
  }};
  const read = ()=>readVisit(pool,fixture);
  const active = await read();
  assert.equal(active.finished,false);
  assert.equal(active.version,5);
  assert.equal(speechVersion(active,"tutor",100),3);
  assert.equal(speechVersion(active,"student",100),undefined);
  second.finished = true;
  second.version = 3;
  second.state.history.push({...lesson.journal[1],version:2,live:{endMs:200}});
  const final = await read();
  assert.equal(final.finished,true);
  lesson.finalVersion = final.version;
  lesson.turns[2].version = speechVersion(final,"student",200);
  assert.equal(lesson.turns[2].version,6);
  lesson.journal = final.history;
  lesson.saved = await visitTurns(pool,fixture,final.steps);
  auditSession(root,spec,lesson,result);
  receipts[3].payload.nextSessionID = "unrelated";
  await assert.rejects(visitTurns(pool,fixture,final.steps),/Changed handoff/);
  first.successor = "missing";
  await assert.rejects(read(),/Broken Live handoff/);
  first.successor = first.id;
  await assert.rejects(read(),/Broken Live handoff/);
  first.successor = second.id;
  second.state.liveRoot = "another";
  await assert.rejects(read(),/Broken Live handoff/);
});
