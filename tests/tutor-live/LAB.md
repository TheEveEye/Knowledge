# Single-session teaching experiments

Use [the Mac setup and offline boundaries](README.md) with Node 24. All materials in [labs.json](labs.json) are synthetic. Each slot starts with its own learner, course, app session, local API and disposable database. A case never reads a prior lesson.

## Ask Codex to run a comparison

> Run the paired experiment below. Use only the existing Codex allowance and local files. Start the runner, then for each active slot launch independent Astra Medium agents with no inherited conversation for tutor-1, learner and planner-1. Give each only the instruction to execute `node tests/tutor-live/role.mjs SLOT ROLE brief` with its exact slot and role and follow it. Require inspection of every supplied image and generous packet output limits. Keep the learner available after Finish. When requested launch two more independent agents for evaluator-1 and evaluator-2 and a fresh adjudicator if requested, using the same brief command. Do not prescribe actions, share answers, call provider APIs or backfill missing choices. Continue through cleanup and the evidence report. Report failures separately from teaching judgments.

```sh
npm run test:tutor-live -- --lab --session shares --config tests/tutor-live/labs.json \
  --strategies standard,contrast --turns 5 --jobs 2 --seed 1 --run lesson-pair
node tests/tutor-live/status.mjs lesson-pair
```

Check status in a separate terminal while the runner waits. Use a fresh name every time. The slots above are `lesson-pair-01` and `lesson-pair-02`. A single case with one strategy uses its run name without a suffix. Slots are ordered by case then strategy. A slot in a queue needs participants only once its worker starts. The command alone waits for independent replies. If an agent reports a schema error, have that same role correct its submission using its scoped packet. There is no automatic call to a paid model.

## Design

- Choose a comma-separated list from `shares,shadows,circuits,particles,selection,archives,pronouns,loops,rates,chance,incentives,vectors` or copy the example schema into an ignored synthetic file. Validate with `npm run test:tutor-live -- --lab --validate shadows,archives --config tests/tutor-live/labs.json`. Every lab case requires a withheld exercise with prompt and reference answer. Change the context and reasoning required. Check manually for equivalent worked solutions.
- The standard arm uses production teaching instructions. Contrast suggests related cases differing in one way. Faded suggests reducing hints. Handback asks Tutor to teach the missing idea and leave the next inference to the learner. The additional condition is separate from the instructions. Roles decide all actions. The learner has private goals, beliefs, confidence, attention and limited working memory. An optional private observation quotes evidence. Unsupported updates remain visible for audit. Tutor words alone cannot change recorded learner knowledge. Model self-reports do not establish learning.
- Choose 2–20 learner decisions and 1–4 workers. Use `--phone` for the iPhone. On iPad a learner can draw, erase, undo, redo, clear and explicitly share or stop sharing. PencilKit strokes are generated from learner-selected coordinates on the actual simulator notebook. Only the app's shared frame reaches Tutor. The learner sees the simulator screen. Synthetic strokes cannot reproduce physical stylus feel or handwriting speed.
- Clean timing is virtual with no overlap. Use `--timing natural` for paced captions or `--timing disrupted` for interference including jitter, repeated or missing packets and transport stalls. A stall pauses the local socket and resumes it without renegotiation. `--speed 0` preserves simulated timestamps without wall-clock delays. Use 1 for real-time packet scheduling or 0.1–100 for a multiplier. Role thinking time is separate. A simulated overlap backdates the caption. It cannot interrupt an agent mid-generation.
- Follow [calibration](CALIBRATION.md) for a local numeric profile. Add `--cadence` with `--timing PROFILE.json` to replay the first 65 matching speech positions using observed rates, packet sizes and relative gaps. Bounds apply. After a speaker mismatch or trace exhaustion, the scheduler uses the aggregate profile and marks the fallback. No original text or decisions are supplied. This is timing replay. Use `--replay SLOT --run NEW` for strict technical replay of a completed synthetic session. A change to a shared page, including its PNG encoding, stops reuse of the recorded Tutor decision. Recheck the images on the same runtime before treating a difference as a regression.

## Teach from an approved import

Use a private directory containing a trusted [import lab](../import-live/) replay manifest, its complete recording and the original source files. Keep absolute file paths in the manifest inside that directory. Require both `replay` and the recording's `pin`. Use the same import build as the recording. Keep case files, private materials and results out of Git. The synthetic [pear example](imports.json) illustrates the scenario format. Supply your own matching recording and replace its title, filename, concept and assessment for your case.

