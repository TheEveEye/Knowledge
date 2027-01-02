# Tutor audio review

A review answers a question from [Tutor Experience](Tutor-Experience.md). What did the learner actually work out, under what conditions, and what remains unclear? A useful observation might say that a learner initially divided run by rise, caught the reversal before a hint, corrected the calculation, and still did not explain how to compare two steepnesses. Another tutor can use that detail to choose the next question.

The optional review runs after the lesson. It leaves grades, practice, gaps and Recall unchanged. For AP Psychology and AP Physics 2 topic lessons in [Tutor 0.6.2](Tutor-Instructions.md#tutor-062), 0.6.1, 0.6.0 and 0.5.x with a linked ChatGPT account, the accepted observations inform future lessons.

## Development recordings

For the configured development account, **Start and record** saves the learner and Tutor on separate tracks. Both iPhone and iPad default to recording for this account. Turning the switch off skips capture for that visit. Only the server can designate the development account, using `KNOWLEDGE_TUTOR_AUDIO_OWNER` with its Knowledge user UUID. The setting is empty by default and applies to new recordings only.

If you start in text with recording enabled, capture begins when you turn on voice. A lesson that stays in text uses written assessment and makes no audio review request.

Open **Audio review** in the recap to listen to a closed call. Both voices, the learner alone or Tutor alone are available even if assessment fails. **Run again** requests a new paid review of a complete capture. On success it can fill a gap in the lesson history without replacing an earlier valid assessment. Shared notebook images remain temporary and are omitted on replay.

During capture the API compresses, encrypts and commits small batches to PostgreSQL about once a second. A server crash can lose in-flight samples. Disconnected calls can be incomplete. Already committed audio remains available until the recording, subject or account is deleted. This storage is on the development server and is excluded from backup archives.

For a diagnostic check, compare the separate tracks with the transcript around the disputed moment. The [server helper](../infra/scripts/tutor-audio.mjs) lists closed diagnostic calls for the configured account and streams WAV clips up to 90 seconds over the existing administrator connection. Times are milliseconds within a call. It makes no model request.

```sh
ssh knowledge-pi 'docker exec -i knowledge-api-1 node --input-type=module -' < infra/scripts/tutor-audio.mjs
# Replace SESSION with a listed session UUID. Track options are learner, tutor and both.
ssh knowledge-pi 'docker exec -i knowledge-api-1 node --input-type=module - SESSION 1 both 0 30000' < infra/scripts/tutor-audio.mjs | ffplay -autoexit -nodisp -loglevel error -
```

## What can affect the lesson

Live teaches from the conversation, shared work and course material. It can still respond to a request for help, use verified board information, and move within the chosen topic. Deliberate checks, ordinary text observations and independent practice remain available to planning. A recorded question can count as a recent exercise even when its review fails.

New voice turns no longer start a Terra assessment, including for comparison. The [voice journal](../packages/backend/src/tutor-live-history.ts) saves the transcript, the question it followed, available help, work and revision links. A caption correction uses that snapshot even without an audio recording. A change of question can be verified without a model call. Earlier review results and their correction paths remain available. Planning still excludes them.

**Finish** opens the ordinary recap for both kinds of lesson. It can show the goal, conversation, earlier goals, explicit checks and next practice. A purely spoken exchange can have no highlights. There is no pending grade for those turns.

- **With recording**, **Audio review** runs after the linked lesson finishes and its calls close, subject to capture and provider availability. The recap can show an attributed exchange while the review runs. It previews the first accepted observation when ready. Open **Audio review** for the rest. The observations stay out of proficiency records. A missing track or failed observation leaves a gap.
- **Without recording**, the saved conversation remains available. For eligible 0.6.x and 0.5.x course lessons, Astra 6.3 Low reviews this visit’s saved exchanges through the linked ChatGPT account. It reads the full turn journal, excludes withdrawn and superseded captions and keeps the opening even when it has left Live’s 40-message history. Otherwise no automatic voice assessment follows. A deliberate check is still available during the lesson.

Live and the optional Astra observer use API funding. An on-demand overview in an eligible Topic lesson uses the learner’s ChatGPT connection. Neither opening the recap nor reading a saved observation runs a model.

To judge the effect, note the learner's last contribution, the help already available, what Live did next, and what the learner could do afterward. For a missed opportunity, ask what a second observer could have identified **before** Live chose its next move. Keep later insights separate from advice that could have arrived in time.

## Run a short lesson

For trial diagnostics, see the [material and delivery guide](Tutor-Educational-Resources.md#reviewing-material-delivery).

1. Open **Study → Tutor** in a subject with prepared material. Use the usual ChatGPT connection for teaching. Select a topic or **Problem**. Under **Session options**, leave **Sources** at **Supplement as needed**. If you have a different version saved, select **Developer settings → Tutor version → Tutor 0.6.1**. The recording switch requires the server API allowance and a voice-eligible lesson.
2. Choose **Start and record**. Check the retention notice before starting. Turn off **Session options → Voice → Record for audio review** to skip recording for that lesson. Diagnostics and board video are separate choices.
3. Aim for 3–6 minutes. Use the session menu to inspect **Audio review** during the lesson. Stopping voice closes that call. Reconnecting in the same lesson adds another pair of tracks. A guided change of goal stays in the same review.
4. Choose **Finish** soon after you stop voice. If Tutor already closed the lesson, go directly to **Audio review** in the recap. The review starts when the final linked session has finished and all calls have closed. A gap of five minutes after the last call can end temporary capture.
5. You can leave the screen while the review runs. Return through **Tutor → Recent sessions** and open **Audio review** in the recap. Check the first result before recording several more.

The report shows observations in prose. Open one to read its cited moments, the surrounding exchange and any relevant task or shared work. Times are approximate. All reviews keep written references and timestamps. Only retained recordings offer playback.

**Run details** shows the model, reasoning effort, instruction version, elapsed processing time, input fingerprint and reported usage when available. For a long lesson, the estimate combines the usage of all successful parts at list prices.

The observer requests explicit prompt caching with no cache breakpoints. This setting applies only to `tutor_audio_observation`. The encrypted run keeps any reported audio, cache-read and cache-write token counts. A missing count means the provider omitted it. The displayed estimate still uses the short-context calculation and can differ from the billed amount.

Before reading a report, note one moment you want to check. Record the approximate time, what the learner contributed and what Tutor had already supplied. For overlapping speech, note what each speaker said. Compare the report with those notes and the saved conversation.

## What the observer receives

- The API attaches a passive [Live server connection](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live#receive-reflected-audio) to the existing WebRTC session when the consent record and the connection identifiers match. It never opens a second paid voice peer. The iPhone controls its microphone track, the call and visual sharing.
- The API holds separate 24 kHz mono PCM16 microphone and Tutor tracks in memory. It losslessly compresses each batch, encrypts it with the existing credential vault and binds it to the account, subject, lesson, call and chunk. Temporary mode writes only timing metadata and encrypted written evidence to the database. Development recordings also write encrypted audio batches.
- The review process reads the linked lesson, including submitted text, Live contributions, task instructions, structured shared work, learning goals, prerequisites, source quotations and prepared teaching material. It preserves corrections and deduplicates entries recovered during a change of goal. Supplemental captions are labeled when the device journal missed an exchange. A duplicate punctuation mark stays in the timeline without breaking the link to a preceding question. A reply that arrived before the new task appeared keeps the support available at the time. For a supporting reference the review receives the original givens. Unsubmitted edits stay out of the review. The evidence view opens a saved overview as a read-only **Reference**.
- The observer gets the current lesson only. Private autosaves, prior grades, earlier lessons, camera and board video, photos, and the diagnostic log are excluded. A structured board can include submitted edits and a stroke count. The review does not save stroke coordinates. A diagram supplied by Tutor is context for its own question. It is never evidence that the learner drew or understood it. Without a confirmed question link, an exact reconstruction of the public drawing from the spoken givens can establish a possible visual reference. Timing uncertainty remains explicit.
- Notebook review is a separate choice, off by default. When explicitly enabled during a recorded lesson, the device keeps up to six settled images of the shared notebook page in memory. Turning it off before finishing clears them. At **Finish** the device can send these images to the same temporary review as the audio. The API checks the lesson, call, sharing interval, displayed question and Finish operation. Missing or unmatched pages are skipped. Matched images go to OpenAI with their corresponding audio and may add input tokens. Knowledge saves the moment references and observations without the images. A missed share, faulty diagram or gap in audio cannot establish a learning gap.
- The review process sends both labeled tracks and lesson context to GPT-6.3 Astra at low reasoning effort. Each [audio-understanding request](https://developers.openai.com/api/docs/guides/audio-understanding) counts toward the server API allowance and uses `store: false`. There is no automatic switch to a different model or a text-only assessment. The ordinary Tutor keeps its existing connection and funding policy.
- The response contains observations, supporting moment IDs, optional goal links and audio ranges. References must resolve to this lesson. Text-only citations must include a learner contribution. Invalid observations are withheld and counted. A valid empty result is distinct from a failed request. These checks verify links. Compare the supporting exchange with the claim before relying on it.

## Limits and failure handling

The microphone timeline is reconstructed from sample counts and delivery gaps. Tutor audio has provider timestamps. Neither track proves the precise sound played by the phone, and an apparent pause cannot establish ability or confidence. Very close timing should remain uncertain. A snapshot of a graph shows its state without proving the exact instant an edit happened.

One request can carry [64 MiB of decoded audio](https://developers.openai.com/api/docs/guides/audio-understanding#formats-and-limits) across both tracks, about 11 minutes 39 seconds. Longer visits use several requests after Finish, each covering about ten minutes. For example, a 16½-minute lesson uses two. Knowledge [splits the recording](../packages/backend/src/tutor-audio-sections.ts) near a change of speaker when possible. Each audio sample is sent once at its original quality. Astra gets the preceding written findings and a few recent captions for continuity.

Knowledge checks the references within each part, restores the original lesson timestamps and publishes one review after all parts succeed. If any part fails, the whole review remains unavailable. No partial findings reach future plans.

A missing track, a broken attachment or an incomplete capture leaves the review unavailable. Capture allows up to 64 calls. Temporary capture also stops at 128 MiB of encrypted media for a lesson or 256 MiB across the API process. Teaching can continue. A capture failure never repeats the voice handshake. Knowledge never automatically retries an interrupted request.

## Retention and deletion

In temporary mode, the API discards each encrypted batch as it prepares the review. It clears the audio for each part after upload and releases any remaining audio if the review stops. A recording never becomes available for playback or another run. A restart loses the temporary audio, and an unfinished capture expires after five minutes idle or thirty minutes total. The cleanup timer checks every fifteen seconds. If the process crashes, stale calls and leases resolve to an incomplete or failed review.

In temporary mode, the encrypted written review, evidence, timestamps and processing details remain available for up to seven days from the start of the opted-in lesson. The API denies access at expiry and prunes expired records at startup and hourly. The backup archive excludes temporary recording, call and audio-part rows. The ordinary lesson, diagnostics and provider usage accounting have separate lifetimes.

For eligible course lessons, Knowledge saves the written educational findings and links to learner contributions separately with the lesson. These encrypted observations remain after the temporary review expires. The longitudinal planner receives only written findings as learner evidence. It cannot retrieve audio. If an opted-in review fails, the planner skips it.

Use **Delete** in **Audio review** to revoke capture for the whole linked lesson, remove its stored audio, temporary data and review, withdraw the linked observations and invalidate future plans that used them. Existing lessons keep the guidance they already received. This works during the lesson too. The review process checks ownership and expiry again before sending each part. Knowledge cannot recall a request already delivered to OpenAI. Local retention does not determine the provider’s own data handling.

Older reviews retain their original expiry. Their existing audio remains available to the owning account in authenticated short clips. Where eligible, **Run again** requests a paid replay of that earlier sealed input after confirmation. A revision check prevents double submission.

## Implementation boundary

[Capture](../packages/backend/src/tutor-recording-capture.ts), [the memory buffer](../packages/backend/src/tutor-recording-buffer.ts) and [track rendering](../packages/backend/src/tutor-recording-media.ts) are independent of [lesson context](../packages/backend/src/tutor-recording-context.ts). The [observer](../packages/backend/src/tutor-audio-observer.ts) owns the model choice, instructions and response contract. The [worker](../packages/backend/src/tutor-recording-worker.ts) owns eligibility, leasing and publication. The [recording service](../packages/backend/src/tutor-recordings.ts) owns access, replay, playback and deletion. The API runs the review loop for new lessons and can pick up finished development captures after a restart. The separate worker serves older database-backed reviews.

Keep later comparisons separate. First check whether the evidence is complete, attributed to the right speaker, specific about assistance, faithful to changes of mind, and useful for choosing a follow-up. Record a missed detail or a counterexample in words. No conversion to a score or mastery category is needed.
