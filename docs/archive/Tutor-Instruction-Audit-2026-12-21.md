# Which instructions should Tutor keep?

21 December 2026 · [Experience goals](../Tutor-Experience.md) · [Full instruction inventory](Tutor-Instruction-Inventory-2026-12-21.md) · [Five calls that worked well](Tutor-Teaching-Patterns-2026-12-21.md)

**Keep Tutor responsible for understanding the learner and deciding how to teach. Let Knowledge handle the mechanics of the lesson and the evidence of progress.** The most important change in voice is to stop several parts of the system from independently telling Tutor what to ask next. The biggest opportunity in text is to send only the instructions needed by the current task.

The standard in [Tutor-Experience.md](../Tutor-Experience.md#how-a-lesson-should-unfold) is whether the student can do something independently that used to require help. A useful conversation can move forward well before there is enough evidence to establish that. Several current instructions tie these decisions together.

The [inventory](Tutor-Instruction-Inventory-2026-12-21.md#delivery-paths) groups related instructions and the controls they depend on into **204 recommendations**. Each has one primary destination. Keep 69 in their current role, simplify 56, remove 12 requirements or duplicates, assign 57 to application logic and 10 to assessment. Some controls are already partly enforced in code. These totals describe the review across all paths. They cannot tell us how many instructions reached a particular call.

## What actually reaches each model

| Path | Size of the selected instruction blocks | What else happens |
|---|---:|---|
| [GPT Live 1.2](../../packages/backend/src/tutor-live.ts) (L103–130) | 399 words | An English guided Topic opening with direct feedback, adaptive challenge, a little extra scope and illustrations enabled. The short English greeting instruction adds 31 words when selected. |
| [Private voice plan](../../packages/backend/src/tutor-live-brief.ts) (L198–225) | 2,500 bytes at opening, 2,200 on guided updates, 1,900 otherwise | These limits apply to the focus section. Workspace data, a held next task, a connecting case and subsequent messages can arrive separately. |
| [Full backend teaching turn](../../packages/backend/src/tutor-teaching.ts) (L1431–1466) | 4,230 words | Includes 1,696 words of core policy, 1,315 of conversation policy and 1,219 of board instructions. Action, source and teaching directions add more. Used for text and some delegated voice work. |
| [General short exchange](../../packages/backend/src/tutor-teaching.ts) (L335–341) | 1,002 words | Includes 450 words of shared teaching policy and 230 of activity design. Clarification, explanation and harder-case requests have separate alternatives. |
| [Background voice review](../../packages/backend/src/tutor-live-assessment.ts) (L506–530) | 1,030 words | Base observation policy. Evidence-specific additions depend on the attempt. The review runs separately from Live. |

These are whitespace counts of the named source strings, excluding schemas, input data, shared request wrappers, retries and later updates. They measure different requests. **Do not add them together.** The [inventory](Tutor-Instruction-Inventory-2026-12-21.md#reading-the-inventory) maps their delivery paths, including the alternate voice policy, visual generation and course preparation.

**Timing matters in voice.** Across C21, C30, C31, C35 and C37, 63 of 80 logged guidance acknowledgments came after some additional Tutor output. That can include speech already in progress. The [receipt](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1253–1257) cannot tell us when the model used a suggestion, whether it was ignored or what the student heard. In C31 the redundant “Why” began at 04:01.1, just before review recognized the reason at 04:01.5. Tutor already had the reason in the learner’s words. A later reminder cannot reliably prevent that kind of repeat.

## Decisions with the biggest effect

| Decision | Change | Why it matters |
|---|---|---|
| **Keep** | Listen through corrections, credit precisely, respond to the learner’s example, explain when asked, preserve the actual givens and leave a meaningful step to the learner. | In C30, testing the learner’s exponential exception was a useful challenge. Keep the freedom to recognize that opening. |
| **Simplify** | Replace separate reminders to ask why, change one condition, try an application, challenge a rule and connect concepts with one choice based on the unresolved point. | C31’s learner had already explained the effect of a constant. A mandatory “why” made them repeat it. |
| **Remove** | Retire unconditional recall attempts, forced extra cases after every correction, obligatory gap mentions, repeated phase labels and generic instructions to ask another question whenever a transition is unavailable. | The student can ask for direct help, finish an original problem or settle a question early. A missing next task is a product state. |
| **Application logic** | Own timing, available controls, permissions, current work, visible task, accepted detours, transitions, recovery, cancellation and finishing. | C37 needed quiet during active work. C31 needed a real next task after a failed handoff. A silence timer alone cannot distinguish them. |
| **Background assessment** | Attribute clues, validate evidence, distinguish partial from independent performance, combine related contributions and decide what warrants revisiting. | C35’s turning point was near the right place on both sketches. Tutor supplied the sign cue. The learner corrected the direction. Each fact matters. |

## Five decisions the current wording leaves in tension

1. **Help or recall.** [Live](../../packages/backend/src/tutor-live.ts) (L121) says “Try recall once.” [Structured teaching](../../packages/backend/src/tutor-teaching.ts) (L701–703) also calls for immediate explanation on request. Direct requests take priority. Use recall only when it serves the learner’s current purpose.
2. **Wait or ask.** [Graph guidance](../../packages/backend/src/tutor-live-brief.ts) (L259–269) asks for reasoning after an edit. [Live](../../packages/backend/src/tutor-live.ts) (L122) says to stay quiet during edits. The app should distinguish a changing board from a completed, offered decision. Tutor should only ask for reasoning that still matters.
3. **Continue or conclude.** The [shared policy](../../packages/backend/src/tutor-conversation.ts) (L101) requires independent performance before wrapping Topic or Gaps. The [final connecting case](../../packages/backend/src/tutor-teaching.ts) (L708–712) allows a supported success to conclude. The [validator](../../packages/backend/src/tutor-teaching.ts) (L1076–1096) has a narrow exception. Permit a clear ending after useful supported work, retain the help and leave independence open. Change the validator and prompt together.
4. **Clarify or teach.** [Normal guidance](../../packages/backend/src/tutor-live-focus.ts) (L208–209) separates unclear wording from unfamiliar material. [Transition repair](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1941–1955) gives both the same explanation-and-application instruction. Preserve the distinction during recovery. In C37 the learner needed to know which side of the equation to build.
5. **Protect the course content.** The [focus builder](../../packages/backend/src/tutor-live-brief.ts) (L211–219) skips lines that exceed the remaining byte budget. It inserts many behavioral instructions before the [goal, evidence and criteria](../../packages/backend/src/tutor-live-brief.ts) (L307–362). Reserve room for the actual decision, essential qualifications and supporting information first. Drop optional coaching before those facts. The code permits an omission. The five calls do not tell us which lines were omitted.

## Proposed permanent teaching instructions

> Help the learner do more of the thinking independently. Lead the lesson in their language. Start from their goal and use their words, examples and current work.
>
> Listen through pauses, edits and self-corrections. Accept a concise answer when it settles the point. Say exactly what holds. When an answer fits two explanations, ask one question that helps tell them apart. If your wording caused the difficulty, clarify the task.
>
> Give the requested hint, explanation or demonstration directly. Leave the next useful decision to the learner. If their rule seems too broad, try changing one detail of their example. When independent use is still uncertain, look for a natural chance to try the idea without the clue. Skip anything they have already shown.
>
> Respect interruptions, corrections, changes of direction and requests to stop. Ask before a separate detour. Keep a specific problem in view. End with a clear action or a conclusion grounded in what the learner actually did.

This is the teaching portion only. Keep a short, trusted policy for privacy, source authority, safety, honest capabilities, private guidance and tool use. Preserve the selected feedback style, scope and challenge as separate settings. Keep the current model requirement, exact control phrases and visibility checks until the corresponding protocol can work without those phrases.

## What Tutor should get at the moment of teaching

Give Live the active goal, the exact task and visible work, the relevant source facts and one useful detail from the learner’s contribution. Include any help already given that affects the next decision. Keep learner and course text clearly separated from trusted instructions. Most exchanges can proceed with those facts alone.

When a correction or suggestion is needed, **choose at most one current teaching suggestion**. This proposed limit applies to optional coaching. Essential changes to the task, safety, consent, corrections and sharing status must always get through. A newer contribution can invalidate a suggestion. The app should discard it before sending, and explicitly correct an already-sent fact if necessary.

| What the app knows | What Tutor needs | What can stay out of speech |
|---|---|---|
| C21 already used a card game to explain remembered positions. | The learner’s example and the still-open question about switching attention. | Another request for a spatial example, ordered concept list and evidence labels. |
| C30 proposed that exponentials are special. | The exact claim and the distinction between height and slope. Let Tutor choose the contrast. | A list of alternative follow-ups, rubric indices and an unrelated tank question while the claim is open. |
| C37 requested time and is still editing. | Current groups and the fact that links are optional. Wait. On request, check the latest arrangement. | Repeated instructions about tap gestures, an automatic quiz on bond structure, or a spoken grade. |

### A worked example of what to remove

Take the instruction **“After a correction require one new application first.”** Three different events can look like a correction.

| What happened | What to do in the conversation | What to remember |
|---|---|---|
| Tutor misheard a number. | Use the corrected number and continue the same thought. | Replace the affected evidence. This was one opportunity. |
| The learner caught their own slip before Tutor helped. | Accept the repair. Ask about the reasoning only if a consequential uncertainty remains. | Credit what the learner actually supplied. |
| Tutor taught the missing relationship. | Give the learner a useful decision, ideally in their own example. Allow a fresh opportunity later if they are finished. | Record the supplied help and leave independent use open until observed. |

That single blanket rule can go. The educational aim of independent use remains.

## Recommended order

1. **Consolidate coaching first.** Give the current learner request precedence over a prepared question. Keep immediate audio repair and control handling. Combine early client hints, server guidance and review feedback for the same decision. Silence is a valid outcome. Never wait for assessment before a useful reply.
2. **Protect the lesson facts.** Reorder the focus budget. Keep the learner’s relevant example available across a topic change as conversation context only. Use one optional next case when helpful. Keep the other cases in preparation.
3. **Separate teaching from board construction and durable judgments.** Select the applicable board capabilities and output fields before composing a structured request. Preserve immediate checks needed for the current response, including explicit checks, source restrictions and validated actions. Save the longer analysis of independence, difficulty and future practice separately.
4. **Retire spoken control phrases last.** First replace each dependency with an equivalent confirmed action or delivery signal. Losing the ability to advance, restore work or close reliably would outweigh a shorter prompt.

For comparison across future real lessons, look for already-answered questions repeated, useful first replies after help requests, interruptions during work, confirmed next tasks and independent use on a changed case. Compare like tasks and settings. Watch for regressions in exact givens, consent, attribution of help and correction handling. Use [the five calls](Tutor-Teaching-Patterns-2026-12-21.md) as examples of decisions worth preserving. They span different builds and do not establish that prompt length caused an error.

This is a source and diagnostics review. No prompts, product behavior or learner records were changed. No new sessions or tests were run.
