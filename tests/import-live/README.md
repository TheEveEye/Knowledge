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

Files use absolute paths and kinds `text`, `markdown`, `pdf` or `images` (one JPEG or PNG per upload). Omit `objectives` to try the default study guide. Run `bash tests/import-live/smoke.sh` to record and replay a single scripted guide response, then verify the saved text under fresh source IDs.

For a study guide covering part of a PDF, keep the full original and add `readingPages` to that file in the manifest.

```json
{"subject":"Fruit","files":[{"title":"Orchards","kind":"pdf","path":"/private/fruit.pdf","readingPages":{"first":2,"last":3,"total":12}}]}
```

Count physical pages from one, including covers. Both endpoints are inclusive and `total` must match the full PDF. Omit the range for a whole file. A range requires `objectives` to be false or absent. Replay and `pagesFrom` require the same range. The harness checks extracted passages, draft and saved material against the selected pages and verifies the full download by digest. Tutor comparisons match both the original file and its selected range.

For each **Awaiting processor N** line send a fresh independent Codex agent with no inherited conversation only the instruction to execute this command from the repository root and follow its output. Substitute the absolute folder and integer. Start concurrent requests promptly.

```sh
node tests/import-live/role.mjs "$lab/record" 1 brief
```

The role reads one request with `next`, inspects any supplied images, and submits one JSON object with `reply` on stdin. The original 240-second request timeout applies. The worker performs validation and may request a new, independent repair. A missing reply fails locally. The recording launcher never starts a model or fills in a decision. Isolation relies on scoped packets and trusted participants sharing a filesystem. Keep scenarios, assessment keys and other roles out of processor instructions.

## Inspect saved materials

Use `bash tests/import-live/local.sh MANIFEST.json OUTPUT [PROBES.json]` for recording or replay. To enable readback, supply a private JSON file with one query list per upload in manifest order, for example `[["ripe pear"], []]` for two files. An empty list skips searches but still checks openings. The file limit is 512 KiB, with up to 32 nonblank queries of at most 500 characters per list. Queries stay outside processor inputs and the replay digest.

After each save, `readback-N.json` records the subject snapshot entries and source summaries, material previews, ordered search hit IDs including empty results, and initial Study, Tutor (when discussable) and Practice (when a task exists) deliveries. Searches cover the subject so far. Each opening uses that item's listed sources, without starting sessions or requesting help. Inconsistent previews, revisions, scopes or protected parts fail the run. Keep these files private. Timings cover in-process requests, byte counts use compact JSON and later cumulative import times include earlier checks.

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

To isolate a change after transcription, replace `replay` and `pin` with `pagesFrom` and `pagesPin`. The inputs, settings and document-reading requests must still match. Only these page responses are reused. Start fresh participants for every **Awaiting processor** line, using its number even if earlier numbers were skipped. The new recording identifies the pinned pages and can itself be replayed.

When testing a stricter page validator, you can add `"retryRejectedPages": true` alongside `pagesFrom` and `pagesPin`. An exact recorded retry takes priority. Otherwise the worker can request one fresh local processor answer for a pinned page it already used. Only a nonempty `validationIssues` list may change. The image, page numbers, instructions and schema must still match. In `recording.turns`, `pageRecording` identifies pinned answers by recording digest and `pageRepairOf` identifies fresh repairs by the original request hash. Unused pins still fail the run. To replay the resulting recording, remove all three options and use its own `replay` and `pin` pair.

Run the manifest, recording and page checks after the root build with the offline guard. These tests require no database or processor.

```sh
(
  tmp=$(mktemp -d /tmp/tutor-live.XXXXXXXX) || exit 1
  trap 'rm -r -- "$tmp"' EXIT
  env -i PATH="$PATH" HOME="$tmp" TMPDIR="$tmp" DB_HOST="$tmp" DB_NAME=postgres DB_USER=knowledge_api \
    AUTH_BASE_URL=http://127.0.0.1:19050 node --import ./tests/tutor-live/offline.mjs \
    --test --test-isolation=none tests/import-live/{course,saved}.test.mjs
)
```

## Walk through the local app

The optional library fixture starts a loopback-only server, a worker and a new throwaway database. Use an isolated **Knowledge Local** simulator with the local API flag and a matching port. Keep the fixture directory private. Check that the port is free before starting.

```sh
env -i HOME="$HOME" PATH="$PATH" REHEARSAL_PORT=8088 \
  bash tests/tutor-live/local.sh --import-library "$lab/library" "$lab/replay.json"
```

Once ready, `signin.json` provides temporary login details for an empty account and, if you supplied one or more pinned replay manifests, a second account with those subjects. The fixture supplies a local model listing. Upload new material or start a typed lesson and use the processor workflow above with the library output directory. Only the interactive library accepts a reading exchange, an assessed Tutor turn or the independent check for a source-restricted turn. Give each request to a fresh role. Use the single-session lab for simulated voice. Stop with `touch "$lab/library/stop"` in another shell. Confirm shutdown, check `network.json` and remove the disposable simulator.

## Read the evidence

- `review-N.json` contains the exact API draft. `entries.json` and `objectives.json` show committed state. A completed preparation job can still have unresolved criteria.
- `result.json` includes the digest, request counts, per-job metrics and cumulative times from runner startup through upload, review, confirmed save and requested preparation. Polling, local role waits and worker scheduling are included. Replay replaces those waits with file reads. Neither measures production provider speed or token use. Optional Recall can remain queued or blocked because the test account has no Recall selection.
- Numbered directories contain requests, replies and rendered images. `failed.json` captures worker or API errors. Keep all evidence outside Git, including protected source content and answers.

The stripped launcher preloads the [offline transport guard](../tutor-live/offline.mjs) before the app. A sealed placeholder token exercises the account and admission checks. Only the local structured import responder accepts it. The import CLI needs no TCP listener. For images, a narrowly scoped module hook replaces the two external conversion commands in document-vision with PDF.js and canvas in-process. Production page routing, instructions and validation still run. Pixels may differ from production converters. HEIC is unsupported in this fixture. The guard covers Node transports, without an account billing audit or isolation of native libraries.

## Check page selection on macOS

This check compiles the on-device index with a generated three-page PDF and a local bookmark. It uses no files from a learner.

```sh
dir=$(mktemp -d)
xcrun swiftc -swift-version 6 -strict-concurrency=complete -warnings-as-errors \
  apps/ios/Knowledge/Import/PDFPageIndex.swift tests/import-live/CheckPageIndex.swift -o "$dir/pages"
"$dir/pages"
```

In the app, choose a PDF, open **Pages to study** and browse or search. Try a word, a bookmark, a physical page number, then an image-only PDF. Check the first and last thumbnails against the original. Cancelling leaves the previous selection unchanged. Choosing an interval should keep the entire file available for download and limit the guide to those pages. The local search reads no more than 1,000 pages and indexes at most one million UTF-16 code units of page text. There is no local OCR. Test page scope separately with the [import lifecycle check](lifecycle.mjs).
