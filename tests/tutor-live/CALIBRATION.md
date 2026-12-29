# Calibrating caption timing from a saved session

Use Node 24 and the installed workspace dependencies from the repository root. Calibration reads local JSON only. It has no service client, account access, database connection, simulator or model call.

## Synthetic walkthrough

```sh
node --test tests/tutor-live/calibrate.test.mjs
private=$(mktemp -d)
node tests/tutor-live/calibrate.mjs --demo --out "$private/profile.json"
node -e 'console.log(require(process.argv[1]).metrics)' "$private/profile.json"
```

[demonstration()](calibrate.mjs) supplies a synthetic export. Five caption fragments become two Tutor and two learner speech runs. There is one delegation, an 800 ms learner gap and a 200 ms overlap. The learner overlaps once in two transitions. The tests also compare a synthetic lesson with a 100 ms response gap, a difference of −700 ms. Removing its handoff lowers positional agreement from 1 to 0.4. No real session was used to verify these examples.

## Consented local input

Use only a previously authorized local export with explicit permission for this analysis. The operator attests to that permission with `--consent`. Omit this step for the demo. Supply one unmodified [TutorDiagnostics.read](../../packages/backend/src/tutor-diagnostics.ts) JSON object with `status.traceVersion = 1`, `sessionID` and chronologically sorted `events`. Audio logs, database dumps and role exchanges are unsupported. No fetching or decryption is performed.

```sh
node tests/tutor-live/calibrate.mjs --consent --diagnostics "$EXPORT" --out "$private/observed.json"
```

Inputs must be regular files up to 16 MiB. The importer accepts at most 30,000 events. Use a fresh private destination outside the checkout or under its ignored `.data/`. Output is created exclusively with mode 0600. The output excludes text, identifiers, absolute dates, trace payloads, audio and images. Timing patterns and behavior can still be sensitive. Keep both files local, out of Git and out of participant messages. Remove derived files when authorization ends. Never give raw diagnostics to the runner.

## Rehearse and compare

The `replay` array retains relative arrival offsets, stream numbers, speech spans, word counts, question punctuation, handoffs, app actions and bounded delivery categories. The `rehearsal` array runs neutral replacement tokens through the lab scheduler, capped at 850 words per run. It preserves speech order and marks handoffs without executing them. It tests timing only.

For fresh independent decisions, follow the [session workflow](README.md) with the generated profile. Use the demo path below or substitute the consented output. The runner consumes `dynamics`. Adjust `--speed` during calibration (0 virtual by default, 1 real time, 0.1–100 scaled). To vary the simulation, edit the numeric student or tutor controls inside `dynamics` on a private copy. Keep the original for comparison.

```sh
npm run test:tutor-live -- --session scale --lab --timing "$private/profile.json" --run calibrated
node tests/tutor-live/calibrate.mjs --demo --lesson .data/outputs/tutor-live/calibrated/lesson.json --out "$private/comparison.json"
```

For timing replay, add `--cadence` to the session command. The first 65 speech positions use the matching prefix of the projected Tutor/learner sequence. The runner applies bounded speech rate, words per packet, and the gap or overlap on the same stream to new words. Silent edits and waits do not advance this sequence. Check `lesson.json` for `cadence` and `fallback` events. A different speaker order, including a Tutor following its own delegation, or an exhausted prefix switches to aggregate timing. This affects timing only. Text, drawing decisions and learner reactions remain independent.

For an observed comparison replace `--demo` with `--consent --diagnostics "$EXPORT"`. Use a new run name and output each time. Compare matched synthetic scenarios before and after tuning, then repeat against a different authorized export held out from calibration.

`comparison.differences` is simulated minus observed. Missing values are null. Inspect both action sequences alongside agreement, which counts equal positions divided by the longer length. A single insertion shifts later matches. The common actions are Tutor speech, learner speech and client delegation. Wait, Finish and app receipts have no reliable one-to-one mapping. Delegation alone cannot establish that a drawing appeared or helped.

Same-speaker deltas on one stream within 1.5 seconds are joined unless interrupted by a connection, interruption or handoff. Untimed fragments remain separate. Only same-stream speaker changes with usable media offsets contribute to gaps and overlaps. Timing rounds to 10 ms. Rates use whitespace words, punctuation questions and median speech speeds. Controls clamp to scheduler bounds. Missing controls inherit defaults, with unmeasured pause and overlap rates disabled. Packet loss, corrections, language, capture gaps and tiny samples can bias estimates. These measures cannot establish learner understanding, voice quality or the intent behind an observed action.
