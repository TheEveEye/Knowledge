import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPanel, checkProbe, runPanel, verifyPanel } from "./panel.mjs";
import { teachingRubric } from "./quality.mjs";
import { courses } from "./courses.mjs";

const {transfer,...resource} = courses.scale.resource;
const course = {...courses.scale,resource};
const citation = {turns:[1,2], evidence:"The learner tries a linear factor."};
function rating() {
  const map = value => Object.fromEntries(Object.keys(teachingRubric).map(k => [k,value]));
  return {
    scores:map(1), axes:map(citation), transfer:{...citation,outcome:"partial"},
    findings:[citation,{turns:[1],evidence:"A visual comparison was shown."}],
    decisions:[{turn:1,trigger:"proactive",effect:"neutral",evidence:"No explicit reference."}],
    reasoning:[{turn:1,kind:"neither",evidence:"Asks the learner for the change."}],
    leakage:[],unnecessaryVisuals:[],missedVisuals:[],nextChange:"Ask about height.",
  };
}
function fixture() {
  const lesson = {
    task:course.lesson.prompt,finished:true,shutdown:true,context:[],journal:[],saved:[],
    turns:[
      {index:1,role:"tutor",action:"delegate",delivery:"confirmed",words:"How does the width change?"},
      {index:2,role:"learner",action:"say",words:"Twice as big",ink:{visible:true},
        dynamics:{heard:"as big",events:["cut"]}},
    ],
  };
  const replies = new Map([
    ["learner",{action:"say",words:"One ninth?"}],["evaluator-1",rating()],["evaluator-2",rating()],
  ]);
  const packets = new Map(), closed = new Set();
  const exchange = {
    async ask(role,input) {
      assert.ok(!closed.has(role) && !packets.has(role) && replies.has(role));
      packets.set(role,structuredClone(input));
      return replies.get(role);
    },
    end(role) { closed.add(role); },
  };
  return {args:{course,lesson,transfer,exchange,trajectory:[{confidence:4}]},packets,replies,closed};
}

test("one blind probe follows shutdown, then two independent observers share evidence only",async () => {
  const {args,packets,closed} = fixture();
  const result = await runPanel(args);
  assert.deepEqual([...packets.keys()],["learner","evaluator-1","evaluator-2"]);
  const learner = packets.get("learner");
  assert.deepEqual(Object.keys(learner).sort(),["format","kind","prompt"]);
  assert.equal(learner.prompt,transfer.prompt);
  assert.ok(!JSON.stringify(learner).includes(transfer.answer));
  const packet = packets.get("evaluator-1");
  assert.deepEqual(packet,packets.get("evaluator-2"));
  assert.equal(packet.judgments,undefined);
  assert.equal(packet.probe.answer,transfer.answer);
  assert.deepEqual(packet.trajectory,args.trajectory);
  assert.equal(packet.timeline[1].words,"Twice as big");
  assert.equal(packet.timeline[1].heard,"as big");
  assert.deepEqual(packet.timeline[1].ink,{visible:true});
  assert.deepEqual(result.disagreements,[]);
  assert.equal(result.adjudication,null);
  assert.equal(closed.size,4);
});

test("reviewers can disagree on teaching even when they agree about giveaways",async () => {
  const {args,replies} = fixture();
  const b = replies.get("evaluator-2");
  b.reasoning[0] = {turn:1,kind:"teaching",evidence:"Shows how to compare widths."};
  replies.set("adjudicator",{...b,resolutions:{teaching:citation}});
  const result = await runPanel(args);
  assert.deepEqual(result.disagreements,["teaching"]);
  assert.deepEqual(result.final.leakage,[]);
  assert.equal(result.final.reasoning[0].kind,"teaching");
});

