# Offline import rehearsal

Use this harness to compare what a student uploads, what the worker proposes, what the subject stores and what [the Tutor lab](../tutor-live/LAB.md) can open. It runs the built Fastify routes in-process, a real job worker and the normal migrations on a new private Unix-socket PostgreSQL cluster. Each run signs up a disposable account, uploads each source in order, saves the unchanged default review and waits for any requested objective jobs. Decisions requiring a student stop the run.

## Record

Use the [Tutor lab prerequisites](../tutor-live/README.md) for standalone Node 24, PostgreSQL and an installed workspace. A simulator is unnecessary for this stage. Run the root build first. Keep inputs and outputs private. The following example makes a synthetic source and a fresh destination outside the checkout.

```sh
lab=$(mktemp -d)
echo "A ripe pear can still have green skin." > "$lab/fruit.txt"
cat > "$lab/import.json" <<JSON
{"subject":"Fruit","files":[{"title":"Notes","kind":"text","path":"$lab/fruit.txt"}],"objectives":true}
JSON
bash tests/import-live/local.sh "$lab/import.json" "$lab/record"
```

Files use absolute paths and kinds `text`, `markdown`, `pdf` or `images` (one JPEG or PNG per upload). Use `"materialsOnly":true` in place of `"objectives":true` for the deterministic text-only storage check. Both settings default to false.

For each **Awaiting processor N** line send a fresh independent Codex agent with no inherited conversation only the instruction to execute this command from the repository root and follow its output. Substitute the absolute folder and integer. Start concurrent requests promptly.

```sh
node tests/import-live/role.mjs "$lab/record" 1 brief
```

The role reads one request with `next`, inspects any supplied images, and submits one JSON object with `reply` on stdin. The original 240-second request timeout applies. The worker performs validation and may request a new, independent repair. A missing reply fails locally. No script starts a model or fills in a decision. Isolation relies on scoped packets and trusted participants sharing a filesystem. Keep scenarios, assessment keys and other roles out of processor instructions.

## Replay

After a successful run create a second manifest with the recording path and digest. Preserve the original inputs and use a fresh destination.

```sh
node - "$lab" <<'JS'
const fs = require("node:fs"), root = process.argv[2], replay = root + "/record";
const pin = require(replay + "/result.json").digest;
fs.writeFileSync(root + "/replay.json", JSON.stringify({ ...require(root + "/import.json"), replay, pin }), { flag: "wx" });
JS
bash tests/import-live/local.sh "$lab/replay.json" "$lab/replayed"
node --test tests/import-live/exchange.test.mjs tests/tutor-live/offline.test.mjs
bash tests/import-live/smoke.sh
```

Replay repeats upload, worker validation, review and persistence. It consumes only matching recorded requests, including the production instructions, schemas and image hashes. A test preload records UUIDs allocated by the import and source-review modules during initial analysis because they break ties when sorting evidence. Replay reinstates those IDs only inside those modules and translates references to fresh source IDs. Unmatched, missing, changed and unused turns fail the run. Verify the recording’s provenance separately from its digest. Use only trusted local files. A changed import implementation may need fresh roles.

## Read the evidence

- `review-N.json` contains the exact API draft. `entries.json` and `objectives.json` show committed state. A completed preparation job can still have unresolved criteria.
- `result.json` includes the digest, request counts, per-job metrics and cumulative times from runner startup through upload, review, confirmed save and requested preparation. Polling, local role waits and worker scheduling are included. Replay replaces those waits with file reads. Neither measures production provider speed or token use. Optional Recall can remain queued or blocked because the test account has no Recall selection.
- Numbered directories contain requests, replies and rendered images. `failed.json` captures worker or API errors. Keep all evidence outside Git, including protected source content and answers.

The stripped launcher preloads the [offline transport guard](../tutor-live/offline.mjs) before the app. A sealed placeholder token exercises the account and admission checks. Only the local structured import responder accepts it. The import CLI needs no TCP listener. For images, a narrowly scoped module hook replaces the two external conversion commands in document-vision with PDF.js and canvas in-process. Production page routing, instructions and validation still run. Pixels may differ from production converters. HEIC is unsupported in this fixture. The guard covers Node transports, without an account billing audit or isolation of native libraries.
