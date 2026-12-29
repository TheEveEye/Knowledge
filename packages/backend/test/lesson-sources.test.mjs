import assert from "node:assert/strict";
import { test } from "node:test";
import { materialCatalog } from "../dist/material-catalog.js";
import { canStartReading } from "../dist/lesson-reading.js";
import { lessonSources, resolveReading, resolveLessonSources, reviewPassage } from "../dist/lesson-sources.js";
import { FileStore } from "../dist/files.js";
import { MaterialService } from "../dist/materials.js";
import { objectivePolicy } from "../dist/objectives-design.js";
import { entities, materialSessions, passages, sources, studyResources, subjects } from "../dist/schema.js";

const part = (segmentID, text, changes = {}) => ({ sourceID: "one", segmentID, text, page: 1,
  role: "reading", visibility: "open", ...changes });
const reading = (id, parts, changes = {}) => ({ id, sourceID: parts[0].sourceID, role: parts[0].role, order: 0,
  selected: true, structure: 2, title: "CANARY", links: [], collection: "CANARY", author: "CANARY",
  issue: null, protectedFields: [], parts, ...changes });
const link = (relation, targetID, origin = "learner") => ({ relation, targetID, origin });

// Exercise catalog deliveries, pins and the actual serialized lesson
// evidence together, using only in-memory approved records.
async function setup(items, segmentID, page, groups = []) {
  const originals = [...new Set(items.map(i => i.sourceID))].map(id => ({ id, kind: "text", digest:"digest", storageKey:"fixture", photos:null }));
  const db = {
    transaction: f => f(db),
    select: () => ({ from: table => ({ leftJoin: () => ({ where: () => ({ orderBy: () => groups }) }), where: () => {
      if (table === subjects) return [{ revisionId: "revision" }];
      if (table === materialSessions) return [{ state: { scope, opened: [], messages: [] }, version: 1 }];
      if (table === sources) return Object.assign(originals,{ orderBy: () => originals });
      if (table === studyResources) return { orderBy: () => [] };
      if (table === passages && page) return page;
      assert.equal(table, entities);
      return items.map(fields => ({ record: { id: fields.id, kind: "material", isRetired: false, fields } }));
    } }) }),
  };
  const catalog = await materialCatalog(db,"owner","subject",true);
  const item = catalog.summaries.find(i => i.id === items[0].id);
  const choice = { id: item.id, version: item.version, ...(segmentID && { segmentID }) };
  const goal = { id: "goal", version: "version", criteria: [{ id: "first", evidence: [] }], reading: choice };
  const start = () => resolveReading(db,"owner","subject",choice);
  const load = (pin, ids = []) => lessonSources(db,"owner","subject",goal,ids,new AbortController().signal,pin);
  const scope = { intent: "tutor", sourceIDs: item.sourceIDs, items: [choice] };
  return { start, load, item, originals, goal, scope, db };
}

test("a long task can show its own short setup without promoting a method, a partial line or the answer", async () => {
  const setupLine = part("given","Two identical carts are on separate tracks. " + "The coast is clear. ".repeat(13), {
    reading:{ role:"body",method:"text",parentID:null }
  });
  const task = part("ask","Which cart gets to the other end first? Give a reason.",{ role:"question" });
  const key = part("answer","CANARY",{ role:"solution",visibility:"answer" });
  const make = lines => setup([reading("main",lines,{role:"question"})]);
  const { item } = await make([part("top","Cars",{reading:{role:"heading",method:"text",parentID:null}}),setupLine,task,key]);
  assert.deepEqual(item.reference,{kind:"setup",parts:[{sourceID:"one",segmentID:"given"}]});
  assert.equal((await make([part("given","Both start at rest."),task,key])).item.reference,undefined);
  for (const change of [{role:"example"},{correction:"edited"},{concern:"uncertain"},{reading:{role:"step",method:"text",parentID:null}},
    {text:"word ".repeat(160)},{reading:{role:"body",method:"text",parentID:null,uncertainty:"uncertain"}}]) {
    assert.notEqual((await make([{...setupLine,...change},task,key])).item.reference?.kind,"setup");
  }
  assert.notEqual((await make([task,setupLine,key])).item.reference?.kind,"setup");
});

