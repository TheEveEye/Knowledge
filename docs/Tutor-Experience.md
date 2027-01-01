# What we want from Knowledge Tutor

**A student should be able to do something independently that they previously needed help with.** If they get stuck, Tutor should find out what is getting in the way, teach that part, and bring them back to what they wanted to do. The student might have no idea which question to ask.

> I want to be able to just talk to the tutor and have it recognize when I've understood something and move on without me having to press a button.

**Why build Tutor?** A teacher responsible for a hundred students rarely has time to investigate every individual's reasoning. Tutor can follow one student's thinking over many conversations. It can form a tentative explanation for a difficulty, ask a question that could prove it wrong, teach the missing idea and check later whether the student can use it independently.

**Our immediate priority is Tutor.** We want a student to open a prepared course, have a worthwhile first lesson and return to a teacher who remembers how they reasoned. Recall and Practice remain important for consolidation. Their requirements can follow once this experience works well.

**How to read this document.** The main sections describe the agreed experience. [Longer-term ambitions](#longer-term-ambitions) and [open questions](#open-questions-and-evaluation) are separate. Examples illustrate the intent. A proposal remains open until we agree on it, even if we try it in a build.

For what the app implements today, see [prepared courses](Tutor-Educational-Resources.md#prepared-courses), [Tutor instructions](Tutor-Instructions.md) and [import architecture](Import-Architecture.md). The app still offers two import paths and excludes saved reading discussions from ordinary assessment.

## What it should feel like

The reference was the student's psychology teacher. He asks a question, waits through the silence, brings a remembered idea into a discussion of actual studies and pushes the class to defend the connection. When the work feels unusually hard, he can put it in perspective by pointing to what the students have already learned and what the exam actually requires.

Tutor should give one person that kind of attention. It should remember the point they made two minutes ago, notice the part they did themselves and change its explanation when something is unclear. The student can interrupt, ask a question, draw, correct Tutor, change direction or finish. They should never have to manage the lesson engine.

Recall remains useful for remembering material over time. Tutor investigates what the student understands, how they reason and where they need help. A pattern in Recall can suggest a topic. A forgotten term can be worth practising in Recall. Keep the two records and their scheduling decisions distinct.

We chose a **general-purpose Tutor inside Knowledge**. The student's purpose and the subject determine how Tutor teaches. A literature lesson may turn on the exact words in a passage. In physics, the most revealing first move may be to ask the student to draw what they think will happen next.

## Developing a subject

**A course can be ready to teach before anyone uploads a file.** Prepare the common foundation once and reuse it across classes and schools. The teacher can set the emphasis, preferred methods and expectations for independent work. Students can take different paths to the same goal. Our first [prepared course](Tutor-Educational-Resources.md#prepared-courses) covers one unit of AP Psychology. The same approach should work with a teacher's syllabus even when there is no published exam framework.

- **Breadth** comes from the curriculum. Map the topics and abilities the course covers, including ones the student has yet to encounter. A folder of notes on one topic tells us little about the rest of the course.
- **Depth** depends on the course requirements and the teacher's priorities. A student might need to recognize a principle, explain how it works or use it to interpret unfamiliar evidence. Adapt the support and challenge to the learner. Make it easy to go further while keeping the required standard clear.

Keep the subject concise enough to explore. Give each concept an explanation, connect it to related ideas and prerequisites, and express what students should be able to do as learning objectives. **For now, prepared courses keep facts in the concept descriptions.** Cite claims and explain connections directly, without a separate layer of fact records.

Prepare reusable explanations, examples, worked solutions, practice problems and interactive visuals alongside the subject. Several activities can teach the same objective. Replacing an unhelpful example should leave the objective and the student's history intact.

## One import path, three things to understand

Uploads supplement a prepared course. They can also give Knowledge a starting point for a new subject. A student can bring a study guide, textbook, research paper, handwritten notes or a photograph of the board. Knowledge should connect the material to existing topics and automatically prepare any new concepts, connections and learning objectives it needs. Students should never have to choose an analysis method. Keep development controls for models and funding out of the ordinary learning flow.

| What Knowledge needs to understand | What it is for |
|---|---|
| **Library** | Preserve the resources, including exact wording, diagrams, data and page locations where they matter. Let students search and inspect the originals and correct their transcriptions. |
| **Subject** | Organize what there is to learn across those resources. Connect topics, concepts, prerequisites, learning objectives and evidence of success. Keep track of what the course actually requires. |
| **Student** | Remember what this person has demonstrated, what helped, where their reasoning broke down and which explanations still need testing. |

Link resources and topics in both directions. A student can find the topics covered by a set of notes or ask Tutor to find the relevant experiment across several files. They needn't remember where they saw it. Browsing the library is optional. A study guide is one possible resource a student brings or asks Knowledge to create.

If separate notes cover momentum and kinetic energy, Knowledge can connect both through velocity even if the notes never make that link. Tutor can then ask whether two objects with equal momentum must have equal kinetic energy. Make clear when Knowledge supplied a connection or example if its origin matters. A useful connection alone tells us nothing about the student's proficiency.

### What the student should have to check

Students should be able to start learning without verifying the accuracy of their notes. Resolve ordinary layout and transcription issues automatically. Ask only when the student can reasonably help and the answer matters, such as whether a handwritten sign is negative, two pages belong together or a particular instruction came from their teacher. Keep corrections available without requiring routine approval of sections or links.

If notes describe negative reinforcement as punishment, preserve what the notes say. Investigate the discrepancy and keep genuine uncertainty visible. Tutor can ask what happened to the behavior in each example and teach the distinction. An import warning should never require a beginner to decide which account is true. A sentence in uploaded notes is also insufficient evidence that the student holds a misconception.

## Preparing a lesson for one student

Subject development establishes what there is to learn across the course. Lesson preparation brings four parts together to answer one question. **What would help this student understand the next idea, given what they have already tried?**

| Part | Its role | Example from Topic 3.7 · Classical conditioning |
|---|---|---|
| **Course knowledge** | Supply the relevant concepts, connections, objectives and teaching resources. | A puff of air naturally makes someone blink. If a click repeatedly precedes the puff, the click alone can eventually elicit a blink. |
| **Teacher intent** | Set the priority, any preferred method and what independent success would look like. Use a course default when the teacher has given no direction. | Use the history of the cue to explain why two identical-looking blinks have different causes. |
| **Student understanding** | Bring forward relevant observations, help given and questions still open. On a first visit, treat prior understanding as unknown. | Suppose the student identified the learned response after Tutor pointed out the pairing. Would they notice that history themselves? |
| **Pedagogical planning** | Choose a useful opening, an explanation and a chance to use the idea independently. Anticipate where the learner's reasoning might lead. | Try a new case. “A dog salivates when a tone sounds. What would you want to know before you explain why?” |

Give Tutor the objective, the reasoning behind the plan and the relevant resources from the start. A learner's own example may reveal more than the prepared exercise. Tutor can follow it, change the explanation or move on when the student has already shown the intended ability.

**Lesson startup must take at most 10 seconds.** Measure from pressing Start to the first useful question, explanation or activity. A greeting or loading message alone doesn't count. Prepare reusable material in advance and update personal plans between visits. If a personal plan is missing or out of date, start from the course material and learn from the first exchange. A student working on one chapter should never have to wait for the rest of the course.

## Three ways to start the same conversation

> I think adaptive. I want to be able to pick a topic and have the tutor figure out what I need to learn, but also be able to come in with a specific question or problem and have it work through that with me.

| Entry | What the student brings | What Tutor does first |
|---|---|---|
| **Topic** | A subject, broad topic, subtopic or recommendation | Use the course and previous work to choose a starting point. Introduce an unfamiliar idea or ask a concrete question that reveals what the student already understands. Learn from the response without a separate placement quiz. |
| **Problem** | A question, a confusing step, a drawing or work on paper | Let the student choose voice or keyboard first. Then invite them to describe or show the problem. Find the relevant knowledge for them. Stay with the original problem until it is resolved or the student redirects. |
| **Gaps** | A wish to work on something that has repeatedly held them back | Show the specific difficulty, why it matters and the attempts behind it. Let the student choose. Check whether it is still a problem before reteaching it. If there is little evidence, let them describe the difficulty. |

> Just keep going. You don't need to like ask me every five seconds what I want. You're the tutor. You're supposed to guide the session.

The student can pick a narrow starting point without committing to a whole lesson on that one fact. **Stage 2 sleep** belongs to **Sleep and sleep stages**. Start there, then connect it to deep sleep and the repeating cycle. If a student confuses two stages, have them decide which recording fits and explain the clue they used. Giving the answer and asking them to repeat it shows very little. When the idea is clear, continue within the chosen topic without a permission question. Respect a pause, correction or change of direction. Ask before a longer detour or leaving that topic. Keep one review for the session, with the evidence for each idea still available.

Selecting **Problem** keeps the start screen in place. It must not open a session or microphone immediately. There is no need to identify the right objective among hundreds, configure a graph, or attach a photo before starting. During the conversation the student can show a photo or turn on the camera. Someone who starts in Topic can bring up a problem just as naturally.

A student can also select a passage, exercise or diagram and open **Tutor**. That gives the same conversation a starting point. When the intention is clear, act on it. If several purposes are plausible, ask briefly what the student wants to do. They can ask for an explanation, try the problem or investigate a related idea without choosing a skill from a list or switching lesson types.

## How a lesson should unfold

> I want it to encourage me to work things out myself when I can, but if I genuinely don't know something or ask for an explanation, it should explain it directly and then check my understanding.

**The opening exercise is a way into the lesson.** A correct answer can settle that exercise while leaving the student's reasoning unclear. Follow the most useful question their answer raises. If they already understand the idea, connect it to something new or finish naturally. Neither session length nor coverage of the concept map measures success.

1. **Find out what the student already understands.** Start where the answer will tell us something useful. Ask in ordinary language. A learning objective can guide the question behind the scenes. Reading its title aloud often leaves the student guessing what to say.
2. **Listen to the whole contribution.** Combine short phrases, the student's own words, what they point to and what they do. Accept a simple answer when it contains the idea. Give them time to think, calculate or draw.
3. **Choose the smallest useful next move.** Credit the part that makes sense. If two explanations fit the answer, ask one question that separates them. If the student needs teaching, demonstrate the missing part and hand back a step they can do.
4. **Let the student use the idea.** Change the situation enough that repeating the previous answer will no longer work. Remove the clue. If they succeed, move forward. Another opportunity can come later.
5. **Leave a clear next step or a clear ending.** During an active exercise, finish with one question, an action the student can actually take, or a choice. When the original problem is solved, give the conclusion and let them stop. Resume unfinished work where they left it.

### Helping an idea stick

When an idea is new, teach it before expecting the student to retrieve it. Show how it works in a concrete case. In a psychology lesson, a study can help explain a psychological process. Ask the student to design an experiment when research design itself matters to their goal.

Invite a familiar example when it would help. A student might mention that a sound in a game makes them tense up before anything happens. Ask what the sound has come to predict and work out together why it fits. Offer a fictional case if nothing comes to mind, the learner would rather pass or the subject is sensitive.

After working on something else, give the learner a reason to recall the idea and use it in a different setting. If they make the connection spontaneously, recognize it. If Tutor supplied the decisive step, leave a fresh decision for the learner while the idea is still relevant. The next lesson can check what lasted.

### Things the student should be able to say

| Student says or does | Expected response |
|---|---|
| Gives a short correct answer | Accept the meaning. Move to the next unresolved part or a new application. Skip the demand for a more elaborate paraphrase. |
| Gives the right result for a questionable reason | Keep the result. Try a case where the shortcut and the sound method give different answers. |
| Makes a possible slip | Give them room to self-correct before deciding they need a lesson. |
| “I don't understand the question.” | Explain what decision you want them to make. Change the example or show it. Leave their knowledge of the subject open. |
| “I don't know. Can you show me?” | Explain directly, then ask for one contribution that uses the explanation. Avoid a chain of leading questions. |
| “I already answered that.” | Look back, say which part they already supplied and ask only about something genuinely missing. If Tutor misheard them, repair the record. |
| “That's too easy.” | Increase the reasoning demand with a new case or counterexample. |
| Pauses, says “okay” or corrects a transcription | Leave thinking time, interpret the reply in context and respect the correction. An acknowledgment alone establishes no new understanding. |
| “Can we move on?” | Change the task or accept the pending transition. A skip earns neither credit nor a penalty. Do not agree and then ask the same thing again. |

### When a prerequisite is missing

> Give brief help automatically and ask before a longer detour

The useful boundary is whether Tutor is **changing the student's task**. A requested explanation can take several steps and still belong to the same problem. Even a short practice problem on a different skill can pull the student away from their goal.

- Give a definition, formula, reminder or worked step in place. Continue if that is enough.
- If the foundation is blocking progress, name the obstacle, explain why a separate exercise would help and say where the student will return. Ask before switching. If the student explicitly requested that exercise, start it.
- Keep the original question, board, work, unfinished step and help already given. Let the student return early. A second gap needs a fresh decision.
- If they decline, continue helping on the original task. A refusal says nothing about ability. Bring the issue back naturally when relevant.

> But if the AI notices that I keep struggling with the same thing and it's preventing me from progressing, it should suggest a whole session on that and let me decide whether I want to do it.

Consider both recurrence and impact. Five replies about one attempt are still one opportunity. A weakness that blocks several important goals deserves more attention than a frequent slip the student fixes themselves. Offer focused practice at a natural pause. Let the student start, defer, continue or correct the interpretation. Keep deferred work in Gaps without repeating the interruption on unchanged evidence. Never silently schedule a remedial session.

## What counts as understanding

The original idea was to move from shallow processing towards deeper thinking. We agreed that different abilities develop unevenly. A student can execute a procedure without understanding why it works, or understand the idea while forgetting its name. Pick the dimension that matters for this student and this task. There is no compulsory sequence.

| Dimension | Psychology | Mathematics | English |
|---|---|---|---|
| Comprehension | Say what an association means | Describe what slope represents | Establish what happened in a passage |
| Explanation | Explain how a common cause could produce an association | Explain why shifting a line up preserves its slope | Explain how a detail creates tension |
| Application | Find a confound in a new study | Use rate of change to compare two tanks | Recognize the technique in a different text |
| Analysis | Separate competing explanations | Distinguish starting value, rise and rate | Connect a narrator's claim to a conflicting action |
| Evaluation | Judge what the evidence warrants | Justify whether a linear model fits | Defend a reading against an alternative |
| Creation, where useful | Design a stronger study | Construct a model or counterexample | Build an original argument |

### From course material to a teachable objective

Preserve qualifications, the direction of relationships, supporting passages and teacher intent. When developing objectives and activities, consult the original evidence wherever detail matters. If an experiment becomes a single fact about correlation, then a generic objective, then an unrelated practice question, the study design that made the lesson worthwhile has disappeared. Keep the experiment available alongside the objective so Tutor can ask which feature of **that study** limits the conclusion.

| Level | Example |
|---|---|
| Goal | Evaluate causal claims in psychology. |
| Objective | Explain how a plausible third variable could produce an observed association. |
| Success criteria | Identify a plausible factor, connect it to the first variable and show a separate way it could influence the second. |
| Task | Flashcard users score higher. How could that happen even if the cards had no effect? |

An objective is the smallest meaningful ability worth teaching, assessing and revisiting as a unit. Split abilities when someone could succeed at one and struggle with the other in ways that need different instruction. Several concepts can support one objective. Investigate smaller prerequisites as needed without manufacturing hundreds of tiny objectives up front.

Before the student answers, describe what independent success could look like, including alternative answers and what would leave the question open. A learner may demonstrate the ability in an unexpected way. Ground requirements in the curriculum and teacher intent. A definition in the notes cannot silently become a requirement to critique a study the student was never given. Check coverage, reconcile duplicates and revisit affected requirements when material changes. Importing notes establishes no personal proficiency.

### Recognizing an answer, assessing it and remembering it

These are three different decisions.

1. **Can the conversation move on?** Often yes after one clear spoken answer, a short exchange or a meaningful action. There is no compulsory Submit, Check or transcript confirmation. A natural observation can inform the next activity.
2. **What did the student demonstrate on this attempt?** Describe the reasoning in the student's own context. Distinguish an essential step they had a fair chance to supply and missed from one the task never elicited. Preserve ambiguity when a mark or transcription is unclear. Private exploration stays private.
3. **How reliable is the ability over time?** Look across distinct opportunities. A correct answer with help, one independent success, repeated success, using an idea in a changed context and doing it again after a delay tell us different things.

**Assess every Tutor lesson afterward, including reading discussions.** Tutor decides how to teach during the conversation. The assessment can draw on a spontaneous observation, an annotation or a deliberate attempt. It can also conclude there is too little evidence to update progress. A question, a pause or the act of opening a solution needn't earn a judgment.

Record what would help a future tutor. For example, “The student applied Newton's second law independently. When asked how the force changed the object's kinetic energy, they treated force and energy as interchangeable. Try a case where the force is perpendicular to the motion.” Preserve the observation and the tentative interpretation even when a predefined category would lose the distinction. Relevant evidence from any lesson can inform later practice and gap investigation.

**Build the longitudinal profile from written lesson observations.** After a visit, describe the reasoning across the whole conversation, including unexpected ideas, what Tutor supplied and what the learner tried next. Compare those observations with earlier attempts. Revise an interpretation when new evidence challenges it and carry the relevant uncertainty into the next [lesson plan](#preparing-a-lesson-for-one-student). A missing assessment leaves a gap in the evidence.

An [audio review](Tutor-Audio-Review.md) can supply those observations. With recording off, use the saved conversation and shared work. A useful observation can change the next lesson even when grades and Recall schedules stay the same. The longitudinal assessment should work without retaining or replaying audio.

| What the learner profile should distinguish | Why it matters |
|---|---|
| Demonstrated ability and remaining uncertainty | Unassessed means we lack evidence. It is never a failing mark. |
| Independence and the exact help given | If Tutor names the confound, the student can still explain both causal links independently. Changing screens cannot erase a clue. Help given afterwards cannot reduce earlier credit. |
| Consistency | Several attempts on the same exercise do not establish repeated independent use. |
| Transfer | A student may handle familiar graphs yet miss the same principle in a word problem. |
| Retention and recency | Check again after time has passed. A check becoming due does not establish forgetting. |
| Confidence in the evidence | Record ambiguity separately from what the student knows. A misheard number should lead to clarification of that number alone. |
| Difficulties, alternatives and what helped | Keep a possible explanation open to contradiction. Update it when the learner succeeds, corrects the interpretation or struggles again. |

Keep the question, relevant board state, learner's words or actions, prior support, context, objective version, source, judgment and time connected. Let the student inspect and challenge the conclusion. Use the model to interpret reasoning and propose a teaching move. Have Knowledge validate the evidence and derive progress from the record. One model reply should never rewrite a student's whole profile.

**Proposed starting policy.** For a reusable application or analysis skill, two unaided demonstrations meeting the essential criteria in meaningfully different cases could justify calling it achieved. Revisit after a delay to establish retention. The threshold and interval need calibration by skill. They should never force a student to repeat a correct answer immediately.

### Investigate the cause before treating it as a gap

| Possible explanation | What to try |
|---|---|
| Forgotten term or formula | Supply the name or formula and see whether the student can use it. |
| Missing foundation | Isolate the smallest prerequisite that could block this task. |
| Misconception or overgeneralization | Find a case where the suspected rule and a sound explanation predict different results. |
| Procedural difficulty | Model one step and let the student take the next. |
| Difficulty applying an idea | Change the representation or setting while keeping the ability constant. |
| Unsupported judgment | Ask which evidence supports the claim and what else could explain it. |
| Slip, unclear wording or transcription issue | Check the student's intended answer before changing their profile. |

Preserve evidence for and against the interpretation, an alternative explanation and a question that could prove Tutor wrong. One independent correction is encouraging. A later fresh success gives stronger grounds to retire the concern. Similar trouble across subjects warrants investigation in each context.

## What this sounds like

These are examples from the discussion, condensed for comparison. The learner's next contribution determines the path.

### Working memory — accept the simple answer

**Tutor** asks, “In ‘she swung the bat’, how do you know which kind of bat I mean?”

**Student** says, “I’m using the other words and what I know about baseball.”

Tutor can hear the link between incoming information and existing knowledge. If that is the point being checked, move on. Try changing the setting to a cave or ask why another simultaneous task might interfere. In the first phone lesson, the student had already made that connection. Repeating the original question after a request to move on was precisely the experience we wanted to avoid.

### Reliability and validity — the same wrong answer can mean two things

A 30-second clip reads 32 seconds three times. The student says, “It’s valid because it keeps giving 32.” Ask whether they would trust 32 as the actual duration.

- If they say it repeats but is two seconds off, briefly name the distinction. The vocabulary may be the only problem.
- If they say repetition proves accuracy, show two consistent timers that disagree. Ask whether both can be right, then explain the distinction if needed.
- Give a word counter that always reports 126 but has no verified count. Here consistency is supported and accuracy is still open. Repeating the timer verdict would miss what changed.

### Differentiation — teach a missing step and return

A student wants to know why the derivative of $\tan x$ is $\sec^2 x$. Write $\tan x=\sin x/\cos x$ and supply the forgotten quotient rule. Show the substitution. Invite them to resolve the two minus signs or simplify $\cos^2x+\sin^2x$. Keep track of which contribution was theirs.

If they keep mixing up $u$ and $v$, offer one simpler fraction, such as $x^2/(x+1)$. Bring them back to the same line of the tangent derivation. If they decline, work through it on tangent. Finish the problem they came with. Another derivation can wait.

### Slope — a correct answer can hide a misconception

The line through $(0,0)$ and $(2,6)$ has slope 3. “I divided y by x” happens to work here. Ask the student to draw a parallel line starting at $(0,4)$. Placing the endpoint at $(2,10)$ demonstrates the construction. It leaves open whether the student understands the change in height. If they call the slope 5, ask how far the line rose from its starting height.

For transfer, tank A goes from 5 to 17 litres and B from 11 to 19 in the same four minutes. Which fills faster, and why? A student who distinguishes the amount gained from the amount at the end can use the idea away from the graph.

### Psychology and English — evaluate the reasoning

In the flashcard survey, “correlation isn't causation” recalls a rule. “Motivation” names a candidate. Explaining that motivated students may use cards more and also study longer supplies both routes. If the student proposes surveying more people, ask whether the same motivation difference could still be present. Designing a stronger study is a separate skill.

In the passage “I wasn’t nervous. By the time the curtain rose, I had torn my ticket into tiny pieces,” ask the student to highlight the detail behind their reading. Explore the contradiction or a plausible alternative such as impatience. Challenge “first-person narrators always lie.” Different readings can succeed if the language and reasoning support them.

## Tutor's freedom to teach

Have relevant explanations, examples and practice problems ready for the lesson. Give Tutor tools to look up subject information, find material across the library and request a new example or visual as the conversation changes. If a student asks, “Didn't my teacher explain this differently?”, Tutor should be able to find the slides and compare the methods without asking the student to assemble a new set of readings or restart the call.

**Live leads the conversation.** A private adviser can consider the plan and the recent exchange while Tutor keeps teaching. It might notice that the student was asking what the question meant, or that Tutor gave away the key step and moved on. It can suggest one timely teaching move. Tutor can ignore it. Advice must never interrupt the conversation, award credit or change the learner profile. If it arrives late or the adviser is unavailable, the lesson continues.

**Prepare solutions for Tutor to use responsibly.** Give Tutor access to authorized answers and worked solutions. Train Tutor to decide when and how much to reveal. Identify their role when it might be unclear. Tutor can use the intended method to spot where a student's reasoning diverged. Give the student room for an independent attempt, offer the smallest useful hint when appropriate and explain the solution directly when asked. Keep answers out of the student's initial exercise display. Record the help the student actually received. Knowing the answer and revealing it are different events.

### When the original matters

| Student's purpose | How Tutor uses the material |
|---|---|
| Evaluate a psychology experiment | Bring up the actual method, results and limitations. Ask which conclusion the design supports. |
| Interpret a passage | Keep the exact language visible. Follow the student's choice of evidence and consider a competing interpretation. |
| Solve a particular assignment | Preserve the question, values, conditions and diagram. Return to that problem after a helpful variation. |
| Understand forces on an incline | Use the notes to identify the idea. Draw a clear incline, let the student add forces and change the angle to test a prediction. Show their handwritten sketch when the sketch itself is under discussion. |

Tutor should reliably create and revise diagrams, charts and other teaching aids in the shared workspace. A rough photograph can be enough to identify a useful activity. The student shouldn't have to decipher the photograph to do it.

**Generate new visuals in the background.** Keep teaching with the current example while a drawing is being prepared. Refer to it only once the learner can see it. If it fails, keep the current work available and explain another way. If the student was waiting to use the drawing, acknowledge the problem. Discard a late result when the conversation has moved on.

## One conversation and a shared workspace

> It is very important for me that we use GPT Live 1.2 for this and not real-time or an older version of GPT Live because a central part of this tutoring is going to be the fact that the user can interact with the UI and the AI can work with that, right?

Voice is the primary interaction. Use **GPT Live 1.2** on every Tutor voice connection and reconnection. Keep text and direct manipulation fully useful on their own. The student can type during a call, interrupt, correct a misunderstanding or continue without voice while keeping the work.

- **Speak and listen naturally.** Start promptly, avoid artificial waits before sending speech and measure time to a useful reply. “Let’s connect that” followed by several seconds of waiting does not count. Give the student silence when they are thinking. After Tutor speaks, the learner should know whether it is their turn, what they can do or that the problem is complete.
- **Bring the right tool into the conversation.** Tutor can offer a graph to change, a blank surface to draw on, a table to compare, equations to work through, a diagram to connect or a passage to annotate. The learner should not have to build the teaching aid. A simple verbal question can stay verbal.
- **See what changed.** Combine speech with a view of the shared work and exact interaction data. If the student circles a term and asks “Why does this change?”, identify the term, the current step and any changed values. Let Tutor highlight or change the same work in response. Wait until it is visible before talking about it.
- **Make the task possible.** A prompt to connect items needs editable links. A selection-only diagram with the arrows already supplied cannot show that the student drew those connections. Reading a displayed slope proves less than calculating one. Freehand work and structured edits can require different kinds of confirmation.
- **Keep the student in control.** Share just the intended workspace, photo or camera view. Show when sharing is active and make stopping easy. Ask about an unclear mark. Keep exploration, submitted work and help from Tutor distinguishable. A late reply must not overwrite a correction or a newer board.

## What the learner controls

> If I have an exam tomorrow, I want to focus on what's required, but generally I'd like the tutor to push me a bit further.

Separate the following choices. A student can want hard questions and very direct feedback. Someone else can want the same challenge with more encouragement.

| Choice | Intended behavior |
|---|---|
| Learning scope | Prioritize required material when time or an exam demands it. Ordinarily go a little further after the core is secure. Allow exploration when the student wants it. |
| Challenge | Balance consolidation, adaptive work and stretch. Leave room to experience independent success. Difficulty on an extension never erases success on the core task. |
| Feedback | Allow direct, occasional or more supportive feedback. Avoid routine compliments about intelligence. Ground encouragement in a concrete comparison with earlier work. |
| Sources | Use the student's material for claims about the course. By default, bring in missing foundations and helpful examples from general knowledge. Identify additions when attribution matters. |

Let preferences carry across sessions, vary by subject and change for a single session. A student should be able to say they have 45 minutes before an exam and have Tutor adapt without changing their permanent defaults. Where teacher expectations or the exam specification are unknown, be clear about the basis for the plan.

We wanted the option for students and teachers to restrict sources for particular assignments or exams. **The later decision was to deprioritize source selection in the prototype.** A student who wants only required material may still want Tutor to explain a missing foundation. Keep what can be taught, what must be demonstrated and what a source actually says distinct.

## How progress should feel

> The knowledge graph doesn't need to be a central experience. I think it might be cool for people to see though to see how much they actually know because I can imagine that for someone struggling with new material it might feel like they're stupid

An adaptive tutor moves quickly past familiar things and spends time on difficult ones. A student can therefore feel as if they fail all the time. Give them ways to see what they can already do without making praise or progress screens compulsory.

- **In the moment**, narrow the obstacle. “You chose the right rule and simplified the numerator. I supplied the formula.” With direct feedback, get on with the next useful step.
- **At the end**, make a review available even if the student skips a spoken recap. Show the goal, what they did independently, what needed help, what remains uncertain and one worthwhile next step. Link each conclusion to the relevant question, contribution, board and source. Keep the conversation available separately. The last response alone is a poor review.
- **Over time**, show a real before-and-after comparison when two comparable attempts exist. Let the student correct a mistaken interpretation, return to a board, practise privately or try a fresh case.
- **On demand**, show a graph of the whole subject, including isolated and unexplored concepts. Show the saved relationships and let students follow a connection into its details. Use the familiar red-to-teal proficiency language for assessed concepts and keep unexplored material neutral. Distinguish Recall strength from evidence of understanding. A visit, a nearby link or importing a new chapter cannot confer or remove proficiency.

The concept map should distinguish a fact about the subject, an essential prerequisite, helpful background and a possible difficulty for this learner. Let someone expand the relevant smaller skills if needed. The lesson must work with the map closed.

## Interface decisions from trying the app

The direction is native SwiftUI with standard Apple controls and system typography. Keep Knowledge's teal for actions and selection, readable semantic foregrounds for text, and visible symbols in light and dark appearance. Reserve custom interaction for the work itself when a graph or canvas needs it.

| Area | Latest preference |
|---|---|
| Start screen | Use the grouped list background throughout, including behind Recommended and search. On iPhone, open directly in Topic and omit the mode selector. Keep direct links to gap reviews and their Problem fallback. Use the current subject and avoid making a subject dropdown, a tiny edit icon or a separate bottom objective selector the main way in. |
| Recommended | A compact horizontal row with a title and short purpose, sized to the text. White panels in light appearance. Include worthwhile new topics, old material worth revisiting and relevant gaps. Leave a small space before search. |
| Motion | Drift left slowly at constant speed. Let the content reach the edges with a little space at the initial ends. Keep the same gap across the loop, support manual swipes and avoid rebounding at the seam. No vertical scrolling, refresh or visible play and pause controls in this row. |
| Browsing and search | Use the subject's grouping while browsing and show matching results while searching. On focus, pause the row, animate it away and move search up with the keyboard. Align the clear control and avoid overlap. Reveal and scroll to a chosen recommendation so the student can see the selection. On iPhone, tap a folder name to select its topic and the plain chevron to browse independently. Keep the folder icon, replace the selected topic’s concept count with a checkmark and omit Recall estimates and colored fills. Tapping **Let Tutor choose** clears a starting point within the topic. |
| Starting | One bottom row with a large **Start with voice** button and a keyboard button beside it. Keep both out of sheets and list rows. Remove the backing panel. Loading feedback stays inline without changing the button's size. Keep preparation out of the usual path. |
| During voice | Give the workspace the screen. Keep a single mute toggle and call controls within reach at the bottom. Show the current question or activity. The 23 December preference adds optional live captions for Tutor’s current reply above the work. Keep the full transcript in Conversation. Separate ending voice from finishing the lesson. |
| During typing | Reuse the **Ask a subject question** composer, including the keyboard dismissal behavior. Keep the field, send action and call controls clear of each other and the keyboard. Keep secondary actions such as hint, explanation and new example out of the way. |

## Longer-term ambitions

Reusable courses and teacher intent are already part of [how we prepare lessons](#preparing-a-lesson-for-one-student). The ambitions below extend that approach. A student should be able to have an excellent lesson before any of them are available.

### Building a course from sparse material

A teacher or student might bring an entire textbook or just a photograph of a whiteboard. Ultimately, either should be enough to develop a coherent subject at the appropriate level. Aim for equally capable teaching of the same identified topic while being honest about how little a photograph may tell us about the rest of the course.

Knowledge could supplement incomplete notes with reliable outside resources, keep those resources in the library and use them to check uncertain claims. For example, notes on sleep might lead Knowledge to consult relevant AP Psychology material to fill in missing foundations. Keep the basis for additions visible. Verify teacher expectations separately.

### Teaching across subjects

Develop richer activities with teachers who know each subject. For example, a literature tutor might explore a passage from *Lord of the Flies* with the student. Can they follow what happened, interpret a character's choice, mark language that supports their interpretation and defend an opinion against another reading? Tutor should be able to see and respond to their annotations. These are possible directions for the conversation, with no compulsory sequence.

Students could also choose to turn handwritten notes into legible digital pages with redrawn figures, keeping the originals available for comparison.

### Teachers and classrooms

> And at the end, I want this to be a platform where teachers can give more personalized tutoring one-on-one to their students.

Today we can represent a teacher's priorities in a [course brief](Tutor-Instructions.md#tutor-050). Eventually a teacher should be able to set up a whole class, adapt a shared course, upload their own material, invite students and assign homework. Knowledge could propose objectives, prerequisites, activities and evidence of success. Teachers could accept the proposal or refine the purpose conversationally.

The teacher interface should make it easy to express **what** students should learn, **how** it should be taught and **what counts** as independent success. For example, remembering an identity and deriving it by a specified method can be different requirements. Ask about a preferred explanation or required method when it would change the lesson. A teacher should be able to give a short direction and leave the rest of the teaching decisions to Tutor.

The proposed teacher view should distinguish common difficulties, students who later succeeded unaided, gaps still blocking progress and areas with too little evidence. Link conclusions to relevant work. Let the teacher correct an interpretation, plan a class discussion or assign follow-up. Make sharing clear to students, preserve private experimentation and leave consequential academic decisions with the teacher.

## Open questions and evaluation

The agreed experience leaves several implementation choices open.

- **Preparation time.** How much can we personalize in advance while meeting the [ten-second startup limit](#preparing-a-lesson-for-one-student)? Test first visits and returns with and without a ready personal plan. Starting preparation on topic selection and inviting students to share a goal beforehand remain ideas to test.
- **Subject depth.** Which connections and explanations should every course include? Which details can Knowledge develop when a learner wants to go deeper? Compare how well Tutor can teach from each version with instructions adapted to the material it receives.
- **Live tools.** Which additional examples and visuals are worth preparing ahead of time? Test whether Tutor can retrieve another source or draw a changed case without losing the student's place.
- **External resources and books.** How should teachers and students control outside supplementation? How should book import, quotation and citation respect the rights attached to each resource?
- **Teaching with solutions.** Test whether Tutor can use a worked solution to diagnose a mistake, preserve an uncued first attempt and explain the method when asked. Check both speech and visible work.

### How to evaluate a change

- **Teaching quality.** Can a learner who needed help reason through a changed case independently and do it again later? Did Tutor correctly identify the obstacle, avoid unnecessary detours and stop helping at the right moment?
- **Live reliability.** Can the tutor speak, listen, respond to edits and use deeper backend reasoning without losing the student's place? Measure time to a useful opening and reply, and inspect what happens after an interruption. Verify what reaches the learner separately from what the backend proposed.
- **Learning over time.** Compare the written assessment with what the learner actually said and did. Did the next lesson pick up the right uncertainty? Could the student use the idea after a delay without the earlier clue?
- **Development feedback.** Turn diagnostics on by default for this unreleased prototype. Make them controllable. On the designated account, compare [development recordings](Tutor-Audio-Review.md#development-recordings) with transcripts and visible work to check interruptions, timing and teaching decisions. Keep troubleshooting separate from learning history. Make it possible to spot poor sessions without asking the student to reconstruct each one.
- **Open technical choices.** We discussed a faster Decisions API for narrowly defined judgments. We did not choose it as the grader. We wanted a way to exercise real voice independently and explicitly set aside building a simulated voice mode. Text lessons can exercise the shared teaching logic but cannot establish what someone heard.

The central question remains whether the student can now think through something that used to stop them.

---

This vision draws on *Evaluate progressive tutor mode* and *Tutor · First session* on 19–20 December 2026, the import and teaching discussion on 30 December, and the subsequent AP Psychology lessons and planning discussions. Blockquotes reproduce the student's requests verbatim.
