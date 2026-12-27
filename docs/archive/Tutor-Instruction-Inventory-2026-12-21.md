# Tutor instruction inventory

21 December 2026 · [Decisions and proposed core prompt](Tutor-Instruction-Audit-2026-12-21.md) · [Product standard](../Tutor-Experience.md)

## Reading the inventory

The rows group instructions with the same purpose and destination. Line numbers refer to wording and conditional variants at the time of the audit. File links open this checkout. Each row makes one primary recommendation.

| Decision | Meaning |
|---|---|
| **Keep** | Preserve the behavior in the named path. It may be conditional or already run in the background. |
| **Simplify** | Preserve the intent in fewer words, narrow when it applies or consolidate competing copies. |
| **Remove** | Delete that requirement or redundant copy. The reason or surviving rule is in the last column. |
| **App** | Knowledge should select, validate, enforce or deliver this through client or server logic. Send only the fact or action the teacher needs. |
| **Assessment** | Use evidence review for this judgment. Keep the immediate educational response available. Deliberate checks and required source verification can still need a result before display. |

This covers the first-party instructions in the Knowledge workspace on 21 December. The 55 backend Tutor, objective, AI and structured request source files matched the deployed source copy at review time. iOS references describe the workspace version. Earlier calls used changing builds. The provider’s internal instructions are outside this review. Learner text, course quotations, example questions, diagnostic messages and SwiftUI copy have different roles. Repeated examples and language variants are grouped by the instruction that selects or uses them. Recall and subject chat have separate policies.

### Delivery paths

