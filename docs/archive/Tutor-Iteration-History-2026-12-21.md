# How Tutor evolved from the first proposal through C40

19–21 December 2026, CET · [Lessons and recommendation](Tutor-Lessons-Learned.md) · [Intended experience](../Tutor-Experience.md) · [Call index](Tutor-Voice-Review-2026-12-21.md#every-call)

The starting question was how to help someone discover a gap they do not know they have. By the end we could hold a conversation across four activities, interpret a drawing and open a grouped review. In that same lesson Tutor taught a false mathematical claim and skipped the central step of another exercise. **Learning to run a lesson and learning to teach it were different problems.**

This is a record of what we tried, why we changed course and what the next trials exposed. It preserves decisions that would be easy to lose by reading only the current implementation.

| Where to start | What changed |
|---|---|
| [T1–T16 · Learning design](#19-december--the-learning-model) | From a sequence of questions to evidence about what a learner can do. |
| [T17–T27 · C01–C05](#1920-december--the-first-prototype) | The first phone calls exposed confusing prompts, unavailable actions and missing records. |
| [T28–T65 · C06–C27](#2021-december--one-conversation-and-a-separate-assessment) | Live took over the conversation. Working memory showed where efficient progression lost intellectual depth. |
| [T66–T99 · C28–C40](#21-december--changing-subject-exposed-different-weaknesses) | Calculus and chemistry exposed task changes, visual failures and incorrect teaching. |
| [Afterword · C41](#afterword) | A later instruction revision simplified parts of the system. The first call still overstated independent work. |

## Reading the record

- **T1–T99** count turns in [Evaluate progressive tutor mode](codex://threads/01a28f20-4c88-77b0-a27c-b4bb9f9b9bef) chronologically, including interrupted requests and continuations. The design discussion at T9 also drew on [Tutor · First session](codex://threads/01a28ff0-d839-7050-971a-90bd55e661df). Turn ranges point to discussions and reports, including sessions run while a turn was still in progress.
- **C01–C40** are the later [call review’s](Tutor-Voice-Review-2026-12-21.md#evidence-by-call) identifiers for 40 connection attempts across 34 lesson starts. Six were reconnects. Some attempts contain only an opening or no usable exchange. A lesson can have many objective records. The review reconciles the calls with the records and supersedes early counts where they differ.
- **Evidence has limits.** A learner’s description tells us how something felt. A transcript approximates the words. Device events help establish what appeared and when. A saved assessment tells us what the system concluded. Each can disagree with the others. Implementation reports describe what changed at the time. A successful build, text exchange or Simulator check alone tells us little about the next voice call.
- The [instruction audit](Tutor-Instruction-Audit-2026-12-21.md) and **C41** came **after** the linked thread. The [afterword](#afterword) keeps them separate. The examples below are historical evidence or design illustrations. They are not additional instructions for Live.

## 19 December · The learning model

### T1–T5 · What is the learner able to do?

We started with a progression from remembering to deeper thinking across psychology, mathematics and English. The first discussion drew on Bloom’s taxonomy and levels of processing. A fixed sequence broke down immediately. Someone can explain an idea and forget its name, execute a procedure they cannot justify, or defend a reading that differs from the teacher’s. Comprehension, explanation, application, analysis, evaluation and creation are useful distinctions. The task determines which matters.

The original learning process stretched across encounters. Explore what the student knows, identify a possible obstacle, distinguish competing explanations, teach the missing part, look for independent use and revisit later. A learner might already have done most of that work before the lesson starts.

Three examples from the design discussion make that concrete. The [experience brief](../Tutor-Experience.md#what-this-sounds-like) develops the flashcard and narrator examples further.

| Example discussed | What a first answer hides | What we learned to look for |
|---|---|---|
| Slope through (0, 0) and (2, 6) | Both dividing the final coordinates and using changes give 3. | Translate both points up four units. The methods now predict 5 and 3. A carefully chosen case can reveal more than another request to explain. |
| Flashcard users score higher | Saying “correlation” or naming motivation leaves the causal account incomplete. | Can the learner explain why motivation could affect both using cards and studying longer? Naming a factor, explaining the two paths and designing a better study are separable achievements. |
| Is the narrator reliable? | A single expected answer would exclude a plausible alternative. | Two students can reach opposite conclusions. Assess the evidence they select, the link to the interpretation and how they address an alternative. |

The smallest useful objective is a capability worth revisiting. Split it when two parts can fail independently and need different teaching. Write essential criteria, acceptable alternatives, insufficient answers and source limits before judging a learner. Investigate smaller prerequisites when something blocks progress. A curriculum graph can contain many relationships that never need to become separate questions.

The proposed preparation process grouped related evidence, generated candidate capabilities, reconciled overlaps and independently checked each requirement for source support, hidden prerequisites and ways to succeed by accident. Preserve progress only where the learning expectation remains equivalent. A recurring difficulty with causal claims in psychology could suggest something worth investigating in biology. It cannot establish a biology weakness without evidence in that context.

We separated the **curriculum** from the **evidence** of attempts, the **current judgment** derived from it, a **possible explanation** for a difficulty and the **plan** for what to try next. A missing part after a fair opportunity differs from an unasked question. A possible misconception needs supporting and contrary evidence. The learner needs a way to challenge or withdraw a mistaken record. Fresh independent attempts, transfer and delayed retention answer progressively different questions. Two distinct unaided cases were proposed as a starting convention for some reusable skills. The trials did not establish a universal threshold or interval.

### T5–T8 · Improving the source before improving the teacher

The [import comparison](Import-Performance-and-Learning-Objectives.md) made the tradeoff measurable. Smaller candidate sets, overlapping work, reusable decisions and resumable batches reduced repeated processing of the library. Learners could inspect checked sections earlier and objective preparation could follow the save separately from Recall.

- The same 260 passages reached full review in **11m 13s versus 23m 00s**. The first accepted batch was slower. One retry kept ten accepted batches. Total measured server work through saving, including diagnostic rechecks, was 14m 35s versus 29m 44s.
- Both drafts covered 36 sampled main ideas. Detail and connections differed. The redesigned draft reversed 21 type or component links. A correct quotation could still support an arrow pointing the wrong way. The direction review corrected those links and withheld eight unsupported relationships. A proposed merge of procedural into implicit memory was rejected manually.
- The final direction check reused the extracted draft. These figures describe one document over several releases. They cannot establish extraction parity or the quality of the resulting Tutor lessons.

**Carry forward** the source, qualifications, relation direction and version of each requirement. A sound objective can survive rejection of a bad exercise. A successful import establishes no student proficiency.

### T9–T16 · What the teacher should feel like

The reference was the learner’s psychology teacher. He could wait through silence, bring a recalled idea into a discussion of a study, challenge the reasoning and put difficulty in perspective using earlier progress and the exam standard. The student wanted directness. Others might need more support. We separated feedback style, challenge, scope and permitted sources. Exam focus can coexist with a hard question or a reminder of a missing foundation. Course claims need course evidence. Source selection was later deprioritized for the prototype at T24.

The [first-session discussion](../Tutor-First-Session.md) supplied two enduring distinctions.

- **Diagnose before reteaching.** A timer reads 32 seconds three times for a 30-second clip. Calling it valid may reflect swapped vocabulary or a belief that consistency guarantees accuracy. Asking whether the reading can be trusted separates those possibilities. A counter that always says 126 with no known true count asks a genuinely different question.
- **Help in place and preserve the return.** A learner differentiating tangent can receive the forgotten quotient rule and still resolve the signs or use the identity independently. Changing to a separate prerequisite exercise warrants agreement. Keep the question, board, unfinished step and previous help. A recurring obstacle that blocks several goals can justify offering a focused session. A refusal or deferment has no academic meaning.

Topic, Problem and Gaps became three starting points for one teacher. The plan was a general-purpose Tutor with speech, text and a small shared set of tools. GPT Live 1.2 was explicitly chosen for all voice connections, including resumes. Recall keeps its own voice path and scheduling. The two can inform each other. A forgotten term may deserve spaced retrieval. Repeated difficulty using it may call for Tutor.

The [knowledge map](../Tutor-Experience.md#how-progress-should-feel) became optional because adaptive teaching can otherwise make every day feel like failure. Show the whole subject on demand, keep unknown areas neutral and distinguish prerequisite, background and actual learner difficulty. Visiting a node, importing a chapter and doing well in Recall cannot by themselves establish understanding. Concrete before-and-after work makes progress credible.

A later classroom product could let teachers supply material, specify the aim, method and acceptable evidence, and review supported conclusions. Private exploration, clear sharing and human academic decisions mattered from the outset. The phone trials concerned individual learning. They did not validate the classroom proposal.

## 19–20 December · The first prototype

### T17–T27 · C01–C05 · The learner should not have to run the system

The first Working memory preparation had one verified objective with three criteria. Launch readiness hid thin coverage. C01 failed to connect. In C02 the learner had linked what they heard to prior knowledge, found the task unclear and asked to move on. The saved reply agreed, then asked for the same explanation. A diagram had already supplied the connections the learner was supposed to make. The saved exchange cannot establish exactly what played.

We started separating conversational recognition, deliberate submission and lasting evidence. A meaningful answer can change the next question without pressing Check. A skip can change the activity without awarding or removing credit. For diagrams, selecting existing links, creating an arrow, reversing it and explaining it are different actions. A visible slope can be read without calculating it. Private practice needs to stay separate from a submitted solution.

C03’s puppy and ball turned the learner’s mental picture into a useful explanation. Acknowledgments then led to repetition and a failed reply. C04’s freezer drew out the intended idea, yet the saved follow-up returned to the easy distinction. C05 had a recorded opening and a reported stall with too little evidence to reconstruct it. We changed several things in parallel.

| Friction | Response and lesson |
|---|---|
| Waiting after a short answer | Removed the artificial wait and matched completed speech to its turn. A shorter request fell from roughly 4,900 to 988 input tokens and still took over four seconds. A validation retry could add more. A prepared text start took 64 ms on the server in one Simulator run. These are different parts of the wait. |
| No useful account of what went wrong | Diagnostics moved from opt-in to on by default for the unreleased prototype, with controls to disable, flag a moment and delete, a seven-day window and no raw recording archive. Keep troubleshooting separate from learning history. Earlier missing traces cannot be recovered by enabling it later. |
| Repeating help after a board change earned independent credit | Text practice exposed that a clue could disappear from the assessment context when the task changed. Preserve who gave which part, in order. Separate development practice from actual learner progress. |
| UI competing with the teacher | The learner repeatedly preferred standard Apple controls, the teal action color, normal grouped backgrounds and semantic text. Keep custom interaction for the work itself. Show verified recommendations compactly, pause motion for search, reveal the selected item and avoid nested scrolling. |
| Choosing a mode unexpectedly started a flow | Problem selection should wait for explicit voice or keyboard launch. Let the student show the problem during the call. Keep both start actions together outside settings, use inline loading, reuse the existing composer and provide one mute control. Remove the distracting rolling transcript. Stopping voice and finishing the lesson are separate actions. |
| A recap that repeated the final reply | Give one review of what the learner did, what help mattered and what remains open. Make the actual conversation available separately. |

Three details mattered for later interpretation. The Sleep import caught duplicate concepts and an unsupported sleepwalking–REM link. The prototype at T26 used a **different case at least 24 hours later** to flag a delayed check. Elapsed time alone changed no judgment. A learner could revisit a copy of a board without changing the saved attempt. Text practice could reveal an attribution error but could never show how the next sentence sounded. A proposed simulated voice mode was set aside.

By T27 we paused feature work. The next comparison checked the whole experience against the [original brief](../Tutor-Experience.md), including the opportunities the system had missed.

## 20–21 December · One conversation and a separate assessment

### T28–T30 · C06–C10 · The architectural turning point

In [C06, Sleep](Tutor-Experience-Review-2026-12-20.md), Live heard the approximate cycle length, group tendency and lifespan pattern. The backend rejected its own proposed reply twice in **25.17 seconds** and the learner’s contribution went missing from ordinary lesson history. Live eventually acknowledged that it had already been answered. A dubious number needed a local clarification. The system effectively reopened the whole question. Earlier Simulator observations on the same account also affected suggestions.

“Sure” to the next topic preceded the next question by **32.67 seconds**, including intervening speech. The eventual switch itself took **84 ms**. Shortening a prompt or optimizing that switch could never recover the missing exchange.

We changed who could decide what happened next.

1. GPT Live 1.2 conducts the conversation. Ordinary replies can proceed while assessment is pending. A hint in a verbal exercise need not call a second teacher.
2. The app and server keep both sides of the exchange, the actual question, board, assistance, timing and uncertainty. Bind a reply like “sure” to the offer still on the table. Preserve a new correction through any delayed result.
3. Background review evaluates the evidence for that attempt. Future planning can use it. A routine finding need not restart speech, change the board or interrupt the student. The faster Decisions API was discussed for narrow judgments. It was never established as a substitute for assessing reasoning.

**The first recovery was real and incomplete.** C07 continued while a review took about 4.8 seconds and accepted a topic change, then stalled again. A shortened topic name and a conclusion intended for a solved Problem interfered with Topic teaching. C08–C09 resumed Stage 2, kept the correct duration and supplied a wave clue, then asked the learner to repeat it. Later credit overlooked the clue. Near-duplicate objectives produced near-duplicate decisions.

The learner’s response at T30 was “You’re the tutor. You’re supposed to guide the session.” Stage 2 became an entry into Sleep and sleep stages. Continue among related goals, group the review and ask before leaving the agreed scope. C10 made a natural leap from recurring Stage 2 to deep sleep. The recorded task stayed behind. **A spoken change and a recorded change require separate evidence.**

### T31–T37 · C11–C14 · Faster and broader could still feel shallow

| Trial | What improved | What forced another change |
|---|---|---|
| C11 | Three automatic moves across four goals. Early response gaps were estimated at 0.18–0.88 seconds while seven reviews ran. Tutor responded to shared notes and accepted a decline. | The learner liked the reply speed and wanted a faster, oriented opening. Explaining that 100 exceeds 80 felt patronizing. Tutor named the clues immediately before asking for them. A language mismatch reached review. |
| C12–C13 | A short introduction gave purpose. A reconnect retained a request to rephrase. The student explained why counting blocks overcounts cycles. | The app looked back 20 seconds for a contribution after 22.6 seconds of feedback. The spoken move failed to register. One goal remained, similar questions recurred, and internal transition language leaked into speech. |
| C14 | Following the actual exchange, planning several related tasks ahead and preserving questions through interruptions helped restore six switches across seven goals. A short “neither” settled a comparison. Tutor preserved correct timing while fixing the wave pattern. | An extension about matched pairs displaced the course question. An objection also contained a valid answer that assessment missed. The last handoff was incomplete. A similar cycle question an hour later showed familiar recall at most. |

The lesson was to vary **what the learner has to decide**. Counting tasks rewarded C14. Counting speed missed the bad question in C11. Counting keywords could miss the answer inside an objection. We moved to another topic before building more Sleep-specific behavior.

### T38–T46 · C15–C17 · Preparation, models and when to explain

C15 produced an excellent two-minute exchange. The learner challenged the “pitch” premise with schemas and priming, then proposed paraphrasing without the ambiguous word. When they asked “Is that it?”, the system had too little prepared material and mishandled the question about ending. Only one of 13 concepts in the wider memory group was ready. An exhausted plan, a demonstrated ability and a student choosing to finish can each occur without the other two.

Tracing the opening changed our interpretation. The singer and groundskeeper example had been written into the backend. The contemporary comparison found prepared activity matches for 4/4, 0/1, 2/7 and 0/1 planned exercises in the four recent lessons. A better preparation model could only affect exercises actually selected.

We moved background assessment from GPT-6 Luna Low to GPT-6.1 Terra Medium, then used Terra Medium for preparation, text and generated activities. Voice stayed on GPT Live 1.2. We also expanded preparation across all 13 concepts, excluded unsupported claims, changed openings and endings and removed subject examples from teaching instructions. Technical UI examples could stay. These simultaneous changes prevent attributing the improvement to the model. The six-answer Recall comparison revisited at T51 found Low faster with the same observed grades. It says little about combining several Tutor turns.

- **C16** felt “much more natural” to the learner. Tutor waited across fragments and kept the correct sound-storage idea. Yet it answered its own question and discussed four goals while only three were tracked. There was no learner contribution for one handoff.
- **C17** felt better again and tracked all four goals. The arithmetic-and-noise example made prioritization concrete. The review criticized giving definitions before asking. At T46 the learner explained that the terms were unfamiliar and the explanation was welcome. Trying recall can be useful when the knowledge is available. Requiring a failed attempt before help would misread this case. What remained open was whether the learner could use the idea with fewer clues.

### T47–T54 · C18–C21 · What made the reference lesson work

C18–C20 were **one** lesson. Backgrounding interrupted it, then a 60-second startup watchdog fired despite working media. Tutor could resume a sentence across connections while the record lost usable evidence. Storage and rehearsal were explained in complementary pieces. A spoken twist on the student’s card game came from Tutor. A request to continue was a control action. These details led to changes in screen-lock behavior, detection of working audio, recovery and the handling of related contributions.

**C21, Working memory, 20 December at 21:22 CET**, is the session the learner singled out at T50 and asked to identify again at T99.

> While it failed to move to Session review at the end, this was really good.

The learner brought back “pitch,” which the product had originally introduced in C15. Tutor let them reconsider their explanation, put the word in a coach’s sentence and refined the distinction between contextual schema use and perceptual set. Later, the student generated music and card-game examples to distinguish directing attention from holding information. Tutor added a spoken clue. The student could now explain how the roles interacted. The closing connected back to the opening about seven minutes later.

Its strengths coexisted with repeated rehearsal questions and a request for a spatial example already given. All 15 review requests completed, yet some original examples and integration were poorly attributed. Earlier overlapping speech invalidated a clean closing sentence. “Session closed” did not close the lesson. We changed how the app recognized a clean ending and explicit close, combined evidence, kept partial work and suppressed redundant checks. The next few calls exposed the cost of treating every further question as repetition.

### T55–T65 · C22–C27 · What we lost by optimizing the obvious problem

- **C22–C24.** An instruction to start with the topic name conflicted with the intended greeting. C23 has opening speech only. C24 had a full opening, a coherent oven-mitt and map discussion, a return to the original inference and automatic review. Both C22 reviews and all four C24 reviews were unresolved. Live and assessment used different provider connections. An allowance issue fit the sequence but the original failure reason was unavailable.
- **C25.** After changing the assessment connection, six requests succeeded and five remained current after a transcript revision. A later card example linked back to a previous goal. The executive answer was still missed after an interruption. The phrase “briefly holds” in an earlier explanation of visual memory appeared to count as help on a different auditory skill. The same words can recur when learners express their own understanding. We added failure visibility and a retry path.
- **T60’s comparison.** C21 and C25 used the same four goals, models and preferences. C25 dropped repeated rehearsal and combined pictures, locations and words effectively. It also accepted a description of executive control with “That covers it.” C21 asked what would distinguish control from simply storing or repeating information. The student generated two examples. The newer instruction to skip answered checks was a plausible influence. Two calls cannot identify the cause. The lost opportunity was a **new distinction**, while the fourth rehearsal question in C21 had added very little.
- **C26–C27, the following morning.** Given much the same initial explanation as C25, Tutor used the learner’s example to ask which meaning a singer suggested and why. A reconnect split the card answer. Later, “Yeah, true” split a question and the resulting uncertainty excluded about 34 seconds of the student explaining how they grouped digits into familiar dates. An explicit spoken close worked. The subsequent work focused on preserving contributions through brief acknowledgments, rejoining an interrupted answer and separating review navigation from uncertainty.

**Timing changed what guidance could accomplish.** T62 found that all nine cumulative assessment updates were dispatched after Live had begun the next response. Early recognition of a volunteered example, in contrast, reached Live while the student was still speaking. Later evidence could help choose a future opportunity. It could not reliably rescue the first teaching decision.

By T63 the subject examples had gone from teaching instructions, yet all four latest concept openings matched generic templates. Several sessions had the same prepared application. Speech routing also recognized phrases drawn from prior calls. Repetition can enter through preparation, selection, routing and recent history even with a subject-neutral prompt. At T64 we deliberately deferred more teaching changes to see what happened outside working memory.

## 21 December · Changing subject exposed different weaknesses

### T66–T75 · C28–C30 · A graph is part of the question

Calculus was a favorable case. The notes, hierarchy, 24 concepts, 73 facts and 32 connections were authored directly, bypassing ordinary extraction. Knowledge generated objectives and teaching material. Initially every opening was verbal, even for graph skills. Graph activities were added by hand and independently reviewed. There were 54 distinct approved objectives. These trials tell us about teaching prepared material. They leave the quality of an ordinary upload open.

| Trial | What became possible | What broke and what changed |
|---|---|---|
| C28 | Tutor noticed point movements. After a reminder of the given slope, the learner used rise and run and produced two equations. | The curve was absent and a direction to hide unknown slopes also hid a given. Three checks covered early clarifications. Neither equation reached assessment. We added real curves and tangents, locked the givens, constrained the intended edit and separated the construction from its explanation. |
| C29 | The learner corrected “x minus three” to “x minus one,” then independently placed a point and gave the negative-slope equation on a new curve. | The announced tank question used “negative five” where the stored task used −5. The old graph and objective remained active. We changed how spoken quantities were compared and held uncertain attributions. |
| C30 | The tank task registered before the reply. Tutor challenged a proposed exponential exception by adding one to the function. An absolute-value corner challenged the reason given for a missing derivative. The learner invented a jump example. | Avoiding a familiar graph removed the useful representation. A generic fallback had no criteria. About 3½ minutes of discussion received no checks. A graph request in the second clause after a request to repeat was missed. We separated evidence eligibility from board choice and added alternative cases, compound requests and display confirmation. |

C29 and C30 explain why deciding what can vary matters. “Negative five” preserves the number. Using a different coordinate can change the answer. A fresh problem can keep the same representation while changing the decision. Removing a useful graph to manufacture novelty can destroy the task.

### T76–T80 · C31 · Preserve the good four minutes and the failure after them

The learner reported chopped introductions in C29 and C30 despite complete opening text. We removed the automatic greeting reminder. C31 sounded complete to the learner. This weakens the case for routinely sending reminders. It cannot establish that the reminder interrupted playback. The earlier C22 greeting problem was visible in the generated words themselves.

In **C31 at 13:58 CET** the learner placed B, volunteered equations and explained why the tangent was above one curve and below the other. The question about −4 versus −5 was only meaningful because of the point they had placed. Tutor then redundantly asked why a constant shift preserved slope after the reason had already been supplied.

There were two traps in interpreting the success. Switching both the side of the point and the sign of the slope made the same final height of −4 work twice. The learner’s reasoning told us more than the drags. Both contact points had height zero, so neither task required deciding how to subtract a negative height.

Three problems followed.

1. The requested graph took about **5.54 seconds** to appear. Generation took 5.46 seconds and rendering about 28 ms. A fixed point on a known parabola could not show the secant approaching the tangent. We could construct the useful movable representation from verified exercise data.
2. Live requested app assistance 17 times. Response gaps lengthened after the visual. The timing does not explain why. Ordinary discussion should remain possible while requesting or using a visual.
3. At 06:18 a natural introduction to the right question failed a wording comparison. Live and the backend diverged. Seven subsequent learner contributions were saved and held out of assessment. Seven corrective messages did not restore agreement. Recovery looked back four messages after five had passed. Tutor announced a new question without delivering one.

The response was to preserve the identity of the intended task across interruptions, tolerate natural wording while retaining the ordered givens, deduplicate recovery, allow reassessment of eligible held work and construct known graphs directly. The next session showed why reliable delivery alone could still fail the student.

### T81–T86 · C32–C34 · Seeing the work and knowing when to stay

**C32** displayed the secant at the start, captured five moves from both sides and completed six activity changes. Tutor accepted the limiting value 4 in place of the expression `4 + h` for nonzero `h`. The learner then said the material was unfamiliar and requested a visual. Within about 1.4 seconds of that request a different tangent exercise opened. Without shared video, Live had only the stroke count for the sketch. Its conditional advice could not establish what had been drawn.

We added a way to share the board alone with permission, approximate ink coordinates and a hold on advancement during help. **C33–C34** showed the formula, gave the learner time to work through expansion and used the corner graph to compare the two sides. After a system audio interruption Tutor resumed and opened review. This is the **16:07 CET calculus lesson** highlighted at T99. C31 is the separate reference for the quality of the tangent discussion.

The two supporting visuals reached the screen. Yet “go back” took roughly 22 seconds because a graph was regenerated. Its secondary surface lacked the coordinate check. Tutor also attributed a sign-change argument after the student had only named a zero. The background review was more cautious. We added direct restoration, extended analysis to supporting graphs and suspended video after inactivity. Sending a frame establishes neither its interpretation nor who supplied a mathematical reason.

### T87–T91 · C35–C36 · Give the student a way to repair the work

**C35, calculus.** The learner drew a curve turning the wrong way. Tutor used the sign of the derivative to question that direction. The learner interrupted, erased and redrew. When the learner put themselves down, Tutor pointed to the correction they had made. That is the psychology-teacher ideal in a different subject. The location was largely right before the cue. The direction changed after it. The learner also noticed the unknown vertical position before naming the constant with help.

The same lesson showed striking failures. Live substituted the contact input `x = 2` for the intended comparison at `x = 1`. The student correctly answered a much easier question. A requested drawing was lost during overlap. Sharing fell from roughly 90% in the prior lesson to 24% here, with edits still covered, although the activities differed. The unresolved visual state interfered with the ending. A fulfilled, cancelled or failed request needs an explicit outcome.

**C36, chemistry.** We again provided authored notes and a structured graph. Knowledge prepared 35 objectives across 16 concepts. The coefficient board sent six edits without needing video. After the learner balanced `4Al + 3O₂ → 2Al₂O₃`, Tutor pushed beyond familiarity to why six oxygen atoms worked. Later the learner supplied a balanced water equation. Counting each element was useful. The stronger question of why equal total counts can still be wrong remained open.

Tutor spoke during exploration. Drawing bonds on a phone was cumbersome. A requested typeset equation appeared in about 3.5 seconds and a duplicate request was cancelled. A visual could also outlive its teaching purpose and interfere with review here. At T90 the learner challenged the idea of hand-building another subject-specific component. We moved toward AI-authored activities using a bounded vocabulary of movable pieces, groups, links and inputs, alongside graphs, reactions and typeset mathematics. The app could validate the operations and preserve undo and prior work.

### T92–T97 · C37–C39 · When a capability exists but fails to help

| Trial | What happened | Lesson |
|---|---|---|
| C37 · Ammonia | The opening was slow. Tutor noticed the nitrogen pair, asked why it was together and uncovered a reasonable picture of the starting molecules. It clarified the intended products and waited. The learner rebuilt two NH₃ groups and asked for a check. There were 27 edits. | An apparent subject error can be an interpretation of the task. This was a repair of the same model. The intended new question never arrived and review gave no recognition. A prepared builder had worked. Spontaneous generation was still unobserved. |
| C38 · Molecules and ratios | All 12 structured revisions reached Live. The deterministic check accepted the grouping in 118 ms. Three moves and automatic review worked. Live insisted on an extra arrangement the composition task did not require. Overlap hid explanations and a ratio correction. | An exact check is useful only for the declared requirement. A composition decision and bond topology are separable. Specify what a valid answer may vary. Timing uncertainty should attach to the affected fragment. |
| C39 · Difference quotient | A newly generated formula reached the screen roughly 14.9 seconds after the request. About 9.4 seconds passed before generation started. The board was static despite the announced interactivity. Tutor performed much of the expansion and limit. | A display can reduce memory load while also giving away the work. The student identified cancellation. Leave the simplification to them. A question inside thinking aloud can coexist with an answer. Refusing a repeated task announcement protected the record but left no recovery. |

T97 reported proactive graphs, editable stepwise work, earlier visual requests, shared requirements, better joining of evidence and recovery, and guidance on returning the missing step to the student. The Simulator demonstrated that the controls worked. C40 showed which capabilities were actually used.

### T98–T99 · C40 · Smooth completion and a wrong lesson

All four activities appeared, three transitions succeeded, all 12 retained assessments completed and Session Review opened automatically. The moving secant was ready. The progressive algebra workspace never appeared when expansion became difficult. Tutor explained the cross terms. The learner reached `4 + h` and 4, then said that `h` was zero. Tutor agreed before clarifying the limit. The calculation improved while the reasoning still warranted attention.

A much more serious error followed. The learner corrected a confusion between limits of a function and limits of its difference quotient. Tutor ruled out a derivative correctly but said continuity was undecided. The course material was sound. The assessment of the learner did not flag the teaching error.

**Why C30 and C40 need different conclusions.** In C40 the one-sided limits of `[f(a+h) − f(a)] / h` at the same point were finite, 2 and 3. Multiplying by `h` shows that the change in function value tends to zero from both sides. Continuity follows and differentiability fails. In C30 the learner proposed two separate branches with matching slopes and a jump. Branch slopes alone do not describe the difference quotient at the join. The exact premise decides the answer.

The tangent exercise accepted a curve height without asking the student to construct a tangent. By contrast, the final graph discussion connected signs, steepness and a horizontal tangent to the preceding work. A vocabulary filter skipped genuine algebraic transformations. An answer split around “Yes” produced two positive observations for the same criterion. Four full findings represented three distinct criteria.

T98 proposed checking substantive teacher claims, detecting useful visuals independently, combining contributions and investigating latency among other changes. These were **proposals**. T99 identified the remembered lessons. The original conversation ended there.

## Afterword

### What the wider review changed

The [reconciled review](Tutor-Voice-Review-2026-12-21.md#what-tutor-said-and-what-was-saved) found both sides of the conversation in 34 connections. First Tutor text took a median 4.9 seconds in 30 initial connections. The first complete spoken task took 17.3 seconds in the 29 with one. A sampled substantive reply took a median 1.05 seconds across 32 exchanges. These measure different experiences and the screen could already have a task.

Of 240 background reviews, 216 completed, 18 were superseded and six were unresolved. Only 22 of 34 lessons had a current direct or partial observation. None of the recorded observations established formal transfer. The [five close readings](Tutor-Teaching-Patterns-2026-12-21.md) explain why C21, C30, C31, C35 and C37 are useful teaching references even where the record or ending failed. The later comparison also found uneven preparation. The optional application field existed for five of six distinct calculus objectives in those calls, one of four psychology objectives and zero of one chemistry objective. Other materials existed. The samples are small.

### The instruction audit and C41

The [audit](Tutor-Instruction-Audit-2026-12-21.md) classified 204 recommendations across different paths. It proposed keeping 69, simplifying 56, removing 12, assigning 57 to the app and 10 to assessment. Those counts never represented a single prompt. Across the five reference calls, 63 of 80 logged guidance acknowledgments came after additional Tutor output. A receipt cannot tell us when guidance was used.

The [revision](Tutor-Version-History.md#instruction-size) reduced a selected Live policy from 399 to 313 words. Separate full structured teaching went from at least 4,230 to 808 words, a short exchange from at least 1,002 to 401, general board instructions from 1,219 to 183 and base observation policy from 1,030 to 456. These overlapping selections exclude the task, schemas and subsequent messages. The biggest cuts concerned paths outside ordinary voice teaching.

[C41](Tutor-Voice-C41-vs-C31-2026-12-21.md), the next call, made two confirmed graph changes and used the learner’s construction accurately. It logged zero cumulative progress sends and zero targeted follow-up sends, compared with 12 and five in C31. Yet initial instructions **with input** were 2,683 versus 2,239 bytes and first detected audio took 9.83 versus 4.94 seconds. The openings, boards, order, prior exposure and duration differed. This pairing cannot measure the causal effect of shorter instructions.

The distinction between 4 and `4 + h` resurfaced. A tangent through (1, −3) then exposed an ambiguity that C31’s zero heights had hidden. The student placed B correctly and used the right slope and horizontal change. They considered `y + 3` but settled on `y − 3`. That final statement was saved **before** the earlier assessment finished. A later finding flagged the conflict, but the review still credited an independent correction. Tutor provided the right sign, equation and height comparison, then signed off twice around an attempted repair. There was no later learner attempt.

The next version therefore inherits two separate questions. **Can the system keep an honest record of the learner’s final position? Can the teacher leave a meaningful decision for the learner when help is needed?** The [recommendation](Tutor-Lessons-Learned.md#what-to-do-next) treats them separately.