test("the setup can be a short earlier context section explicitly used by this question in the same file", async () => {
  const task = reading("prompt", [part("q","Which arrival comes first?",{ role:"question" })],
    { order:2,links:[link("uses","start","inferred")] });
  const stem = part("given","Two hikers leave from the same point at noon.", {
    role:"context", reading:{ role:"body",method:"text",parentID:null }
  });
  const earlier = reading("start",[stem],{ role:"context",order:1,author:null });
  const {item,load} = await setup([task,earlier]);
  assert.deepEqual(item.reference,{ kind:"setup", parts:[{sourceID:"one",segmentID:"given"}] });
  assert.equal((await load()).evidence.readings[0].parts[0].text,stem.text);
  for (const change of [{role:"reading"},{role:"example"},{order:3},{issue:"Check this."},
    {author:"Another account"},{parts:[stem,part("a","PROTECTED",{role:"solution",visibility:"answer"})]},
    {parts:[{...stem,correction:"changed"}]},{parts:[{...stem,reading:{...stem.reading,method:"vision"}}]},
    {parts:[{...stem,role:"reading"}]},{parts:[{...stem,text:"An answer? Think again."}]}]) {
    assert.notEqual((await setup([task,{...earlier,...change}])).item.reference?.kind,"setup",JSON.stringify(change));
  }
  const cross = {...earlier,sourceID:"two",parts:[{...stem,sourceID:"two"}]};
  assert.notEqual((await setup([{...task,links:[link("uses","start")]},cross])).item.reference?.kind,"setup");
  assert.notEqual((await setup([{...task,links:[link("continues","start")]},earlier])).item.reference?.kind,"setup");
});

test("the opening identifies both complete accounts in public order, without steps, answers or neighbors", async () => {
  const prompt = reading("prompt", [
    part("q","Does the report support the letter?",{role:"question"}),
    part("a","CANARY",{visibility:"answer",role:"solution"}),
  ],{links:[link("uses","a"),link("uses","b"),link("related","x")]});
  const a = reading("a",[part("date","3 April"),part("report","It snowed.")],{role:"account"});
  const b = reading("b",[part("letter","I watched the sun set in the snow.")],{role:"account"});
  const x = reading("x",[part("key","CANARY",{visibility:"private",role:"work"})]);
  const {item,scope,db} = await setup([prompt,a,b,x]);
  const view = await new MaterialService(db,{}).read("owner","subject",scope);
  assert.equal(item.reference.kind,"accounts");
  assert.deepEqual(item.reference.parts,view.items[0].parts.filter(p => p.context)
    .map(({sourceID,segmentID}) => ({sourceID,segmentID})));
  assert.deepEqual(item.reference.parts.map(p => p.segmentID),["date","report","letter"]);
  assert.doesNotMatch(JSON.stringify(item.reference),/CANARY|April|snow/);
  for (const patch of [{correction:"Other"}, {concern:"unclear"}, {text:"word ".repeat(201)}]) {
    const changed = structuredClone(b);
    Object.assign(changed.parts[0],patch);
    assert.deepEqual((await setup([prompt,a,changed,x])).item.reference,{kind:"reading",parts:[]});
  }
  const example = { ...a,role:"example" };
  assert.equal((await setup([prompt,example,b,x])).item.reference.kind,"reading");
  const indirect = { ...a,links:[link("uses","x")] };
  assert.equal((await setup([prompt,indirect,b,{ ...x,parts:[part("x","Indirect")],role:"account" }])).item.reference.kind,"reading");
});

test("a table must fit with an unbroken header and all rows and a figure must match the focal drawing", async () => {
  const cells = (id, values, parent = null) => part(id,values.join(" / "),{role:"table",
    reading:{method:"text",role:parent ? "row" : "table",parentID:parent,cells:values}});
  const table = reading("table",[cells("h",["Site","Area"]),cells("r",["A","400"],"h")]);
  const {item} = await setup([table]);
  assert.equal(item.reference.kind,"table");
  assert.deepEqual(item.reference.parts.map(p => p.segmentID),["h","r"]);
  table.parts[1].reading.cells.pop();
  assert.deepEqual((await setup([table])).item.reference,{kind:"reading",parts:[]});
  const header = part("title","Shoreline",{focus:"Shoreline",reading:{method:"text",role:"heading",parentID:null}});
  const selected = reading("drawing",[header,sketch("north",[0,0,500,500],"title"),sketch("south",[0,600,500,900])],{role:"example"});
  assert.deepEqual((await setup([selected])).item.reference,{kind:"figure",parts:[{sourceID:"one",segmentID:"north"}]});
  selected.role = "question";
  assert.deepEqual((await setup([selected])).item.reference,{kind:"original",parts:[]});
  selected.parts[2].reading.parentID = "title";
  assert.equal((await setup([selected])).item.reference.kind,"original");
  selected.role = "example";
  assert.deepEqual((await setup([selected])).item.reference,{kind:"original",parts:[]});
});

