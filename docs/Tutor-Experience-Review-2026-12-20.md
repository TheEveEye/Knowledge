# Tutor experience review · 20 December 2026

**The most important answer of the lesson never reached the learner profile.** Live heard enough to discuss it and later acknowledged that the student had already answered. The lesson engine rejected its own proposed response twice, so it continued from a history that omitted the answer. The student ended up managing the conversation and defending what they had already said.

The [intended experience](Tutor-Experience.md) puts the burden of remembering, diagnosing and choosing the next step on Tutor. The first priority is to keep the student’s contribution, the spoken reply and the saved lesson in agreement. The next is to use that agreement to teach something worthwhile.

| Priority | What to change | What the student should notice |
|---|---|---|
| 1 | Preserve the answer and the question the student actually heard, even when evaluation fails. | Tutor can remember an answer and accept a correction without asking for the whole thing again. |
| 2 | Handle a pending choice before asking a model to evaluate a turn. | Saying “Sure” to one explicit offer opens the promised next activity once. |
| 3 | Ground the opening and subsequent replies in the same objective and course context. | A short answer gets a proportionate response. The student can evaluate a study after establishing what it reports. |
| 4 | Distinguish the student's reasoning from earlier hints, transcription uncertainty and unrelated history. | Review accurately shows what the student did, what Tutor supplied and what still needs checking. |
| 5 | Verify transfer, prerequisite practice and interactive work in context. | A new case reveals whether the idea stuck. A diagram appears when the work benefits from one. |

## What happened in the latest session

**AP Psychology · Sleep, 12:36:45–12:40:55 CET.** The student's latest attempt was one continuous GPT Live 1.2 connection across two linked lesson records. The first concerned reported sleep-cycle patterns. The second opened a cognitive neuroscience question and ended about 13 seconds later without a student answer. The session was in Topic mode across the subject, with direct feedback, adaptive practice, permission to go a little further and no source restriction.

This review compares the Live input and output transcripts, the app's recorded requests and visible prompts, confirmed lesson turns, course criteria, progress records and Pi request timings. The transcripts are estimates of what was said. The logs do not establish exact audio playback, the intended wording of a misheard number, or whether the final transition came from a tap. The comparison treats the course notes as the target of this particular task. It makes no independent judgment about sleep research.

| Moment, CET | What the records show | What the student needed |
|---|---|---|
| 12:36:45–12:37:12 | The visible exercise was the objective title, “Compare reported sleep-cycle durations and lifespan consistency.” The student said “hey” before the first Tutor transcript. Live invented two reports with different durations and asked how to compare them. | A short, concrete question about the pattern in the course material. A study-design discussion could follow later as an extension. |
| 12:37:18–12:37:38 | The first substantive answer included the approximate average, variation between groups and relative consistency over a lifetime. One transcribed upper bound differed from the course passage. | Acknowledge the supported parts. If the number matters, check just that number before inferring an error. |
| 12:37:39–12:38:06 | Live questioned the evidence and asked about the participants. In parallel, the backend rejected a proposed teaching move and then a quotation. No lesson turn was saved for that answer. | Keep the contribution available even if a proposed judgment fails. Defer the judgment. Keep the teaching question aligned with what the student was actually asked. |
| 12:38:11–12:38:43 | The student answered Live's question about participants and external validity. The saved lesson treated this as a reply to the original sleep question and asked again for the average and lifespan pattern. | Recognize that the student followed Tutor's lead. Reconcile the question before judging the answer. |
| 12:38:47–12:39:44 | The student said “I already answered that,” then “I also said that,” and pointed back to the notes. Live acknowledged the earlier answer. The backend still said the pattern had been omitted. Tutor supplied the comparison and asked for a restatement. | Repair the shared history. Credit what came before help. Separate reporting the notes from evaluating the research behind them. |
| 12:39:47–12:40:07 | The learner restated the direction of the group tendencies. Tutor accepted that and offered cognitive neuroscience. The session recorded help on both criteria but no evidence of understanding. | Keep the original contribution separate from the later prompted summary. Use a short application if it would settle a remaining question. |
| 12:40:10–12:40:55 | “Sure” and then “Let's move on” both produced another backend summary. The next question finally appeared, on the same connection. No answer followed. | Interpret a clear reply against the outstanding offer, advance once and explain the connection to the next goal. |

### What could fairly be concluded

| Evidence | Fair interpretation | Limit |
|---|---|---|
| First answer, before Tutor explained the comparison | The learner identified about 90 minutes as the reported average and said the duration stays mainly consistent over a lifetime. That matches both elements of the first course criterion. | The opening example already mentioned 90 minutes as one of two figures. This supports a conversational observation. Unaided recall of the number and long-term retention remain open. |
| Description of group differences | The direction of the comparison was present before Tutor explained it. The transcript contains “100-210” where the stored criterion uses “100–110.” | This discrepancy could reflect speech recognition. Do not mark the entire answer wrong or assume what was said. |
| Comments about sampling and external validity | The student engaged with a different question that Live introduced. | The response neither refutes the original answer nor justifies an inference of a foundational gap. |
| Final summary after help | The student could describe the group tendency after the explanation. | This is supported work. It does not independently establish the full numeric criterion, transfer or retention. |

