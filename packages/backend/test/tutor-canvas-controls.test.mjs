import { test } from "node:test";
import assert from "node:assert/strict";
import { examples, compile } from "./canvas-examples.mjs";
import { boardWorkSchema, describeWork, validateWork } from "../dist/tutor-board.js";
import { applyCanvas, canvasPlan, teachingDrawing } from "../dist/tutor-canvas.js";

function trial(i) {
  const {board,work} = compile(examples[i]);
  return canvas => describeWork(board, boardWorkSchema.parse({...work,canvas})).canvas;
}

test("independent choices, conjunctions and alternatives change only the candle group", () => {
  const read = trial(0);
  for (const delay of [0,1,2]) for (const history of [0,1]) {
    const view = read([delay,history]);
    assert.equal(view.visibleLayers.length, delay || history ? 8 : 0);
    assert.equal(view.changed, delay !== 2 || history !== 0);
    assert.equal(view.selections[0].value, ["One minute","One day","One week"][delay]);
  }
});

test("requested route and enacted route remain independent and carry no grading", () => {
  const read = trial(1);
  for (const requested of [0,1,2]) for (const performed of [0,1,2]) {
    const view = read([requested,performed]);
    assert.deepEqual(view.visibleLayers.sort(), [requested && "target"+(requested-1),performed && "dance"+(performed-1)].filter(Boolean).sort());
    assert.deepEqual(view.selections.map(c=>c.value),[requested,performed].map(i=>["Unassigned","Monday","Tuesday"][i]));
  }
});

test("a forecast is distinct from observed values across all equal spans", () => {
  const read = trial(2);
  assert.deepEqual(read([-1,0,1]).comparison.observations, [100,76,null,null,null,46,null]);
  for (let forecast = -1; forecast <= 100; ++forecast) {
    for (const [i,changes] of [[1,[-24,-2]],[2,[-36,-6]],[3,[-44,-12]]]) {
      const result = read([forecast,1,i]).comparison;
      assert.deepEqual(result.intervals.map(t=>t.change),changes);
      assert.equal(result.forecast,forecast===-1?null:forecast);
      assert.equal(result.observations.at(-1),44);
    }
  }
});

test("reject forged states, unbound choices and invalid series", () => {
  const read = trial(2);
  for (const bad of [[],[101,1,1],[9,0,3],[1,1,4],[12,2,1],[0,1,0],undefined]) {
    assert.throws(()=>read(bad),{code:"INVALID_TUTOR_WORK"});
  }
  assert.throws(()=>trial(1)([3,0]),{code:"INVALID_TUTOR_WORK"});
  const bad = structuredClone(examples[2]);
  bad.operations[0].comparison.values[1]=101;
  assert.throws(()=>compile(bad),{code:"INVALID_TUTOR_BOARD"});
  const stage = structuredClone(examples[1]);
  stage.operations.at(-1).layers[0].when[0].control="missing";
  assert.throws(()=>compile(stage),{code:"INVALID_TUTOR_BOARD"});
  const {board,work}=compile(examples[0]);
  delete board.sketch.scene.program;
  assert.throws(()=>validateWork(board,work),{code:"INVALID_TUTOR_WORK"});
});

test("canvas revisions preserve bindings and reject a reference to a hidden layer", () => {
  const base = { mode:"create", help:"givens", ...examples[0] };
  const page = applyCanvas(canvasPlan.parse(base));
  const edit = action => applyCanvas(canvasPlan.parse({...base,mode:"edit",operations:[{action,id:"candles"}]}),page.document);
  assert.deepEqual(edit("circle").scene.program,page.scene.program);
  assert.throws(()=>edit("hide"),{code:"INVALID_TUTOR_BOARD"});
  assert.throws(()=>edit("erase"),{code:"INVALID_TUTOR_BOARD"});
});

test("sampled functions share the diagram's coordinates and switch independently", () => {
  const {board} = compile(examples[3]);
  const {shapes} = board.sketch.scene;
  const read = trial(3);
  const linear = read([0]).visibleLayers;
  const decay = read([1]).visibleLayers;
  assert.ok(linear.length && decay.length);
  assert.deepEqual(read([2]).visibleLayers, [...linear,...decay]);
  for (const ids of [linear,decay]) {
    const paths = shapes.filter(s=>ids.includes(s.id));
    assert.deepEqual(paths[0].xy.slice(0,2),[72,65]);
    assert.deepEqual(paths.at(-1).xy.slice(-2),[544,308.75]);
    assert.ok(paths.every(p=>p.xy.length <= 128));
  }
  const bad = structuredClone(examples[3]);
  bad.operations.find(op=>op.action==="plot").frame[2] = 605;
  assert.throws(()=>compile(bad),{code:"INVALID_TUTOR_BOARD"});
});

const put = (id,kind,xy,label="",group="") => ({action:"put",object:{
  id,kind,xy,label,group,ink:"primary",at:[],fill:false
}});

test("only original resources can introduce arbitrary example values as givens", () => {
  const example = {title:"Distance", description:"Study the distance traveled.",
    operations:[put("distance","text",[300,200],"37 km")]};
  assert.ok(compile(example));
  const plan = canvasPlan.parse({mode:"create",help:"givens",...example});
  assert.throws(()=>teachingDrawing(plan,example.description,"Draw the distance.",{title:"Distance",criteria:[]}),
    /Keep stated numbers/);
  assert.throws(()=>compile({...example,mode:"edit"}),/Create a new page/);
});

test("exclusive layers share space but a reachable collision still fails even outside the initial view", () => {
  const rule = (target,equals) => ({target,trace:false,when:[{control:"view",equals}]});
  const layers = [rule("caption",1),rule("lines",0)];
  const example = {title:"Overlay", description:"Inspect the two views.", operations:[
    put("anchor","point",[25,25]),put("caption","text",[300,200],"Look here"),
    ...Array.from({length:9},(_,i)=>put("row"+i,"line",[10,140+i*15,590,140+i*15],"","lines")),
    {action:"interact",controls:[{id:"view",label:"View",options:["Grid","Caption"],initial:0}],layers,comparison:null}
  ]};
  assert.ok(compile(example));
  layers.push(rule("lines",1));
  assert.throws(()=>compile(example),/Space out the labels around caption/);
});
