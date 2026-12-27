# Knowledge Tutor · The first session

**The first milestone is a student who can solve a new case independently after getting stuck.** Tutor should be able to explain what the student could do, what helped and what still needs checking. A successful demonstration today, applying the idea in a different context, and remembering it later are separate observations.

This design expands on the [Tutor experience](Tutor-Experience.md). For current controls, see [Tutor in the app](../apps/ios/README.md#tutor). For the teaching policy and version selection, see [Tutor instructions](Tutor-Instructions.md).

## Decisions for the first session

1. **Start from a topic or a specific problem.** A student who picks a topic can press Start and let Tutor choose a useful opening. A student who arrives with a problem gets help with that problem straight away. They can redirect the conversation at any point without starting over.
2. **Explain when asked, then check understanding.** Give the student room to work something out when they have the tools. If they say they have no idea or ask for an explanation, answer directly. Follow with one opportunity to contribute or apply the idea. Adapt the balance to the material, the student's understanding and the teacher's intention.
3. **Give brief help automatically and ask before a longer detour.** A reminder, definition or worked step can stay inside the current problem. Explain the reason and ask before starting a separate prerequisite exercise or lesson. Preserve the exact place to return to. A student can decline or come back early.
4. **Revisit difficulties when they become relevant.** If the same difficulty keeps blocking progress, offer a dedicated session and let the student decide. Remembering a difficulty does not authorize Tutor to start a lesson or put one on the student's schedule.
5. **Keep the knowledge graph optional.** A student can start learning, get help and see what they have accomplished without opening a map. Make the wider view available when they want to see how much they already know and how it connects to the material they are tackling now.
6. **Let students choose how Tutor challenges and encourages them.** Someone may want demanding problems and very little commentary in one subject, and more support in another. Every style should give honest feedback and explain things directly when asked.
7. **Match the scope to the student's goal.** Normally take the student a little further once they can handle the core task. For an imminent exam, prioritize the required material. Let students change that preference for a session and let teachers distinguish required work from optional extensions.
8. **Allow supplementary explanations by default.** Tutor can use its own knowledge to teach a missing foundation. Students and teachers can limit an assignment or exam session to specific sources. Keep the sources a tutor may use separate from the skills a student must demonstrate.
9. **Use GPT-Live-1.2 for live Tutor sessions.** The student and tutor should be able to work on the same board while they talk. Use `gpt-live-1.2` on every connection and reconnection. Never substitute GPT-Realtime or an older GPT-Live model.

## Prototype in Knowledge

### Shape of a lesson

The [session arc](../packages/backend/src/tutor-session-arc.ts) follows six teaching decisions. Any part the student has already demonstrated can be skipped. A question about how the lesson is going gets a direct answer without a grade.

| Phase | Tutor's responsibility |
|---|---|
| Orientation | Name a specific purpose the student can achieve in this session. |
| Diagnosis | Ask one clear question or propose one action that reveals how the student thinks. |
| Development | Teach a missing connection, clarify the question or use a different explanation. |
| Application | Invite a new decision or accept a student's own example, method or counterexample. |
| Consolidation | Connect the reasoning to the purpose. Check a remaining point only if it would change the conclusion. |
| Closing | Say what the student did, acknowledge relevant help or uncertainty, and explicitly end the lesson. Leave room for interruption. |

The planner chooses a starting goal and up to three related ideas. It favors objectives that teach a connection to the starting idea. Each transition rechecks the material within the original source boundary and drops stale or repeated goals. Two components can both connect to the starting idea without a direct link between them. The text view keeps the feedback beside the next task. A student can ask where they are in the lesson without submitting an answer.

The outline, current task and verified observations serve different purposes. Completing the outline establishes no grade or lasting proficiency. An explanation can demonstrate several aspects of one objective. When a learner volunteers the mechanism behind an example, Tutor can recognize both in conversation if their own words establish each. Formal assessment and transfer stay tied to the assigned criteria. No negative judgment follows from omitting a detail that nobody asked for.

GPT Live 1.2 leads the conversation, including the conclusion. GPT-6.1 Terra Medium remains available for preparing and verifying objectives and teaching material, text teaching, workspace activities and deliberate checks. An optional [teaching set](../packages/backend/src/tutor-material.ts) offers an outcome, another explanation, a possible misunderstanding, examples and a connection. A possible misunderstanding gives the teacher a question to ask. It establishes nothing about the learner.

The [Tutor entry screen](../apps/ios/Knowledge/Cloud/TutorStartView.swift) offers recommendations and a searchable subject list. The [catalog](../packages/backend/src/tutor-catalog.ts) checks the source passages behind the objectives. An explicit preparation action can cover a single concept or a group of up to eight relevant concepts. The background worker handles this independently of import. Opening a topic with an existing objective uses its prepared exercise or a short local prompt. Opening a blank problem also needs no generation. A targeted follow-up or a gap exercise can require a new model response.

The [session service](../packages/backend/src/tutor.ts) captures the verified objective, its version, the student's source boundary and their teaching preferences. For a new activity the [teaching model](../packages/backend/src/tutor-teaching.ts) can propose a task and a native board. The [lesson state](../packages/backend/src/tutor-lesson.ts) keeps the current step, edits, disclosed help and any suspended activity. A student can return from an agreed detour early. Returning keeps the help given during that exercise. A new case starts a separate opportunity to show independent work.

**Conversation drives the lesson.** [GPT Live 1.2](../packages/backend/src/tutor-live.ts) receives a short brief and leads the spoken exchange. It can accept a concise explanation, clarify a question or ask for an application. It calls on Knowledge for actions such as changing the board or opening a separate exercise. Skipping gives no credit and records no difficulty.

**Start with a short preview.** In a new Topic lesson, name the subject, why it matters and what the student will work toward. If a title would reveal the answer, use the broader topic. When earlier checks do not establish familiarity and the question assumes a new term, spend a sentence introducing the prerequisite. Leave the deciding feature, label or prediction to the learner. Ask the first question in the same turn. In Problem, invite the student to describe or show their work. A transition within the lesson needs no new introduction.

**Choose a question worth answering.** A student who explains a pattern may be ready to apply it or evaluate a claim. If they already know which group has the shorter average, ask what that average can tell them about one individual. If the question itself was confusing, clarify the decision first. Tutor should accept a sufficient short answer and avoid forcing every idea through every level.

**Keep the thread of the lesson.** The app reserves one verified exercise and holds its question while the student thinks. Live gets the current goal, supporting facts, visible work and relevant help. When available, a verified summary can carry the student's own example into the next part of the topic. It stays separate from evidence on the new task. Saying an exercise is too easy or irrelevant is feedback on the lesson.

**Respond to the learner's request.** Use recall when it will help. Clarify unfamiliar wording with a concrete decision. Explain an unfamiliar idea or demonstrate a requested step directly. Give the student room to use it when a meaningful decision remains. If they sound unsure and then offer a reason, respond to that reason.

**Listen beyond the right answer.** A student can solve the problem and still treat two ideas as interchangeable. Preserve the valid part and check the distinction with one case where it matters. A tentative comparison alone cannot establish a lasting difficulty.

**Let the student make the last connection.** If the relationship still matters, bring back their example and vary one condition. Let them show what each idea contributes. Skip the check when they have already made the link or want to finish.

A supported success can end an exercise or the lesson. Record the help and leave independent use open. A corrected transcript, a self-caught slip and a worked example call for different responses. None requires an extra exercise before the student can move on.

On a return visit, the planner compares possible openings with recent questions the student worked on, including follow-ups within voice sessions. The comparison stays local to the same student, subject and objective version. It ranks the available exercises without sending the previous discussion to Live or using repetition to establish understanding.

**A concept is a starting point.** Choosing Stage 2 sleep starts a session about sleep and sleep stages. Once the student can use the distinction, Tutor can move to a related idea such as the next stage. Repeating supplied wording is rehearsal. An uncued opportunity can come later. Within-topic steps use the existing plan. A separate prerequisite exercise requires agreement unless the learner explicitly requested it. The review links the earlier goals and keeps every observation with its original work.

**Keep a record of the exchange.** [The voice journal](../packages/backend/src/tutor-live-history.ts) saves both sides of a call with the question, work and help available at the time. There is no continuous assessment of new voice turns. Deliberate checks and text teaching still work. In a recorded lesson, [Audio review](Tutor-Audio-Review.md) can describe the learner's reasoning after the session. These observations stay separate from the ordinary recap and later planning.

**Leave room for a final question.** When ready to close, ask once whether the learner has a question and listen. Help if asked, then leave the learner another turn. Give the goodbye separately. Respect a direct request to stop immediately. If the app cannot verify quiet after the sign-off, the learner can choose **Finish**.

**Choose a question that reveals something new.** A learner might explain an idea, apply it, distinguish two alternatives, connect ideas or weigh evidence in a single contribution. The [teaching guidance](../packages/backend/src/tutor-reasoning.ts) uses the reasoning already shown to skip redundant questions. When the learner explains the effect and leaves the mechanism unclear, give them a concrete decision. Follow an example they propose, vary one condition if it matters and check any change of premise before agreeing. Leave room for a brief connection. Ask before a separate detour. The lesson has no fixed number of questions.

**What counts as evidence.** Each new activity declares which criteria it can reveal. In a text exchange, Tutor can save an ungraded observation of understanding, supported by the learner’s own words and the relevant source. One specific problem that persists after a follow-up can become a tentative note to revisit. These notes can guide later practice. A grade requires a deliberate answer or board check. The server checks quotes, actions, source links and criterion ownership. It distinguishes prior help from hints offered after the answer. Viewing progress leaves the current attempt alone. Opening the current supporting passages records relevant help. Students can withdraw a note or assessment, including in review. Tutor leaves Recall scheduling unchanged.

The task also states in advance which criteria can be shown by structured edits alone. A student can say “like this?” after making a construction. That can demonstrate the construction when the task allows it. Explaining a mechanism takes additional reasoning. A student who finishes an explanation in two contributions can have both quoted in the same note. Only words from the immediately preceding unfinished exchange on that step can supplement the current answer.

The board can grow during the explanation. Tutor may append a step to a derivation, add a comparison row to a table or reveal a slope after a prediction. A connections task lets the student decide which way the arrows run. A saved diagram can also become a private reconstruction exercise. Comparing arrows checks agreement with that diagram and leaves the student's record alone.

**Problem** uses the same voice and text start controls as Topic. Selecting the mode alone leaves the student on the start screen. After the student starts, Tutor asks what they want to work through. A student can share a photo or the rear camera with Live. The first typed or delegated spoken question determines the relevant verified objective within the selected sources. Tutor introduces a graph when it will help. Moving points updates the board, and reading a displayed slope alone gives no evidence that the learner calculated it.

**How recommendations work.** The [learner history](../packages/backend/src/tutor-progress.ts) distinguishes independent success, success with help and application to a new case. Two distinct problems blocked on the same criterion and objective version can trigger a focused practice suggestion. Repeated replies on one problem count once. An independent success retires earlier blockers. Students can inspect the supporting attempts. Choosing **Later** keeps the suggestion available under **Gaps** and suppresses the interruption until the evidence changes. No session starts automatically.

**What the learner can review.** **Goal and progress** distinguishes pending checks from answers saved without an assessment. In **Conversation**, **Correct answer** reopens the latest eligible Live contribution as a draft and withdraws any assessment tied to it. A submitted voice turn uses **Correct transcript**. Review shows the goal, supported conclusions, unresolved questions and a possible next practice step. A note links to the question, board and work at the time. **Try a new example** carries forward the same verified objective, source boundary and learning preferences. **View board → Practice** starts an unsaved copy with no inference or grading. In older sessions without observations, a suggested criterion describes a future opportunity and makes no claim about past performance.

**Optional map.** Every current concept appears, including concepts without links. The lines show saved relationships. Selecting a concept highlights its directed connections. Recall supplies the red-to-teal fill for assessed concepts. The optional Tutor layer marks concepts associated with at least one independently demonstrated criterion. A session visit has no effect on the fill or that marker. Open Details for the underlying work, objectives and observations.

### A short Working memory exchange

**Tutor** asks, “In ‘she swung the bat’, how do you know which kind of bat I mean?”

**Learner** says, “I’m using the other words and what I know about baseball.”

Tutor can recognize the connection between incoming words and retrieved knowledge in this answer. A follow-up could ask how the interpretation changes in a cave. If the student says “I don't understand your question,” first explain the two possible meanings. If they say “Can we move on?”, change the case. None of those paths needs a manual transcript submission.

**Session diagnostics** start on for new sessions in the iOS prototype. The learner can turn them off before starting or stop capture during a session. Deleting the diagnostic log leaves ordinary conversation history and evidence intact. Transcript timing cannot confirm what someone actually heard. See [material and delivery diagnostics](Tutor-Material-Diagnostics.md) and the separate [audio recording controls](Tutor-Audio-Review.md#run-a-short-lesson).

The examples below illustrate intended teaching behavior. They are not built-in lessons. Classroom assignments, teacher controls, long-term retention estimates and cross-objective diagnoses are future work.

## Starting with a topic

The student picks **Intelligence Testing and Measurement**. Tutor opens with an example that can reveal several different ways of thinking. There is no separate placement quiz. A student who asks “What does validity mean?” first hears a direct explanation. “Validity asks how well a test measures or predicts what it claims to. Imagine a maths test full of difficult vocabulary. What else could affect your score?”

**Goal** — Decide what repeated measurements establish and justify what remains uncertain.

**Tutor** — “A clip lasts exactly 30 seconds. A timer reads 32 seconds on all three runs. How reliable and valid is it for measuring the clip’s duration? What tells you that?”

**Student** — “It’s valid because it keeps giving 32.”

Both a vocabulary slip and a misunderstanding of evidence could explain that answer. The student has noticed consistency. The tutor can credit that observation while leaving the other question open.

**Tutor** — “Put the terms aside. Would you trust 32 seconds as the actual duration? Why?”

| What the student says next | What the tutor can infer | Next move |
|---|---|---|
| “No. It repeats, but it’s two seconds off.” | The reasoning is sound. The label may be the difficulty. | Name the distinction briefly. Ask the student to apply the terms to a new case. |
| “Yes. Getting the same answer every time proves it’s right.” | The student is using consistency as sufficient proof of accuracy. | Show two timers that each repeat but disagree. Ask whether both can give the true duration. Explain the missing distinction if needed. |
| “What does actual duration mean?” | The language of the task is obstructing the answer. | Rephrase using the known length of the clip. Leave the conceptual judgment open. |
| “I don’t know. Can you show me?” | The student wants instruction. | Work through one example aloud, then hand the next example back to the student. |

**Fresh case** — “A counter reports 126 words every time it scans the same page. Nobody has checked the count. Which conclusions can you defend? What would you check next?”

Here the true count is unknown. A learner who repeats “reliable but wrong” has missed a crucial difference. A strong answer identifies the consistency, explains why accuracy is still open and proposes an independent count. Only score requirements supported by the selected objectives. The proposed check can be an extension.

**Later session** — “Two assessors consistently give essays the same score using only word count. The class wants to measure the quality of the argument. How well does the scoring method meet that purpose?” This changes both the surface setting and the question of what is being measured.

The ending should be specific. For example, “You used the repeated readings to explain reliability. On the new case, you also spotted that we needed a reference. Next time we’ll look at a test that measures the wrong skill.”

## Starting with a problem

**Student** — “Why is the derivative of tan x equal to sec² x? I know this uses the quotient rule but I can't remember it.”

**Tutor** — “Write tangent as sine divided by cosine. Here's the rule. I'll put in the two functions so you can see where the minus signs come from.”

For angles in radians where cosine is nonzero, the tutor can show the substitution on the shared board.

$$
\left(\frac{u}{v}\right)'=\frac{u'v-u v'}{v^2},\qquad
\frac{d}{dx}\tan x =
\frac{\cos x\cos x-\sin x(-\sin x)}{\cos^2x}.
$$

**Tutor** — “What happens to the two minus signs?”

| What the student needs | Tutor's response | Evidence to keep |
|---|---|---|
| Just the formula | Continue on the current line. Invite the student to simplify the numerator. | The rule was supplied. The student's simplification can still be their own. |
| A direct explanation of the next step | Explain that subtracting a negative gives a plus and show why the numerator is one. | The demonstrated step is assisted. Leave independent use open. |
| Help deciding what goes where in the quotient rule | “Choosing the numerator and denominator seems to be the sticking point. Want to try one simpler fraction, then come back to this line?” | The possible difficulty stays provisional. Asking for an explanation alone gives no evidence of a misconception. |

If the student accepts, keep the tangent derivation visible or recoverable. Use a short example such as $x^2/(x+1)$ to identify $u$, $v$ and their derivatives. Return to the suspended line when the missing step is usable or the student wants to return. If the student declines, demonstrate the substitution on tangent and continue. A decline carries no academic penalty.

Finish the original problem by simplifying $(\cos^2x+\sin^2x)/\cos^2x$ to $1/\cos^2x=\sec^2x$. Offer a fresh derivation only when appropriate. For example, use cotangent if the student has the prerequisites. If the original goal was to understand an explanation, let them leave with that answer.

### Keeping a detour under the student's control

The proposed boundary is a **change in the student's task**. A long explanation they requested can still belong to their original problem. A short exercise on another expression can still be a detour. If they explicitly ask to practise the prerequisite, begin that practice directly.

Save the original objective, problem, board state, last unfinished step, hints already given and the reason for the detour. Keep a way back available throughout practice. On return, restore the work and ask for the next step. A second gap should not silently turn one agreed detour into a chain of lessons.

## Starting from a known difficulty

**Work on gaps** is a proposed third way into Tutor, alongside **Learn a topic** and **Work through a problem**. A student can deliberately pick an area they want to improve without waiting for Tutor to recommend a whole session. When there is little prior evidence, offer a topic or invite the student to describe what feels difficult.

### When Tutor should make the suggestion

Look for both **recurrence** and **impact**. Recurrence means the same part of the reasoning broke down on separate opportunities. Several replies about one attempt count as one episode. Impact means that difficulty kept the student from completing something they wanted to do. Notice what helped them continue and whether they later succeeded independently.

| What happened | What Tutor should do |
|---|---|
| The student forgot the quotient rule once and continued after seeing it. | Supply the reminder. Revisit the rule when another problem calls for it. |
| The student repeatedly needs the formula but uses it correctly once shown. | Offer retrieval practice if remembering the formula matters. Preserve the evidence that they can use it. |
| With the rule visible, the student repeatedly reverses the subtraction and cannot finish different derivatives without help. | Offer a session on setting up the numerator. Show which problems it would help them solve. |
| The student handles the same step independently on an unfamiliar problem. | Reconsider the recommendation. Look for an opportunity to verify it later. |

**Tutor** — “You found both derivatives correctly. On the rational function and again on tangent, we got stuck on which term to subtract. Want to work on that step together, or keep going with tangent?”

Offer this at a natural pause. **Start now** preserves the original problem and opens focused practice. **Later** keeps the suggestion available without interrupting the lesson again. **Keep going** continues with the help needed now. The student can also correct the interpretation. A decline says something about the student's preference and provides no evidence about their ability. Avoid repeating a dismissed suggestion on the same evidence.

### Inside focused practice

Recommend one specific skill, explain why it matters to the current goal and let the student choose a different one. Prioritize difficulties holding up several relevant objectives over frequent slips the student corrects independently. Show the attempts behind a suggestion on request. The personal view of the concept map could show the affected goals without changing the shared subject material.

1. **Check whether the difficulty is still present.** Offer a fresh short problem or explain directly if requested. If the student can already do it, move on.
2. **Teach the sticking point.** Use the smallest useful contrast or worked example. Preserve the parts the learner has already demonstrated.
3. **Return to the blocked goal.** After practising the numerator, let the student finish the tangent derivation. Record which steps still required support.
4. **Check independent use.** Try a different expression without the earlier cues, then revisit the skill in context after a delay. Completing the session alone cannot clear the difficulty.

## Choosing how Tutor teaches

Start from the student's usual preferences, allow different defaults by subject and honor requests during a session. A student can say “My exam is tomorrow. Stick to the study guide today” without changing future sessions. Keep that choice when resuming the same session. Make a change permanent only when the student asks.

| Proposed setting | Choices | What changes |
|---|---|---|
| Learning scope | Required material · Go a little further · Explore | Which objectives Tutor brings into the session. |
| Practice mix | Consolidate · Adaptive · Stretch | How much time goes to applying familiar skills independently versus tackling the next difficult step. |
| Feedback style | Direct · Occasional perspective · Supportive | How often Tutor pauses to acknowledge progress or put a difficult task in context. |

### The same topic with different goals

Suppose a teacher's study guide requires students to distinguish reliability from validity and justify their judgment in an unfamiliar example.

- **Required material.** Present a difficult new example. Ask the student to defend both judgments, address any blocking misunderstanding and check independent use. If they succeed, move to the next required objective.
- **Go a little further.** Once the student can make the distinction, ask which change would improve validity while preserving reliability. Keep the extension brief.
- **Explore.** Follow the student's interest in designing a measure and deciding what evidence would support its use.

The teacher can set requirements for an assignment and recommend extensions. During independent exam preparation, use the relevant exam specification, study guide or teacher guidance to establish the target. An assignment can require something beyond that target. Keep the two visible when they differ. If the exam scope is unknown, explain what the plan is based on and let the student correct it.

Optional work should never become a hidden requirement. Struggling to design a better measure can reveal a new learning opportunity while the earlier judgment still counts. Keep evidence for those abilities separate.

### What sources Tutor can use

The learning goal determines which skills to practise. The source setting determines what Tutor may use to teach them. A student can prepare only for tomorrow's required objectives and still welcome an explanation of a missing prerequisite.

| Source setting | If the notes use the quotient rule without explaining it |
|---|---|
| Supplement as needed (default) | Explain the rule using general knowledge. “Your notes start at the substitution. Here's the rule that makes that step work.” Resume the derivation. |
| Selected sources only | Check the allowed material. If the rule is absent, say what the notes do cover, identify the missing step and offer to work with the supplied derivation. |

Use the student's sources for claims about their course. Distinguish a supplementary explanation or invented example from a quotation, study finding or teacher requirement. Bringing in a foundation does not add it to the saved notes or to the assessment criteria.

For private practice the student can change the selection. For assigned work the teacher sets the allowed sources. A student can narrow that set, flag missing material or seek separate help outside the assignment. Keep any such help separate from evidence of independent work. If the allowed passages cannot support a judgment, leave that criterion unresolved.

### Feedback during practice

For example, a student identifies the misinformation effect unaided after needing a hint in a previous session. Both styles can ask the same demanding question.

- **Direct** — “Which finding from Loftus and Palmer supports that explanation, and why?”
- **Supportive** — “Last time you needed a hint to name the effect. Today you recognized it yourself. Now let’s connect it to evidence. Which finding from Loftus and Palmer supports that explanation, and why?”

With occasional perspective, save that comparison for a natural break. Avoid routine compliments or judgments about intelligence in every style. In a voice session, leave room for silence. A pause alone gives no reason to lower the challenge, supply a hint or record a gap.

When the teacher or a relevant rubric establishes that a task goes further than required, say which part is extra. Avoid predictions about how easy the exam will feel. Tone and practice preferences leave the criteria for independent success unchanged.

## Helping students see progress

An adaptive tutor moves on quickly when a student succeeds and spends longer on difficult steps. A student looking back on that conversation may remember an hour of getting stuck. Give them a way to see the work they did independently, including abilities they now use so routinely that the tutor rarely asks about them.

**During a difficult moment**, use the student's own work to narrow the problem. If the student identified the quotient rule and simplified the numerator after seeing the formula, Tutor could say, “You chose the right rule and spotted that the numerator simplifies to one. I supplied the formula. Let's work on how to reconstruct it.” If the student asks for help, keep the explanation moving. Save a longer reflection for a natural pause.

**At the end of a session**, make progress available even when the student prefers to skip a spoken recap. “Last time I marked the rise and run for you. Today you found both on your own and explained why moving the line up leaves its slope unchanged.” On a first visit, use what the student just did. A comparison needs two real, comparable attempts.

**When the student opens the map**, start with abilities they have demonstrated. Let them explore how those abilities support their current goal, see where a hint helped, and open the relevant work or question Tutor's interpretation. Keep unexplored material neutral. Adding a new chapter or trying a harder task should never make a previously demonstrated skill look lost. A difficult session can add useful evidence while leaving earlier successes intact.

## What can be learned

Recall handles scheduled retrieval practice. Tutor investigates understanding, teaches and checks later use. A pattern in Recall could suggest a Tutor topic, and a forgotten fact could be offered for Recall. Keep each mode's evidence and scheduling decisions distinct.

Use comprehension, explanation, application, analysis, evaluation and creation as possible dimensions of a capability. A student can apply a procedure while struggling to explain it. Someone else may understand the concept and have forgotten its name. Start at the most informative point for the student's goal.

| Layer | Example from causal reasoning |
|---|---|
| Learning goal | Evaluate claims in psychological research. |
| Objective | Explain how a plausible third variable could produce an observed association. |
| Success criteria | Name a plausible factor, connect it to the first variable and explain a separate route to the second. |
| Task | Explain why flashcard users might score higher even if flashcards had no effect. |

Keep an objective small enough to teach, assess and revisit as a unit. Split two abilities when students could reliably succeed at one and struggle at the other in ways that need different teaching. Generate objectives from accepted concepts, facts, qualifications, connections and original passages. One objective can rely on several concepts. Fix the criteria before the answer and vary the tasks and explanations during the session.

The concept map should distinguish a relationship in the notes, a necessary prerequisite, useful background and a learner-specific suspicion. Tutor can investigate a smaller skill within the conversation while the map stays closed. If the student opens it, let them expand the relevant part and keep the rest collapsed. A directed link alone gives no authority to assign remedial work.

## What Knowledge should remember

Keep the curriculum, the student's evidence and the tutor's hypotheses separate.

| Record | Purpose |
|---|---|
| Verified objective and version | Defines the capability, observable criteria, source passages and acceptable ways to demonstrate it. |
| Session and task | Holds the current problem, target criteria, facts given to the student, shared workspace and original goal to return to. |
| Attempt | Preserves the student's own words or submitted work, the relevant workspace state and any help visible before submission. |
| Criterion observation | Binds a claim about a specific ability to a learner quotation or action, the opportunity to demonstrate it and the support used. |
| Working hypothesis | Stores a possible explanation, the evidence for and against it and one follow-up that could rule it out. Drop it when contradicted. |

### How the records fit together

The existing `LearningObjective` and `ObjectiveCriterion` define what to assess. An objective currently carries prerequisite concept IDs. The other records below are proposed responsibilities for the learner model. They can be implemented incrementally.

| Proposed record | Responsibility |
|---|---|
| `LearningDependency` | Distinguish prerequisites between abilities from useful background and ordinary concept relationships. |
| `LearningObservation` | Connect an attempt to a versioned criterion and retain the evidence, assistance, context and time. |
| `LearnerObjectiveState` | Summarize the observations for one student and capability. Keep links to the underlying work. |
| `LearningDifficulty` | Track a tentative explanation, alternatives, counterevidence and any intervention. |
| `LearningPlan` | Keep the current goal, suspended task, next teaching move and possible later checks. Track offers and the student's choices separately from assessment evidence. |

The model interprets the student's reasoning and proposes what to do next. The server verifies references, records what was shown, preserves corrections and derives progress from the evidence history. A later model judgment should be explainable in terms of actual attempts. Changes to teaching requirements need an explicit comparison before transferring prior progress.

### Evidence for one attempt

For each criterion, distinguish **met**, **partial**, **missing**, **contradicted** and **unresolved**. Missing means the task gave a clear opportunity to demonstrate something essential and the answer omitted it. Unresolved covers an unasked question, ambiguous language, uncertain transcription or an unsuitable task. A skip or request for help cannot establish a misconception.

Record which information the student received before answering. If Tutor suggested motivation as a possible confound, the student can still supply the reasoning that links motivation to study time and exam scores. Keep the contribution of each participant visible. A correct answer after a hint is useful evidence of supported performance.

### Evidence over time

Keep demonstrated ability, independence, consistency, transfer, retention, recency and confidence in the evidence separately. A learner with no opportunity to show a skill is unassessed. A learner who struggles with a new application may still be fully independent on familiar tasks.

For application or analysis, one proposed starting rule is to recognize an independent demonstration once the student has met the essential criteria unaided. Two independent demonstrations in meaningfully different cases could establish the objective. Check retention after a delay. Treat this as a pilot policy to calibrate by objective. Repeating the same solution immediately adds little information. No single percentage should conceal these differences.

### Deciding what to work on next

Start from the learner's current purpose and the importance of the assigned objective. Consider the obstacle to progress, what the student has already shown, what a follow-up could clarify and what merits a delayed check. Give the student a chance to correct an interpretation. A new task should resolve a real uncertainty, provide useful practice or let the learner show what they can do independently.

| What the tutor suspects | A useful next move |
|---|---|
| Forgotten term or formula | Supply it when needed, then look for understanding in use. |
| Missing prerequisite | Check whether it actually blocks the current problem. |
| Misconception or overgeneralization | Look for a counterexample that distinguishes the suspected rule from a slip. |
| Procedural difficulty | Model one step and let the student take the next. |
| Difficulty transferring knowledge | Change the setting or representation while keeping the ability constant. |
| Unsupported reasoning | Ask what evidence would justify the conclusion and what else could explain it. |
| Careless mistake | Give the student a chance to find and correct it. |

Preserve evidence for and against a suspected difficulty. Additional observations can support it, rule it out or suggest a better explanation. Track what was taught. A fresh independent success can provisionally resolve it. A later check can strengthen that conclusion, and contradictory evidence can reopen it. A pattern across subjects is a reason to investigate transfer in each context.

## The shared workspace

Voice is the intended primary interaction, with a complete text path and direct manipulation of the work. Students should be able to interrupt, think quietly, point to a step, draw or correct a transcript. Let the tutor select and configure appropriate tools as the conversation changes. A table of readings might become a counterexample. A graph can become a construction task. A passage can become a discussion of two competing interpretations.

| Input | What it contributes |
|---|---|
| Speech or text | The student's reasoning, questions and requests for help. |
| Workspace image or live view | Handwriting, gestures, marks and spatial references such as “this line here.” |
| Structured interactions | Exact coordinates, selected text, reordered items, changes to values and the state submitted by the learner. |

Offer to share just the relevant workspace. Let the student start and stop visual sharing. Distinguish exploration from a deliberate answer. If the student moves a point and asks “Why does this change the slope?”, Tutor should know which point moved, its old and new coordinates, and which version of the graph is visible. Tutor can request a highlight, the app draws it, and the student can move the point again. The [early live feasibility review](archive/Tutor-Live-Feasibility.md) describes how to keep speech, the interactive graph and backend reasoning in sync.

| Subject | What the student might do | What the evidence can establish |
|---|---|---|
| Mathematics | Draw a parallel line starting at a different height, then compare two filling tanks. | A correct endpoint demonstrates a construction. An explanation can distinguish change per unit from dividing the coordinates of one point. The tanks probe transfer. |
| Psychology | Propose an alternative cause of a survey finding or compare two experimental designs. | The student must connect the cause to both variables or justify what the design can establish. |
| English | Highlight a narrator's denial and a contradictory action, then defend a reading. | Evaluate the reasoning and the cited language. Different interpretations can be defensible. |
| Physics | Predict what will happen, manipulate one quantity and explain the result. | A predicted outcome and the proposed mechanism can be assessed separately. |
| History | Weigh conflicting accounts of an event. | Look for provenance, corroboration and justified uncertainty. |

## From individual learning to classrooms

The longer-term teaching workflow begins with a teacher creating a subject, adding material and inviting students. Knowledge proposes objectives and assignments. A teacher can accept the proposal or refine the intended outcomes conversationally. Keep three decisions independent.

- **What to learn** includes the sources, objectives, priorities and assignment scope.
- **How to teach it** includes preferred methods, demonstrations, permitted assistance and time available.
- **What counts as success** includes the reasoning and evidence a student must produce independently. A teacher might require a derivation using the quotient rule even if the student knows the final identity.

Students can follow different paths to the same objective. A teacher should be able to see which difficulties remain, which students later succeeded unaided, where evidence is insufficient and what may merit a class discussion. Let teachers inspect relevant supporting work, correct an interpretation and assign follow-up. Make sharing explicit to students and keep private exploration separate. Consequential academic decisions stay with the teacher.

## Design sequence and remaining work

1. **Prepare the smallest useful scope.** The [19 December import redesign](archive/Import-Performance-and-Learning-Objectives.md) made objective generation an incremental background step after Save. Tutor uses the [objective contract](../packages/contracts/src/index.ts) and its [source verification](../packages/backend/src/objectives-design.ts). The [preparation command](../packages/backend/src/objectives.ts) now accepts explicit concept IDs and validates membership in the given topic. Older subject-wide requests retain their original scope. One primary objective can already span multiple concepts.
2. **Make one session resumable.** Add a Tutor session and append-only turn records keyed to the learner, subject, objective version and criteria. Reuse account ownership, operation IDs, version checks, captured AI settings and the existing handling of interrupted answers. Keep Tutor evidence independent of Recall scheduling. Check source freshness before recording progress and preserve prior observations on the version they assessed.
3. **Choose the next teaching move.** Before asking a question, define what it can reveal and which answers would distinguish the leading explanations. Ask the model for evidence tied to the student's attempt, an alternative interpretation and a proposed next action. The server verifies criterion ownership, quoted text or action references, prior disclosures and the allowed actions. When the evidence is weak, ask one discriminating follow-up or teach on request. After a substantive hint, use a different task to check independence.
4. **Give speech and a shared board the same meaning.** Keep spoken answers and structural board actions together. Let the student interrupt and correct the last transcript. For graphs, capture point moves and the submitted configuration. For text, capture selected items and the explanation. A learner can share a view of the board with Live. The teaching model needs a description of handwritten reasoning. Treat exploration separately from a submitted answer.
5. **Choose the next session from evidence.** Prefer the student's current goal, revisit unresolved obstacles in context and offer a delayed transfer case. Allow students to inspect and challenge the reason for a recommendation. Later, teachers can assign the same objectives, supply intent and inspect evidence of class-wide difficulties without needing to read every conversation.

## What to learn from the pilot

The main outcome is how often a student who initially needed help can justify a **new case without help**, first in the session and again later. Report the number offered a follow-up, the number who attempted it and how much support they used. Track unsupported diagnoses, unnecessary prerequisite detours, hints that gave away the answer, time to the first meaningful student action and model use per session. A fluent conversation alone says little about what the student can now do.

There is a practical reason to measure independent performance. In one high-school mathematics field experiment, performance while using AI and performance after assistance was withdrawn diverged. The exact results should not be assumed to generalize to this product or subject. [Bastani et al., PNAS, 2025](https://pubmed.ncbi.nlm.nih.gov/40560616/). The proposed mix of explanation, worked examples and independent problems also draws on the [Institute of Education Sciences practice guide](https://ies.ed.gov/ncee/wwc/PracticeGuide/1).

After measurement concepts, try proactive versus retroactive interference. That distinction exposes whether a student can trace which learning disrupts which. Then use a slope task with a graph and a close-reading task that accepts several interpretations when the cited passage supports them. Those cases will show which parts of the tutoring model transfer across subjects.