test("a reviewed prompt gets only open givens, active corrections and qualified uncertainty", async () => {
  const prompt = reading("prompt", [
    part("q","Which measure changed?", { role: "question" }),
    part("a","CANARY", { role: "solution", visibility: "answer" }),
    part("b","CANARY", { role: "work", visibility: "private" }),
    part("h","CANARY", { role: "hint", visibility: "hint" }),
  ], { links: [link("uses","given")] });
  const given = reading("given", [part("g","wrong", { role: "table", correction: "right",
    concern: "CANARY", reading: { method: "vision", role: "table", parentID: null, region: [0,20,50,45],
      cells: ["wrong"], uncertainty: "CANARY", marks: "CANARY", links: [{ label: "CANARY", targetID: "q" }] } })],
    { issue: "CANARY" });
  const { start, load, item, db, scope } = await setup([prompt,given]);
  const service = new MaterialService(db,{});
  for (const result of [await service.read("owner","subject",scope), await service.session("owner","subject","session")]) {
    assert.doesNotMatch(JSON.stringify(result),/CANARY|wrong/u);
    assert.equal(result.items[0].parts[0].text,"right");
    assert.equal(result.items[0].item.links[0].targetID,"given");
  }
  assert.ok(canStartReading(item,prompt.parts));
  const opening = await start();
  const result = await load();
  assert.deepEqual(result.pin.items,opening.items);
  assert.doesNotMatch(JSON.stringify([opening,result]),/CANARY|wrong/u);
  const [context,question] = result.evidence.readings[0].parts;
  assert.equal(context.text,"right");
  assert.equal(context.origin,"learner correction");
  assert.equal(context.verbatim,false);
  assert.equal(context.context,true);
  assert.ok(context.uncertainty);
  assert.deepEqual(context.region,[0,20,50,45]);
  assert.equal(question.text,prompt.parts[0].text);
  assert.equal(result.mayQuote(question),false);
  given.parts[0].correction = "new";
  await assert.rejects(load(result.pin),{ code: "TUTOR_STALE" });
});

test("suggesting a comparison with another exercise cannot add that exercise to Tutor", async () => {
  const task = reading("prompt",[part("s","What is the distance?",{role:"question"})],
    {links:[link("compares","other","inferred")]});
  const other = reading("other",[part("g","The distance is CANARY."),part("q","What is its area?",{role:"question"})]);
  const {start, load} = await setup([task,other]);
  assert.equal((await start()).items.length,1);
  assert.doesNotMatch(JSON.stringify((await load()).evidence),/CANARY/);
});

test("only explicit comparisons cross documents and all editions are pinned", async () => {
  const main = reading("focus",[part("s","Account A")],{ links: [link("related","x","inferred"),
    link("compares","other"),link("related","third"),link("possibleMatch","x")] });
  const other = reading("other",[part("s","Account B",{ sourceID: "two" })]);
  const third = reading("third",[part("s","Account C",{ sourceID: "three" })]);
  const unrelated = reading("x",[part("s","CANARY",{ sourceID: "four" })]);
  const { start, load, originals } = await setup([main,other,third,unrelated]);
  const opening = await start();
  assert.deepEqual(opening.sourceIDs,["one","two","three"]);
  const { pin, evidence } = await load();
  assert.deepEqual(pin.items,opening.items);
  assert.deepEqual(evidence.readings.map(r => r.parts[0].text),["Account A","Account B","Account C"]);
  assert.equal(evidence.readings[1].relation,"compares");
  await assert.rejects(load(pin,["one"]),{ code: "TUTOR_STALE" });
  await assert.rejects(load({ ...pin, items: [] }),{ code: "TUTOR_STALE" });
  other.parts[0].text = "Revised";
  await assert.rejects(load(pin),{ code: "TUTOR_STALE" });
  originals.splice(1,1);
  await assert.rejects(load(pin),{ code: "TUTOR_STALE" });
});

test("required premises and their headers outrank optional companions and nearby paragraphs", async () => {
  const task = reading("task", [part("q","What is the tax on $300?",{ role:"question" }),
    part("answer","CANARY",{ role:"solution",visibility:"answer" })],
    {links:[{ ...link("uses","facts","inferred"),segmentIDs:["rate","row"] },link("related","x"),link("related","y")]});
  const filler = Array.from({length:10},(_,i) => part("extra"+i,"Background ".repeat(130)));
  const header = part("h","Area | Item",{ role:"table",reading:{ method:"text",role:"table",parentID:null,cells:["Area","Item"] } });
  const row = part("row","East | Books",{ role:"table",reading:{ method:"text",role:"row",parentID:"h",cells:["East","Books"] } });
  const facts = reading("facts",[part("rate","Use a tax rate of 10%."),header,row,...filler]);
  const data = [task,facts,reading("x",[part("x","Further reading.")]),reading("y",[part("y","Another note.")])];
  for (const large of [false,true]) {
    if (large) facts.parts[0].text = "Special terms. ".repeat(421) + "Use a tax rate of 10%.";
    const { load } = await setup(data);
    const { evidence, pin } = await load();
    assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 10500);
    const [main] = evidence.readings;
    assert.ok(main.excerpt);
    assert.deepEqual(main.parts.slice(0,3).map(p => p.segmentID),["rate","h","row"]);
    assert.equal(main.parts[0].text,facts.parts[0].text);
    assert.deepEqual(main.parts[1].cells,header.reading.cells);
    assert.equal(main.parts.at(-1).text,task.parts[0].text);
    assert.doesNotMatch(JSON.stringify(evidence),/CANARY/);
    assert.deepEqual((await load(pin)).evidence,evidence);
  }
});

