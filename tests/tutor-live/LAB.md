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
- The standard arm uses production teaching instructions. Contrast suggests related cases differing in one way. Faded suggests reducing hints. The additional condition is separate from the instructions. Roles decide all actions. The learner has private goals, beliefs, confidence, attention and limited working memory. An optional private observation quotes evidence. Unsupported updates remain visible for audit. Tutor words alone cannot change recorded learner knowledge. Model self-reports do not establish learning.
- Choose 2–20 learner decisions and 1–4 workers. Use `--phone` for the iPhone. On iPad a learner can draw, erase, undo, redo, clear and explicitly share or stop sharing. PencilKit strokes are generated from learner-selected coordinates on the actual simulator notebook. Only the app's shared frame reaches Tutor. The learner sees the simulator screen. Synthetic strokes cannot reproduce physical stylus feel or handwriting speed.
- Clean timing is virtual with no overlap. Use `--timing natural` for paced captions or `--timing disrupted` for interference including jitter, repeated or missing packets and transport stalls. A stall pauses the local socket and resumes it without renegotiation. `--speed 0` preserves simulated timestamps without wall-clock delays. Use 1 for real-time packet scheduling or 0.1–100 for a multiplier. Role thinking time is separate. A simulated overlap backdates the caption. It cannot interrupt an agent mid-generation.
- Follow [calibration](CALIBRATION.md) for a local numeric profile. Add `--cadence` with `--timing PROFILE.json` to replay the first 65 matching speech positions using observed rates, packet sizes and relative gaps. Bounds apply. After a speaker mismatch or trace exhaustion, the scheduler uses the aggregate profile and marks the fallback. No original text or decisions are supplied. This is timing replay. Use `--replay SLOT --run NEW` for strict technical replay of a completed synthetic session. A change to a shared page, including its PNG encoding, stops reuse of the recorded Tutor decision. Recheck the images on the same runtime before treating a difference as a regression.

## Read the evidence

Open `.data/outputs/tutor-live/lesson-pair/report.html`. Read the transcript, simulator screens and diary alongside the journal. Distinguish a decision to draw, a confirmed display, an accurate drawing and a useful teaching move. Check if a page changed before the learner could use it. A private edit receipt proves the operation completed at that instant only.

After shutdown the same learner gets one question without the solution or further hints. This probe stays outside the journal. Two isolated observers each cite turns for nine teaching dimensions and classify transfer. Categorical disagreements require an independent adjudicator with a cited resolution for every dispute. Equal categories retain both reviews and display the first as the summary. Inspect `panel.json` for both readings and `learner-state.json` for the trajectory. Observer agreement may reflect shared model biases. Audio is unavailable.

```sh
node tests/tutor-live/compare.mjs combined lesson-pair another-pair
```

The report and `comparison.json` match arms by course, learner, timing, seed, device and turn budget. Inspect build identities before attributing differences to strategy. Vary seeds, reverse condition order, repeat across subjects, and reserve untouched cases for confirmation. A seed fixes initial disposition and packet randomization. Open-ended choices can differ. These comparisons cannot establish causal effects, real student learning, GPT Live behavior or human agreement. No longitudinal testing, end-of-lesson grading or persistent learner updates occur.
