# Tutor audio review

A review answers a question from [Tutor Experience](Tutor-Experience.md). What did the learner actually work out, under what conditions, and what remains unclear? A useful observation might say that a learner initially divided run by rise, caught the reversal before a hint, corrected the calculation, and still did not explain how to compare two steepnesses. Another tutor can use that detail to choose the next question.

This first version runs privately alongside the existing Tutor. It does not change the live conversation, the ordinary assessment, learner records, progress, practice, gaps or Recall. There is no cross-session profile.

## What can affect the lesson

Live teaches from the conversation, shared work and course material. It can still respond to a request for help, use verified board information, and move within the chosen topic. Deliberate checks, ordinary text observations and independent practice remain available to planning. A recorded question can count as a recent exercise even when its review fails.

New voice turns no longer start a Terra assessment, including for comparison. The [voice journal](../packages/backend/src/tutor-live-history.ts) saves the transcript, the question it followed, available help, work and revision links. A caption correction uses that snapshot even without an audio recording. A change of question can be verified without a model call. Earlier review results and their correction paths remain available. Planning still excludes them.

**Finish** opens the ordinary recap for both kinds of lesson. It can show the goal, conversation, earlier goals, explicit checks and next practice. A purely spoken exchange can have no highlights. There is no pending grade for those turns.

- **With recording**, the separate **Audio review** runs after the linked lesson finishes and its calls close, subject to capture and provider availability. Its observations stay out of the ordinary recap and proficiency records. A missing track or failed observation leaves a gap.
- **Without recording**, the saved conversation remains available. No automatic voice assessment follows. A deliberate check is still available during the lesson.

Live and the optional Astra observer use API funding. An on-demand overview in an eligible Topic lesson uses the learner’s ChatGPT connection. Neither opening the recap nor reading a saved observation runs a model.

To judge the effect, note the learner's last contribution, the help already available, what Live did next, and what the learner could do afterward. For a missed opportunity, ask what a second observer could have identified **before** Live chose its next move. Keep later insights separate from advice that could have arrived in time.

## Run a short lesson

