import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { materialCatalog } from "../dist/material-catalog.js";
import { materialEdit, reviseMaterial, savedMaterialEdit } from "../dist/material-reading.js";
import { reviseSavedReading } from "../dist/material-corrections.js";
import { withdrawnEvidence } from "../dist/material-evidence.js";
import { publicReading } from "../dist/lesson-reading.js";
import { displayCells } from "../dist/document-tables.js";
import { lessonSources, resolveReading } from "../dist/lesson-sources.js";
import { readingGoal, startReading } from "../dist/source-lesson.js";
import { entities, learningEvents, sources, subjects } from "../dist/schema.js";
import { ChatService } from "../dist/chat.js";

const old = "| North | 845 |", current = "| North | 8.45 |";
const explanation = "A decimal point was lost on the first print.";
const qualification = "Only correct the northern gauge in the morning run.";
const part = (segmentID,text,role = "reading",reading = {}) => ({ segmentID,text,page:null,role,
  visibility:"open",reading:{ method:"text",role:"body",parentID:null,...reading } });
const use = m => ({ relation:"uses", targetID:m.id, origin:"learner" });

async function setup() {
  const sheet = randomUUID(), errata = randomUUID();
  const reading = (sourceID,title,role,parts,links = []) => ({ id:randomUUID(),sourceID,title,role,links,parts:
    parts.map(p => ({ ...p,sourceID })), protectedFields:[],order:1,issue:null,author:null,collection:null,structure:3,selected:true });
  const table = reading(sheet,"Gauge readings","table",[
    part("head","| Station | Water level |","table",{ role:"table",cells:["Station","Water level"] }),
    part("line",old,"table",{ role:"row",parentID:"head",cells:["North","845"] }),
    part("south","| South | 25 |","table",{ role:"row",parentID:"head",cells:["South","25"] }),
  ]);
  const note = reading(errata,"Update","account",[part("line",explanation),part("scope",qualification)]);
  const question = reading(sheet,"High water","question",[part("q","Which gauge is higher?","question"),
    { ...part("solution","CANARY","solution"),visibility:"answer" }],[use(table)]);
  const followup = reading(errata,"Discussion","assignment",[part("ask","How does the update affect your claim?","assignment")],[use(note)]);
  const rows = [table,note,question,followup], originals = [{ id:sheet },{ id:errata }];
  const claims = [], events = [];
  const db = { transaction:f => f(db),select:() => ({ from:kind => ({ where:() => {
    if (kind === subjects) return [{ revisionId:"v1",name:"Gauges" }];
    if (kind === sources) return { orderBy:() => originals };
    if (kind === learningEvents) return { orderBy:() => events };
    assert.equal(kind,entities);
    return [...rows.map(fields => ({ record:{ kind:"material",id:fields.id,isRetired:false,fields:structuredClone(fields) } })),...claims];
  } }) }) };
  const catalog = () => materialCatalog(db,"owner","subject",true);
  const before = await catalog();
  const summary = (m,cat = before) => cat.summaries.find(row => row.id === m.id);
  const from = { id:note.id,version:summary(note).version,sourceID:errata,segmentID:"line" };
  const change = (ref = from,text = current) => savedMaterialEdit.parse({ id:table.id,corrections:[{ segmentID:"line",text,from:ref }] });
  const apply = async edit => reviseSavedReading(rows,edit ?? change(),(await catalog()).correctionSource);
  const resolve = item => resolveReading(db,"owner","subject",item);
  const load = (goal,scope = [],pin) => lessonSources(db,"owner","subject",goal,scope,new AbortController().signal,pin);
  return { db,claims,events,table,note,sheet,errata,question,followup,originals,catalog,summary,from,change,apply,resolve,load };
}

