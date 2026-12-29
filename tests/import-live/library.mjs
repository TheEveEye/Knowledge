// env -i HOME="$HOME" PATH="$PATH" REHEARSAL_PORT=8088 bash tests/tutor-live/local.sh --import-library OUTPUT [PINNED_MANIFEST ...]
// Read OUTPUT/signin.json privately. Run role.mjs against OUTPUT. Touch OUTPUT/stop to shut down.
import { assertOffline, networkAudit, setLocalResponder } from "../tutor-live/offline.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { write } from "../tutor-live/exchange.mjs";
import { account, fresh, importCourse, importManifest } from "./course.mjs";
import { exchange, read } from "./exchange.mjs";
import { AIService } from "../../packages/backend/dist/ai.js";
import { preferences } from "../../packages/backend/dist/schema.js";
import { runWorker } from "../../packages/backend/dist/worker.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createApp } from "../../apps/api/dist/app.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";

const [output, ...files] = process.argv.slice(2);
assert.ok(output && files.length <= 12 && process.execArgv.includes("./tests/tutor-live/offline.mjs"));
assert.equal(process.env.DB_USER, "knowledge_api");
assert.equal(process.env.SOURCE_DIRECTORY, process.env.DB_HOST + "/sources");
assert.ok(!process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY_FILE);
const manifests = files.map(file => importManifest.parse(read(file, 64 * 1024)));
assert.ok(manifests.every(m => m.replay), "Expected a pinned replay");
fresh(output, manifests[0]?.replay);
const origin = process.env.AUTH_BASE_URL;
const signin = join(output, "signin.json");
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  CHATGPT_SELF_HOSTED_ENABLED: "true",
});
// Keep the real authenticated model route, substituting only its provider catalog.
AIService.prototype.fetchModels = async (token, funding) => {
  assert.ok(token === "fixture" && funding === "chatgpt");
  return [{ id: "fixture", name: "Local script", reasoning: ["automatic"] }];
};
function credentials({ email, password, selection, subjectId }) {
  return { email, password, selection, subjectId };
}
const config = loadConfig();
const { db, pool } = createDatabase(config);
const app = createApp(config);
const controller = new AbortController();
const recording = exchange(output, { manual: true }, {});
let worker, workerError, published = false;
try {
  async function localUser(email, address) {
    const user = await account(app, db, email, address);
    const { userId, selection } = user.fixture;
    await db.insert(preferences).values({ userId, version: 1, values: { importSelection: selection, chatSelection: selection } });
    return user;
  }
  const empty = credentials((await localUser("empty@example.test", "127.0.0.2")).fixture);
  const existing = manifests.length && await localUser("rehearsal@example.test", "127.0.0.3");
  const seeds = [];
  for (const [i, manifest] of manifests.entries()) {
    seeds.push(await importCourse({ app, db, manifest, output: join(output, i ? "seed-" + (i + 1) : "seed"), existing }));
  }
  const seed = seeds[0];
  setLocalResponder(recording.handle);
  worker = runWorker(controller.signal).catch(error => { workerError = error; });
  await app.listen({ host: "127.0.0.1", port: Number(new URL(origin).port) });
  assertOffline();
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => controller.abort());
  write(signin, { origin, pid: process.pid, empty, seeded: seed && credentials(seed) });
  published = true;
  console.log("Library ready", origin);
  while (!controller.signal.aborted && !existsSync(join(output, "stop"))) {
    if (workerError) throw workerError;
    assertOffline();
    recording.check();
    await delay(250);
  }
  controller.abort();
  await worker;
  if (workerError) throw workerError;
  const result = recording.finish();
  assert.equal(networkAudit().responsePosts, result.responsePosts + seeds.reduce((n, seed) => n + seed.responsePosts, 0));
  write(join(output, "result.json"), result);
} finally {
  controller.abort();
  if (published) unlinkSync(signin);
  await Promise.all([worker, app.close(), pool.end()]);
  write(join(output, "network.json"), networkAudit());
  assertOffline();
  assert.equal(networkAudit().livePosts, 0);
}
