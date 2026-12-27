# Which Tutor instructions are worth bringing back?

22 December 2026 · [Experience goals](../Tutor-Experience.md) · [Earlier decisions](Tutor-Iteration-History-2026-12-21.md) · [First comparison](Tutor-Voice-C43-vs-C42-and-C31-2026-12-22.md)

**Use C30 as the starting point for the next voice teacher. Keep today’s app, tools, assessment and Baseline.** C30 challenged a proposed exception, credited the correct calculation and left the learner to make a prediction. C31 then showed how much a question about the learner’s own construction could reveal. These are the two behaviors most worth recovering.

The comment about the software becoming the main limitation came in **turn 73 of [Evaluate progressive tutor mode](codex://threads/01a28f20-4c88-77b0-a27c-b4bb9f9b9bef)**, after **C30 on 21 December at 12:20 CET**. The recommendation was to prioritize the shared workspace. The same review identified a failed graph request, a useful graph filtered out as a repeat and roughly 3½ minutes of discussion with no assessment. The generic fallback exercise had lost the criteria needed for review. Restoring that entire version would bring back those failures.

## What changed and what followed

“Direct” means the output closely reproduced an instruction that changed. “Strong association” means a specific change preceded a relevant response and we have a comparison or repeated observations. “Suggestive” means that other explanations remain substantial. These judgments apply to the observed behavior. None establishes a lasting learning gain.

| Change | Evidence | What I would carry forward |
|---|---|---|
| **C06 → C07. Let Live teach ordinary turns directly.** | The early version delegated substantive replies. C06 lost an answer. From C07, Live could answer a clarification or give a hint while assessment ran separately. C07 still needed steering. | **Architecture.** Keep direct conversation. A lighter sentence by itself could not have removed the wait for another system. |
| **C12–C13 → C14. Stop saying the transition label.** | The old instruction explicitly required “Next in this topic.” That exact label appears in C12 and C13. The replacement told Tutor to speak the exercise directly. C14 moved through seven goals without the label. | **Direct.** Keep internal planning language out of the conversation. Smooth movement alone says little about depth. |
| **C16 → C17. Leave the learner a turn after explanation.** | C16 answered its own sketchpad question. C17 said to wait for a contribution and let the learner use a just-taught idea in a changed situation. The learner used the attention example with arithmetic and noise. The example still contained a strong clue. | **Suggestive.** Explain unfamiliar material promptly, then leave a decision the learner can make. Avoid forcing an initial guess. |
| **C21 → C25. Strengthen the instruction to skip checks.** | C21 said “Probe one missing link before supplying it.” The later wording said “Skip checks they already answered, even in another example.” C25 avoided some repetition but accepted a definition of executive control where C21 had asked what distinguishes control from storage. C21 also received a contribution cue. | **Suggestive trade-off.** Skip the same reasoning. A correct label can leave a different inference open. |
| **C24–C40 → C41–C43. Remove the prescribed greeting.** | All **15 fresh starts** from C24 through C40 began the Tutor transcript with “Hey, today…” under the explicit opening. Excludes C27 and C34, which were reconnects. All three newer starts began “Let’s assess a derivative…” under the general request for a brief purpose. | **Direct for wording.** Restore the welcome and the learning purpose on fresh starts. Preserve resume behavior. C29 and C30 had complete opening transcripts despite reports of clipped audio. |
| **C25 → C26. Vary a clue in the learner’s example.** | C25 accepted several terms together. In C26 the app sent an example cue at 00:42 and received an acknowledgment at 00:43. At 01:01 Tutor put “pitch” into a singer’s sentence and asked what selected the meaning. The learner identified the clue. C21 had already done this with a coach. | **Strong association for the combination.** The move can happen spontaneously. Preserve the learner’s example and change one detail that distinguishes two readings. |
| **C29 → C30. Test an uncertain rule.** | Near-identical speculation about exponentials got agreement and a change of topic in C29. C30 asked what adding one would do. Both the standing wording and a timely phone cue changed. | **Strongest comparison for reasoning.** Keep the sound part, test the possible exception and let the student predict. |
| **C29 → C31–C33. Invite the method before computing.** | After the recorded construction-feedback event, the next feedback asked how the learner decided in **0 of 3** C29 graph cases and **6 of 6** in C31–C33. Both standing and event-specific guidance changed. | **Repeated association.** Recover the invitation when a correct action leaves a real distinction open. C31’s deeper “why” questions were a further teaching choice. |
| **C35–C37. Give the teacher usable evidence of work.** | C35 used the actual direction of a sketch. C36 asked why the oxygen count worked. C37 asked about a nitrogen pair, distinguished reactants from products and waited through edits. Measurements, controls and interaction guidance changed together. | **Tool-dependent.** Preserve exact edits, visual access, quiet time and the ability to revise. The prompt alone did not supply the evidence. |
| **C39 → C40. Repair one step, then return the work.** | C39’s explanation ran through much of the expansion. C40 isolated the cross terms and the learner reached 4 + h and then 4. A separate incorrect claim about continuity survived. | **Suggestive.** Useful when help is needed. A good exchange can still contain a subject error. |
| **C41–C42 → C43. Replace 115 teaching words with 45.** | C42 and C43 had the same four objectives. Both accepted a height and moved on. C43 changed graphs smoothly but missed two opportunities for explanation on the same pair of graphs as C31. C42 had a harder nonzero contact height. | **Inconclusive.** Shortening alone did not recover depth. Keep Baseline available. |

## Three exchanges that matter for a rollback

### 1. C30 tested a conjecture the learner introduced

The fixed policy changed from a general request to explore why a result holds to **“Test a doubtful rule or exception with one prediction or counterexample.”** The phone also gained this separate cue in turn 72 of the earlier thread.

> Check the scope of the whole claim before agreeing. If a broad rule or proposed exception is uncertain, keep only the sound part and ask for one prediction or counterexample that tests the condition. Hold the transition until resolved. If justified or withdrawn, move on.

| Elapsed | Evidence |
|---|---|
| C29 03:04–03:14 | The learner suggested exponentials might be exceptional. The app offered the next task. Tutor mentioned that eˣ equals its derivative and proceeded to the tank problem. |
| C30 04:03–04:26 | The learner proposed the exception again. The phone sent the generalization cue at 04:18.06. Live acknowledged guidance at 04:18.65. The reply began at 04:26.24. |
| C30 04:26–05:14 | Tutor asked about eˣ + 1. The learner first predicted a shift in the derivative, then invoked the derivative of a constant and corrected the prediction. The last statement about dependence was still ambiguous. |

The acknowledgment came about **7.6 seconds before the reply**. There was no background assessment of that exercise. This rules out a newly completed assessment of that answer as the source of the question. It leaves the standing instruction, the live cue, the student’s formulation and Live’s own judgment as plausible contributors.

[Today’s app](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L139) still has a generalization cue. [When it is sent](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1075) and how it relates to the next task matter. No such early cue was logged for C43’s tentative claim that height and slope were unrelated. A sensible comparison would change the availability of the existing cue before adding another rule to the base prompt.

### 2. C31 gave the calculation back to the learner

In C29 the phone asked Tutor to check the geometry and acknowledge the movement. Tutor described the rise and run on both tangent tasks. The change prepared for C30 included **“Let them justify a construction before you compute.”** C30’s opening graph was fixed. The next clear opportunities came in C31. The C31 standing instruction said **“Ask for their method before computing.”** The phone’s separate message after a verified construction read as follows.

> The requested construction is in place. If still waiting for it and both are quiet, let the learner justify it. Ask only the planned follow-up or one question about their method. Do not calculate aloud or give the reasoning first. If already justified, continue as planned. Never repeat, interrupt or claim a grade.

The six graph cues were at **00:21 and 01:17 in C31**, **02:30, 03:50 and 08:18 in C32**, and **05:24 in C33**. Each was followed by a method question. The three C29 comparisons were at **00:34, 01:23 and 02:37**. These are cue times, not proof of what the model attended to.

In C31 the learner explained the placement and volunteered the equation. Tutor then asked why the tangent was at −4 while the curve was at −5. On the opposite curvature, the learner explained the reversal. C43 used those same two examples and asked for an equation and a height. The learner’s recorded turns on that pair totaled 57.6 seconds in C31 and 5.0 seconds in C43.

Both C31 and C43 made a next task available. C31 still pursued the explanation. That weakens the earlier hypothesis that the offer alone caused the rush. C31 had already worked through another construction and logged 12 cumulative progress updates and five targeted follow-up sends across the full lesson. The newer calls lacked the earlier construction-feedback event. The current [construction path](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L888) can supply a prepared question or continue when reasoning is deemed complete. A missing event cannot establish which condition applied.

### 3. C21 knew when a short answer left something open

In C21 the learner described attention and coordination. Tutor asked what observation would separate directing attention from simply retaining something. The learner supplied music and card-game examples. In C25 a similar answer got “That covers it.” C25’s shorter treatment could also reflect prior experience. C21 repeated some checks unnecessarily. This is why I would recover **the distinction between producing an answer and explaining it**, while leaving clearly established work alone.

A related correction to the [C43 follow-up suggestion](Tutor-Voice-C43-vs-C42-and-C31-2026-12-22.md) matters for this learner. **The cubic crossing example was already used in C30.** It remains a useful illustration, but it would be a repeat. A later check of transfer needs a different example.

## What to recover

The useful historical unit is the middle of C30’s voice instructions. These **86 words** are the original three lines, preserved here as evidence.

> One question or action at a time. Listen through pauses and unfinished sentences. Yield to corrections. Try recall once. Teach unfamiliar ideas briefly, then ask for application. Build on earlier answers. Ask before a separate detour.
>
> Check every claim before agreeing. Test a doubtful rule or exception with one prediction or counterexample. Credit only what they supplied. Skip resolved checks.
>
> Stay with the visible case. Give necessary values, omit interface details. Let them justify a construction before you compute. Accept equivalent forms. Check signs and units.

### Proposed voice teaching text

This 95-word adaptation is available as [C30 in the version picker](../Tutor-Instructions.md#comparing-the-voice-versions). It replaces only the selectable teaching paragraph, leaving current preferences, operational instructions and the lesson context in place. The archived wording above remains available for an exact comparison.

> Lead in the learner’s language. One question or action at a time. Listen through pauses and unfinished sentences. Yield to corrections. Build on earlier answers.
>
> Explain unfamiliar ideas or give requested help directly. Leave them a step they can do.
>
> Check each claim before agreeing. Test a doubtful rule or exception with one prediction or counterexample. Credit only what they supplied. Skip resolved checks.
>
> Stay with the visible case. If their method is unclear, let them justify a construction before you compute. Accept equivalent forms.
>
> Respect redirects, skips and stops. Ask before a separate detour.

### My recommendation for the next comparison

1. Keep the existing selectable Baseline intact. Preserve Experimental as it is. Compare Baseline with the C30 adaptation. Keep today’s model, controls, board confirmation, privacy, source authority, assessment and explicit stop behavior. A software rollback would change many of those at once.
2. Keep the learner’s ability to ask for a direct explanation. I would omit “Try recall once” as a blanket requirement, based on the learner’s feedback after C17. Preserve explicit redirects and skips. Document these differences from the historical text. Keep the greeting identical between versions during a teaching comparison. Restoring a friendly preview can be a separate product decision.
3. Compare a doubtful claim, a correct action with ambiguous reasoning and an answer that already contains the reason. A better teacher tests the first, invites the missing step on the second and moves on with the third. Include a non-mathematical case. Record who made the consequential decision and whether the learner could use it later.
4. If the restored wording still moves on too early, keep the teacher fixed and compare one timely cue separately. Start with the existing construction or generalization cue. Do not reinstate all cumulative updates. C31 did well on the graphs but later demanded a reason already given and ended with a failed transition.

## How to recover the exact text

| Call | Fixed Live instruction words | Initial bytes, including input | Source release on the Pi |
|---|---:|---:|---|
| C21 | 220 | 2,010 | `20261220T201831Z-5d49dff5ea02` |
| C29 | 336 | 3,143 | `20261221T102843Z-ae2895d095d4` |
| C30 | 229 | 2,313 | `20261221T111231Z-c0f4675ca580` |
| C31 | 254 | 2,239 | `20261221T124533Z-ecc47a352873` |
| C40 | 399 | 3,221 | `20261221T185749Z-9f288ce50f9c` |
| C41 | 313 | 2,683 | `20261221T221652Z-e8d2b22ab18d` |
| C42 Baseline | 313 | 2,683 | `20261221T235310Z-1b92e9f5fb89` |
| C43 Experimental | 243 | 2,203 | `20261221T235310Z-1b92e9f5fb89` |

The local trial workbook’s **Prompt history** tab maps each call to the first use of its wording. **Live wording** preserves the original lines. C30 occupies rows 246–253, C31 rows 254–262. The **Guide** distinguishes recorded actions, submitted wording and judgments of quality.

I matched all 43 request times to the 37 lessons and 104 objective records. I reconstructed each fixed instruction string from archived source and recorded settings and checked it against the complete policy checksum saved at [voice admission](../../packages/backend/src/ai.ts) (L209). All 43 matched, representing 35 distinct strings. Releases are identified by time. Several releases can have identical wording. The checksum covers the fixed voice instructions only. The separate opening, lesson context, device cues and source material require their own evidence.

The review also reconciled 22,929 diagnostic events across 100 captured objective records. C01 failed, C05 lacks a saved exchange, C02 and C04 have history only, and C08 and C23 stopped during the opening. The six reconnects belong to their original lessons. The earlier thread’s implementation changes and the event order help identify the phone’s contributions. A logged message does not establish a causal effect, exact playback or later independent learning.
