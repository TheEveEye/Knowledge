# Tutor voice comparisons and release history

The early comparisons used background assessment during voice calls. New voice contributions go to the journal. See [current teaching instructions](../Tutor-Instructions.md) and [post-lesson audio review](../Tutor-Audio-Review.md) for what runs now.

## Reproducing the comparison

| Local Git tag | Pi release | What it preserves |
|---|---|---|
| `tutor-c41-baseline` | `20261221T221652Z-e8d2b22ab18d` | The pre-comparison app and backend at `c6ffedbec82c00642f6b80bc3c93468ee6d851d5`, including source files that were still uncommitted on the working branch. |
| `tutor-voice-comparison-v1` | `20261221T235310Z-1b92e9f5fb89` | The first paired iPhone build and backend. Both selectable versions include the two repairs below. |
| `tutor-voice-comparison-v2` | `20261222T104754Z-b00650e7eefa` | The iPhone and backend with C30 added as a third option. Baseline and Experimental retain their original teaching text. |
| `tutor-c21-restored` | `20261222T120237Z-68c1bfef86d1` | [C21 restored](Tutor-C21-Restoration-2026-12-22.md) as the new default, with the three prior options preserved and a shared written-question display. |

Use `git diff tutor-voice-comparison-v1 tutor-voice-comparison-v2 -- apps/ios/Knowledge packages/backend/src` to inspect the C30 change. To inspect the earlier version separately, use `git worktree add --detach ../Knowledge-C41 tutor-c41-baseline`. These snapshots contain source and documentation. The saved sessions retain the actual objectives, versions, teaching material and settings. Learner records, credentials and uploads stay outside Git.

For comparison with [C41](Tutor-Voice-C41-vs-C31-2026-12-21.md), use **Calculus → Meaning and graphs** in Topic mode with Adaptive practice, Direct feedback, Go a little further, Supplement as needed and automatic board sharing. All four versions use GPT Live 1.2 with the same voice and [GPT-6.1 Terra with medium reasoning](../../packages/backend/src/tutor-model.ts) for structured teaching and explicit checks. Keep the settings constant within each pair. A fresh problem of similar difficulty helps distinguish independent work from remembering an answer.

### How the shared repairs work

1. **A revised answer.** An acknowledgment can split a single attempt. The [journal](../../packages/backend/src/tutor-live-history.ts) identifies preceding fragments. The [review projection](../../packages/backend/src/tutor-progress.ts) checks the owner, session, stream, episode, board, work, prompt and actual question. While a continuation is pending the earlier spoken claim is provisional. A confirmed conflict keeps the affected criterion open for practice. A separate verified construction remains available. Review, proficiency and suggested practice read the same underlying evidence without rewriting the transcript or awarding a grade.
2. **A held sign-off.** A verified ending on a completed lesson can open review once even with a remaining assessment uncertainty. For an early sign-off like C41 with work ahead and an unresolved conflict, the phone waits for quiet audio and displays a single check on the same exercise. It sends no request for a second spoken closing. A visibility receipt lets the next learner contribution refer to that check as supported work. New input cancels a stale repair. The learner can always finish.

### Background suggestions in the early comparisons

In C21, releasing a reserved exercise left room for one timely suggestion about the current answer. The comparison versions shared one opportunity between those two messages. The [review worker](../../packages/backend/src/tutor-live-worker.ts) could suggest a conflict or missing part while the reply was still due. It could not initiate speech, move the board or end a call. Late evidence belonged to the original exercise.

## Instruction size

Source comparison for the 21 December 2026 changes. Counts are whitespace-separated words in selected instruction strings. Each row describes a separate path or an included section. They overlap and cannot be added.

| Selection | Audit baseline | Revised |
|---|---:|---:|
| Guided Topic voice policy with illustrations | 399 | 313 |
| English Topic opening instruction | 31 | 27 |
| Full structured teaching for a submitted verbal answer | ≥4,230 | 808 |
| Short verbal exchange | ≥1,002 | 401 |
| General board instructions with activity controls and no edit | 1,219 | 183 |
| Base background observation policy | 1,030 | 456 |

The comparison uses English, direct feedback, adaptive practice and a little extra scope. The text examples use a guided Topic with one current target, a following goal, an ordinary learner explanation and no competing request, prior clue or extra teaching suggestion. The full example allows a new board and assessment. The short example stays verbal. The old text counts cover the blocks identified in the audit before additional directions. The revised text counts include the selected directions. Schemas, input data, shared provider wrappers, retries and later updates are excluded.

These are source measurements. They cannot establish how a lesson sounded or whether outcomes improved. In real sessions, look for a useful first reply after help, pauses respected during edits, correct attribution of clues, fewer already-answered questions and a confirmed next task or ending. A Live receipt establishes delivery only.

## Releases on 26 December 2026

[Tutor 0.2.0](Tutor-0.2.0.md) introduced a single speaking teacher with task notes and a separate assessment record.

### Tutor 0.2.1

Pi release `20261226T004432Z-b832d7672e96` and signed iPhone Debug library `1876714893fc` (SHA-256 prefix) include all three choices. The release also includes server support for the app’s existing voice preferences. The default remains GPT Live 1.2 with Marin, natural tone, normal speed and medium response timing. Against `20261226T001102Z-5bd09844bd18`, the C21 policy and planner, 0.2.0 teaching text, task notes, assessment and exercise generation matched. The phone installation and launch were verified. The Simulator picker switched from C21 to 0.2.1 to 0.2.0 and back to C21. No live lesson was run during deployment.

### Tutor 0.2.2

Pi release `20261226T013634Z-eb1b7da0c1a8` and signed iPhone Debug library `1b34a2c98d4e` (SHA-256 prefix) were built from the 0.2.1 release plus these changes. The separate educational resource work was excluded. GPT Live 1.2, voice preferences, exercise generation and the sign-off checks are unchanged. The previous teaching passages and C21 remain available.

Node 24 typecheck and build, the signed device build, the Simulator version picker, Pi backup inventory, deployed module comparison, public readiness and iPhone installation and launch were verified. No voice call was made during release. The next trial should check the effect on mixed answers, question delivery and independent practice.

**Resource integration later on 26 December.** Pi release `20261226T020748Z-8e184d1b8ae9` and Knowledge 1.0 build 2 add [criterion-specific resources](../Tutor-Educational-Resources.md). The compiled 0.2.2 teaching policy, GPT Live 1.2 configuration, assessment and transition review match the preceding release. A new eligible lesson can now receive a checked example or explanation alongside observations. An existing subject uses its available resources. New generation requires a new preparation job. Record the Pi release and material edition alongside the Tutor version when comparing sessions across this boundary.
