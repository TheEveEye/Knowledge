# What an imported subject should become

[Experience goals](Tutor-Experience.md) · [Worked examples](Subject-Resource-Examples.md) · [Current import process](Import-Architecture.md)

This proposal describes how learners and teachers could use the same material for study, practice and assignments. See [teaching resources](Tutor-Educational-Resources.md) for what Tutor uses today.

A student opening a topic should find an explanation they can study, the relevant source in context and a problem they can work on. A teacher should be able to say *“I need them to justify the method, and any correct diagram is fine”* and see exactly what that changes. Tutor should be able to teach the missing idea and give the learner a different opportunity to use it. These are three views of the same subject.

The most consequential change is to **give a skill an identity independent of its examples**. The answer to one worksheet problem is four water molecules and one leftover hydrogen molecule. Those numbers belong to that problem. The reusable skill is accounting for every atom in a final diagram. If the teacher specifically wants that worked example reproduced, make this a requirement of that assignment.

Start with [the proposed subject structure](#the-proposed-subject), [a worked example turned into a worksheet](Subject-Resource-Examples.md#2-a-worked-example-becomes-a-worksheet-and-a-way-to-teach-it) or [a real gap in the psychology notes](Subject-Resource-Examples.md#5-a-short-study-note-leaves-out-the-comparison).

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

**Treat a variant as a deliberate comparison.** Record the skill it shares with the original, what stays fixed, what changes, the shortcut it would expose and what the learner must decide unaided. Distinguish the same item on a different board, another practice instance, a change in reasoning and a later check. Use the [task fingerprint](../packages/backend/src/tutor-lesson.ts) to recognize repeats. To check transfer, look for a fresh decision the learner can justify.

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

Give Tutor the purpose, active task, necessary evidence and one useful distinction when relevant. Keep full solutions, future task banks and assessment details out of the default speaking context. Let the app handle visibility and exact checks.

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

## Release criteria

**The release decision should turn on three observations.** Can a reviewer trace a consequential statement or diagram to its support and spot what was added? Can a learner start the actual problem without asking to see essential material? After help, can the learner make a new decision independently and explain it again later? Track missing opportunities separately. Keep the existing import time, retry and cost measurements alongside those outcomes. A higher fact count, a longer call or more prepared questions cannot settle them.
