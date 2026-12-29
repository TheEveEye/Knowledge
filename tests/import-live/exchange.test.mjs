import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { digest, exchange, pending, reply } from "./exchange.mjs";
import { collectIDs, randomUUID as entityID } from "./identifiers.mjs";

const endpoint = "https://api.openai.com/v1/responses";
function post(sourceID, text = "One pear.", name = "knowledge_extraction") {
  return { headers: { Authorization: "Bearer fixture" }, method: "POST", redirect: "error",
    signal: AbortSignal.timeout(3000), body: JSON.stringify({
      model: "fixture", store: false, stream: true, instructions: "Read this passage.",
      input: [{ role: "user", content: JSON.stringify({ sourceID, text }) }],
      text: { format: { strict: true, type: "json_schema", name, schema: { type: "object" } } },
    }) };
}
function directory(t) {
  const root = mkdtempSync("/tmp/import-test-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

test("single-use role packets, pinned replay and fresh source binding", async t => {
  const root = directory(t), source = { subject: "Fruit" }, sourceID = randomUUID();
  const live = exchange(root, source, {});
  const dir = join(root, "1");
  const waiting = live.handle(endpoint, post(sourceID));
  assert.ok(!JSON.stringify(pending(dir)).includes("Bearer"));
  reply(dir, { sourceID, quote: "One pear." });
  assert.throws(() => reply(dir, {}), /already answered/);
  assert.match(await (await waiting).text(), /response.completed/);
  const result = live.finish();
  writeFileSync(join(root, "result.json"), JSON.stringify({ ...result, imports: [{ sourceID }] }));
  const options = { replay: root, pin: result.digest };
  const again = () => exchange(directory(t), source, options);
  const replay = again(), fresh = randomUUID();
  replay.bind(0, fresh);
  const response = await (await replay.handle(endpoint, post(fresh))).text();
  assert.ok(response.includes(fresh) && !response.includes(sourceID));
  assert.equal(replay.finish().digest, result.digest);
  await assert.rejects(replay.handle(endpoint, post(fresh)), /No matching/);
  assert.throws(() => again().finish(), /Unused/);
  assert.throws(() => exchange(directory(t), {}, options), /settings changed/);
  await assert.rejects(again().handle(endpoint, post(sourceID, "Changed")), /No matching/);
  writeFileSync(join(dir, "reply.json"), "{}");
  assert.throws(again, /Recording changed/);
});

test("wrong provider, other roles and cancellation cannot produce an import response", async t => {
  await assert.rejects(exchange(directory(t), {}, {}).handle(endpoint + "/extra", post("a")), /Unexpected/);
  await assert.rejects(exchange(directory(t), {}, {}).handle(endpoint, post("b", "", "knowledge_tutor_answer")), /structured worker/);
  const root = directory(t), control = new AbortController();
  const active = exchange(root, {}, {});
  const waiting = active.handle(endpoint, { ...post("c"), signal: control.signal });
  control.abort();
  await assert.rejects(waiting, /aborted/);
  assert.throws(() => pending(join(root, "1")), /expired/);
  assert.throws(() => active.finish(), /aborted/);
});

test("only the interactive library accepts typed teaching and a separate source check", async t => {
  const root = directory(t);
  const manual = exchange(root, { manual: true }, {});
  const kinds = ["knowledge_tutor_exchange", "knowledge_tutor_turn", "knowledge_tutor_source_check"];
  for (const [i, name] of kinds.entries()) {
    const task = post("a", "One pear.", name);
    await assert.rejects(exchange(directory(t), {}, {}).handle(endpoint, task), /structured worker/);
    const waiting = manual.handle(endpoint, task);
    const packet = join(root, String(i + 1));
    assert.equal(pending(packet).text.format.name, name);
    reply(packet, { marker: name });
    assert.ok((await (await waiting).text()).includes(name));
  }
  assert.equal(manual.finish().responsePosts, kinds.length);
  await assert.rejects(exchange(directory(t), { manual: true }, {}).handle(endpoint,
    post("a", "", "knowledge_tutor_answer")), /structured worker/);
});

test("a new guide may reuse exact page readings and must record fresh organizational decisions", async t => {
  const prior = directory(t), source = { subject: "Fruit" }, sourceID = randomUUID();
  const initial = exchange(prior, source, {});
  const page = () => post(sourceID, "Page", "knowledge_document_reading");
  const guide = title => post(sourceID, title, "knowledge_study_guide");
  for (const [i, request] of [page(), guide("Prior")].entries()) {
    const waiting = initial.handle(endpoint, request);
    reply(join(prior, String(i + 1)), { id: i + 1 });
    await waiting;
  }
  const result = initial.finish();
  writeFileSync(join(prior, "result.json"), JSON.stringify({ ...result, imports: [{ sourceID }] }));
  const options = { pagesFrom: prior, pagesPin: result.digest };
  const root = directory(t), revision = exchange(root, source, options);
  await revision.handle(endpoint, page());
  assert.throws(() => pending(join(root, "1")), /answered or expired/);
  const waiting = revision.handle(endpoint, guide("Revised"));
  const packet = pending(join(root, "2"));
  assert.match(packet.input[0].content, /Revised/);
  reply(join(root, "2"), { id: 3 });
  await waiting;
  const next = revision.finish();
  assert.equal(next.recording.turns[0].pageRecording, result.digest);
  assert.equal(next.recording.turns[1].pageRecording, undefined);
  assert.notEqual(next.digest, result.digest);
  assert.throws(() => exchange(directory(t), source, options).finish(), /Unused/);
  await assert.rejects(exchange(directory(t), source, options).handle(endpoint,
    post(sourceID, "Edited page", "knowledge_document_reading")), /No matching/);
});

test("only the import ID stream is replayed, and it must be exhausted exactly", async () => {
  const ids = await collectIDs(undefined, async () => { entityID(); entityID(); });
  await collectIDs(ids, async () => assert.deepEqual([entityID(), entityID()], ids));
  await assert.rejects(collectIDs(ids, async () => entityID()), /Unused/);
  await assert.rejects(collectIDs([], async () => entityID()), /Unexpected/);
  assert.ok(!ids.includes(entityID()));
});

test("the image presented to a role is pinned to the inline bytes", async t => {
  const root = directory(t), dir = join(root, "1"), options = post(randomUUID());
  const request = JSON.parse(options.body);
  request.text.format.name = "knowledge_document_reading";
  request.input[0].content = [
    { type: "input_text", text: "{}" },
    { type: "input_image", image_url: "data:image/jpeg;base64,/9j/2Q==" },
  ];
  const waiting = exchange(root, {}, {}).handle(endpoint, { ...options, body: JSON.stringify(request) });
  const image = pending(dir).input[0].content[1].image_url;
  assert.equal(image.file, "page-1.jpg");
  writeFileSync(join(dir, image.file), "changed");
  assert.throws(() => reply(dir, {}), /image changed/);
  writeFileSync(join(dir, "reply.json"), "{}");
  await assert.rejects(waiting, /image changed/);
});

test("parallel extraction binds the original IDs even when the second request arrives first", async t => {
  const root = directory(t), source = { subject: "Fruit" }, sourceID = randomUUID();
  const live = exchange(root, source, {});
  const ids = await collectIDs(undefined, async () => {
    const first = live.handle(endpoint, post(sourceID, "Pear"));
    const second = live.handle(endpoint, post(sourceID, "Apple"));
    reply(join(root, "1"), { name: "Pear" });
    await first;
    entityID();
    reply(join(root, "2"), { name: "Apple" });
    await second;
    entityID();
  });
  const result = live.finish([ids]);
  assert.deepEqual(result.recording.turns.map(turn => turn.offset), [0, 1]);
  const save = () => writeFileSync(join(root, "result.json"), JSON.stringify(result));
  save();
  const replay = () => exchange(directory(t), source, { replay: root, pin: result.digest });
  const history = replay();
  await collectIDs(history.identifiers[0], async () => {
    const next = fruit => history.handle(endpoint, post(sourceID, fruit)).then(() => entityID());
    const [apple, pear] = await Promise.all([next("Apple"), next("Pear")]);
    assert.deepEqual([pear, apple], ids);
  });
  assert.equal(history.finish([ids]).responsePosts, 2);

  // The requests can still have matching hashes while missing the order
  // needed for subsequent reconciliation. Refuse ambiguous recordings.
  delete result.recording.turns[1].offset;
  result.digest = digest(JSON.stringify(result.recording));
  save();
  assert.throws(replay, /Missing extraction order/);
});

test("only an already served pinned image can receive one new local repair", async t => {
  function page(validationIssues = [], change = {}) {
    const options = post("a", "", "knowledge_document_reading");
    const request = JSON.parse(options.body);
    request.input[0].content = [
      { type: "input_text", text: JSON.stringify({ page: 1, total: 2, validationIssues, ...change }) },
      { type: "input_image", image_url: "data:image/jpeg;base64,/9j/2Q==" },
    ];
    return { ...options, body: JSON.stringify(request) };
  }
  const retry = () => page(["Missing line"]);
  const prior = directory(t), initial = exchange(prior, {}, {});
  const first = initial.handle(endpoint, page());
  reply(join(prior, "1"), { lines: [] });
  await first;
  const result = initial.finish();
  writeFileSync(join(prior, "result.json"), JSON.stringify(result));
  const pins = { pagesFrom: prior, pagesPin: result.digest };
  const options = { ...pins, retryRejectedPages: true };
  const fresh = () => exchange(directory(t), {}, options);
  await assert.rejects(fresh().handle(endpoint, retry()), /No matching/);
  const strict = exchange(directory(t), {}, pins);
  await strict.handle(endpoint, page());
  await assert.rejects(strict.handle(endpoint, retry()), /No matching/);
  for (const [before, after] of [["/9j/2Q==", "/9j/2A=="], ["Read this", "Read that"],
    ['"object"', '"array"'], ["Missing line", ""]]) {
    const run = fresh(), changed = retry();
    await run.handle(endpoint, page());
    changed.body = changed.body.replace(before, after);
    await assert.rejects(run.handle(endpoint, changed), /No matching/);
  }
  const changed = fresh();
  await changed.handle(endpoint, page());
  await assert.rejects(changed.handle(endpoint, page(["Missing line"], { page: 2 })), /No matching/);

  const root = directory(t), revision = exchange(root, {}, options);
  await revision.handle(endpoint, page());
  const waiting = revision.handle(endpoint, retry());
  reply(join(root, "2"), { lines: ["Pear"] });
  await waiting;
  const next = revision.finish(), [pinned, repair] = next.recording.turns;
  assert.equal(pinned.pageRecording, result.digest);
  assert.equal(repair.pageRepairOf, pinned.requestHash);
  assert.equal(repair.pageRecording, undefined);
  writeFileSync(join(root, "result.json"), JSON.stringify(next));
  await assert.rejects(revision.handle(endpoint, page(["Again"])), /No matching/);

  const replay = { replay: root, pin: next.digest };
  for (const settings of [replay, { pagesFrom: root, pagesPin: next.digest, retryRejectedPages: true }]) {
    const run = exchange(directory(t), {}, settings);
    await run.handle(endpoint, page());
    assert.match(await (await run.handle(endpoint, retry())).text(), /Pear/);
    assert.equal(run.finish().responsePosts, 2);
  }
  const exact = exchange(directory(t), {}, replay);
  await exact.handle(endpoint, page());
  await assert.rejects(exact.handle(endpoint, page(["Different issue"])), /No matching/);
});