test("review history can describe progress without replaying keys, learner work or withdrawn feedback", async () => {
  const { db,events,originals,apply } = await setup();
  const targetId = randomUUID(), id = randomUUID(), undone = randomUUID(), createdAt = new Date();
  const payload = { rating:2,recognition:true,supportedCorrect:true,episode:{
    turns:[{ answer:"my attempt",input:{ correctOptionID:"A",options:[{ id:"A",label:old }] } }],
    assessments:[{ outcome:"correct",feedback:"According to " + old }],question:{ expectedAnswer:old } } };
  const review = { id,kind:"review",targetId,payload,createdAt };
  events.push({ id:randomUUID(),kind:"undo",relatedEventId:undone },
    { ...review,id:undone },{ ...review,id:randomUUID(),relatedEventId:undone },review);
  await apply();
  for (const archived of [false,true]) {
    if (archived) originals.length = 0;
    for (const voice of [true,false]) {
      let turns = 0;
      const chat = new ChatService(db,{ respond:async (_u,_s,_k,_i,input) => {
        if (!turns++) return { text:"",output:[{ type:"function_call",name:"knowledge.reviews",
          arguments:JSON.stringify({ targetID:null,offset:0 }),call_id:"read" }] };
        const result = JSON.parse(input.find(m => m.type === "function_call_output").output);
        assert.deepEqual(result,{ items:[{id,targetID:targetId,createdAt:createdAt.toISOString(),
          rating:2,recognition:true,supportedCorrect:true}],nextOffset:null });
        return { text:"Done",output:[] };
      } });
      await chat.subject("owner","subject",{},[{role:"user",content:"How have I been doing?"}],
        new AbortController().signal,()=>{},voice);
      assert.equal(turns,2);
    }
  }
});

test("subject chat keeps a correction with its qualifications and holds indirectly obsolete claims", async () => {
  const { db,claims,sheet,errata,apply } = await setup();
  const concept = randomUUID();
  const unchanged = [{sourceID:sheet,segmentID:"south",quote:"South"}];
  claims.push({ record:{ id:concept,kind:"concept",fields:{ name:"Prior level",evidence:[{sourceID:sheet,segmentID:"line",quote:old}] } } },
    { record:{ id:randomUUID(),kind:"fact",fields:{ conceptID:concept,statement:"North is higher.",evidence:unchanged } } },
    { record:{ id:randomUUID(),kind:"concept",fields:{ name:"Southern gauge",evidence:unchanged } } });
  await apply();
  for (const voice of [true,false]) {
    let turns = 0;
    const check = p => {
      assert.equal(p.text,current);
      assert.ok(p.learnerCorrection && !p.citationURL);
      assert.equal(p.support.quote,explanation);
      assert.equal(p.support.text,explanation + "\n" + qualification);
      assert.equal(p.support.citationURL,"knowledge-source://" + errata + "/line");
    };
    const chat = new ChatService(db,{ respond:async (_u,_s,_k,_i,input) => {
      if (!turns++) {
        if (voice) check(JSON.parse(input[1].content).excerpts[0]);
        const tools = [["browse",{}],["passages",{ sourceID:sheet,query:"North",offset:0,segmentIDs:["line"] }]];
        return { text:"",output:tools.map(([name,args],i) =>
          ({ type:"function_call",name,arguments:JSON.stringify(args),call_id:String(i) })) };
      }
      const [browse,passages] = input.filter(m => m.type === "function_call_output").map(m => JSON.parse(m.output));
      assert.deepEqual(browse.items,[claims[2].record]);
      check(passages.items[0]);
      return { text:"Done",output:[] };
    } });
    await chat.subject("owner","subject",{},[{role:"user",content:"North"}],new AbortController().signal,()=>{},voice);
    assert.equal(turns,2);
  }
});

