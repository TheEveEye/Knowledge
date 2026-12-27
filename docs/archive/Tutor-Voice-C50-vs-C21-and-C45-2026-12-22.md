# Working memory in C50, C21 and C45

22 December 2026 · [Experience goals](../Tutor-Experience.md#how-a-lesson-should-unfold) · [C21 restoration and exact wording](Tutor-C21-Restoration-2026-12-22.md) · [Previous round](Tutor-Voice-C44-C49-2026-12-22.md)

**C50 gave the learner two chances to use an answer after Tutor had accepted it.** In C45 Tutor described how repeating a phone number works and ended the lesson. In C50 Tutor asked the learner to explain the example. That gave the learner room to bring up chunking and gave Tutor something specific to teach. Later the learner used the sketchpad to answer the question that opened the lesson.

Before seeing the diagnostics, the learner reported that C50 felt much better. Tutor stayed with the answer, gave examples, connected topics and referred back to the learner’s ideas. The clearest evidence for that experience is in the conversation. The saved review captures little of either exchange.

| Call | Voice instructions | Time | Tutor questions¹ | Learner words¹ | What the learner got to do |
|---|---|---:|---:|---:|---|
| C21 · L17 · R38–R41 | Original, 220 words | 8:07 | 13 | 455 | Choose a meaning of “pitch” from a new clue and distinguish attention from storage in a card game. |
| C45 · L39 · R106–R109 | C30 option, 293 words | 1:45 | 4 | 89 | Answer once per goal. The learner offered the card game. Tutor named the relevant features and left it there. |
| C50 · L44 · R119–R122 | Restored C21, 220 words | 3:43 | 6 | 248 | Apply rehearsal, introduce chunking and reason about how a mental picture helps interpret words. |

¹ Approximate transcript counts. Question marks can include a compound question. Learner words include fillers and exclude isolated punctuation. The two additional replies in C50 contained about **70 and 79 words**. The four other replies totaled 99, close to C45’s 89. These measures locate where the conversation changed. They cannot establish learning.

## The two exchanges that changed the feel

**01:17–02:00 · From rehearsal to chunking.** All three lessons had the same course example and the same criterion about explaining it. C45 said “like repeating a phone number before entering it” and signed off. C50 asked, “For example, how does repeating a phone number to yourself before entering it show the phonological loop at work?” C21 had asked almost exactly the same question. In C50 the learner described keeping the number available until saving it, then suggested that grouping also helps and that phone numbers all use three-digit blocks. Tutor distinguished keeping sounds active from organizing digits into fewer groups, and qualified the claim about number formats.

The learner could have answered the phone question by repeating the original explanation. Its value came from leaving the example open to the learner’s own reasoning. The learner introduced grouping. Tutor supplied the term *chunking* and the contrast. It did not ask the learner to test the three-digit claim.

**02:34–03:40 · Back to the opening question.** The prepared task supplied a cup and its location. The learner added its appearance. Tutor then put the cup above a plate in a sentence and asked how the sketchpad could help the listener understand it. That required using an earlier idea about incoming words and retrieved knowledge. The learner pictured the cup on a plate, introduced prototypes and wondered about priming and perceptual set. Tutor used that picture, returned to the word “above” and cautiously described retrieval and integration. It did not establish which meaning of priming the learner intended.

This is where C21 went further. The learner had offered two meanings of “pitch”. Tutor changed the sentence to “The coach called from the pitch” and let the learner identify the decisive clue. Later it kept the card positions fixed and added a spoken clue. The learner had to say which component kept the locations and which shifted attention. In C50 Tutor never asked whether “above” required touching. A useful continuation would have been

> If the cup were hanging a few inches above the plate, would the original sentence still be true?

A cup on a plate is a plausible image. The question would reveal which details the words supply and which the listener adds from experience. It also lets the learner show the difference without assuming a misconception.

**Where moving on made sense.** At 02:09 the learner named both directing attention and coordinating the other parts of working memory. In C45 “coordination” had left its object unspecified. C50 had less reason to pursue that point. The [Working memory example in the brief](../Tutor-Experience.md#working-memory--accept-the-simple-answer) explicitly allows a short answer to settle a question. Even C21 sometimes asked for repetition, including the card example the learner had just given.

## Which instructions best explain the difference?

The voice request checksum confirms that **C50 used the same complete fixed instructions as C21**. C45 used the later C30 adaptation. All three used GPT Live 1.2 with direct feedback, adaptive practice and permission to go a little further. All three stored the purpose “Explain what helps someone understand a sentence.” C45 and C50 had identical objective versions, criteria and prepared teaching material for all four goals. C21 shared three of those versions and had an earlier version of the opening objective.

| What changed | C21 and C50 | C45 | How well it fits |
|---|---|---|---|
| What counts as finishing | “Use one connecting case if needed before closing.” Then “connect their example to the goal, mention any uncertainty”. The final plan can say “An application of one part may still leave a link open.” | The fixed ending specified the sign-off. The plan said “Final goal. Conclude when resolved.” A separate optional cue could still invite a link. | **Strongest fit.** C50 explicitly returned to sentence meaning, let the learner use the cup and then closed on their explanation. |
| What to do with a sound answer | “Combine their answers. Probe one missing link before supplying it.” The next-task instruction repeats “Join their answers. Probe one missing part before explaining. Once clear, bridge by name…” | “Build on earlier answers.” More specific prompts target a doubtful rule or unclear construction. The transition begins “When ready, introduce…” | **Plausible.** Correct individual definitions can still leave their relationship unexplored. The instruction for the move to attention arrived too late to explain the phone question. |
| What stays in view | The greeting names the purpose. The private plan repeats it and can include earlier ideas, likely confusions and possible applications. | The goal remained available. The greeting spoke more generally about making sense of information. The plan prioritized current evidence and the next task. | **Plausible.** Sentence meaning was the opening, the last question and the conclusion in C50. C45 mentioned it early but never asked the learner to return to it. |
| What disappeared | “Teach briefly” applies when unfamiliar. The fixed text has fewer instructions for notation, visuals, device actions and confirmation. | Includes “Speak briefly” and detailed instructions for announcing and confirming displays. | **Weak evidence.** The restored private plan can offer more teaching options. These verbal lessons required no visual tool. A shorter prompt or fewer options alone cannot explain the result. |

[Fixed C21 wording](../../packages/backend/src/tutor-live-c21.ts#L25-L28) · [C21 transitions and ending](../../packages/backend/src/tutor-live-c21-brief.ts) (L118–133) · [Examples and prior ideas](../../packages/backend/src/tutor-live-c21-brief.ts) (L175–213) · [Comparison plan](../../packages/backend/src/tutor-live-brief.ts) (L188–241) · [Optional connection](../../packages/backend/src/tutor-connections.ts#L87)

## What the earlier versions had in common

One instruction survived across **every fixed prompt from C16 through C40**, including the five earlier reference sessions. It explicitly tied the learner’s example, reasoning or work back to the purpose at the end. C18–C29 also explicitly invited a connecting case if needed. These are separate moves. The learner can work out the link, or Tutor can simply summarize it.

| Original wording | What carried over |
|---|---|
| C21 asked for a connecting case if needed and a return to the learner’s example. | C50 restored both. |
| C30 and C31 said “At the end connect their reasoning to the goal, note any open point”. C35 and C37 said “At the end connect their work to the goal, mention any gap”. | The C30 option used in C45 kept the prediction and counterexample instruction. It dropped the explicit return to the learner’s reasoning and the goal from the fixed ending. |

The [instruction audit](Tutor-Instruction-Audit-2026-12-21.md) proposed simplifying the different reasons to stay with an idea into one choice about what remained unresolved. C41–C49 no longer explicitly asked for this link to the lesson goal in the fixed closing line. Baseline retained “a conclusion grounded in their work” and a question to separate two explanations. Experimental gave Tutor discretion over when to challenge. Both shared C45’s general brevity and transition instructions.

The risk with that simplification is visible in C45. All four individual questions can sound resolved while the learner has yet to explain how the ideas fit together. A lesson can still end cleanly in the app. **C50 gave the learner the job of making the connection before Tutor summarized it.** That is the part worth preserving. The history supports this interpretation without establishing the effect of any single sentence.

The model receives only the chosen version. The checksum covers the fixed text. The plan code and logged events show what later guidance was available, with no record of which words influenced a reply. The workbook’s *Live wording* tab preserves each fixed version in full.

## What the app could have changed

- **Order and task wording.** C50 restored C21’s order of meaning, rehearsal, attention and the sketchpad. C45 put rehearsal last. C50 also asked about the executive’s role and gave the cup task where C45 asked how to recognize executive involvement and invited a sketchpad example. C47 put rehearsal second under Baseline and moved straight to attention. Order alone is insufficient.
- **The number.** At 01:03 the learner reached “you repeat it” within “you repeat it mentally”. The phone immediately [requested an audio repeat](../../apps/ios/Knowledge/Cloud/TutorSpeechRouting.swift) (L394). It withdrew that cue at 01:11. The [handling of a provisional request](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L1054–1077) could have delayed the next task. The phone released the central executive question only at 01:51, after the learner had explained the phone number. **That transition instruction came too late to cause the 01:17 question.** In C21 the next question was available from 02:33 and Tutor still pursued the phone example. Both lessons had the same course criterion to draw on.
- **Background assessment.** At 01:15 the assessor suggested a similar phone question. Tutor had begun replying at 01:11 and there is no logged send of that suggestion. At 02:43 the assessor suggested asking about brief holding. Tutor instead asked about sentence meaning. A suggested next step in the saved review is weak evidence for what directed the conversation.
- **The closing connection.** C21 logged two messages about learner contributions and a separate offer of a connecting case at 06:40. C50 logged three next-task releases, no separate teaching suggestion about the learner’s reasoning and no such offer. C45 also had three releases and no separate offer. The [lesson plan and the optional cue travel separately](../../apps/ios/Knowledge/Cloud/TutorVoice.swift) (L924–945). The standing instructions and plan are a stronger explanation for the cup question than a last-second intervention. A delivery receipt would still leave causality uncertain.
- **Other calls.** C22 used the same fixed instructions and initial byte count as C21 and C50. In 1:36 Tutor summarized the links itself. C24 and C25 kept the connecting-case instruction in a longer prompt, received explicit cues and asked the learner to connect a phone number with a map or spoken names with cards. The behavior can recur under different wording and disappear under identical wording.

## What the record can support

C50 began at 13:07:40 CET on 22 December on Pi release `20261222T120237Z-68c1bfef86d1`. Its 587 diagnostic events span four linked records. The first exercise appeared 0.71 seconds after tapping. The first Tutor transcript arrived after **11.92 seconds**, compared with 5.49 in C21 and 3.60 in C45. The connection stayed up. The device confirmed a clean ending and opened review, an improvement over C21’s unsuccessful attempt to close the session by voice. Timing is from the device and transcript, without a recording of audible playback.

The review marked all four goals demonstrated with one unassisted practice observation each. The task itself gave location. The learner added appearance. The phone-number application produced no additional observation. A brief “Yes” overlapped the last part of the sentence answer. The journal joined the fragments, replaced the pending review and left that answer unassessed. The summary highlighted meaning and the cup’s features. Its proposed next step returned to brief holding. It missed the most useful question about what the learner had inferred.

**Keep the restored version unchanged for the next comparison.** Judge the next opportunity by whether the learner’s contribution changes the next question, who works out the distinction and whether the learner can use it again. A repeated definition or a longer call earns no extra credit. C50 provides evidence of better dialogue and useful clarification. Independent use after help and retention remain open.
