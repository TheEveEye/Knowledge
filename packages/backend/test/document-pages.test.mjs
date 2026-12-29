import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { configureImportConcurrency, withWorkerJob } from "../dist/import-work.js";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === new URL("../dist/document-vision.js", import.meta.url).href && name === "node:child_process")
      return { shortCircuit: true, url: new URL("./document-renderer.mjs", import.meta.url).href };
    return next(name, context);
  },
});
const { reconstructDocument } = await import("../dist/document-layout.js");
const { photoManifest } = await import("../dist/document-vision.js");
hooks.deregister();

function photos(n, size = 100) {
  const bytes = Buffer.concat(Array.from({ length: n }, (_, i) =>
    Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(size - 3, i + 1)])));
  const files = Array.from({ length: n }, (_, i) => ({ name: i + ".jpg", byteCount: size }));
  return [bytes, photoManifest(bytes, files)];
}

const part = (key, role, text, extras) => ({ key, role, text, parent: null, region: [0, 0, 600, 800],
  cells: [], marks: "", uncertainty: "", diagram: "", ...extras });
const reading = page => ({ turn: "0", parts: [part("a", "body", "Page " + page)], links: [] });

function fixture(reply = reading, state = {}) {
  const controller = new AbortController();
  const job = { kind: "import", id: "job", userId: "owner", leaseId: "lease", input: { sourceID: "source" },
    selection: { model: "fixture" }, createdAt: new Date(), queueMs: 0,
    checkpoint: state.checkpoint ?? { retained: true }, progress: state.progress ?? {} };
  const checkpoints = [], progress = [], calls = [];
  const ai = {
    async respond(user, selection, kind, instructions, messages, schema, signal) {
      assert.equal(user, job.userId);
      assert.equal(kind, "document_reading");
      assert.deepEqual(selection, job.selection);
      assert.ok(schema.properties.parts.items.required.includes("diagram"));
      const [input, image] = messages[0].content;
      const { page, total, validationIssues, ...rest } = JSON.parse(input.text);
      assert.deepEqual(rest, {});
      assert.ok(total >= page);
      assert.equal(image.detail, "high");
      assert.equal(Buffer.from(image.image_url.split(",")[1], "base64").at(-1), page);
      calls.push(page);
      return { text: JSON.stringify(await reply(page, signal, validationIssues)), requestID: randomUUID() };
    },
  };
  let writing = false;
  const queue = {
    async checkpoint(claim, snapshot, count) {
      assert.equal(claim, job);
      assert.equal(snapshot.retained, true);
      assert.equal(writing, false);
      writing = true;
      await delay(3);
      checkpoints.push(snapshot);
      progress.push(count);
      writing = false;
    },
    async report(claim, count) {
      assert.equal(claim, job);
      assert.equal(writing, false);
      progress.push(count);
    },
  };
  return { job, checkpoints, progress, calls, queue, controller,
    saved: () => ({ checkpoint: checkpoints.at(-1), progress: progress.at(-1) }),
    run: ([bytes, manifest], readingPages) => reconstructDocument(bytes, manifest, controller.signal,
      { ai, queue, job, signal: controller.signal, readingPages }) };
}

test("a full visual window completes out of order with serialized, immutable progress", { timeout: 5000 }, async () => {
  const gate = Promise.withResolvers();
  let active = 0, peak = 0;
  const f = fixture(async page => {
    peak = Math.max(peak, ++active);
    if (page < 4) await gate.promise;
    active--;
    return reading(page);
  });
  const checkpoint = f.queue.checkpoint;
  f.queue.checkpoint = async (...args) => {
    await checkpoint(...args);
    gate.resolve();
  };
  const result = await f.run(photos(9));
  assert.equal(peak, 4);
  assert.deepEqual(Object.keys(f.checkpoints[0].readings), ["4"]);
  assert.deepEqual(f.checkpoints.map(c => Object.keys(c.readings).length), [1,2,3,4,5,6,7,8,9]);
  assert.deepEqual(f.progress.map(p => p.completed), [0,1,2,3,4,5,6,7,8,9]);
  assert.deepEqual(result.map(p => p.text), Array.from({ length: 9 }, (_, i) => "Page " + (i + 1)));
  assert.deepEqual(f.job.checkpoint, { retained: true });
});