test("a learner amendment pins the whole note, preserves the original and withdraws the obsolete quote", async () => {
  const f = await setup(), { table,question,note,sheet,errata,followup,summary } = f;
  const asEntity = fields => ({ kind:"material",isRetired:false,fields:structuredClone(fields) });
  const before = asEntity(table), oldTask = summary(question);
  assert.ok(oldTask.task && summary(table).canReceiveCorrection && summary(note).canSupportCorrection);
  const previous = readingGoal(await f.resolve(oldTask));
  const initial = await f.load(previous);
  assert.match(JSON.stringify(initial.evidence),/\b845\b/);
  await f.apply();
  assert.ok(withdrawnEvidence([{ before,after:asEntity(table) }]).has(sheet + "/line"));
  await assert.rejects(f.load(previous,[],initial.pin),{ code:"TUTOR_STALE" });
  const cat = await f.catalog(), m = summary(table,cat), task = summary(question,cat);
  assert.ok(task.lesson && !task.task && task.hasCorrectionSource);
  assert.deepEqual(task.sourceIDs,[sheet,errata]);
  assert.notEqual(task.version,oldTask.version);
  assert.deepEqual(summary(note,cat).updates,[m.id]);
  assert.deepEqual(summary(followup,cat).updates,[m.id]);
  assert.deepEqual(summary(note,cat).sourceIDs,[errata]);
  assert.equal(cat.mayQuote(table.parts[1]),false);
  assert.equal(cat.mayQuote(note.parts[0]),true);
  assert.deepEqual(task.reference,{kind:"update",parts:[{sourceID:errata,segmentID:"line"},
    {sourceID:errata,segmentID:"scope"},{sourceID:sheet,segmentID:"head"},{sourceID:sheet,segmentID:"line"},
    {sourceID:sheet,segmentID:"south"}]});
  const scope = { intent:"study",items:[task],sourceIDs:task.sourceIDs };
  assert.throws(() => cat.deliver({ ...scope,sourceIDs:[sheet] }),{ code:"MATERIAL_UNAVAILABLE" });
  const [delivery] = cat.deliver(scope,["answer"]);
  assert.deepEqual(delivery.help,[]);
  assert.doesNotMatch(JSON.stringify(delivery),/CANARY/);
  const row = delivery.parts.find(p => p.segmentID === "line" && p.sourceID === sheet);
  assert.equal(row.text,old);
  assert.equal(row.correction,current);
  assert.deepEqual(row.reading.cells,["North","8.45"]);
  assert.deepEqual(table.parts[1].reading.cells,["North","845"]);
  const safe = publicReading(delivery);
  assert.doesNotMatch(JSON.stringify(safe),/\b845\b|CANARY/);
  assert.deepEqual(safe.parts.find(p => p.correction).reading.cells,["North","8.45"]);
  const goal = readingGoal(await f.resolve(task));
  await assert.rejects(f.load(goal,[sheet]),{ code:"TUTOR_STALE" });
  const { evidence } = await f.load(goal,task.sourceIDs);
  const [reading] = evidence.readings;
  assert.deepEqual(reading.parts.filter(p => p.sourceID === errata).map(p => p.text),[explanation,qualification]);
  assert.deepEqual(reading.parts.find(p => p.text === current).basedOn,{sourceID:errata,segmentID:"line"});
  assert.deepEqual(reading.parts.find(p => p.text === current).cells,["North","8.45"]);
  assert.doesNotMatch(JSON.stringify(evidence),/\b845\b|CANARY/);
  const selected = await f.resolve(m), opening = startReading(selected,readingGoal(selected));
  assert.match(opening.text,/8\.45.*linked update/);
  assert.doesNotMatch(opening.text,/\|/u);
});

test("an inaccessible, altered or ambiguous note holds only the affected lesson and its dependents", async () => {
  for (const change of [
    f => f.originals.pop(), f => { f.note.parts[1].text += " Revised."; }, f => { f.note.author = "Unknown"; },
    f => { f.note.selected = false; }, f => { f.note.parts[0].visibility = "private"; }, f => { f.note.issue = "Check"; },
    f => { f.note.links.push(use(f.table)); }, f => { f.note.parts[1].correction = "Also the south."; },
    f => { f.note.parts[1].reading.uncertainty = "unclear"; },
  ]) {
    const f = await setup();
    await f.apply();
    const cat = await f.catalog(), item = f.summary(f.table,cat);
    const old = readingGoal(await f.resolve(item));
    change(f);
    const after = await f.catalog();
    for (const source of [f.table,f.question]) {
      const m = f.summary(source,after);
      assert.match(m.issue,/linked update/);
      assert.ok(!m.task && !m.lesson && !m.canDiscuss);
      assert.doesNotMatch(JSON.stringify(after.deliver({items:[m],intent:"study",sourceIDs:[f.sheet]})),/decimal point/);
    }
    await assert.rejects(f.load(old),{ code:"TUTOR_STALE" });
  }
});

