# How Tutor receives its instructions

[Experience goals](Tutor-Experience.md) · [Instruction audit](Tutor-Instruction-Audit-2026-12-21.md) · [Decision inventory](Tutor-Instruction-Inventory-2026-12-21.md) · [Five lessons](Tutor-Teaching-Patterns-2026-12-21.md) · [Prompt evidence from C01–C43](Tutor-Prompt-Evidence-2026-12-22.md) · [C30 and Baseline in C44–C49](Tutor-Voice-C44-C49-2026-12-22.md) · [Working memory in C50, C21 and C45](Tutor-Voice-C50-vs-C21-and-C45-2026-12-22.md) · [C51 tangent graph](Tutor-Voice-C51-Tangent-Board-2026-12-22.md)

**Tutor decides how to teach the next useful step.** Knowledge keeps the actual task, verifies changes to it and records what the learner supplied. A supported success can settle a question today while leaving independent use open for another day.

The [shared teaching instructions](../packages/backend/src/tutor-reasoning.ts) apply to Baseline voice and structured teaching. They ask Tutor to use the learner's words and work, accept concise reasoning, clarify confusing instructions and give requested help directly. They leave room for a useful contrast or a clear ending. Feedback, challenge and scope come from the selected settings. The app supplies course excerpts, learner text and board content as data.

## Comparing the voice versions

Choose **Session options → Developer settings → Tutor version** before starting a new session. The phone defaults to **Tutor 0.2.2** when there is no saved choice for this account and server. An existing session keeps its selection across reconnects and guided handoffs. A new lesson started from a review uses the current selection. Text teaching stays the same.

The catalog exchanges supported versions with the app. If the server cannot offer 0.2.2 and you have no saved choice, the app uses the server’s default. If you explicitly selected an unavailable version, choose another version or update the server. Older apps may omit version labels for newer sessions.

