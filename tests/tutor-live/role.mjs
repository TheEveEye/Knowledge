import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runFolder, next, submit } from "./exchange.mjs";

const [run, role, action, id] = process.argv.slice(2);
assert.ok(run && role && ["next", "peek", "reply"].includes(action),
  "Use node tests/tutor-live/role.mjs RUN ROLE next | peek | reply ID < answer.json");
const root = runFolder(run);
if (action === "reply") {
  const body = readFileSync(0, "utf8");
  assert.ok(Buffer.byteLength(body) <= 200_000);
  await submit(root, role, Number(id), JSON.parse(body));
  console.log("Saved", role, id);
} else {
  console.log(JSON.stringify(await next(root, role, action === "next" ? 120_000 : 0), null, 2));
}