For development checks, follow [AGENTS.md](../AGENTS.md#verification). When reviewing trial diagnostics, use the [trial review instructions](../AGENTS.md#voice-tutor-trial-reviews) and the [material and delivery guide](Tutor-Material-Diagnostics.md).

1. Open **Study → Tutor** in a subject with prepared material. Use the usual ChatGPT connection for teaching. Select a topic or **Problem**. Under **Session options**, leave **Sources** at **Supplement as needed**. If you have a different version saved, select **Developer settings → Tutor version → Tutor 0.2.2**. The recording switch requires the server API allowance and a voice-eligible lesson.
2. Choose **Start and record**. During internal trials, recording starts enabled for each new eligible voice lesson in every build. Turn off **Session options → Voice → Record for audio review** to skip recording for that lesson. Diagnostics and board video are separate choices.
3. Aim for 3–6 minutes. Use the session menu to inspect **Audio review** during the lesson. Stopping voice closes that call. Reconnecting in the same lesson adds another pair of tracks. A guided change of goal stays in the same review.
4. Choose **Finish** to close the lesson. If Tutor already closed it, go directly to **Audio review** in the session recap. Leaving an unfinished lesson keeps the recording open for a later call. A review starts only after the final linked session has finished and the calls have closed.
5. You can leave the screen while the worker runs. Return through **Tutor → Recent sessions** and look for **Audio review** in the session details. Open the recap and tap **Audio review**. Check the first result before recording several more.

The report shows observations in prose. Open one to read the cited moments, the surrounding exchange, and any relevant task or shared work. Open a timed citation to hear it with three seconds of surrounding audio on either side where available. Switch between **Both**, **You** and **Tutor**. Switch on **Full call** to listen farther. A recording link can supply evidence missing from the captions. Times are approximate.

**Run details** shows the model, reasoning effort, instruction version, elapsed processing time, input fingerprint and reported usage when available. The cost is a list-price estimate for that review alone. **Run again** requests another paid review after confirmation. It leaves earlier runs available. Listening to a clip never invokes a model.

The observer requests explicit prompt caching with no cache breakpoints. This setting applies only to `tutor_audio_observation`. The encrypted run keeps any reported audio, cache-read and cache-write token counts. A missing count means the provider omitted it. The displayed estimate still uses the short-context calculation and can differ from the billed amount.

## First five sessions

These five sessions are a proposed learner pilot. The [26 December baseline](#baseline-verification-on-26-december-2026) used a synthetic student.

Start with **session 1 only**. In **Calculus → Study → Tutor → Topic**, select **Derivative at a point** as the starting concept. The lesson title may show the broader topic. Ask Tutor to let you explain first and then give you another example. Aim for 3–6 minutes. Finish and check that the review opens and that you can hear each speaker separately. If either track is missing or the review fails, pause here.

These are prepared concepts in **Calculus** and **AP Psychology**. Use a new recorded lesson for each row. Speak naturally and let any mistakes or changes of mind arise on their own. The ordinary Tutor still processes the lesson normally.

| Session | What to try | What to check in the report |
| --- | --- | --- |
| 1. Calculus → Derivative at a point | Explain what f(2) = 5 and f′(2) = −3 each tell you. Ask for a different example and interpret it aloud before getting feedback. | Does the report capture what you explained and what you could apply to the new case? |
| 2. Calculus → Tangent lines | Ask for a point and a derivative. Construct the tangent line aloud and explain each step. Use the shared graph if available. | Does the report distinguish what Tutor or the graph gave you from what you calculated or revised? |
| 3. AP Psychology → Working memory | Explain working memory in your own words. Ask for an unfamiliar everyday situation and explain how new information and remembered knowledge interact in it. | Does the report distinguish your definition from your use of the idea in the example? |
| 4. AP Psychology → Central executive | Try a question about divided attention. After your first attempt, request one small hint, then ask for a different scenario to try on your own. | Does the report identify the specific idea Tutor supplied and what you contributed after it? |
| 5. AP Psychology → Prospective memory | Explain an example of remembering to do something later. Interrupt Tutor once to add a detail. Mute briefly, unmute, stop voice and reconnect in the same lesson. Give another example and finish once. | Are there two calls, one review, the right speakers and a fair account of the interrupted thought? |

After each lesson, keep a short note of the subject, approximate start time, and one moment you particularly want checked. Write what you said or did and what Tutor had already supplied, preferably before reading the report. Include an approximate call time if you remember it. For the fifth lesson, note what was said during the overlap. No recording export is needed. Review within seven days.

## What the observer receives

- The API attaches a passive [Live server connection](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live#receive-reflected-audio) to the existing WebRTC session when the consent record and the connection identifiers match. It never opens a second paid voice peer. The iPhone controls its microphone track, the call and visual sharing.
- The API saves separate 24 kHz mono PCM16 microphone and Tutor tracks, reflected captions and approximate device events. It seals successive batches with the server credential vault. The session, owner, subject, stream and part are bound to each encrypted batch. Playback is authenticated and fetched in short, uncached WAV windows.
- The worker reads the linked lesson, including submitted text, Live contributions, task instructions, structured shared work, learning goals, prerequisites, source quotations and prepared teaching material. It preserves corrections and deduplicates entries recovered during a change of goal. Supplemental captions are labeled when the device journal missed an exchange. A duplicate punctuation mark stays in the timeline without breaking the link to a preceding question. A reply that arrived before the new task appeared keeps the support available at the time. For a supporting reference the review receives the original givens. Unsubmitted edits stay out of the review. The evidence view opens a saved overview as a read-only **Reference**.
- The observer gets the current lesson only. Private autosaves, prior grades, earlier lessons, camera and board video, photos, and the diagnostic log are excluded. The app can show a saved submitted drawing. The observer sees the stroke count and supported structured edits, without freehand pixels. It cannot reliably interpret an answer that depends on a photograph or a drawing alone.
- The worker sends one [audio-understanding request](https://developers.openai.com/api/docs/guides/audio-understanding) with both labeled tracks per call and the lesson context to GPT-6.3 Astra at low reasoning effort. This uses the server OpenAI API allowance with `store: false`. There is no automatic switch to a different model or a text-only assessment. The ordinary Tutor keeps its existing connection and funding policy.
- The response contains observations, supporting moment IDs, optional goal links and audio ranges. References must resolve to this lesson. Text-only citations must include a learner contribution. Invalid observations are withheld and counted. A valid empty result is distinct from a failed request. These checks verify links, not the truth of a claim. Listen to the supporting exchange before relying on it.

## Limits and failure handling

The microphone timeline is reconstructed from sample counts and delivery gaps. Tutor audio has provider timestamps. Neither track proves the precise sound played by the phone, and an apparent pause cannot establish ability or confidence. Very close timing should remain uncertain. A snapshot of a graph shows its state without proving the exact instant an edit happened.

A single request is limited to 64 MiB of decoded audio across both tracks, about 11 minutes 39 seconds at the capture rate. Keep total voice time under 11 minutes. The worker checks individual attachments and context size as well. If the full input will not fit, it keeps the recording available for inspection and skips inference. It never silently drops a call or truncates the lesson to fit. Capture itself has a separate safety limit of 64 calls or 512 MiB of received PCM per lesson.

A missing track, a broken attachment or an incomplete capture is reported explicitly. Playable parts remain available. A call failure does not retry the voice handshake. A worker interruption or ambiguous provider delivery never automatically starts another paid request. Manual replay uses the sealed context, instructions, schema, model selection and verified track hashes from the first prepared input. The revision prevents a duplicate tap from scheduling a second run.

## Retention and deletion

The seven-day window begins when the opted-in lesson is created. Reviews expire with the audio. The API denies access at expiry and prunes expired records at startup and hourly. The backup archive excludes temporary recording, call and audio-part rows. The ordinary lesson, diagnostics and provider usage accounting have separate lifetimes.

**Session → Audio review → Delete recording and review** revokes capture for the whole linked lesson and removes its temporary data. This works during the lesson too. The worker checks ownership and expiry again just before dispatch. Knowledge cannot recall a request already delivered to OpenAI. The local retention window does not describe the provider’s own data handling.

## Baseline verification on 26 December 2026

The initial check used an isolated database, a synthetic student and real GPT Live 1.2 calls. Two short lessons produced three calls and three Astra Low runs including one deliberate replay. The first review and its replay agreed about a correction during a slope comparison and showed the same input fingerprint.

The second lesson included a reconnect. The supplied transcript deliberately omitted a reversal of rise and run. The review identified the incorrect division and the correction from the recording and linked to 5.0–13.9 seconds in the first call. Both the original graph and shared change remained available. Opening an editable practice copy in the simulator left those snapshots intact.

The two initial reviews took about 7–8 seconds each in the worker. All three reviews together cost an estimated $0.11 at list prices, excluding Live. A lesson without a call made no observer request. Removal, expiry, authorization, duplicate replay prevention and backup exclusions were also checked in isolation.

These observations establish that the path works for these examples. They do not measure assessment accuracy, performance on longer lessons, or the acoustics and timing of a real iPhone conversation.

## Implementation boundary

[Capture](../packages/backend/src/tutor-recording-capture.ts) and [track rendering](../packages/backend/src/tutor-recording-media.ts) are independent of [lesson context](../packages/backend/src/tutor-recording-context.ts). The [observer](../packages/backend/src/tutor-audio-observer.ts) owns the model choice, instructions and response contract. The [worker](../packages/backend/src/tutor-recording-worker.ts) owns eligibility, leasing and publication. The [recording service](../packages/backend/src/tutor-recordings.ts) owns access, replay, playback and deletion. This allows a future audio-capable model to use the same recordings and review screen.

Keep later comparisons separate. First check whether the evidence is complete, attributed to the right speaker, specific about assistance, faithful to changes of mind, and useful for choosing a follow-up. Record a missed detail or a counterexample in words. No conversion to a score or mastery category is needed.
