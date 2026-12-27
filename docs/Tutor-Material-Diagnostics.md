# Reviewing how course material reached voice Tutor

The purpose is to separate a gap in the course, a gap in the material selected for a turn, and a weak response after good material was supplied. This is observation of the existing lesson. The diagnostic data never becomes an instruction, an assessment input, a suggestion or a reason to start another model request.

For a voice trial review, follow the [trial review instructions](../AGENTS.md#voice-tutor-trial-reviews) and use the [Tutor experience](Tutor-Experience.md) as the standard. [Audio review](Tutor-Audio-Review.md) is a separate, optional process after a recorded lesson.

## Starting a comparison

In **Session options → Developer settings**, check that **Session diagnostics** is on before starting. The prototype enables it for new sessions. A resumed lesson retains its previous setting. Keep the same Tutor version and teaching preferences during a comparison. Flag a moment with the existing control or say “flag this moment” when convenient. Wait until after the lesson to open the timeline, which can include private guidance and future exercises.

Open **Diagnostics → Timeline** and refresh after pending checks finish. Expand an entry for its structured details. **Teaching updates** counts physical message parts, so a long brief can contribute several. Share the timeline for a review that needs delivery context. The separate voice transcript omits teaching guidance. The timeline is private student data and may contain course excerpts, answers the learner submitted and the assessment of those answers.

## Reading a turn

For [criterion-specific resources](Tutor-Educational-Resources.md), first identify the pinned `resourceMode`, eligible cases and guides. Then check the brief's `selection.resource` and `included` flag. Match the **whole** `recordID` to the phone's delivery digest. The opening focus can stay identical while the selected aid changes. An observation-only replacement withdraws an earlier option. A resource in the record establishes neither delivery nor a learner attempt.

1. **Identify the episode.** Use the lesson ID, voice stream, board, prompt revision and episode. A reconnect can start a different stream in the same lesson. A guided handoff can keep the stream but start a different lesson record. Use the previous session link and matching phrase or question reference. Never pair two events by their nearest timestamp alone.
2. **Check the available material.** The resources record identifies the subject revision, objective and version, exact proof, criteria, source references and the compact teaching note. Its study inventory is bound to the exact proof. It gives the resource edition, task versions and prompts plus the presence of worked steps, a table and alternate evidence. The study bank and the voice brief are separate. A missing study edition can coexist with a valid earlier goal. Source quotations can be checked in the original with their source and segment IDs.
3. **Check selection.** The exercise event identifies the opening branch and any exact prompt matches. The brief records the assembled focus, phase, criterion, byte limit, compact explanation, possible confusion, connection and practice decisions. It distinguishes absence, scope, repetition, a different criterion, budget pressure and fallback guidance. The first 40 failed budget insertions retain field, digest, cost and available space. Count these as attempts. A later successful insertion or a shared excerpt can still cover the same evidence. The actual focus is authoritative.
4. **Check delivery.** A prepared brief may remain on the device. Match the focus digest or held option digest to the phone's delivery events. Check all chunks and message parts. A dispatch means the transport accepted the send locally. An acknowledgment is the provider's receipt for that exact client event. An acknowledgment arriving after the first later Tutor transcript is weak evidence that the guidance could have shaped that speech. The fragment may be part of a reply already underway. An unanswered receipt is an unknown. Rejection, failure to send and missing acknowledgment are different observations.
5. **Compare the response with the opportunity.** Check actual speech, supporting visuals and visible steps, interruptions, the learner's contribution, and which part of the reasoning was left to the learner. A prepared case, a variation and a spontaneous question can elicit different evidence. Exact or suffix matches are wording comparisons. An unmatched spoken question remains unattributed because a paraphrase and a newly improvised question can look alike.
6. **Check the assessment separately.** New voice contributions are journaled without continuous grading. Where an assessment exists, the learning entry links the saved turn, question, phrase and any replacement. Compare the assigned criteria, criteria considered in review, support available before the answer and help supplied afterward. A legacy live review is resolved at diagnostic read time, so refresh after a delayed assessment. A corrected or withdrawn review cannot be presented as an active success. A pending, ignored or unresolved check is not a judgment of failure. Keep the saved decision distinct from the reviewer's judgment of its accuracy.

## Interpreting a weak exchange

| What the record supports | What to investigate |
|---|---|
| The appropriate explanation, contrast or case is absent, inaccurate or unsolvable in the resource itself | Course material and its evidence |
| The resource has a useful alternative, but the live selector could not access it or did not include it | Resource integration, criterion alignment or budget |
| The brief contains the aid, but the phone held it, failed to send it, or received only partial or late receipts | Delivery and timing |
| The relevant aid was acknowledged before the observed response, and the transcript still misses the learner's reasoning | Possible teaching execution issue. Check earlier speech, ambiguity, relevance and interruption first. |
| The question, delivery or transcript is uncertain | Leave attribution unresolved |

No receipt proves what the model attended to, whether the learner heard an utterance, or whether a particular aid caused a response. Device and server wall clocks are separate from Live media offsets. Elapsed delivery times use the device's monotonic clock. For first-exposure comparisons, distinguish an unsupported idea in the source from a model-added claim and a sound explanation that was available only for independent study.

## Storage and compatibility

The existing per-session capture remains optional, encrypted and owner-scoped. The seven-day window and 3 MiB cap still apply. The authenticated timeline uses the existing diagnostics endpoint. Older captures remain readable with their original fields. The new client sends structured receipts only when the server advertises support for them. The client cannot submit a server resource, decision or assessment record.

The app's bounded in-memory upload buffer keeps its existing retry and opt-out semantics. Snapshot writes use a bounded, best-effort server queue with a second ownership and capture check. Turn links accompany existing saved decisions. The app does not wait for a new receipt before speaking. No new audio, video, raw transport envelope, credentials, private solution bank or draft keystrokes are stored. Turning capture off stops collection. Deleting the capture removes its timeline while ordinary lesson history remains. Prior lessons cannot be backfilled with unobserved delivery data.

The [server trace](../packages/backend/src/tutor-diagnostic-trace.ts), [encrypted store](../packages/backend/src/tutor-diagnostics.ts), [phone receipts](../apps/ios/Knowledge/Cloud/TutorDeliveryLog.swift) and [diagnostic timeline](../apps/ios/Knowledge/Cloud/TutorDiagnostics.swift) implement the comparison. At the 23 December release, the [C21 policy](../packages/backend/src/tutor-live-c21.ts) and [voice configuration](../packages/backend/src/tutor-live.ts) were unchanged.

## Release verification on 23 December 2026

The API and worker ran Pi release `20261223T104554Z-143ae948693e`. All 183 deployment files and the 53 compiled Tutor and API route modules matched the workspace. The public readiness check passed. The deployment script saved a pre-release backup. This change uses the existing encrypted batches and adds no migration. The Node 24 typecheck and build passed. The deployment still reported the two preexisting npm advisories, one moderate and one high. No dependency or funding change was made.

The C21 instruction and Live configuration files matched the restored version byte for byte. The brief builder gained observation fields. A static comparison of its text expressions, the exercise choices and the arguments to the voice request found no changes to the teaching inputs. The phone retains the same voice prompts, transport IDs, chunk size and dispatch rules. The delivery log observes the existing events. It does not send its metadata to Live.

Both Xcode builds completed without errors or warnings. The signed iPhone build's local debug library starts with SHA-256 `c3f191f533e9`. The app registration, background launch and running process all matched the installation receipt on the paired iPhone 15. Simulator inspection confirmed C21, GPT Live 1.2, the updated notice in light and dark mode and the option to disable and re-enable diagnostics. No lesson or model request was started. Live receipt coverage, end-to-end timing and the usefulness of the resulting timeline still need observation during an actual call.