**What was actually saved.** Seven lesson requests yielded six committed voice exchanges, zero conversational observations and zero formal checks. Formal grading requires a deliberate check, so the absence of a grade is expected. Losing the ungraded evidence is the serious failure. Asking for a check button here would undermine the hands-free design.

**An important qualification about the account.** An earlier Simulator lesson on this account used the same objective. Its incorrect formal check was withdrawn. Its conversational observations remain. The next-practice suggestion returned by the service matched that earlier exercise's suggestion, and the historical difficulty came from that exercise. Neither is evidence about the student in this call. This review excludes those exercises when attributing performance. Future development sessions should use a separate learner history.

### Where time went

| Measurement | Observed | Interpretation |
|---|---:|---|
| Server work to create the first session | 108 ms | The saved session opened quickly on the Pi. This excludes the rest of the phone launch. |
| App connecting to voice → connected | 4.34 s | A separate delay before conversation. |
| Connected → first Tutor transcript | 9.01 s | The learner greeted Tutor first. Session creation to first Tutor transcript was about 13.5 s. |
| Live delegation → app lesson request | 27–36 ms across seven requests | No evidence here of a multi-second built-in wait at this handoff. This excludes speech detection. |
| First answer → first Live response fragment | 1.06 s | Live began a substantive reply while the backend was still working. |
| First lesson request → validation failure | 25.17 s | The two model attempts took 12.30 s and 12.81 s. The Live output transcript continued during this time. |
| “Sure” → first fragment of the next question | 32.67 s | The learner spoke again in between. The request triggered by “Sure” alone took 16.08 s to reach its next app update, including a rejected citation and retry. |
| End of “Let's move on” → first fragment of the next question | 10.86 s | Another summary came back to the app. Neither summary appears in the intervening Live output transcript. |
| Actual next-goal request on the Pi | 84 ms | The main delay preceded that request. |

The timing boundaries are different and overlap. Do not add these rows. There were no board edits or camera or photo sharing events in this call. It cannot establish how well Live interprets drawing or video.

## What exists and what still needs work

The Pi served release `20261220T111655Z-c232363d7b62` during the call. A read-only comparison found six backend source files changed locally since that release. The table distinguishes those changes from behavior observed in the session. The client references describe the current working tree. The diagnostics identify the voice model and connection but do not pin the phone to an exact source revision.

### Fix the conversation first