test("an oversized required passage stays in Study without a misleading direct lesson", async () => {
  const task = reading("task",[part("q","Which item fits?",{role:"question"})],
    {links:[{ ...link("uses","a"),segmentIDs:["condition"] }]});
  const a = reading("a",[part("condition","条件".repeat(2200))]);
  const { item } = await setup([task,a]);
  assert.equal(item.canDiscuss,true);
  assert.ok(!item.lesson);
  assert.match(item.lessonNotice,/too long|shorter/);
});

test("an excerpt keeps the selected late row, headings and empty columns in order within its byte limit", async () => {
  const rows = Array.from({ length: 240 }, (_,i) => part("row"+i,"α".repeat(90)+" | | "+i,{ role: "table",
    reading: { method: "text", role: "row", parentID: "header", cells: ["α".repeat(90),"",String(i)] } }));
  const header = part("header","A | B | C",{ role: "table",
    reading: { method: "text", role: "table", parentID: null, cells: ["A","B","C"] } });
  const { load } = await setup([reading("grid",[header,...rows])],"row232");
  const { evidence } = await load();
  assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 10500);
  const [grid] = evidence.readings;
  assert.ok(grid.excerpt);
  assert.deepEqual(grid.parts[0].cells,header.reading.cells);
  const target = grid.parts.find(r => r.segmentID === "row232");
  assert.equal(target.parentID,"header");
  assert.deepEqual(target.cells,rows[232].reading.cells);
});

test("machine descriptions and denied labels never enter a lesson, approved labels keep their parent", async () => {
  const figure = part("f","[figure]",{ role: "figure", page: null, reading: { method: "vision",
    role: "figure", parentID: null, diagram: "CANARY" } });
  const label = part("l","P",{ role: "context", label: true, reading: { method: "vision", role: "annotation", parentID: "f" } });
  const hidden = { ...label, segmentID: "other", label: false, text: "CANARY", visibility: "private", role: "work" };
  const { load, start, item } = await setup([reading("drawing",[figure,label,hidden])]);
  const opening = await start();
  const { evidence } = await load();
  assert.doesNotMatch(JSON.stringify([opening,evidence]),/CANARY/u);
  assert.equal(evidence.readings[0].parts[1].parentID,"f");
  for (const changes of [{ addition: "generated" }, { text: "Answer: CANARY" }, { role: "work" },
      { reading: { role: "response" } }, { reading: { role: "deleted" } }, { reading: { role: "annotation" } }]) {
    assert.equal(canStartReading(item,[{ ...figure,...changes }]),false);
  }
  assert.equal(canStartReading({ ...item, editable: false },[figure]),false);
  const bad = await setup([reading("drawing",[figure,label,hidden])],"other");
  await assert.rejects(bad.start(),{ code: "TUTOR_STALE" });
});

test("failed render permits qualified geometry only on a complete unmarked public page", async t => {
  // A deliberately invalid in-memory PDF exercises converter failure,
  // including when the optional converter isn't installed.
  t.mock.method(FileStore.prototype,"bytes",async () => Buffer.from("invalid"));
  const drawing = part("drawing","[figure]",{ role: "figure",
    reading: { role: "figure", method: "vision", parentID: null, diagram: "Two rays meet at P.", region: [0,0,500,500] } });
  const page = [{ id: drawing.segmentID, text: drawing.text, reading: drawing.reading }];
  const { originals, load } = await setup([reading("diagram",[drawing])],undefined,page);
  originals[0].kind = "pdf";
  const first = await load();
  const figure = first.evidence.readings[0].parts[0];
  assert.deepEqual(figure.diagram,{ verbatim: false, machineInterpretation: drawing.reading.diagram });
  assert.equal(figure.text,"[figure]");
  assert.equal(first.image,undefined);
  page.push({ id: "work", text: "CANARY", reading: { role: "response", region: [800,800,900,900] } });
  assert.doesNotMatch(JSON.stringify(await load(first.pin)),/CANARY|Two rays/u);
  page.pop();
  page[0].reading = { ...drawing.reading, diagram: "new" };
  assert.doesNotMatch(JSON.stringify(await load(first.pin)),/Two rays|new/u);
  drawing.reading = { ...drawing.reading, diagram: "Answer: CANARY" };
  page[0].reading = drawing.reading;
  const next = await setup([reading("diagram",[drawing])],undefined,page);
  next.originals[0].kind = "pdf";
  assert.doesNotMatch(JSON.stringify(await next.load()),/CANARY/u);
});

