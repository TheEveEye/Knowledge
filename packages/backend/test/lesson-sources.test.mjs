import assert from "node:assert/strict";
import { test } from "node:test";
import { materialCatalog } from "../dist/material-catalog.js";
import { canStartReading } from "../dist/lesson-reading.js";
import { lessonSources, resolveReading } from "../dist/lesson-sources.js";
import { FileStore } from "../dist/files.js";
import { MaterialService } from "../dist/materials.js";
import { entities, materialSessions, passages, sources, subjects } from "../dist/schema.js";

const part = (segmentID, text, changes = {}) => ({ sourceID: "one", segmentID, text, page: 1,
  role: "reading", visibility: "open", ...changes });
const reading = (id, parts, changes = {}) => ({ id, sourceID: parts[0].sourceID, role: parts[0].role, order: 0,
  selected: true, structure: 2, title: "CANARY", links: [], collection: "CANARY", author: "CANARY",
  issue: null, protectedFields: [], parts, ...changes });
const link = (relation, targetID, origin = "learner") => ({ relation, targetID, origin });

// Exercise catalog deliveries, pins and the actual serialized lesson
// evidence together, using only in-memory approved records.
async function setup(items, segmentID, page) {
  const originals = [...new Set(items.map(i => i.sourceID))].map(id => ({ id, kind: "text" }));
  const db = {
    transaction: f => f(db),
    select: () => ({ from: table => ({ leftJoin: () => ({ where: () => ({ orderBy: () => [] }) }), where: () => {
      if (table === subjects) return [{ revisionId: "revision" }];
      if (table === materialSessions) return [{ state: { scope, opened: [], messages: [] }, version: 1 }];
      if (table === sources) return Object.assign(originals,{ orderBy: () => originals });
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
