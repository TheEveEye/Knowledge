import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { reviewSections, singleReviewMs } from "../dist/tutor-audio-sections.js";
import { checkedObservations, observeAudio } from "../dist/tutor-audio-observer.js";
import { emptyPart, readParts, recordingBinding, sealPart } from "../dist/tutor-recording-media.js";
import { recordingBuffer } from "../dist/tutor-recording-buffer.js";
import { CredentialVault } from "../dist/ai.js";

const visit = (...durations) => ({
  subject:"Psychology", goals:[{id:1}], boards:[], moments:[], warnings:[],
  calls:durations.map((durationMs,i)=>({call:i+1,durationMs,events:[],issue:null})),
});
const signal = () => AbortSignal.timeout(5000);
const stamp = (id,call,startMs,role="learner") => ({
  id,goal:1,version:id,kind:"speech",role,call,startMs,endMs:startMs+150,text:"Sample",
});

test("short reviews stay intact and 30 minutes of reconnected speech fit three disjoint requests", () => {
  const short = visit(singleReviewMs);
  assert.equal(reviewSections(short)[0].context,short);
  for (const context of [visit(singleReviewMs+1),visit(992000),visit(1800000),visit(54321,780000,90000,875679)]) {
    const sections = reviewSections(context);
    assert.ok(sections.length>=2 && sections.length<=3);
    for (const section of sections) {
      assert.ok(section.spans.reduce((sum,c)=>sum+c.to-c.from,0)<=singleReviewMs);
    }
    for (const c of context.calls) {
      let end = 0;
      for (const s of sections.flatMap(p=>p.spans).filter(s=>s.call===c.call)) {
        assert.equal(s.from,end);
        assert.ok(s.to>s.from);
        end=s.to;
      }
      assert.equal(end,c.durationMs);
    }
  }
});

function example() {
  const context = visit(120000,872000);
  context.moments = [stamp(1,1,100),stamp(2,2,373000),stamp(3,2,378000,"tutor"),
    {...stamp(4,2,380000),kind:"shared notebook",questionMoment:3},stamp(5,2,381000)];
  context.calls[1].events.push({kind:"sharing",atMs:380000});
  const packets = reviewSections(context).map(part=>({...part,text:JSON.stringify(part.context),content:[]}));
  const frozen = {context,selection:{funding:"api",connectionID:null,model:"gpt-6.3-astra",reasoning:"low"}};
  return {packets,frozen};
}

test("two parts become one report with original timestamps, evidence and usage", async () => {
  const {packets,frozen}=example(), run={};
  assert.equal(packets[1].spans[0].from,378000);
  assert.deepEqual(packets[1].context.calls[0].events,[{kind:"sharing",atMs:2000}]);
  assert.equal(packets[1].context.moments[1].questionMoment,1);
  let sends=0;
  const ai={ async respond(_id,_model,_kind,_instructions,input,_schema,_signal,_background,_d,_t,check) {
    await check();
    const data=JSON.parse(input[0].content[0].text);
    assert.equal(data.part,sends);
    assert.equal(data.earlierFindings.length,sends-1);
    const observation={title:"Test",observation:"One contribution",goals:[1],
      moments:sends===1?[2]:[2,3],audio:[{call:1,startMs:3000,endMs:4000}]};
    return {text:JSON.stringify({observations:[observation]}),inputTokens:123,outputTokens:24,audioTokens:100};
  }};
  await observeAudio(ai,"user",frozen,packets,run,signal(),async()=>{sends++});
  assert.equal(sends,2);
  assert.deepEqual(run.observations[1].moments,[4,5]);
  assert.deepEqual(run.observations[1].audio,[{call:2,startMs:381000,endMs:382000}]);
  assert.equal(checkedObservations(JSON.stringify({observations:run.observations}),frozen.context).withheld,0);
  assert.equal(run.inputTokens,246);
  assert.equal(run.outputTokens,48);
  assert.equal(run.audioTokens,200);
});

test("a revoked second part or an invalid local timestamp can never publish a partial review", async () => {
  for(const revoke of [true,false]) {
    const {packets,frozen}=example(),run={};
    let attempts=0, dispatched=0;
    const ai={async respond(...args){
      attempts++;
      await args.at(-1)();
      dispatched++;
      return {text:JSON.stringify({observations:[{title:"Test",observation:"First",moments:[],goals:[],
        audio:[{call:1,startMs:0,endMs:attempts===1?150:500000}]}]}),inputTokens:2,outputTokens:1};
    }};
    await assert.rejects(observeAudio(ai,"user",frozen,packets,run,signal(),async()=>{
      if(revoke && attempts===2) throw Error("revoked");
    }),revoke?/revoked/:/Unmatched evidence/);
    assert.equal(attempts,2);
    assert.equal(dispatched,revoke?1:2);
    assert.equal(run.observations,undefined);
  }
});

test("encrypted live batches are bounded, lossless and consumed exactly once", async () => {
  process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const db={},vault=new CredentialVault(),buffer=recordingBuffer(db);
  const row={id:"lesson",userId:"user",subjectId:"subject",sessionId:"session",captureOwner:buffer.owner};
  const batch=emptyPart(),call={streamId:"voice",recordingId:row.id,chunks:1};
  batch.frames.push({track:"learner",sample:0,receivedMs:10,data:randomBytes(384000).toString("base64")});
  buffer.open(row.id);
  const key="voice/0",sealed=await sealPart(vault,batch,recordingBinding(row,key));
  assert.ok(sealed.length < 430000);
  assert.ok(buffer.put(row.id,key,sealed));
  assert.deepEqual(await Array.fromAsync(readParts(db,vault,row,call)),[batch]);
  assert.ok(sealed.every(x=>x===0));
  await assert.rejects(Array.fromAsync(readParts(db,vault,row,call)),/missing or unreadable/);
  buffer.discard(row.id);
});
