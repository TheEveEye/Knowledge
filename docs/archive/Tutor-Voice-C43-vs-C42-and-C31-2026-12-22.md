# C43 · The same graphs, fewer chances to explain

22 December 2026 · Calculus → Meaning and graphs · [Experience goals](../Tutor-Experience.md) · [C42](Tutor-Voice-C42-Baseline-2026-12-22.md) · [C31](Tutor-Teaching-Patterns-2026-12-21.md#c31--ask-what-a-correct-action-actually-proves)

**C31 came closest to the teaching we want. Of the two selectable versions, C42 Baseline came slightly closer than C43 Experimental in this pair.** C42 gave the learner more responsibility for comparing the graphs and explaining the last answer. C43 handled the transitions more smoothly. Both newer calls reached review reliably. Neither showed the learner resolving a previous difficulty independently on a changed case.

Before seeing the diagnostics, the learner described C43 as rushed, missed the earlier question about why the curve and tangent differ and suspected an entire topic was missing. The most useful comparison is unusually direct. **C31 and C43 used the same two consecutive tangent examples.**

## What changed on those two graphs

| Example | C31, earlier Tutor | C43, Experimental |
|---|---|---|
| y = −x² + 4, tangent at (2, 0) | **01:10–02:35** The learner placed B at (3, −4). Tutor asked how they used the negative slope. The learner explained the move and volunteered the equation. Tutor then asked why B was at −4 when the curve was at −5. The learner explained how the slope keeps changing and why the curve bends below the tangent. | **00:58–01:27** The learner placed B at the same point. Tutor asked for the equation. The learner correctly gave y = −4(x − 2). Tutor expanded it to y = −4x + 8 and announced the next graph. Neither person discussed the curve’s height at B’s input. |
| y = x², tangent at (2, 4) through (1, 0) | **02:35–03:27** The learner gave both heights. Tutor asked why the tangent point need not lie on the curve. The learner explained how upward curvature reverses the earlier comparison. | **01:27–01:51** The learner answered “One.” Tutor supplied the contrast with tangent height zero and moved on. The learner never had to decide why the order reversed. |

The student had already found the correct number. A follow-up could have revealed whether they understood what tangency guarantees at the contact point and what can change away from it. That is a different decision from calculating a height.

Because the learner had explained both examples in C31, an even better move would have been to change the question. The course already includes **Recognize that a tangent can cross a curve** under Tangent lines.

> On one curve your tangent was above it, on the other it was below. Could a tangent ever cross the curve right where it touches?

Let the learner predict first. A concrete illustration is y = x³ with its tangent y = 0 on either side of the origin.

**Follow-up from the [prompt history](Tutor-Prompt-Evidence-2026-12-22.md).** The learner already explained that exact example in C30 at 01:19–01:34. Reusing it would check recall. To see whether the idea carries over, invite the learner to construct two curves with the same tangent at a point, one crossing it there and one staying on one side.

| Time on the tangent examples | C31, matched pair | C42, analogous pair | C43, matched pair |
|---|---:|---:|---:|
| From the first of these graphs to the next objective | 2:17 | 1:17 | 0:53 |
| Learner spoken contributions | 4 | 3 | 2 |
| Combined duration of those contributions | 57.6 s | 6.4 s | 5.0 s |

C31 had an additional construction before this pair. Its two matched examples ran from 69.810 to 207.250 seconds. C42 ran from 62.955 to 140.121 and C43 from 58.187 to 111.116. Each interval starts at a device presentation. Learner durations sum the saved utterance boundaries, including pauses inside a turn. They exclude board edits and time spent thinking before speaking. What matters is how the learner used that time. In C31 the two explanations of the height difference alone took 38.4 seconds.

**Why C42 gets a narrow edge.** C42 asked the learner to compare secants and later to infer the behavior of f from a graph of f′. The learner explained both signs on that final task. Its tangent check was weak. Tutor gave the sign away, announced a move and then returned to the old graph. C43 avoided that reversal, but the contact height was zero. Both y + 0 and y − 0 work. The correct equation does not establish that the sign difficulty from C41 and C42 is settled. C42 also accepted a curve height of 9 without asking why it differed from the tangent height of 8.

## What was missing from the topic

The five concepts in this folder own ten teaching objectives in the course catalog. The [guided planner](../../packages/backend/src/tutor-topic-guide.ts) (L215) can add up to three objectives after the opening one. The two recent calls planned the same four objectives in the same order, with the same objective versions. Both reached all four. That still left a gap in the lesson.

| Course concept | C42 Baseline | C43 Experimental |
|---|---|---|
| Average rate of change | No separate objective. Moving B on a secant at least put the average rate on screen. | No separate objective. The learner never formed an average rate or connected a secant to the limiting slope. |
| Differentiability and continuity | Correctly rejected a finite derivative for an unbounded quotient. | The same short answer was sufficient. Neither recent call asked whether the function could still be continuous, a question that mattered in C31. |
| Derivative at a point | Asked how the slopes compared from either side. Tutor supplied the two-sided agreement. | Supplied the simplified quotient 7 − 3h. The learner said “seven.” Tutor explained what happens to the remaining term. A display confirmation was missing, but the full question and answer are in the transcript. |
| Tangent lines | Tested a nonzero contact height. Tutor corrected the sign. | A correct construction and equation, then a height calculation. Both examples were familiar from C31. |
| Reading a derivative graph | Showed f′. The learner explained increasing and decreasing behavior using 1 and −2. | Announced “Reading a derivative graph” and showed f(x) = x² − 4 with its tangent. This addressed height versus slope. The learner never read or placed a point on f′. |

A topic session can legitimately sample material. The larger loss was the connection between the activities. The learner could finish C43 without explaining how a secant slope becomes a tangent slope and how that slope becomes the height of the derivative graph.

## The most useful opening for a follow-up

At **02:12–02:27** the learner wondered whether function value and derivative were “not linked in any way,” then narrowed the claim to their signs. Tutor appropriately agreed only about the signs. It explained that the height was −3, calculated the slope as +2, supplied the vertical-shift argument and signed off.

The value at one point alone does not determine the slope. The derivative depends on how the function changes nearby. The learner’s question gave Tutor a chance to find out which distinction they meant.

> The curve is also at height −3 when x is −1. Is it rising or falling there?

After the learner compares the two slopes, return to A.

> What point would you put on the derivative graph at x = 1?

The learner could now supply (1, 2) and explain why (1, −3) belongs on the original graph. This would connect the announced topic with the student’s own idea using the existing curve.

## How well did Tutor listen and record the lesson?

- **Opening and pace.** Both recent calls opened with “Let’s assess a derivative at an interior point using one-sided limits.” C31 gave a friendly preview. C43 took 7.97 s from tap to first incoming audio energy, compared with 5.40 s in C42 and 4.94 s in C31. On the identical opening question, the first substantive reply took 2.37 s in C43 and 3.25 s in C42. These are different measures. A slow start can coexist with rushed teaching.
- **Evidence of help.** The app credited the tangent equation as independent. It marked “seven” and “one” as assisted. Both numbers were already in the questions, once as a coefficient and once as an input. The [assessment code](../../packages/backend/src/tutor-live-assessment.ts) (L287) treats a repeated value as a possible clue. The transcript shows no separate hint giving either answer. The numbers alone also do not show how the learner reasoned.
- **Last answer.** The learner’s final “right” and the beginning of Tutor’s reply occupy the same 0.2-second transcript interval. The app retained the answer and left the fourth goal unassessed. No failure was recorded. The later closing sentence was clear enough for the app to open review once. The suggested practice asked for another curve height, leaving the learner’s actual question unresolved.
- **Reliability.** C31’s last spoken switch failed to register. Seven learner messages were held out of assessment and the next question was promised twice without appearing. Its best teaching and its weakest handoffs are separate lessons.

## What this pair tells us about the experiment

C43 used the 45-word [Experimental teaching paragraph](../Tutor-Instructions.md#comparing-the-voice-versions). C42 used the 115-word Baseline paragraph. Initial instructions **and input** fell from 2,683 to 2,203 bytes. Both calls used GPT Live 1.2 with Adaptive practice, Direct feedback, Go a little further, unrestricted sources and automatic board video. The full calls lasted 8:23.5 in C31, 2:59.6 in C42 and 2:43.9 in C43.

The two recent calls each logged four releases of the next task and no targeted follow-up or cumulative progress sends. C31 logged five targeted follow-up sends and twelve cumulative progress sends. It also made the next task available during **both** matched exchanges and still asked why. Those differences suggest questions about what help Live receives, but they cannot identify the cause. C31 began on tangents with an earlier implementation. C43 followed C42, and the exercises differed in difficulty.

**Keep Baseline as the default and preserve both versions for another subject.** The [comparison plan](Tutor-Lessons-Learned.md#what-to-do-next) calls for repeated evidence across subjects. For the next pair, reverse the order and try Experimental first on a less familiar topic. If both again move on at the same point, hold the teacher fixed and compare two exercise designs. One asks for the answer. The other gives the learner a reason to compare, predict or defend it on the work already visible. Avoid adding a compulsory “why” after every correct response.

**Evidence.** C43 was one connection on 22 December 2026 from 01:12:59 to 01:15:43 CET, lesson L37, records R101–R104. The connection and all four records identify Experimental. The review matched 110 batches, 459 events, 25 saved turns, five completed background reviews, the lesson outline, the course catalog and the grouped review. It compared C42 and C31 using their respective 505 and 1,362 events and the saved work. Timings refer to transcript or device events. There is no recording of speaker playback or video.
