import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { DomainError } from "../dist/core.js";
import { FileStore } from "../dist/files.js";
import { MaterialService } from "../dist/materials.js";
import { entities, passages, sources, subjects } from "../dist/schema.js";

const sourceID = "7aab4acc-e884-4ffd-a9c2-9ecd9528b058";
const id = "fbde81a4-2650-4b46-bc3b-cb126733bf50";
const other = "45c9ed3c-3a4b-4245-bc00-300f1b1b8c5c";
const drawing = { segmentID: "f", sourceID, text: "[figure]", page: 1, role: "figure", visibility: "open",
  reading: { role: "figure", method: "vision", parentID: null, diagram: "Two lines cross.",
    region: [100,100,500,400], turn: 90 } };
const none = { jpeg: null };

async function setup(change = {}) {
  const part = { ...structuredClone(drawing), ...change };
  const entry = { id, sourceID, role: "example", order: 0, selected: true, structure: 3, title: "Sketch",
    links: [], collection: null, author: null, issue: null, protectedFields: [], parts: [part] };
  const entries = [entry];
  const owners = [{ revisionId: "revision" }];
  const originals = [{ id: sourceID, kind: "pdf", digest: "digest", storageKey: "key", photos: null }];
  const page = [{ id: "f", text: part.text, reading: structuredClone(part.reading) }];
  let active = 0, pageReads = 0;
  const db = {
    async transaction(f, options) {
      assert.equal(options.accessMode,"read only");
      active++;
      try { return await f(db); } finally { active--; }
    },
    select: () => ({ from: table => ({ leftJoin: () => ({ where: () => ({ orderBy: () => [] }) }), where: () => {
      if (table === subjects) return owners;
      if (table === sources) return Object.assign(originals,{ orderBy: () => originals });
      if (table === passages) {
        pageReads++;
        return page.map(row => ({ sourceID, page: 1, ...row }));
      }
      assert.equal(table,entities);
      return entries.map(fields => ({ record: { id: fields.id, kind: "material", isRetired: false, fields } }));
    } }) }),
  };
  const service = new MaterialService(db,{});
  const body = async () => ({ id, version: (await service.search("owner","subject","")).items.find(i => i.id === id).version,
    sourceID, segmentID: "f" });
  const request = await body();
  const controller = new AbortController();
  const load = (render, input = request, signal = controller.signal) => service.figure("owner","subject",input,signal,render);
  const search = async (q = "") => {
    pageReads = 0;
    const { items } = await service.search("owner","subject",q);
    return { items, pageReads };
  };
  return { db, entry, entries, owners, originals, page, body, request, load, controller, search, active: () => active };
}

test("the student list checks candidate page metadata in batches without reading files or promising refused previews", async t => {
  const file = t.mock.method(FileStore.prototype,"bytes",async () => { throw Error("list tried to open a file"); });
  const { entry, entries, page, request, search } = await setup();
  entries.push({ ...entry,id: other, title: "Angles", parts: [{ ...drawing, segmentID: "g", page: 2 }] });
  page.push({ id: "g", text: drawing.text, reading: drawing.reading, page: 2 });
  page.push({ id: "r", text: "private", reading: { role: "response", region: [0,0,50,50] } });
  let result = await search();
  assert.equal(result.pageReads,1);
  assert.deepEqual(result.items.map(i => i.reference),[
    { kind: "original", parts: [] },
    { kind: "figure", parts: [{ sourceID, segmentID: "g" }] },
  ]);
  assert.doesNotMatch(JSON.stringify(result),/private|"region"|"diagram"/u);
  assert.equal(result.items[0].version,request.version);
  page.pop();
  assert.equal((await search("Sketch")).items[0].reference.kind,"figure");
  page[0].sourceID = other;
  assert.deepEqual((await search("Sketch")).items[0].reference,{ kind: "original", parts: [] });
  assert.deepEqual(await search("missing"),{ items: [], pageReads: 0 });
  assert.equal(file.mock.callCount(),0);
});

test("the crop reports only approved label IDs at a trimmed edge, with unchanged pixels", async t => {
  const { entry, page, load, body } = await setup();
  const canvas = createCanvas(1000,1000);
  const bytes = await canvas.encode("jpeg",98);
  t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  const render = async input => input;
  page.push({ id: "next", text: "[figure]", reading: { role: "figure", region: [100,380,500,800] } });
  const before = await load(render);
  for (const [segmentID, text, y] of [["safe", "x", 120],["edge","X",370]]) {
    const reading = { method:"vision", role:"body", parentID:"f", region:[150,y,180,y+20], turn:90 };
    entry.parts.push({ sourceID, segmentID, text, reading, role:"reading", visibility:"open", page:1 });
    page.push({ id:segmentID, text, reading });
  }
  const after = await load(render,await body());
  assert.deepEqual(after, { ...before, clippedLabels:["edge"] });
  entry.parts.at(-1).visibility = "private";
  assert.deepEqual(await load(render,await body()), none);
});

