import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { FileStore } from "../dist/files.js";
import { materialCatalog } from "../dist/material-catalog.js";
import { lessonVisual, materialVisual } from "../dist/material-visual.js";
import { MaterialService } from "../dist/materials.js";
import { entities, passages, sources, subjects } from "../dist/schema.js";

const middle = { first: 2, last: 3, total: 4 };
const edge = [0,0,500,1000];

async function fixture(page, readingPages, region = edge) {
  const id = randomUUID(), sourceID = randomUUID(), segmentID = "p" + page + "-s1";
  const source = { id: sourceID, kind: "pdf", digest: "fixture", storageKey: "shared", photos: null, readingPages };
  const reading = { method: "vision", role: "figure", parentID: null, region, diagram: "Two lines cross." };
  const part = { sourceID, segmentID, page, role: "figure", visibility: "open", text: "[figure]", reading };
  const fields = { id, sourceID, structure: 3, selected: true, role: "figure", title: "Angles", order: 0,
    author: null, collection: null, issue: null, protectedFields: [], links: [], parts: [part] };
  const db = {
    transaction: f => f(db),
    select: () => ({ from: table => ({ where() {
      if (table === subjects) return [{ revisionId: "revision" }];
      if (table === sources) return Object.assign([source], { orderBy: () => [source] });
      if (table === passages) return [{ sourceID, page, id: segmentID, text: part.text, reading }];
      assert.equal(table,entities);
      return [{ record: { id, kind: "material", isRetired: false, fields } }];
    } }) }),
  };
  const catalog = await materialCatalog(db,"reader","subject",true);
  const [item] = await catalog.studySummaries();
  const [delivery] = catalog.deliver({ items: [item], sourceIDs: [sourceID], intent: "tutor" });
  const body = { id, sourceID, segmentID, version: item.version };
  const signal = new AbortController().signal;
  return { source, reference: item.reference.kind,
    preview: render => new MaterialService(db,{}).figure("reader","subject",body,signal,render),
    lesson: render => lessonVisual(db,"reader","subject",delivery,segmentID,signal,render),
    material: () => materialVisual(db,"reader","subject",delivery,segmentID,signal),
  };
}

test("a single detected figure cannot authorize an entire page or a page outside the saved reading", async t => {
  const file = t.mock.method(FileStore.prototype,"bytes",async () => assert.fail("Unexpected file access"));
  for (const f of [await fixture(2,null,[0,0,1000,1000]), await fixture(2,middle,null),
    await fixture(1,middle), await fixture(4,middle), await fixture(2,{ ...middle, total: 2 })]) {
    assert.equal(f.reference,"original");
    assert.deepEqual(await f.preview(),{ jpeg: null });
    assert.equal(await f.lesson(),undefined);
    assert.equal(await f.material(),undefined);
  }
  assert.equal(file.mock.callCount(),0);
});

test("a diagram touching the page edge keeps its exact physical page and crop on both range boundaries", async t => {
  const bytes = await createCanvas(200,100).encode("jpeg",95);
  t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  for (const page of [2,3]) {
    const f = await fixture(page,middle);
    assert.equal(f.reference,"figure");
    const render = async (input,n,pdf) => {
      assert.equal(n,page);
      assert.equal(pdf,true);
      return input;
    };
    const study = await f.preview(render), lesson = await f.lesson(render);
    assert.deepEqual(Buffer.from(study.jpeg,"base64"),lesson.jpeg);
    const image = await loadImage(lesson.jpeg);
    assert.deepEqual([image.width,image.height],[100,100]);
  }
});

test("a change of reading pages during render invalidates the crop even if the same page remains selected", async t => {
  const bytes = await createCanvas(200,100).encode("jpeg",95);
  t.mock.method(FileStore.prototype,"bytes",async () => bytes);
  for (const range of [{ ...middle, first: 3 }, { ...middle, first: 1 }, null]) {
    for (const path of ["preview","lesson"]) {
      const f = await fixture(2,middle);
      const result = await f[path](async input => {
        f.source.readingPages = range;
        return input;
      });
      assert.equal(f.source.readingPages,range);
      assert.deepEqual(result,path === "preview" ? { jpeg: null } : undefined);
    }
  }
});
