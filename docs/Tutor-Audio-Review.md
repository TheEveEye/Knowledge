# Tutor audio review

A review answers a question from [Tutor Experience](Tutor-Experience.md). What did the learner actually work out, under what conditions, and what remains unclear? A useful observation might say that a learner initially divided run by rise, caught the reversal before a hint, corrected the calculation, and still did not explain how to compare two steepnesses. Another tutor can use that detail to choose the next question.

This first version runs privately alongside the existing Tutor. It does not change the live conversation, the ordinary assessment, learner records, progress, practice, gaps or Recall. There is no cross-session profile.

## What can affect the lesson

Live teaches from the conversation, shared work and course material. It can still respond to a request for help, use verified board information, and move within the chosen topic. Deliberate checks, ordinary text observations and independent practice remain available to planning. A recorded question can count as a recent exercise even when its review fails.

New voice turns no longer start a Terra assessment, including for comparison. The [voice journal](../packages/backend/src/tutor-live-history.ts) saves the transcript, the question it followed, available help, work and revision links. A caption correction uses that snapshot even without an audio recording. A change of question can be verified without a model call. Earlier review results and their correction paths remain available. Planning still excludes them.

**Finish** opens the ordinary recap for both kinds of lesson. It can show the goal, conversation, earlier goals, explicit checks and next practice. A purely spoken exchange can have no highlights. There is no pending grade for those turns.

- **With recording**, **Audio review** runs after the linked lesson finishes and its calls close, subject to capture and provider availability. The recap can show an attributed exchange while the review runs. It previews the first accepted observation when ready. Open **Audio review** for the rest. The observations stay out of proficiency records. A missing track or failed observation leaves a gap.
- **Without recording**, the saved conversation remains available. No automatic voice assessment follows. A deliberate check is still available during the lesson.

Live and the optional Astra observer use API funding. An on-demand overview in an eligible Topic lesson uses the learner’s ChatGPT connection. Neither opening the recap nor reading a saved observation runs a model.

To judge the effect, note the learner's last contribution, the help already available, what Live did next, and what the learner could do afterward. For a missed opportunity, ask what a second observer could have identified **before** Live chose its next move. Keep later insights separate from advice that could have arrived in time.

## Run a short lesson

