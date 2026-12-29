import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { courseInput, replayOpening } from "./course-input.mjs";
import { originalKey, readManifest, startImportedSession } from "./imported.mjs";
import { readOptions } from "./options.mjs";
import { participantInput } from "./participant.mjs";
import { evidencePacket } from "./quality.mjs";
import { strategyPairs } from "./report.mjs";
import { scenario } from "./scenario.mjs";

import examples from "./imports.json" with {type:"json"};
const course = examples.pear;

function temp(t) {
  const root = mkdtempSync(join(tmpdir(),"tutor-import-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return realpathSync(root);
}

test("imported cases opt in explicitly, require pinned local files and reject teaching overrides",t=>{
  const root = temp(t);
  const config = join(root,"cases.json");
  writeFileSync(config,JSON.stringify({fruit:course}));
  const args = ["--config",config,"--validate","fruit"];
  assert.throws(()=>readOptions([...args,"--lab"]),/--imports/);
  assert.throws(()=>readOptions([...args,"--imports",root]),/--lab/);
  const parsed = readOptions([...args,"--lab","--imports",root]);
  assert.deepEqual(parsed.validate,[{id:"fruit",course}]);
  for (const change of [
    c=>c.lesson.prompt="Override",c=>c.lesson.quote="Idealized",c=>c.resource.explanation="Injected",
    c=>c.import.manifest="../pear.json",c=>c.import.script="Run",c=>delete c.resource.transfer,
    c=>c.profile.knowledge=c.resource.transfer.answer,
  ]) {
    const bad = structuredClone(course);
    change(bad);
    assert.throws(()=>scenario.parse(bad));
  }
  const folder = join(root,"data");
  const file = course.import.manifest;
  mkdirSync(folder);
  const manifest = {files:[{path:config}],replay:join(folder,"recording"),pin:"0".repeat(64)};
  mkdirSync(manifest.replay);
  function read(value) {
    writeFileSync(join(folder,file),JSON.stringify(value));
    return readManifest(folder,file);
  }
  assert.throws(()=>read(manifest),/inside/);
  symlinkSync(config,join(folder,"source"));
  assert.throws(()=>read({...manifest,files:[{path:join(folder,"source")}]}),/inside/);
  manifest.files[0].path = join(folder,file);
  assert.throws(()=>read({...manifest,pin:undefined}),/Pin/);
  assert.deepEqual(read(manifest),manifest);
});

test("observers see the real course material without import labels or hidden paths", t=>{
  const root = temp(t);
  const source = id=>({courseSources:{proof:id,readings:[{id,parts:[{sourceID:id,text:"Color varies."}]}]}});
  const input = id=>[{role:"user",content:[
    {type:"input_text",text:JSON.stringify(source(id))},
    {type:"input_image",image_url:"data:image/jpeg;base64,/9j/2Q=="},
  ]}];
  const opening = {input:input("one")};
  const exposed = courseInput(root,opening.input,true);
  const packet = evidencePacket(root,{course},{task:"First question",imported:{task:"First question"},
    opening,finished:true,shutdown:true,context:[],journal:[],saved:[],turns:[]});
  assert.deepEqual(packet.scenario.opening,exposed);
  assert.doesNotMatch(JSON.stringify(packet),/orchard|pear\.json|Pear ripeness|input_image.*base64/u);
  participantInput({input:exposed},course);
  for (const secret of [...course.criteria,...Object.values(course.resource.transfer)]) {
    assert.throws(()=>participantInput({input:[{text:JSON.stringify({reading:secret})}]},course),/Withheld/);
  }
  const same = courseInput(root,input("two"));
  assert.deepEqual(replayOpening({input:exposed}),replayOpening({input:same}));
  same[0].content[0].text = same[0].content[0].text.replace("varies","never varies");
  assert.notDeepEqual(replayOpening({input:exposed}),replayOpening({input:same}));
  writeFileSync(join(root,"course.jpg"),"replaced");
  assert.throws(()=>courseInput(root,opening.input),/Changed/);
  assert.throws(()=>courseInput(root,[{content:[{type:"input_image",image_url:"https://example.invalid"}]}]),/Unexpected/);
});

test("match imports by ordered originals, intent and learner controls regardless of concept names or openings",()=>{
  const sha256 = "a".repeat(64), readingPages = {first:2,last:3,total:4};
  assert.equal(originalKey({sha256}),sha256);
  const key = originalKey({sha256,readingPages});
  assert.match(key,/^[a-f0-9]{64}$/u);
  assert.equal(key,originalKey({sha256,readingPages:{total:4,last:3,first:2}}));
  const row = arm=>({
    run:arm,device:"tablet",result:{learnerBudget:4},state:{initial:{attention:3}},
    spec:{id:arm,course:{...structuredClone(course),import:{arm,concept:arm,manifest:arm+".json"}},
      lab:{strategy:"standard",seed:3,dynamics:{speed:0}}},
    lesson:{task:arm,imported:{digest:arm,originals:[key,"second"]}},
    rating:{scores:{diagnosis:1}},panel:{final:{transfer:{outcome:"partial"}}},
  });
  const a = row("a"), b = row("b");
  assert.deepEqual(strategyPairs([b,a]).map(pair=>pair.importArms),[["a","b"]]);
  for (const change of [
    r=>r.lesson.imported.originals[0]=sha256,
    r=>r.lesson.imported.originals[0]=originalKey({sha256:"b".repeat(64),readingPages}),
    ...[{first:1},{last:4},{total:5}].map(change=>r=>{
      r.lesson.imported.originals[0]=originalKey({sha256,readingPages:{...readingPages,...change}});
    }),
    r=>r.lesson.imported.originals.reverse(),r=>r.spec.course.lesson.title="Different lesson",
    r=>r.spec.course.profile.goal="Other",r=>r.spec.course.resource.transfer.answer="Changed key",
    r=>r.spec.course.criteria=[],r=>r.spec.lab.strategy="faded",r=>r.spec.lab.dynamics.speed++,
    r=>r.spec.lab.seed++,r=>r.device="phone",r=>r.state.initial.attention++,r=>r.result.learnerBudget++,
  ]) {
    const other = structuredClone(b);
    change(other);
    assert.deepEqual(strategyPairs([a,other]),[]);
  }
});

test("reading selection follows source-filtered visible rows and sends only the stored edition",async ()=>{
  const materials = [
    {id:"wrong",sourceIDs:["other","one"],lesson:true,title:"Exact"},
    {id:"unavailable",sourceIDs:["one"],lesson:false,title:"Exact"},
    {id:"first",sourceIDs:["one"],lesson:true,title:"Duplicate",version:"edition"},
    {id:"second",sourceIDs:["one"],lesson:true,title:"Duplicate ",version:"edition-2"},
    {id:"third",sourceIDs:["one"],lesson:true,title:"Exact ",version:"edition-3"},
  ];
  const fixture = {subjectId:"subject",imports:[{sourceID:"other"},{sourceID:"one"}],api:async(path,payload)=>{
    if (path === "/subjects/subject/snapshot") return {materials};
    assert.equal(path,"/subjects/subject/tutor/sessions");
    for (const key of ["conceptID","topicID","objectiveID","gapCriterionID"]) assert.equal(payload[key],null);
    assert.deepEqual(payload.sourceIDs,[]);
    assert.equal(payload.question,"");
    assert.equal(payload.mode,"topic");
    assert.ok(!payload.guidedTopic && !payload.continueFrom);
    return payload.reading;
  }};
  const select = reading=>scenario.parse({...course,import:{arm:"a",manifest:"a.json",reading}});
  const execute = reading=>startImportedSession(null,fixture,"ignored",select({source:2,...reading}).import);
  assert.deepEqual(await execute({position:1}),{id:"first",version:"edition"});
  assert.deepEqual(await execute({title:"Exact"}),{id:"third",version:"edition-3"});
  assert.equal(select({position:1}).import.reading.source,1);
  await assert.rejects(execute({title:"Duplicate"}),/exactly one/);
  await assert.rejects(execute({position:4}),/exactly one/);
  await assert.rejects(execute({position:1,source:3}),/uploaded source/);
  for (const bad of [{},{position:0},{title:"x",position:1},{id:"first",version:"edition"}]) assert.throws(()=>select(bad));
  assert.throws(()=>scenario.parse({...course,import:{...course.import,reading:{position:1}}}));
});
