import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { runFolder } from "./exchange.mjs";
import { expand, report } from "./report.mjs";

const [output,...runs] = process.argv.slice(2);
assert.ok(output && runs.length,"Use node tests/tutor-live/compare.mjs NEW-REPORT RUN [RUN ...]");
const slots = expand(runs);
const folder = runFolder(output);
mkdirSync(folder,{mode:0o700});
await report(slots,join(folder,"report.html"));
