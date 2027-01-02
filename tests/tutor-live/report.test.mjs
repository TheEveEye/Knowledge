import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createExchange, inbox, runFolder, write } from "./exchange.mjs";
import { createLearnerState } from "./learner-state.mjs";
import { dynamicsConfig, planTurn } from "./dynamics.mjs";
import { runPanel } from "./panel.mjs";
import { teachingRubric } from "./quality.mjs";
import { paperChanges, report, strategyPairs } from "./report.mjs";

test("a change of paper flags existing work once and ignores cleared ink",()=>{
  const turn = (index,version,after)=>({index,paper:{version},ink:after===undefined?undefined:{after}});
  const turns = [turn(1,1,3),turn(2,1),turn(3,4),turn(4,5),turn(5,5,8),turn(6,5,0),turn(7,6)];
  assert.deepEqual(paperChanges(turns),[{turn:1,version:1,strokes:3,changed:3,to:4}]);
});

test("match repeats once per contrast, independently of scores and file order",()=>{
  const row = (run,strategy,diagnosis)=>({
    run,device:"tablet",result:{learnerBudget:4},state:{initial:{attention:3}},
    spec:{id:"case",course:{profile:"same"},lab:{strategy,seed:3,dynamics:{speed:0}}},
    rating:{scores:{diagnosis,visualUse:null}},panel:{final:{transfer:{outcome:"partial"}}},
  });
  const a = row("a","standard",2), b = row("b","contrast",1), c = row("c","faded",0);
  const pairs = strategyPairs([c,row("d","standard",1),b,a,{spec:{}}]);
  assert.deepEqual(pairs.map(p=>[p.from,p.to,p.deltas.diagnosis]),[["a","b",-1],["a","c",-2],["b","c",-1]]);
  assert.equal(pairs[0].deltas.visualUse,null);
  const handback = strategyPairs([row("h","handback",2),a]);
  assert.deepEqual(handback.map(p=>[p.from,p.to]),[["a","h"]]);
  for (const change of [
    v=>v.spec.id="other",v=>v.spec.course.profile="other",v=>v.spec.lab.seed++,
    v=>v.spec.lab.dynamics.speed++,v=>v.state.initial.attention++,v=>v.device="phone",v=>v.result.learnerBudget++,
  ]) {
    const other = structuredClone(b);
    change(other);
    assert.deepEqual(strategyPairs([a,other]),[]);
  }
});

