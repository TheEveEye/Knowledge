# How Tutor receives its instructions

[Experience goals](Tutor-Experience.md) · [Current import paths](Import-Architecture.md) · [Material and delivery](Tutor-Educational-Resources.md#reviewing-material-delivery)

This guide describes the current implementation. Saved readings still exclude protected solutions and bypass ordinary assessment. The [agreed direction](Tutor-Experience.md#tutors-freedom-to-teach) gives Tutor access to authorized solutions and assesses reading discussions after the lesson.

**Tutor decides how to teach the next useful step.** Knowledge keeps the actual task, verifies changes to it and records what the learner supplied. A supported success can settle a question today while leaving independent use open for another day.

The [shared teaching instructions](../packages/backend/src/tutor-reasoning.ts) apply to Baseline voice and structured teaching. They ask Tutor to use the learner's words and work, accept concise reasoning, clarify confusing instructions and give requested help directly. They leave room for a useful contrast or a clear ending. Feedback, challenge and scope come from the selected settings. The app supplies course excerpts, learner text and board content as data.

## Teaching from a saved reading

The [reading opening](../packages/backend/src/source-lesson.ts) depends on the selected material. For an original task, [Live](../packages/backend/src/tutor-live.ts) supplies missing setup, clarifies unfamiliar wording and asks the original question once. Keep the givens, constraints and requested evidence intact. Leave the method and answer to the learner.

For a worked example, ask about the setup, an intermediate relation or the meaning of a term in context. A table can invite a comparison between named rows. An application can start with one explicitly hypothetical situation. In text, a learner can request an example at the start of an eligible passage or application. Check uncertain wording against the original before reasoning from it.

Give one clue for a hint and teach the missing idea for an explanation. Keep worked comparisons until after the learner’s attempt. Protected answers and saved student work stay outside the supplied reading. Distinguish corrections and interpretations from original wording. When the student adds a reading, explain what it contributes and cite its page if available. A detail missing from the supplied sections may still be elsewhere in the file.

These [discussions](Import-Architecture.md#what-goes-into-a-lesson) are ungraded. The objective checks and guided Topic transitions below apply to lessons with prepared goals.

## Lessons with prepared objectives

The [session arc](../packages/backend/src/tutor-session-arc.ts) covers orientation, diagnosis, development, application, consolidation and closing. Skip steps the student has already demonstrated. Completing the outline establishes no proficiency.

In guided Topic lessons the planner chooses a starting goal and up to three related ideas. It favors objectives that teach a connection to the starting idea. Each transition rechecks the material within the original source boundary and drops stale or repeated goals. Two components can both connect to the starting idea without a direct link between them. The text view keeps the feedback beside the next task. A student can ask where they are in the lesson without submitting an answer.

## Comparing the voice versions

Choose **Session options → Developer settings → Tutor version** before starting a new session. The iOS app defaults to **Tutor 0.6.2** when there is no saved choice for this account and server. An existing session keeps its selection across reconnects and guided handoffs. A new lesson started from a review uses the current selection. The text teacher can also use the current course plan.

The catalog exchanges supported versions with the app. If the server lacks the default version and there is no saved choice, the server selects the version. If you explicitly selected an unavailable version, choose another version or update the server. Older apps may omit version labels for newer sessions. The [API contract](../apps/api/README.md#tutor) explains how the server handles older clients and restricted lessons.

| Version | Teaching instructions given to GPT Live 1.2 |
|---|---|
| **Tutor 0.6.2** | [Introduce the topic and close the loop](#tutor-062). Teach the investigation as in 0.6.1. |
| **Tutor 0.6.1** | [Follow an investigation](#tutor-061). If Live supplies the key reasoning, let the learner use it independently in a changed situation. |
| **Tutor 0.6.0** | [Teach the central idea](#tutor-060), then give the learner a chance to recall and use it in a different situation. |
| **Tutor 0.5.3** | [Astra advises when Tutor takes the floor](#tutor-053). Live keeps the teaching instructions and exercise from 0.5.2. |
| **Tutor 0.5.2** | [Astra can suggest a follow-up privately](#tutor-052) while Live teaches. Both have the exercise from the start. |
| **Tutor 0.5.1** | [After help](#tutor-051), Live gives the learner another decision. Future plans draw on written lesson assessments. |
| **Tutor 0.5.0** | [Astra prepares an investigation](#tutor-050) from the course, the teacher’s aim and evidence from prior lessons. Live retains 0.4.2’s progression and objectives. |
| **Tutor 0.4.2** | [Live uses explicit learning objectives](#tutor-042) and the learner’s reasoning to decide when to go deeper, make a connection or finish. |
| **Tutor 0.4.1** | [Live can invite a familiar example](#tutor-041) and develop the learner’s idea in place of a prepared question. |
| **Tutor 0.4.0** | Live receives the lesson purpose, concept list and prepared teaching material. It decides when to explore a connection or finish. |
| **Tutor 0.2.3** | [Live works from the learner’s latest words and work](#tutor-023). It waits through edits and confirms what appeared before referring to a diagram. |
| **Tutor 0.2.2** | [Live checks what the learner worked out](#tutor-022) before moving on or closing. A restatement after help invites a changed situation with a real decision. |
| **Tutor 0.2.1** | [Live probes the missing reason](#tutor-021) when the learner is close, varies an example after help and uses independent reasoning to decide when to conclude. |
| **Tutor 0.2.0** | Live leads the conversation using the current purpose, cited knowledge and a replaceable evidence record. |
| **C21** | The [C21 voice policy and greeting](../packages/backend/src/tutor-live-c21.ts) use a [separate teaching plan](../packages/backend/src/tutor-live-c21-brief.ts) for each exercise. |
| Legacy baseline | The original 115-word teaching instructions. |
| Experimental | A 45-word [alternative](../packages/backend/src/tutor-live.ts) that gives Live more discretion about when to intervene. |
| C30 | The 95-word teaching prompt asks for a prediction when a claim is doubtful and invites the learner to justify a construction when the method is unclear. It preserves direct help and skips checks the learner has already resolved. |

The **Experimental** teaching paragraph reads as follows.

> Lead in the learner’s language. Help them do independently what they needed help with.
> Let what they say and do guide when to challenge them, explain or give them room to think.
> Respect redirects, skips and stops. Ask before a separate detour unless explicitly requested.

The Baseline, Experimental and C30 counts cover only their interchangeable teaching paragraphs. C21 replaces the complete fixed policy, the opening and the teaching plan. Only the selected version goes to Live. All versions share the model, voice, course preparation, board controls, source and privacy protections and the voice journal. Each connection reports the saved version. History stays in the same learner profile, so prior exposure can change the next exercise.

### Tutor 0.6.2

In a new Topic voice session, give the learner a reason for the example. Name the wider topic and what it explains in one or two sentences. If the title would answer the question, go one level broader. Establish whose perspective matters and what they can observe or change. Ask one question and leave the inference to the learner. The iOS app holds the written question through the greeting.

The [planner](../packages/backend/src/tutor-planning.ts) distinguishes reviewed contributions on the selected objective from a plan prepared in advance. Even on a return, the skill in front of the learner may be new. Give one starting fact when needed. For a first visit to 3.8, compare two familiar responses before interpreting schedules on a graph. The original graph remains available for a later visit. [AP Physics 2](AP-Physics-2.md) uses its own starting facts, diagrams, problems and assessment criteria.

Use the 0.6.1 teaching instructions, handoff timing and private adviser throughout the investigation. At a natural close, connect something the learner actually did to the larger topic and its formal name in one sentence before the usual invitation. Respect stop requests immediately. There is no new terminology requirement during teaching.

### Tutor 0.6.1

Live leads an investigation using the [exercise from 0.5.2](#tutor-052). It can follow the learner’s own idea, explain unfamiliar material directly and use a study when it helps answer the question. If the task is confusing, say what the comparison would settle before asking about measurements. If Live supplies the comparison and the learner predicts the result, the learner has demonstrated a prediction. When choosing the comparison matters, offer a fresh situation where the learner can make that choice. Stop on request and skip work they have already demonstrated.

The [planner](../packages/backend/src/tutor-planning-worker.ts) uses reviewed observations to prepare an investigation, an opportunity after help and an extension. A saved 0.6.0 plan can immediately supply the learner’s earlier reasoning and an application. Only authored questions can open a visit. Both [3.7 return cases](../packages/backend/src/courses/ap-psychology-investigations.json) revisit why responses fade or return.

The [handoff timing from 0.5.3](#tutor-053) stays in place. Astra 6.3 Low may supply a clearer description or a fresh case, leaving the decision open. It should ignore unfinished fragments, avoid repeating a suggestion and leave pacing and closing to Live. Live can use the prepared exercise without waiting for a background response.

### Tutor 0.6.0

Astra 6.3 Extra High uses the course, teacher priorities and reviewed observations to [prepare a lesson](../packages/backend/src/tutor-planning.ts) before the next visit. The private plan names the idea to learn, connects it to familiar reasoning, explains it through an example and offers a recall cue and a new application. If a personalized plan is unavailable, the teacher can start with the course explanation. Starting a lesson requires no new planning call.

[Live](../packages/backend/src/tutor-live-teacher.ts) listens for what the learner already understands. If the task is confusing, clarify it. If the idea is new, teach it directly. Give the learner room to use it independently. A later example can bring the idea back from memory. Spontaneous use counts. The objectives and six dimensions guide the choice of a worthwhile next move, in any order.

For example, in Topic 3.3 a student might explain why someone acts on a gender expectation they privately reject. Tutor can help them trace how those choices shape practice, confidence and later preferences. Designing a study belongs in a methods lesson or a learner request.

Astra 6.3 Low uses the [0.5.3 handoff](#tutor-053). It can flag confusing wording, repeated probing when an explanation would help, drift into study design or a missed chance to apply new learning. The same written observations inform later plans.

### Tutor 0.5.3

The [phone](../apps/ios/Knowledge/Cloud/TutorLiveAdviser.swift) keeps a snapshot through the learner’s last words. It waits for at least 1.5 seconds without another learner word and at least three words of Tutor speech spanning 0.8 seconds after the learner’s audio. A new learner word resets the wait. Silence alone or a brief “mm-hmm” leaves the turn open.

Once Tutor takes the floor, [Astra 6.3 Low](../packages/backend/src/tutor-live-adviser.ts) receives that snapshot, the same opening plan and up to three recent suggestions through ChatGPT. Live keeps talking. The phone allows one request at a time, at least 15 seconds apart, and skips busy turns without queuing a reminder. If the learner resumes speaking or the task changes, the phone discards pending advice. Opt-in diagnostics show the wait, skipped checks and delivery outcome. The exercise, teaching instructions, topic invitations and post-lesson assessment follow [0.5.2](#tutor-052).

### Tutor 0.5.2

In a guided AP Psychology lesson with room to explore, Tutor can [invite the learner to a related topic](../packages/backend/src/tutor-course-invitation.ts) when there is no further opening queued within the topic. The learner can accept, stay or finish. Acceptance brings the next topic’s opening, teacher aim and relevant preparation into the same call. The whole visit receives one assessment. The required scope stays within the requested topic.

In a prepared AP Psychology topic, GPT Live starts with the learner’s working hypothesis, the teacher’s aim and a [complete exercise](../packages/backend/src/tutor-planning.ts). It can use the learner’s example or change the situation. If Tutor designed a comparison and the learner predicted the outcome, the learner has yet to design that comparison independently. They may already have shown that ability in their own example.

Every 15 seconds, if there are new captions and the lesson is active, [Astra 6.3 Low](../packages/backend/src/tutor-live-adviser.ts) can use the same plan and recent conversation through the selected ChatGPT connection. It usually passes. When a particular next move looks useful, it sends a short private suggestion. Live can keep speaking, ignore an outdated suggestion or follow the learner elsewhere. Suggestions never trigger speech, award credit or change the saved plan.

The [phone](../apps/ios/Knowledge/Cloud/TutorLiveAdviser.swift) keeps a temporary text window for the current exercise. The adviser receives no audio. A new task or voice connection clears the window and cancels pending advice. Voice continues if the adviser is unavailable. The adviser has no API fallback. GPT Live still uses the server voice allowance.

### Tutor 0.5.1

When a learner gets stuck, Tutor should explain the missing idea and leave them a meaningful decision in the same reply. If Tutor supplies a comparison, the learner can predict what the two explanations would lead them to see. If Tutor has supplied both the comparison and its result, change a condition. A request to stop, skip, hear only a hint or get just an explanation takes priority.

The original 0.5.1 trial held back an example until the app recognized a request for help. We removed that detector. The [live notes](../packages/backend/src/tutor-live-notes.ts) now include the optional example from the start. Selecting 0.5.1 keeps its [teaching instructions](../packages/backend/src/tutor-live-teacher.ts) without the adviser.

A learner finishing a thought can leave a background drawing in progress. A clear request about the setup can use the public problem even when a brief overlap leaves the answer uncertain for assessment. A new task or a request to stop drawing still takes precedence.

### Tutor 0.5.0

A teacher can want a student to tell what an infant perceives from what the infant chooses to do. A learner might already be able to predict how often babies cross a visual cliff. If the learner suggests increasing the sample size, the next useful question could be what a much larger sample would settle. Give the learner room to decide before explaining the limits of the evidence. If Tutor supplied that distinction, an independent attempt is still open.

For AP Psychology 3.1 through 3.9, each [teacher brief](../packages/backend/src/courses/ap-psychology-intent.json) specifies a priority, an approach and what independent use would look like. These are editable course defaults. There is no teacher portal yet. Each [shared plan](../packages/backend/src/courses/ap-psychology-plans.json) includes a first investigation, possibilities after help or a strong answer, and two return cases. Astra 6.3 Extra High drafted these plans against the actual course boards. Every fresh Topic lesson can start without waiting for generation.

For 0.5.x and 0.6.x, **Finish** queues a [written profile](../packages/backend/src/tutor-lesson-profile.ts) for the complete visit, including any guided moves. With [audio review](Tutor-Audio-Review.md) on, the profile uses the accepted observations. A failed, missing or revoked review leaves a gap. A successful manual retry can fill a missing assessment for a retained recording. With recording off, Astra 6.3 Low assesses that visit’s saved conversation. The account distinguishes what the learner proposed, what Tutor supplied, independent attempts and what remains uncertain.

[Astra 6.3 Extra High](../packages/backend/src/tutor-planning.ts) revises the learner profile and plans future lessons through the same linked ChatGPT account. Its learner evidence consists of numbered assessment observations from recent visits plus the first and latest encounters with each objective. A linked observation identifies which objectives it concerned. Using a strategy in a new setting and remembering it days later are separate questions. It can reconsider a previous interpretation if its evidence remains valid. It receives no audio, notebook images or raw exchanges. Plans refer to observations and the observations link to learner work where available. Grades, gaps and Recall schedules are independent.

On a broad Topic start, the highest priority eligible plan can select the opening objective. A specific selection takes precedence. [Live](../packages/backend/src/tutor-live-notes.ts) gets only the relevant learner hypothesis and teaching options alongside the course and learning objectives. A newer unreviewed visit makes that hypothesis provisional. If the evidence has changed or no usable plan exists, the shared plan remains available. A reconnect keeps the original brief. A guided move carries the new objective’s own preparation. Adding a topic preserves plans for unchanged objectives. The new topic can use its shared plan immediately. No assessment process directs Live during the conversation.

Compare with 0.4.2 by checking what happens after an easy answer, after help and after an unexpected idea. Look for an independent decision that builds on the student's reasoning. A longer session alone proves little.

### Tutor 0.4.2

Ordinary Topic lessons keep 0.4.1’s personal examples and restore 0.4.0’s [progression instructions](../packages/backend/src/tutor-live-teacher.ts). The opening exercise gives Tutor a starting point. Before inviting final questions, Tutor considers what remains uncertain and whether another exchange would help. The [private course notes](../packages/backend/src/tutor-live-notes.ts) spell out the abilities behind the current objective’s skill numbers at opening, handoff and reconnect.

Tutor can draw on [comprehension, explanation, application, analysis, evaluation and creation where useful](Tutor-Experience.md#what-counts-as-understanding). The learner’s reasoning guides which ability matters. There is no required order or coverage. For example, a learner might question both the sample size and a possible confound. Asking which concern would remain in a much larger sample can reveal how they distinguish the two.

When revising prompts, compare both the instructions and the delivered lesson notes against the previous version. The [course tests](../packages/backend/test/course.test.mjs) check that the objectives and progression reach Live for visual and spoken openings. In real sessions, check whether Tutor acted on something the learner said and left a meaningful decision to them.

### Tutor 0.4.1

The [Topic instructions](../packages/backend/src/tutor-live-teacher.ts) ask Live to build on the learner’s reasoning, test plausible interpretations and leave the decisive step to the learner. A single obstacle can be worth the whole lesson. Problem, Gaps and reading discussions keep their previous instructions.

When a familiar experience could make an idea easier to remember, Live can invite an everyday activity or interest. A learner who mentions playing a rhythm game has given Tutor enough to explore how the player detects a cue and responds. Together they can work out why the example fits. Live offers a fictional case for sensitive topics or when nothing comes to mind. The learner can pass without explaining. After help, Live can give the learner a chance to use the idea in a different context without the original clue.

AP Psychology 3.1 through 3.9 include a lesson purpose and interactive work for each objective. The [private reference](../packages/backend/src/tutor-live-notes.ts) connects each concept to its evidence and pairs optional examples with their interpretation. Live can adapt an example, invent a variation or stay with the learner’s own case. A learner may already have supplied the insight a prepared exercise was meant to elicit. No live grading or minimum number of questions governs the decision.

When comparing lessons, find a moment where the learner’s contribution could change the next question. What did Tutor pick up? What new decision did the learner get to make? For example, a learner who constructs two samples with the same mean has already shown how individual scores can differ. Their numbers could now help investigate what the study actually measured. A direct explanation or a natural ending can also be the right response.

### Tutor 0.2.3

The [teacher](../packages/backend/src/tutor-live-teacher.ts) starts a Topic lesson with a concrete situation and the exact first question. It keeps 0.2.2’s resource selection, transitions and opportunity for questions at the end. When the learner asks for a hint, Live should help with that step and let them decide what follows. A new case should have its own clear question and preserve all supplied givens.

Try asking “Can you see this?” while writing. Live should identify a detail in the current shared image or say what it cannot see, then wait. An unfinished edit is no reason to intervene. If the learner’s words and marks disagree, Live should clarify the specific difference before correcting them.

Live can delegate a [notebook action](Tutor-Notebook.md) to the app. It can start a diagram with the givens, add labels or guides, and reveal one part at a time. The app can also construct familiar setups locally. Once the device confirms the revision is visible, Live can refer to a specific label and invite the learner to mark a step. Reading the learner’s ink requires sharing, and only the learner can edit that ink.

During an iPad lesson, try a horizontal beam with one named force on each side of the pivot. Ask “Could you draw the line of action?” The app should ask which force while keeping the problem on screen. After you specify a side, Live can delegate the change. Only the matching arrow should gain a guide. In a single-force case, try “Show me the moment arm.” A confirmed construction can supply a clue. Circling a named point only redirects attention.

These [local edits](../packages/backend/src/tutor-sketch-edit.ts) use the displayed geometry. A fresh setup, an unclear reference or a conflicting label can rule out an edit. Say what is missing and ask for the relevant detail. A construction assigned to the learner should stay theirs to draw. A circle around one label on a shared page can help locate the question. Check the current frame and ask what the learner means if needed.

### Tutor 0.2.2

The [teaching passage](../packages/backend/src/tutor-live-teacher.ts) keeps 0.2.1’s conversational approach. After help, Live considers what the learner worked out without the clue. If they only paraphrased the explanation, their next opportunity should involve a situation where the answer could change. A spontaneous application counts. Live retains the decision to conclude. There is no timer, closing quiz or required number of topics.

- **Opening.** In a new Topic lesson, greet the learner, explain the purpose and lead into the first question. When earlier checks do not establish familiarity and the task assumes new vocabulary, briefly teach the prerequisite. Use a broader title if naming the exact concept would give the answer away. Skip the explanation when the learner wants to start directly.
- **Evidence.** Keep the learner's own words, including uncertainty, in the [journal](../packages/backend/src/tutor-live-history.ts). Bind each answer to the actual question, visible work and prior help. A correction can retire a previous interpretation. Explicit checks remain available. No continuous assessment runs for new voice turns. [Audio review](Tutor-Audio-Review.md) is a separate, optional source of observations after a recorded lesson.
- **Overviews.** An explicit request for a comparison can produce a supporting table in an eligible Topic lesson. Wait for the app's display receipt before referring to it. When a reference supplies a clue, leave room for an application with a different deciding detail.
- **Closing.** Invite questions once and leave the learner the floor. If they ask something, teach and listen again. Sign off on a separate turn and fall silent. An explicit stop takes priority. The app verifies the saved sign-off and incoming audio before an automatic finish.
- **Next question.** A mid-sentence “I mean” alone no longer blocks the [optional next task](../apps/ios/Knowledge/Cloud/TutorVoice.swift). Explicit retractions, unfinished restarts and requests for time still hold it. If Live delegates ordinary speech to the phone, a complete, unambiguous turn can release the option before the app returns control. Otherwise the normal speaker change can release it. Delivery neither moves the board nor requires Tutor to use the question.
- **Comparison.** Start fresh lessons on similar topics with the same voice, timing and material generation. Check which question each learner contribution followed, what help was available, when the next question reached Live and whether the learner made a new decision. Track the first useful explanation and the last useful exchange as well as time to first audio.

#### Guided Topic comparison

For eligible guided Topic lessons, the server gives Live a separate lesson purpose alongside the starting exercise. The [private notes](../packages/backend/src/tutor-live-notes.ts) use the verified starting concept and containing topic. The purpose leaves a changed case for the learner. When the planner has a matching reserved successor, it also describes a connection within the topic. The actual question or display announcement stays on the existing release path. Live may recognize a spontaneous application, respond to a redirect and stop without taking the next route.

The [development API configuration](../infra/compose/compose.yaml) sets `KNOWLEDGE_TUTOR_LIVE_PURPOSE=topic-v1`. Set it to `exercise` and recreate the API service to restore the previous context for fresh starts. Only new unrestricted guided Topic starts on 0.2.2, 0.2.3 or 0.4.x with a named concept and folder, eligible labels and scope Further or Explore receive the additional purpose. The server pins the variant to the guide across handoffs and reconnects. Existing lessons retain their original choice. Problem, Gaps, teacher instructions, exercise selection, assessment and the learner-facing recap are unchanged.

When reviewing a comparison, check `livePurposeVersion` on the brief trace, the actual handshake text and the task notes sent by the phone. The version identifies the saved choice. Only the delivered text shows what reached Live. If the wider purpose would displace task material, the full notes retain the original form and record a budget omission. Review whether the learner made a new inference and whether continuing made sense.

### Tutor 0.2.1

The [teaching passage](../packages/backend/src/tutor-live-teacher.ts) is the only change in teaching from 0.2.0 to 0.2.1. Live checks the learner’s reasoning before agreeing, credits the part that holds and asks for a missing link when the learner is close. It teaches directly when asked. After help it can change a meaningful detail in the learner’s example and leave the decision and justification to them. A spontaneous explanation counts. Live connects the learner’s insight to the goal when closing. There is no required turn count or final quiz.

Both versions share [task notes](../packages/backend/src/tutor-live-notes.ts), exercise generation, the voice journal, timing and [sign-off checks](../packages/backend/src/tutor-session-arc.ts). The [version list](../packages/backend/src/tutor-version.ts) controls routing. The phone sends the exact version for new lessons and uses the server’s saved version for voice. Older clients that omit the version still receive C21. Voice preferences are independent of this choice.

For comparison, use two pairs of fresh, similarly difficult topics and reverse the order in the second pair. Keep the course, teaching settings and voice preferences fixed. Record who made the first independent decision after help, whether feedback identified an unresolved reason and whether the close felt earned. Count a missed opportunity separately from a learner who already demonstrated the skill. Measure learning in the conversations. Build verification alone cannot establish it.

## What reaches a voice lesson

1. **At connection**, [Live](../packages/backend/src/tutor-live.ts) gets the current question, givens and workspace. A new lesson opens with the purpose and first task. Problem invites the learner to describe or show their problem. Reconnecting preserves the latest exchange. All Tutor voice versions use GPT Live 1.2.
2. **During the opening**, the [private plan](../packages/backend/src/tutor-live-brief.ts) prioritizes the goal, active criteria and their supporting quotations. For an eligible 0.2.2, 0.2.3 or 0.4.x lesson the [task notes](Tutor-Educational-Resources.md#how-preparation-and-selection-work) can include one approved aid. A missing excerpt limits what Tutor can claim about the course. Earlier verified work can supply a useful example across a guided handoff. That example earns no credit on the new goal.
3. **While the learner speaks or types**, the [phone](../apps/ios/Knowledge/Cloud/TutorVoice.swift) keeps the next exercise in reserve. Audio repair, changed givens, consent, display and media state have separate handling. A committed follow-up can update the [visible question](../packages/backend/src/tutor-live-question.ts) without changing the assessed task.
4. **During work**, edits and computed counts update the visible facts silently. Filling a tray can represent the starting state. On an eligible grouping task, presenting the finished model allows an exact comparison. Graph context includes the scale, point positions and constraints. Only displayed slopes enter the voice context. A verified match can settle a construction, leaving only any required reasoning still missing. A request for time takes precedence.
5. **After a contribution**, the [journal](../apps/ios/Knowledge/Cloud/TutorLiveJournal.swift) preserves the words, uncertainty and help available at the time. A [supporting visual](../packages/backend/src/tutor-illustration.ts) can identify the criteria a clue helped with when the learner responds with that display visible. Highlighting their own choice alone supplies no clue. New voice contributions start no background grading jobs. The [review worker](../packages/backend/src/tutor-live-worker.ts) still handles outstanding older jobs and explicit retries.
6. **At a transition**, the [delivery check](../packages/backend/src/tutor-guided-handoff.ts) verifies the reserved task, stream and actual speech. A complete question needs no repeat. After a dangling announcement, a verbal repair can supply the missing question. The phone waits for all reference receipts and quiet audio before requesting a spoken correction. A new contribution cancels it. [Closing](../packages/backend/src/tutor-session-arc.ts) independently checks the ending and any unfinished work. Explicit Finish remains available.

## What reaches a text or delegated turn

| Decision | Owner |
|---|---|
| Which instructions and outputs are useful now? | [Teaching request builder](../packages/backend/src/tutor-teaching.ts) selects legal moves, current evidence, allowable actions and one relevant teaching direction. Simple exchanges can omit the entire board format. The app supplies defaults internally, then runs the ordinary binding checks. |
| What does the learner need? | Tutor can clarify, explain, demonstrate, ask one neutral diagnostic question, change the challenge, offer agreed practice or conclude. A corrected transcript does not require a new example. A solved problem can finish after help. |
| What can change on screen? | [Board validation](../packages/backend/src/tutor-board.ts) checks available operations and rendering bounds. A [reference](../packages/backend/src/tutor-progressive.ts) can stand alone. An editable walkthrough retains its separate step, response and reveal checks. A displayed solution is help. |
| What did the learner demonstrate? | The app checks quoted words, deliberate actions and source ownership before saving an observation. Deliberate submissions keep formal assessment. Restricted lessons keep independent verification. [Progress](../packages/backend/src/tutor-proficiency.ts) keeps assistance, separate opportunities, transfer and retention distinct. |
| What could they try later? | [Preparation](../packages/backend/src/tutor-material.ts) can supply an independently checked case for any subject. [Case selection](../packages/backend/src/tutor-application.ts) compares it with recent tasks. The speaking teacher does not need to draft a future exercise for each success. |
