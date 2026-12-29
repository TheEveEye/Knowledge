# Tutor session lab verification

29 December 2026 · synthetic single sessions · [Run instructions](README.md)

**A successful display receipt is insufficient evidence that a learner can use the picture.** The most useful check in these runs was following the same drawing from the decision to draw through the next question, screenshot, learner response and saved attachment. Two confirmed pictures disappeared before a reply. Two follow-up questions hit a reproducible refusal even though the app and server agreed on the journal version.

## What to inspect first

| Evidence | Observation | Next product check |
| --- | --- | --- |
| `cove-01` T10–14 and `cove-02` T11–16 | Two independent iPad lessons on identical material and profiles. After Tutor invited final questions, both learners asked about half-size copies. Both new drawings failed before the planner ran. Both learners reasoned through folds with verbal support. On the second iPad the error notice persisted over subsequent dialogue. | Support a genuine follow-up after inviting questions, without reusing stale work. Check that the fallback instruction becomes visible. |
| `tempo` T3–7 and `prism-01` T3–4 | Five blue marks and their blanks disappeared when Tutor asked about the first mark. A labeled beam disappeared in the other lesson. Only the beam produced a retirement notice. | Check the actual page after the question changes and before mentioning visible details. |
| `brook-02` T6–8 and `harbor-02` T14–15 | The learner caught a 2 m label after Tutor changed the distance to 1.5 m. The edit then succeeded. A separate exercise kept a width-only diagram attached after the question generalized to both dimensions. | Keep the spoken setup, visible revision and answer attachment aligned. |
| `prism-02` T10 versus the two `cove` lessons | Tutor supplied the quarter and layout without waiting for the learner to reason through the reversal. | Ask for a prediction first. In the reading case `cove-03` T9–10 the comparison table also selected clues for the learner. |
| `brook-01` T3, T8, T11 and `harbor-02` T3 | A food web grew through two successful edits. The last needed repair. Changing “one arrow” to “an arrow” in an isolated grounding check changed a rejection to acceptance. In the grid case both initial proposals failed before a later request succeeded. | Distinguish descriptions of the drawing from numerical claims about the problem. Keep the validation checks on the actual values. |

The interval case is a useful caution. The learner corrected the starting-time mistake at T5 and reasoned that twelve clicks two seconds apart take 22 seconds at T11. At T7 the learner also claimed to see four gaps. The T6 screenshot was blank. The learner had already seen the T3 picture. Neither a plausible explanation nor a correct later response establishes a visual effect or human learning.

## Independent runs

- Ten lessons covered scale, turning effects, causal claims, food webs, tone and time intervals. Seven used iPad and three used iPhone. The app closed all ten sessions. Nine learners selected Finish and one ran to the turn limit.
- The 145 decisions included 82 Tutor and 63 learner turns. All 134 utterances matched the speaker and text across 117 final journal entries after consecutive captions were joined. Each lesson sent a course resource update. Receipt alone cannot demonstrate use.
- Observers received 83 screens. Learners received 79. Four intermediate screens were omitted in the first three runs. After the handoff fix the remaining seven supplied all 60 frames in sequence. The report flags large losses of color before a reply as review cues. Monochrome changes may escape detection.
- The 20 visual actions included 18 proactive decisions. There were 19 Tutor delegations, 22 planner calls including five repairs, 16 confirmed displays and four failures. All 20 outcomes reached the next Tutor decision. A drawing can attach to multiple answers. There were 21 attachments.
- One independent evaluator per lesson judged 15 of 16 confirmed visuals helpful, flagged two missed opportunities, no unnecessary visuals and one answer leak. Six lessons received mixed scores for following through. Diagnosis, adaptation and pacing all scored at the ceiling. Treat these judgments as leads for inspecting turns. The cases are few, the roles are simulated and the runs span development revisions.

The two matched iPad failures at T12 and T13 repeated in fresh technical replays `echo-first-trace` and `echo-second`. Both returned HTTP 409 with `TUTOR_VISUAL_CHANGED`. Expected and saved versions matched at 13 and 14 respectively. Only the retired flag was present, with and without a parent drawing. See [the invitation rule](../../packages/backend/src/tutor-live-question.ts) and [the drawing check](../../packages/backend/src/tutor-illustration.ts). A later refusal at `harbor-02` T18 lacks that trace. The cause of the historical Physics failure remains unknown.

## Reproduce and compare

Use the [Codex prompt](README.md#run-one-session-in-codex) with `scale,scale` and two workers for independent choices, or `pulse` from [scenarios.json](scenarios.json) for the interval case. The paired `cove` trials used clean revision `d16d8e2`. The standalone `tempo` trial used `b58dec5`. Earlier trials include working changes and incomplete build metadata. The published report applies the same checks to all retained trials. On the original machine with these local slots, use a fresh destination name.

```sh
node tests/tutor-live/compare.mjs fresh-report cove brook tempo harbor-02 prism
npm run test:tutor-live -- --replay cove-02 --run fresh-replay
```

Open `.data/outputs/tutor-live/fresh-report/report.html` for screenshots and per-turn evidence or `comparison.json` for counts and scores. The decision replay tests reproducibility and supplies no new teaching judgment. The raw lesson files stay local.

## Technical checks

- The Node guard handled ten Live handshakes and 22 planning requests locally with zero unexpected attempts in the teaching runs. Negative tests blocked outbound transports, missing responders and non-fixture configuration. No paid provider calls were made. Reasoning used the existing Codex allowance. This is process-level evidence, without an account billing audit.
- Typecheck, backend build and 73 Tutor and lab tests passed. The ordinary Debug simulator build also passed and contained no rehearsal entry markers. The scripted suite passed all 39 cases twice, including units, drawing repair and rejection, transcript timing, interruptions and visible phone recovery. Two separate native WebRTC checks carried local audio with supplied captions.
- Up to three dynamic sessions and four scripted simulator workers ran concurrently. I stopped an eight-device attempt during compilation under heavy load. The revised launcher built before booting and limited a busy host to two workers. That run was interrupted on request and excluded from the results. The four-worker suite predates the startup change. The runner now caps concurrency at four. Cleanup removed the simulators and disposable databases.
- Backend stress completed 128 synthetic sessions in eight waves of 16, with 2,944 expected HTTP outcomes including 1,024 intentional errors. Optional diagnostic observations were skipped 210 times. This workload excludes rendering and model latency.

Text and screens exercise the real app and backend with Codex in place of GPT Live. Audio evidence is unavailable in the teaching runs. They do not measure speech recognition, real-time interruption behavior, camera or Pencil input, human learning, end-of-lesson grading or longitudinal changes.
