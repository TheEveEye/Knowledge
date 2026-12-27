# Independent practice and the Knowledge home screen

Product flow and implementation · 26 December 2026 · iPhone and iPad

**Give students two obvious ways to start.** Choose **Tutor** to work with someone, or **Practice** to try something on your own. Keep **Recall** one row below for deliberate memory work. When Knowledge has a good reason to suggest a specific next action, put that action above the three controls. Leave room for the student to have a different plan.

## App and API

The **Knowledge** scheme connects the [iOS app](../apps/ios/README.md#independent-practice) to the deployed [Practice API](../apps/api/README.md#independent-practice). The library advertises support through `configuration.practiceV1`. For local development, run the **Knowledge Local** Simulator scheme against the [development stack](../apps/api/README.md#development) with migration 0016 applied.

The same [interactive workspace](../packages/backend/src/practice-workspace.ts) is available to every subject in Practice and on supported Tutor boards. The model describes a scenario, figure and up to five decisions. The app supplies native input, scrolling, accessibility and state. A graph can ask for a point, a choice among observations, a quantity or an explanation. A passage can pair a selected quotation with a written argument. A model can combine adjustable groups with a prediction. These examples illustrate choices the model can make for any goal.

For mathematical functions, the phone draws curves from their equations. A student can drag a point to build a line through a fixed anchor or move a slider to change a coefficient. Only requested answers count toward the assessment. After a check, **Explore graph** opens a copy where the student can trace the curve, move a tangent, shade an interval or adjust polynomial coefficients where applicable. Observations in a data set keep their original marks and values.

The server generates a fresh example only on request, checks it against the current sources and asks for a separate verification before saving it. The phone receives the problem without the solution. **Create a variation** carries the selected example and the decisions that needed help into generation. **Practice again in a day** places a request in Today once it becomes eligible. The request starts no background generation and creates no notification.

## What the student experiences

On Monday, a student can define proactive and retroactive interference. In Tutor, they need help working out which memory is disrupting the other. On Wednesday, Knowledge offers **Practice memory interference**. The student opens this problem directly.

> A pianist learns a new ending. When she tries to play the original, she keeps playing the new one.
>
> A cyclist learned the river route first and the park route later. Make the cyclist's mistake run in the opposite direction. Which route do they mean to take? Which route do they take instead?

The student selects **Park** as the intended route and **River** as the one actually taken. Feedback can now be precise. “You reversed the direction. The cyclist's older route intrudes on the newer one. In the piano example, the newer ending intrudes on the original.”

That establishes a correct reversal on a constrained task. We still have separate questions about whether the student can invent their own example, justify it or remember the technical name. Ask only the question that matters for this student's goal. If identifying the direction was the whole goal, **Done** is a good ending.

## The difference between the tools

| Student intent | What appears first | Who leads | What Knowledge can learn |
|---|---|---|---|
| **Tutor** · “Help me understand this.” | A topic, a problem or a known difficulty, then a conversation and shared workspace | Tutor adapts, demonstrates and asks questions. The student can redirect. | Which step was demonstrated, which clue helped and where to take the lesson next. |
| **Practice** · “Let me try.” | One complete task with the right workspace and a clear finish | The student works uninterrupted. Help is available on request. Feedback follows submission. | What the student did under these conditions, including any parts they handled independently. |
| **Recall** · “Help me remember.” | A scheduled review of saved facts and relationships, in text or voice | Recall selects eligible targets, checks the first response and schedules the next review. | What the student could retrieve, recognize or reconstruct, with the support used. |

The same graph, spoken response or short written explanation can belong in any of the three. Recall already supports comparisons, explanations and integrated questions. Tutor already asks students to reason independently. Practice changes the agreement with the learner. They get the whole problem, space to choose a method and control over when to ask for feedback.

## What goes where

### Knowledge

Keep the signed-in library as the entrance. Retain the large **Knowledge** title, account and new subject actions, subject navigation and draft imports. Add a **Sessions** clock in the toolbar for recent work across tools, with unfinished sessions first. On iPad the library stays in the sidebar and the selected activity occupies the detail column.

| Position | Content | Tap behavior |
|---|---|---|
| **Today** · optional single row | Action and topic on the first line. Subject and concrete scope on the second, such as “Psychology · 1 case”. Use a separate menu for **Why this?** and **Later**. | A specific problem opens directly. A Tutor suggestion opens the selected topic, ready for voice or keyboard. **Continue** restores the saved work. |
| **First row of actions** | **Tutor** and **Practice**, two equally prominent native buttons | Choose a subject if there are several. Skip that choice for one subject. Keep recent subjects first in the picker. |
| **Second row of actions** | **Recall**, with a quiet trailing value such as “6 due” if available | Open Recall for the only subject, or list subjects with due counts and resumable sessions. Keep text and voice starts inside Recall. |
| **Subjects** | Plain subject names in the existing library order | Open the subject. Remove the per-subject “due · new” and “Up to date” labels from this list. |
| **Draft imports** | Only actual drafts and their status | Resume the relevant review. A failed or paused import has a recovery action. |

Keep the launch controls together even when the optional suggestion disappears. Move the current two Recall statistics, new-item counts, question preparation and detailed review timing into Recall. A hundred reviews must not push the student's subjects below the fold. Avoid an overall percentage, streak, schedule configuration or a separate home tab.

### Inside a subject

- **Study** repeats the same two rows, already scoped. Show at most one relevant continuation or suggestion for this subject. Place **Concept map** alongside the subject's material, above **Topics**. Keep the existing search and subject question composer on this screen.
- **Topics** still expand on tap. The [Study this topic menu](../apps/ios/Knowledge/Cloud/CloudLibraryViews.swift) opens Tutor, Practice or Recall in that topic. Swipe and context shortcuts remain optional.
- **Concepts** offer **Practice this concept** alongside Tutor when an appropriate task exists. Leave explanations, worked examples and **Try it** available for reading. If a student has already opened an example, offer a different case for a fresh attempt.
- **Tutor review** offers [Try on your own](../apps/ios/Knowledge/Cloud/PracticeHandoff.swift) for an independent task. [Continue with Tutor](../apps/ios/Knowledge/Cloud/TutorPanels.swift) starts a guided follow-up. [Try a copy](../apps/ios/Knowledge/Cloud/TutorWorkReview.swift) opens a private, ungraded copy of the board.
- **Recall** retains its dashboard, history, source review, question bank and voice controls. If repeated attempts suggest a reasoning difficulty, offer a specific problem or Tutor at the end of the session. A forgotten label alone is insufficient evidence of that difficulty.

### Practice

**Entry.** A named Today task takes one tap. Opening Practice directly shows the subject's suggested task first, then available topics. A topic or concept chosen elsewhere carries through. Pick a task to start. No initial interview, microphone prompt, difficulty picker, timer or mandatory number of problems.

**Work.** Show the subject and prompt, then the material needed to solve it. Use a short answer, a structured choice, a graph, a passage or a workspace as appropriate. Keep **Check answer** or **Check work** in reach, with **Ask Tutor** visible. Put **Skip** and **Leave for later** in the task menu. Back preserves confirmed work. Remove the floating subject chat while working. Voice input, when available, enters an editable answer and waits for submission.

**Help.** Open Tutor on this task, with the exact prompt, relevant draft or board, allowed sources and earlier help. Ask a question or request a hint. The sheet accepts text and iOS keyboard dictation where available. Live voice stays in Tutor and Recall. Keep **Back to Practice** visible. Opening and closing the panel gives no hint. A hint about one step affects that step only. Preserve the pre-help submission and distinguish the revised attempt. A full solution can end this example. Offer a different example for independent use.

**Feedback.** Keep the original question and answer in place. Lead with the specific decision the student made. If something is missing, identify one actionable correction. Expose **View evidence** and **Question this feedback** on demand. A defensible alternative can succeed. When ambiguous, clarify one point or leave it unresolved. The student can finish after one task with **Done**, or explicitly take another step. No automatic new question, call or mode switch.

**Return.** Go back to the place the student started. A completed task disappears from Today. Sessions keeps the attempt and any supporting work. Later, compare two real, comparable attempts when available. “Last time Tutor supplied the hourly rate. Today you found it from the two prices.” Keep detailed criteria, help, source and corrections behind that statement.

## What Knowledge should suggest

Make two decisions in order. **What does the student need to be able to do?** Then **what would give them a fair opportunity to do it?** The subject helps determine vocabulary, sources and workspace. The learning goal determines the activity.

### Choose the activity

| What the learner needs | Useful next opportunity | What the result can support |
|---|---|---|
| Recall a name, fact, formula or relationship from memory | A verified Recall question when eligible | Retrieval of that particular target, with recognition distinguished from production. |
| Use a familiar idea in a changed situation | Practice with a different example, a reversed condition or a new representation | Application in that situation. Cosmetic changes alone give weak evidence of transfer. |
| Explain a correct result, justify a choice or defend an interpretation | Practice asking for the missing reasoning, with the original givens | The justification actually supplied. Accept several answers where the sources allow them. |
| Learn something new, understand a contradiction or work through a recurring obstacle | Tutor with the relevant problem and one open question | What helped and what remains open. Check an apparent difficulty before reteaching it. |
| Demonstrate something again after a delay | A fresh opportunity in the format the goal requires | Later use. The passage of time alone says nothing about forgetting. |

**Treat depth of encoding as a design question.** A student might recite a formula yet struggle to decide when to use it. Another might understand the relationship and forget its name. Preserve what was asked, what was supplied, what they did independently, how the case changed and how much time passed. Avoid assigning the student a “shallow” or “deep” score. A one-word answer can be sufficient for the right goal.

[Craik and Tulving](https://www.rotman-baycrest.on.ca/files/publicationmodule/%40random45f5724eba2f8/JEP75.pdf) investigated semantic processing and later memory for words. [Morris, Bransford and Franks](https://www.sciencedirect.com/science/article/pii/S0022537177800169) found that changing the later task could reverse which kind of study worked better. [Butler](https://pubmed.ncbi.nlm.nih.gov/20804289/) found benefits of retrieval practice on new inference questions in experiments with prose. These findings inform the choice of task. The screen design and scheduling choices here remain product hypotheses.

### The same subject can call for different tools

| Subject | A useful Recall target | A useful independent task | When Tutor helps |
|---|---|---|---|
| Psychology | Name the direction of interference from its definition. | Reverse the direction in a new example, then justify the reversal if required. | The student knows both terms but repeatedly swaps the memory being recalled and the one intruding. |
| Mathematics | Reconstruct the slope formula if the course requires it. | A bicycle costs €11 for two hours and €23 for five. Find the hourly rate and fixed charge, assuming linear pricing. | The student can compute differences but treats the full price as the rate. |
| Chemistry | Recall what a coefficient represents. | Given a balanced equation and molecule counts, build the contents of the box after the reaction. | The student changes a subscript to make the totals work. |
| English | Retrieve a term for a technique when naming it matters. | Highlight a detail in an unseen passage and defend a reading against another plausible reading. | The student quotes the line accurately but cannot explain why it supports the claim. |
| Language | Produce a word or an inflected form. | Rewrite a short request for a different audience while preserving its meaning. | The student has the words but needs a model of how register changes. |

Give the formula when the goal is choosing and using a model with a reference sheet. Withhold it when reconstructing the formula is the goal. The same information can be a legitimate given in one task and decisive assistance in another.

### Who makes the decision

- **The student** chooses the purpose, subject and scope. They can start with an unfamiliar problem, ask for a direct explanation, decline a suggestion or stop. Previous success in another tool is never an entry requirement.
- **The prepared objective** specifies the decision, permitted references, required evidence and acceptable alternatives. During preparation, AI can propose a suitable task, likely shortcuts and a way to check it. Verify the task against the source before offering it. Do not invent a requirement after seeing the answer.
- **Knowledge** checks eligibility, prior exposure and availability, ranks the candidates using the rules below and supplies the reason shown in Today. The same evidence and choices should give the same result. Use a verified key for an exact quantity or construction.
- **AI assessment** interprets reasoning when the answer is open. It must connect each judgment to specific words or submitted work and account for prior help. Knowledge validates those references and derives the record. An inconclusive interpretation stays open to correction.

### Choose what follows a submission

Keep **Done** available. Offer at most one suggested next step alongside the ordinary help and review controls. Choose it from the evidence that remains open.

| What happened | A useful next action |
|---|---|
| Correct unaided answer with all required reasoning | Finish. Revisit later if retention matters. |
| Correct result, missing a required explanation | **Explain your reasoning** on this task. Keep credit for the result. |
| Correct reasoning, missing a required term | **Recall** if an eligible review exists. Skip the term entirely if the course does not require it. |
| Correct after a decisive hint | **Try another example** with the clue removed, now or later. |
| A concrete error the learner could fix | **Try again** on the same work. Preserve the first answer. |
| The same difficulty has blocked distinct tasks | **Work through it with Tutor** on the relevant step. |
| The question was defective or the response could not be interpreted | **Clarify** if one detail suffices. Otherwise withdraw the judgment and offer a replacement. |

### Choose the single Today row

Apply the following order to eligible work. Direct choices always win. Within a chosen subject or topic, stay there. On the library screen, prefer the student's latest deliberate area of study when equally useful options exist, then the oldest outstanding opportunity. Avoid reshuffling the row during a visit.

1. **Continue meaningful work.** Restore the most recently active unfinished task, lesson or Recall session with a saved question, draft or work. Ignore browsing and abandoned setup. **Later** moves it out of the featured position while keeping it in Sessions. Opening a voice lesson restores the work with the microphone off.
2. **Follow an explicit plan.** Honor a saved request to revisit a particular skill once eligible. Do not book a session merely because Tutor mentioned it.
3. **Address a real obstacle.** When the same step has blocked different problems and remains unresolved, suggest working on that step with Tutor. A single slip, unclear transcript or missing opportunity does not qualify. If the student has since succeeded independently, retire the suggestion.
4. **Give the student the next move.** Prefer an unresolved step completed with help when a fresh case exists. Then consider a delayed check of an independent success, followed by a different application. Reuse the [current one-day pilot](../packages/backend/src/tutor-proficiency.ts#L111-L129) as a starting point for delayed checks. A first independent success after help and retention of an earlier independent success are different observations.
5. **Start from a real choice.** After a new import, suggest a prepared Tutor lesson for a topic the student selected. Without that signal, show the study actions and subjects. When only retrieval is due, the Recall row already covers it. Omit an empty Today section.

Before showing a problem, verify that it is current, allowed, answerable, relevant to the specific skill and sufficiently different from what the student has seen. Include all needed figures and source material. Keep the decisive inference out of the title, explanation for the suggestion and prompt. If no fair case exists, skip that candidate. A missing exercise is a content gap.

**Why this?** should point to the earlier work in ordinary language, e.g. “You used a hint on this step on Monday. This is a different example.” Let the student inspect or correct the underlying judgment. **Later** hides a suggestion for the rest of the day without changing evidence, deadlines or Recall memory. An underlying correction or material change invalidates affected suggestions.

## When Practice should use Recall

Use the existing Recall service for genuine retrieval. Keep the experience continuous by offering it **between** tasks, with an explicit label such as **Recall · 1 review**. Never slip a memory check into a half-finished problem.

- If the goal is retrieval and a matching target is available, Practice can offer that review directly. A student who explicitly chose a problem should still get the problem. Avoid a compulsory vocabulary warm-up that gives away the solution.
- If the student reversed the cyclist example but could not remember the name, an eligible name-retrieval question makes sense. If the previous feedback already supplied the name, defer it. When no exact question exists, offer ordinary Recall for the topic under its real name or let the student finish.
- If a formula is needed mid-problem, offer it as a reference or hint. Keep the independent parts of the work. Do not grade seeing the formula as a retrieval attempt.
- If Recall goes well but the learner cannot apply the idea, keep the earned memory result. Offer Practice for the application. If a changed case repeatedly blocks the learner, offer Tutor.

The [Recall scheduler](Recall-Question-System.md#scheduling-and-credit) owns its question bank, first-answer rules, reservations, exposure cooldowns, scheduling and undo. Only a genuine Recall review can change the memory schedule. A Practice submission contributes evidence to the exact versioned learning objective, with its own origin and support history. Tutor can use that evidence without turning it into another attempt. Count one opportunity once, even if it crosses all three screens.

The [single-review path](../packages/backend/src/recall.ts) reserves one eligible, unexposed target only when the student accepts it. The server rechecks the question and reservations, omits unrelated extras and preserves Recall undo. **Back to Practice** returns to the same result. If the student reopens that review from Sessions, **View practice** links to the original task.

## What changes in less common situations

| Situation | What appears |
|---|---|
| Empty library or subject | **Create a subject**, then **Import notes**. Show the next available action in place of unavailable study tools. |
| Import or preparation is incomplete | Keep usable material accessible. Show progress on the affected import or topic. Keep detailed preparation and recovery in its own destination. Opening Home never triggers model use. |
| Several paused sessions | Feature one continuation. The clock opens **Sessions** with the rest, labeled by subject, topic and tool. An embedded help exchange stays attached to its problem. |
| No fresh problem in the chosen topic | Retain the selected scope. Offer a clearly labeled retry of a known example, another topic, or Tutor. A repeated case cannot establish transfer. |
| No reviews due | Keep Recall reachable for new material, history and preparation. Hide a zero count. Count due targets only once, including reserved ones. Route reserved work to its existing session. |
| Student skips, leaves or requests help | Retain any submitted work. Do not treat the action itself as evidence of failure. Distinguish an unanswered item from a submitted wrong answer. |
| A check fails, a source changes or a connection drops | Preserve the draft during recovery. Show **Checking…** in the initiating button, followed by an inline retry if needed. Distinguish a saved response awaiting assessment from an unsaved draft. Revalidate changed material before scoring. Preserve earlier evidence on its original version. |
| Small screen, larger type or assistive technology | Stack Tutor and Practice if needed. Keep labels readable and controls reachable with the keyboard open. Use semantic text, system surfaces, Knowledge's teal for actions and labeled controls. Provide non-drag input and meaningful reading order for boards. |

## Release review

The four examples on the design board exercise different kinds of evidence. A direction reversal uses paired choices. A rate problem uses a graph and numeric fields. A reading requires evidence and a defensible argument. A reaction uses the contents of a model. Each representation should also make sense in a different subject when the decision calls for it.

The [import comparison](experiments/Import-Results.md#independent-result) found at least partial independent practice coverage for 17 of 28 sampled decisions in Generated and 28 of 28 in Handcrafted. This measured the material available. Student outcomes remain an open question. Track missing fair cases separately.

**What would make this worth shipping?** Someone returning after a lesson can reach a specific new problem in one tap, tell why it appeared, ask for help without losing work and finish without another obligation. Someone who came for Recall can still find it immediately. Neither student needs to understand the internal scoring system.

For learning outcomes, follow each skill that needed help through **eligible → fair case available → offered → attempted → independently justified → demonstrated again later**. Report the counts at each step. For a construction or retrieval goal, use the actual required performance in place of justification. Separately review unsupported credit, clues that gave away a task, repeated prompts, lost drafts, accidental starts and corrections. A student declining a suggestion supplies preference information only.

Defer the time-budget planner, exam countdowns, class dashboards and an overall mastery display until the first return visit works well.