For development checks, follow [AGENTS.md](../AGENTS.md#verification). When reviewing trial diagnostics, use the [trial review instructions](../AGENTS.md#voice-tutor-trial-reviews) and the [material and delivery guide](Tutor-Material-Diagnostics.md).

1. Open **Study → Tutor** in a subject with prepared material. Use the usual ChatGPT connection for teaching. Select a topic or **Problem**. Under **Session options**, leave **Sources** at **Supplement as needed**. If you have a different version saved, select **Developer settings → Tutor version → Tutor 0.2.3**. The recording switch requires the server API allowance and a voice-eligible lesson.
2. Choose **Start and record**. During internal trials, recording starts enabled for each new eligible voice lesson in every build. Turn off **Session options → Voice → Record for audio review** to skip recording for that lesson. Diagnostics and board video are separate choices.
3. Aim for 3–6 minutes. Use the session menu to inspect **Audio review** during the lesson. Stopping voice closes that call. Reconnecting in the same lesson adds another pair of tracks. A guided change of goal stays in the same review.
4. Choose **Finish** soon after you stop voice. If Tutor already closed the lesson, go directly to **Audio review** in the recap. The review starts when the final linked session has finished and all calls have closed. A gap of five minutes after the last call can end temporary capture.
5. You can leave the screen while the review runs. Return through **Tutor → Recent sessions** and open **Audio review** in the recap. Check the first result before recording several more.

The report shows observations in prose. Open one to read its cited moments, the surrounding exchange and any relevant task or shared work. Times are approximate. New reviews keep written references and timestamps. The temporary audio cannot be played again.

**Run details** shows the model, reasoning effort, instruction version, elapsed processing time, input fingerprint and reported usage when available. The cost estimates one review at list prices.

The observer requests explicit prompt caching with no cache breakpoints. This setting applies only to `tutor_audio_observation`. The encrypted run keeps any reported audio, cache-read and cache-write token counts. A missing count means the provider omitted it. The displayed estimate still uses the short-context calculation and can differ from the billed amount.

Before reading a report, note one moment you want to check. Record the approximate time, what the learner contributed and what Tutor had already supplied. For overlapping speech, note what each speaker said. Compare the report with those notes and the saved conversation.

## What the observer receives

- The API attaches a passive [Live server connection](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live#receive-reflected-audio) to the existing WebRTC session when the consent record and the connection identifiers match. It never opens a second paid voice peer. The iPhone controls its microphone track, the call and visual sharing.
- The API holds separate 24 kHz mono PCM16 microphone and Tutor tracks in memory. It encrypts each batch with the existing credential vault and binds it to the account, subject, lesson, call and chunk. The database receives timing metadata and later the encrypted written evidence. It receives no audio chunks for new lessons.
- The review process reads the linked lesson, including submitted text, Live contributions, task instructions, structured shared work, learning goals, prerequisites, source quotations and prepared teaching material. It preserves corrections and deduplicates entries recovered during a change of goal. Supplemental captions are labeled when the device journal missed an exchange. A duplicate punctuation mark stays in the timeline without breaking the link to a preceding question. A reply that arrived before the new task appeared keeps the support available at the time. For a supporting reference the review receives the original givens. Unsubmitted edits stay out of the review. The evidence view opens a saved overview as a read-only **Reference**.
- The observer gets the current lesson only. Private autosaves, prior grades, earlier lessons, camera and board video, photos, and the diagnostic log are excluded. A structured board can include submitted edits and a stroke count. The review does not save stroke coordinates. A diagram supplied by Tutor is context for its own question. It is never evidence that the learner drew or understood it. Without a confirmed question link, an exact reconstruction of the public drawing from the spoken givens can establish a possible visual reference. Timing uncertainty remains explicit.
- Notebook review is a separate choice, off by default. When explicitly enabled during a recorded lesson, the device keeps up to six settled images of the shared notebook page in memory. Turning it off before finishing clears them. At **Finish** the device can send these images to the same temporary review as the audio. The API checks the lesson, call, sharing interval, displayed question and Finish operation. Missing or unmatched pages are skipped. Matched images go to OpenAI in the same request and may add input tokens. Knowledge saves the moment references and observations without the images. A missed share, faulty diagram or gap in audio cannot establish a learning gap.
- The review process sends one [audio-understanding request](https://developers.openai.com/api/docs/guides/audio-understanding) with both labeled tracks per call and the lesson context to GPT-6.3 Astra at low reasoning effort. This uses the server OpenAI API allowance with `store: false`. There is no automatic switch to a different model or a text-only assessment. The ordinary Tutor keeps its existing connection and funding policy.
- The response contains observations, supporting moment IDs, optional goal links and audio ranges. References must resolve to this lesson. Text-only citations must include a learner contribution. Invalid observations are withheld and counted. A valid empty result is distinct from a failed request. These checks verify links. Compare the supporting exchange with the claim before relying on it.

## Limits and failure handling

The microphone timeline is reconstructed from sample counts and delivery gaps. Tutor audio has provider timestamps. Neither track proves the precise sound played by the phone, and an apparent pause cannot establish ability or confidence. Very close timing should remain uncertain. A snapshot of a graph shows its state without proving the exact instant an edit happened.

A single request is limited to 64 MiB of decoded audio across both tracks, about 11 minutes 39 seconds at the capture rate. Keep total voice time under 11 minutes. The review also checks individual attachments and context size. If the full input will not fit, it skips inference and releases the temporary media. It never silently drops a call or truncates the lesson to fit.

A missing track, a broken attachment or an incomplete capture leaves the review unavailable. Capture also stops at 64 calls, 128 MiB of encrypted media for a lesson or 256 MiB across the API process. Teaching can continue. A capture failure never repeats the voice handshake. An interrupted or uncertain observation never leads to a second automatic request.

## Retention and deletion

The API discards the encrypted media as it prepares the single observation request. It releases the request data after the attempt succeeds or fails. A recording never becomes available for playback or another run. A restart loses the temporary audio, and an unfinished capture expires after five minutes idle or thirty minutes total. The cleanup timer checks every fifteen seconds. If the process crashes, stale calls and leases resolve to an incomplete or failed review.

The encrypted written review, evidence, timestamps and processing details remain available for up to seven days from the start of the opted-in lesson. The API denies access at expiry and prunes expired records at startup and hourly. The backup archive excludes temporary recording, call and audio-part rows. The ordinary lesson, diagnostics and provider usage accounting have separate lifetimes.

Use **Delete** in **Audio review** to revoke capture for the whole linked lesson and remove its temporary data and review. This works during the lesson too. The review process checks ownership and expiry again just before dispatch. Knowledge cannot recall a request already delivered to OpenAI. Local retention does not determine the provider’s own data handling.

Older reviews retain their original expiry. Their existing audio remains available to the owning account in authenticated short clips. Where eligible, **Run again** requests a paid replay of that earlier sealed input after confirmation. A revision check prevents double submission.

## Implementation boundary

[Capture](../packages/backend/src/tutor-recording-capture.ts), [the memory buffer](../packages/backend/src/tutor-recording-buffer.ts) and [track rendering](../packages/backend/src/tutor-recording-media.ts) are independent of [lesson context](../packages/backend/src/tutor-recording-context.ts). The [observer](../packages/backend/src/tutor-audio-observer.ts) owns the model choice, instructions and response contract. The [worker](../packages/backend/src/tutor-recording-worker.ts) owns eligibility, leasing and publication. The [recording service](../packages/backend/src/tutor-recordings.ts) owns access, replay, playback and deletion. The owning API runs the review loop for new lessons. The separate worker serves older database-backed reviews.

Keep later comparisons separate. First check whether the evidence is complete, attributed to the right speaker, specific about assistance, faithful to changes of mind, and useful for choosing a follow-up. Record a missed detail or a counterexample in words. No conversion to a score or mastery category is needed.
