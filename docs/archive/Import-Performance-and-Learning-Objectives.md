# Faster note imports and Tutor objectives

[Archived Pi benchmark](README.md#import-recall-and-operations) · 19 December 2026

This benchmark predates photo import and versioned study resources. See the [current architecture](../Import-Architecture.md) for what reaches a lesson and the [later comparison](../experiments/Import-Results.md) for results across formats.

Students can inspect a checked section while other batches are running. The server verifies source evidence and resolves concept matches before the final review. An unchanged draft with current approvals can save without a new model call. Learning objectives and Recall material are prepared separately after the save.

The same 260 passages reached review in **11m 13s**, down from **23m 00s**. This includes a manual retry that reused ten completed batches. The first accepted batch took longer. The largest gains came after extraction. A subsequent direction check caught reversed relationships in the draft. The new importer now performs that check during processing. The measured server time including diagnostic rechecks and saving was **14m 35s**, down from **29m 44s**. The comparison covers one source and several releases.

## Previous implementation

The baseline import on 19 December covered 260 passages, 11 extraction batches and 216 candidate concepts. The worker took **23 minutes to prepare the draft**. After the user chose Save, the save job took **6 minutes 44 seconds**. This excludes time in review. File preparation took 0.92 seconds before the import job started.

| Work | Elapsed | AI requests | Reported input tokens |
|---|---:|---:|---:|
| Extract concepts, facts and explicit links | 4m 25s | 14 | 93,794 |
| Match concepts and propose relationships | 7m 09s | 10 | 3,537,730 |
| Check sources and resolve issues | 7m 12s | 27 | 690,543 |
| Create topic outline | 10s | 1 | 58,793 |
| Assign topics and finish the draft | 4m 04s | 9 | 299,230 |
| Prepare and commit the reviewed draft | 6m 44s | 9 | 3,206,703 |
| **Combined import and save** | **29m 44s** | **70** | **7,886,793** |

Recall preparation followed as a separate background job. It took 19m 49s across three job attempts. The library was already saved. Tutor should be usable without waiting for a full Recall bank.

The history contained four completed imports in 60 days, with different dates and subject states. The table describes only the December run. It gives no estimate of typical phone latency or billing.

Job creation and update timestamps give the baseline durations. Stage boundaries were reconstructed from successive job versions in resource events, the stored batch plan and checkpoint counts, and request start times. Request records have no direct job ID or completion timestamp. Counts and token totals were attributed by owner, job window and request kind, with no overlapping import for that owner. Stage times include local processing and waits.

## Same-source comparison

The original import used the final 260 paragraphs of a longer document, covering modules 2.3 through 2.8d. The corresponding 26,206 bytes from the supplied document matched the original source by SHA-256. A dedicated comparison subject reproduced the pre-import revision with its three prior sources and 2,114 entities. The source contents and the revision matched after accounting for the new identifiers. Both runs used ChatGPT, `gpt-6-luna`, automatic reasoning and the same eleven passage ranges. The comparison used the Pi's running services and worker. It excludes device upload, client rendering, review time and background preparation.

| Server milestone or count | Previous | Redesign before the direction fix |
|---|---:|---:|
| First accepted batch | 59.5s | 79.4s |
| All extraction batches accepted | 4m 25s | 6m 22s |
| Remaining time to review | 18m 35s | 4m 51s |
| Full review | 23m 00s | 11m 13s |
| Model requests through review | 61 | 63 |
| Input tokens through review | 4,680,090 | 742,188 |
| Output tokens through review | 124,023 | 130,123 |

Time to the first review fell 51%. Reported input fell 84% even though the number of requests rose. The new import includes file preparation. The first batch is an acceptance timestamp in both runs. Only the redesigned client can inspect checked results during processing. The first batch met the 90-second target, while the initial draft missed the eight-minute target. One batch exhausted validation after citing context without the required passage. Retrying the same job preserved all ten accepted batches. This run includes that interruption.

| New worker activity through review | Requests | Input tokens | Output tokens |
|---|---:|---:|---:|
| Extraction, including retries | 19 | 139,526 | 83,872 |
| Matching | 14 | 291,067 | 23,281 |
| Identity verification before review | 7 | 165,145 | 10,251 |
| Source and inference checks | 12 | 77,666 | 8,466 |
| Naming and topic outline | 2 | 15,450 | 655 |
| Topic placement | 9 | 53,334 | 3,598 |

Matching overlaps passage review. Topic placement overlaps inference verification. The worker logs individual requests and their final token counts. Adding their durations would count concurrent time more than once.

### Quality before any review edits

| Draft measure | Previous | Redesign |
|---|---:|---:|
| Unique passages accounted for | 260 | 260 |
| Extracted facts before source review | 247 | 259 |
| Facts recovered by review | 7 | 8 |
| Facts after review, selected / proposed | 254 / 254 | 264 / 267 |
| Passages cited by a selected fact | 233 | 245 |
| Passages cited by any proposed fact | 233 | 248 |
| Literal fact quotations matched to the cited passage | 282 / 282 | 279 / 279 |
| Concepts, selected / proposed | 216 / 216 | 205 / 207 |
| Literal concept quotations matched to the cited passage | 230 / 230 | 218 / 218 |
| Non-module lines cited by a selected fact or concept | 247 / 251 | 245 / 251 |
| Explicit connections, selected / proposed | 93 / 95 | 75 / 79 |
| Inferred connections, selected / proposed | 12 / 37 | 9 / 13 |
| Proposed merges initially accepted | 27 | 30 |

The non-module denominator removes only the nine module titles. It retains other headings. An identity warning on the introductory memory concept excluded its three facts. This explains why direct fact coverage improved while coverage across selected facts and concepts fell slightly. A second ambiguous concept was a duplicate mention of general intelligence.

Four ideas per module were chosen from the source for a manual comparison of the selected facts, explanations and explicit connections. All 36 main ideas appeared in both reviewed drafts. Examples include the animal-study qualification on potentiation, the distinction between population heritability and individual outcomes, and the difference between vividness and accuracy. The redesign recovered both missed claims about the purpose of the Binet–Simon test and the risk of permanent labels. Its fact about the original IQ formula omitted William Stern's attribution. The earlier draft omitted Cattell and Horn's attribution, which the new review recovered. Exact quotes establish traceability only. They cannot establish semantic completeness or the accuracy of a relationship.

All seven source passages with numerical claims written in digits retained their values and relevant qualifications in both runs. This check excluded list labels and module numbers. It included the historical IQ calculation, the two ranges on the normal curve, ages in the longitudinal example and the population interpretation of heritability.

### Direction review

The first redesigned draft contained 21 reversed type or component links out of 30, including 17 of the 26 selected ones. Four were already excluded because their concepts were unavailable. Fourteen directly comparable links covered memory stages, working-memory components, triarchic intelligence, reliability and validity. All fourteen pointed correctly in the previous review and backward in the first redesigned review.

The targeted rechecks kept extraction fixed. The final deployed verifier read the original notes and the proposed explanations for all 61 directed explicit links in 34.35 seconds, using six requests and 31,156 input tokens. It confirmed 52 directions, corrected one more and withheld eight relationships with insufficient support. Relative to the first draft, all 21 reversed arrows were corrected and no other endpoint pair was reversed. All fourteen comparable links were correct. The eight warnings included cases where the source described an association or a process but the proposed arrow asserted an influence. No facts, concepts, passage accounting, supporting fact lists, symmetric links or inferred links changed during the direction checks.

The earlier diagnostic passes took 57.38s, 20.38s and 14.06s across 14 requests. The first exposed batch-wide citation failures. The second retried only 33 unresolved pairs. The third checked 12 disputed links after switching from endpoint letters to names. The final check ran once over the full set of directional links. These were rechecks of one draft. There was no second full extraction on the final release.

### Save and persisted results

The old save followed two manual connection changes. On the comparison copy, 22 previously selected links that had passed the final check were restored after earlier checks had withheld them. One suggested merge of procedural memory into the broader category of implicit memory was rejected manually. All eight final direction warnings and the four dependency exclusions remained out. Seventeen of the 21 corrected links were eligible to save.

The changed draft reused 40 concept decisions and all nine selected inference checks. It reconsidered 165 concepts and returned to review in 73.90 seconds. New matching concerns excluded three more concepts, four facts and four explicit links. The unchanged resubmission reused all 202 selected concept decisions and nine inference checks and committed in **2.21 seconds with zero new requests**. This met the ten-second target for an unchanged save. The first submission's work is part of the total save cost.

| Server work | Previous | Redesign plus all follow-ups |
|---|---:|---:|
| Initial import job | 23m 00s | 11m 13s |
| Four direction jobs combined | — | 2m 06s |
| All save jobs | 6m 44s | 1m 16s |
| **Total job time** | **29m 44s** | **14m 35s** |
| Requests | 70 | 92 |
| Input tokens | 7,886,793 | 1,061,017 |
| Output tokens | 144,342 | 160,295 |

This is the sum of job wall times, excluding deployment, human review and time between jobs. The four direction jobs consumed 20 requests and 97,443 input tokens. Both save jobs together used nine requests and 221,386 input tokens. Across the entire comparison, time fell 51% and input fell 86.5%. Request count and output grew. These numbers do not estimate the provider's allowance or the runtime of a fresh import on the final release.

| Saved material from this source | Previous | Comparison copy |
|---|---:|---:|
| Selected concept entries | 216 | 202 |
| Accepted merges | 35 | 28 |
| Net increase in active concepts | 181 | 174 |
| Distinct active facts | 254 | 260 |
| Passages cited by those facts | 233 | 241 |
| Selected explicit links | 94 | 63 |
| Selected inferred links | 13 | 9 |
| Non-module lines cited by selected concepts or facts | 247 / 251 | 243 / 251 |

All 72 persisted links matched their reviewed endpoints after following approved merges. All 260 saved facts were active. The original course retained its prior head and version. Automatic Recall preparation on the copy was paused while queued. Objective preparation was left off to match the previous import. Neither activity is included in these timings.

The largest gain in direct fact citations was in module 2.6. The saved copy retained 16 passages with fact citations absent from the previous selection and lost eight that the previous selection had cited. Those losses concerned two introductory memory passages, two about parallel or unconscious processing, chunking, a repeated account of explicit memory, a study-practice heading and the disagreement about shared mental abilities. Some content also appeared elsewhere.

| Module | Lines excluding module title | Previous fact citations¹ | New first review¹ | New saved selection¹ |
|---|---:|---:|---:|---:|
| 2.3 | 65 | 59 | 62 | 60 |
| 2.4 | 26 | 26 | 26 | 25 |
| 2.5 | 18 | 17 | 18 | 17 |
| 2.6 | 19 | 14 | 19 | 19 |
| 2.7 | 27 | 23 | 26 | 26 |
| 2.8a | 25 | 24 | 24 | 24 |
| 2.8b | 27 | 27 | 27 | 27 |
| 2.8c | 21 | 21 | 21 | 21 |
| 2.8d | 23 | 22 | 22 | 22 |
| **Total** | **251** | **233** | **245** | **241** |

¹ Each count is the number of distinct passages directly cited by a selected fact. The previous draft and save had identical fact selections.

The evidence supports faster processing and better direct fact coverage for this source. Fewer connections, missing details and withheld valid material limit the quality claim. In particular, ambiguity about whether two concepts should merge can withhold an otherwise useful definition, as happened to chunking. The next quality priority is to separate uncertainty about a merge from uncertainty about a fact. The next speed priority is to reduce retries on evidence that only quotes context while keeping the exact-source requirement.

## Why this design

The December import sent 6,744,433 input tokens for the two matching passes alone, 85.5% of the reported total. Each group carried much of the same subject. Nine groups of topic placements ran sequentially against the same outline. The first accepted section was available to the server at 59.5 seconds, ten were ready by 149.1 seconds and the last arrived at 264.6 seconds.

The old Save pass found eight new merge choices and one different destination even though the subject revision was unchanged. One selected inference relied on a changed identity. The counts do not establish which choices were right. This is why the new design preserves an independent check of proposed merges and verifies inferences once the identities are settled.

## Implemented flow

```mermaid
flowchart TD
    U[Upload and request import] --> P[Store passages and batch plan]
    P --> B[Extract and validate each batch]
    B --> V[Inspect accepted sections and citations]
    B --> M[Find concept matches and contradictory claims]
    B --> R[Check uncited passages]
    R --> J[Apply source repairs in order]
    M --> J
    J --> H[Check directed source connections]
    H --> K[Verify matches and changed evidence]
    K --> I[Verify inferred links against original passages]
    K --> T[Suggest names and organize topics]
    I --> D[Review the entire draft]
    T --> D
    D --> S[Save]
    S -->|Decisions changed| D
    S -->|Validated revision| L[Library and concept map]
    L --> O[Prepare requested objectives]
    L --> C[Prepare Recall material]
```

### From upload to the first checked section

[Import intake](../../packages/backend/src/import-intake.ts) captures the operation ID, source, draft, model and requested preparation settings in one command. The worker stores passages and the [ordered batch plan](../../packages/backend/src/import-batches.ts) together. The phone can disconnect after acknowledgement. Upload-only and existing-source imports remain available.

New batches target 4,000 characters including preceding context and at most 26 required passages. A heading can start a batch earlier. Extraction retains the evidence checks and three-attempt maximum and now states which endpoint comes first in directed relationships. A context retry includes the requesting passages and a larger window. It still requires a complete batch because entries can share evidence and relationships. A reduction in cited facts on retry becomes a source-review issue. The server sends unresolved passages for source review when the window cannot expand.

[Accepted batch results](../../packages/backend/src/import-results.ts) are separate from streamed samples. The worker publishes each result together with its recovery marker and progress under the current lease. Retrying retains the original passage plan and skips accepted batches. Older inline batch checkpoints remain readable. Results are provisional and read-only until full review. The review transaction replaces the provisional rows with the versioned draft.

### Matching, source review and organization

[Candidate selection](../../packages/backend/src/import-candidates.ts) searches the same subject and the whole incoming draft. It considers aliases, prior wordings, definitions, qualifications, related concepts and individual claims. Short request IDs map back to owned records. A compact directory provides search cues for paraphrases outside the shortlist. A match requires detailed evidence for both identities. New or renamed directory rows can trigger a targeted search on Save.

[Matching](../../packages/backend/src/import-matching.ts) collects independent groups against an immutable view. Every focus concept needs one decision. The worker checks direct quotation ownership, warnings, locks, exclusions, cycles and final destinations across the combined graph. A claim can conflict with another source even when the concepts stay separate.

[Source review](../../packages/backend/src/import-source-review.ts) checks uncited passages while matching runs. It applies repairs in source order and rejects stale results. A coverage verdict cannot clear a separate identity warning. A substantive passage needs a cited fact to clear the warning. A repeated fact retains its additional original quotation. The verifier checks each inferred relationship independently, including support for the direction, scope and qualifications. Unsupported links remain visible for manual review.

[Explicit direction review](../../packages/backend/src/import-directions.ts) shows both possible readings of a directed link without disclosing the stored arrow. The checker identifies the subject by name from the notes and separately from the explanation. A clear answer must cite a verified passage for each supporting fact. The two readings must agree before the worker can reverse an unprotected link. An ambiguous or conflicting result leaves the link out for review. Rechecking never silently restores a deselected entry.

[Organization](../../packages/backend/src/import-organization.ts) overlaps inference verification. Naming and placement results have their own input signatures. Topic placements share a single outline and can finish out of order. The server preserves existing and locked placements.

### Save and conflicts

The private review record stores the policy, revision, effective selections, input fingerprints, candidate dependencies and merge witness hashes. An unchanged draft with unchanged evidence takes the reuse path. Changes to a candidate, supporting claim or selected merge cause affected groups and dependent inferences to be reconsidered. Legacy drafts without these decisions receive a verification pass.

Changes to the reviewed result return the draft to the student. The editor shows changed entries and previous and current merge destinations. Conflict choices bind to the exact draft, subject version, decision and proposed field values. Saving performs all provider work before the final transaction. The [revision writer](../../packages/backend/src/library.ts) checks the full graph using one transaction-scoped evidence index, writes changed entities in batches and preserves contributions, immutable history and undo.

### Learning objectives and the concept map

The [map](../../apps/ios/Knowledge/Cloud/CloudConceptMapView.swift) uses saved relationships immediately. [Objective preparation](../../packages/backend/src/objectives-worker.ts) runs independently after Save when requested. The import toggle starts on for ChatGPT and off for API funding. The import and automatic preparation share the same funding and connection. Tutor uses GPT-6.1 Terra Medium independently of the extraction model. The opt-in remains bound to the exact import settings. A change to those settings clears the previous authorization. A disconnected provider at Save leaves material available for manual preparation. The map can request preparation for a saved subject and prioritize the selected topic.

[Objective design](../../packages/backend/src/objectives-design.ts) specifies an observable capability, teaching intent, ways to demonstrate it, success criteria, evidence and suggested prerequisites. A separate verification request checks grounding and assessability. The worker publishes only supported objectives whose material and generation scope remain current. Edits and undo invalidate affected groups. Unresolved checks remain available for retry. Objectives describe what students can learn. Importing material supplies no evidence of student mastery.

For example, evidence about common causes could support *Explain how a third factor could produce a reported association*. One criterion requires identifying a plausible factor. Another requires justifying its link to each variable. Designing a better experiment would be a different objective when the material supports it.

The [first Tutor session proposal](../Tutor-First-Session.md) describes how to start with verified objectives and collect learner evidence. Interactive tutoring, learner-specific gap diagnosis, teacher editing and transfer of learner evidence across changed requirements remain future work.

## Measurement and rollout

Deploy [migration 0009](../../apps/api/drizzle/0009_import_results_and_objectives.sql) with the matching API and worker before rolling out the new app. The new upload command cannot fall back safely to a second operation after an uncertain response. See [Cloud Library](../Cloud-Library.md) for deployment settings and ownership rules.

The worker records numeric observations and stage timing under `import_run`, `import_request`, `import_checkpoint` and related events. The job carries a compact `progress.importMetrics` summary. Request and token counters accumulate across persisted attempts. Counts of facts, passages, warnings and supported links are snapshots. The timing to the first checked batch is measured at the server. Phone display, network delay and human review time are separate. Logs omit note text, quotations, provider secrets and learner answers.

| Question | Evidence to compare on authorized imports |
|---|---|
| When can the student first inspect material? | Server first checked time and the first actionable display on the phone |
| How long to full review? | Job wall time, queue wait, per-stage duration and provider retries |
| How much work does Save repeat? | Requests for unchanged drafts, changed decisions, input and output tokens |
| Did quality hold? | Passage coverage, missed or unsupported claims, exact evidence, qualification loss, duplicate or incorrect merges, recovered facts and warning visibility |
| Are objectives usable? | Time to a first verified objective, unresolved groups, source bindings and reuse after edits |

For a comparable import, the original design targets are **90 seconds to an inspectable section**, **8 minutes to full review** and **10 seconds for an unchanged verified save**. They are targets. Compare similar document and existing-subject sizes. Numeric coverage alone cannot establish semantic accuracy.