```sh
npm run test:tutor-live -- --lab --imports "$PRIVATE" --validate case-a,case-b --config "$CASES"
npm run test:tutor-live -- --lab --imports "$PRIVATE" --session case-a,case-b --config "$CASES" \
  --jobs 2 --seed 1 --turns 5 --run orchard
```

- Give each case an `import.arm` and a manifest basename. The lab passes only the import manifest to the processor. Keep the arm, assessment, learner and desired teaching moves out of source metadata and processor replies. Use neutral run names because participants see their slot and image paths.
- Set `lesson.title` to the same short study intent across arms. The lab uses it as a catalog query. An optional `import.concept` selects an exact, unique approved name first. The first eligible goal determines the opening. The scenario cannot supply readings, prompts or Study answers. Missing objectives fail validation. A session with no source readings remains visible as a retrieval failure to investigate.
- To start from an original reading, omit `concept` and set `import.reading` to `{"source":1,"title":"Exact title"}` or `{"source":1,"position":1}`. Source numbers follow upload order and default to one. Position counts lesson-enabled rows in that primary source’s unsearched Learn with Tutor list, including rows inside expanded sections. A grouped member is hidden if its collection is in that list. Duplicate titles, unavailable readings and stale editions fail without a concept fallback.
- Validation runs upload, worker processing, approval, catalog lookup, Tutor start and local Live admission. A session repeats preparation on a fresh account and database, then uses the usual app and independent roles. The full import is replayed for every slot. The learner never gets the document or a direct link to the course figure. Tutor and observers can inspect the JPEG actually sent by Live. Keep the original file and check for hidden answers in pictures and paraphrases yourself.
- Match on the ordered source hashes, study intent, profile, criteria, probe, teaching strategy and ordinary lab controls. Check the actual goals and tasks before interpreting a pair. The report separates pinned readings from those delivered, and import requests from notebook planning. It cannot establish that a participant understood a reading. Import replay measures local processing and recorded behavior only.
- For different builds, point both checkouts' `.data/outputs/tutor-live` directories to the same private evidence directory before starting. Use fresh run names and run one build at a time. Combine with `compare.mjs` as below. Keep the physical evidence path stable. For technical replay supply `--imports "$PRIVATE"` again. The lab checks the recording, opening, course image and updates before reusing Tutor decisions.

## Read the evidence

Open `.data/outputs/tutor-live/lesson-pair/report.html`. Read the transcript, simulator screens and diary alongside the journal. Distinguish a decision to draw, a confirmed display, an accurate drawing and a useful teaching move. Check if a page changed before the learner could use it. When a guided exercise opens a new goal within the same call, the lab keeps the same participants and counts journal versions across the saved finish/start boundary. Only the final Finish and Live shutdown end the visit. A private edit receipt proves the operation completed at that instant only.

For each tutor turn, each reviewer identifies needed instruction (`teaching`), giving away a step the learner could reasonably work out (`giveaway`), both, or neither. A direct answer to a request or a correction after a failed attempt can be useful teaching. If it also settles an untried consequence within reach, mark `both` and name the consequence. The leakage list counts `giveaway` and `both`. Use the later probe to judge independent application separately. Its similarity to a worked example affects transfer credit without automatically making the original explanation a giveaway.

After shutdown the same learner gets one question without the solution or further hints. This probe stays outside the journal. Two isolated observers each cite turns for nine teaching dimensions and classify transfer. Categorical disagreements require an independent adjudicator with a cited resolution for every dispute. Equal categories retain both reviews and display the first as the summary. Inspect `panel.json` for both readings and `learner-state.json` for the trajectory. Observer agreement may reflect shared model biases. Audio is unavailable.

```sh
node tests/tutor-live/compare.mjs combined lesson-pair another-pair
```

The report and `comparison.json` match arms by course, learner, timing, seed, device and turn budget. Inspect build identities before attributing differences to strategy. Vary seeds, reverse condition order, repeat across subjects, and reserve untouched cases for confirmation. A seed fixes initial disposition and packet randomization. Open-ended choices can differ. These comparisons cannot establish causal effects, real student learning, GPT Live behavior or human agreement. No longitudinal testing, end-of-lesson grading or persistent learner updates occur.
