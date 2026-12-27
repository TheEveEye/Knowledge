# C52 · Two useful graphs and a last question Tutor answered itself

22 December 2026 · [Experience goals](../Tutor-Experience.md#how-a-lesson-should-unfold) · [Cleanup release](Tutor-Cleanup-Plan-2026-12-22.md#release-record) · [C51](Tutor-Voice-C51-Tangent-Board-2026-12-22.md) · [C30 and C31](Tutor-Teaching-Patterns-2026-12-21.md#c30--take-the-learners-idea-seriously-enough-to-challenge-it)

**The learner found the session good until the end and particularly liked the visuals.** The diagnostics support that distinction. Both graphs were ready when needed, all three changes of exercise worked and the learner had room to reason about the second graph. Tutor still missed a misunderstanding about the first graph. At the end it asked a worthwhile question, took the answer away and failed to trigger a confirmed move to review.

## Where the lesson worked

| Time | What happened | Judgment against the experience goals |
|---|---|---|
| 00:00–00:20 | The cubic graph and the actual question appeared 0.98 s after the tap. Tutor introduced the goal of judging whether a tangent can cross a curve. | The learner could start without asking for the formula or setting up the board. First words came 5.73 s after the tap, versus 4.92 s in C51. |
| 00:24–02:15 | The learner described A and B relative to the curve. Tutor kept describing the curve relative to the line. The learner interrupted, asked for a repeat and finally named the tangent as the object above the curve on the left. | Tutor stayed on the graph and accepted the clarification. The learner resolved the ambiguity. Tutor supplied the conclusion about crossing. |
| 02:16–03:56 | The phone showed *f(x) = x² − 3* and its tangent before the spoken task. The learner explained that moving the curve up one also moves the contact point and the tangent, preserving slope. Tutor asked about derivative values. The learner related sign to direction and magnitude to steepness. | Strongest exchange. The learner supplied both relationships. The graph showed *f* with its tangent, even though Tutor announced “Reading a derivative graph.” It suited the actual question. |
| 03:56–04:59 | “What’s a good example of interpreting the derivative?” prompted a request to rephrase. The app held the next task. Tutor asked about change at a particular moment, eliciting “the rate at which that quantity changes.” | The repair helped. After the learner said *dy/dx*, Tutor supplied the slope and units and moved on. A chance to let the learner interpret units in a concrete situation went unused. |
| 04:59–06:02 | The learner ruled out a finite derivative for an unbounded quotient and said both sides need to approach “the same number.” Tutor supplied “finite,” posed a corner case and answered it. | The learner contributed a condition beyond the answer in C51. The new decision about unequal slopes went to Tutor. The phone confirmed the fourth activity and the learner answered it. Its display has no separate visibility event. |

**The first graph made two correct statements sound contradictory.** A was fixed on the tangent at (−1.25, 0). The cubic there is about −1.95. “A is above the curve” and “the curve is below the line” agree. The initial “it” was ambiguous, and the learner also said “It’s above the line.” There was reason to check which object they meant. Once the learner explicitly named the tangent, Tutor could have said **“Yes, the line is above the curve on the left and below it on the right. What does that tell you about the claim that a tangent can never cross?”** That would have left the central inference to the learner.

## Why the ending broke

1. **05:37.894** — Tutor finished “If the left slope were negative one and the right slope were positive one, what would that imply?” The server saved that question as turn 5 of the last exercise.
2. **05:40.348** — “They disagree” began **2.454 seconds** later. There was no intervening learner transcript, app request to continue, or connection error in the capture. The nine earlier direct replies began after 2.527–4.326 seconds, with a median of 3.094. This comparison excludes two requests to repeat or rephrase and one question Tutor extended. These are transcript intervals. They cannot establish exactly what the learner heard or whether they tried to speak.
3. **05:53.367** — Tutor linked the corner back to the cubic and said “We’ll stop here for today.” The link was useful, but Tutor did the comparison. Turn 6 revised turn 5, keeping its start and question, then adding the answer, recap and goodbye.
4. **06:02** — Voice stopped 8.64 seconds after the last words. A finish was saved and a combined review exists. There was no verified sign-off or automatic review event like those in C40, C42 and C50. The trace cannot identify who stopped voice or what appeared afterward.

The [phone can join nearby speech by the same speaker](../../apps/ios/Knowledge/Cloud/TutorLiveTranscript.swift) (L491–509) and [publish a question before a later revision](../../apps/ios/Knowledge/Cloud/TutorLiveTranscript.swift) (L601–637). Its three-second grouping rule uses the speech timeline. It does not tell Live when to speak. The saved revisions establish that the speech was joined. The [server checks the entire message for a question mark](../../packages/backend/src/tutor-session-arc.ts) (L211–219) and [withholds closing approval](../../packages/backend/src/tutor-session-arc.ts) (L325–331) even when the last sentence is the expected goodbye. The [phone requires approval before automatic review](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1307–1356). This explains why that message could not authorize review. It does not explain why Live chose to answer.

These rules predate the cleanup. Of 26 captured streams through C52 whose final saved Tutor message ended with “stop here for today,” C52 alone included a question mark in that message. Other calls also lacked confirmed review for other or unknown reasons.

## What earlier sessions did differently

| Comparison | What it tells us |
|---|---|
| **C51 · 03:56** | Same fixed C21 instructions and topic. Two of four goals opened. The water question stalled before a prepared graph, and a requested visual never appeared. C52 reached four of four in 06:02. It used prepared graphs and never needed that separate visual request. The specific C51 failure remains unverified. |
| **C30 · 07:49** | The closest teaching comparison. On the same cubic, Tutor distinguished slope from position and asked for the sign of x³. The learner placed the tangent on both sides. Later the learner explained why the absolute-value corner is continuous yet lacks a derivative and proposed a jump. C52’s −1 and +1 were precisely the slopes of that corner. This time Tutor did the reasoning. |
| **C31 · 08:23** | Tutor asked why the tangent was at −4 while the curve was at −5, then gave a curve bending the other way. The learner explained both. C31 also included a downward shift, so C52’s upward shift shows a familiar skill. C31 itself ended with a stalled transition. |
| **C40 · 05:54** | After unequal slopes, Tutor changed both limits to three and the learner identified the derivative. A separate closing reply led to automatic review. A call slightly shorter than C52 left the learner the decision and finished cleanly. |

## What the review can support

| Saved goal | Recorded result | Reading of the evidence |
|---|---|---|
| R125 · Tangent crossing | Unassessed | The clarification survived in history. Overlap left the earlier question uncertain. Preserve the learner’s correct comparison separately from Tutor’s explanation of crossing. |
| R126 · Slopes and derivative values | Demonstrated | Three unaided practice notes fit the shift, slope and sign reasoning. They concern one connected exchange. |
| R127 · Meaning of a derivative | Developing | One partial note. The learner identified a rate in a question that already specified a moment. Tutor supplied the units. |
| R128 · One-sided limits | Demonstrated | The highlight concerns the unbounded quotient, also asked in C42, C43 and C51. Two partial notes record the remaining qualifications. There is no learner answer to the corner case. |

The decisive question in [Tutor Experience](../Tutor-Experience.md#what-we-still-wanted-to-establish) remains open. The strongest reasoning concerned a familiar skill. After help, there was no independent solution to a changed case showing that a previous obstacle had been overcome.

**Next priority.** Keep C21 fixed. The [existing instructions](../../packages/backend/src/tutor-live-c21.ts) (L25–28) already ask Tutor to leave silence and close separately. Keep the learner’s turn open after a genuine question. If Tutor goes on to explain and clearly closes, preserve the unanswered check in review and evaluate the final goodbye separately. A newer learner interruption must still take priority. Judge the next comparison by whether the learner gets to reason through a changed case and the app opens review once. No minimum duration is needed.

### Evidence

C52 / L46, Calculus → Meaning and graphs, 14:39:10–14:45:12 CET. The matching GPT Live 1.2 request used the same 220-word C21 instruction text as C51, verified against the request checksum. Starting context and order differed. Pi release `20261222T133624Z-390aac78355f`. One stream, four linked records, 230 diagnostic batches, 964 events, 50 saved turns including revisions, nine completed background reviews and one replaced review. Times run from the device connection start unless marked from tap. The workbook separates the learner’s feedback, captured events, saved findings and qualitative judgments. One call with different exercises cannot establish causation.