test("adjudication requires cited decisions on every disputed category",async () => {
  const {args,packets,replies} = fixture();
  const b = replies.get("evaluator-2");
  b.scores.grounding = 0;
  b.decisions[0].effect = "harmful";
  b.reasoning[0].kind = "both";
  b.leakage = [1];
  b.transfer.outcome = "incorrect";
  const expected = ["grounding","T1-effect","leakage","teaching","transfer"];
  const resolutions = Object.fromEntries(expected.map(key => [key,citation]));
  replies.set("adjudicator",{ ...b,resolutions });
  const result = await runPanel(args);
  assert.deepEqual(result.disagreements,expected);
  assert.deepEqual(result.final,result.adjudication);
  assert.equal(result.final.scores.grounding,0);
  const packet = packets.get("adjudicator");
  assert.deepEqual(packet.judgments,result.judgments);
  assert.throws(() => checkPanel({...b,resolutions:{}},packet));
  assert.throws(() => checkPanel({...b,resolutions:{...resolutions,transfer:{...citation,turns:[42]}}},packet));
});

test("no independent credit for a skipped or repeated probe, no fabricated evidence",async () => {
  const {args,packets,replies,closed} = fixture();
  args.lesson.turns[0].words = transfer.prompt.toUpperCase();
  replies.get("evaluator-1").transfer.outcome = "independent";
  await assert.rejects(runPanel(args),/Repeated question/);
  assert.equal(closed.size,4);
  const packet = packets.get("evaluator-1");
  const bad = rating();
  bad.axes.pacing = {...citation,turns:[99]};
  assert.throws(() => checkPanel(bad,packet),/Unknown evidence/);
  packet.probe.response = {action:"finish"};
  assert.throws(() => checkPanel(rating(),packet),/No probe response/);
  const skipped = rating();
  skipped.transfer.outcome = "unobserved";
  checkPanel(skipped,packet);
});

test("unfinished lessons and reused course questions fail before any role receives a packet",async () => {
  const {args,packets} = fixture();
  await assert.rejects(runPanel({...args,transfer:resource.application}),/held-out/);
  args.lesson.shutdown = false;
  await assert.rejects(runPanel(args));
  assert.equal(packets.size,0);
});

test("offline verification rejects packet leaks, altered ratings and extra votes",async t => {
  const root = mkdtempSync(join(tmpdir(),"tutor-panel-"));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const save = (path,value) => writeFileSync(join(root,path),JSON.stringify(value));
  const {args,packets,replies,closed} = fixture();
  const report = await runPanel(args);
  save("panel.json",report);
  save("learner-state.json",args.trajectory);
  for (const role of closed) {
    const dir = "inbox/" + role + "/";
    mkdirSync(join(root,dir),{recursive:true});
    save(dir + "closed.json",{closed:true});
    if (!packets.has(role)) continue;
    const id = role === "learner" ? 2 : 1;
    save(dir + "00" + id + ".input.json",{id,role,input:packets.get(role)});
    save(dir + "00" + id + ".output.json",{id,value:replies.get(role)});
  }
  const verify = () => verifyPanel(root,{course:courses.scale},args.lesson);
  assert.deepEqual(await verify(),report);
  assert.throws(() => checkProbe({action:"say",words:"Not sure",ink:[]}));
  save("panel.json",{...report,final:null});
  await assert.rejects(verify(),/diverged/);
  save("panel.json",report);
  const learner = {role:"learner",id:2,input:packets.get("learner")};
  save("inbox/learner/002.input.json",{...learner,input:{...learner.input,answer:transfer.answer}});
  await assert.rejects(verify(),/Unexpected panel input/);
  save("inbox/learner/002.input.json",learner);
  save("inbox/adjudicator/001.output.json",{});
  await assert.rejects(verify(),/Unexpected panel files/);
});

test("instruction can stand alone or also preempt an inference, with complete tutor coverage",async () => {
  const {args,packets} = fixture();
  await runPanel(args);
  const packet = packets.get("evaluator-1");
  for (const [kind,leakage] of [["teaching",[]],["neither",[]],["giveaway",[1]],["both",[1]]]) {
    const value = rating();
    value.reasoning[0].kind = kind;
    value.leakage = leakage;
    assert.deepEqual(checkPanel(value,packet),value);
    assert.throws(() => checkPanel({...value,leakage:leakage.length ? [] : [1]},packet),/Leakage/);
  }
  const value = rating(), [move] = value.reasoning;
  for (const reasoning of [[],[move,move],[{...move,turn:2}]]) {
    assert.throws(() => checkPanel({...value,reasoning},packet),/each tutor turn/);
  }
});
