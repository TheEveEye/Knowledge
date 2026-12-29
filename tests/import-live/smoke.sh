#!/bin/bash
# Storage regression without any model decisions.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
work=$(mktemp -d /tmp/import-smoke.XXXXXXXX)
trap 'rm -r -- "$work"' EXIT
echo 'A pear may be green when ripe.' > "$work/pear.txt"
echo '{"subject":"Fruit","files":[{"title":"Notes","kind":"text","path":"'$work'/pear.txt"}],"materialsOnly":true}' > "$work/start.json"
bash tests/import-live/local.sh "$work/start.json" "$work/record"
node - "$work" <<'JS'
const fs = require("node:fs"), root = process.argv[2], replay = root + "/record";
const pin = require(replay + "/result.json").digest;
fs.writeFileSync(root + "/again.json", JSON.stringify({ ...require(root + "/start.json"), replay, pin }));
JS
bash tests/import-live/local.sh "$work/again.json" "$work/replay"
node - "$work" <<'JS'
const assert = require("node:assert/strict"), root = process.argv[2];
const original = require(root + "/record/result.json"), copy = require(root + "/replay/result.json");
assert.equal(copy.digest, original.digest);
assert.notEqual(copy.imports[0].sourceID, original.imports[0].sourceID);
for (const run of [original, copy]) {
  const { blocked, livePosts, responsePosts } = run.network;
  assert.equal(blocked + livePosts + responsePosts, 0);
  assert.ok(run.jobs.some(job => job.kind === "prepareCommit" && job.status === "completed"));
}
const entries = require(root + "/replay/entries.json");
assert.ok(entries.some(item => item.kind === "material" && item.fields.parts.some(p =>
  p.sourceID === copy.imports[0].sourceID && p.text === "A pear may be green when ripe.")));
JS
