# What we learned building Tutor

[Decision record](README.md#tutor-decisions) · 21 December 2026 · [Iteration history, T1–T99](Tutor-Iteration-History-2026-12-21.md) · [Experience brief](../Tutor-Experience.md) · [Call evidence](Tutor-Voice-Review-2026-12-21.md#evidence-by-call) · [What to do next](#what-to-do-next)

**The strongest Tutor moments had a recognizable pattern. The student said or made something that changed the teacher’s next move, and that move gave the student a better idea to work with.** The teacher could lead without controlling every step. The learner could be wrong, get help and still own the important discovery.

Preserve that relationship. Freeze the current teaching approach for comparison, repair the two concrete record and ending problems exposed by C41, then compare one simpler way of briefing the speaking teacher. Hold the rest of the lesson steady.

This is a development decision record. Keep it out of the model’s instructions. The [history](Tutor-Iteration-History-2026-12-21.md) follows the original conversation through C40 and separates the subsequent audit and C41. Together the reviews cover **41 voice connection attempts across 35 lesson starts** through 21 December 2026. Some calls contain little usable evidence.

## What was worth the iteration

The most convincing improvement came from giving one model responsibility for the conversation. In [C06](Tutor-Experience-Review-2026-12-20.md) Live acknowledged an answer the lesson engine had lost. In C11 the first four replies began within an estimated second while assessments continued in the background. The learner explicitly liked the conversational speed. The new design also exposed an obligation. **The teacher, the screen and the record have to stay on the same question even when they run at different speeds.**

The most convincing teaching improvement was more personal. The learner could bring an idea to the lesson, see it taken seriously, and find out something they had missed. Here are five exchanges worth remembering alongside the mistake each could tempt us to make.

| Reference | What made it work | Where copying it would go wrong |
|---|---|---|
| **C21 · Working memory** | A coach changed the meaning of the learner’s “pitch.” Their card game later distinguished storing a location from choosing where to attend. The recap connected the ideas. | Reusing an example just to ask for the same explanation became tedious. C25 cut repetition but lost the chance to distinguish executive control from storage. |
| **C30 · Calculus** | The learner suggested exponentials might be special. Adding one let them investigate their own conjecture. Later they invented a harder example. | A mandatory counterexample after every correct answer would waste time. The conjecture made this one worth pursuing. |
| **C31 · Calculus** | Asking why the tangent was at −4 when the curve was at −5 depended on the point the learner had actually placed. They explained the difference and reversed the comparison on another curve. | Asking why again after the learner explained a constant shift made them repeat themselves. |
| **C35 · Calculus** | Tutor isolated the direction of a sketch. The student interrupted, erased and redrew. When the learner felt discouraged, Tutor pointed to the specific repair they had made. | Crediting the entire sketch as independent would erase Tutor’s sign cue. Routine praise would miss what the student did right. |
| **C37 · Chemistry** | The pair of nitrogen atoms made sense as a picture of the starting molecules. Clarifying the requested state and waiting let the student rebuild the products. | A fixed silence timeout could interrupt the work. A check of bond topology could demand more than composition required, as C38 illustrated. |

Two useful questions for a reviewer are **“What did the student contribute that changed the next turn?”** and **“What did the student then get to figure out?”** A direct answer to a request for help or an appropriate ending can be excellent even when there is no further question.

The [five close readings](Tutor-Teaching-Patterns-2026-12-21.md) also reveal a selection bias. The learner volunteered an example, conjecture, equation, sketch or construction in each one. An excellent teacher also needs a worthwhile starting point for the student who says only “I don’t know.” That is a reason to invest in the material available to Tutor.

## Where our method went wrong

We often observed one session, proposed a list of fixes and changed teaching, preparation, UI, assessment and timing together. Twelve requests to implement an entire numbered list accounted for **84 requested improvements** in the [original chat](codex://threads/01a28f20-4c88-77b0-a27c-b4bb9f9b9bef). The lists at T33, T35, T44, T46, T49 and T52 contained 35 items, and T69, T72, T74, T80, T90 and T96 contained 49. They overlap and include engineering work. The count describes how much we bundled. It cannot measure prompt growth.

That approach delivered important capabilities quickly. It made individual teaching changes very hard to evaluate. We also repeatedly promoted a useful response to one situation into a general expectation.

| Original problem | What experience taught us to distinguish |
|---|---|
| Tutor gave answers away. | C17’s unfamiliar terms called for an explanation. In C39 the learner had already found the cancellation and deserved the chance to simplify. Identify the point where help should end. |
| Tutor kept going over the same ground. | Another rehearsal example can repeat the same decision. Asking which observation separates attention from storage changes it. Look at what the learner must infer. |
| Tutor did not lead. | C10’s movement within Sleep was welcome. In C32 a successful switch abandoned a request for help. Purpose and consent decide whether a change is appropriate. |
| Tutor was too slow. | C37 contained productive quiet. C31 left the learner waiting with no task. Measure the wait for something useful when a response is due. |
| Tutor missed the learner’s work. | C28 lost real reasoning. In C33 Live attributed a sign-change argument the learner had never given. The assessor was more cautious. C41’s review retained credit for an answer the learner withdrew. Preserve evidence in both directions. |
| Tutor lacked visual tools. | C36 benefited from exact coefficient changes. C39 generated a static formula late. C40 had an editable walkthrough available but it never appeared. A useful representation changes what the learner can see or do at the point of difficulty. |

**Instruction overload is plausible. Its causal effect remains unmeasured.** The [audit](Tutor-Instruction-Audit-2026-12-21.md) found competing instructions. In C26–C27 all nine cumulative assessment updates were sent after Live had already started its reply. The [revision](Tutor-Version-History.md#instruction-size) made much larger cuts to structured teaching than to ordinary voice. [C41](Tutor-Voice-C41-vs-C31-2026-12-21.md) had fewer logged teaching updates and two good handoffs. Tutor still supplied the answer and said goodbye twice. A short policy can coexist with a long lesson context, a weak task, a late correction or an incorrect claim. Turning every exception into a phrase matcher in the app would repeat the same mistake.

## What to preserve across versions

| Responsibility | Preserve | Avoid |
|---|---|---|
| **Speaking teacher** | Lead, listen to the complete thought, use the student’s examples, teach directly when needed, notice a specific success and leave room for the student’s judgment. | A fixed sequence of recall, explanation, application and transfer, or a quota of questions. |
| **Preparation** | Ground the goal and acceptable evidence in the source. Offer a concrete opening, a revealing variation and an alternative representation when useful. Permit several defensible answers. | Assuming an objective title is a good question, or a fully scheduled lesson is the best path. |
| **Application** | Own consent, visible givens, available actions, what changed, outstanding requests, recovery, cancellation and finish. Keep the student’s work across voice, keyboard, detours and reconnects. | Letting a phrase, timer, question mark or number of edits decide the learner’s intent or understanding. |
| **Assessment** | Combine speech and deliberate work for one attempt. Preserve prior help by criterion, self-corrections and uncertainty. Distinguish demonstrated, supported, contradicted and still open. Keep review correctable. | Blocking natural speech, treating every fragment as another attempt, or letting an observation become a permanent verdict. |
| **Longer-term planning** | Use distinct opportunities and the impact of a recurring obstacle to suggest optional practice. Keep Recall, private exploration, practice observations and deliberate assessment distinct. | Treating a difficult session, a declined detour or an untested skill as evidence of poor ability. |

The most important distinction is between **enough to continue**, **what happened on this attempt** and **what the student can now do unaided in a new situation**. They need different evidence. A useful lesson may end after supported success.

## What did the learner become able to do?

There are encouraging sequences. The learner went from needing the given slope repeated in C28 to an unaided opposite-slope equation in C29 and a geometric explanation in C31. The original difficulty could have been finding the given. Another sequence is more sobering. C31 explained a continuous curve with an unbounded quotient. The asymptote idea returned in C35. In C39 the student distinguished the behavior of the graph from that of the slope with the curve visible. Tutor supplied the name.

The [longitudinal review](Tutor-Voice-Review-2026-12-21.md#what-changed-on-a-later-attempt) found no complete sequence from a clear blocker through targeted help to independent use on a changed case and later independent success. C41 adds no such sequence. The trials mostly show how one developing product handled familiar Topic lessons in three subjects. They leave ordinary imports across subjects, a quieter learner, interpretation in English, Problem, Gaps, returning from agreed prerequisite practice, exam constraints and retention largely or wholly open.

## What to do next

### 1. Preserve the baseline and repair two defects shared by any teacher

Keep a recoverable record of the post-audit version, including the actual instructions, app and backend revisions, model choices, material versions and settings. Then give both comparison versions the same two repairs. Neither requires inventing another teaching rule.

- **Reconcile the learner’s final answer.** In C41 the student chose the correct point, slope and horizontal change but ultimately rejected the correct sign. Preserve those first three achievements. Keep the sign open, retain the subsequent help, and use that same judgment for review and next practice. A correction arriving while an earlier review is running must have the same effect as one arriving just after it finishes.
- **Resolve a pending action once.** A student who wants to stop can stop. After a genuine ending, open review once. If a necessary repair interrupts a conclusion, resolve the outstanding issue on the confirmed work or acknowledge that it remains open. Avoid a second goodbye or a promise of an exercise that never appears.

Keep teaching accuracy visible as a separate risk. C40’s incorrect claim about continuity survived a successful learner assessment. Check disputed claims against the actual givens and source when reviewing lessons. A serious error warrants correction even if the session felt excellent. We have no evidence yet that a second model checking every reply would have prevented it.

### 2. Compare one change in the voice teacher

**Does a short statement of purpose give Live more freedom to respond to the learner while preserving accuracy, direct help and the student’s share of the thinking?**

| Version | Only teaching difference |
|---|---|
| A · Current | Keep the post-audit [shared teaching guidance](../../packages/backend/src/tutor-reasoning.ts) as used by [Live](../../packages/backend/src/tutor-live.ts). |
| B · Minimal | For Live alone, replace the pedagogical directions with a short purpose. Help this student become able to do the work independently. Lead from what they say and do. Use judgment about when to challenge, explain and give them room. |

Keep the same boundaries on consent, redirects, privacy, source authority, exact tasks, tool use, safety and stopping. Keep GPT Live 1.2, the assessment model, preferences, preparation, task selection, controls and optional coaching policy fixed. Preserve the opportunity to show a board and the exact protocol needed to change it. Record what each call actually received.

This narrows the earlier suggestion to simplify the teaching philosophy **and** turn off optional coaching together. C41 already had no logged cumulative progress or targeted follow-up sends. Changing two things would leave us guessing which mattered. Compare optional coaching separately if it fires often enough to learn from. Preserve task releases and corrections in either version. Keep the historical examples for human review. Demonstrations in the prompt would be a later, separate question, given the earlier decision to remove embedded subject examples.

### 3. Use a small comparison to make the next decision

I would start with **four pairs of real voice lessons**, then reserve up to four shorter returns for unresolved learning questions.

| Pair | What the pair should reveal |
|---|---|
| Psychology | Can Tutor distinguish unfamiliar vocabulary from a faulty explanation and make good use of an example, even when the learner volunteers very little? |
| Mathematics | Can it preserve a correct construction, isolate one questionable step and let the learner check it? Use points where the sign or offset matters. |
| Chemistry | Can it clarify the intended state, wait during edits and distinguish a valid arrangement from the reasoning behind it? |
| English | Can it engage with competing interpretations and ask for evidence without forcing one reading? Reserve fresh passages untouched during development. |

Use different, comparably difficult cases for the same ability. Match prior familiarity, available help, board, settings and starting goal as closely as possible. Alternate A-first and B-first across pairs. Keep the version hidden from the learner and reviewer where practical. Allow natural conversation and optional stopping. Record prior exposure because the first lesson can teach the second. Keep both versions unchanged through the comparison unless a serious defect requires pausing it.

**Before opening diagnostics**, capture the learner’s own words about what changed, who did the thinking, whether Tutor understood and led, and whether they wanted to continue. Then use the existing trial workbook to examine the consequential exchange. Record what the learner thought at first, what help they received, what they did next and what the saved review got right or wrong. A lack of opportunity stays open. Use the remaining aspects to investigate a problem. Adding up green cells would reward longer sessions and penalize appropriate endings.

Where real help was needed, revisit the ability later using a different case without the earlier clue. For C41, a useful immediate move would have been to ask whether substituting the contact input lands on A. A separate later tangent with a different negative height could reveal whether the learner can now set it up. For an interpretation, a new passage serves the same purpose. Keep that later evidence separate from how enjoyable the conversation was.

### 4. Decide what earns a place in Tutor

- **Prefer the simpler version** if the learner repeatedly feels better understood and does more of the consequential thinking across different subjects, with at least comparable independent work and no material regression in accuracy, agency, attribution or continuity. Treat eight lessons as directional evidence. Check the pattern on fresh material before generalizing.
- **Keep the current version** if simplification makes help evasive, reduces accuracy or leaves the learner managing the lesson. If results are mixed, preserve both and investigate the specific difference. A provider outage, failed display or missing observation limits what the pair can tell us.
- **If both struggle at the same point**, examine the exercise and the information available at that moment. The next investment I would make is better prepared cases that separate plausible explanations, including a changed case the learner can try independently. Compare that change with the speaking guidance held constant. Keep examples in the course material.

For each later change, save the original moment, the competing explanation, what changed, what would count against it and the resulting decision. New evidence can justify removing a behavior or leaving the system alone. The most valuable result would be a student returning to a problem that used to stop them and solving it without us.