test("a failed page drains in-flight siblings and resumes holes without recharging accepted pages", async () => {
  const files = photos(8);
  const gate = Promise.withResolvers();
  const f = fixture(async page => {
    if (page === 4) { gate.resolve(); throw Error("interrupted"); }
    await gate.promise;
    return reading(page);
  });
  await assert.rejects(f.run(files), /interrupted/);
  assert.deepEqual(f.calls, [1,2,3,4]);
  assert.deepEqual(Object.keys(f.saved().checkpoint.readings), ["1","2","3"]);
  const retry = fixture(reading, f.saved());
  retry.job.selection.model = "replacement";
  const result = await retry.run(files);
  assert.deepEqual(retry.calls, [4,5,6,7,8]);
  assert.deepEqual(retry.progress.map(p => p.completed), [4,5,6,7,8]);
  assert.deepEqual(result, await fixture().run(files));
  const recovered = fixture(reading, retry.saved());
  assert.deepEqual(await recovered.run(files), result);
  assert.deepEqual(recovered.calls, []);

  const changed = structuredClone(f.saved());
  changed.checkpoint.readings["1"].reading.parts[0].text = "modified";
  for (const [state, bytes] of [[changed, files], [f.saved(), photos(8, 110)]]) {
    const bad = fixture(reading, state);
    await assert.rejects(bad.run(bytes), { code: "INVALID_CHECKPOINT" });
    assert.deepEqual(bad.calls, []);
  }
});

test("abort or lease loss stops publication and leaves earlier sparse receipts usable", async () => {
  for (const reason of ["abort", "lease"]) {
    const gate = Promise.withResolvers();
    const f = fixture(async page => {
      if (page === 1) await gate.promise;
      return reading(page);
    });
    const checkpoint = f.queue.checkpoint;
    f.queue.checkpoint = async (...args) => {
      if (f.checkpoints.length) throw Error("lost lease");
      await checkpoint(...args);
      if (reason === "abort") f.controller.abort(Error("paused"));
      gate.resolve();
    };
    await assert.rejects(f.run(photos(9)), reason === "abort" ? /paused/ : /lost lease/);
    assert.deepEqual(Object.keys(f.saved().checkpoint.readings), ["2"]);
    const retry = fixture(reading, f.saved());
    assert.equal((await retry.run(photos(9))).length, 9);
    assert.deepEqual(retry.calls, [1,3,4,5,6,7,8,9]);
  }
});

test("textless diagrams, table gaps, doubtful cells and response ancestry remain distinct", async () => {
  const f = fixture(() => ({ turn: "90", parts: [
    part("fig", "figure", "", { diagram: "Arrow points from A towards B." }),
    part("a", "body", "A", { parent: "fig" }), part("b", "body", "B", { parent: "fig" }),
    part("table", "table", "", { cells: ["x", "y", "z"] }),
    part("row", "row", "", { parent: "table", cells: ["1", "", "3"], uncertainty: "Check z." }),
    part("answer", "response", "", { marks: "Cross beside the answer" }),
    part("work", "step", "x² − y", { parent: "answer" }),
  ], links: [{ from: "a", to: "b", label: "" }] }));
  const [fig, a, b, header, row, answer, work] = await f.run(photos(1));
  assert.equal(fig.text, "[figure]");
  assert.equal(fig.reading.uncertainty, undefined);
  assert.equal(fig.reading.diagram, "Arrow points from A towards B.");
  assert.equal(fig.reading.marks, undefined);
  assert.equal(a.reading.parentID, fig.id);
  assert.equal(a.reading.links[0].targetID, b.id);
  assert.equal(header.reading.uncertainty, undefined);
  assert.deepEqual(row.reading.cells, ["1", "", "3"]);
  assert.equal(row.reading.uncertainty, "Check z.");
  assert.equal(row.reading.parentID, header.id);
  assert.equal(answer.text, "[response]");
  assert.equal(answer.reading.marks, "Cross beside the answer");
  assert.equal(work.reading.parentID, answer.id);
  assert.equal(work.reading.turn, 90);
  assert.equal(work.text, "x² − y");
});

test("the render size floor still rejects an incomplete converter output", async () => {
  const f = fixture();
  await assert.rejects(f.run(photos(1, 99)), { code: "UNREADABLE_PAGE" });
  assert.deepEqual(f.calls, []);
});