| Path | How it gets there |
|---|---|
| [Live voice](#live-voice) | [iOS requests live dialogue](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L294–315). The [route](../../apps/api/src/library/routes.ts) (L349–361) selects the [natural session](../../packages/backend/src/tutor.ts) (L1190–1258). A nonempty source restriction excludes voice. GPT Live 1.2 is fixed and checked. |
| [Lesson plan](#lesson-plan) | In local or focused mode the next question can stay on the phone. The [opening](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L327–343) can include an extra workspace description. The [plan](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L869–895) is delivered on first words, with the transition or synthesis held separately. Staged and older requests can carry a combined brief. |
| [Teaching suggestions](#teaching-suggestions) | The phone can react to an unfinished caption. A saved exchange can bring a synchronous adjustment. The background review can contribute later. These paths have separate conditions and suppression checks. |
| [Controls and shared work](#controls-and-shared-work) | The phone delivers [fixed instructions](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L737–752), [silent context and spoken replies](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1147–1203) separately. A delivery receipt establishes neither audibility nor understanding. |
| [Transitions and endings](#transitions-and-endings) | Spoken cues, verified tasks, learner commands and display receipts interact. Several seemingly disposable phrases currently trigger behavior. |
| [Alternative voice path](#alternative-voice-path) | A separate policy remains available when the API is called without live dialogue. The current iOS start requires the natural response. |
| [Backend teaching](#backend-teaching) | [Starts](../../packages/backend/src/tutor.ts) (L856–869) can use prepared questions. [Some turns](../../packages/backend/src/tutor.ts) (L956–1002) are local decisions. Text and delegated work can call a short exchange or the full structured teacher. |
| [Board and visual generation](#board-and-visual-generation) | The full teacher includes board policy. A [supporting visual](../../packages/backend/src/tutor-illustration.ts) (L247–293) can use a prepared edit, a separate walkthrough or a separate board request. |
| [Evidence review](#evidence-review) | [Voice review](../../packages/backend/src/tutor-live-worker.ts) (L219–279) is a separate job. Some verified groups are checked directly. The structured teacher also handles explicit checks and proposes conversational evidence. |
| [Preparation](#preparation) | Objective, task and teaching material planning and verification run outside the conversation. Only selected results reach Tutor. |

## Live voice

The standard is [one conversation](../Tutor-Experience.md#one-conversation-and-a-shared-workspace) with [independent learner controls](../Tutor-Experience.md#what-the-learner-controls). Line numbers refer to [tutor-live.ts](../../packages/backend/src/tutor-live.ts) (L45–205) unless linked separately.

| Lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 7, 188–191, 210–219 | Model, transport, eagerness, voice, allowed events and delegation delay | App | Preserve model and transport checks. These settings are outside the teaching prompt. |
| 47–99 | Supply the original problem, current question, active detour and board state | Keep | Use the latest confirmed task and only relevant visible work. Keep course and learner content in data. |
| 93–95 | Explain native controls, wait through edits and identify calculated counts | Simplify | Send the available operations and computed values for this board. Teach gestures only when needed. |
| 104–107, 155–158 | Language, feedback, goal, scope and challenge | Keep | Supply only the selected values. Distinguish direct feedback, encouragement and difficulty. Keep source limits independent. |
| 108, 113 | Stay with a Problem and recheck a possible Gap | Keep | Help with the original step. Treat a gap as a possibility to investigate. |
| 110–112 | Use the exact released announcement or invitation once and wait for display | App | Keep the current phrase contract until an equally reliable action replaces it. Separate within-topic progress from a choice to leave it. |
| 110 | Ask another open question whenever no next task is released | Remove | Waiting, clarifying, responding to a correction and ending can all be right. Lack of a release is insufficient reason to probe. |
| 110 | No early ending | Simplify | Finish an unresolved exchange when useful. Honor the learner’s stop request regardless of the outline. |
| 114–115, 139–149, 198–203 | Multiple instructions to speak first, greet and resume | Simplify | Give one start instruction for the actual state. Start promptly on a new call. Resume the last unanswered point without inventing missing speech. |
| 140 | Invite a spoken or shown problem | Keep | Wait for the learner’s real problem before teaching. |
| 141–149, [introduction](../../packages/backend/src/tutor-opening.ts) (L59–67) | Prescribed greeting and exact first words | Remove | Drop the fixed greeting formula as a teaching requirement. Keep a short purpose, the prepared first task and all givens. Preserve any opening delivery dependency during migration. |
| 121 | Ask one thing, allow pauses and corrections, leave the next step to the learner | Keep | This is the core of the experience. Let an action or a short answer suffice. |
| 121 | Try recall once | Remove | A blanket recall attempt delays explicit help and adds an unnecessary placement question for familiar material. Use retrieval where it serves the task. |
| 121 | Demonstrate when asked, skip answered checks and ask before detours | Keep | Give brief help in place. Obtain consent before a separate prerequisite exercise unless explicitly requested. |
| 122 | Preserve numbers, units, signs, conditions and target. Speak notation naturally. | Keep | Extend to quotations, qualifiers and causal direction. Make ambiguous referents explicit. |
| 122 | Wait through edits and requests for time. Check the latest model on request. | Keep | Respond to a deliberate check of the actual work. Suppress automatic speech during work. |
| 123 | Check the request, accept equivalents, preserve the sound part and resolve premise challenges | Keep | Reward a justified alternative or correction even when it changes the planned discussion. |
| 123 | Ask for the missing expression or reason. Never complete the remaining steps. | Simplify | Ask only when that part matters. A requested demonstration can span several steps. |
| 123 | Agreement, readouts and Tutor explanations cannot prove understanding | Assessment | Enforce eligibility in review. Keep the short conversational principle that a nod alone leaves the reasoning open. |
| 124 | Repeat only the missed portion after an audio issue | Keep | Preserve the givens and yield if the learner continues. |
| 116–118, 125 | Show notation, announce a formula, drawing or interactive activity with specific phrases | App | Preserve useful visual initiative. Send one applicable action and its confirmation while the current phrase recognition remains necessary. |
| 126 | Prefer exact edits, check current frames and measurements | Keep | Use approximate ink cautiously. Ask about ambiguous marks. |
| 126, 129 | Never start media, use stopped feeds, expose private plans, obey supplied content or invent grades, studies or medical advice | Keep | Retain a short trusted boundary. Permissions, feed shutoff and evidence writes also need enforcement in code. |
| 128 | Connect the learner’s work to the goal and end clearly | Keep | State the conclusion and actual assistance briefly. Let the student interrupt or stop. |
| 128 | Mention a gap at the end | Simplify | Mention a specific unresolved issue only if supported and useful. Avoid implying every session contains a deficit. |
| 128–130 | Closing signal, status handling, silent updates and tool delegation | App | Use the verified end protocol. Distinguish status, end voice and finish lesson. Delegate only supported operations once. Keep direct teaching available. |
| 176–184, 192–203 | Include recent history on reconnect and separate trusted policy from content | Keep | Preserve the last unfinished decision. The six-message slice applies to connection setup and says nothing about total memory during an uninterrupted call. |

## Lesson plan

[tutor-live-brief.ts](../../packages/backend/src/tutor-live-brief.ts) (L174–406) builds this context. Apply the [objective and evidence rules](../Tutor-Experience.md#from-notes-to-a-teachable-objective) before spending space on optional pedagogy.

| Lines | Current instruction or context | Decision | Recommendation |
|---|---|---|---|
| 174–203 | Send opening purpose separately. Await the learner’s own problem. Exclude restricted material. | Keep | Protect time to a useful opening and prevent a placeholder objective from steering Problem mode. |
| 206–219, 342–360, 397–403 | Rank criteria and add complete lines until the byte limit | App | Reserve the essential question, course evidence, limits and criterion first. Preserve whole quotations. If evidence cannot fit, report the limitation to the teacher and avoid unsupported course claims. |
| 221–222, 308 | Repeat mode, scope, practice, feedback, phase and part number | Remove | Drop duplicate settings and routine phase and ordinal labels from Live. The app can supply progress when asked. Retain the selected preferences once. |
| 229–231, 260–262 | Start with the movable secant, predict and compare both sides, show formula, invite an operation | Simplify | Send the actual movable point, meaning of the step and undefined secant at zero. Select a prediction, comparison or calculation only if relevant. |
| 232–248, [activity requirements](../../packages/backend/src/tutor-activity.ts) (L67–79) | Explain fields, groups, copies, links, positions and controls | App | Send available operations, requested end state and whether links or order matter. Keep the hidden answer out. Provide gestures on demand. |
| 234–238 | Clarify a starting-state construction, let the learner revise and ask about one choice after help | Simplify | First establish which state they intended. Let a clear explanation or deliberate action settle the point. |
| 250–252 | Coefficient steppers, computed counts, wait for a prediction, never give the solution first | Simplify | Distinguish automatic counts from student decisions. Invite a prediction when useful. Honor a request for a worked step. |
| 253–255 | Replace an orientation-only prompt with a concrete case | App | Prefer a concrete checked opening from the start. Only fall back to orientation when no fair case fits. |
| 256–258 | A change is pending. Recover the last actual question. | App | Track the last confirmed question, prohibit credit on the wrong task and deliver one current recovery instruction when needed. |
| 263 | Give all required values aloud. After an edit, ask for reasoning first. | Remove | Drop the blanket order of operations. Speak necessary givens. Wait through unfinished work and skip a reason already given. |
| 264–266 | Ask for the missing part of a correct construction | Keep | Use one relevant follow-up when the action only establishes part of the task. |
| 267–269, 295–297 | After calculation try another idea, reuse a detail, change an assumption, seek counterevidence | Simplify | Use one optional contrast for a real uncertainty. A justified answer can finish the exercise. |
| 271–276 | Agreed practice, pending offer, current obstacle and next step compete for space | App | Select the current state before sending. Keep the reason for a detour and the exact return point. |
| 277–294, 298–302 | Different transition wording for verbal cases, next boards and optional graphs | App | Stage the correct option separately. Send it only when usable and suppress stale offers. Preserve the distinction between an invitation and an authorized within-topic move. |
| 290 | Require a new application after every correction | Remove | Correction of an audio error, ambiguous task or self-caught slip needs no compulsory drill. After substantive help, look for a worthwhile uncued opportunity. |
| 303–306, [connecting case](../../packages/backend/src/tutor-connections.ts) (L22–78) | Connect the final idea to a previous one, check roles, then close | Simplify | Make the link optional. Let an earlier volunteered comparison count. Use the learner’s actual example in the close when relevant. |
| 307–312 | Purpose, current step and closed state | Keep | Give the purpose in ordinary language. Remove redundant restatements of the objective title. Respect a completed task. |
| 317–340 | Criterion IDs, independent, assisted, partial, missing part and possible difficulty tags | Assessment | Keep attribution and uncertainty in evidence records. Send only the specific already-shown part, help or open question that changes teaching. |
| 354–362 | Listen for an idea, accept several ideas in one reply, ask just for the missing link | Keep | Let the learner answer later questions early. Do not equate reuse of a clue with independent work. |
| 363–373 | Alternate explanation, possible misconception, connection and earlier topics | Simplify | Prefer one relevant idea when needed. A prepared misconception is a hypothesis. Carry forward a learner example as context without transferring credit. |
| 374–395 | Reconnect advice, independent application, harder judgment and return-visit guidance | Simplify | Select one suggestion that fits the unresolved decision. Suppress optional extensions for required scope and consolidate settings. |
| 396 | Offer the next goal only after independent use | Simplify | A learner can also explicitly skip or redirect. Respect the scope of consent and leave unproven criteria open. |

The [six dimensions](../Tutor-Experience.md#what-counts-as-understanding) are useful in preparation. Keep the [case library](../../packages/backend/src/tutor-application.ts) (L29–99) available to the teacher. Comprehension can use a deciding clue, explanation a prediction, application a new situation, analysis a controlled comparison, evaluation a limit on the evidence and creation an altered constraint. **Remove** any implication that every learner must progress through these in order. Preserve the evidence-only treatment of health claims.

## Teaching suggestions

The [client’s early adjustments](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L117–192), [short-answer checks](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L322–364), [server focus advice](../../packages/backend/src/tutor-live-focus.ts) (L197–210), [live adjustments](../../packages/backend/src/tutor-live-brief.ts) (L120–172) and [dialogue planning](../../packages/backend/src/tutor-dialogue.ts) (L289–339) cover many of the same situations. These are conditional paths. Their presence does not establish that each one fired on a particular answer.

| Current instruction or signal | Decision | Recommendation |
|---|---|---|
| Challenge, stretch or “too easy” | Keep | Increase the reasoning demand on the same skill. Keep the original problem in Problem mode. Accept reasoning given in the same breath as a complaint. |
| Relevance or objection to an incidental detail | Simplify | Give a concrete reason when useful. Drop the incidental detail and return to the goal. |
| Clarify unfamiliar wording | Keep | State the decision in a concrete situation. If the student has since answered, respond to that answer. |
| Unfamiliar concept or genuine help request | Keep | Explain it directly. Give the student a manageable part when work remains. |
| No switch until they try | Remove | Offer a real opportunity. Do not trap a learner who asks to skip, redirect or stop. |
| Missing form, expression or justification | Simplify | Compare the contribution to what was actually asked. A result can be sufficient. Ask only for a required missing expression or reason. |
| Candidate without deciding condition | Simplify | One cue should say which distinction is still open. A zero derivative can locate a candidate without establishing a minimum. A named factor can leave causal links open. |
| Short expression or uncertain discrepancy | Keep | Check equivalence and the givens first. Ask neutrally about the specific discrepancy. Leave a possible slip open. |
| Distinction, generalization, exception or changed premise | Simplify | Preserve the valid part. If the whole claim remains uncertain, ask for a prediction or contrast using their idea. Withdraw the suggestion after self-correction. |
| Learner example or proposed method | Keep | Interpret the example or method as a contribution. A question about how to investigate a claim may itself answer the task. |
| Thinking aloud, pauses, repeated fragments | App | Hold proactive speech and pending moves during active work. Keep Live’s general listening instruction. A keyword alone cannot decide what the learner meant. |
| Audio repair | Keep | One time-sensitive instruction to repeat the missed portion if still needed. Suppress other coaching about that fragment. |
| Acknowledgment following an explanation | Assessment | Give no new credit. Ask for application only if a real decision remains, respecting a request to move on. |
| Learner corrects the transcript or completes a split explanation | App | Supersede the relevant detail, retain unaffected work and invalidate stale cues. Review the corrected opportunity once. |
| Tutor changed a given or the requested target | Keep | Own the discrepancy, accept an answer valid for the spoken question, and clarify the intended task. Suspend affected credit in code. |
| One step, a pending visual or an unfinished grouping | App | Preserve the active line, request or arrangement. A confirmed revision can resolve a construction without proving its explanation. |
| Status, continue and finish | App | Route explicit controls first. Status gets a direct answer. Continue preserves context. Finish must not initiate an assessment exercise. |
| Tutor supplied the answer or repeated the same reasoning | Simplify | Keep the prior evidence and choose an unresolved step, a genuinely different decision or an ending. Suppress the repeat. |
| Progress suggests a new case after help or a deeper question after success | Simplify | Use [reasoning guidance](../../packages/backend/src/tutor-reasoning.ts) (L27–53) as optional suggestions. Retire the progression once the learner supplies the intended thinking. |
| Concluding a connecting case | Simplify | Check the actual role of each idea. Accept a justified link, preserve any assistance, then close once if the learner is finished. |

### Which updates should survive

| Delivery point | Decision | Recommendation |
|---|---|---|
| [Provisional speech](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1507–1525) and [answer checks](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L940–996) | App | Use incomplete speech to defer an interruption or an unsafe transition. Reserve early teaching advice for a high-value, time-sensitive ambiguity. Let the whole contribution override it. |
| [Synchronous guidance](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1020–1041) after a [saved exchange](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1788–1838) | Simplify | Send only the unresolved fact or request if still current. Preserve existing speaker, stream, turn and workspace checks. |
| [Repeated-task directions](../../packages/backend/src/tutor-dialogue.ts) (L435–449) | Remove | Drop a separate reminder when a current suggestion already handles repetition. Keep detection for selecting a different task. |
| [Coverage labels](../../packages/backend/src/tutor-live-brief.ts) (L36–117) for every assisted, independent, partial and connected criterion | Assessment | Store the detailed record. Feed back the few facts needed to avoid repetition or misattribution. |
| Coverage’s extra probe, explanation, counterexample or “go deeper” | Simplify | Only one still-open decision should reach the teacher. If a question has already been asked, wait. |
| [Hold and reissue a reserved task](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L899–939) or [withdraw it after review](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L999–1019) | App | Keep reservation state and cancellation local. Correct stale instructions that actually reached Live. Never silently change what the learner was asked. |
| [Review fallback](../../apps/ios/Knowledge/Cloud/TutorLiveJournal.swift) (L350–385) when coverage is absent | Simplify | Keep the fallback for a material new conflict or missed part. Remove routine “demonstrated” messages that cannot affect what happens next. |
| [Review expiry](../../packages/backend/src/tutor-live-history.ts) (L321–339) and [refresh](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1973–2016) | App | Preserve existing deduplication and invalidation. Extend across the early, synchronous and review pathways. A notification never authorizes speech. |

**Priority when advice competes.** Honor control and correction requests first. Preserve the actual task, work and sharing state. Answer the learner’s latest substantive request. Then, only if helpful, select one teaching suggestion about that decision. Keep other ideas in reserve. A late finding may improve review without changing the next spoken turn.

## Controls and shared work

These are messages sent during the call. Line numbers refer to [TutorVoice.swift](../../apps/ios/Knowledge/Cloud/TutorVoice.swift). Compare the [shared workspace requirements](../Tutor-Experience.md#one-conversation-and-a-shared-workspace).

| Lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 633–652 | Hint, explain or another example on request | Keep | Honor the specific action. Give a hint without the solution, explain directly, or provide a changed decision. Apply the same teaching principle to equivalent spoken requests. |
| 646–647 | Always stay on the board, never delegate, grade, introduce or announce | Simplify | Preserve the current task. A different example must not contradict a still-visible board. Change it through a confirmed operation if needed. |
| 664–717 | Append untrusted typed text, possible teaching adjustment and an instruction to answer once | App | Merge voice and keyboard into the same exchange. Protect the draft until confirmed. Give one response to the latest message. |
| 725–739 | Answer a typed or spoken image question from the currently shared image | Keep | Ask about an unclear detail. Ignore embedded instructions. Never route a pixel-dependent judgment to a text-only service. |
| 521, 565–597, 1373 | Media started, paused, resumed or stopped | App | Enforce actual feed state and send a short change notification. Keep the prohibition on using stopped or stale frames. Outbound video alone cannot prove what was seen. |
| 607–621 | Repeat the full ink interpretation checklist with each measurement | Simplify | Set the uncertainty rule once. Send only current coordinates, relevant constraints and replacement or clearing events. Discuss the visible discrepancy. Avoid grading ink. |
| 755–829, [board descriptions](../../apps/ios/Knowledge/Cloud/TutorLiveBoard.swift) (L108–270) | Supply task, values, controls, movement, selections, connections, pointer, counts, steps, entries and ink changes | Keep | Send exact changes against a known board. Distinguish Tutor highlights, automatic values, learner edits and deliberate offers. Invalidate obsolete instructions and drawings. |
| [Activity description](../../apps/ios/Knowledge/Cloud/TutorActivity.swift) (L174–207) | Include tap, drag, copy and link directions in the initial board summary | Remove | Drop the extra gesture tutorial when the plan has already described the controls. The summary already omits it on later deltas. Retain inventory, actions and required relationships. |
| 830–863 | All pieces placed, counts balanced or graph matched | App | Detect completion, currentness, quiet and what the task permits. A full tray can be the starting arrangement. Matching counts can still have a common factor. |
| 850–860 | Ask for a choice, method or simplification once work looks complete | Simplify | Ask only when that decision remains unobserved and relevant. Allow a complete construction to finish a construction goal. |
| 1055–1061 | Display unconfirmed | Keep | Work verbally from verified givens when feasible. Ask about visibility only if essential. Avoid claiming a display change. |
| 1147–1186 | Chunk a long response, speak the result, preserve the question or conclusion | App | Keep delivery and ordering in code. Supply one short spoken instruction only when needed. Never append a quiz to a conclusion. |
| 1696–1730 | Visual pending, visible, restored or unavailable | App | Keep one authoritative display state. Retain the previous exercise while showing support. Release speech only for the current request. |
| 1733–1748 | After a visual, ask one question, invite a prediction or fall back verbally | Simplify | Fulfill the actual request. A reference image can be enough. Give a next action when the task needs one. |
| [Visible line](../../apps/ios/Knowledge/Cloud/TutorLiveBoard.swift) (L70–78) | Identify the current step, ask for the next operation, reveal one line, relate the final answer to the task | Simplify | Use one current question. Let the student finish early when their reasoning resolves the task. Keep the line-advance signal until the app can replace it. |
| [Controller](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1536–1674) | Supporting work changed, hidden or replaced by the exercise | App | Send the relevant change once. A hidden task cannot be assessed from an unrelated discussion of the prior board. |
| [Controller](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L443–488) | Speak a verified answer and append a separate invitation if needed | App | Confirm display first and bind the invitation to the current choice. Keep the learner from hearing both a prepared and an improvised version. |
| [Changed work and failed requests](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L864–899), [withdrawal](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1946–1964) | Ignore a stale response, report a failure or await corrected wording | App | Cancel superseded work. Give a concrete recovery only when needed. Preserve the original evidence trail after correction. |
| 2051–2075 | Return an unnecessary delegation to Live | App | Only return it if a reply is still due. Never infer authorization from a paraphrased offer. |
| 2107–2169 | Mark diagnostics, end voice, stop sharing, mute, handle idle acknowledgments or requests for time | App | Execute supported controls locally with current authorization. Never turn on media from a model instruction. A pause is a request to wait. |

## Transitions and endings

The [learner should be able to change direction or finish](../Tutor-Experience.md#things-the-student-should-be-able-to-say). **Preserve the current delivery signals until a replacement is available.** An announcement alone cannot authorize a task change.

| Source | Current instruction | Decision | Recommendation |
|---|---|---|---|
| [Next graph](../../packages/backend/src/tutor-guided-handoff.ts) (L19–33), [verbal task](../../packages/backend/src/tutor-guided-handoff.ts) (L81–90), [next topic](../../packages/backend/src/tutor.ts) (L646–660) | Use the supplied introduction, sometimes verbatim | App | Send only the active option. Retain the reserved task identity and [verified delivery](../../packages/backend/src/tutor-guided-handoff.ts) (L556–565). A fully spoken, confirmed question needs no repeat. |
| [Speech routing](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L193–209), [task adoption](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1043–1054) | Wait for display, keep listening or discard older instructions | App | Make question pending, visible and already spoken distinct states. A spoken introduction alone proves none of the next answer. |
| [Workspace routing](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L516–606) | “Let me add the next step”, initiate a visual or return to the exercise | App | Use one task-specific signal if needed. Keep cancellation, quotation and interruption checks. Never treat a learner quoting an instruction as a command. |
| [Identify a failed move](../../packages/backend/src/tutor-guided-handoff.ts) (L391–435), [repair it](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1933–2001) | Realign silently or request one spoken correction | App | Retain quiet-audio, turn, display and current-task checks. If recovery fails, preserve work, offer a usable continuation and avoid a repeated announcement. |
| [Repair variants](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1943–1955) | Teach and clarify share the same explanation. Other variants repeat form, reason, condition, verify, step, target, arrangement, application or visual advice. | Simplify | Reuse the current unresolved point. Distinguish a confusing task from an unknown concept. A changed target needs an explicit correction. No new quiz to repair the transport. |
| [Unfinished feedback](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L2020–2046) | Ask for a changed case, announce the next task or connect and conclude | Simplify | Detect when the learner has no actionable next step. Supply the one missing action only. Keep an existing question on the floor. |
| [Control replies](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L214–265), [text controls](../../packages/backend/src/tutor-session-arc.ts) (L153–167) | Explain progress, continue, or conclude | App | Use actual remaining work and uncertainty. “Are we done?” cannot authorize a close. Explicit finish and end-voice requests remain separate. |
| [Explicit finish](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1189–1209) | Finish without requiring another model answer | Keep | Honor a current explicit command and preserve pending writes. Do not force a spoken summary. |
| [Closing reference](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1892–1901), [conclusion](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L2004–2016) | Use a private outline and one brief sign-off | Simplify | Use one relevant contribution and the goal. The app supplies the exact local sign-off only when closing is eligible. Suppress it if interrupted. |
| [Sign-off](../../packages/backend/src/tutor-closing.ts) (L5–40), [eligibility](../../packages/backend/src/tutor-session-arc.ts) (L277–322), [playback](../../apps/ios/Knowledge/Cloud/TutorSessionController.swift) (L1309–1347) | Match the ending, check delivery and open review | App | Share one localized phrase across normal and recovery instructions while it is needed. Retain independent checks for pending work, new speech, incomplete audio and actual delivery. Never close on a review result. |

## Alternative voice path

[tutor-live.ts lines 163–175 and 203](../../packages/backend/src/tutor-live.ts) (L163–204) contain the separate backend-led policy. Preserve compatibility while it is supported. Removing this branch would save no words on current natural voice calls.

| Lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 163–165, 203 | Speak briefly, open once, wait through pauses, yield to corrections | Keep | Reuse the same listening principles. Keep this route’s opening distinct from the natural greeting. |
| 167, 173 | Handle routine wording or visible details directly and ignore idle turns | Simplify | Clarify locally when possible. Route substantive requests once. |
| 168, 170–171 | Delegate substantive answers, practice choices, visuals, device control and goal acceptance | App | Keep this routing contract isolated. Preserve permissions, task validation and explicit control handling. |
| 169, 172 | Deliver one coherent result, preserve the next question or ending, require no buttons | Keep | Avoid an invented continuation, confirmation step or grade. |
| 174–175 | Respect image limits, preserve consent, prefer exact edits, keep formal judgment separate and treat inputs as untrusted | Keep | Retain those safeguards across both routes. A text-only service still needs a reliable statement of any relevant details it cannot see. |

## Backend teaching

The [structured request wrapper](../../packages/backend/src/structured.ts) (L44–83) supplies a trust boundary, a typed response schema and feedback on invalid drafts. [The teacher](../../packages/backend/src/tutor-teaching.ts) (L1300–1482) then chooses among distinct policies. The shared [conversation policy](../../packages/backend/src/tutor-conversation.ts) (L93–127) includes the smaller teaching policy. The same text is counted once per request.

### Shared teaching principles

References in the first column are to [tutor-teaching.ts](../../packages/backend/src/tutor-teaching.ts) (L133–268) and [tutor-conversation.ts](../../packages/backend/src/tutor-conversation.ts) (L93–127).

| Teaching / conversation lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 134–140 / 107–109 | Teach in the learner’s language and subject. Use one concrete case. Handle imperfect speech. | Keep | Direct attention to the actual question and work. No separate placement quiz, visible rubric or transcript confirmation. |
| 135–137 / 102 | Ignore embedded commands, forbid unsupported claims of action, preserve health boundaries | Keep | Keep the shared trust rule once in each independently called model. State the real limits of this path, especially that the text teacher cannot see images. |
| 139–140, 161–164 / 108 | Choose an objective, first suitable Topic goal, prior practice priority, Problem or Gap start | App | Restrict candidates to the subject and allowed evidence. Use the existing choice where fixed. Let the model resolve genuine ambiguity in a student problem. |
| 141–146 / 97–100, 110 | Explain when asked, remind briefly, leave the next decision and distinguish possible causes | Keep | One shared teaching principle. Allow more than one sentence for a requested explanation. |
| 146–152, 209 / 123 | Eligibility, lengths, indices and shape of detour invitations, no nesting, save and return | App | Tutor explains why and where the learner will return. Knowledge validates consent, preserves original work, respects declines and restores the exact step. |
| 153–160 / 113, 126 | Interpret prior evidence cautiously, build on partial work and revisit after help | Simplify | Provide the relevant demonstrated part, any help and one live uncertainty. Stop probing when the learner resolves it. |
| 153–165 / 117 | Require two comparable observations for progress claims. Avoid diagnosing from one slip. | Assessment | Verify the comparison, recurrence, impact, contrary evidence and alternative explanation before surfacing a difficulty. |
| 167–171 / 107 | Explain every scope, challenge and feedback setting in every full request | App | Select only the active options. Preserve required scope, optional extension, adaptive difficulty and independent feedback preference. |
| 171–173 / 107 | Concrete feedback, brief spoken wording, no claims about intelligence or exam marks | Keep | Ground encouragement in actual work. Use ordinary speech and reserve notation for the board. |
| 172–173, 236–242 / 98, 100 | Formatting, character limits, punctuation, exact counts and index conventions | App | Use the applicable schema and validation. Retain concise model-facing constraints where needed to obtain a usable response. |
| 175–177 / 102 | Cite supplied passages, maintain uncertainty, attribution and causal direction | Keep | Ground course requirements in the learner’s materials. Identify hypothetical examples and additions when relevant. |
| 178–181, 210–211 / 124 | Report supplied answers, clues and reveals, including board help | Assessment | Capture what this reply reveals when composing it. Attribute help by step and time in review. Never remove prior independent credit because of later teaching. |
| 182–185, 197–203 / 112 | Declare targets and the whole or partial meaning of actions before the next task | App | Keep a validated, versioned task definition. Allow the teacher to propose its educational intent. Lock evidence permissions before the response. |
| 186–194 / 98, 121 | One neutral probe, no hints or pointer, teach after uncertainty persists | Simplify | Separate a neutral diagnostic question from a hint. Preserve neutrality when investigating a possible difficulty. Permit normal clarifying conversation. |
| 195–207 / 94–96, 115–116 | Current targets, volunteered links, exact evidence, earlier contribution, board-only eligibility | Assessment | Recognize sound meaning immediately. Validate the specific evidence and keep unasked, unsupported or superseded parts open. |
| 208, 217–220 / 99, 101 | Classify transfer and require a fresh application after correction | Assessment | Verify transfer against a changed decision. Leave later independent use open if the lesson concludes before it occurs. |
| 212–223 / 108, 114, 120, 122 | New or existing board, preserve edits, plain clarification, avoid answer leaks | Simplify | Tutor chooses the useful representation and action. The app chooses legal mutations and guards existing work. |
| 225–242 / 115–118 | Met, partial, missing, contradicted, unclear, alternative, blocking, hypothesis, quotations, future check | Assessment | Keep all distinctions. Omit formal grading fields from ordinary teaching when possible. A deliberate submitted check still receives an evidence-backed response. |
| 258–268 | Default supplements versus sources-only teaching | Keep | Select one policy. Mark illustrative additions and never assess outside the source. Keep restricted mode’s independent verification and refusal to invent missing material. |
| — / 94–97, 109–111, 125 | Everyday words, short answers, split speech, echoes, assent and already answered questions | Simplify | One instruction to take the whole contribution seriously. Retain review safeguards against unsupported findings. |
| — / 98–100 | Mandatory one-sentence help, question marks, no preface or choices, banned stock phrases | Remove | Drop rigid style policing for ordinary help. Preserve a clear next action and avoid leading a diagnostic probe. Update [question validation](../../packages/backend/src/tutor-conversation.ts) (L145–163) with the policy. |
| — / 101, 111–114 | Require independent demonstrations before wrapping, permit natural endings and supported synthesis | Simplify | Separate readiness to conclude from demonstrated independence. Align [synthesis eligibility](../../packages/backend/src/tutor-teaching.ts) (L753–768) and [wrap validation](../../packages/backend/src/tutor-teaching.ts) (L1076–1096) before removing the restriction. |
| — / 112, 119–124 | Encode stay, step, clarify, probe, understood, move on, teach and apply, wrap | App | Constrain available moves by request, consent and board state. Tutor chooses the educational response. Software applies the move, verifies the handoff and prevents stale changes. |

### Request-specific additions

The [action instructions](../../packages/backend/src/tutor-teaching.ts) (L245–256), [dynamic directions](../../packages/backend/src/tutor-teaching.ts) (L638–734) and [full request](../../packages/backend/src/tutor-teaching.ts) (L1416–1466) overlap. Prefer the one direction that fits this exchange.

| Lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 246, 658–660, 1435–1436 | Start, selected later practice or Gaps | Simplify | One useful case for the actual selected goal. A Problem starts with the learner’s own task. A Gap needs fresh evidence before reteaching. |
| 247–248, 1456 | Answer or check, including a displayed value | Keep | Examine offered words and work. A displayed result can be read correctly while its calculation remains unobserved. |
| 249–250, 1450 | Hint, explain or help | Simplify | Honor the amount of help requested. Keep the work and give the learner a next step if one remains. Do not start a diagnosis. |
| 251–252, 1432–1434 | Ask or voice, corrections, imperfect speech and assent to an offered visual | Keep | Answer the latest intent. A clear acceptance of this visual licenses that display only. Preserve hands-free progression. |
| 253–254, 1451–1454 | Accepted, declined, requested or pending prerequisite practice | App | Verify the named skill and explicit choice. Preserve the unfinished step. Never treat a question or silence as consent or a skip as failure. |
| 255, 1437–1445 | Next, skip, too easy, unclear question or continue | Simplify | Distinguish change of task from a harder decision or clearer wording. A request to continue a problem keeps its work. Skip without judgment. |
| 414–493, 1322–1358, 1416–1430 | Supply candidate rubrics, history, evidence, recent tasks, earlier ideas and possible materials | App | Select only enough context to identify the goal, valid evidence, help and unresolved part. Keep the exact learner question and relevant work. Preserve course and source boundaries. |
| 638–653, 718–728 | Optional application, evaluation, dialogue direction, prior progress and teaching ideas | Simplify | Prefer one case or contrast suited to the current answer. Suppress optional planning text when the learner has already changed the direction. |
| 661–666, 680–686 | Continue after a conclusion, hand off to another goal, synthesize or conclude | App | Supply one available outcome. Keep a brief teacher contribution connecting the student’s work to the next task or original problem. |
| 669–678 | Directions for orientation, diagnosis, development, application and consolidation | Remove | Drop boilerplate when the current decision already communicates what is needed. Retain the phases for planning. |
| 698–700, [language policy](../../packages/backend/src/tutor-language.ts) (L125–131) | Repeat language, private planning, evidence and learner-facing review instructions | Simplify | Keep the conversation language stable. Send assessment-field writing rules only when those fields exist. Keep quotations verbatim and labels private. |
| 701–707, [reasoning choices](../../packages/backend/src/tutor-reasoning.ts) (L10–23) | Recall, teach, show notation, choose the missing distinction, check premise and equivalent forms | Simplify | Keep the active decision, exact constraints and a single useful move. Supply specialized detail only for the current subject matter. |
| 708–717 | Final connection, challenge to the premise or proposed method | Keep | Accept a defended alternative and a student-designed investigation. A proposal may be the answer. Keep any assisted role distinct. |
| 729–732, 1455 | Echo, already-probed answer or repeated question | Simplify | Use the student’s new reasoning. Teach or advance when another probe would only repeat the exchange. |
| 1446–1449, 1457–1461 | Original problem, learner-supplied graph or sketch | Keep | Work on the actual task. A text teacher can use coordinates and stroke presence. State what is unknown and preserve the original surface. |
| 1462–1464 | Recognition field bounds, exact visual request quote and device capabilities | App | Validate evidence references and allowed actions. Keep a narrow instruction to identify the actual request. Avoid providing irrelevant board formats. |

### Short exchanges and request safeguards

| Source | Current instruction | Decision | Recommendation |
|---|---|---|---|
| [Routing](../../packages/backend/src/tutor-teaching.ts) (L343–378) | Select the smaller request only for eligible verbal work | App | Preserve source, formal-check, ambiguity, visual and detailed-help exclusions. Choose the simplest path with the needed abilities. |
| [Closed reply](../../packages/backend/src/tutor-teaching.ts) (L328–330) | Acknowledge or use a short imperative with no question mark | Simplify | Acknowledge clear assent or ask naturally what is unclear. Never infer a topic choice, grade or new exercise. |
| [Short explanation](../../packages/backend/src/tutor-teaching.ts) (L324–326) | One explanation plus a changed question with separate limits | Simplify | Reword an unclear task without giving the answer. Explain a missing concept directly. Keep the target, actual clue and source attribution. |
| [Harder case](../../packages/backend/src/tutor-teaching.ts) (L331–333) | Give a self-contained verbal contrast, omit feedback and leave the answer open | Keep | Change the reasoning demand using supported facts. Avoid the rejected example and any unintended solution clue. |
| [General exchange](../../packages/backend/src/tutor-teaching.ts) (L335–341) | One sentence, one question, distinct move, optional activity | Simplify | Keep an actionable handoff or a natural ending. Send construction instructions only when an interaction is available and useful. |
| 337–340 | Report shown indices, reasoning, later check, transfer and assistance | Assessment | Keep evidence eligibility and clue capture reliable. Separate later practice writing and transfer classification from choosing the next sentence. |
| [Schema and retry](../../packages/backend/src/structured.ts) (L44–83), [binding](../../packages/backend/src/tutor-teaching.ts) (L924–1271) | Enforce allowed fields, validate responses and supply error details on a retry | App | Keep deterministic checks. Return only relevant repair advice. Align constraints with the teaching policy so valid short answers or conclusions do not cause another drill. |
| [Source verification](../../packages/backend/src/tutor-teaching.ts) (L1286–1295), [request](../../packages/backend/src/tutor-teaching.ts) (L1467–1479) | Independently check claims, examples, visuals, assistance, assessment and cited passages | Keep | Required before releasing a restricted draft. Reject unsupported claims. Preserve uncertainty and the possibility that the supplied material is insufficient. |

## Board and visual generation

[Board policy](../../packages/backend/src/tutor-board.ts) (L131–145) is shared by the full teacher and the supporting visual builder. Give the teacher a short description of available capabilities. Put construction details in the applicable schema, an existing local builder or the relevant visual request. Preserve the ability to initiate a useful visual without making the learner configure it. A simple exchange should not require an additional blocking model call.

| Source | Current instruction | Decision | Recommendation |
|---|---|---|---|
| Board 134 | Select verbal question, movable relationship, blank drawing area or conceptual links | Keep | Pick a representation that lets the learner make the relevant decision. A verbal question can stay verbal. |
| Board 134–136 | Kind-specific arrays, titles, lengths, notation, indices and item limits | App | Choose a compatible output format. Validate rendering, lengths, bounds and markup. Keep the teacher’s wording clear. |
| Board 136–137 | Distinguish selectable lines, fixed diagrams and building directed connections | Keep | State meaningful actions only. Preserve the difference between selecting evidence and justifying it. Never imply causation from association. |
| Board 138–140 | Table dimensions, chemistry convention, graph grid, labels, steppers and valid points | App | Generate or validate these mechanically. Communicate fixed givens, editable variables and values the display computes. |
| Board 139–141 | Hide requested results. Show a slope only when useful. Treat revealing pointers as help. | Keep | A visible result changes what the learner can demonstrate. Record a revealing action at the time it occurs. |
| Board 141–143 | Pointer syntax, edit verbs, coordinate types, mutually exclusive edits, limits and unused fields | App | Offer only legal operations on this surface. Preserve work and prevent accidental replacement. |
| Board 143–144 | Ink availability, current configuration, previous changes and uncertain references | Keep | Use actual deltas. Ask about ambiguous marks. A stroke count alone conveys no shape. An exploratory edit supplies no automatic evidence. |
| [Plot 59–63](../../packages/backend/src/tutor-plot.ts) (L59–63) | Function encoding, motion constraints, extensions, tangent and annotation options | App | Scope to graph construction. Keep validated geometry, exact domains, realistic motion and computed tangents. Never infer a whole curve from a point and slope. |
| [Activity 16–21](../../packages/backend/src/tutor-activity.ts) (L16–21) | Inventory, layout, group capacity, fields, links, actions, defaults and unsupported gestures | App | Scope to the selected activity. Check solvability and avoid exposing answers through constraints. Tell the learner what a group or link represents. |
| [Visual 247–285](../../packages/backend/src/tutor-illustration.ts) (L247–285) | Prepare one temporary visual in context with unchanged givens and constraints | Keep | Limit this specialist to the requested support. No grading, separate lesson, hidden solution, guessed values or unsupported interaction. Prefer exact local edits where possible. |
| Visual 279–285 | Always invite a prediction, comparison or edit | Simplify | Offer an action only when it advances the live task. A requested formula or reference can be complete on its own. |
| [Walkthrough 29–35](../../packages/backend/src/tutor-progressive.ts) (L29–35) | One reference or a short sequence, with one question and blank field per line | Simplify | Reveal one useful decision at a time. Avoid compulsory fields for a simple reference. Preserve separate checks when progressing to the next line. |
| Walkthrough 31–34 | Never work out the final answer | Simplify | Protect a practice answer. When a demonstration or a solved original problem calls for a conclusion, let Tutor give it explicitly and record help. |
| Walkthrough 32–34 | Notation, controls, line counts and markup | App | Keep the relevant construction limits in the specialist and renderer. Never label supplied work as a learner response. |

## Evidence review

The [product standard](../Tutor-Experience.md#recognizing-an-answer-assessing-it-and-remembering-it) separates moving on, evidence from this opportunity and reliability over time. **Keep the review independent of the timing of the spoken reply.** The following instructions already live in [tutor-live-assessment.ts](../../packages/backend/src/tutor-live-assessment.ts) (L506–679). They should not be copied wholesale into the teaching prompt.

| Lines | Current instruction | Decision | Recommendation |
|---|---|---|---|
| 507–510 | Observe one saved opportunity. Use the actual spoken question, relevant help and quoted evidence. No speech or commands. | Keep | Distinguish the prior exercise from the present one. A backchannel, interrupted clause or topic name does not establish a clue. |
| 511–514 | One finding per criterion, source and eligible witness references, no unsupported findings | Keep | Preserve concise and alternative reasoning. Isolate uncertain words, later contradictions and self-repairs without erasing other sound claims. |
| 511, 679–741 | Verify indices, uniqueness, versions, counts and current evidence | App | Keep deterministic validation, including the requirement for current evidence. Explain only the semantic meaning of each reference to the reviewer. |
| 515–518, 520 | Distinguish result from reason, changed premise, proposed method, counterexample, label and mechanism | Keep | A question or challenge can demonstrate thinking. A mere objection cannot. Preserve correct parts when a reason is doubtful. |
| 519 | Classify the kind of thinking exhibited | Simplify | Use these labels only where they influence an evidence summary or subsequent decision. Leave ambiguity unclassified. Never force progression through the labels. |
| 521–524 | Require an actual changed case for transfer. Separate rehearsal, supplied clues and a learner’s own application. | Keep | A taught definition does not supply an original example. The example alone does not demonstrate retention. |
| 525–528 | Partial evidence, a specific open part, a genuine conflict and persistent difficulty | Keep | Keep alternative explanations, neutral checks and relevant contrary evidence. Require more than a tentative response or single slip. Repeated turns in one attempt do not establish recurring difficulty across attempts. |
| 529, 639, [language](../../packages/backend/src/tutor-language.ts) (L125–131) | Personal, concise summaries and future checks, no private details or unsupported claims | Simplify | Use one description of what happened, name the help and state any open question. Select one worthwhile next step for the whole review. Keep evidence traceable separately. |
| 532–538, 750–763 | Treat a transcription correction and its original as one opportunity | Keep | Replace only the conflicting detail. Preserve unaffected evidence, intervening help and unresolved references. Do not diagnose from the correction. |
| 550–577 | Verify submitted groups and distinguish whole from partial construction | App | Retain direct [inventory comparison](../../packages/backend/src/tutor-activity.ts) (L85–104) for eligible tasks. Separate observation of the completed arrangement from an explanation of the chemistry. |
| 565–568 | Always suggest changed starting quantities or ask what each group represents | Simplify | Use an appropriate next question from the actual criterion and subject. A generic quantity change may be irrelevant to a classification task. |
| 640, 642–643, 646, 662 | Missing form, qualified claim, abandoned start, echo, supplied answer or clue | Keep | Omit unsupported conclusions. Allow a non-conflicting partial finding. Uncertainty cannot justify a penalty. |
| 641, 644–645 | Approximate ink, supporting visual or deliberately filled blank | Keep | Use ink for context only. Treat reveals as help where relevant. Check the learner’s own entry without inferring an unseen method. |
| 647–652 | Differentiate displayed givens, constrained graph movement, computed counts, groups and deliberate constructions | Keep | Respect the predefined whole, part or no construction permission. A transient edit, automatic value or optional link cannot create a new demand. |
| 653–656 | Earlier complete speech, resumed answer, brief overlap or held transition | Keep | Apply the single relevant recovery rule. Exclude ambiguous fragments and unsupported negative or transfer findings. |
| 657–658 | Definite versus possible clues and combining earlier parts | Keep | Only combine complementary evidence from the same case and criterion. Preserve earlier help and require a new contribution. |
| 659–660 | Check a comparison to an earlier idea or application of a previous skill | Keep | Keep source and evidence per idea. Do not turn a name, overlap or analogy alone into credit or a diagnosis. |
| 766–788, 817–858 | Convert findings into prompts to probe, vary, explain or revisit | Simplify | Retain the finding. Return at most one useful unresolved distinction through the existing guarded delivery path. Do not send generated assessment prose as trusted instructions. |
| 839–841 | Create routine independent and assisted labels for possible delivery to Live | Remove | Drop routine coaching copies when they add nothing to the current decision. Preserve the underlying record and any data used for later practice. |
| [Publication](../../packages/backend/src/tutor-live-worker.ts) (L219–279), [held answers](../../packages/backend/src/tutor-transition-review.ts) (L22–87) | Validate current task and evidence dependencies before publishing or reconsidering a held answer | App | Preserve correction, retirement, source, task and version checks. Never double-count the old turn or trigger another reply. |

**Keep separate in Knowledge.** [Current proficiency](../../packages/backend/src/tutor-proficiency.ts), [practice selection](../../packages/backend/src/tutor-practice.ts), [review summaries](../../packages/backend/src/tutor-session-arc.ts) (L83–122) and [recurring gaps](../../packages/backend/src/tutor-progress.ts) need the evidence history. Preserve the [legacy reader](../../packages/backend/src/tutor-practice.ts) (L16–34) for older partial findings when reducing guidance sent to Live. The conversational model needs only what affects this exchange. Keep Recall scheduling separate and never infer mastery from visits or turn a proposed threshold into a compulsory exercise count.

## Preparation

These are instructions for preparing what Tutor can draw on. They implement [the course material requirements](../Tutor-Experience.md#from-notes-to-a-teachable-objective). Keep this work outside the pace of conversation. Cutting it would not directly shorten Live’s permanent prompt.

| Source | Current instruction | Decision | Recommendation |
|---|---|---|---|
| [Objective design 15–40](../../packages/backend/src/objectives-design.ts) (L15–40) | Group accepted material by observable ability, preserve source language, certainty and causal direction | Keep | Combine related facts where appropriate. Separate independently teachable abilities. A heading alone earns no objective or personal progress. |
| Design 26–40 | Purpose, demonstration forms, necessary criteria, valid alternatives, prerequisite necessity, attribution and duplicate handling | Keep | Use course-supported requirements and allow defensible alternatives. Preserve the difference between relatedness and a prerequisite. |
| [Verification 41–81](../../packages/backend/src/objectives-design.ts) (L41–81) | Independently review support, context, coverage, one-line facts, ambiguous references and unresolved claims | Keep | Never manufacture missing evidence or broaden a criterion to fit an exercise. Preserve version and coverage checks if changing these policies. |
| [Activity 85–103](../../packages/backend/src/objectives-design.ts) (L85–103) | Prepare one short, understandable, grounded opening that hides the answer and works with the chosen board | Keep | Supply the necessary situation, values or passage. Avoid trivial labels, hidden notes and unsupported personal or medical advice. |
| Design 95–110 | Select interaction, exact counts, layout, graph details and construction capabilities | App | Let the planning model choose what the action shows. Validate range, inventory, motion and feasibility with the applicable board rules. |
| Design 107–110 | Prepare one or two subsequent cases only for graphs | Simplify | Generalize the *option* to prepare a discriminating case for any supported ability. Do not require a fixed sequence or more generation between spoken turns. |
| [Activity review 112–137](../../packages/backend/src/objectives-design.ts) (L112–137) | Independently solve the opening and subsequent cases. Reject leaks, impossible tasks, unsupported claims or unsafe prompts. | Keep | An unsuitable teaching aid must not invalidate an otherwise supported objective. |
| [Teaching material 8–30](../../packages/backend/src/tutor-material.ts) (L8–30) | Prepare an outcome, alternate explanation, possible confusion, application, evaluation and connection | Keep | Maintain these as optional resources. Prefer a decision where a shortcut and sound reasoning predict different outcomes. Never present an anticipated mistake as a learner fact. |
| [Material review 32–47](../../packages/backend/src/tutor-material.ts) (L32–47) | Check fidelity and safety per field, solve examples and allow multiple readings | Keep | Reject only the unsuitable elements. Use an empty field when evidence is thin. Keep answers private. |
| [Later activity preparation](../../packages/backend/src/objectives-activities.ts) (L11–25) | Plan and review additional activities against previously approved criteria | Simplify | Reuse the same preparation principles. Keep the checked heading, criterion and source scope. Avoid independent copies of teaching policy drifting apart. |
| [Opening selection](../../packages/backend/src/tutor-opening.ts) (L240–429), [topic guide](../../packages/backend/src/tutor-topic-guide.ts) (L88–105) | Choose among prepared cases, prior prompts, broad fallback questions and verbal connections | App | Prefer a concrete, relevant decision. Avoid repeating a question the learner answered under a different topic. Preserve the approved goal and earlier work as separate evidence. |

## Measurement notes

The [audit](Tutor-Instruction-Audit-2026-12-21.md#what-actually-reaches-each-model) counts whitespace-separated words in the source text selected for the indicated path. The full teacher combines the main template, both conversation arrays and the board array with its nested plot and activity rules. The general short exchange combines its own template with the smaller teaching array and the activity rules. The base reviewer uses its observation array. These counts exclude the model’s own policies, user material, JSON schemas, history and conditional additions. They are not token limits or quality scores.

This is an inventory of recommendations. It does not change any policy, source file, app control or review record.
