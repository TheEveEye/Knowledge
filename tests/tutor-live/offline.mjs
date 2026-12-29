// Preload with node --import before loading the API or any provider library.
// This guards Node's public transports in the rehearsal process. Native media
// and the simulator are separate runtimes, outside these counters.
import { syncBuiltinESMExports } from "node:module";
import { lstatSync } from "node:fs";
import { resolve } from "node:path";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import tls from "node:tls";
import dns from "node:dns";
import dgram from "node:dgram";
import child from "node:child_process";
import worker from "node:worker_threads";
import inspector from "node:inspector";
import inspectorPromises from "node:inspector/promises";

const { DB_HOST: directory, AUTH_BASE_URL: origin } = process.env;
const host = "127.0.0.1";
const port = Number(/^http:\/\/127\.0\.0\.1:(\d{4,5})$/.exec(origin)?.[1]);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || origin !== "http://" + host + ":" + port ||
    !/^\/tmp\/tutor-live\.[A-Za-z0-9]{6,8}$/.test(directory) || directory !== process.env.HOME ||
    directory !== process.env.TMPDIR || process.env.DB_NAME !== "postgres" ||
    !["rehearsal", "knowledge_api"].includes(process.env.DB_USER) || process.env.DB_PORT) {
  throw Error("Run the offline Tutor fixture through local.sh");
}
const folder = lstatSync(directory);
if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077)) {
  throw Error("Expected a private Tutor fixture directory");
}
const socket = directory + "/.s.PGSQL.5432";
const counts = { livePosts: 0, responsePosts: 0, postgresConnectAttempts: 0, loopbackListens: 0, blocked: 0 };
const blockedBy = {};
let responder;

export function networkAudit() {
  return { ...counts, blockedBy: { ...blockedBy } };
}

export function assertOffline() {
  if (counts.blocked) throw Error("Offline Tutor blocked " + counts.blocked + " unexpected transport attempts");
}

function deny(kind) {
  counts.blocked++;
  blockedBy[kind] = (blockedBy[kind] ?? 0) + 1;
  throw Object.assign(Error("Offline Tutor blocked " + kind), { code: "ERR_TUTOR_OFFLINE" });
}

function lock(target, key, value) {
  Object.defineProperty(target, key, { value, writable: false, configurable: false });
}

function block(target, keys, kind) {
  for (const key of keys) {
    if (key in target) lock(target, key, function blocked() { deny(kind); });
  }
}

export function setLocalResponder(fn) {
  if (typeof fn !== "function") throw TypeError("Expected a local Tutor responder");
  responder = fn;
}

// Never save or fall back to a real fetch. Dispatch only the two literal
// requests used by Tutor, with no URL normalization or redirects.
lock(globalThis, "fetch", async function offlineFetch(url, opts) {
  if (!responder || opts?.method !== "POST") deny("fetch");
  if (url === "https://api.openai.com/v1/live/sessions") counts.livePosts++;
  else if (url === "https://api.openai.com/v1/responses") counts.responsePosts++;
  else deny("fetch");
  return responder(url, opts);
});

// pg calls Socket.connect(path) directly. Reconstruct the one permitted
// destination instead of passing arbitrary overloads or handles to Node.
const connect = net.Socket.prototype.connect;
lock(net.Socket.prototype, "connect", function (path, callback) {
  if (path !== socket || (callback !== undefined && typeof callback !== "function")) deny("socket");
  const file = lstatSync(socket, { throwIfNoEntry: false });
  if (!file?.isSocket() || file.uid !== process.getuid()) deny("socket");
  counts.postgresConnectAttempts++;
  return connect.call(this, socket, callback);
});
block(net, ["connect", "createConnection", "BoundSocket"], "socket");
const listen = net.Server.prototype.listen;
lock(net.Server.prototype, "listen", function (options, callback) {
  if (!(this instanceof http.Server) || counts.loopbackListens || options?.host !== host || options.port !== port ||
      options.path != null || options.fd != null || options.handle || options._handle) deny("listen");
  counts.loopbackListens++;
  return listen.call(this, { host, port, exclusive: true }, callback);
});

// The inbound simulator WebSocket uses the HTTP server's existing upgrade
// event. No independent client connection, including loopback, is needed.
block(globalThis, ["WebSocket", "EventSource"], "websocket");
block(http, ["WebSocket"], "websocket");
block(http, ["get", "request"], "http");
block(https, ["get", "request"], "https");
block(http2, ["connect"], "http2");
block(tls, ["connect"], "tls");
block(dgram, ["createSocket", "Socket"], "udp");
for (const api of [dns, dns.promises]) {
  const lookup = api.lookup;
  lock(api, "lookup", function (name, ...args) {
    // Server.listen can call lookup on the literal IPv4 bind address.
    if (name !== host) deny("dns");
    return lookup(name, ...args);
  });
  for (const target of [api, api.Resolver.prototype]) {
    block(target, Object.getOwnPropertyNames(target).filter(key => /^(resolve|reverse|lookupService|setServers)/.test(key)), "dns");
  }
}
block(inspector, ["open"], "inspector");
block(inspectorPromises, ["open"], "inspector");
block(worker, ["Worker"], "worker");

// Keep an accidental external helper from sidestepping the Node guards.
// Only the simulator harness and optional local speech synthesis need tools.
const spawn = child.ChildProcess.prototype.spawn, spawnSync = child.spawnSync;
const bundle = "dev.kiwiapps.Knowledge.Rehearsal";
const captures = resolve(".data/outputs/tutor-live") + "/";
function simulator(args) {
  const [file, command, action, id, subject, target] = args;
  if (file !== "xcrun" || command !== "simctl" || !/^[A-F0-9-]{36}$/.test(id)) return false;
  if (action === "io") return args.length === 6 && subject === "screenshot" && typeof target === "string" &&
    resolve(target).startsWith(captures) && target.endsWith(".png");
  if (subject !== bundle) return false;
  if (action === "get_app_container") return args.length === 6 && target === "data";
  return args.length === 5 && (action === "launch" || action === "terminate");
}
lock(child.ChildProcess.prototype, "spawn", function (options) {
  const args = options?.args ?? [];
  if (options?.file === "xcrun" && simulator(args)) {
    return spawn.call(this, { ...options, file: "/usr/bin/xcrun" });
  }
  if (options?.file === "/usr/bin/say" && process.env.REHEARSAL_AUDIO === "1" &&
      args.length === 9 && args[1] === "-v" && ["Samantha", "Daniel"].includes(args[2]) &&
      args[3] === "-r" && args[4] === "215" && args[5] === "-o" && args[6] === directory + "/line.wav" &&
      args[7] === "--data-format=LEI16@48000" && !args[8].startsWith("-")) return spawn.call(this, options);
  deny("process");
});
lock(child, "spawnSync", function (file, args) {
  if (file !== "pgrep" || args?.length !== 2 || args[0] !== "-lx" || args[1] !== "xcodebuild") deny("process");
  return spawnSync("/usr/bin/pgrep", ["-lx", "xcodebuild"], { encoding: "utf8" });
});
block(child, ["execFileSync", "execSync", "fork"], "process");

// Apply the same restrictions to named ESM imports and CommonJS consumers.
syncBuiltinESMExports();
