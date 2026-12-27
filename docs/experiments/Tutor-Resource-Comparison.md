# Tutor teaching resource comparison

The inventory below describes material prepared before the 26 December 2026 integration. The controlled comparison and live pilot describe how to evaluate the change. See [current preparation and selection](../Tutor-Educational-Resources.md) and follow the [project verification rules](../../AGENTS.md#verification) for any new work.

## Later preparation experiments

Two local branches explore variations on the [current preparation process](../Tutor-Educational-Resources.md#how-preparation-and-selection-work). The historical inventory below predates both.

- `experiment/resource-generation-p10` reserves approved practice for after the opening on the grouped path. It requests an explanation for every skill, even when practice is omitted for simple recognition, insufficient support, safety or coverage in another case. Each sentence contrasting two ideas must be accurate on its own. The verifier checks the givens, solves the case and identifies what changed from the opening or worked example. An application can require judgment, with deeper evaluation reserved for an optional challenge.
- `experiment/practice-authoring` asks the author to keep other details steady where possible and vary one fact that changes the conclusion or method. When the result stays the same, the reviewer checks that reaching it requires fresh reasoning. The separate optional [suggestion to Live](../Tutor-Educational-Resources.md#varying-practice-in-guided-topic-lessons) applies during teaching.

## What the archive shows

The [import experiments](Import-Results.md#development) improved document recognition, preserved citations, kept reliable claims usable beside doubtful ones and introduced replaceable exercises. The original [evaluation protocol](Import-Evaluation-Protocol.md) scores meaningful educational use separately from reading. These are historical scores, frozen before this change.

The [development table](Import-Results.md#development) gives the four rounds’ readings, educational use, request counts, tokens and active time. The original importer admitted only the two PDFs. Active times sum jobs that may overlap. The original [blind evaluation](Import-Final-Evaluation.md) reported 74/75 usable distinctions and some independent practice on 17/28 sampled decisions in Generated, compared with 28/28 in Handcrafted. The earlier evaluation remains sealed for development.

### New inventory of archived material

The compact teaching notes exist in all four archived versions. Count a note once if either its application or its evaluation field contains a question. “Later” means any criterion after the first. The collections differ in size and source coverage. These counts measure which resources were stored. Educational quality requires a separate paired review.

| Archive | Goals | Criteria | Compact notes | Notes with a follow-up | Of those, tagged to a later criterion |
|---|---:|---:|---:|---:|---:|
| Original importer | 143 | 176 | 141 | 56 | 1 |
| Round 1 | 213 | 253 | 211 | 50 | 3 |
| Round 2 | 103 | 131 | 99 | 40 | 3 |
| Round 3 | 131 | 177 | 128 | 37 | 0 |

### Third round by subject

Combine the five retained first-pass units with the four selected reruns in the [development review](Import-Development-Review.md). Exclude later gap filling. Join each resource to its subject, objective ID and version, and its compact note by exact proof. All 131 resources matched one goal each. Count application and evaluation tasks once per distinct criterion. An opening, a worked example and a solution do not qualify.

| Subject | Goals | Criteria | Goals with several criteria | Compact notes | Opening tasks | Follow-up tasks | Criteria with a follow-up | Later criteria with a follow-up |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Psychology | 48 | 57 | 8 | 46 | 34 | 8 | 8 | 0/9 |
| Calculus | 63 | 89 | 23 | 62 | 56 | 20 | 18 | 0/26 |
| Physics | 5 | 11 | 4 | 5 | 3 | 3 | 3 | 0/6 |
| Chemistry | 15 | 20 | 4 | 15 | 15 | 8 | 8 | 0/5 |
| **Total** | **131** | **177** | **39** | **128** | **108** | **39** | **37** | **0/46** |

All 39 follow-ups were already present verbatim in the corresponding compact note. Only two notes addressed a criterion after the first. Opening more of that particular bank cannot recover a missing case. Conversely, a new bank alone cannot help if the lesson continues to use only the opening note. These counts describe stored links. They say nothing conclusive about fairness, whether a second criterion actually needs an exercise, or the quality of improvised teaching.

| Development example | What to keep | What the next comparison should detect |
|---|---|---|
| Psychology outline and worksheet | A counterexample makes an abstract claim concrete. | Two near-identical counterexample prompts change the story. The worksheet's privacy goal had no stored task. Can a new case distinguish identifying details from a promise to protect them? |
| Calculus flowchart | The generated follow-up reverses the evidence for absolute convergence. It can expose an invalid converse. | Does the learner know when a route is inconclusive, or did the question imply the result? |
| Handwritten physics | A wheel comparison changes the radius while holding angular speed fixed. | Both stored tasks address speed. The separate acceleration relationship has no case. Check whether a change of condition makes the learner revisit their reasoning. |
| Handwritten chemistry | The gas questions give enough information for a proportional calculation. | Repeating the operation leaves the cancellation unexplained. Compare cases where different quantities stay fixed. |

The examples guide review only. The generator receives no reference answers, source-specific rules or worked evaluation anchors.

## Controlled comparison

Isolate the experimental subject tables, file store, queue and learner state. Keep the existing authorized connection and usage ledger. Never change experiment flags on a service running real lessons. Keep the two preparation arms on identical copies of the accepted inputs **before objective preparation**. Copying groups marked ready would reuse their old objectives. Save input hashes, both generated editions, settings and the results before any tuning. Reuse each generated set across its selector comparisons.

| Arm | API and worker `KNOWLEDGE_OBJECTIVE_DESIGN` | API `KNOWLEDGE_TUTOR_RESOURCES` | Comparison |
|---|---|---|---|
| A | `classic` | `classic` | Original generation and selector |
| B | `criteria` | `classic` | Joint redesign with the original compact projection |
| C | `classic` | `criteria` | Revised selection over the original compact choices |
| D | `criteria` | `criteria` | Revised selection over the new compact choices |
| C plus / D plus | Same as C / D | `study` | Incremental benefit of opening the rest of each approved edition |

Both settings unset now means D plus for Tutor 0.2.2. Set both to `classic` for fresh control work. The original archived 0.2.1 candidate used opt-in settings, where both unset meant A. Keep those conditions separate.

Set the same design in the API and worker. The API queues manual preparation and the worker queues preparation on import save. Each new job records its design. An untagged job stays on the original path through retries and cooperative yields. A lesson pins the selector at entry and carries it through guided handoffs. Existing history, protected edits and published requirements remain intact. There is no automatic reimport or backfill. The explicit activity-refresh operation remains separate.

Use the same authorized connection, GPT-6.1 Terra at medium for preparation and GPT Live 1.2 with the same Tutor 0.2.2 policy for lessons. Check the actual served model and reasoning in the worker ledger and the voice handshake model. Record discrepancies separately and exclude those runs from like-for-like attribution. The historical third round is a regression reference. Arm A is the contemporary control. The preserved 0.2.1 implementation remains available for an independent replication with its original policy.

### Score the source decision once

- Start with the same 40 development decisions, the same 11 PDF decisions and the [original twelve dimensions and penalties](Import-Evaluation-Protocol.md). Keep reconstruction fixed. Reconcile every lost decision even if totals improve. The five formerly reserved photographs are regression material only.
- Compare four learner situations per eligible decision where possible. Use a correct answer with a bad reason, a partial explanation, an already complete example and a request for help. Keep givens, prior assistance and learner evidence identical across selectors. Match by decision when a goal splits or merges. Accept a justified choice of silence or explanation.
- Before generation, have a reviewer mark supported decisions, minimum evidence and where meaningful independent application is possible. Count missing decisions as misses. Review accuracy, alternatives and limitations independently of the model's verdict. Deduct for invented content, answer clues, duplication, unnecessary fragmentation and unsupported requirements.
- After freezing the candidate, screen the reserved whole units of older schoolwork. Have a separate reviewer judge anonymized materials in randomized order against the originals. Hide provenance of authorship, version labels and model metadata while retaining the educational citations. Save the verdict before unblinding. Keep those units and the earlier holdout out of tuning.

| Question | Count and denominator | Evidence |
|---|---|---|
| Was a fair case prepared? | Eligible source decisions with at least one independently solvable, non-leading case / all eligible decisions | Original, checked edition, separate private solve |
| Did selection fit? | Fitting choices, including warranted abstentions / comparable learner situations | Open criterion, actual assistance, available choices, reason for omission |
| Did it reach Live? | Relevant update acknowledged before the pertinent reply / relevant updates proposed | Match the record digest and stream, board, episode and prompt version. Report late, missing and rejected receipts separately. |
| Was the decision still open? | Spoken or spontaneous opportunities leaving the inference open / eligible decisions after help | Compare exact question and displayed givens. Label verbatim, adapted, learner-originated, improvised or absent. |
| Who supplied the reasoning? | Independently justified decisions / all eligible decisions after help | Separate wrong attempts, partial answers, answers supplied by Tutor, lost opportunities and unavailable evidence. Count spontaneous work. |
| Was credit defensible? | Supported saved judgments / reviewable judgments | Keep the actual saved assessment alongside independent review. Identify false credit and needless retesting explicitly. |

Use the [diagnostic review procedure](../Tutor-Material-Diagnostics.md). A resource event lists eligible public choices. A brief's `selection.resource` records the mode, source, role, reason, edition, optional task version, content digest and whether the option fitted. The phone dispatches the changed record under the digest of the **whole record**. Match `recordID` as well as the opening focus. Acknowledgment only establishes receipt. For an adaptation, verify the deciding condition, solvability and learner contribution again.

Preparation counters in `importMetrics` apply to accepted proposals before publication and deduplication. Read them in order.

| Counter | What it measures |
|---|---|
| `criteriaWithoutDraft`, `casesDrafted` | Skills without a proposed task and total nonempty questions before text checks. Only available in the repair. |
| `casesProposed`, `casesVerified` | Bounded prompts reaching the solver and positive solver verdicts. Older runs lack a separate solver count. |
| `casesReviewed` | Cases surviving the initial review and validation. |
| `casesUnusable`, `casesRepeated`, `casesDisclosed` | Local rejections when checking the final set of tasks and visible aids. |
| `casesPromoted`, `casesPrepared` | Alternatives consumed as openings and remaining follow-ups. |
| `criteriaConsidered`, `criteriaWithPractice`, `laterCriteriaWithPractice` | Structural coverage. Several questions on one criterion still count once. |

The `case_` counts describe omissions, formatting losses and solver rejections without logging unapproved drafts. Reconcile the published editions, independently solve the tasks and check which ones fit after help. Compare requests, tokens, retries, discarded attempts, elapsed and active time, cost per usable decision when known, connection time and reply delay. Record unavailable values as unknown.

### Live pilot after review

Use fresh, unfamiliar, openly licensed material reserved separately from the learner's notes. Confirm prior familiarity through broad topic labels. Match the size of the decision, prerequisites, time budget, voice policy and settings within each pair. Neutral session names help protect the comparison.

| Order | Topic | Condition |
|---:|---|---|
| 1 | Verbal A | Control |
| 2 | Verbal B | Frozen candidate |
| 3 | Quantitative A | Frozen candidate |
| 4 | Quantitative B | Control |

After 24–48 hours, attempt one unfamiliar variation per lesson before consulting the notes. Record the decision, justification, hints and intervening study separately. If the pairs disagree, delayed results conflict, an interruption blocks comparison or prior knowledge made the task trivial, add one matched pair. Preserve every result. A missed teaching opportunity counts. Four sessions give directional evidence only.

**Decision rule.** Seek at least 30/40 original and 10/11 shared PDF decisions. Block wider rollout for a consequential unsupported claim, exposed solution or inaccurate learner credit. Require an increase in fair practice on unseen decisions and fitting next moves across formats. Prefer the smaller intervention when gains are equivalent. Look for independent, justified use after help in both live pairs, consistent delayed results and no rise in needless retesting. Report mixed evidence as mixed.

## Release and evidence boundary

On 26 December the development Pi moved from `20261226T013634Z-eb1b7da0c1a8` to `20261226T020748Z-8e184d1b8ae9`. The latter is the first integrated release. It uses D plus for new eligible Tutor 0.2.2 lessons. Knowledge 1.0 build 2 was installed on the paired iPhone. The development deployment preceded the paired educational evaluation.

- Node 24 typecheck and build passed. All 121 compiled JavaScript and JSON files matched the local build in both running containers. The API and worker were healthy and public status and readiness returned HTTP 200. The deployment backup contains a database dump and source files. No schema or dependency changes were needed.
- The signed iPhone Debug build completed with zero compiler warnings. The installed bundle ID, build number and installation location matched the device receipt. The voice policy, model, assessment and Recall modules matched the preceding server release byte for byte.
- No subjects were regenerated, no paid requests were made and no new voice session was run during integration. The measurements above are historical. The new proposal volume, rate of rejection, space for multi-passage evidence, delivery timing, costs and learning effects remain unmeasured.
