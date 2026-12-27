# Why the tangent graph never appeared in C51

22 December 2026 · [Experience goals](../Tutor-Experience.md#one-conversation-and-a-shared-workspace) · [C50 and the restored prompt](Tutor-Voice-C50-vs-C21-and-C45-2026-12-22.md) · [C31](Tutor-Teaching-Patterns-2026-12-21.md#c31--ask-what-a-correct-action-actually-proves)

**The lesson got stuck between the water-depth question and a prepared tangent graph.** Tutor twice announced the next exercise. The app never opened it and also blocked requests for help with the current exercise. The learner reported being unable to finish. Only two of four planned goals opened. The records ended without a spoken conclusion or a confirmed move to review.

C51 used GPT Live 1.2 and the same 220-word fixed instructions as C21 and C50, verified from the voice request. The app still had graph capabilities. The failure shows why changing the wording alone would leave an important problem unresolved.

## What happened

| Time | Conversation | What the app did |
|---|---|---|
| 00:04–00:32 | The learner correctly ruled out a finite derivative when the difference quotient grows without bound. | Saved one answer with a recognition and a partial note, then opened the second exercise. |
| 00:35–01:25 | The learner reread the water question, chose midnight as zero and gave d′(12) = 0.4. The answer also mixed the value at noon with a formula involving t. | Logged the written prompt and a separate display confirmation failure within milliseconds. Live acknowledged a revision to the written prompt. That receipt was for text. |
| 01:25–01:42 | Tutor supplied the corrected local formula and announced “Let’s look at Tangent lines on the board.” | The background review had flagged a conflict in the value/rate answer. The server held the move for verification. The phone withdrew the earlier invitation to switch. |
| 01:42–02:36 | Tutor added “One small check” about the origin of time, supplied both conventions, then asked which the learner meant. The learner explained midnight and hours after noon. | The longer transcript replaced the earlier announcement. The app now had a pending topic change. Both clarifications were saved but excluded from assessment. |
| 02:57–03:10 | Tutor repeated the exact prepared announcement. The learner asked “Can you show me”. | The move remained unconfirmed. The learner’s request was saved as a request for support. |
| 03:10–03:56 | Tutor described a depth graph. The learner said “That makes no sense. Can you visualize it”. No further Tutor speech was captured. | The phone discarded four later calls from Live because a visual request already had priority. No graph appeared in the event stream. No illustration call appears in the AI ledger. Voice stopped about 14 seconds after the last learner words. |

**Two different graphs were in play.** The next prepared board asked for the height of y = x² at x = 3, with the tangent through (2, 4) and (3, 8). The later spoken explanation was about a tangent through (12, 3) with slope 0.4. The learner’s first request did not specify which was intended. Showing the prepared parabola as the water example would have been misleading.

## Where the app lost the conversation

1. **The check arrived as the transition was announced.** The [server consults published assessment when processing a move](../../packages/backend/src/tutor-live-history.ts) (L425–471). R124 version 6 carried a verification check on answer 5. Versions 7 and 8 extended the same spoken turn with a question. The [check excludes turns containing questions](../../packages/backend/src/tutor-live-history.ts) (L429–438). The stored revision no longer carried the check. It retained an [unconfirmed move](../../packages/backend/src/tutor-guided-handoff.ts) (L245–307) at version 8 with automatic recovery disabled and no confirmed delivery.
2. **The pause is a likely contributor.** The [eligibility check](../../packages/backend/src/tutor-guided-handoff.ts) (L514–548) looks back over consecutive learner fragments. “Wait, hold on” in version 4 matches the [pause rule](../../packages/backend/src/tutor-guided-handoff.ts) (L373–393) even though version 5 finished the answer. Later replies were already on hold. The [recovery path](../../packages/backend/src/tutor-guided-handoff.ts) (L480–492) requires the earlier move to be eligible. The saved state establishes the outcome. The code explains how it can happen without logging the precise rejected condition.
3. **An unresolved switch also prevented help.** The [server](../../packages/backend/src/tutor-live-history.ts) (L625–635) excludes visual requests during an unconfirmed change. The [phone](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1448–1466) requires that change to be cleared before acting on a visual. It [skips normal visual handling while waiting](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1792–1808) and [suppresses repeat requests](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1442–1449). A request can therefore suppress another response while no usable visual is being delivered.

## What this says about teaching

The correct rate was the learner’s. Tutor supplied the time shift before giving the learner a chance to find it. One useful question was *“If noon is t = 12, what depth does 3 + 0.4t give at noon?”* The result is 7.8 m, while the given depth is 3 m. That reveals why the local approximation uses 3 + 0.4(t − 12). A visual could show the known point and tangent. The givens do not determine the rest of the depth curve. “Just touches” is also an unreliable description of tangency because a tangent can cross its curve.

The [C21 policy](../../packages/backend/src/tutor-live-c21.ts#L24-L30) covers board changes, and its [exercise plan](../../packages/backend/src/tutor-live-c21-brief.ts) (L118–125) can require waiting for a display. It lacks C31’s more explicit directions for initiating visuals. C31 successfully combined those directions with asking the learner why the tangent and curve have different heights. C31 also had a late transition failure. C44 lost a graph during an unconfirmed switch under the longer C30 adaptation. These cases do not isolate an effect of prompt length.

**Keep the teaching prompt stable while fixing the switch.** A follow-up about the current problem should cancel an uncommitted move. After the learner finishes, allow a fresh decision to move on. Keep learner requests for help available on the current exercise. Require a display receipt before discussing a new board, and release the turn with a useful fallback if the display fails. Preserve uncertainty about assessment independently of whether Tutor can help.

The workbook identifies this as C51 · L45 · R123–R124. The review used 560 diagnostic events, 22 saved turns including revisions, four background reviews, the stored pending change and the source matching Pi release `20261222T120237Z-68c1bfef86d1`. The current review highlights the first answer and leaves the water task unassessed. An ended record does not establish a completed lesson.
