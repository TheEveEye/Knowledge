import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createApp } from "../../apps/api/dist/app.js";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";
import { makeFixture, motion, letter } from "./fixture.mjs";

assert.match(process.env.DB_HOST, /^\/tmp\/tutor-live\.[A-Za-z0-9]+$/);
const origin = "http://127.0.0.1:8088";
assert.equal(process.env.AUTH_BASE_URL, origin);
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  OPENAI_API_KEY: "local-only", CHATGPT_SELF_HOSTED_ENABLED: "true", AI_API_DAILY_REQUEST_LIMIT: "1",
});
globalThis.fetch = async () => { throw Error("Unexpected network request"); };
const config = loadConfig();
const { db, pool } = createDatabase(config);
const app = createApp(config);
const requests = [];
let report;
app.addHook("onResponse", async (req, reply) => {
  if (req.url.endsWith("/illustrations")) requests.push(reply.statusCode);
  if (req.url.endsWith("/illustrations") || reply.statusCode >= 400) {
    console.log(req.method, req.routeOptions.url, reply.statusCode);
  }
});
try {
  const scenario = process.argv[3] ?? "valid";
  const topic = scenario === "repair" ? letter : motion;
  const fixture = await makeFixture(app, db, topic);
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
    report = await rehearse({ app, fixture, pool, device: process.argv[2], scenario, topic, requests, trace });
  }
} finally {
  const watchdog = setTimeout(() => {
    console.error("Shutdown timeout", process.getActiveResourcesInfo());
    process.exit(1);
  }, 9000);
  await app.close();
  await pool.end();
  clearTimeout(watchdog);
}
// A native WebRTC worker can outlive a closed connection. This process
// owns one disposable lesson and exits only after Fastify and PG close.
if (report) {
  writeFileSync(".data/outputs/tutor-live/" + report.scenario + ".json", JSON.stringify(report, null, 2) + "\n");
  console.log("PASS", report.scenario, report.illustrationResponses, "visible", report.shown, "finished", report.finished);
}
process.exit(0);