test("byte limits also hold for a single long multilingual correction", async () => {
  const { load } = await setup([reading("long",[part("s","CANARY",{ correction: "😀字".repeat(2800) })])]);
  const { evidence } = await load();
  const [row] = evidence.readings;
  assert.ok(row.excerpt && row.parts[0].excerpt);
  assert.ok(row.parts[0].text.isWellFormed());
  assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 10500);
  assert.doesNotMatch(JSON.stringify(evidence),/CANARY/u);
});

test("the ordinary curriculum path still requires a genuine current witness", async () => {
  const quote = "The volume remains constant.";
  const entry = reading("reading",[part("s",quote)]);
  const { goal, load } = await setup([entry]);
  delete goal.reading;
  goal.criteria[0].evidence.push({ sourceID: "one", segmentID: "s", quote });
  const result = await load();
  assert.equal(result.evidence.readings[0].parts[0].text,quote);
  assert.equal(result.mayQuote(goal.criteria[0].evidence[0]),true);
  entry.parts[0].correction = "The pressure remains constant.";
  await assert.rejects(load(result.pin),{ code: "TUTOR_STALE" });
  const updated = await load();
  assert.equal(updated.evidence,undefined);
  assert.equal(updated.mayQuote(goal.criteria[0].evidence[0]),false);
});

test("the selected skill keeps its equally relevant source ahead of examples through teaching and review", async () => {
  const file = reading("file",[part("scale","Each centimetre represents ten kilometres.")]);
  const examples = [1,2,3].map(n => reading("example"+n, [
    part("scale"+n,"A distance of "+n+" cm represents "+(10*n)+" km.", { sourceID:"two",role:"example" })
  ]));
  const groups = [];
  const { db, goal, item } = await setup([file,...examples],undefined,undefined,groups);
  delete goal.reading;
  Object.assign(goal,{ conceptID:"map", title:"Read a map scale", materialIDs:["map-scale"] });
  goal.criteria[0].evidence = [file,...examples].map(({parts:[p]}) =>
    ({ sourceID:p.sourceID, segmentID:p.segmentID, quote:p.text }));
  groups.push({ id:"map", policy:objectivePolicy, status:"ready", hidden:{}, parts:[{objectives:[goal]}] });
  const skill = { id:item.id, version:item.version, objectiveVersion:goal.version };
  const start = selection => resolveLessonSources(db,"owner","subject",goal,[],undefined,["first"],selection);
  assert.equal((await start()).pin.items[0].id,examples[0].id);
  const { pin } = await start(skill);
  assert.deepEqual(pin.items.map(i => i.id),[file.id, examples[0].id, examples[1].id]);
  const loaded = await lessonSources(db,"owner","subject",goal,[],new AbortController().signal,pin,["first"]);
  assert.equal(loaded.evidence.readings[0].parts[0].text,file.parts[0].text);
  assert.equal((await reviewPassage(db,"owner","subject",goal,[],pin)).id,file.id);
  groups[0].hidden["map-scale"] = true;
  await assert.rejects(start(skill),{ code:"TUTOR_STALE" });
});

test("until an exercise has a target, pin the passage supporting most distinct skills inside the same reading", async () => {
  const entry = reading("book",[part("first","The volume is fixed."),part("later","Temperature changes pressure at fixed volume."),
    part("last","Pressure changes with temperature.")]);
  const { db, goal, item } = await setup([entry]);
  delete goal.reading;
  const refs = entry.parts.map(({ sourceID,segmentID,text }) => ({ sourceID,segmentID,quote:text }));
  goal.criteria = [{ id:"fixed", evidence:[refs[0],refs[0],refs[0],refs[1],refs[2]] },
    { id:"effect", evidence:[refs[1],refs[2]] }];
  const start = target => resolveLessonSources(db,"owner","subject",goal,[],undefined,target);
  const { pin } = await start([]);
  assert.equal(pin.items[0].segmentID,"later");
  assert.equal(pin.items[0].id,item.id);
  assert.equal((await reviewPassage(db,"owner","subject",goal,[],pin)).text,entry.parts[1].text);
  assert.equal((await start(["fixed"])).pin.items[0].segmentID,"first");
  assert.equal((await resolveLessonSources(db,"owner","subject",goal,[],pin,["fixed"])).matches[0].segmentID,"first");
  assert.equal((await reviewPassage(db,"owner","subject",goal,[],pin)).segmentID,"later");
});

