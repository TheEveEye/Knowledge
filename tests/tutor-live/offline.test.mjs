// node --test tests/tutor-live/offline.test.mjs
import assert from "node:assert/strict";
import { fork, execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import net, { connect } from "node:net";
import http from "node:http";
import { request } from "node:https";
import http2 from "node:http2";
import tls from "node:tls";
import dns from "node:dns";
import dgram from "node:dgram";
import { Worker } from "node:worker_threads";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import WebSocket from "ws";
import { TextPeer, textOffer } from "./peer.mjs";

const live = "https://api.openai.com/v1/live/sessions";
const responses = "https://api.openai.com/v1/responses";
const loopback = "127.0.0.1";
const guard = new URL("./offline.mjs", import.meta.url);
const port = () => Number(new URL(process.env.AUTH_BASE_URL).port);

// Each check gets its own process. Even a regression that calls the old
// fetch hits a throwing sentinel. No provider, simulator or PG binary needed.
async function run(mode, overrides = {}) {
  const dir = mkdtempSync("/tmp/tutor-live.");
  const socket = net.createServer(peer => peer.end("fixture"));
  const reserve = net.createServer();
  let child;
  try {
    reserve.listen(0, loopback);
    await once(reserve, "listening");
    const port = reserve.address().port;
    reserve.close();
    await once(reserve, "close");
    socket.listen(dir + "/.s.PGSQL.5432");
    await once(socket, "listening");
    const sentinel = "data:text/javascript," + encodeURIComponent([
      'import dns from "node:dns";',
      'const denied = () => { throw Error("Reached an original network function") };',
      'globalThis.fetch = denied;',
      'for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) api.resolve4 = denied;',
    ].join("\n"));
    child = fork(fileURLToPath(import.meta.url), [mode], {
      silent: true, timeout: 10000, execArgv: ["--import", sentinel, "--import", guard.href],
      env: { HOME: dir, TMPDIR: dir, DB_HOST: dir, DB_USER: "knowledge_api", DB_NAME: "postgres",
        AUTH_BASE_URL: "http://" + loopback + ":" + port, ...overrides },
    });
    let errors = "";
    child.stderr.on("data", data => { errors += data; });
    const exit = once(child, "exit");
    if (mode === "allow") for (let visit = 1; visit <= 2; visit++) {
      const [key] = await Promise.race([once(child, "message"), exit]);
      assert.equal(typeof key, "string", errors);
      const ws = new WebSocket("ws://" + loopback + ":" + port + "/rehearsal",
        { headers: { authorization: "Bearer " + key }, handshakeTimeout: 3000 });
      try {
        const [message] = await once(ws, "message");
        assert.equal(JSON.parse(message).type, "session.started");
        ws.send(JSON.stringify({ type: "session.close" }));
        const [ack] = await once(ws, "message");
        assert.equal(JSON.parse(ack).type, "session.closed");
      } finally { ws.terminate(); }
    }
    const [code] = await exit;
    if (mode === "invalid") {
      assert.equal(code, 1);
      assert.match(errors, /Run the offline Tutor fixture through local.sh/);
    } else assert.equal(code, 0, errors);
  } finally {
    if (child?.exitCode === null) child.kill();
    if (reserve.listening) reserve.close();
    if (socket.listening) socket.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function allowed() {
  const { networkAudit, assertOffline, setLocalResponder } = await import(guard);
  const client = new net.Socket();
  client.connect(process.env.DB_HOST + "/.s.PGSQL.5432");
  assert.equal(String((await once(client, "data"))[0]), "fixture");
  await once(client, "close");
  const app = Fastify();
  try {
    await app.listen({ host: loopback, port: port() });
    assert.equal(app.server.address().address, loopback);
    // The second visit replaces the responder and peer on the same server.
    for (let visit = 1; visit <= 2; visit++) {
      const peer = new TextPeer(app.server);
      setLocalResponder((url, opts) => url === live ? peer.answer(JSON.parse(opts.body)) : Response.json({ visit }));
      try {
        const offer = { session: { model: "gpt-live-1.2", store: false }, transport: { type: "webrtc", dcid: 4, sdp: textOffer } };
        const answer = await fetch(live, { method: "POST", body: JSON.stringify(offer) });
        assert.equal((await answer.json()).transport.sdp, textOffer);
        assert.deepEqual(await (await fetch(responses, { method: "POST" })).json(), { visit });
        const connected = once(peer.socket, "connection");
        process.send(peer.key);
        const [ws] = await connected;
        await once(ws, "close");
        assert.equal(peer.events[0].type, "session.close");
      } finally { peer.close(); }
    }
    assertOffline();
    assert.deepEqual(networkAudit(), { livePosts: 2, responsePosts: 2, postgresConnectAttempts: 1,
      loopbackListens: 1, blocked: 0, blockedBy: {} });
  } finally { await app.close(); }
}

async function denied() {
  const { networkAudit, assertOffline, setLocalResponder } = await import(guard);
  const require = createRequire(import.meta.url);
  const url = process.env.AUTH_BASE_URL;
  const denied = error => error.code === "ERR_TUTOR_OFFLINE" && !/redacted|https?:|\.PGSQL/.test(error.message);
  assertOffline();
  await assert.rejects(fetch(live, { method: "POST" }), denied);
  assert.throws(() => { globalThis.fetch = () => {}; }, TypeError);
  let reached = false;
  setLocalResponder(() => { reached = true; });
  const checks = [
    () => fetch(responses), () => fetch(live, { method: "GET" }), () => fetch(url, { method: "POST" }),
    () => fetch(new URL(live), { method: "POST" }), () => fetch(live + "?example=redacted", { method: "POST" }),
    () => fetch(responses + "/", { method: "POST" }), () => fetch("https://example.invalid", { method: "POST" }),
    () => connect(port(), loopback), () => require("node:net").createConnection({ host: loopback, port: port() }),
    () => new net.Socket().connect({ host: loopback, port: port() }),
    () => new net.Socket().connect(process.env.DB_HOST + "/.s.PGSQL.5433"),
    () => new net.Socket().connect(process.env.DB_HOST + "/.s.PGSQL.5432", loopback),
    () => http.get(url), () => request(url), () => http2.connect(url), () => tls.connect(port(), loopback),
    () => new WebSocket(url.replace("http:", "ws:")), () => new globalThis.WebSocket(url.replace("http:", "ws:")),
    () => dns.lookup("127.0.0.2", () => {}), () => dns.promises.lookup("127.0.0.2"),
    () => dns.resolve4("example.invalid", () => {}), () => dns.promises.resolve4("example.invalid"),
    () => new dns.Resolver().resolve4("example.invalid", () => {}),
    () => new dns.promises.Resolver().resolve4("example.invalid"),
    () => dgram.createSocket("udp4"), () => new Worker("", { eval: true }),
    () => execFile(process.execPath, ["--version"]), () => spawnSync(process.execPath, ["--version"]),
    () => net.createServer().listen({ host: loopback, port: port() }),
    () => http.createServer().listen({ host: loopback, port: 0 }),
    () => http.createServer().listen({ host: "::1", port: port() }),
  ];
  for (const attempt of checks) await assert.rejects(async () => attempt(), denied, String(attempt));
  assert.equal(reached, false);
  assert.equal(networkAudit().blocked, checks.length + 1);
  assert.equal(networkAudit().loopbackListens, 0);
  assert.equal(networkAudit().postgresConnectAttempts, 0);
  assert.doesNotMatch(JSON.stringify(networkAudit()), /redacted|https?:|\.PGSQL/);
  const app = Fastify();
  try {
    await app.listen({ host: loopback, port: port() });
    assert.throws(() => http.createServer().listen({ host: loopback, port: port() }), denied);
    assert.equal(networkAudit().loopbackListens, 1);
  } finally { await app.close(); }
  const snapshot = networkAudit();
  snapshot.blocked = 0;
  snapshot.blockedBy.fetch = 0;
  assert.ok(networkAudit().blockedBy.fetch > 0);
  assert.throws(assertOffline, /unexpected transport/);
}

switch (process.argv[2]) {
  case "allow": await allowed(); break;
  case "deny": await denied(); break;
  case "invalid": throw Error("Preload accepted unsafe environment");
  default:
    test("two isolated visits share one listener and receive local replies", () => run("allow"));
    test("rejected attempts are counted even when callers catch the error", () => run("deny"));
    test("preload fails before the entry point on a non-fixture database or origin", async () => {
      await run("invalid", { DB_HOST: "127.0.0.1" });
      await run("invalid", { AUTH_BASE_URL: "http://localhost:9000" });
    });
}