| Intended experience | Technical implementation | Evidence from this session | Missing or needs refinement |
|---|---|---|---|
| One conversation, one question at a time | **Partial.** [Live](../packages/backend/src/tutor-live.ts) receives the visible task and recent history. The [lesson service](../packages/backend/src/tutor.ts) uses its own confirmed history, objective and source passages. Instructions ask Live to wait for substantive feedback. | Live asked about sampling while the lesson still expected sleep-cycle facts. The learner answered the question they heard. | Carry the exact question delivered, active goal and relevant course context into the next judgment. If Live changes the question, reconcile that change before interpreting the answer. |
| Remember a substantive answer even when a judgment fails | **Missing recovery.** The [client](../apps/ios/Knowledge/Cloud/TutorSessionController.swift) prepares a proposal and commits it only while current. [Validation](../packages/backend/src/structured.ts) protects the record. A failed proposal leaves no accepted learner turn. | The first attempt failed with `INVALID_MOVE`, the retry with `INVALID_QUOTE`, then the app logged `INVALID_AI_RESPONSE`. Only diagnostics retained the original contribution. | Keep an ungraded, correctable contribution tied to the question before evaluation. Retry only the failed decision. Preserve safeguards against interrupted, corrected or duplicate speech. Never use diagnostic capture as the student's memory. |
| Move on naturally after an answer | **Partial.** [Conversation recognition](../packages/backend/src/tutor-lesson.ts) and formal checks are distinct. A spoken answer can normally advance an exercise without a button. | Six exchanges were accepted, none produced a learning note. Tutor asked again, supplied the answer and then requested a summary. | Record the clear parts separately. Preserve assistance timing. Ask about only the unresolved part or change the case. Avoid accepting an answer verbally while saving no explanation of what it showed. |
| Follow the student's choice immediately | **Broken for common replies.** The [client's acceptance list](../apps/ios/Knowledge/Cloud/TutorSessionController.swift) includes “yes” and “next goal.” It omits “sure” and standalone “let's move on.” The [server](../packages/backend/src/tutor-conversation.ts) recognizes a generic skip separately from accepting a specific offer. | Both phrases went through lesson generation. “Sure” incurred a citation retry. “Let's move on” became another conclusion. An eventual [goal change](../apps/api/src/library/routes.ts) succeeded. | Resolve the outstanding offer before generating a lesson. Accept a clear affirmative in context, preserve negation and corrections, and clarify ambiguity briefly. Outside an offer, “move on” means skip. Never award credit for it. |
| Open quickly with a clear, relevant question | **Partial.** Prepared activities and a local fallback exist. The stored opening targeted two criteria. The current [activity validator](../packages/backend/src/objectives-design.ts) requires one. The deployed fallback used the title. | The title gave little direction. Live supplied a different example and waited until after a greeting to produce its first recorded words. | Make the student-facing opening and Live's first question match. Check that the question elicits exactly the evidence expected. Detect a missing opening without asking the student to prompt Tutor or producing a duplicate. |
| Use the notes and extend deliberately | **Partial.** Course passages reach the teaching model. Live opens with a much smaller description of the task. [Settings](../apps/ios/Knowledge/Cloud/TutorStartChoices.swift) support scope, challenge and feedback. | The student had to explain that the notes were the source for this exercise. A research-methods extension displaced the actual task. | Make the distinction between describing course claims and evaluating their evidence explicit. Finish the core goal first. Tie extensions to the student's purpose and allow redirection immediately. |
| Keep the lesson moving without empty filler | **Partial.** [Voice dispatch](../apps/ios/Knowledge/Cloud/TutorVoice.swift) sends matched speech immediately. [Teaching](../packages/backend/src/tutor-teaching.ts) has short and full response paths. Live can start talking before either completes. | The first response was quick but diverged from the lesson. Later the app accepted speech cues without a matching output transcript before the transition. | Handle navigation without a grading call. Allow one substantive teaching response per turn. Track the first useful output and recover when a cue has no corresponding response. Acknowledging a cue is insufficient. |
| See what was learned at the end | **Partial.** [Review](../apps/ios/Knowledge/Cloud/TutorPanels.swift) supports notes, checks, work, earlier evidence, corrections and further practice. [Planning](../packages/backend/src/tutor-progress.ts) uses shared account history. | This call left no session-specific learning note. An earlier development conversation supplied the historical suggestion. The new goal opened as a separate record. | Explain what this session showed, which help came later and what remains open. Label earlier evidence clearly. Keep a linked run understandable as a whole. Separate development activity from the learner profile. |

### Capabilities to develop or verify separately