test("the review links the saved focus to one exact passage, even if a different criterion would win now", async () => {
  const entry = reading("book",[part("first","Adjacent CANARY"),part("later","A free end reflects without inversion.")]);
  const { db, goal, originals, item } = await setup([entry]);
  delete goal.reading;
  goal.criteria = entry.parts.map(({ sourceID,segmentID,text }) => ({ id: segmentID, evidence: [{ sourceID,segmentID,quote:text }] }));
  const { pin } = await resolveLessonSources(db,"owner","subject",goal,[],undefined,["later"]);
  const review = (p = pin, ids = []) => reviewPassage(db,"owner","subject",goal,ids,p);
  assert.equal(pin.items[0].segmentID,"later");
  assert.equal((await resolveLessonSources(db,"owner","subject",goal,[],pin)).matches[0].segmentID,"first");
  assert.deepEqual(await review(), { id:item.id,version:item.version,sourceID:"one",segmentID:"later",
    page:1,text:"A free end reflects without inversion." });
  assert.equal(await review(pin,["other"]),undefined);
  assert.equal(await review({ ...pin,items:[] }),undefined);
  assert.equal(await review({ ...pin,items:[{...pin.items[0],segmentID:"not-a-witness"}] }),undefined);
  const changed = structuredClone(goal);
  changed.criteria[1].evidence[0].quote = "A free end";
  assert.equal(await reviewPassage(db,"owner","subject",changed,[],pin),undefined);
  entry.parts[1].correction = "CANARY";
  assert.equal(await review(),undefined);
  delete entry.parts[1].correction;
  originals.length = 0;
  assert.equal(await review(),undefined);
});

test("a recap cannot turn an edited, visual, partial or protected passage into an unqualified quotation", async () => {
  for (const changes of [{role:"table"}, {role:"figure"}, {reading:{role:"row",method:"text",parentID:"head"}},
    {visibility:"answer",role:"solution"}, {visibility:"private",role:"work"}, {concern:"unclear"},
    {label:true}, {correction:"CANARY"}, {text:"word ".repeat(201)}]) {
    const p = part("s","CANARY",changes);
    const { db, goal } = await setup([reading("main",[part("other","A different passage."),p],{role:"reading"})]);
    assert.equal(await reviewPassage(db,"owner","subject",goal,[]),undefined);
    delete goal.reading;
    goal.criteria[0].evidence.push({sourceID:"one",segmentID:"s",quote:p.text});
    const { pin } = await resolveLessonSources(db,"owner","subject",goal,[]);
    assert.equal(await reviewPassage(db,"owner","subject",goal,[],pin),undefined,JSON.stringify(changes));
  }
});

test("inferred links cannot piggyback on a document already allowed as a prerequisite", async () => {
  const selected = reading("main",[part("s","Compare the accounts.",{ role: "assignment" })],{
    links: [link("uses","given"),link("related","x","inferred")] });
  const context = reading("given",[part("s","Account A",{ sourceID: "two" })]);
  const unrelated = reading("x",[part("t","CANARY",{ sourceID: "two" })]);
  const { load } = await setup([selected,context,unrelated]);
  const result = await load();
  assert.deepEqual(result.evidence.readings[0].parts.map(p => p.text),["Account A","Compare the accounts."]);
  assert.doesNotMatch(JSON.stringify(result),/CANARY/u);
  selected.links[0].origin = "inferred";
  const denied = await setup([selected,context,unrelated]);
  await assert.rejects(denied.start(),{ code: "TUTOR_STALE" });
});

test("the public material read and session paths omit machine descriptions without changing the saved edition", async () => {
  const drawing = part("drawing","[figure]",{ role: "figure",
    reading: { role: "figure", method: "vision", parentID: null, diagram: "Hidden label", region: [0,0,500,500] } });
  const { db, scope } = await setup([reading("diagram",[drawing])]);
  const service = new MaterialService(db,{});
  const read = await service.read("owner","subject",scope);
  const session = await service.session("owner","subject","session");
  for (const result of [read,session]) {
    assert.doesNotMatch(JSON.stringify(result),/Hidden label/u);
    assert.deepEqual(result.items[0].parts[0].reading.region,drawing.reading.region);
  }
  assert.equal(drawing.reading.diagram,"Hidden label");
});

const sketch = (id,region,parentID = null) => part(id,"[figure]",{ role: "figure",
  reading: { role: "figure", method: "vision", parentID, region, turn: 0 } });
const passage = ({ segmentID, text, reading }) => ({ id: segmentID, text, reading });

