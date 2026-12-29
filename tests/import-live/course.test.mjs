import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkReading, importManifest, prepare } from "./course.mjs";
import { digest, exchange } from "./exchange.mjs";

const pages = { first: 2, last: 3, total: 4 };
const file = { title: "Notes", path: "/notes.pdf", kind: "pdf", readingPages: pages };
const manifest = { subject: "Fruit", files: [file] };

test("only PDF study guides accept a proper inclusive physical page range", () => {
  const valid = readingPages => importManifest.safeParse({ ...manifest, files: [{ ...file, readingPages }] }).success;
  for (const range of [pages, { ...pages, first: 1, last: 1 }, { ...pages, first: 4, last: 4 }]) assert.ok(valid(range));
  for (const patch of [{ first: 0 }, { first: 4 }, { last: 5 }, { first: 1, last: 4 }, { last: 2.5 },
    { total: "4" }, { total: undefined }, { total: 2 ** 53 }, { extra: 1 }]) assert.ok(!valid({ ...pages, ...patch }));
  assert.ok(!valid(null));
  const text = { title: "Intro", path: "/intro.txt", kind: "text" };
  assert.ok(importManifest.safeParse({ ...manifest, files: [text, file] }).success);
  for (const kind of ["images", "text", "markdown"])
    assert.ok(!importManifest.safeParse({ ...manifest, files: [{ ...file, kind }] }).success);
  assert.ok(!importManifest.safeParse({ ...manifest, objectives: true }).success);
});

test("retired storage manifests cannot silently opt into a guide", () => {
  for (const materialsOnly of [true, false, null])
    assert.ok(!importManifest.safeParse({ ...manifest, files: [{ ...file, readingPages: undefined }], materialsOnly }).success);
});

test("replay and pinned page reuse bind the range as well as the original file", t => {
  const root = mkdtempSync(join(tmpdir(), "course-"));
  t.after(() => rmSync(root, { recursive: true }));
  const path = join(root, "notes.pdf"), bytes = Buffer.from("opaque upload bytes");
  writeFileSync(path, bytes);
  function source(readingPages) {
    const { metadata, sha256 } = prepare({ ...file, path, readingPages });
    return { ...metadata, sha256 };
  }
  const whole = source();
  assert.equal(JSON.stringify(whole), JSON.stringify({ title: "Notes", kind: "pdf", sha256: digest(bytes) }));
  const scoped = source(pages);
  assert.deepEqual(scoped, { ...whole, readingPages: pages });
  const result = exchange(root, scoped, {}).finish();
  writeFileSync(join(root, "result.json"), JSON.stringify(result));
  const replay = { replay: root, pin: result.digest };
  assert.equal(exchange(root, scoped, replay).finish().digest, result.digest);
  for (const options of [replay, { pagesFrom: root, pagesPin: result.digest }]) {
    for (const changed of [whole, source({ ...pages, first: 1 }), source({ ...pages, total: 5 })])
      assert.throws(() => exchange(root, changed, options), /settings changed/);
  }
});

test("every extracted passage and material part stays within its selected PDF pages", () => {
  const part = { sourceID: "pdf", segmentID: "a", page: 2 };
  const passages = [{ id: "a", page: 2 }, { id: "b", page: 3 }];
  const check = (rows, parts) => checkReading("pdf", pages, rows, [{ parts }]);
  check(passages, [part, { ...part, segmentID: "b", page: 3 }]);
  for (const page of [null, 1, 2.5, 4])
    assert.throws(() => check([...passages, { id: "hidden", page }], [part]), /outside/);
  for (const change of [{ segmentID: "absent" }, { page: 3 }, { page: 1 }, { sourceID: "other" }])
    assert.throws(() => check(passages, [part, { ...part, ...change }]), /source|passage/);
  assert.throws(() => check(passages, []), /Empty/);
});

test("repairing rejected pages requires a pinned page recording and excludes full replay", () => {
  const valid = options => importManifest.safeParse({ ...manifest, retryRejectedPages: true, ...options }).success;
  const pin = "a".repeat(64), pages = { pagesFrom: "/prior", pagesPin: pin };
  assert.ok(valid(pages));
  for (const options of [{}, { pagesFrom: "/prior" }, { replay: "/prior", pin },
    { ...pages, replay: "/prior", pin }, { ...pages, retryRejectedPages: "true" }]) assert.ok(!valid(options));
});