| Version | Teaching instructions given to GPT Live 1.2 |
|---|---|
| **Tutor 0.3.0** (experiment) | The [assessor comparison](Tutor-Assessment-0.3.0.md) used the 0.2.2 teacher. This server does not advertise 0.3.0. |
| **Tutor 0.2.2** | [Live checks what the learner worked out](#tutor-022) before moving on or closing. A restatement after help invites a changed situation with a real decision. |
| **Tutor 0.2.1** | [Live probes the missing reason](#tutor-021) when the learner is close, varies an example after help and uses independent reasoning to decide when to conclude. |
| **Tutor 0.2.0** | [Live leads the conversation](Tutor-0.2.0.md) using the current purpose, cited knowledge and a replaceable evidence record. |
| **C21** | The [archived voice policy and greeting](Tutor-C21-Restoration-2026-12-22.md) from the Working memory lesson on 20 December, with its per-exercise teaching plan. The complete fixed policy was 220 words for that call. |
| Legacy baseline | The unchanged 115-word post-audit teaching core used in [C41](Tutor-Voice-C41-vs-C31-2026-12-21.md). |
| Experimental | A 45-word [alternative](../packages/backend/src/tutor-live.ts) that gives Live more discretion about when to intervene. |
| C30 | A [95-word adaptation of session C30](Tutor-Prompt-Evidence-2026-12-22.md#proposed-voice-teaching-text). It asks for a prediction when a claim is doubtful and invites the learner to justify a construction when the method is unclear. It preserves direct help and skips checks the learner has already resolved. |

The complete experimental teaching paragraph reads

> Lead in the learner’s language. Help them do independently what they needed help with.
> Let what they say and do guide when to challenge them, explain or give them room to think.
> Respect redirects, skips and stops. Ask before a separate detour unless explicitly requested.

The Baseline, Experimental and C30 counts cover only their interchangeable teaching paragraphs. C21 replaces the complete fixed policy, the opening and the teaching plan. Only the selected version goes to Live. All versions share the model, voice, course preparation, board controls, source and privacy protections and the voice journal. Each connection reports the saved version. History stays in the same learner profile, so prior exposure can change the next exercise. See the [C44–C49 results](Tutor-Voice-C44-C49-2026-12-22.md).

### Tutor 0.2.2

**27 December · Guided Topic comparison.** The server can now give Live a separate lesson purpose alongside the starting exercise. The [private notes](../packages/backend/src/tutor-live-notes.ts) use the verified starting concept and containing topic. The purpose leaves a changed case for the learner. When the planner has a matching reserved successor, it also describes a connection within the topic. The actual question or display announcement stays on the existing release path. Live may recognize a spontaneous application, respond to a redirect and stop without taking the next route.

The [development API configuration](../infra/compose/compose.yaml) sets `KNOWLEDGE_TUTOR_LIVE_PURPOSE=topic-v1`. Set it to `exercise` and recreate the API service to restore the previous context for fresh starts. Only new unrestricted guided 0.2.2 Topic starts with a named concept and folder, eligible labels and scope Further or Explore receive the additional purpose. The server pins the variant to the guide across handoffs and reconnects. Existing lessons retain their original choice. Problem, Gaps, teacher instructions, exercise selection, assessment and the learner-facing recap are unchanged.

When reviewing a comparison, check `livePurposeVersion` on the brief trace, the actual handshake text and the task notes sent by the phone. The version identifies the saved choice. Only the delivered text shows what reached Live. If the wider purpose would displace task material, the full notes retain the original form and record a budget omission. Review whether the learner made a new inference and whether continuing made sense.

The [teaching passage](../packages/backend/src/tutor-live-teacher.ts) keeps 0.2.1’s conversational approach. After help, Live considers what the learner worked out without the clue. If they only paraphrased the explanation, their next opportunity should involve a situation where the answer could change. A spontaneous application counts. Live retains the decision to conclude. There is no timer, closing quiz or required number of topics.

- **Opening.** In a new Topic lesson, greet the learner, explain the purpose and lead into the first question. When earlier checks do not establish familiarity and the task assumes new vocabulary, briefly teach the prerequisite. Use a broader title if naming the exact concept would give the answer away. Skip the explanation when the learner wants to start directly.
- **Evidence.** Keep the learner's own words, including uncertainty, in the [journal](../packages/backend/src/tutor-live-history.ts). Bind each answer to the actual question, visible work and prior help. A correction can retire a previous interpretation. Explicit checks remain available. No continuous assessment runs for new voice turns. [Audio review](Tutor-Audio-Review.md) is a separate, optional source of observations after a recorded lesson.
- **Overviews.** An explicit request for a comparison can produce a supporting table in an eligible Topic lesson. Wait for the app's display receipt before referring to it. When a reference supplies a clue, leave room for an application with a different deciding detail.
- **Closing.** Invite questions once and leave the learner the floor. If they ask something, teach and listen again. Sign off on a separate turn and fall silent. An explicit stop takes priority. The app verifies the saved sign-off and incoming audio before an automatic finish.
- **Next question.** A mid-sentence “I mean” alone no longer blocks the [optional next task](../apps/ios/Knowledge/Cloud/TutorVoice.swift). Explicit retractions, unfinished restarts and requests for time still hold it. If Live delegates ordinary speech to the phone, a complete, unambiguous turn can release the option before the app returns control. Otherwise the normal speaker change can release it. Delivery neither moves the board nor requires Tutor to use the question.
- **Comparison.** Start fresh lessons on similar topics with the same voice, timing and material generation. Check which question each learner contribution followed, what help was available, when the next question reached Live and whether the learner made a new decision. Track the first useful explanation and the last useful exchange as well as time to first audio.

**26 December release.** Pi release `20261226T013634Z-eb1b7da0c1a8` and signed iPhone Debug library `1b34a2c98d4e` (SHA-256 prefix) were built from the 0.2.1 release plus these changes. The separate educational resource work was excluded. GPT Live 1.2, voice preferences, exercise generation and the sign-off checks are unchanged. The previous teaching passages and C21 remain available.

Node 24 typecheck and build, the signed device build, the Simulator version picker, Pi backup inventory, deployed module comparison, public readiness and iPhone installation and launch were verified. No voice call was made during release. The next trial should check the effect on mixed answers, question delivery and independent practice.

**Resource integration later on 26 December.** Pi release `20261226T020748Z-8e184d1b8ae9` and Knowledge 1.0 build 2 add [criterion-specific resources](Tutor-Educational-Resources.md). The compiled 0.2.2 teaching policy, GPT Live 1.2 configuration, assessment and transition review match the preceding release. A new eligible lesson can now receive a checked example or explanation alongside observations. An existing subject uses its available resources. New generation requires a new preparation job. Record the Pi release and material edition alongside the Tutor version when comparing sessions across this boundary.

### Tutor 0.2.1

The [teaching passage](../packages/backend/src/tutor-live-teacher.ts) is the only change in teaching from 0.2.0 to 0.2.1. Live checks the learner’s reasoning before agreeing, credits the part that holds and asks for a missing link when the learner is close. It teaches directly when asked. After help it can change a meaningful detail in the learner’s example and leave the decision and justification to them. A spontaneous explanation counts. Live connects the learner’s insight to the goal when closing. There is no required turn count or final quiz.

Both versions share [task notes](../packages/backend/src/tutor-live-notes.ts), exercise generation, the voice journal, timing and [sign-off checks](../packages/backend/src/tutor-session-arc.ts). The [version list](../packages/backend/src/tutor-version.ts) controls routing. The phone sends the exact version for new lessons and uses the server’s saved version for voice. Older clients that omit the version still receive C21. Voice preferences are independent of this choice.

For comparison, use two pairs of fresh, similarly difficult topics and reverse the order in the second pair. Keep the course, teaching settings and voice preferences fixed. Record who made the first independent decision after help, whether feedback identified an unresolved reason and whether the close felt earned. Count a missed opportunity separately from a learner who already demonstrated the skill. Measure learning in the conversations. Build verification alone cannot establish it.

**26 December release.** Pi release `20261226T004432Z-b832d7672e96` and signed iPhone Debug library `1876714893fc` (SHA-256 prefix) include all three choices. The release also includes server support for the app’s existing voice preferences. The default remains GPT Live 1.2 with Marin, natural tone, normal speed and medium response timing. Against `20261226T001102Z-5bd09844bd18`, the C21 policy and planner, 0.2.0 teaching text, task notes, assessment and exercise generation matched. The phone installation and launch were verified. The Simulator picker switched from C21 to 0.2.1 to 0.2.0 and back to C21. No live lesson was run during deployment.

### Reproducing the comparison

| Local Git tag | Pi release | What it preserves |
|---|---|---|
| `tutor-c41-baseline` | `20261221T221652Z-e8d2b22ab18d` | The pre-comparison app and backend at `c6ffedbec82c00642f6b80bc3c93468ee6d851d5`, including source files that were still uncommitted on the working branch. |
| `tutor-voice-comparison-v1` | `20261221T235310Z-1b92e9f5fb89` | The first paired iPhone build and backend. Both selectable versions include the two repairs below. |
| `tutor-voice-comparison-v2` | `20261222T104754Z-b00650e7eefa` | The iPhone and backend with C30 added as a third option. Baseline and Experimental retain their original teaching text. |
| `tutor-c21-restored` | `20261222T120237Z-68c1bfef86d1` | [C21 restored](Tutor-C21-Restoration-2026-12-22.md) as the new default, with the three prior options preserved and a shared written-question display. |

Use `git diff tutor-voice-comparison-v1 tutor-voice-comparison-v2 -- apps/ios/Knowledge packages/backend/src` to inspect the C30 change. To inspect the earlier version separately, use `git worktree add --detach ../Knowledge-C41 tutor-c41-baseline`. These snapshots contain source and documentation. The saved sessions retain the actual objectives, versions, teaching material and settings. Learner records, credentials and uploads stay outside Git.

For comparison with [C41](Tutor-Voice-C41-vs-C31-2026-12-21.md), use **Calculus → Meaning and graphs** in Topic mode with Adaptive practice, Direct feedback, Go a little further, Supplement as needed and automatic board sharing. All four versions use GPT Live 1.2 with the same voice and [GPT-6.1 Terra with medium reasoning](../packages/backend/src/tutor-model.ts) for structured teaching and explicit checks. Keep the settings constant within each pair. A fresh problem of similar difficulty helps distinguish independent work from remembering an answer.

### How the shared repairs work

1. **A revised answer.** An acknowledgment can split a single attempt. The [journal](../packages/backend/src/tutor-live-history.ts) identifies preceding fragments. The [review projection](../packages/backend/src/tutor-progress.ts) checks the owner, session, stream, episode, board, work, prompt and actual question. While a continuation is pending the earlier spoken claim is provisional. A confirmed conflict keeps the affected criterion open for practice. A separate verified construction remains available. Review, proficiency and suggested practice read the same underlying evidence without rewriting the transcript or awarding a grade.
2. **A held sign-off.** A verified ending on a completed lesson can open review once even with a remaining assessment uncertainty. For an early sign-off like C41 with work ahead and an unresolved conflict, the phone waits for quiet audio and displays a single check on the same exercise. It sends no request for a second spoken closing. A visibility receipt lets the next learner contribution refer to that check as supported work. New input cancels a stale repair. The learner can always finish.

## What reaches a voice lesson

1. **At connection**, [Live](../packages/backend/src/tutor-live.ts) gets the current question, givens and workspace. A new lesson opens with the purpose and first task. Problem invites the learner to describe or show their problem. Reconnecting preserves the latest exchange. Both voice paths use GPT Live 1.2.
2. **During the opening**, the [private plan](../packages/backend/src/tutor-live-brief.ts) gives priority to the goal, the active criteria and their complete supporting quotations. A missing excerpt limits what Tutor can claim about the course. Earlier verified work can supply a useful example across a guided handoff. That example earns no credit on the new goal.
3. **While the learner speaks or types**, the [phone](../apps/ios/Knowledge/Cloud/TutorVoice.swift) keeps the next exercise in reserve. In C21 its release leaves room for one timely suggestion about the current answer. The comparison versions share one opportunity between those two messages. Audio repair, changed givens, consent, display and media state have separate handling. A committed follow-up can update the [visible question](../packages/backend/src/tutor-live-question.ts) without changing the assessed task.
4. **During work**, edits and computed counts update the visible facts silently. Filling a tray can represent the starting state. On an eligible grouping task, presenting the finished model allows an exact comparison. Graph context includes the scale, point positions and constraints. Only displayed slopes enter the voice context. A verified match can settle a construction, leaving only any required reasoning still missing. A request for time takes precedence.
5. **After a contribution**, the [journal](../apps/ios/Knowledge/Cloud/TutorLiveJournal.swift) and [review worker](../packages/backend/src/tutor-live-worker.ts) preserve the words, uncertainty and help available at the time. A [supporting visual](../packages/backend/src/tutor-illustration.ts) can identify the specific criteria a clue helped with when the learner responds with that display visible. Highlighting the learner’s own choice alone supplies no clue. A review can suggest one current conflict or missing part while the reply is still due. It cannot initiate speech, move the board or end a call. Late evidence still belongs to the original exercise.
6. **At a transition**, the [delivery check](../packages/backend/src/tutor-guided-handoff.ts) verifies the reserved task, stream and actual speech. A complete question needs no repeat. After a dangling announcement, a verbal repair can supply the missing question. The phone waits for all reference receipts and quiet audio before requesting a spoken correction. A new contribution cancels it. [Closing](../packages/backend/src/tutor-session-arc.ts) independently checks the ending and any unfinished work. Explicit Finish remains available.

## What reaches a text or delegated turn

| Decision | Owner |
|---|---|
| Which instructions and outputs are useful now? | [Teaching request builder](../packages/backend/src/tutor-teaching.ts) selects legal moves, current evidence, allowable actions and one relevant teaching direction. Simple exchanges can omit the entire board format. The app supplies defaults internally, then runs the ordinary binding checks. |
| What does the learner need? | Tutor can clarify, explain, demonstrate, ask one neutral diagnostic question, change the challenge, offer agreed practice or conclude. A corrected transcript does not require a new example. A solved problem can finish after help. |
| What can change on screen? | [Board validation](../packages/backend/src/tutor-board.ts) checks available operations and rendering bounds. A [reference](../packages/backend/src/tutor-progressive.ts) can stand alone. An editable walkthrough retains its separate step, response and reveal checks. A displayed solution is help. |
| What did the learner demonstrate? | The app checks quoted words, deliberate actions and source ownership before saving an observation. Deliberate submissions keep formal assessment. Restricted lessons keep independent verification. [Progress](../packages/backend/src/tutor-proficiency.ts) keeps assistance, separate opportunities, transfer and retention distinct. |
| What could they try later? | [Preparation](../packages/backend/src/tutor-material.ts) can supply an independently checked case for any subject. [Case selection](../packages/backend/src/tutor-application.ts) compares it with recent tasks. The speaking teacher does not need to draft a future exercise for each success. |

## Instruction size

Source comparison for the 21 December 2026 changes. Counts are whitespace-separated words in selected instruction strings. Each row describes a separate path or an included section. They overlap and cannot be added.

| Selection | Audit baseline | Revised |
|---|---:|---:|
| Guided Topic voice policy with illustrations | 399 | 313 |
| English Topic opening instruction | 31 | 27 |
| Full structured teaching for a submitted verbal answer | ≥4,230 | 808 |
| Short verbal exchange | ≥1,002 | 401 |
| General board instructions with activity controls and no edit | 1,219 | 183 |
| Base background observation policy | 1,030 | 456 |

The comparison uses English, direct feedback, adaptive practice and a little extra scope. The text examples use a guided Topic with one current target, a following goal, an ordinary learner explanation and no competing request, prior clue or extra teaching suggestion. The full example allows a new board and assessment. The short example stays verbal. The old text counts cover the blocks identified in the audit before additional directions. The revised text counts include the selected directions. Schemas, input data, shared provider wrappers, retries and later updates are excluded.

These are source measurements. They cannot establish how a lesson sounded or whether outcomes improved. In real sessions, look for a useful first reply after help, pauses respected during edits, correct attribution of clues, fewer already-answered questions and a confirmed next task or ending. A Live receipt establishes delivery only.
