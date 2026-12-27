# Recall question design and evidence policy

Recall schedules a fact or relationship. A question is one way to ask for that knowledge. A single answer can cover two targets, and each keeps its own evidence, review history and due date.

The server prepares [question banks](../packages/backend/src/recall-design.ts) with `recall-design-v14` and applies [assessment policy](Recall-Grading-Instructions.md) `recall-evidence-v22`. [Voice Recall](Voice-Recall.md) shares the schedule and has its own first-pass assessment. Tutor and [independent Practice](Independent-Practice.md) keep separate evidence.

## Sessions and upgrades

Open **Recall → Recall options → Question preparation**. Use **Prepare Recall** for the first bank, **Prepare remaining material** for gaps or **Update question bank** for an older design. For an individual item, open **Questions and sources** and choose **Regenerate**.

Open sessions reserve their remaining targets. Finish the relevant session before trying to replace a reserved question. Preparation preserves memory and due dates for unchanged targets. It leaves past grades and saved session snapshots intact. Updating a bank requires no Recall reset.

## Generation

The [Recall service](../packages/backend/src/recall.ts) prepares banks on the worker using the job’s selected model and reasoning effort.

1. **Plan from saved evidence.** Group up to six targets per concept batch and process up to sixteen batches concurrently. Supply the original claims, evidence and bounded context from related concepts, topics and passages. A plan distinguishes material for practice, context, a duplicate and a source issue. Exact duplicates can share a practice target while retaining separate histories.
2. **Cover one whole target.** Draft a focused question that identifies its subject and asks for the essential meaning. A relationship requires the relationship itself. Split independently requested parts into separate criteria. Keep optional precision and information supplied by the question out of the score.
3. **Check the question independently.** Compare the visible task and private rubric with the source. Check support for each criterion and coverage of the entire target. A matching question must have one defensible answer per pair even when the verifier cannot see the proposed mapping. See [quality checks and repairs](Recall-Grading-Instructions.md#question-quality-and-repair).
4. **Save progress before adding variety.** Allow up to three drafting attempts for missing coverage. Checkpoint accepted questions before trying one optional enrichment, such as a different control or a useful comparison of two targets. An unsuccessful enrichment leaves verified questions available. Cancellation, changed material or lost funding can still stop the job.

## Answer formats

The [input contracts](../packages/backend/src/recall-contracts.ts) define six formats. The server checks structured answers against the verified key. A model assesses free text against the saved criteria.

| Format | Required evidence or control |
| --- | --- |
| Text | The requested meaning in context, with evidence for each criterion |
| Number | One scalar with units and a nonnegative tolerance |
| Multiple choice | One supported answer among three to five distinct options |
| Slider | A bounded scale with units, step and tolerance |
| Ordering | Three to six items with a unique supported sequence |
| Matching | Two to five one-to-one pairs with a separate criterion for each |

## Scheduling and credit

A standard session starts with up to eight eligible targets, including at most three new ones. Selection respects the chosen scope, due dates, a ten-minute exposure cooldown and reservations in other sessions. A combined question needs all its targets available. Otherwise the focused question can stand alone.

The server projects the answer onto each target’s criteria before applying FSRS. Correct independent production defaults to **Good**. The learner can report **Hard** or **Easy**. Recognition through choice, slider, ordering or matching earns at most **Hard** and contributes at most half the readiness estimate. A later hint or explanation cannot turn an earlier answer into independent recall.

Skipping or viewing a source before grading finishes leaves memory unchanged. The same applies to an uncertain assessment, a source concern or an unresolved dispute or ambiguity. A first unassisted text answer can earn [independently confirmed extra credit](Recall-Grading-Instructions.md#evidence-and-extra-credit).

Advancing commits the participating reviews together and skips targets already covered. Undo checks for intervening changes and restores the group together.

## Verification

Follow the [verification rules in AGENTS.md](../AGENTS.md#verification). To inspect a preparation failure, check the job and the material’s `bank.diagnostics` for the latest decisions. For uncertain submissions, see [answer receipts and recovery](Cloud-Library.md#recall-submissions). Compilation cannot establish question or grading quality.

The [version history](archive/Recall-Question-History.md) preserves earlier policies, examples, validation results and device-specific procedures.
