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
