#!/bin/bash
# Record one scripted study guide and replay it in a fresh database.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
work=$(mktemp -d /tmp/import-smoke.XXXXXXXX)
trap 'rm -r -- "$work"' EXIT
echo 'A pear may be green when ripe.' > "$work/pear.txt"
echo '{"subject":"Fruit","files":[{"title":"Notes","kind":"text","path":"'$work'/pear.txt"}]}' > "$work/start.json"
bash tests/import-live/local.sh "$work/start.json" "$work/record" | while IFS= read -r line; do
  echo "$line"
  if [[ "$line" == "Awaiting processor 1 knowledge_study_guide" ]]; then
    node tests/import-live/role.mjs "$work/record" 1 reply <<'JSON'
{"sections":[{"first":1,"title":"Pear ripeness","role":"reading","author":null,"focus":null,"checks":[],"needs":[],"related":[],"compare":[]}]}
JSON
  fi
done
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
assert.deepEqual(original.recording.turns.map(turn => turn.name), ["knowledge_study_guide"]);
assert.deepEqual(copy.replayed, original.recording);
for (const key of ["sourceID", "importID", "jobID", "saveJobID"]) {
  assert.ok(original.imports[0][key] && copy.imports[0][key]);
  assert.notEqual(copy.imports[0][key], original.imports[0][key]);
}
for (const run of [original, copy]) {
  const { blocked, livePosts, responsePosts } = run.network;
  assert.equal(blocked + livePosts, 0);
  assert.equal(responsePosts, 1);
  assert.ok(run.jobs.some(job => job.kind === "prepareCommit" && job.status === "completed"));
}
for (const [dir, run] of [["record", original], ["replay", copy]]) {
  const review = require(root + "/" + dir + "/review-1.json");
  assert.equal(review.draft.guide, true);
  assert.equal(review.draft.materials[0].title, "Pear ripeness");
  const entries = require(root + "/" + dir + "/entries.json");
  assert.ok(entries.some(item => item.kind === "material" && item.fields.parts.some(p =>
    p.sourceID === run.imports[0].sourceID && p.text === "A pear may be green when ripe.")));
}
JS