test("concurrent documents share the worker request limit", async () => {
  let active = 0, peak = 0;
  const run = async () => {
    const f = fixture(async page => {
      peak = Math.max(peak, ++active);
      await delay(15);
      active--;
      return reading(page);
    });
    await withWorkerJob(f.job, async () => { await f.run(photos(5)); });
    assert.equal(f.calls.length, 5);
  };
  configureImportConcurrency(2);
  try { await Promise.all([run(), run()]); }
  finally { configureImportConcurrency(4); }
  assert.equal(peak, 2);
});

// Minimal, uncompressed PDF with two text pages and two image routes.
// No PDF authoring library or external converter needed.
function mixedPDF() {
  const streams = ["BT /F 12 Tf 12 70 Td (1. First) Tj ET", "", "BT /F 12 Tf 20 70 Td (After) Tj ET", ""];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R] /Count 4 /MediaBox [0 0 100 100] /Resources << /Font << /F 3 0 R >> >> >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...streams.flatMap((s, i) => [
      "<< /Type /Page /Parent 2 0 R /Contents " + (5 + 2 * i) + " 0 R >>",
      "<< /Length " + s.length + " >>\nstream\n" + s + "\nendstream",
    ]),
  ];
  let pdf = "%PDF-1.4\n", xref = "xref\n0 12\n0000000000 65535 f \n";
  for (const [i, object] of objects.entries()) {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  return Buffer.from(pdf + xref + "trailer\n<< /Size 12 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF");
}

test("mixed PDF keeps layout ancestry local across a restored visual page", async () => {
  const files = [mixedPDF(), null];
  const f = fixture(page => {
    if (page === 4) throw Error("offline");
    return reading(page);
  });
  await assert.rejects(f.run(files), /offline/);
  assert.deepEqual(f.calls, [2,4]);
  const retry = fixture(reading, f.saved());
  const result = await retry.run(files);
  assert.deepEqual(retry.calls, [4]);
  assert.deepEqual(result.map(p => p.text), ["1. First", "Page 2", "After", "Page 4"]);
  assert.deepEqual(result.map(p => p.id), ["p1-s1", "p2-s1", "p3-s1", "p4-s1"]);
  assert.equal(result[2].reading.parentID, null);
  assert.deepEqual(result, await fixture().run(files));
  const counts = [...f.progress, ...retry.progress].map(p => p.completed);
  assert.deepEqual(counts, counts.toSorted((a, b) => a - b));
  assert.equal(counts.at(-1), 4);
});

test("scanned pages and photos require an explicit recognition context", async () => {
  await assert.rejects(reconstructDocument(mixedPDF(), null), { code: "NEEDS_OCR" });
  await assert.rejects(reconstructDocument(...photos(1)), { code: "NEEDS_OCR" });
});

test("the selected PDF interval alone supplies text, images, progress and citations, including on resume", async () => {
  const files = [mixedPDF(), null], scope = { first: 2, last: 3, total: 4 };
  const f = fixture();
  const result = await f.run(files, scope);
  assert.deepEqual(result.map(p => [p.id, p.text]), [["p2-s1", "Page 2"], ["p3-s1", "After"]]);
  assert.deepEqual(f.calls, [2]);
  assert.ok(f.progress.every(p => p.total === 2 && p.completed <= 2));
  assert.equal(f.progress.at(-1).completed, 2);
  const retry = fixture(reading, f.saved());
  assert.deepEqual(await retry.run(files, scope), result);
  assert.deepEqual(retry.calls, []);
  for (const changed of [undefined, { ...scope, first: 1 }, { ...scope, first: 3 }]) {
    const invalid = fixture(reading, f.saved());
    await assert.rejects(invalid.run(files, changed), { code: "INVALID_CHECKPOINT" });
    assert.deepEqual(invalid.calls, []);
  }
});

test("page selection never expands an invalid PDF request to the whole file", async () => {
  const files = [mixedPDF(), null];
  for (const [first, last, total] of [[0,2,4],[1,2.5,4],[2,1,4],[1,4,4],[2,5,4],[2,2,3],[2,2,5]]) {
    const f = fixture();
    await assert.rejects(f.run(files, { first, last, total }), { code: "INVALID_PAGES" });
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.progress, []);
  }
  const f = fixture();
  await assert.rejects(f.run(photos(4), { first: 1, last: 1, total: 4 }), { code: "INVALID_PAGES" });
  assert.deepEqual(f.calls, []);
  const single = await f.run(files, { first: 3, last: 3, total: 4 });
  assert.deepEqual(single.map(p => p.id), ["p3-s1"]);
  assert.equal(single[0].reading.parentID, null);
  assert.deepEqual(f.calls, []);
});

