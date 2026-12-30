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

Choose **Session options → Developer settings → Tutor version** before starting a new session. The iOS app defaults to **Tutor 0.2.3** when there is no saved choice for this account and server. An existing session keeps its selection across reconnects and guided handoffs. A new lesson started from a review uses the current selection. Text teaching stays the same.

The catalog exchanges supported versions with the app. Without a saved choice, the app falls back to 0.2.2 on an older server that offers it, then to the server’s default. If you explicitly selected an unavailable version, choose another version or update the server. Older apps may omit version labels for newer sessions. The [API contract](../apps/api/README.md#tutor) explains how the server handles older clients and restricted lessons.

| Version | Teaching instructions given to GPT Live 1.2 |
|---|---|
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

The [development API configuration](../infra/compose/compose.yaml) sets `KNOWLEDGE_TUTOR_LIVE_PURPOSE=topic-v1`. Set it to `exercise` and recreate the API service to restore the previous context for fresh starts. Only new unrestricted guided Topic starts on 0.2.2 or 0.2.3 with a named concept and folder, eligible labels and scope Further or Explore receive the additional purpose. The server pins the variant to the guide across handoffs and reconnects. Existing lessons retain their original choice. Problem, Gaps, teacher instructions, exercise selection, assessment and the learner-facing recap are unchanged.

When reviewing a comparison, check `livePurposeVersion` on the brief trace, the actual handshake text and the task notes sent by the phone. The version identifies the saved choice. Only the delivered text shows what reached Live. If the wider purpose would displace task material, the full notes retain the original form and record a budget omission. Review whether the learner made a new inference and whether continuing made sense.

### Tutor 0.2.1

The [teaching passage](../packages/backend/src/tutor-live-teacher.ts) is the only change in teaching from 0.2.0 to 0.2.1. Live checks the learner’s reasoning before agreeing, credits the part that holds and asks for a missing link when the learner is close. It teaches directly when asked. After help it can change a meaningful detail in the learner’s example and leave the decision and justification to them. A spontaneous explanation counts. Live connects the learner’s insight to the goal when closing. There is no required turn count or final quiz.

Both versions share [task notes](../packages/backend/src/tutor-live-notes.ts), exercise generation, the voice journal, timing and [sign-off checks](../packages/backend/src/tutor-session-arc.ts). The [version list](../packages/backend/src/tutor-version.ts) controls routing. The phone sends the exact version for new lessons and uses the server’s saved version for voice. Older clients that omit the version still receive C21. Voice preferences are independent of this choice.

For comparison, use two pairs of fresh, similarly difficult topics and reverse the order in the second pair. Keep the course, teaching settings and voice preferences fixed. Record who made the first independent decision after help, whether feedback identified an unresolved reason and whether the close felt earned. Count a missed opportunity separately from a learner who already demonstrated the skill. Measure learning in the conversations. Build verification alone cannot establish it.

## What reaches a voice lesson

1. **At connection**, [Live](../packages/backend/src/tutor-live.ts) gets the current question, givens and workspace. A new lesson opens with the purpose and first task. Problem invites the learner to describe or show their problem. Reconnecting preserves the latest exchange. All Tutor voice versions use GPT Live 1.2.
2. **During the opening**, the [private plan](../packages/backend/src/tutor-live-brief.ts) prioritizes the goal, active criteria and their supporting quotations. For an eligible 0.2.2 or 0.2.3 lesson the [task notes](Tutor-Educational-Resources.md#how-preparation-and-selection-work) can include one approved aid. A missing excerpt limits what Tutor can claim about the course. Earlier verified work can supply a useful example across a guided handoff. That example earns no credit on the new goal.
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