test("a withheld focal sketch never yields the comparison image or an unapproved description", async t => {
  const bytes = t.mock.method(FileStore.prototype,"bytes",async () => Buffer.from("invalid"));
  const main = sketch("main",[100,100,400,300]);
  const other = sketch("other",[100,600,400,850]);
  const page = [main,other].map(passage);
  page.push({ id: "work", text: "CANARY", reading: { role: "response", region: [150,200,190,250] } });
  const { load, originals } = await setup([reading("chosen",[main],{ links: [link("compares","contrast")] }),
    reading("contrast",[other])],undefined,page);
  originals[0].kind = "pdf";
  const { evidence, image } = await load();
  assert.equal(image,undefined);
  assert.deepEqual(evidence.readings.map(r => r.segmentID),["main","other"]);
  assert.doesNotMatch(JSON.stringify(evidence),/CANARY|imageSegmentID/u);
  assert.equal(bytes.mock.callCount(),0);
});

test("a selected equation keeps its own sketch and labels before unrelated headings in an excerpt", async t => {
  t.mock.method(FileStore.prototype,"bytes",async () => Buffer.from("invalid"));
  const first = sketch("early",[100,100,400,300],"h0");
  const second = sketch("late",[100,600,400,850],"h79");
  first.reading.diagram = "Two arrows.";
  second.reading.diagram = "Three arrows.";
  const headings = Array.from({ length: 80 },(_,i) => part("h"+i,"Section "+i,
    { reading: { role: "heading", method: "vision", parentID: null } }));
  const label = part("force","F",{ reading: { role: "body", method: "vision", parentID: "late" } });
  const step = part("step","F = ma",{ reading: { role: "equation", method: "vision", parentID: "h79" } });
  const parts = [first,...headings,second,label,step];
  const { load, originals } = await setup([reading("notes",parts)],"step",parts.map(passage));
  originals[0].kind = "pdf";
  const { evidence } = await load();
  const [row] = evidence.readings;
  assert.ok(row.excerpt);
  assert.deepEqual(row.parts.slice(-3).map(p => p.segmentID),["late","force","step"]);
  assert.equal(row.parts.at(-3).diagram.machineInterpretation,"Three arrows.");
  assert.equal(row.parts.at(-2).parentID,"late");
  assert.doesNotMatch(JSON.stringify(evidence),/Two arrows/u);
  assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 10500);
});

test("partial diagram guidance is conditional and does not elevate transcribed labels into instructions", async () => {
  const { tutorLiveSession } = await import("../dist/tutor-live.js");
  const readings = [{ parts:[{ partialImage:true }, { text:"CANARY", mayBeClipped:true }] }];
  const context = { readingLesson:true, courseFigure:"image", courseSources:{ readings } };
  const live = tutorLiveSession(context);
  assert.match(live.instructions,/diagram is cropped/);
  assert.doesNotMatch(live.instructions,/CANARY/);
  assert.match(JSON.stringify(live.input),/CANARY/);
  assert.doesNotMatch(tutorLiveSession({ ...context, courseFigure:null }).instructions,/diagram is cropped/);
  readings[0].parts[0].partialImage = false;
  assert.doesNotMatch(tutorLiveSession(context).instructions,/diagram is cropped/);
});

test("edge trims and label masks stay inside the selected sketch at every page rotation", async t => {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const { lessonVisual } = await import("../dist/material-visual.js");
  const sheet = createCanvas(1000,1000), c = sheet.getContext("2d");
  c.fillStyle = "red"; // Neighbor below the target, and all other page content.
  c.fillRect(0,0,1000,1000);
  c.fillStyle = "white";
  c.fillRect(100,100,400,280);
  c.fillStyle = "black";
  c.fillRect(130,130,40,40);
  c.fillStyle = "red"; // Markup on a reviewed label should be masked.
  c.fillRect(300,200,60,40);
  const original = await sheet.encode("jpeg",98);
  t.mock.method(FileStore.prototype,"bytes",async () => original);
  const drawing = sketch("drawing",[100,100,500,400]);
  const label = part("label","X",{ role: "context", label: true, reading: { method: "vision", role: "annotation",
    parentID: "drawing", region: [300,200,360,240] } });
  const page = [sketch("next",[100,380,500,800]),drawing,label].map(passage);
  const { db, originals, start } = await setup([reading("notes",[drawing,label])],undefined,page);
  originals[0].kind = "images";
  const { delivery } = await start();
  const render = async bytes => bytes;
  const crop = () => lessonVisual(db,"owner","subject",delivery,"drawing",new AbortController().signal,render);
  for (const [turn,x,y] of [[0,50,50],[90,222,50],[180,350,222],[270,50,350]]) {
    for (const row of page) row.reading.turn = turn;
    delivery.parts[0].reading.turn = turn;
    const result = await crop();
    assert.equal(result.partial,true);
    assert.deepEqual(result.region,[100,100,500,372]);
    const image = await loadImage(result.jpeg);
    assert.deepEqual([image.width,image.height],turn % 180 ? [272,400] : [400,272]);
    const out = createCanvas(image.width,image.height).getContext("2d");
    out.drawImage(image,0,0);
    assert.ok(out.getImageData(x,y,1,1).data[0] < 30);
    const pixels = out.getImageData(0,0,image.width,image.height).data;
    for (let i=0; i<pixels.length; i+=4) assert.ok(pixels[i]-pixels[i+1] < 40);
  }
  page[0].reading.turn = 0;
  assert.equal(await crop(),undefined);
  page[0].reading.turn = 270;
  for (const reading of [{ role: "response" },{ role: "response", region: [200,382,300,395] },{ role: "solution", region: [200,150,300,200] },
    { role: "figure", region: [100,150,500,300] },{ role: "body", region: [200,150,350,300] }]) {
    page.push({ id: "omitted", text: "CANARY", reading });
    assert.equal(await crop(),undefined);
    page.pop();
  }
});