test("only saved readings accept explicit, current, qualified updates and removal is deliberate", async () => {
  for (const make of [
    f => ({ ...f.from,version:"0".repeat(64) }), f => ({ ...f.from,sourceID:randomUUID() }),
    f => ({ ...f.from,id:randomUUID() }), f => ({ ...f.from,segmentID:"unrelated" }),
    f => ({ ...f.from,sourceID:f.sheet }),
  ]) {
    const f = await setup();
    const edit = f.change(make(f));
    assert.equal(materialEdit.safeParse(edit).success,false);
    await assert.rejects(f.apply(edit),{code:"INVALID_CORRECTION"});
  }
  const f = await setup();
  await f.apply();
  assert.throws(() => reviseMaterial([f.table], { id:f.table.id,corrections:[{segmentID:"line",text:""}] }),
    {code:"INVALID_EDIT"});
  await f.apply(f.change(null));
  const unlinked = await f.catalog(), prompt = f.summary(f.question,unlinked);
  assert.ok(prompt.lesson && !prompt.hasCorrectionSource && !prompt.task);
  const [delivery] = unlinked.deliver({ items:[prompt],intent:"study",sourceIDs:[f.sheet] },["answer"]);
  assert.deepEqual(delivery.help,[]);
  assert.doesNotMatch(JSON.stringify(delivery),/CANARY/);
  await f.apply(f.change(null,""));
  const restored = await f.catalog();
  assert.equal(f.table.parts[1].correction,undefined);
  assert.equal(f.table.parts[1].correctionFrom,undefined);
  assert.ok(f.summary(f.question,restored).task);
  assert.equal(f.summary(f.note,restored).updates,undefined);
});

test("cell boundaries are recomputed from one corrected line or withheld", () => {
  const row = { text:"A\t23\t0", reading:{ role:"row", method:"text", cells:["A","23","0"] } };
  assert.deepEqual(displayCells({ ...row, correction:"A\t\t34" }),["A","","34"]);
  for (const correction of ["B | A | –", "A\t9", "North\t8\n9\t11", 'North\t"8"\t9']) {
    assert.equal(displayCells({ ...row,correction }),undefined);
  }
  assert.equal(displayCells({ ...row,reading:{...row.reading,method:"vision"},correction:"A\t9\t4" }),undefined);
});

test("an ambiguous or wide update uses the whole reading instead of a partial table", async () => {
  for (const text of ["North now reads 8.45", "| North | 8 | 45 |"]) {
    const f = await setup();
    await f.apply(f.change(f.from,text));
    const cat = await f.catalog(), table = f.summary(f.table,cat);
    assert.deepEqual(table.reference,{kind:"reading",parts:[]});
    const [delivery] = cat.deliver({ items:[table],intent:"study",sourceIDs:table.sourceIDs });
    const corrected = delivery.parts.find(p => p.correction);
    assert.equal(corrected.reading.cells,undefined);
    assert.equal(corrected.correction,text);
    assert.doesNotMatch(JSON.stringify(publicReading(delivery)),/\b845\b|CANARY/);
  }
  const f = await setup();
  f.table.parts[2].text = "| South | " + "2".repeat(680) + " |";
  await f.apply();
  const cat = await f.catalog();
  assert.deepEqual(f.summary(f.question,cat).reference,{kind:"reading",parts:[]});
});

test("the compact reference never truncates the supporting note", async () => {
  const f = await setup();
  f.note.parts[1].text = qualification.repeat(14);
  await f.apply(f.change({ ...f.from,version:f.summary(f.note,await f.catalog()).version }));
  const item = f.summary(f.question,await f.catalog());
  assert.ok(item.hasCorrectionSource && item.lesson);
  assert.deepEqual(item.reference,{ kind:"reading",parts:[] });
});

test("a very large table with a correction can be opened in full but never offered as a truncated lesson", async () => {
  const f = await setup();
  f.table.parts[2].text = "Very wide cell ".repeat(1100);
  await f.apply();
  const cat = await f.catalog();
  const table = f.summary(f.table,cat);
  assert.ok(table.canDiscuss && !table.lesson);
  await assert.rejects(f.resolve(table),{ code:"TUTOR_STALE" });
});
