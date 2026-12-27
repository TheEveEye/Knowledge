# Did the Tutor changes help? C41 and C31

21 December 2026 · [Experience goals](../Tutor-Experience.md) · [Earlier calls](Tutor-Voice-Review-2026-12-21.md#every-call) · [What worked in C31](Tutor-Teaching-Patterns-2026-12-21.md#c31--ask-what-a-correct-action-actually-proves) · [Instruction changes](../Tutor-Instructions.md)

**Partly.** C41 used the learner's graph accurately, accepted a concise answer and delivered both announced activities. C31 still had the stronger teaching moment. The learner explained why a point on the tangent differed from the curve, then applied the distinction with the curvature reversed. In C41 Tutor supplied the comparison, corrected a sign and said goodbye twice. The review credited the learner with the correction. That is the most consequential error.

The [central goal](../Tutor-Experience.md#what-counts-as-understanding) is for the learner to do independently something that previously required help. C41 revealed a specific uncertainty about subtracting a negative number. There was no learner response after the explanation to show whether the help worked.

C41 is the first voice connection after the deployment, at 23:21:59 CET. It began with *Differentiability and continuity* and went on to *Derivative at a point* and *Tangent lines*. C31 opened with *Tangent lines*. Comparing the first **3:28** of both calls helps separate how long each lasted from how Tutor spent that time. In C31, the learner had already defended two constructions and explained both directions of curvature. In C41, the learner's last words came at **02:31**. Tutor then used two replies to explain the same sign.

## What changed in the conversation

Times are relative to the connection starting. “Shown” refers to the recorded workspace. Timing comes from transcripts and events, with no recording of audio or video.

| Experience goal | C31 · 13:58 CET | C41 · 23:21 CET | Judgment |
|---|---|---|---|
| Get to a useful task quickly | A tangent graph was visible immediately. Tutor began speaking about the goal, then asked for a construction. | The question was visible 0.78 s after the tap. The first transcript arrived at 9.59 s. “Let’s assess a derivative…” echoed the objective. | A slower voice opening. Start with the problem in ordinary language. |
| Accept a short answer | **06:18–07:57** The unbounded quotient led to a real question about asymptotes. Tutor separated slope from continuity and gave a cube-root example. The task change was unconfirmed. | **00:26–00:37** On essentially that same question the learner said the derivative doesn't exist. Tutor confirmed the finite-limit point and moved on. Review kept the claim specific. | Good. The conclusion was available this time. Whether the learner can now explain the continuity distinction remains open. |
| Listen, then ask for the missing part | **03:43–04:16** The learner gave the constant-derivative reason. Tutor asked why again. Review recognized the reason twice. | **01:02–01:36** The learner explained the secant slope and corrected their own wording about what approaches zero. Tutor accepted that explanation and asked for the algebra. | Better. The next question added something. The vertical-shift task itself did not recur. |
| Leave thinking time | **01:52–02:25** The learner had room to develop a long explanation. | **01:02–01:26** The learner could talk while moving B. After the next question Tutor waited 7.7 s, began “A useful first step is—” and yielded to “4.” | Room for thinking in both. There was no explicit request for more time in C41. |
| Distinguish the question from a related answer | **04:25–05:41** The task supplied `4 + h`. The learner explained the limit after requesting a graph. | **01:36–01:54** Asked to simplify for nonzero `h`, the learner answered “4.” Tutor correctly called 4 the limit, supplied `4 + h` and moved on. Only positive steps, 0.12 and 0.01, appear in saved edits. | The learner gave the original task's limit. Simplification and approaching from below were still unverified. A useful follow-up would be “At h = −0.1, what slope would you expect?” |
| Notice exactly what the learner did | **00:21–01:48** Two moves of B ended at height −4. The learner justified the changes and supplied both equations. Both contact points had height zero. | **02:08–02:16** The learner moved B from (3, −3) to (3, 1). The app verified the construction. Tutor used the new coordinates and asked for the equation through A(1, −3). | Strong. A negative starting height exposed a decision the earlier tasks left invisible. Correct placement alone establishes only the construction. |
| Challenge reasoning and leave a decision | **01:48–03:17** Tutor asked why B was at −4 while the curve was at −5. The learner explained concavity and later reversed the comparison for an upward-opening parabola. | **02:33–02:54** Tutor explained the sign, gave the full equation and supplied both the tangent height 1 and curve height 5. | Weaker. Address the sign first. Leave the curve comparison to the learner if it still matters. |
| Guide the lesson hands-free | Four changes were confirmed, including two new graphs on the same goal. The later spoken switch failed to register. Seven learner messages were held out of assessment. “Let’s try the next question” repeated without a task. | **00:37, 01:54** Both announced moves were confirmed and displayed before the new instructions. No learner turn was held for an unconfirmed task. | Both observed graph changes worked. C31's failed verbal switch and its recovery were not exercised here. |
| Provide one clear ending and an accurate review | Tutor acknowledged being stuck. The review preserved the learner's concavity explanation. | **02:54, 03:16** Two sign-offs. No spoken stop request. More work was prepared. Voice stopped and the lesson was finished at **03:28**. The review claimed an independent correction. | The ending and the learning record both need work. |

## How one answer became two judgments

On the tangent board, the learner correctly used slope 2 and the horizontal change `x − 1`. The vertical change needed to be `y − (−3)`. The distinction matters because substituting `x = 1` into the learner's final equation gives +3, while A has height −3.

| C41 time | Observed event |
|---|---|
| 02:20–02:29.7 | The learner started with “y minus 3” and floated “Or y plus 3.” Tutor’s “Yes—” overlapped the last word. The app saved the first fragment as version 5 on question 4. |
| 02:29.9–02:31.4 | “No, actually, no, y minus 3 is right.” Version 7 answered the same question on the same board. It was saved at 02:32.9, before the first assessment finished. |
| 02:33.6 | The first review recorded “You corrected the sign and used the point and slope in the tangent-line equation.” It marked this unassisted. |
| 02:38.1 | The second review flagged a conflict on the very same criterion. Both reviews completed. The conflict left the earlier positive finding in force. |
| 02:54.2–02:56.8 | After Tutor explained the sign and signed off, the server held the move for verification. The phone confirmed the task reference, waited for quiet audio and requested one correction. |
| 02:57.5–03:16.1 | Tutor correctly named the parts the learner had right, repeated the solution and signed off again. The learner had no further transcript. About 57 seconds elapsed from their last words to finish. |

The app asked for a repair. Live chose the second goodbye. Two more tangent cases and a derivative graph were available. The [closing logic](../../packages/backend/src/tutor-session-arc.ts) (L293–306) protects unfinished work. Neither the [automatic review marker](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1297–1322) nor the [spoken finish marker](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1181–1182) appears. There was a separate finish action about 12 seconds after the second sign-off. The logs cannot establish why Live first chose to end, exactly what played through the speaker or which physical control was used.

**A better next turn at 02:32** would have been “Your slope and x minus one fit. Put x = 1 into your equation. Does it land on A?” If the learner needs the explanation, give it directly. After the sign has been supplied, a later case such as `f(2) = −5`, `f′(2) = −3` can establish whether they can set up the line independently.

## What the learner should take away

The [grouped review](../../apps/ios/Knowledge/Cloud/TutorPanels.swift) (L528–553) maps all three saved goal statuses to **Shown independently**. The first two descriptions identify genuine contributions. The tangent description overstates the evidence. This is a [conversation observation](../../packages/backend/src/tutor-proficiency.ts) (L82–98), separate from a formal grade. The review recommends returning to one-sided limits, a legitimate open question that misses the more immediate sign issue.

| What the learner supplied | What Tutor supplied or what remains open |
|---|---|
| An unbounded difference quotient rules out a finite derivative. | Whether the learner can distinguish this from discontinuity without a reminder. |
| The secant slope is the change in height divided by `h`. It approaches the tangent slope. The learner gave 4. | Tutor supplied the simplification to `4 + h`. With the last recorded step of 0.01, the slope was 4.01. The learner could use that difference to check the claim. |
| B was correctly placed at (3, 1). The learner used slope 2 and `x − 1`. | Tutor settled the sign and supplied the curve comparison. The learner's independent use of `y + 3` remains open. |

**A fair review** would say “You ruled out a finite derivative for unbounded quotients, described a secant slope and placed B correctly. You gave 4 as the limit. I supplied the simplification and showed why subtracting −3 gives y + 3. Next, try a tangent through a different point below the x-axis.”

## What to change first

1. **Keep one answer together across a brief acknowledgment.** The [capture path](../../packages/backend/src/tutor-live-history.ts) (L511–526) handles explicit transcript corrections and revisions. Here the two fragments were separate answers. Reconcile conflicting claims on the same question, board and criterion before [publishing credit](../../packages/backend/src/tutor-live-worker.ts) (L248–274) and when a later fragment arrives. Keep the correct construction. Leave the disputed sign open. Neither a lasting difficulty nor unaided success follows from this one exchange. Use the same result for [recap](../../packages/backend/src/tutor-session-arc.ts) (L104–126) and [practice](../../packages/backend/src/tutor-practice.ts) (L68–89).
2. **Make a repair resolve the outstanding decision.** The [server detected the conflict](../../packages/backend/src/tutor-live-history.ts) (L407–453). The [phone requested a correction](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L2073–2095) after Tutor had already explained the sign. When the explanation is complete and a check is warranted, ask for one learner action and wait. Prevent a second sign-off. Respect an explicit stop immediately. A genuine ending after supported work remains valid.
3. **Protect the learner's next reasoning step.** Reuse the point they placed. Separate the value for a nonzero step from its limit. Acknowledge the right part, then let the learner check the uncertain part. Preserve the lighter teaching policy.
4. **Investigate startup separately.** Of the 4.89 s extra wait for incoming audio energy, 4.48 s came after Live was ready. The first exercise was already visible. Compare like openings and measure when useful speech begins. These events cannot isolate the cause.

## Evidence and limits

| Recorded measure | C31 | C41 |
|---|---:|---:|
| Connection to finish | 8:24 | 3:28 |
| Diagnostic batches / events / saved turns | 313 / 1,362 / 54 | 125 / 507 / 23 |
| Tap to Live ready | 2.37 s | 2.78 s |
| Tap to first detected incoming audio energy | 4.94 s | 9.83 s |
| Live ready to first audio energy | 2.57 s | 7.05 s |
| Initial instructions **and input** | 2,239 bytes | 2,683 bytes |
| Learner share of transcript words in the first 3:28 | 39% | 21% |
| Reserved-task releases | 5 | 2 |
| Cumulative progress / targeted follow-up sends | 12 / 5 | 0 / 0 |
| Completed background reviews / median time from queue to publication | 13 / 4.87 s | 6 / 4.95 s |

C31's vertical-shift explanation alone triggered one contribution message, a task release and two progress messages. C41 had two releases across the lesson and a separate spoken repair. These counts describe the logged actions. Display, video, audio and receipt events are separate. A receipt cannot tell us whether guidance shaped speech.

Word shares count the two transcript streams over the same initial 208 seconds, joining adjacent fragments and counting a numeral or contraction as one word. C31 had 201 learner words out of 516. C41 had 91 out of 437. Differences in mathematical transcription and how long each task takes to state affect these figures. They describe participation. A short correct answer can still be ideal.

Both used GPT Live 1.2, guided Topic, *Meaning and graphs*, Adaptive, Direct, Go a little further and no source restriction. The tangent and secant objective versions matched. The order, examples, duration and prior exposure differed. C41 also logged automatic board video. C31 opened on a graph and C41 on a verbal question. The [shorter policy](Tutor-Version-History.md#instruction-size) is only one part of the opening data. One pair of calls cannot isolate its effect or establish consistency across subjects.

C41 gives no direct evidence about how Tutor now handles an explicit request for help, a learner redirect, a deliberate request for more time or the return from a disconnect. There was no later opportunity to assess the sign after teaching. Independent use stays open.

This comparison uses the voice request ledger, diagnostic events, saved questions, board changes, review results and grouped lesson summaries. No learner records were changed.