// Synthetic records exercise the offline report reader, never app behavior.
for (const imported of [false,true]) test(imported
  ? "imported sessions keep scoped evidence verifiable from another build without leaking arm labels"
  : "lab HTML verifies the panel and keeps private text out of comparison JSON",async t=>{
  const prior = process.cwd(), temp = mkdtempSync(join(tmpdir(),"tutor-report-"));
  process.chdir(temp);
  t.after(()=>{process.chdir(prior);rmSync(temp,{recursive:true,force:true});});
  if (imported) {
    mkdirSync(".data/outputs",{recursive:true});
    mkdirSync("evidence");
    symlinkSync(realpathSync("evidence"),".data/outputs/tutor-live");
  }
  const root = runFolder("example");
  const frame = "frames/1-01-view.png";
  mkdirSync(join(root,"frames"),{recursive:true});
  writeFileSync(join(root,frame),createCanvas(4,4).toBuffer("image/png"));
  function record(role,id,input,value) {
    const dir = inbox(root,role);
    mkdirSync(dir,{recursive:true});
    const stem = join(dir,String(id).padStart(3,"0"));
    write(stem+".input.json",{role,id,input});
    write(stem+".output.json",{id,value});
    return value;
  }
  const {end} = createExchange(root);
  const profile = {goal:"practice",knowledge:"unsure",behaviour:"quiet"};
  const transfer = {prompt:"A fresh task",answer:"Private key"};
  const course = {profile,lesson:{title:"Example",prompt:"Why?",quote:"Quote"},criteria:[],
    resource:{transfer,application:{prompt:"Try this"}}};
  if (imported) {
    course.import = {arm:"trial",manifest:"trial.json"};
    course.lesson = {title:"Example"};
    course.resource = {transfer};
  }
  const dynamics = dynamicsConfig({seed:1,speed:0});
  const spec = {id:"example",course,device:"tablet",lab:{strategy:"standard",seed:1,dynamics}};
  const memory = createLearnerState(profile,1);
  const opening = {instructions:"private instruction",input:["first"],transcript:[],updates:[]};
  if (imported) opening.input = [{content:[{type:"input_text",text:JSON.stringify({courseSources:{
    readings:[{title:"Source",parts:[{role:"context",text:"A <script>source</script>."}]}],
  }})}]}];
  const first = {index:1,role:"tutor",frame,version:2,
    ...record("tutor-1",1,opening,{action:"say",words:"Why?"})};
  first.dynamics = planTurn(0,first,dynamics);
  const transcript = [{role:"tutor",words:first.words}];
  const second = {index:2,role:"learner",seen:frame,version:3,
    ...record("learner",1,{transcript,profile,state:memory.prompt(),screenshot:join(imported?realpathSync(root):root,frame)},
      {action:"say",words:"My reason."})};
  second.dynamics = planTurn(first.dynamics.nextSent,{...second,role:"student"},dynamics);
  for (const turn of [first,second]) {
    turn.startMs = turn.dynamics.startMs;
    turn.endMs = turn.dynamics.endMs;
  }
  memory.record({...second,transcript});
  end("tutor-1");
  end("planner-1");
  const trajectory = memory.snapshot();
  const lesson = {opening,turns:[first,second],task:"Why?",context:[],attempts:[],finished:true,shutdown:true,
    journal:[{role:"tutor",text:first.words,version:2},{role:"student",text:second.words,version:3}],
    initialVersion:1,finalVersion:4,saved:[1,2,3,4].map(version=>({version,action:version===4?"finish":"live"}))};
  const network = {blocked:0,loopbackListens:1,postgresConnectAttempts:1,livePosts:1,responsePosts:0};
  if (imported) {
    network.responsePosts = 6;
    lesson.imported = {digest:"a".repeat(64),originals:["b".repeat(64)],pinned:2,responsePosts:6,
      task:lesson.task,objective:"Evaluate evidence"};
  }
  const result = {mode:"single",scenario:spec.id,finished:true,turns:2,tutor:1,learner:1,learnerBudget:2,
    delegations:0,confirmed:0,failures:0,plans:0,attachments:0,audio:"unavailable",network};
  const ref = {turns:[1,2],evidence:"<reasoning>"};
  const map = value=>Object.fromEntries(Object.keys(teachingRubric).map(k=>[k,k==="visualUse"?null:value]));
  const quality = {reasoning:[{turn:1,kind:"teaching",evidence:"Explained <idea>."}],scores:map(1),findings:[ref,ref],decisions:[],leakage:[],missedVisuals:[],unnecessaryVisuals:[],
    nextChange:"Ask for another example."};
  const exchange = {end,async ask(role,input){
    if (role==="learner") return record(role,2,input,{action:"say",words:"<script>try</script>"});
    if (imported) assert.doesNotMatch(JSON.stringify(input),/trial|manifest/);
    const vote = {...quality,axes:map(ref),transfer:{...ref,outcome:"partial"}};
    if (role==="evaluator-2") vote.transfer.outcome="incorrect";
    if (role==="adjudicator") vote.resolutions={transfer:ref};
    return record(role,1,input,vote);
  }};
  const panel = await runPanel({root,course,lesson,exchange,transfer,trajectory});
  for (const [k,v] of Object.entries({panel,"learner-state":trajectory,quality,scenario:spec,lesson,result,
    stopped:{completed:true,network}})) write(join(root,k+".json"),v);
  if (imported) {
    const shared = realpathSync(root+"/..");
    mkdirSync("other/.data/outputs",{recursive:true});
    process.chdir("other");
    symlinkSync(shared,".data/outputs/tutor-live");
  }
  const path = join(root,"report.html");
  await report(["example"],path);
  const html = readFileSync(path,"utf8"), data = readFileSync(join(root,"comparison.json"),"utf8");
  assert.match(html,/&lt;script&gt;try/);
  assert.doesNotMatch(html,/<script>|private instruction/);
  assert.match(html,/Explained &lt;idea&gt;/);
  assert.deepEqual(JSON.parse(data).sessions[0].tutorMoves,[{turn:1,kind:"teaching"}]);
  assert.doesNotMatch(data,/reasoning|script>|Private key|private instruction|My reason/);
  assert.deepEqual(JSON.parse(data).agreement,{sessions:1,adjudicated:1,transferMatches:0,axisMatches:8,axes:8,bothUnscored:1});
  assert.deepEqual(JSON.parse(data).sessions[0].lab.disagreements,["transfer"]);
  if (imported) {
    assert.match(html,/2 pinned · 1 sent to Tutor/);
    assert.match(html,/&lt;script&gt;source/);
    assert.doesNotMatch(data,/trial\.json|Evaluate evidence/);
    const {counts} = JSON.parse(data).sessions[0];
    assert.equal(counts.localImportCalls,6);
    assert.equal(counts.localPlannerCalls,0);
    assert.equal(counts.deliveredReadings,1);
  }
  const file = join(inbox(root,"evaluator-2"),"001.output.json");
  const vote = JSON.parse(readFileSync(file));
  vote.value.axes.diagnosis.evidence = "Substituted rationale";
  writeFileSync(file,JSON.stringify(vote));
  await assert.rejects(()=>report(["example"],path),/panel input|Panel result/);
});
