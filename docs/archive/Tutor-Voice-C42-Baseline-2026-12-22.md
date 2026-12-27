# C42 · Where a fast lesson needed to slow down

22 December 2026, 00:58:27–01:01:27 CET · Calculus · Meaning and graphs · [Experience goals](../Tutor-Experience.md) · [Comparison plan](Tutor-Lessons-Learned.md#what-to-do-next)

**C42 ran Baseline.** The connection event and all four linked records agree. This was the first call after the [two versions became available](../Tutor-Instructions.md#comparing-the-voice-versions). It tells us what to compare with Experimental.

Before seeing the diagnostics, the learner described a fast, mostly easy lesson with little depth. A follow-up felt incomplete. They missed the friendly preview, noticed longer pauses before replies and recalled Tutor announcing a move before returning to the same graph.

**Keep the pace on familiar material. Spend the extra turn where two explanations still fit the answer.** The student could draw the tangent, but twice chose an equation that missed the point they had just used. Tutor had a way to let the learner discover that discrepancy on the same board.

## The check that mattered

| Call | Contact point | Learner’s equation or choice | What the example reveals |
|---|---|---|---|
| [C31](Tutor-Teaching-Patterns-2026-12-21.md#c31--ask-what-a-correct-action-actually-proves) | (2, 0) on the first two constructions | Used the given point and both slopes correctly. | Adding and subtracting zero give the same result. Those examples could not distinguish the two rules. |
| [C41](Tutor-Voice-C41-vs-C31-2026-12-21.md) | (1, −3) | Considered y + 3, then chose y − 3. | At x = 1 that choice predicts +3. Tutor supplied y + 3. |
| C42 | (1, 3) | Placed B at (3, −1) and said y + 3 = −2(x − 1). | At x = 1 that equation predicts −3. The slope and horizontal change were correct. Tutor supplied y − 3. |

One possibility is that the learner was copying the sign of the point’s height. Another is that the correction from C41 was memorable enough to reuse. Two answers cannot distinguish those explanations. Both suggest the same next question.

> Keep the equation you just said. When x is 1, what y does **your equation** give?

Wait for the prediction. If it is −3, ask how that compares with A. Let the student change the equation. If they need help, show why the vertical change is zero at the contact point, then let them write the left side.

Instead, Tutor supplied the sign, reminded the learner that the point was (1, 3), then asked what y **should** be at A. “Three” correctly reads the point. It leaves open whether the learner can check the original equation. Tutor then gave both the corrected equation and its slope-intercept form.

## Where the pace worked

C42 covered four objectives in 3:00. It spent 1:17 on tangent lines, including a second graph. C31 spent 3:27 on tangent lines alone. The extra time in C31 included two constructions, a learner explanation and a reversal of curvature. The two calls started at different points in the topic, so duration alone cannot establish quality.

| Time from connection | What happened | Judgment |
|---|---|---|
| 00:04–00:29 | The learner ruled out a finite derivative for an unbounded quotient. | The brief answer settled the question. Moving on made sense. |
| 00:32–01:02 | For f(x) = x² at x = 2, the learner said the secant approaches the graph’s slope. Tutor supplied that the two sides agree. | The relationship was clear. The comparison was still open. One useful question would have been “For a small negative step, is the secant slope above or below 4?” |
| 01:06–01:56 | Correct construction, incorrect sign, correction by Tutor and a check of the point. | The strongest opportunity to let the learner resolve a contradiction. |
| 02:00–02:19 | Given tangent height 8, the learner found curve height 9. | Correct. In C31 the learner explained **why** the heights differed and then reasoned about the opposite curvature. Here the number ended the exchange. This new example did not revisit the sign. |
| 02:24–03:00 | The learner used f′ = 1 and f′ = −2 to explain the directions of change of f. Tutor concluded once and review opened automatically. | A good ending. The learner did the reasoning. Another question here would have added little. |

## Why Tutor turned back

The app and the spoken lesson briefly disagreed about which graph was active.

| Elapsed | Evidence |
|---|---|
| 01:20.84 | The phone made the next graph available to Live as an option. |
| 01:24.22 | The background review had flagged a conflict on the equation. |
| 01:28.52–01:30.09 | Tutor announced “Let’s look at the next graph.” |
| 01:30.14–01:30.80 | Saving that announcement triggered the [check before moving](../../packages/backend/src/tutor-live-history.ts) (L429). The [phone withdrew the option](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L947) and Live acknowledged the update. |
| 01:31.57–01:40.91 | Tutor returned to A. The transcript joined the follow-up to the announcement. The app saved “three” but excluded it from assessment because the next task was still unconfirmed. |
| 01:56.84 | After a second announcement, the next graph actually appeared. |

The ordering explains why a change of direction was possible. A receipt cannot prove which message caused the speech. The board stayed on the correct exercise during the check.

The application can prepare the next graph privately. If the check is still open, keep the current graph active. If Tutor has already announced a move and then asks about the original work, cancel the pending switch and attach the answer to that work. Waiting for a full background assessment on every answer would introduce another delay.

## Introduction and response time

C31 opened with “Hey, today we're going to study tangent lines…” and named what the learner would do. C42 began “Let’s assess a derivative at an interior point using one-sided limits.” C41 had a similar opening. The [instruction audit](Tutor-Instruction-Inventory-2026-12-21.md#live-voice) removed the prescribed greeting. The [shared opening](../../packages/backend/src/tutor-live.ts) (L155) still requests a brief purpose. A task description can satisfy that wording while losing the [welcome and preview](../Tutor-First-Session.md#shape-of-a-lesson).

A more useful preview for these tasks would be “Hey, today we’ll use graphs to see when a slope exists and how to turn it into a tangent line.” Then ask the first question in the same turn.

| Measure | C31 | C41 | C42 |
|---|---:|---:|---:|
| Tap to first incoming audio energy | 4.94 s | 9.83 s | 5.40 s |
| Tap to first Tutor transcript | 4.58 s | 9.59 s | 4.99 s |
| Connection to first complete task | 21.33 s | 21.47 s | 17.48 s |
| First substantive reply after the same unbounded-quotient question at launch | Different opening | 1.19 s | 3.25 s |

The six C42 reply gaps in order were **3.25, 1.24, 1.98, 1.47, 2.27 and 2.09 seconds**. The median was 2.03 seconds. Four new graphs appeared about 2.34, 4.86, 3.59 and 4.40 seconds before the next Tutor words. The learner had already moved B during the longest interval. Some waits left room for action.

Reply gaps run from the last learner word fragment to the start of Tutor’s substantive sentence, skipping stand-alone acknowledgments. These are transcript arrivals. The startup signal measures incoming audio energy. Neither measures exact playback. The logs do not establish which part of the system caused a particular pause.

## What the review got right and missed

The saved review covered all four objectives. It kept the secant comparison partly shown and credited the explanations at the beginning and end. Under Tangent lines, the [grouped review](../../packages/backend/src/tutor-topic-summary.ts) (L269) selected the independent curve-height answer. Its detail is accurate, but the broad label hides the open equation. The suggested practice returned to tangent construction without specifying the sign.

A clearer account would be **“You placed B correctly and distinguished the curve from its tangent. I supplied the sign in the equation. Next, check whether a line you write passes through its contact point.”**

C42 had one confirmed sign-off. It did not repeat C41’s mid-answer reversal or a premature goodbye that needed repair. Neither fix has been fully exercised by this call.

## Next comparison

Keep both versions fixed for the second half of this pair. Choose **Experimental** in Tutor → Session options → Voice → Tutor version and start a new Calculus → Meaning and graphs session. Keep the other settings unchanged. If a tangent comes up, a fresh point away from the x-axis is most informative. Judge whether the learner gets to detect and resolve the discrepancy. Record the learner’s impression before opening diagnostics. The greeting and graph switch use shared logic, so evaluate those separately from teaching style.

**Evidence.** C42 is one GPT Live 1.2 connection, lesson L36, records R97–R100. It used guided Topic, Adaptive, Direct, Go a little further, unrestricted sources and automatic board video. The read-only review covered 122 diagnostic batches with 505 events, 29 saved turns, six completed background reviews and the grouped lesson presentation. No raw audio or video was available. The comparison uses the original C41 review as recorded at the time and the C31 and C41 transcripts.