async function temporaryDiagnostics(t) {
  // structured() retains encrypted diagnostics on a validation retry.
  const root = await mkdtemp(join(tmpdir(), "knowledge-reading-"));
  const old = { SOURCE_DIRECTORY: process.env.SOURCE_DIRECTORY, AI_ENCRYPTION_KEY: process.env.AI_ENCRYPTION_KEY,
    AI_ENCRYPTION_KEY_FILE: process.env.AI_ENCRYPTION_KEY_FILE };
  t.after(async () => {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  process.env.SOURCE_DIRECTORY = root;
  process.env.AI_ENCRYPTION_KEY = "11".repeat(32);
  delete process.env.AI_ENCRYPTION_KEY_FILE;
}

test("valid JSON can corrupt notation before whitespace folding, retry the page without guessing a repair", async t => {
  await temporaryDiagnostics(t);
  for (const broken of [
    part("a","equation","\frac{x}{y}"),
    part("a","equation","x \neq y"),
    part("a","step","sin \theta"),
    part("a","row","",{ cells: ["\rho", "S"] }),
    part("a","body","note",{ marks: "check \beta" }),
  ]) {
    const f = fixture((page, signal, issues) => {
      if (!issues.length) return { turn: "0", parts: [broken], links: [] };
      assert.match(issues[0],/control character.*backslash/u);
      return { turn: "0", links: [], parts: [
        part("a","equation","\\frac{x}{y} \\neq \\theta"),
        part("b","row","",{ cells: ["Check\nthis", "P"] }),
      ] };
    });
    const result = await f.run(photos(1));
    assert.deepEqual(f.calls,[1,1]);
    assert.equal(f.checkpoints.length,1);
    assert.equal(result[0].text,"\\frac{x}{y} \\neq \\theta");
    assert.equal(result[1].reading.cells[0],"Check\nthis");
    const retry = fixture(reading,f.saved());
    assert.deepEqual(await retry.run(photos(1)),result);
    assert.deepEqual(retry.calls,[]);
  }
});

test("repair malformed geometry only on the rejected page and keep an empty page as a locator", async t => {
  await temporaryDiagnostics(t);
  const f = fixture((page, signal, issues) => {
    if (page === 1) return { turn: "0", parts: [], links: [] };
    if (!issues.length) return { turn: "0", parts: [part("t", "body", "", { diagram: "A line" })], links: [] };
    assert.match(issues[0], /only on a figure/);
    return reading(page);
  });
  const result = await f.run(photos(2));
  assert.deepEqual(f.calls, [1,2,2]);
  assert.equal(f.checkpoints.length, 2);
  assert.deepEqual(result.map(p => p.id), ["original-1","p2-s1"]);
  const retry = fixture(reading, f.saved());
  assert.deepEqual(await retry.run(photos(2)), result);
  assert.deepEqual(retry.calls, []);
});

test("a diagram locator cannot support a fact, a separate transcribed caption can", async () => {
  const { materialEvidence } = await import("../dist/material-evidence.js");
  const { proposeLinks, restrictedEvidence } = await import("../dist/material-reading.js");
  const reading = { method: "vision", role: "figure", diagram: "One line from left to right" };
  const locator = { sourceID: "source", segmentID: "a", text: "[figure]", reading, role: "figure", visibility: "open" };
  const caption = { ...locator, segmentID: "b", text: "Cross section" };
  const item = { title: "Test", role: "figure", selected: true, parts: [locator, caption], links: [] };
  assert.deepEqual([...restrictedEvidence([item])], ["a"]);
  for (const editions of [[], [{ sourceID: "source", item, retired: false }]]) {
    const allowed = materialEvidence([], editions, new Set());
    assert.equal(allowed("source", "a", locator.text, reading), false);
    assert.equal(allowed("source", "b", caption.text, reading), true);
  }
  proposeLinks([item], item.parts.map(p => ({ id: p.segmentID, kind: "fact", fields: {
    evidence: [{ sourceID: p.sourceID, segmentID: p.segmentID, quote: p.text }] } })));
  assert.deepEqual(item.links.map(l => l.targetID), ["b"]);
});
