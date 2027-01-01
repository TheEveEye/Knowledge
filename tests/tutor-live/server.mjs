import assert from "node:assert/strict";
import { assertOffline, networkAudit } from "./offline.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createApp } from "../../apps/api/dist/app.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";
import { makeFixture, motion, letter } from "./fixture.mjs";
import { changedConversation } from "./visual-trace.mjs";

assert.match(process.env.DB_HOST, /^\/tmp\/tutor-live\.[A-Za-z0-9]+$/);
const origin = process.env.AUTH_BASE_URL;
const port = Number(new URL(origin).port);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
assert.equal(origin, "http://127.0.0.1:" + port);
const lane = process.env.REHEARSAL_LANE || "";
assert.match(lane, /^[a-z0-9-]{0,64}$/);
const folder = ".data/outputs/tutor-live" + (lane ? "/" + lane : "");
const interactive = process.argv[3] === "--teach";
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  OPENAI_API_KEY: "local-only", CHATGPT_SELF_HOSTED_ENABLED: "true", AI_API_DAILY_REQUEST_LIMIT: interactive ? "2" : "1",
});
const config = loadConfig();
const { db, pool } = createDatabase(config);
const app = createApp(config);
const requests = [], rejected = [];
const changedReasons = new Map([
  ["The conversation has moved on.","conversation"],
  ["The page is no longer active.","page"],
  ["The visual belongs to a different exercise.","parent"],
  ["The earlier drawing is no longer available.","resume"],
  ["The earlier sketch request is no longer available.","resume"],
  ["Only the previous notebook drawing can be annotated.","edit"],
  ["The step request is no longer current.","step"],
]);
app.addHook("onSend", async (req,reply,payload) => {
  if (req.url.endsWith("/illustrations") && reply.statusCode >= 400) {
    // Store bounded failure categories only. No raw responses or request identifiers.
    let code,message;
    try { ({code,message} = JSON.parse(String(payload))); } catch {}
    const changed = code === "TUTOR_VISUAL_CHANGED" ? changedReasons.get(message) ?? "other" : undefined;
    rejected.push({ status:reply.statusCode,code:typeof code === "string" && /^[A-Z_]{1,60}$/u.test(code) ? code : "UNKNOWN",
      ...(changed && { changed,hasParent:!!req.body?.parent,delegated:!!req.body?.delegated }),
      ...(changed === "conversation" && { atResponse:await changedConversation(pool,req) }) });
  }
  return payload;
});
let report;
app.addHook("onResponse", async (req, reply) => {
  if (req.url.endsWith("/illustrations")) requests.push(reply.statusCode);
  if (req.url.endsWith("/illustrations") || reply.statusCode >= 400) {
    console.log(req.method, req.routeOptions.url, reply.statusCode);
  }
});
async function scripted() {
  const scenario = process.argv[3] ?? "valid";
  assert.match(scenario, /^[a-z0-9-]{1,64}$/);
  const spec = ["valid","repair","retry","rejected","delegate"].includes(scenario)
    ? null : (await import("./cases/" + scenario + ".mjs")).default;
  const topic = spec?.topic ?? (scenario === "repair" ? letter : motion);
  const fixture = spec?.fixture ? await spec.fixture(app, db, pool) : await makeFixture(app, db, topic);
  const login = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin },
    payload: { email: fixture.email, password: fixture.password } });
  assert.equal(login.statusCode, 200);
  const headers = { origin, authorization: "Bearer " + login.headers["set-auth-token"] };
  const path = "/api/v1/tutor/sessions/" + fixture.sessionId;
  const ready = await app.inject({ method: "GET", url: "/api/ready" });
  assert.equal(ready.statusCode, 200);
  if (process.argv[2]) {
    const { rehearse } = await import("./session.mjs");
    const trace = async () => (await app.inject({ method: "GET", headers, url: path + "/diagnostics" })).json().events;
    report = await rehearse({ app, fixture, pool, device: process.argv[2], scenario, topic, requests, trace, spec, port, folder });
  }
}
try {
  if (process.argv[2] === "--validate") {
    const { validateCourses } = await import("./validate.mjs");
    await validateCourses(app,db,JSON.parse(readFileSync(0,"utf8")));
  } else if (process.argv[3] === "--session" || process.argv[3] === "--replay") {
    const { single } = await import("./single.mjs");
    const replay = process.argv[3] === "--replay" ? process.argv[4] : undefined;
    assert.ok(process.argv[3] === "--session" || replay);
    await single({ app, db, pool, port, requests, rejected, device:process.argv[2], run:lane, replay });
  } else if (interactive) {
    const { teach } = await import("./teach.mjs");
    await teach({ app, db, pool, port, requests, device: process.argv[2], run: lane,
      course: process.argv[4], condition: process.argv[5] });
  } else {
    await scripted();
  }
} finally {
  const watchdog = setTimeout(() => {
    console.error("Shutdown timeout", process.getActiveResourcesInfo());
    process.exit(1);
  }, 9000);
  await app.close();
  await pool.end();
  clearTimeout(watchdog);
  assertOffline();
}
// A native WebRTC worker can outlive a closed connection. This process
// owns one disposable lesson and exits only after Fastify and PG close.
if (report) {
  report.network = networkAudit();
  report.rejections = rejected;
  writeFileSync(folder + "/" + report.scenario + ".json", JSON.stringify(report, null, 2) + "\n");
  console.log("PASS", report.scenario, report.illustrationResponses, "visible", report.shown, "finished", report.finished);
}
process.exit(0);
