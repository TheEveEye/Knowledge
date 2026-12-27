# What an imported subject should become

Design recommendation · 22 December 2026

[Experience goals](Tutor-Experience.md) · [Examples of finished resources](Subject-Resource-Examples.md) · [Current import process](Import-Architecture.md)

This proposal describes the library before the import redesign. The catalog counts, source line numbers and C21 comparison refer to that snapshot. For the later implementation, see [document readings](Import-Architecture.md#how-the-document-is-stored) and [teaching resources](Tutor-Educational-Resources.md).

## Decision

**Keep the evidence and concept library. Redesign the connection between that library, the course a teacher intends to teach and the work a learner can do. Define those outputs before optimizing extraction.**

A student opening a topic should find an explanation they can study, the relevant source in context and a problem they can work on. A teacher should be able to say *“I need them to justify the method, and any correct diagram is fine”* and see exactly what that changes. Tutor should be able to teach the missing idea and give the learner a different opportunity to use it. These are three views of the same subject.

The most consequential change is to **give a skill an identity independent of its examples**. The answer to one worksheet problem is four water molecules and one leftover hydrogen molecule. Those numbers belong to that problem. The reusable skill is accounting for every atom in a final diagram. If the teacher specifically wants that worked example reproduced, make this a requirement of that assignment.

Start with [the proposed subject structure](#the-proposed-subject), [a worked example turned into a worksheet](Subject-Resource-Examples.md#2-a-worked-example-becomes-a-worksheet-and-a-way-to-teach-it) or [a real gap in the psychology notes](Subject-Resource-Examples.md#5-a-short-study-note-leaves-out-the-comparison).

| Approach | What it buys | What it costs |
|---|---|---|
| Keep the current output and improve extraction | Better citations, completeness and import time | A perfectly extracted worksheet can still lose its task, diagram and answer boundaries. The same goal can still be regenerated twice. |
| Replace the library with generated lessons | Convenient reading and an obvious sequence | Weakens reuse of evidence, corrections, Recall and individual learning paths. A script quickly becomes stale when a learner brings a different problem. |
| **Extend the existing library** | A common source for reading, practice, Tutor and future teacher review | Requires explicit identities for resources, tasks and requirements, plus an approval boundary. Start with one topic. |

## What the calls tell us

I matched the 134 voice-linked objective records through C54 to saved session times, objective versions, first tasks and source quotations. They represent **54 attempts in 48 Topic lessons**. Four records lack diagnostic traces. I compared the saved material with the recorded exchanges at the moments below. A field in storage cannot establish what Live received or why it chose a reply.

| Library | Linked records | Objective versions | Criteria | Criteria with a saved teaching note | Distinct passages cited by criteria |
|---|---:|---:|---:|---:|---:|
| AP Psychology | 46 | 5 | 11 | 5 | 8 |
| AP Psychology · Sleep | 20 | 13 | 16 | 0 | 18 |
| Calculus | 52 | 6 | 12 | 6 | 12 |
| Chemistry | 16 | 7 | 12 | 7 | 12 |
| **Total** | **134** | **31** | **51** | **18** | **50** |

I grouped by objective ID and version, counted each criterion once per version and counted each source and segment pair once per library. All 372 criterion citation occurrences matched their source text after normalization. The notes column counts distinct targets of the optional [Tutor material](../packages/backend/src/tutor-material.ts) (L6–30) seen at least once. Separate openings, built-in activities, source quotes and explanations improvised in conversation remain available without such a note. The workbook’s **Material** tab maps every group to its records.

**The sample is narrow.** Working memory accounts for 46 records backed by eight lines. Every goal in C54 opened with a question seen earlier. The Calculus and Chemistry sources were Markdown. The two Psychology sources were text. None of these calls establishes how well we can read a scanned worksheet or recover a diagram. The learner also reported prior coursework. Strong reasoning on familiar exercises gives us a standard for attention and adaptation, with limited evidence of new learning.

### Which materials helped

| Recorded contrast | What is worth preparing | What depended on the conversation |
|---|---|---|
| [C21](archive/Tutor-Teaching-Patterns-2026-12-21.md#c21--remember-what-the-learner-contributed) and [C45 versus C50](archive/Tutor-Voice-C50-vs-C21-and-C45-2026-12-22.md) | The distinction between holding information, directing attention and using prior knowledge. A phone number was already in the notes. C45 and C50 shared four objective versions, criteria and teaching notes. | The learner brought “pitch” and the card game. Tutor introduced a coach and later a spoken clue. C45 supplied the phone example. C50 asked the learner to use it, which brought up grouping. Keep the distinction ready and let the learner change the example. |
| [C14](archive/Tutor-Voice-Review-2026-12-21.md) | Two recordings each lacked a different required feature. A short answer identifying both features settled the question. | A later matched-pair question shifted the reasoning demand beyond the learner’s understanding of the course. Mark extensions and make them skippable. |
| [C30 and C31](archive/Tutor-Teaching-Patterns-2026-12-21.md) versus [C43](archive/Tutor-Voice-C43-vs-C42-and-C31-2026-12-22.md) | A change that separates competing explanations. Adding one to the learner’s exponential challenged its special status. In C31 both drags ended at −4, so the movement alone was weak evidence. | C31 asked why the curve was at −5, then reversed the bend and let the learner explain. C43 accepted a height and moved on. A checked graph makes this exchange possible. It cannot decide when the explanation matters. |
| [C35, C39 and C40](archive/Tutor-Voice-Review-2026-12-21.md) | Keep editable drawings, intermediate lines and independent checks of location, direction and algebra. | In C35 the turn was already near the correct x-value. A sign cue helped the learner redraw the peak. In C40 Tutor supplied the cross terms and the learner simplified. Credit the portion the learner did. |
| [C37](archive/Tutor-Teaching-Patterns-2026-12-21.md#c37--work-out-what-the-learner-thought-the-task-was), [C38](archive/Tutor-Voice-Review-2026-12-21.md#21-december-chemistry) and [C49](archive/Tutor-Voice-C44-C49-2026-12-22.md) | Preserve the reaction, starting inventory, requested final state and acceptable groupings. Distinguish required connections from optional layout. | In C37 the learner had drawn the reactants. The prepared warning concerned combining products. Asking about the nitrogen pair revealed the actual interpretation. In C38 speech and the board disagreed about the required arrangement. In C49 the learner requested the missing formulas and solved the problem. That was a display repair initiated by the learner. |
| [C51](archive/Tutor-Voice-C51-Tangent-Board-2026-12-22.md), [C52](archive/Tutor-Voice-C52-Cubic-and-Corner-2026-12-22.md) and C53–C54 | Keep point roles, time origins and units. Attach the correct display to the current problem. Store equivalent descriptions such as “line above curve” and “curve below line.” | A prepared parabola could not answer a request about water depth. In C52 the learner resolved the ambiguity. In C53 the learner supplied the crossing inference. C54 left the corner to the learner and opened review, but “flat” versus “constant slope” went unchecked. |

The most promising material gives Tutor a **choice that depends on the answer**. A novice can get a worked first step. A learner with a plausible shortcut can face a case where it fails. Someone who already explained the distinction can move on. In the workbook’s fresh-case row, 10 attempts have partial evidence, five have missed opportunities, 38 had no applicable opportunity and one lacks evidence. None shows the full sequence clearly. This is a reason to create better opportunities and observe them, never to force a longer session.

### The catalog on 22 December

A separate read on 22 December counted stored candidates in the four libraries, excluding hidden premises and retired concepts. It includes individually accepted parts of groups that still have other material awaiting review. Counts are before [lesson-specific eligibility checks](../packages/backend/src/tutor-catalog.ts#L180-L217). A candidate can be skipped or adapted.

| Library | Saved objective versions | Original or refreshed opening | Teaching note | Application or evaluation in that note |
|---|---:|---:|---:|---:|
| AP Psychology | 25 | 20 | 24 | 18 |
| AP Psychology · Sleep | 66 | 64 | 0 | 0 |
| Calculus | 54 | 54 | 54 | 54 |
| Chemistry | 35 | 35 | 35 | 32 |
| **Total** | **180** | **173** | **113** | **104** |

The subjects have different preparation histories. Only 14 of 506 active concepts in the main AP Psychology library own an objective in this snapshot. A concept can also appear in another concept’s objective. The rest of the notes remain largely unevaluated.

All four dream theories in Sleep had goals. Dreams is useful for observing what Tutor does with sparse support. Comparing it with Calculus would change both familiarity and preparation. Conversely, the same unbounded-quotient application opened six Calculus records in C41–C54. In C54 moving from 4 + h to 7 − 3h changed the numbers but still let the learner read off a constant. The same saved material also offered a question about why substituting zero into the original fraction gives 0/0. That would have exposed a different decision. **Coverage should tell us which decisions a student can practise.**

## Compatibility with the Tutor vision

The present structure is strong for [grounded objectives and individual practice](Tutor-Experience.md#from-notes-to-a-teachable-objective). It is incomplete for mixed-format teaching resources, deliberate changes of case and [teacher publication](Tutor-Experience.md#longer-term-classroom-experience).

| Today | What to keep | What to revisit |
|---|---|---|
| [Originals and passages](../packages/backend/src/files.ts) (L58–113) | Private files, stable text segments, page, section and literal quotes. | PDF preparation flattens selectable text and rejects a page without it. A diagram can disappear even on a readable page. Keep regions, hierarchy, reading order, notation and dependencies between parts. |
| [Extraction](../packages/backend/src/structured.ts) (L86–96) and [coverage](../packages/backend/src/imports.ts) (L124–165) | Definitions, claims, theories, examples, qualifications, explicit and reviewed inferred links. [Direction checks](archive/Import-Performance-and-Learning-Objectives.md#direction-review) caught 21 reversed links in one draft. | A substantive passage without a cited fact gets flagged. A question, blank, axis, incorrect choice or worked step can be fully represented without stating a new fact. Account for each according to its role. |
| [Library and history](../packages/backend/src/library.ts) (L63–146) | Concept identities, aliases, protected edits, supporting facts, revisions, contributions and undo. | One active placement per concept and three topic levels are reasonable browsing defaults. Let multiple units, assignments and topics reference the same resource. Keep the original document hierarchy independent. |
| [Objective design](../packages/backend/src/objectives-design.ts) (L428–477) and [identity](../packages/backend/src/objectives-design.ts) (L594–625) | Observable abilities, criteria with evidence, multiple concept links, dimensions, prerequisites and separate checks. | Generation is anchored to a concept. The initial ID depends on the participating concepts, title and dimension. A prerequisite must be among those concepts. Let course objectives span units and refer to other skills, with stable IDs and an explicit review of equivalent requirements. |
| [Teaching material](../packages/backend/src/tutor-material.ts) (L109–156) and [openings](../packages/backend/src/objectives-design.ts) (L83–137) | Verification independent of goal acceptance, hidden solutions, alternative wording and optional refresh. | One short note targets one criterion. Additional structured cases on the opening are graph-specific. Allow reusable examples, worked steps, competing explanations and fresh cases across subjects, each tied to the decisions it supports. |
| [Guided topics](../packages/backend/src/tutor-topic-guide.ts) (L143–260) and [exercise selection](../packages/backend/src/tutor-opening.ts) (L263–456) | Bounded selection, prior work, checked controls and runtime judgment. | A guided outline uses at most three successor concepts and skips visited ones. That is a call plan. A course may require several different abilities under one concept or a single task across several topics. Track course coverage independently. |
| [Recall](../packages/backend/src/recall.ts) (L89–106), [Tutor evidence](../packages/backend/src/tutor-progress.ts) (L271–358) and [assessment](../packages/backend/src/tutor-live-assessment.ts) (L605–655) | Separate retrieval schedules, versioned attempts, saved contributions, help, ambiguity, corrections and partial credit. | Connect an attempt to the exact task version, visible givens, relevant prior reveals and criterion. Give the same task a stable identity across representations. Keep unresolved work and insufficient opportunity separate. |
| [Account ownership](../packages/backend/src/schema.ts) (L9–46) and [prepared groups](../packages/backend/src/schema.ts) (L82–111) | Owner-scoped subjects, immutable library history and lesson snapshots. | Objective groups can be refreshed independently of a library revision. A teacher needs a published edition fixing the selected goals, resources and criteria, plus separate class access and assignment rules. |

Three examples from the records show why these changes matter.

- **Context.** R21 cites only “Brain emits large, slow delta waves.” Its heading at `p1-s23` supplies the stage. R15 includes both lines. The worker can [read nearby lines](../packages/backend/src/objectives-worker.ts) (L45–93) for context. A reader inspecting the final criterion should also be able to see the heading that makes the claim intelligible.
- **Identity.** The working-memory goals in R38 and R119 have the same title, dimension and three criterion meanings. In one version a reviewed relationship adds long-term memory as another concept. The other cites the facts alone. Both IDs are still present. The [guided start](../packages/backend/src/tutor-catalog.ts#L209-L216) can suppress equivalent questions while [history lookup](../packages/backend/src/tutor-progress.ts) (L299–327) distinguishes the two records. Offer an equivalence decision without silently pooling prior evidence.
- **Specificity.** R83 and R118 use two separate examples as required criteria, one with the exact ammonia grouping and one with exact water leftovers. A student could draw the products correctly yet struggle with excess reactants. Preserve both examples and distinguish those capabilities. One accepted construction cannot certify both.

## The proposed subject

The subject is a set of linked records. A **topic resource** is the coherent piece a person can read, teach from or assign. It can reuse several claims, skills and tasks. A definition may need only a paragraph. A procedure may need a worked solution and several ways to practise. There is no requirement to generate every kind of resource for every concept.

For example, a teacher’s unit on **Forgetting and Memory Errors** might ask *“How can a sincere witness remember something that never happened?”* A short explanation, a study, a comparison with source amnesia and a new eyewitness scenario can draw on the same few paragraphs. A student can read them together. Tutor can select just the comparison that distinguishes two explanations. The teacher can require an explanation of the effect and leave evaluation of the research optional.

```mermaid
flowchart TD
    P[Source parts] -->|support| K[Claims and concepts]
    P -->|preserve original problems and figures| T[Tasks and variants]
    K -->|support| O[Objectives and criteria]
    K -->|provide content for| R[Topic resources]
    O -->|define the decisions in| T
    R -->|selected for| U[Course unit]
    T -->|selected for| U
    O -->|required or optional in| U
    U -->|teacher approves| E[Published edition]
    E --> A[Assignment]
    A -->|authorizes selected work| W[Individual attempt]
    T -->|private practice| W
    W -->|evidence for the learner| L[Personal learning history]
```

| Record | What it owns | What it can reference |
|---|---|---|
| Original and source part | Original file version, page or outline path, text span or region, exact transcription, role, reading order, parent, uncertainty and audience | Other parts used together, such as a caption, figure and worksheet subquestion |
| Knowledge | Concept, claim, conditions, units, exceptions, attribution, relationship, competing account and source of each assertion | One or more source parts, including contextual support and conflicts |
| Course unit | A guiding question, required learning outcomes, optional extensions and any meaningful sequence | Selected objectives and resources from one or several topics. A resource can appear in more than one unit. |
| Learning objective | Stable capability, versioned success criteria, acceptable alternatives, insufficient evidence, genuine prerequisites and useful background | Several concepts and claims. A teacher can explicitly require a method or restrict scope. |
| Topic resource | A clear explanation, purpose, relevant evidence, example, representation and connections the learner can explore | Multiple objectives, original parts, worked examples and practice tasks |
| Task and variants | The question, givens, representation, permitted actions, private solution or rubric, optional help, what varies and why | One or more criterion versions. One skill can be demonstrated in many tasks. |
| Published edition and assignment | Approved versions, sequence where it matters, required and optional outcomes, method, visibility and allowed help | Selected resources and tasks. Classes can use different assignments from one edition. |
| Learner work | Private attempts, examples, displays, edits, prior help, feedback, uncertainty, disputes and later use | An exact edition when assigned, task instance and criterion versions. The course never inherits a student’s performance. |

**Keep the layers independently editable.** Give the resource, requirement and task separate stable IDs and versions. Preserve the existing hashes for checking exact content and invalidating stale work. Adding a second citation, correcting a typo or moving a topic should preserve the requirement. Changing a necessary method changes the requirement. Changing givens changes the task. If a requirement splits, carry a prior finding forward only where the actual evidence still supports it. Keep the original record inspectable.

**Treat a variant as a deliberate comparison.** Record the skill it shares with the original, what stays fixed, what changes, the shortcut it would expose and what the learner must decide unaided. Distinguish the same item on a different board, another practice instance, a change in reasoning and a later check. Reuse the [current task fingerprint](../packages/backend/src/tutor-lesson.ts) (L206–232) to recognize repeats. Fingerprint differences alone cannot establish transfer.

Keep four relationships separate. *Part of* describes the subject. *Needed to do this* connects abilities. *Useful to teach together* is an editorial suggestion. *This may be getting in the learner’s way* is a private, revisable hypothesis. Only the last one depends on a particular learner.

### Refining weak material

Keep three judgments independent for each part. **What does the source actually say? How well supported is the resulting claim? What is the learner expected to demonstrate?** Import can answer the first confidently while leaving the others open.

| Incoming material | Preserve and refine | Withhold or escalate |
|---|---|---|
| Outline or shorthand | Retain nesting, exceptions, examples, units and the parent that supplies an omitted subject. Expand unambiguous ellipses into readable prose with both references. | If two headings fit, show the competing readings against the original. Do not select one by proximity alone. |
| Worksheet, quiz or worked paper | Keep the stimulus, question numbering, subparts, shared givens, constraints, spaces for work, distractors, hints, worked steps and key distinct. Preserve a learner’s handwriting separately. | A question establishes what was asked. It does not establish a correct answer. A wrong option is never a course claim. An unresolved solution can still be displayed as an original question. |
| Diagram, chart or table | Retain the original region and accessible description. Attach labels, units, scales, legends, arrows, cell headers and captions. Align any editable reconstruction to those parts. | Unclear arrow direction, missing axis, ambiguous legend or unsupported interaction blocks the dependent task. Keep the original inspectable. |
| Study, argument or passage | Preserve who said what, population, method, comparison, result, limitations and the exact passage where supplied. Keep observations separate from interpretations. | A study name alone cannot support invented methods or findings. Leave judgment about unseen evidence open. Permit defensible alternative readings. |
| Contradictory or incomplete sources | Preserve both claims with conditions and dates. Distinguish correction, genuinely different contexts and unresolved disagreement. Keep unaffected content available. | A teacher can choose which account to assign and provide a correction with its own rationale. Neither popularity nor approval turns a disputed assertion into a general fact. |

For every addition distinguish **quoted source**, **faithful synthesis**, **teacher addition**, **illustrative example** and **outside explanation**. Keep the origin, support and review decision separately. A generated analogy may help immediately. A new factual premise needs its own support before it becomes course evidence. A mandatory requirement needs a source or explicit teacher decision that establishes the demand. If the material is too thin, give a narrower result and say what is missing. Preserve the existing review and funding choices.

### When a resource is ready

Evaluate each use separately. A resource can be available to read while its answer key is unresolved. A worked solution can be excellent for teaching and unsuitable for an independent attempt.

| Intended use | What must be established |
|---|---|
| Read and cite | A permitted original part can be located with enough context to interpret it. Show transcription uncertainty and disagreements. |
| Teach | The explanation is supported or clearly identified as supplemental. The resource offers a meaningful example or demonstration and a step a learner can take. |
| Practise | The learner sees every essential given. The controls support the requested work. An independent solution check or reviewed rubric accounts for alternatives and catches answer leaks. |
| Count as independent evidence | The specific attempt actually exposed the required decision. The learner supplied it without that part being revealed. Record repeated work, changed circumstances and later use separately. |
| Publish to a class | The teacher has reviewed consequential changes, chosen requirements, inspected the student view and approved the edition and access boundaries. |

When a scan has a doubtful minus sign, keep the original visible to its owner and withhold the dependent calculation. When a concept merge is uncertain, preserve the well-supported claim with its source while deferring the identity decision. When a key conflicts with the worked steps, show the disagreement and pause automatic credit for that item. Resolve the smallest affected part.

### What reaches the learner and Tutor

- **Study.** Offer a short, readable account with its source, a worked example and a related question. Make the original accessible when permitted. Preserve links to the concept map and Recall without making either a prerequisite.
- **Topic.** Select a useful decision using prior work. Display the question and all essential givens by default. Keep the rest of the resource available on demand. A learner’s example can replace a prepared one.
- **Problem.** The original problem, its constraints and the learner’s latest work stay primary. Find the relevant resource for a missing step. A separate exercise needs agreement and a way back to that exact step.
- **Gaps.** A possible confusion in a resource is a teaching option. Only the learner’s own evidence can justify suggesting a gap. Offer a check that distinguishes two explanations and retire it when contradicted.
- **Review.** Keep what was supplied, what the learner added and what is unresolved. A drawing and its spoken description can be one opportunity. A later changed case without the decisive clue is stronger evidence. Check retention separately.

The comparison held C21 fixed. Its [brief](../packages/backend/src/tutor-live-c21-brief.ts) (L95–106) budgets 2,500 bytes for opening focus, 2,200 for guided updates and 1,900 otherwise. These are limits on that portion of context only. Supply the purpose, active task, necessary evidence and one useful distinction when relevant. Fetch a worked step or another case when needed. Keep full solutions, future task banks and assessment detail out of the default speaking context. Let the app handle visibility and exact checks. The conversation chooses when to explain, probe, move or stop.

Where possible, have the importer and teacher editor supply the same checked task data. The [graph](../packages/backend/src/tutor-graph-variants.ts#L15-L56) and [reaction](../packages/backend/src/tutor-reaction.ts#L140-L192) helpers already know how to validate or adapt some cases. Keep that domain knowledge. Reduce the need to recover mathematics or chemistry by parsing the wording of an English question at launch. A translated question should still point to the same quantities and controls.

### Teacher publication

A teacher should review a **draft unit** in ordinary course language. Show a student preview, the proposed evidence of success and a short list of consequential decisions. Let the teacher change the scope or method conversationally, inspect affected examples and confirm publication. Keep private personal study usable without classroom setup.

| Event | Expected behavior |
|---|---|
| A teacher uploads a worksheet with a key | Separate the class copy from the key before sharing. A source containing both stays private unless a safe student copy is prepared. Apply the same boundary to file downloads, search, chat, source links, Recall, Tutor and exports. |
| The teacher assigns it to two classes | Reference one immutable edition. Each assignment can select a subset, require a method, allow different help or set a release time. Keep private student notes and practice separate. |
| The teacher corrects a number | Publish a new task version, show affected assignments and flag earlier judgments that depended on the error. Keep the original attempt and correction visible to authorized people. An invalid question supplies no negative evidence. |
| A later class must derive an identity | Version the changed requirement. Prior recall remains evidence of recall. Leave the derivation open until demonstrated. |
| A student challenges a finding | Show the authorized task, contribution, help and reason. Record a correction alongside the original. Let the teacher review shared evidence and retain responsibility for consequential judgments. |

Keep existing account ownership. Add explicit permissions for editing, publishing, enrolling, assigning and viewing submitted work. Avoid copying a teacher’s library into every learner account. A teacher should see which assigned skills were demonstrated independently, which needed support, which later improved and where evidence is missing. Use distinct learners with an opportunity as the denominator. Untouched work, private practice, raw calls and diagnostics stay outside class reporting. Make sharing explicit before submission.

For future interchange, keep identifiers and source references portable. The [W3C Web Annotation model](https://www.w3.org/TR/annotation-model/#selectors) describes references to text and image regions. [1EdTech CASE](https://www.imsglobal.org/spec/case/v1p1/) separates competencies, associations and rubrics. [QTI](https://www.imsglobal.org/spec/qti/v3p0/impl) separates shared stimuli, interactions and response processing. These are useful precedents. Implementing those standards can wait until there is an integration need.

## Order of work

1. **Start with the [finished examples](Subject-Resource-Examples.md).** I would use Forgetting and Memory Errors as the first hand-authored unit. The notes already include definitions, a study with a missing comparison and nearby competing explanations. Add an original teacher worksheet and a diagram with a meaningful ambiguity before committing to format-specific extraction. Judge whether a teacher would assign the result and a learner could use it without the author present.
2. **Add the smallest missing records alongside the current library.** Preserve existing passage IDs. Add source parts with a role, context and visibility, stable links from resources and tasks to criterion versions, and a private place for solutions. Existing objectives and tasks can be referenced in place. Keep [objective groups](../packages/backend/src/objectives-worker.ts) (L169–193) as regenerable proposals. Once reviewed, a teacher’s edits must survive regeneration. Prepare the selected topic in the background without requiring a separate setup action or waiting for the whole course.
3. **Evaluate the resource before scaling import.** Compare the hand-authored unit with today’s material while keeping voice instructions and tools fixed. Use learners or topics with genuine uncertainty. Use different, comparable problems so the first lesson does not give away the second. Capture what was available, chosen, shown, supplied as help and later done unaided. Judge the material separately from display or transition failures.
4. **Then improve import by format.** Recover document structure and task roles before extracting claims. Reuse verified evidence, link to existing skills, check proposed additions and prepare only useful cases. A change to one diagram should reopen its dependent tasks. Unaffected resources should stay available.
5. **Publish when sharing is needed.** Introduce immutable editions and assignment access before exposing a teacher-owned subject to another account. Keep earlier assignments pinned unless the teacher explicitly updates them.

**The release decision should turn on three observations.** Can a reviewer trace a consequential statement or diagram to its support and spot what was added? Can a learner start the actual problem without asking to see essential material? After help, can the learner make a new decision independently and explain it again later? Track missing opportunities separately. Keep the existing import time, retry and cost measurements alongside those outcomes. A higher fact count, a longer call or more prepared questions cannot settle them.