| Intended experience | Technical implementation | Evidence from this session | Missing or needs refinement |
|---|---|---|---|
| Diagnose a difficulty before reteaching | **Partial.** [Hypotheses](../packages/backend/src/tutor-difficulty.ts) can include alternatives, contrary evidence and a later check. They are scoped to one versioned objective and criterion. | No new learning difficulty was recorded. The repeated exchange was caused in part by missing context. | Distinguish an unclear question, a transcription problem and a missing record from a learner error. Investigate related foundations across objectives. Keep a later confirmation distinct from one corrected attempt. |
| Teach directly, then check a new decision | **Partial.** The engine supports explaining, probing, working a step, generating another case and wrapping up. | The final exchange asked for a restatement of supplied content. No changed case was used. | Give a concise explanation and invite an uncued application when useful. A request to move on takes priority over an extra exercise. |
| Work through a problem and return after a detour | **Implemented in part.** [Topic, Problem and Gaps](../apps/ios/Knowledge/Cloud/TutorStartView.swift) have explicit start controls. The service can match a question to a verified objective and preserve one suspended activity. | Only Topic was used. A change to a research-methods question happened without a formal detour. | Keep the problem accessible even when matching is weak. Verify that a real conversation can decline, accept and return to the exact unfinished step. Avoid unannounced changes of aim. |
| Revisit recurring blockers | **Partial.** [Gaps](../packages/backend/src/tutor-progress.ts) groups distinct blocking tasks on the same criterion, supports deferral and reconsiders suggestions after unaided success. | No new gap was established. That is appropriate for this exchange. | Prioritize impact across goals as well as frequency. Distinguish a missing prerequisite from a related concept. Keep the student in charge. |
| Show reliable proficiency over time | **Foundation present.** [Proficiency](../packages/backend/src/tutor-proficiency.ts) separates discussion, formal checks, support, independent cases, transfer, recency and delayed evidence. Two cases and 24 hours are pilot thresholds in code. | No evidence from this run entered those calculations. | Improve capture before adding scores. Calibrate thresholds by ability, make uncertainty explicit and verify that apparent transfer reflects a genuinely different decision. |
| Use a shared interactive workspace | **Foundation present.** [Native boards](../apps/ios/Knowledge/Cloud/TutorBoardView.swift) and [structured work](../packages/backend/src/tutor-board.ts) support graphs, links, tables, passages, steps and drawing. Live can see a shared board, photo or camera. The text engine cannot inspect raw pixels. | The board remained a text prompt. A visual was optional here. | Choose visuals when they make a distinction easier. Verify synchronized pointing, edits, speech and correction on a task requiring a board. Keep handwriting interpretation separate from verified structured evidence. |
| Prepare objectives and choose connected topics | **Partial.** [Background preparation](../packages/backend/src/objectives-worker.ts), verified criteria, suggested prerequisites and [catalog ranking](../packages/backend/src/tutor-catalog.ts) exist. Preparation depends on configuration and available sources. | Both topics were in scope. Tutor moved from cycle duration to cognitive neuroscience with no explanation of the connection. | Check readiness and the quality of opening tasks during import. Prefer a meaningful link, explain a change of topic or offer a choice. |
| Make progress visible without constant praise | **Foundation present.** Direct, supportive and occasional feedback styles exist. The [map](../apps/ios/Knowledge/Cloud/TutorMapActivity.swift) separates discussion and checked evidence from Recall colors. | Direct feedback was selected. There was no new Tutor evidence to display. | Base progress comparisons on real, comparable attempts. Show how a specific strength supports another skill. Keep unexplored material neutral. |
| Keep setup and controls unobtrusive | **Present in local UI.** [Recommendations](../apps/ios/Knowledge/Cloud/TutorStartRecommendations.swift), grouped search, bottom launch controls and the [shared composer](../apps/ios/Knowledge/Cloud/TutorComposer.swift) exist. | The logs establish that voice ran. They do not measure layout, keyboard overlap or animation smoothness. | Assess these visually when appropriate. Keep controls secondary to the lesson. |
| Diagnose a poor session without asking for a reenactment | **Useful now.** [Diagnostics](../packages/backend/src/tutor-diagnostics.ts) separate transcripts, requests, decisions and presentation events. New sessions default to capture in the prototype. | The trace revealed an omitted answer and two different versions of the conversation. It could not establish playback or which control triggered the final switch. | Link the delivered question, spoken response, saved decision, transition trigger and build revision. Keep capture controllable and separate from grading. |
| Let a teacher assign personalized work | **Future scope.** Individual settings and objectives provide a starting point. Source-restricted work is currently text-only. | No classroom or assignment was involved. | Class membership, teacher-defined intent, approved assignments, teacher review and clear sharing boundaries remain separate work. |

## What the local changes would address

These are differences from the Pi release during the call. They have not been verified in a repeat of this lesson.

| Local source | Change | Remaining limit |
|---|---|---|
| [Opening](../packages/backend/src/tutor-opening.ts) | Targets a single criterion and builds a shorter question when there is no suitable prepared activity. | Asking about lifespan alone can still leave the average unasked. Keep the two pieces separately assessable. |
| [Conversation](../packages/backend/src/tutor-conversation.ts) and [teaching](../packages/backend/src/tutor-teaching.ts) | Shorter explanations, neutral follow-ups, checks against repeating disclosed content and a shorter path for some replies after a task closes. | A shorter generated answer still does not accept a pending goal. Live can still introduce a different question before the backend responds. |
| [Lesson state](../packages/backend/src/tutor-lesson.ts) | Carries relevant help across task changes and recognizes repeated exercise content. | It cannot reconstruct an answer omitted before a lesson turn was saved. |
| [Session service](../packages/backend/src/tutor.ts) and [catalog](../packages/backend/src/tutor-catalog.ts) | Require evidence for ordinary next-goal offers, allow explicit skips and prefer related goals when priorities tie. | With missing evidence a stricter rule can strand a learner. A related topic still needs an intelligible transition. |

The call used GPT Live 1.2 for voice and `gpt-6-luna` for the lesson requests. The [Decisions API proposal](Tutor-Live-Feasibility.md#evaluating-decisions) remains an option to evaluate for narrow judgments. A faster grader alone would leave the omitted answer, different questions and mishandled confirmations unresolved.

## How this exchange could have gone

This is an illustration, separate from the recorded transcript.

**Tutor** asks, “Across a person's life, what pattern do your notes describe for the length of a sleep cycle?”

**Student** gives the average, the lifespan pattern and the group comparison.

**Tutor** says, “You gave the average and the pattern over time. I may have misheard one number. What was the upper end of the range you mentioned?”

Once that is clear, Tutor can pose a new decision if the learner wants to go further. “If two groups have different averages, could an individual from either group still have the same cycle length?” If the learner wants to move on, go directly to the offered goal. Leave the extension open.

**The useful review** would identify which parts the learner supplied before a hint, whether the unclear number was resolved, and whether they ever had a chance to apply the idea. It would leave an unattempted extension open. The next independent demonstration can happen another day.
