# Live Tutor feasibility

[Prototype architecture](README.md#tutor-decisions) · 20 December 2026, with later notes

The early prototype queued background assessments during voice calls. [Current Tutor](../Tutor-Instructions.md#what-reaches-a-voice-lesson) journals new voice contributions and keeps [optional audio review](../Tutor-Audio-Review.md) separate. See [the app guide](../../apps/ios/README.md#tutor) for current board sharing and consent controls.

Knowledge now has a native prototype for live conversation, optional board video and concurrent backend work. The API review informed the design below. The first phone session with the revised architecture covered conversation and a goal change. Drawing, camera use and complex reasoning still need separate evaluation.

## Required live model

Use [GPT-Live-1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) for the live Tutor conversation. Set `session.model` to `gpt-live-1.2` on the server for initial and replacement sessions, independently of the models used for Voice Recall, subject chat and delegated reasoning. Never fall back to GPT-Realtime, an older Live model or an automatically selected alias. If the required model is unavailable, keep the student's work, report that live tutoring is unavailable and offer a retry with the same model.

Negotiate video in the initial WebRTC offer so the student can switch on board sharing without restarting the conversation. Begin sending images only when the student chooses to share. If sharing stops or fails, tell the student and the model that the view is no longer live. Keep the same model for voice and continue sending permitted interaction updates. [WebRTC video and sharing controls](https://developers.openai.com/api/docs/guides/voice-webrtc#share-video).

## What Knowledge already has

| Experience | Current code | What it provides |
|---|---|---|
| Voice Recall | [Session creation](../../packages/backend/src/ai.ts) and [native audio](../../apps/ios/Knowledge/Cloud/NativeRecallAudio.swift) | `gpt-realtime-2.1-mini` over native WebRTC. The server manages assessment, selective text-model verification and playback around a Recall question. |
| Help within Recall | [Voice actions](../../packages/backend/src/recall-voice.ts) and [presentation](../../apps/ios/Knowledge/Cloud/CloudRecallVoice.swift) | Hints, explanations, steps, flows, comparisons and a short assisted understanding check. [Voice Recall](../Voice-Recall.md) describes the distinction between practice and the original grade. |
| Ask about this subject | [WebRTC connection](../../apps/api/src/subject-voice.ts), [chat session](../../apps/ios/Knowledge/Cloud/CloudChatSession.swift) and [subject lookup](../../packages/backend/src/chat.ts) | The voice path uses `gpt-live-1` through WebKit with video off. The app delegates read-only queries using conversation text. The server funds the Live connection separately from the chat model used for lookups. |
| Curriculum | [Objective design](../../packages/backend/src/objectives-design.ts) and [concept map](../../apps/ios/Knowledge/Cloud/CloudConceptMapView.swift) | Verified objectives, criteria, evidence and suggested prerequisites. These describe what a student could learn. |
| Tutor | [Server configuration](../../packages/backend/src/tutor-live.ts), [native peer](../../apps/ios/Knowledge/Cloud/TutorLiveTransport.swift) and [session](../../packages/backend/src/tutor.ts) | Pins `gpt-live-1.2` for voice, records confirmed evidence against a verified objective and reopens saved work. |

Keep the two existing voice experiences intact. A model change alone would leave the subject chat's audio-only connection, text-only lookup and subject-wide retrieval unchanged.

## What the Live API supports

GPT-Live-1.2 can listen, speak and process incoming video while work is delegated. A WebRTC offer can include microphone audio and a send-only H.264 video track. A screen or canvas can supply the video. An audio-only offer requires a new session to add video. [Getting started with GPT-Live](https://developers.openai.com/api/docs/guides/live) and [WebRTC video](https://developers.openai.com/api/docs/guides/voice-webrtc#share-video).

Incoming frames are sampled and resized. Quick changes and small symbols may be missed. OpenAI also reports that the model can describe an unperformed step as complete. Its public voice and video benchmarks give no accuracy figure for diagnosing a student's mathematical reasoning. [OpenAI's evaluations and limitations](https://openai.com/index/introducing-gpt-live-1-2/).

The voice model requests backend help. The application executes custom actions and decides what to display and record. Neither delegation mode hands the backend a continuous video feed. Managed Responses delegation can include up to eight sampled frames per delegation. With client delegation the application must supply any needed image, state and transcript itself. [Delegation and visual context](https://developers.openai.com/api/docs/guides/live-delegation#add-images-and-visual-context).

## Division of work

| Owner | Work that runs during the conversation |
|---|---|
| Device | Draw the board, play audio, deliver chosen media and send contributions from both speakers in order. Match replies to the current work. |
| GPT-Live-1.2 | Lead the conversation. Explain, follow references such as “this line”, handle interruptions and offer one clear next question or action. Give the student time to think. |
| Knowledge API | Own the verified goal, current task, permissions and durable history. Validate changes to the board and explicit submissions. |
| Background worker | Check eligible contributions against the original question, criteria, help and work. Publish supported observations separately from lesson changes. |

At connection, the [brief](../../packages/backend/src/tutor-live-brief.ts) supplies the goal, verified material, recent context, relevant help and teaching preferences. Live handles ordinary answers, clarification, teaching and the prepared sequence. Knowledge reserves [client delegation](https://developers.openai.com/api/docs/guides/live-delegation) for work such as matching a new problem, accepting separate practice, external lookup, formal verification and explicit controls. The [native bridge](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) handles repeated signals for one exchange. A visual request can proceed from the saved words alone. There is no separate server connection to the Live conversation.

The peer negotiates a single send-only H.264 slot. **Automatically share board video** is an opt-in preference for the current device, account and server. When it is on, the [video sender](../../apps/ios/Knowledge/Cloud/TutorLiveVideo.swift) can attach to a visible graph, sketchpad or board with ink in an active voice lesson. The renderer draws the board alone, excluding other app content and system UI. Visibility changes drop the previous source and its buffers. Stopping sharing explicitly prevents automatic restart for that call. Camera and photo sharing always require a separate learner action. [Media capture](../../apps/ios/Knowledge/Cloud/TutorMedia.swift) hands the sender only oriented, downsampled pixels. Earlier frames can remain in the Live session context. A new outbound byte count confirms traffic, without guaranteeing that the model interpreted any particular frame.

Exact edits still travel separately. The [graph sampler](../../packages/backend/src/tutor-graph-ink.ts) converts saved strokes to approximate positions on the visible axes. It never joins strokes across empty space. A visible line crossing zero gives the sampler a possible center for comparing heights at equal distances. The phone shares readings only during the matching board broadcast, and a learner event can identify the shared board for the background reviewer. Measurements can clarify a reference, never prove understanding. The reviewer receives no pixels. Live should watch quietly while the student draws, refer to concrete features when asked and ask for clarification when it cannot read the work.

The voice session uses client delegation and medium speech eagerness. A fresh lesson uses a trusted [speak-first instruction](https://developers.openai.com/api/docs/guides/live-conversations#greet-before-the-caller-speaks) to open with a short preview and one task. Course text stays in a user message. There is no separate greeting request. A single microphone button controls muting. The call shows the shared work and media controls. Streaming captions stay out of the workspace.

### Time to first speech

The [opening](../../packages/backend/src/tutor-live.ts) separates a short instruction to speak first from the topic, purpose and first task. While Live connects, the phone can show the checked lesson preview. The first meaningful words, typed question or teaching request release the current course material silently. The phone holds the next exercise until the learner contributes to this one, including after a reconnect. A change of task or call discards outstanding context. This follows [OpenAI's greeting guidance](https://developers.openai.com/api/docs/guides/live-conversations#greet-before-the-caller-speaks). The effect on time to audible speech needs a device measurement.

After an explicit voice tap, the [transport](../../apps/ios/Knowledge/Cloud/TutorLiveTransport.swift) can gather local network candidates for empty media slots while Knowledge opens the lesson. This requires existing microphone permission. The app drops abandoned preparation and waits for a valid lesson before sending an offer. The server verifies the active goal and reads its evidence in one snapshot, releases the database connection, then contacts Live once. It skips unrelated review and recap queries. Neither browsing nor a failed local preparation starts a paid session.

The client records elapsed milliseconds from the tap. Compare lesson readiness, the offer, receipt of the server answer, Live readiness and the first tutor transcript. Server planning and admission durations are components of the handshake. The first nonzero audio energy sample is approximate and can be absent, for example when muted or when receiver statistics are unavailable. It shows incoming media activity, without recording audio or measuring the speaker.

Tutor uses the [pre-negotiated channel option](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp#pre-negotiate-a-data-channel) when the lesson advertises the expected ID. The native peer reserves the events channel before its offer and the server passes that ID to Live in the transport object. With an older server the client discards the local preparation and uses an ordinary channel before sending any request. This leaves Recall and subject chat unchanged. No process-wide WebRTC flags are enabled.

### Keeping a lesson moving

The phone prevents automatic locking while a voice call is active and restores the previous idle timer setting on exit. Locking the phone manually or leaving the app still stops voice. A fast reconnect can reuse a running WebRTC audio unit without a second start callback. The transport also accepts an active audio session, a connected peer, emitted receiver samples and outgoing audio packets when the microphone is enabled. This check runs independently of diagnostics.

For a fresh guided lesson, keep the topic with the first exercise even when there is no second exercise. A bare heading can sound like a clipped introduction. For a short English topic name found in the course, the server supplies a complete opening sentence as quoted lesson data. Otherwise Live should greet the learner and introduce the goal in one sentence in the lesson language. The first question still comes from the prepared exercise. Problem mode opens by inviting the learner to describe or show their own problem.

Request the greeting only when creating the session. A second [instruction during speech](https://developers.openai.com/api/docs/guides/live-conversations#deliver-a-disclosure) can interrupt the opening. The phone may still be receiving silent packets while Live prepares the greeting. With diagnostics enabled, receiver statistics record the first incoming signal without prompting Live. If the opening transcript has not arrived after 12 seconds on the same turn, the phone offers an on-screen hint. The learner decides whether to ask for a repeat.

A pristine lesson may reuse its verified launch plan. The initial request contains the purpose, task and visible workspace, including graph geometry where applicable. When an older server leaves out that workspace, the phone supplies it with the plan. Compare server planning time and first inbound energy on real calls. A shorter planning phase alone cannot establish a faster audible greeting.

The [topic planner](../../packages/backend/src/tutor-topic-guide.ts) follows the learner's current evidence, shared material, explicit links and placement in the selected topic. It can supply up to three related ideas beyond the starting goal. Only the first gets a reserved prompt. The rest provide context for a natural transition and are reconsidered within that outline when the lesson advances. A long explanation or pause does not expire an otherwise valid question.

The [phone](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) shares one optional suggestion across local interpretation, the saved exchange and background review. Missed audio and a proposed exception can need attention before the sentence ends. Other checks wait for the full contribution. The learner can retract an idea, keep thinking or redirect the lesson. Control and display receipts remain separate. A failed transition can get one continuation on the same connection. No suggestion submits an answer for the student.

The [lesson plan](../../packages/backend/src/tutor-live-brief.ts) protects the goal and complete source excerpts ahead of optional advice. The [dialogue policy](../../packages/backend/src/tutor-dialogue.ts) separates a request for harder work from difficulty understanding the question. A same-skill case can take priority over a reserved transition when the learner asks for another example. A new task, newer reply or media change can invalidate the suggestion. A response that only repeats a supplied fact cannot establish learning. A new explanation in the same reply can still count.

Live can accept a student's own way of checking understanding. For instance, a request to design a check may elicit an imperative such as “Explain it without using that word.” The [assessor](../../packages/backend/src/tutor-live-assessment.ts) can evaluate what this proposed check would show. It still requires a source-supported inference. Volunteered reasoning can support an observation without establishing transfer on an unrelated task.

### Ending the lesson

When a different stream cut off a sentence on the final exercise, the learner can ask to hear the rest. The server recognizes a short resume request followed by the continuation and the exact closing line. That request supplies no assessment evidence. The usual stream, revision, task and playback checks still apply.

The [session arc](../../packages/backend/src/tutor-session-arc.ts) distinguishes a question, a useful synthesis and a final spoken conclusion. The [controller](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) waits for the server receipt for the settled reply before deciding whether a follow-up is missing. A summary on the last idea may instead need one explicit closing line. The app supplies its reference as untrusted context, waits for acknowledgment and sends one fixed instruction. A status question, active task or stale receipt cannot end the lesson.

The phone sends a complete localized sign-off for verification immediately. The same saved tutor turn must still match the active task, stream, phrase revision and local work. An explicit whole-lesson ending can close a guided session with unused outline entries. Those entries earn no credit. The app waits for advancing audio samples with low energy. Interruption, editing, a change of scene or loss of the audio connection cancels the transition. A stalled stream cannot establish silence. The student can finish manually. Progress polling never tells Live to speak or closes a session. The grouped recap uses active evidence, so withdrawn observations no longer appear as achievements.

Startup diagnostics distinguish the local offer, remote answer, initial context size, session readiness, first incoming packets, jitter-buffer output, nonzero audio energy and first transcript. Compare the time from the tap and the time from readiness separately. None measures when the student heard the speaker.

An unambiguous acceptance of a named visual can request the actual board. If a spoken invitation cannot be matched to the specific next goal, Live can continue on the current objective or clarify. Only the server can confirm a goal change. On an unedited spoken prompt, **Hint**, **Explain** and **New example** go to the existing call. New work on an interactive board still needs a validated activity.

### From conversation to evidence

This section records the earlier background review pipeline. The [API guide](../../apps/api/README.md#tutor) describes support for existing reviews.

The assessor considers up to six meaningful prior contributions within the last 18 messages of one exercise and stream. Whole acknowledgments consume no answer slots. A combined finding needs a new contribution plus the original learner quotations for the missing pieces of the same criterion. It counts once as practice. Correcting or removing a cited piece invalidates the combined finding. Other parts demonstrated directly in that turn remain available.

The review separates the part already shown from what is still open. An independent example can demonstrate an application even if Tutor supplied the definition. It cannot establish independent recall of that definition. A solution, mapping or decisive step supplied by Tutor still counts as help. Later help on the same exercise preserves an earlier independent demonstration unless the learner supplies contrary evidence.

The assessor can describe the reasoning in the learner's cited words for each demonstrated criterion. The five options are explanation, application, differentiation, integration and evaluation. An unclear contribution gets no label. This information guides possible follow-ups without changing a grade, adding a model request or requiring every learner to complete a sequence.

While the answer is still current, a material conflict or one unresolved part can inform a silent suggestion. The app checks the stream, learner turn, board, draft and whether Tutor has already responded. Routine assessment labels remain in the learning record. A late review can update that record without restarting the exchange.

An application of an earlier concept can produce a separate observation on its own objective. The worker verifies the handoff chain and current source proof before assessment and again at publication. The learner must apply the concept in the new answer. Naming it is insufficient. The answer remains in the session where it was given. Students can remove an individual application from its review.

[Follow-up selection](../../packages/backend/src/tutor-practice.ts) checks all verified steps once pending reviews finish. A demonstrated difficulty, an unfinished explanation or a solution that needed help takes priority over repeating a successful exercise. Opening an older review never reruns inference.

The [active question](../../packages/backend/src/tutor-live-question.ts) stays attached through incomplete hints, brief listening sounds and feedback. The original conversation still supplies context for assistance. A transcript correction invalidates affected reviews. If a reserved question was delivered without a confirmed switch, its answer cannot be attributed to the old objective. Repeated wording, a hesitation or a complaint by itself establishes no gap.

1. The [transcript](../../apps/ios/Knowledge/Cloud/TutorLiveTranscript.swift) groups fragments by speaker and tracks revisions. An idle flush helps save the last contribution in a pause. Speech continues independently. The [journal](../../apps/ios/Knowledge/Cloud/TutorLiveJournal.swift) queues these contributions and typed messages in memory. An app exit can lose unsaved words.
2. The voice handshake returns a scoped token for authenticated writes. Each write has a stable operation ID so the device can recover its receipt after an interrupted request. The [history service](../../packages/backend/src/tutor-live-history.ts) commits a turn and any eligible review together. The receipt confirms storage. A failed save leaves the device unable to confirm those words or use them to change goals.
3. The [worker](../../packages/backend/src/tutor-live-worker.ts) processes reviews in lesson order. The [assessor](../../packages/backend/src/tutor-live-assessment.ts) can record ungraded evidence or find too little support. Ambiguous speech and answers that depend on unseen pixels cannot establish independent understanding. If a dispatched check fails, the answer can remain saved without assessment. A provider request with an uncertain outcome is never automatically repeated.
4. The device reads progress separately. A short, silent suggestion can guide a later question only while the same contribution and task are current. A review cannot speak, replace a board, move the lesson or issue a grade. A deliberate answer or work check follows the separate teaching path.

GPT-6.1 Terra Medium handles automatic reviews on the lesson’s selected ChatGPT connection. They never switch to API funding. Live voice itself requires the server’s paid API allowance. Delegated teaching and explicit checks use Terra Medium on the selected teaching connection.

The [review status](../../packages/backend/src/tutor-live-recovery.ts) separates confirmed allowance failures from throttling, disconnections, timeouts and unknown causes. No raw provider error is stored with the assessment. A finished review may offer a confirmed retry of unresolved technical failures on the learner's currently selected ChatGPT account. The batch excludes completed and invalidated assessments. There is no automatic replay.

When two voices overlap, a complete later sentence can still identify the next question or the exact closing line. The journal includes that verbatim suffix only for ordered Tutor speech and marks the end of the overlap. The server checks the phrase, stream and intervening speech. A verified closing still requires quiet playback. A separate, unambiguous learner command such as “Close the session” takes the same route as **Finish** and saves pending words without waiting for another response. Student uncertainty stays independent. If the task cannot be confirmed, the device must not reassign the answer to an earlier goal.

The [transcript](../../apps/ios/Knowledge/Cloud/TutorLiveTranscript.swift) keeps a continuing student sentence on its original phrase ID through a brief acknowledgment. The tutor's exact words stay separate. A real hint, a question or ambiguous timing prevents treating assisted work as an independent continuation. The server also excludes a tightly timed orphan fragment from separate assessment. No new silence threshold gates the conversation.

In the other direction, a short learner acknowledgment enclosed by continuing tutor speech stays with that tutor turn as a separate annotation. The learner's words remain visible in Conversation. A correction or request cancels that interpretation. If fragments have already been saved separately, the question selector can recover a single question across a tightly timed acknowledgment. The server checks its complete wording against any reserved task and keeps the original transcript versions for invalidation.

The [continuation rules](../../packages/backend/src/tutor-live-continuation.ts) bind a reconnect to the last saved learner turn through the Live receipt. Only the first clear continuation of that verbal task can join it. A question word may begin a subordinate clause. A direct question, command, correction, changed board, unrelated lesson, withdrawn observation or existing assessment finding prevents the join. The clocks of the two calls are independent. The server uses the original save time to limit recovery to two minutes and permits only speech starting within the first 30 seconds of the new connection. The combined words can support a positive observation or partial evidence, without cross-topic credit, transfer or diagnosis.

The closing check considers the timing and wording of the sign-off separately from the assessability of the preceding answer. A clean ending can authorize the normal playback check while a preceding answer stays uncertain. After a checked construction or positive evidence on the final objective, a verified recap and sign-off can leave additional practice graphs unused. The phone may retire an unmatched delegation overtaken by that same closing reply. A disputed ending, later speech, an actual unresolved control request or a stale receipt still prevents automatic navigation.

The phone can preserve a substantive answer when only the last 300 ms overlap a brief confirmation. It checks the entire overlap as more words arrive. Overlapping instructions and hints remain ambiguous. A split acknowledgment can also be grouped while the learner continues speaking. For a single uncertain overlap in the last 800 ms, only complete sentences wholly before it can supply evidence. After a hesitation overlaps a brief aside or hint, a separately timed answer to the same verified question can qualify with any help preserved. Recovered speech cannot establish transfer or a diagnosis.

The [handoff](../../packages/backend/src/tutor-guided-handoff.ts) keeps up to three complete introductory sentences from the same verified exchange. The question stays separate. Only the current exercise can inherit this explanation. A definition can help with recall while leaving the student's own example open for assessment.

At a topic boundary the server compares both source-backed objectives. Feedback that clearly belongs to the previous topic cannot mark the new answer as helped solely because of shared vocabulary. The assessor still receives the full explanation to check for genuine clues.

The [connection policy](../../packages/backend/src/tutor-connections.ts) can suggest one final comparison when related ideas have been discussed. An earlier volunteered comparison can make another prompt unnecessary without establishing credit. The phone can flag an explicit request for orientation, an incomplete answer or a possible comparison during speech. The [teaching check](../../packages/backend/src/tutor-live-focus.ts) derives any unmet request from the current exercise in conversational order. An earlier offer cannot switch the board when the student needs help, asked for a visual or gave a result where a reason or expression was requested. Tutor should respond on the current exercise and give the learner a chance to use the idea. Explicit skip and finish remain available. These checks do not assign grades.

If Live asks the complete reserved verbal question after an unanswered exercise, the backend can follow it on the same stream. The previous spoken task must be identifiable, the timing ordered and the workspace unchanged. Silence alone does nothing. Pending transitions block assessment against the old objective even after a rephrasing. An assessment arriving after the question was spoken cannot move it back to the previous goal.

[Review language](../../packages/backend/src/tutor-language.ts) follows explicit requests, then the conversation and the course. Local checks cover English, German, Spanish, French, Italian and Portuguese. A mismatch can yield a less specific summary. The fallback keeps the saved student quotation, assessment and help history. Displaying an older observation does not rewrite it or request another model response.

The [assessment rules](../../packages/backend/src/tutor-live-assessment.ts) filter acknowledgments, controls, information requests, echoes and uncertain timing. A brief substantive answer can qualify. Partial evidence can guide a follow-up without satisfying the entire criterion. A tentative difficulty requires evidence after an actual follow-up question. Uncertainty about an overlap applies to that exchange and must expire at a new clear question. The app can miss paraphrased hints, mishear speech or send context too late to shape the next reply. No review can retract words the student already heard.

### First phone session with background assessment

The [earlier Sleep review](Tutor-Experience-Review-2026-12-20.md) documented a 32.67 second gap from accepting a goal to the first transcript fragment of the next prompt. There was another learner utterance in between. In the first run with the new architecture, the corresponding handoff took 2.49 seconds to the first word on the same connection. The app committed the choice without a teaching model request. The first saved explanation received an unassisted observation 4.83 seconds after it was queued, while the conversation continued. These timings describe specific events. Transcript receipt times cannot establish exact audio playback latency.

The same session exposed a later missed acceptance, fragmented speaker changes, excessive checks of a question and a lesson that stopped after stating a fact. The revisions above address these separately. A successful goal change alone cannot establish that the lesson is coherent or that the remaining turns were assessed correctly.

### Evaluating Decisions

The prototype does not call the [Decisions API](https://developers.openai.com/api/docs/guides/decisions). A future comparison could ask for one choice per active criterion, distinguishing a clear demonstration, partial evidence, an explicit contradiction, insufficient information and an ambiguous transcript. The app already knows which clues were visible. Keep assistance independent of the model's confidence.

The [native Live integration](https://developers.openai.com/api/docs/guides/decisions-voice) can trigger evaluations during speech. For a durable learning record, prefer a complete contribution matched to its exact work and task. Draft transcript fragments can change. Escalate ambiguous or open-ended judgments to the teaching model. Reserve generation for a new activity, explanatory feedback or a complex correction. Verify funding separately before enabling a new endpoint.

### Interruptions and consent

The [controller](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) keeps a transcript correction tied to its original question and work. A replacement retires the earlier review. **Conversation → Correct transcript** reopens the latest eligible contribution as an editable draft and withdraws its interpretation. The original turn remains in lesson history for auditing.

For delegated teaching actions the server returns a sealed proposal tied to the account, lesson version, transcript, board and exact work. The app commits it only while those still match. Committing a prepared proposal needs no more inference. A correction during commit can restore the previous prompt, work, assistance and detour.

In a new guided Topic session, the learner selects a scope once. The [planner](../../packages/backend/src/tutor-topic-guide.ts) selects a different related concept and prepares one verified task ahead. Live can ask that next question directly. A [handoff](../../packages/backend/src/tutor-guided-handoff.ts) must match the delivered words, stream, task, source proofs and current revision. The device keeps early answers and avoids replaying an already spoken question. An interactive board appears only after confirmation. A review has no power to initiate a handoff. A [grouped review](../../packages/backend/src/tutor-topic-summary.ts) joins only verified links in that lesson.

The phone and server share a stable transition ID. The server verifies the delivery separately, including the task, speech order and mathematical givens. [Neutral introductions and bounded paraphrases](../../packages/backend/src/tutor-transition-language.ts) can preserve a question. An announcement only authorizes presentation of the prepared exercise. The active transition keeps its original participation and delivery record beyond the rolling transcript. The phone can acknowledge it on a later journal write. One repair opportunity belongs to the transition. A delayed grade cannot initiate another one.

If a student replies before confirmation, the [review queue](../../packages/backend/src/tutor-transition-review.ts) can recover eligible statements when the destination objective opens. The original turn remains the source of the answer and prior assistance. A later explanation is never evidence for the earlier answer. The queue is linked to the new objective and cannot generate speech. Ambiguous turns remain in the conversation.

Earlier sessions can still use their specific next-goal invitation. An isolated acknowledgment cannot change goals. A longer prerequisite exercise requires agreement. The planner cannot extend the chosen topic or source set on its own.

Explicit commands to disconnect, mute or stop sharing take effect when the app recognizes them in incoming transcript text, even without a delegation. The app cannot guarantee that the live transcript is immediate or accurate. The native controls remain available for direct control.

The [plot planner](../../packages/backend/src/tutor-math-visual.ts) derives a bounded domain from checked curve data or a complete supported definition. It prepares the current exercise and the next reserved exercise without a model request. The phone renders server-sampled geometry and sends the selected point on gesture completion. A secant has no line at a zero step. The server recomputes the allowed point before it uses the edit. A ready graph can travel with the original caption receipt. Other visual requests retain the same visibility and cancellation checks.

### Optional post-lesson observation

[Tutor audio review](../Tutor-Audio-Review.md) uses a passive server connection to the opted-in Live session. It preserves separate microphone and Tutor tracks through reconnects. After the lesson closes, a worker supplies the audio, captions, task and course context to a single observer. Its observations stay separate from the live decisions, grades and progress records. Recording requires its own consent for each new lesson, even with diagnostics enabled.

### Diagnostics

Startup events distinguish the local offer, the server reply, peer and data channel readiness, the audio unit, first packets in either direction, incoming energy and the first words. End events distinguish a provider closure, network or channel loss, an audio interruption and local suspension. The app checks whether a temporarily disconnected peer has recovered before ending the call. A new paid connection always needs a deliberate action.

For teaching issues, compare the question version on an assessment with its spoken task and the confirmed handoff. The phone records the order of quiet teaching cues, their acknowledgment and further tutor output. An acknowledgment establishes context delivery only. The transcript shows whether the next question actually changed.

When diagnostics are enabled the student can say “flag this moment” or select the same action from the session menu. A marker records its time, board and revision. It never grants permission to capture. For ordinary Live exchanges, the timeline can show the gap between speakers and whether a contribution was saved or queued. For delegated teaching it also tracks the device's request-to-update time and the first Tutor transcript after a matching update. An early acknowledgment cannot substitute for that later response. None of these measurements establishes the exact time someone heard audio.

The iOS prototype enables capture by default for each new Tutor session. **Session options → Session diagnostics** turns it off for the next session. **Session → Diagnostics** can start or stop it during a lesson. Resuming a session preserves its existing capture choice. Stored events include both Live transcripts, interruptions, submitted text, changes to shared work, board content, proposed responses and observable decisions. No raw audio, video, SDP, credentials or private model reasoning is stored in this log. Transcript timing estimates the gap between speech events. The request, preparation and presentation times isolate other parts of the interaction. A sent command or transcript cannot prove which sounds reached the learner.

The [diagnostic service](../../packages/backend/src/tutor-diagnostics.ts) encrypts event batches for the owning account and session. A capture lasts at most seven days. It stops when the lesson ends. A short grace period lets already collected events finish uploading. Deleting a log revokes its capture and clears earlier batches for that session. Stopping capture keeps prior batches available until expiry. Diagnostics are separate from ordinary lesson history, work, observations and submitted turns. The student can share a transcript or timeline explicitly through the system share sheet. A shared copy lives outside Knowledge’s retention policy.

### Keeping the board and conversation together

The [client](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) keeps the graded exercise separate from supporting visuals. A learner request or a clear announcement by Live can start a [visual request](../../packages/backend/src/tutor-illustration.ts) after the matching phrase is saved. The phone checks the whole utterance, so asking for clarification before requesting a graph still works. A reserved transition uses the existing lesson handoff. The supporting visual cannot advance that handoff.

The app records preparation and visibility separately, with the time from the request to the first visible layout. A graph receipt comes from the plot area. Live receives the displayed data silently. If a reply is due, the phone waits for the receipt acknowledgment and checks the turn and surface again. Stale results are discarded. The learner can reopen a previous visual or the original exercise in the same call. Visible supporting data can inform assessment, while reading a displayed value or editing a supporting diagram alone cannot demonstrate the assigned skill.

The final guided review follows the actual committed sequence and includes every objective, including steps with no current finding. The shorter spoken closing can focus on the most useful takeaway. A classroom discussion can provide evidence on a verified criterion even if the starter prompt has no assigned construction.

1. The backend proposes a bounded action such as showing a graph or highlighting an interval. The app validates it against the current task and renders a native component. Wait for the app to report that the change is visible before referring to it in speech.
2. The board updates locally throughout a drag. Send concise summaries of meaningful changes to Live and exact coordinates to the backend. Keep the final submitted state distinct from exploration. Preserve whether each mark came from the tutor or student.
3. Bind each check to the session, task, attempt, board revision and allowed sources. Discard superseded evidence. A valid late observation can inform the earlier goal after the learner moves on. Its guidance expires when the task changes.
4. For handwriting that cannot be represented structurally, use a selected, legible crop with permission. Ask for clarification when a sign or exponent is uncertain. Continue with voice, text and structured controls if video is unavailable.

Live can respond before it has absorbed a context update. Interrupting speech also leaves delegated work running unless the application cancels or discards it. Keep board presentation, audio actually played and backend work as separate events. [Session timing](https://developers.openai.com/api/docs/guides/live-conversations#understand-when-context-reaches-the-model) and [UI context](https://developers.openai.com/api/docs/guides/live-delegation#share-ui-context).

### Restricting answers to selected sources

In ordinary practice, explain missing foundations from general knowledge and identify supplemental teaching when attribution matters. Keep course claims and assessment criteria tied to the assigned material.

For a restricted session, the server should authorize a source set for the student and assignment. Apply it to initial context, retrieval, objectives, history, visual content and later tool calls. Rebuild claims from allowed passages when a merged concept includes other documents. Treat a student's drawing as work to interpret, never as authority to widen the allowed materials. Start a fresh restricted context when moving from unrestricted practice. Stopping video alone leaves earlier images in context. [Sharing controls](https://developers.openai.com/api/docs/guides/voice-webrtc#keep-the-conversation-in-sync).

An instruction cannot switch off a model's general knowledge. Checking a transcript after playback cannot prevent an unsupported explanation reaching a student. For strict work, use application-controlled delivery of source-checked teaching text and visuals. Prefer verified text or speech rendered from approved wording when exact delivery matters. Withhold an answer if the source cannot support it or the check fails. Expect a delay and measure it separately. [Checking speech before playback](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live#check-speech-before-playback).

## Proposed first lesson

**Goal** — Explain why translating a line vertically preserves its slope.

The student sees a line through (0, 0) and (2, 6). They say the slope is three because they divided six by two. That answer fits both sound reasoning and a shortcut that works only through the origin. Tutor asks them to draw a parallel line starting at (0, 4) and explain their choice.

The app renders the drag locally. The server can check whether the point at x = 2 ends at y = 10 while the conversation continues. If the student selects (2, 10) and calls the slope five, the construction is correct and the explanation needs investigation. Ask what changed between the two points. A new task involving two filling tanks can reveal whether the reasoning transfers without the graph.

### What would establish reliability

Use `gpt-live-1.2` in both conditions. Compare a lesson with voice and exact board events to the same kind of lesson with video added. Use a real device and the Pi. Keep the task, backend model and reasoning settings comparable. Distinguish the effect of video on interpretation from its effect on latency and rendering. Repeat across sessions and report counts, typical times and slow cases. These are proposed measures, with no results yet.

| Question | Evidence to examine |
|---|---|
| Does the tutor understand the student? | Human review of mathematical correctness, whether it distinguishes a slip from a misconception, accepts valid alternate reasoning and asks a useful next question. |
| Does video help? | Correct references to gestures and handwritten details, missed corrections and unnecessary interruptions compared with structured events alone. |
| Does the interaction stay responsive? | Time from an edit to visible drawing, time from the end of a request to the first useful spoken response, backend completion time, audio gaps, rendering stalls and device heat. |
| Do all three parts agree? | Whether the visible revision, spoken explanation, prior hints and saved observation refer to the same attempt, including after an interruption. |
| Can restricted practice be trusted? | Review what actually reached the student as speech, text and visuals. Any unsupported teaching or credit from a disallowed source blocks release of strict mode. |

If video adds little for a structured graph, leave it off until someone wants to point or draw. If the voice model struggles with a diagnosis, route that judgment through the backend and keep the live conversation focused on clarifying the student's reasoning. If a checked answer is delayed, preserve the board and let the student continue thinking.

OpenAI's [voice evaluation guide](https://developers.openai.com/cookbook/examples/audio/voice_agent_evaluation) describes why the spoken result and the final application state both matter. Account for voice, video and separate teaching requests when planning a funded session. [Cost details](https://developers.openai.com/api/docs/guides/voice-latency-cost?api=live).