test("a figure preview returns only a rotated bounded JPEG and a partial flag", async t => {
  const fixture = await setup();
  const { page, load, active } = fixture;
  const canvas = createCanvas(1000,1000), c = canvas.getContext("2d");
  c.fillStyle = "red";
  c.fillRect(0,0,1000,1000);
  c.fillStyle = "white";
  c.fillRect(100,100,400,280);
  const bytes = await canvas.encode("jpeg",98);
  t.mock.method(FileStore.prototype,"bytes",async source => {
    assert.equal(active(),0);
    assert.equal(source.storageKey,"key");
    return bytes;
  });
  page.push({ id: "next", text: "[figure]", reading: { role: "figure", region: [100,380,500,800] } });
  const result = await load(async input => {
    assert.equal(active(),0);
    page.reverse();
    return input;
  });
  assert.deepEqual(Object.keys(result).sort(),["jpeg","partial"]);
  assert.ok(result.partial);
  assert.match(result.jpeg,/^\/9j\//u);
  const image = await loadImage(Buffer.from(result.jpeg,"base64"));
  assert.deepEqual([image.width,image.height],[272,400]);
  const out = createCanvas(image.width,image.height).getContext("2d");
  out.drawImage(image,0,0);
  const pixels = out.getImageData(0,0,image.width,image.height).data;
  for (let i=0; i<pixels.length; i+=4) assert.ok(pixels[i]-pixels[i+1] < 40);
  page.shift();
  assert.deepEqual(await load(async () => { throw new DomainError("UNREADABLE_PAGE","Unreadable"); }),none);
  assert.equal((await load(async () => bytes)).partial,false);
});

test("only the pinned local figure is eligible, never a page, protected work, context, or arbitrary segment", async t => {
  const file = t.mock.method(FileStore.prototype,"bytes",async () => Buffer.alloc(0));
  const { load, request, body, entry, entries, page, owners } = await setup();
  for (const change of [{ id: other },{ sourceID: other },{ version: "0".repeat(64) },{ segmentID: "unknown" }])
    assert.deepEqual(await load(undefined,{ ...request,...change }),none);
  for (const change of [{ sourceID: "x" },{ region: [0,0,1000,1000] },{ segmentID: "" }])
    await assert.rejects(load(undefined,{ ...request,...change }),{ name: "ZodError" });
  for (const change of [{ visibility: "private" },{ role: "work" },{ correction: "X" },{ role: "solution" },
    { reading: { ...drawing.reading, region: [0,0,1000,1000] } },{ reading: { ...drawing.reading, region: null } }])
    assert.deepEqual(await (await setup(change)).load(),none);
  page.push({ id: "work", text: "CANARY", reading: { role: "response", region: [110,120,400,300] } });
  assert.deepEqual(await load(),none);
  page.pop();
  const reading = { method: "vision", role: "body", parentID: null, region: [150,150,180,180] };
  entry.parts.push({ ...drawing, segmentID: "unrelated", role: "reading", text: "Other", reading });
  page.push({ id: "unrelated", text: "Other", reading });
  assert.deepEqual(await load(undefined,await body()),none);
  entry.parts.pop();
  page.pop();
  entries.push({ ...entry,id: other });
  entry.links = [{ relation: "uses", targetID: other, origin: "learner" }];
  entry.parts = [{ ...drawing, role: "reading", text: "Explanation", segmentID: "text",
    reading: { method: "vision", role: "body", parentID: null } }];
  assert.deepEqual(await load(undefined,await body()),none);
  owners.pop();
  await assert.rejects(load(),{ code: "NOT_FOUND" });
  assert.equal(file.mock.callCount(),0);
});

test("approval, file identity, excluded neighbors and ownership are rechecked after conversion", async t => {
  const jpeg = await createCanvas(500,500).encode("jpeg",90);
  t.mock.method(FileStore.prototype,"bytes",async () => jpeg);
  for (const mutate of [f => { f.entry.title = "Updated"; }, f => f.originals.pop(),
    f => { f.originals[0].digest = "changed"; },f => f.controller.abort(),
    f => f.page.push({ id: "new", text: "CANARY", reading: { role: "response", region: [700,700,780,780] } })]) {
    const f = await setup();
    let rendered = false;
    assert.deepEqual(await f.load(async () => { rendered = true; mutate(f); return jpeg; }),none);
    assert.ok(rendered);
  }
  const f = await setup();
  await assert.rejects(f.load(async () => { f.owners.pop(); return jpeg; }),{ code: "NOT_FOUND" });
});

test("rapid scrolling bounds concurrent renders, drops queued cancellations and releases both slots", async t => {
  const { load } = await setup();
  const jpeg = await createCanvas(500,500).encode("jpeg",90);
  t.mock.method(FileStore.prototype,"bytes",async () => jpeg);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  let active = 0, peak = 0, count = 0;
  const render = async () => {
    peak = Math.max(peak,++active);
    if (++count === 2) started.resolve();
    await resume.promise;
    active--;
    return jpeg;
  };
  const pending = [load(render),load(render)];
  await started.promise;
  const removed = new AbortController();
  const queued = load(render,undefined,removed.signal);
  for (let i=0; i<7; i++) pending.push(load(render));
  assert.deepEqual(await load(render),none);
  removed.abort();
  assert.deepEqual(await queued,none);
  pending.push(load(render));
  resume.resolve();
  for (const result of await Promise.all(pending)) assert.ok(result.jpeg);
  assert.equal(peak,2);
  assert.equal(count,10);
});

test("a separate solution can accompany a worked sketch only with verified, disjoint locations", async t => {
  const { entry, page, body, load } = await setup();
  const answer = { ...drawing, segmentID:"s", role:"solution", visibility:"answer", text:"CANARY",
    reading:{ role:"solution", method:"vision", turn:90, region:[140,510,490,580], parentID:null } };
  entry.parts.push(answer);
  const bytes = await createCanvas(500,500).encode("jpeg",90);
  const access = t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  const get = async () => load(async bytes => bytes, await body());
  assert.deepEqual(await get(),none);
  const row = { id:"s", text:answer.text, reading:structuredClone(answer.reading) };
  page.push(row);
  delete row.reading.region;
  assert.deepEqual(await get(),none);
  row.reading.region = [140,600,490,620];
  assert.deepEqual(await get(),none);
  answer.reading.region = row.reading.region = [150,200,300,300];
  assert.deepEqual(await get(),none);
  answer.reading.region = row.reading.region = [110,405,490,480];
  assert.deepEqual(await get(),none);
  answer.reading.region = row.reading.region = [140,510,490,580];
  for (const role of ["reading","question","assignment"]) {
    entry.role = role;
    assert.deepEqual(await get(), none);
  }
  assert.equal(access.mock.callCount(),0);
  entry.role = "example";
  assert.match((await get()).jpeg,/^\/9j\//u);
  const invalid = async () => { throw new DomainError("UNREADABLE_PAGE","Unreadable"); };
  assert.deepEqual(await load(invalid, await body()),none);
  entry.parts[0].reading.region = page[0].reading.region = [0,0,1000,1000];
  assert.deepEqual(await get(),none);
});

test("the original page still vetoes uncertain sketches and figures nested under protected headings", async t => {
  const file = t.mock.method(FileStore.prototype,"bytes",async () => Buffer.alloc(0));
  const f = await setup({ reading:{ ...drawing.reading, uncertainty:"The student's work may be inside the diagram." } });
  assert.deepEqual(await f.load(),none);
  for (const role of ["response","solution","blank","deleted"]) {
    const scope = await setup({reading:{...drawing.reading,parentID:"heading"}});
    scope.page.push({id:"heading",text:"Title",reading:{role:"heading",parentID:"p",region:[100,10,140,20]}},
      {id:"p",text:"CANARY",reading:{role,parentID:null,region:[100,25,140,40]}});
    assert.deepEqual(await scope.load(),none);
  }
  assert.equal(file.mock.callCount(),0);
});

test("a disclosed mark, private step or question blocks every visual path before source access", async t => {
  const { materialCatalog } = await import("../dist/material-catalog.js");
  const { lessonVisual, materialVisual } = await import("../dist/material-visual.js");
  const file = t.mock.method(FileStore.prototype,"bytes",async () => Buffer.alloc(0));
  for (const change of [
    ({ entry }) => { entry.role = "question"; },
    ({ entry }) => { entry.role = "assignment"; },
    ({ entry, page }) => { page[0].reading.diagram = entry.parts[0].reading.diagram = "Point B is circled in red."; },
    ({ entry, page }) => { page[0].reading.diagram = entry.parts[0].reading.diagram = "Svaret B är inringat."; },
    ({ entry, page }) => { entry.role = "figure"; page[0].reading.diagram = entry.parts[0].reading.diagram = "Correct answer B."; },
    ({ page }) => { page.push({ id:"h", text:"Points", reading:{ role:"heading", region:[100,10,140,20], marks:"Learner circled B" } }); },
    ({ page }) => { page[1].reading.uncertainty = "May overlap the drawing."; },
    ({ entry }) => { entry.parts[1].concern = "Location uncertain."; },
    ({ entry }) => { Object.assign(entry.parts[1],{ visibility:"private",role:"work" }); },
    ({ entry }) => { entry.parts.push({ ...entry.parts[1],segmentID:"r",visibility:"private",role:"work" }); },
  ]) {
    const f = await setup();
    const reading = { method:"vision",turn:90,role:"step",parentID:null,region:[100,510,400,575] };
    f.entry.parts.push({ segmentID:"s",sourceID,text:"B",role:"solution",page:1,visibility:"answer",reading });
    f.page.push({ id:"s",text:"B",reading:structuredClone(reading) });
    change(f);
    const catalog = await materialCatalog(f.db,"owner","subject",true);
    const request = await f.body();
    const [item] = catalog.deliver({ items:[{id,version:request.version}], sourceIDs:[sourceID], intent:"tutor" });
    const exclusions = catalog.exclusions(id), signal = f.controller.signal;
    assert.deepEqual(await f.load(undefined,request),none);
    assert.equal(await lessonVisual(f.db,"owner","subject",item,"f",signal,undefined,exclusions),undefined);
    assert.equal(await materialVisual(f.db,"owner","subject",item,"f",signal,exclusions),undefined);
  }
  assert.equal(file.mock.callCount(),0);
});
