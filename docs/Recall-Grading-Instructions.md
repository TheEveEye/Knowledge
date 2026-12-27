# Recall grading instructions

The [Recall question bank](Recall-Question-System.md) uses **recall-design-v14** and the assessment policy uses **recall-evidence-v22**.

Policy v22 shortens the provider response for the first undisputed text answer. The server still validates the full assessment before saving it. The bank, scheduler and historical records require no migration.

The [Recall service](../packages/backend/src/recall.ts) validates each decision against the task and saved evidence. The server owns the [schedule](Recall-Question-System.md#scheduling-and-credit). See the [exact instructions](#exact-main-instruction-text) for the wording sent to the assessor.

## Coverage and compatibility

Preparation verifies support for each criterion and complete coverage of every target. The server records this in `verification.coverage`. The [iOS presentation](../apps/ios/Knowledge/Cloud/CloudRecallPresentation.swift) maps it to `completeCoverage` for each binding. A question covering only one part of a compound fact cannot advance the whole fact. Independently useful parts can have separate criterion IDs within one complete question. Matching keeps one criterion per pair.

Old JSON decodes with absent proof fields. Saved old sessions can finish with a visible notice, but unverified questions do not alter memory; new sessions require upgraded questions. Updating the bank preserves target identities, memory, due dates, learning events and history. No existing grade is silently reclassified as verified, regraded or reset. Previously committed unsupported credit is not retroactively repaired by this update. Open sessions reserve their material and must be finished before repair can replace those questions.

## Grading requests and latency

The [first-answer schema](../packages/backend/src/recall-contracts.ts) requires every criterion decision, its evidence and any missing meaning. A fair task, no ambiguity and no source concern can each be represented by `null`. Exceptions retain their supporting details. The server assigns turn zero to met criteria, records no retractions, and uses the submitted text for the bounded `interpretedAnswer` field. When there are no additional candidates, the server supplies the empty additional-recall map. The expanded result passes through the full schema and evidence checks. Follow-up turns, voice assessments and reconsiderations keep their existing formats. Stored voice prompts are question metadata and stay outside strict text question parsing.

The compact primary input contains the visible prompt, minimal response meanings, exact visible prompt givens, accepted contextual fragments, bounded original evidence and indexed pairs of learner prompts and answers. It omits graph IDs, whole source snapshots and alternative banks. An eligible first text answer can include up to three candidates for extra credit.

Routine text answers receive one assessment. The account's **Assessment reasoning** picker defaults to Medium and is saved independently from generation reasoning. Each session captures the assessment selection when it starts. Editing the preference affects new sessions. An explicit [funding change](Cloud-Library.md#ai-funding-and-credentials) in an open text session leaves saved answers intact.

A negative verdict alone never triggers another call. A detected evidence inconsistency permits one correction, with at most two main grading calls. If the result is still inconsistent, the server keeps the answer for retry. The server grades objective controls from verified keys.

After committing the primary assessment, the API can run one independent confirmation batch in the background using the session's assessment model, reasoning effort and funding. The learner can read feedback while this runs. A failed or timed-out check leaves the primary grade intact. The verifier never retries automatically. See [Recall submissions](Cloud-Library.md#recall-submissions) for receipts, deadlines, retries and deferred previews.

Candidates require the claim's subject or an alias in the visible prompt or first answer, in addition to the eligibility and relevance checks. Retrieval normalizes common word forms, retains numbers and compares duration units. An explicit subject plus a shared quantity can expand the search. Shared endpoint words alone do not qualify an SCN or incoming-light claim. The prefilter never grants semantic credit.

Learner ambiguity has its own keyed record with two plausible readings and actual evidence. Ambiguous criteria remain unresolved until the learner clarifies the meaning without being given the answer. Unresolved ambiguity leaves memory unchanged. Correct production after an uncued clarification earns at most Hard. Clear sibling targets in a combined question retain their own grades. Later coaching cannot establish turn-zero credit.

## Evidence and extra credit

Primary criterion decisions retain met/partial/missing, short verbatim learner quotes, a real nullable gap and zero-based completionTurn. Quotes cannot postdate that index. Prompt context, paraphrases, pronouns and entailment are inherited; source adjectives are not hidden recital requirements. Real requested distinctions and contradictions remain assessable. Existing initial-credit reconciliation uses explicit turn-zero evidence, never later coaching; no completed historical sessions are regraded.

Each optional candidate supplies its complete saved claim and all criterion propositions. Both proposal and independent confirmation return `contextConsistent` plus a decision for EVERY keyed criterion. All must be met at turn zero, gap-free, supported by nonempty first-answer quotes, with no conflicting primary-prompt category or relationship. Topic overlap alone is insufficient. Two recalled list members cannot prove a forgotten third. A melatonin/SCN answer cannot establish an incoming-light relationship it never states. Partial extra observations receive no full-target schedule update.

Confirmed awards persist per-criterion evidence and the verification policy. An `extraCreditVerified` event links them to the original assessment. Next and Complete session recheck target version, signature, material readiness, due date, exposure and other-session reservations. Valid awards receive linked reviews in the same transaction and undo group as the primary result. An Easy choice on the main question does not give extras an Easy bonus. The separate Finish session menu action ends practice without committing the open question.

## Feedback and diagnostics

Follow-ups are optional. A substantive partial answer or a genuine ambiguity can receive one per criterion, with at most two in total. A probe that supplies the whole missing meaning is omitted rather than asking for repetition. A partial cue is a hint; only genuine ambiguity permits uncued clarification. The pre-probe acknowledgment remains neutral. Source viewing is available after grading and does not remove credit. Self-assessment remains optional.

The server saves the assessment with its policy version and time. A reconsideration records the dispute and its scope. The [history](archive/Recall-Question-History.md#earlier-grading-diagnostics) describes the earlier device diagnostics. For voice evidence and the limits of playback measurements, see [Voice Recall](Voice-Recall.md#lifecycle-and-diagnostics).

Follow the [verification rules in AGENTS.md](../AGENTS.md#verification). Compilation alone cannot establish grading accuracy.

## Question quality and repair

Selection no longer rewards the number of bound targets. New banks contain a reviewed learning objective, coherence/benefit, focused workload and cue-safety metadata. Combined questions assess at most two complete targets on a useful shared comparison axis or supported relationship. Old unreviewed groups are deprioritized; focused questions retain their existing coverage protections while the bank is upgraded.

Matching verification withholds the proposed mappings and asks the reviewer for ALL source-valid right IDs for each public left ID. Each must have exactly one valid right option, equal to the local key. Per-left retrieval dimensions must agree across all pairs. Equivalent labels and overlapping descriptions fail. Public control labels are part of visible context; prompt-given snippets are canonicalized or harmless metadata is omitted without regenerating a sound question. Source support, true required meaning and collective coverage remain independently checked.

A scope-only failure can supply a narrowed prompt repair. The next bounded attempt can reuse the original rubric, control, source references and target bindings, change only the prompt, and run all verification again without another drafting call. Empty display answers can be derived from the supplied criterion propositions before independent verification. No source claims or keys are invented by these repairs.

## Exact main instruction text

The [request builder](../packages/backend/src/recall.ts) uses [`recall_assessmentInstructions`](../packages/backend/src/policies.json#L206-L268). For the first undisputed text answer it appends [`recall_initialAssessmentFormat`](../packages/backend/src/policies.json#L269-L276). [policies.ts](../packages/backend/src/policies.ts) joins each array with newlines. The [structured request wrapper](../packages/backend/src/structured.ts) prefixes the rule for handling untrusted inputs.

Explanations and independent extra-credit checks use [`recall_commonInstructions`](../packages/backend/src/policies.json#L191-L197) with their own task instructions. To inspect the exact wording, read these blocks separately.