test("Tutor may receive an isolated worked drawing, never its hidden siblings or an unbounded substitute", async t => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { lessonVisual, materialVisual } = await import("../dist/material-visual.js");
  const drawing = sketch("drawing",[100,100,500,400]);
  const answer = part("result","CANARY",{ role:"solution", visibility:"answer",
    reading:{ method:"vision", role:"step", parentID:null, region:[150,550,450,630] } });
  const page = [drawing,answer].map(passage);
  const { db, originals, scope, start, load } = await setup([reading("notes",[drawing,answer],{role:"example"})],undefined,page);
  originals[0].kind = "pdf";
  const canvas = createCanvas(1000,1000), bytes = await canvas.encode("jpeg",98);
  t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  const catalog = await materialCatalog(db,"owner","subject",true);
  const [delivery] = catalog.deliver(scope);
  const exclusions = catalog.exclusions("notes");
  assert.doesNotMatch(JSON.stringify([delivery.parts, exclusions, await start()]), /CANARY/);
  const signal = new AbortController().signal;
  const crop = (except, item = delivery) => lessonVisual(db,"owner","subject",item,"drawing",signal,async x => x,except);
  assert.match((await crop(exclusions)).jpeg.toString("base64"),/^\/9j\//u);
  assert.equal(await crop([]),undefined);
  assert.equal(await crop(exclusions,{...delivery,item:{...delivery.item,role:"question"}}),undefined);
  assert.equal(await materialVisual(db,"owner","subject",delivery,"drawing",signal),undefined);
  assert.doesNotMatch(JSON.stringify((await load()).evidence),/CANARY|machineInterpretation/);
  page[1].reading.region = [200,240,350,380];
  assert.equal(await crop(exclusions),undefined);
  page.pop();
  assert.equal(await crop(exclusions),undefined);
});

test("source approval and original page content are rechecked after image conversion", async t => {
  const drawing = sketch("drawing",[100,100,500,400]);
  drawing.reading.diagram = "Two intersecting rays.";
  const entry = reading("notes",[drawing]);
  const page = [passage(drawing)];
  const { originals, load } = await setup([entry],undefined,page);
  originals[0].kind = "pdf";
  let withdraw = false;
  t.mock.method(FileStore.prototype,"bytes",async () => {
    if (withdraw) entry.selected = false;
    else originals[0].digest = "changed";
    return Buffer.from("invalid");
  });
  assert.doesNotMatch(JSON.stringify((await load()).evidence),/machineInterpretation/);
  withdraw = true;
  await assert.rejects(load(),{code:"TUTOR_STALE"});
});

test("two approved diagrams on one page do not share pixels", async t => {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const { lessonVisual } = await import("../dist/material-visual.js");
  const canvas = createCanvas(1000,1000), c = canvas.getContext("2d");
  c.fillStyle = "white"; c.fillRect(0,0,1000,1000);
  c.fillStyle = "red"; c.fillRect(130,350,380,100);
  const bytes = await canvas.encode("jpeg",98);
  t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  const drawing = sketch("drawing",[100,100,500,400]);
  const other = sketch("other",[100,350,500,800]);
  const parts = [drawing,other];
  const { db, originals, start } = await setup([reading("notes",parts)],"drawing",parts.map(passage));
  originals[0].kind="images";
  const { delivery } = await start();
  const result = await lessonVisual(db,"owner","subject",delivery,"drawing",new AbortController().signal,async x=>x);
  assert.deepEqual(result.region,[100,100,500,342]);
  const image = await loadImage(result.jpeg);
  c.drawImage(image,0,0);
  const pixels = c.getImageData(0,0,image.width,image.height).data;
  for (let i=0; i<pixels.length; i+=4) assert.ok(pixels[i]-pixels[i+1]<40);
});
