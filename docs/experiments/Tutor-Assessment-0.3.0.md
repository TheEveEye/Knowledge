# Tutor 0.3.0 assessment

26 December 2026 · Historical experiment · Kept on a separate local branch

This report describes the experimental backend. The 0.2.2 release excludes this assessor and creates no background voice grading jobs.

[Experience goals](../Tutor-Experience.md) · [Version selection](../Tutor-Instructions.md)

The figures below describe the frozen 0.3.0 comparison. A later [reliability revision](Tutor-Assessment-Generations.md#reliability-revision) corrected how the server interprets possible spoken clues. It used development lessons only.

**Decision.** Keep 0.2.2 as the default and 0.3.0 available locally for comparison. On the [11 reserved lessons](#held-out-evaluation), 0.3.0 recognized 41 of 68 supported findings, up from 25. Seven helped findings were called independent, up from one. Both readers preferred the new record in seven lessons. [Terra Medium](#comparing-assessment-models) remains the preferred assessor for its balance of quality, speed and cost.

## What changes during a lesson

A student might begin an explanation, ask for a clarification and finish the thought two turns later. A useful record identifies what the student supplied, when a clue arrived and which requirement is still open. Five replies about that one exercise still represent one opportunity to use the skill.

- **GPT Live 1.2** leads the conversation using [0.2.2's teaching instructions](../../packages/backend/src/tutor-live-teacher.ts), resources, follow-up choices and sign-off policy. The learner can continue, change direction or finish while checks run. Live receives compact evidence through the existing lesson notes. A different observation can influence what Live chooses next.
- **GPT-6.1 Terra Medium** interprets new evidence against the cited requirements. The assessor (`packages/backend/src/tutor-opportunity.ts` on `experiment/tutor-assessment-030`) sees a bounded, ordered exchange up to the contribution, the task, source excerpts and available witnesses. It can recognize progress embedded in a question or spread across turns. It distinguishes full and partial evidence from an echo, unclear speech, an unanswered invitation or a contrary claim. It can suggest an optional check for review. It cannot deliver dialogue, pick a lesson endpoint or write proficiency.
- **Knowledge** owns the [journal](../../packages/backend/src/tutor-live-history.ts), committed jobs, exact words, verified actions, help records and [publication checks](../../packages/backend/src/tutor-live-worker.ts). Each proposed finding must cite a criterion, a source and current work. Earlier evidence must match the learner, subject, objective version, lesson, stream, presentation and workspace. Direct help remains binding. An incidental vocabulary match alone cannot establish that the answer was supplied. The server verifies submitted line placements and group arrangements against private checks. A correct construction can demonstrate just one step of a larger explanation.

The server distinguishes uncertainty about the **words** from uncertainty about **which task** a reply belongs to. An interruption can still leave an intelligible contribution. A held topic transition needs a confirmed destination. The source restrictions and verified display requirements still apply. The model sees only eligible offered work, with original board givens for unsubmitted drafts.

The [worker](../../packages/backend/src/tutor-live-worker.ts) preserves version order within a session. It checks ownership, source proofs and task identity before inference and again under lease before publication. It can retry local publication without respending on inference. A failed or interrupted dispatch remains unresolved. A corrected or withdrawn witness invalidates dependent evidence. Admission and decision metadata distinguish omitted, pending, inconclusive, unsupported and completed checks. No extra model call is required at sign-off.

[Progress](../../packages/backend/src/tutor-progress.ts), [live notes](../../packages/backend/src/tutor-live-notes.ts) and the [finished review](../../packages/backend/src/tutor-session-arc.ts) read the saved evidence. The review can show a useful partial result even without a complete demonstration. Later additions to the same explanation need not erase a valid earlier success. A single contrary answer can put a claim in doubt without diagnosing a persistent gap. Conversation, deliberate graded checks and Recall retain distinct records.

Existing database columns store the additional versioned metadata. No schema migration, historical regrading or scheduling change is required. The iOS version picker offers 0.3.0 for new lessons. A saved selection still wins, the fresh default stays 0.2.2 and existing sessions retain their version.

## How the comparison was set up

The learner authorized replay of ordinary saved lesson history. A local PostgreSQL instance restricted to a private socket held the working copies. Only assessment requests used the existing ChatGPT connection. The AI service recorded its usual request metadata. Nothing played back to the phone, wrote grades to the live library or opened a new voice trial. Private speech, case bundles, annotations, request bodies and results stay outside Git.

1. Preserve the 0.2.2 release and the starting workspace. Group records by linked lesson, repeated objective identifier, normalized title, substantive criterion text and long opening task. Keep entire connected groups together. Keep the two recently discussed 0.2.2 lessons in development. Reserve roughly a fifth by size and format before tuning.
2. Resolve superseded captions in conversational order. Of 653 learner messages, remove 39 superseded versions and two lacking saved task context. Add 13 explicit graph submissions. The resulting 625 events span 52 linked lessons and 145 topic records. Development has 500 events in 41 lessons. The holdout has 125 in 11.
3. Two independent AI reviewers per event read anonymized speech, visible work, the actual prompt and quoted requirements without saved grades or candidate output. A third reviewer adjudicated disagreements on 57 development events and five held-out events. Freeze the reference before optimization. This is an independent judgment standard with possible errors, especially for sparse or ambiguous speech.
4. Replay the same recorded exchanges into each backend. Use the actual admission, queue, model, validation, publication and review paths. Reuse an identical request only within development, matching the complete request and occurrence number. The model receives neither the reference, previous grades nor subsequent answers. This is iterative offline evaluation. No model weights changed.
5. Choose the lowest development loss, breaking ties by exact F1 then cost. Freeze the chosen source and build before evaluating the held-out lessons. Keep the additional model trial separate from that decision.

### Scoring

The unit is one contribution on one criterion. One answer can support multiple criteria. Withholding credit on an unclear answer does not count as a learning failure. A repeated idea adds no evidence. Credit for an earlier start and a later completion is appropriate when each adds something new.

| Measure | Interpretation |
|---|---|
| Precision | Share of credited criteria supported on that contribution |
| Recall | Share of supported criteria recognized on that contribution |
| Exact F1 | Harmonic mean of precision and recall requiring agreement on criterion, completeness and independence |
| False independent full | Full unaided credit where the reference says partial, helped or unsupported |
| Loss | Per disagreement, 5 for false independent full, 3 for other spurious or inflated credit, 2 for missing full evidence, 1 for missing partial evidence or a conservative downgrade. Lower is better. |

We score issued findings first. We also inspect the evidence that survives reconciliation, the current result per criterion, the learner's recap and the cost of reaching that result. The number of notes is never a quality score.

## Comparing assessment models

**Keep Terra Medium for the main comparison.** Sol Low recognized five more exact findings in this trial. Its weighted advantage over Terra Medium was just two points across 17 lessons. It cost about 2.1 times as much and took 0.73 seconds longer at the median. Sol Medium tied Terra Medium on exact F1. Terra Low saved 0.43 seconds and roughly six percent of the estimated cost at a material loss of accuracy.

This exploratory comparison used the same development candidate C throughout. It included the six recent lessons in the subject of the latest calls, then about 30% of each other subject's development lessons in deterministic hash order. We chose whole lessons before comparing settings. The 17 lessons from four subjects contain 41 topic records, 167 events and 103 positive reference findings. Each setting made 151 fresh requests. Six submitted constructions followed the same local checks and ten events did not need inference.

| Setting | Precision | Recall | Exact F1 | Exact findings | False independent full | Loss |
|---|---:|---:|---:|---:|---:|---:|
| GPT-6.1 Terra Low | 96.3% | 76.7% | 48.6% | 45 | 8 | 127 |
| GPT-6.1 Terra Medium | 96.6% | 83.5% | 60.4% | 58 | 6 | 98 |
| GPT-6.2 Sol Low | 93.6% | 85.4% | 64.0% | 63 | 6 | 96 |
| GPT-6.2 Sol Medium | 94.4% | 81.6% | 60.4% | 58 | 6 | 103 |

| Setting | Input tokens | Output tokens | Mean | Median | 95th percentile | Over 5 s | USD for 151 | USD per 1,000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Terra Low | 188,209 | 13,335 | 2.64 s | 2.43 s | 4.89 s | 7 | $0.2549 | $1.69 |
| Terra Medium | 188,209 | 16,477 | 3.05 s | 2.86 s | 5.85 s | 18 | $0.2706 | $1.79 |
| Sol Low | 196,967 | 17,091 | 3.39 s | 3.58 s | 7.81 s | 22 | $0.5648 | $3.74 |
| Sol Medium | 196,967 | 25,284 | 4.47 s | 4.19 s | 10.43 s | 62 | $0.6468 | $4.28 |

The four sets of 151 input hashes were identical, including the instructions, schema and task content. We confirmed the model, reasoning level, funding, completion and token counts on 604 distinct request IDs in the service ledger. All succeeded. One worker ran per setting, concurrently. The timer covered the AI service call on the Pi including provider and accounting, excluding queue delay and the SSH round trip. These are measurements through the configured ChatGPT connection. Voice response time and API-key latency can differ.

Prices throughout this report are estimated uncached short-context API equivalents. Multiply input and output tokens by the respective standard dollars per million and divide by one million. The rates used on 26 December were $1 and $5 for Terra and $2 and $10 for Sol. [OpenAI standard pricing](https://developers.openai.com/api/docs/pricing) The service records total input and output without a cached-input split. Its local queue does not request the provider's delayed completion discount. The four settings total $1.7371 equivalent. The connection used ChatGPT funding, so this figure does not establish an API bill.

The quality table includes all 167 events. Restricting scoring to the 151 model decisions gives exact F1 of 45.9%, 58.8%, 62.6% and 58.8% in the same order. Against Terra Medium, Sol Low won seven lessons by weighted loss, tied four and lost six. Sol Low was faster on 63 of 151 matched requests. The median of its paired differences was 0.16 seconds slower. The 0.73 second difference above compares the two overall medians.

A fresh Terra Medium pass differed from the original C run on 20 of 151 model-judged contributions, including omissions and tier changes. The model ranking is tentative. Small differences between runs matter less than preventing confident credit for supplied reasoning.

## Development replay

These comparisons use GPT-6.1 Terra Medium on the same 500 recorded contributions, including 313 positive criterion findings. The reviewers initially agreed on 443 of 500 complete labels, with 87.1% exact F1 between their sets of positive findings. In six disputed cases the third judgment differed from both originals.

| Version | Change | Precision | Recall | Exact F1 | False independent full | Loss |
|---|---|---:|---:|---:|---:|---:|
| 0.2.2 | Archived release | 90.3% | 65.2% | 49.4% | 22 | 378 |
| A | Interpret the exchange, retain brief and overlapping work | 88.1% | 82.7% | 62.9% | 25 | 335 |
| B | Attribute new work and verify submitted lines locally | 95.4% | 73.2% | 60.0% | 9 | 264 |
| C | Check scope and reassemble valid partial contributions | 95.4% | 79.6% | 62.0% | 8 | 253 |
| D | Expand context and flag possible clues | 95.0% | 79.2% | 55.7% | 11 | 259 |
| E | Separate leading questions and worked steps, link submitted work | 96.1% | 79.6% | 59.8% | 9 | 237 |
| F | Use C's assessment policy with the expanded evidence | 95.7% | 79.2% | 61.5% | 9 | 257 |
| G | Ask for a specific earlier Tutor turn that supplied a required step | 95.7% | 78.9% | 49.4% | 5 | 257 |

| Version | Requests | Input | Output | Median | 95th percentile | USD for replay |
|---|---:|---:|---:|---:|---:|---:|
| 0.2.2 | 268 | 497,460 | 44,155 | 3.99 s | 6.69 s | $0.718 |
| A | 467 | 610,872 | 58,443 | 3.11 s | 6.37 s | $0.903 |
| B | 429 | 535,615 | 50,707 | 3.16 s | 5.85 s | $0.789 |
| C | 427 | 533,366 | 50,756 | 3.17 s | 5.85 s | $0.787 |
| D | 427 | 537,149 | 51,129 | 3.30 s | 5.61 s | $0.793 |
| E | 427 | 550,253 | 52,623 | 3.21 s | 6.02 s | $0.813 |
| F | 427 | 546,727 | 50,598 | 3.16 s | 5.90 s | $0.800 |
| G | 427 | 569,886 | 55,075 | 3.30 s | 6.45 s | $0.845 |

A recovered lost answers but also inflated credit. B prevented many false claims, then discarded some valid parts because it expected one self-contained response. C kept a meaningful addition to an earlier answer. Across the 500 events, 0.2.2 left 43 positive findings outside the review queue. The revised path left three outside it, two at unconfirmed topic changes and one after a request to repeat supplied wording. All three remain misses in the score.

Attribution proved harder than collecting evidence. Of the 49 helped findings, C credited 19 as independent. D reduced that number to four while treating 59 independent contributions as helped. E removed the weak vocabulary signal and asked about the reasoning actually provided. F checked how much was explained by the additional context alone. We retained the distinction between recordable errors, a valid abstention and an unusable response. A malformed response can use the existing explicit retry flow.

The request figures count the full equivalent workload. Development timings include the local trip to the inference service and exclude queue delay. For an identical request, the original tokens and elapsed time carry over. Seven baseline responses were reusable after correcting missing topic links in the isolated copy. C reused 424 requests and F reused 376. An additional publication check of E reused 426 of 427 responses. It left the quality numbers unchanged, exposed one invalid partial as unresolved and accounts for the E timing and cost row. The original E input total was four tokens higher. No earlier grades were passed into any of these requests.

**Selected E with the explicit retry path.** It reduced weighted errors in 26 development lessons, tied eight and lost seven. Candidate A led on raw recall but produced more severe false credit than the baseline. C and F had higher exact F1 than E. E won under the predefined penalty for inflated claims and missed evidence. It also improved on the baseline against each original reviewer independently. G reduced severe over-credit to five cases but attributed help to 71 independent contributions. It frequently treated a neutral question as a hint.

| Recorded work | Criteria recognized by 0.2.2 → 0.3.0 | Exact F1 | False independent full |
|---|---:|---:|---:|
| 328 spoken turns on prompts | 129 → 157 of 192 | 51.5% → 60.5% | 9 → 4 |
| 159 spoken turns at graphs | 64 → 79 of 102 | 41.1% → 55.9% | 13 → 5 |
| 13 submitted line constructions | 11 → 13 of 19 | 73.3% → 75.0% | 0 → 0 |

- Of 253 contributions with positive evidence, 0.2.2 recognized at least one supported criterion in 173 and 0.3.0 in 209. Whole answers matched exactly in 88 and 118. Of 247 other events, seven and four received inappropriate credit. The new path completed 439 of 440 queued reviews. One response used the same coarse aspect for the shown and missing parts and remained explicitly unresolved.
- At review time, 0.3.0 retained 178 current criterion findings compared with 159 for 0.2.2. Exact F1 against the strongest observed tier per criterion per topic was 65.1% versus 60.1%. This proxy can disagree with a legitimate later correction. Records with a recap rose from 68 to 112. A visible recap alone does not establish that its contents are accurate.
- Submitted work can support only the criteria authorized for that board. The reference readers credited six additional partial findings outside those targets. The scoring includes these misses. The three follow-ups with reconstructable eligible prior submissions contained no claim explicitly citing that earlier construction. The replay establishes that those actions reached the assessor. It does not show better reasoning from combining speech and a board.
- On the **two conversations actually taught with 0.2.2**, recognized criteria rose from two to four of five. Exactly graded findings rose from two to three. One assisted response received full independent credit, increasing loss from four to six. Across the six recent lessons, loss rose from 17 to 24. More evidence got through, but support was still easy to misread. The overall development gain should not be read as a clean win on recent conversations.

The version with explicit retries stored 267 grounded criterion decisions. We checked their source indexes, objective versions and available earlier contributions, plus verbatim speech for straightforward quoted findings. All 33 links across answers disappeared on withdrawal of the required earlier turn and reappeared on rollback. All 29 links with a separately withdrawable earlier part also disappeared on targeted withdrawal. These operations ran in the isolated copy.

### Responsiveness

A faster median assessment can still mean a longer wait for the record when several speech fragments arrive together. For a rough estimate, serialize the measured service times in each linked lesson at the historical save times. Randomly reassign latencies to eligible events 500 times without replacement. This ignores other users, dispatch overhead, local graph checks and any change to how the learner would have spoken. The estimated 95th percentile from save to result rises from 6.9 to 9.4 seconds on development. In the matched model trial the estimates are 7.7, 9.5, 11.1 and 16.1 seconds in table order. These are queue estimates. The voice path can continue while evidence is pending.

## Held-out evaluation

**0.3.0 catches more of what the learner contributes. It also makes more mistakes about who supplied the reasoning.** The higher penalty for inflated credit nearly cancels the coverage gain. Keep 0.2.2 as the default. The release decision needs stronger evidence on help and submitted work.

We froze E with the explicit retry path before opening the reserved data. The SHA-256 digest of its 334-entry selection manifest starts with `b588f847ab9a97ca`. The two systems ran on 125 recorded contributions across 11 linked lessons, 28 topic records and three subjects using fresh Terra Medium requests. Neither run reused a response. The two independent reference readers had agreed outright on 120 of 125 labels, with 93.3% exact F1 between their sets of positive findings. A third reader resolved the five differences before development. No changes were made to the assessor in response to the holdout.

| Measure | 0.2.2 | 0.3.0 |
|---|---:|---:|
| Queued / completed reviews | 65 / 65 | 119 / 117 |
| Supported contributions reaching a completed review | 43 of 59 | 56 of 59 |
| Contributions with at least one correct criterion | 24 of 59 | 36 of 59 |
| Entire positive answers exactly matched | 13 of 59 | 20 of 59 |
| Criteria correctly identified | 25 of 68 | 41 of 68 |
| Precision / recall | 78.1% / 36.8% | 89.1% / 60.3% |
| Correct criterion, completeness and independence | 15 of 68 | 23 of 68 |
| Exact F1 | 30.0% | 40.4% |
| False independent full | 0 of 6 | 1 of 7 |
| Helped findings called independent | 1 of 21 | 7 of 21 |
| Weighted loss, lower is better | 94 | 92 |

The frozen candidate won five lessons by weighted loss, tied one and lost five. The improvement of 1.6 points per 100 events had a descriptive 95% resampling range of −12.5 to +15.1 points. We resampled whole linked lessons with replacement 10,000 times. Some lessons share a topic and there is only one learner. This is a sensitivity check on a small sample. Against each original reviewer separately, loss fell from 94 to 91 and from 90 to 88.

| Context | Recognized criteria, 0.2.2 → 0.3.0 | Exact F1 | Loss |
|---|---:|---:|---:|
| 88 responses to verbal prompts | 18 → 32 of 46 | 37.1% → 49.4% | 65 → 52 |
| 26 activity responses | 3 → 7 of 13 | 12.5% → 20.0% | 16 → 21 |
| 7 table responses | 4 → 1 of 7 | 16.7% → 0.0% | 11 → 18 |
| 4 canvas responses | 0 → 1 of 2 | 0.0% → 66.7% | 2 → 1 |

### What changed the score

- **Eligibility.** On the 65 contributions both versions queued, correctly identified criteria rose from 25 to 31 and loss fell from 68 to 63. Reviewing 54 additional contributions recovered another ten criteria, five at the correct tier. Errors on that group cost more than abstaining, raising its loss from 24 to 27. Six contributions stayed outside both queues, including one supported answer during an unconfirmed transition.
- **Help.** The new assessor missed 12 of 21 helped findings, correctly attributed two and called seven independent. The baseline missed 16, correctly attributed four and called one independent. The seven errors occurred across five answers in three lessons. Six were partial. In the full-credit error, Tutor had supplied the essential inference just before the learner rephrased it. Both blind readers flagged it. All seven had a possible clue in the saved metadata, but the same weak signal also appeared on 27 independently supported findings. Treating every possible clue as decisive would erase legitimate independent work.
- **Work on screen.** Both unresolved jobs involved a brief submission and two table edits. The model cited the edits as sufficient for a full demonstration. Knowledge only authorized the edits as a step toward the criterion. It rejected the proposals and surfaced them as unresolved, losing useful evidence. The reference judged both complete. A repeat request alone may reproduce that disagreement. No provider request failed.
- **The saved record.** All issued positive findings survived the read path. Current evidence covered 25 then 32 of 41 topic and criterion pairs. Exact F1 against the strongest observed tier rose from 45.5% to 49.3%, while loss on that secondary measure worsened from 37 to 39. The new path produced a recap for 24 of 28 topics, up from eight. Nine baseline records had partial work without a full finding or recap. None of the new records had that omission. More complete records can still give a misleading impression of independence.

### Independent reading of the records

Two reviewers who had worked only on development annotations read the complete reserved exchanges, requirements, frozen labels, anonymous findings and recaps. Neither had created the holdout reference or worked on the implementation. We randomized A and B by linked lesson and reversed the order for the second reader. Their judgments were saved and hashed before decoding the labels.

| Preference | 0.2.2 | 0.3.0 |
|---|---:|---:|
| Reader 1 | 4 | 7 |
| Reader 2 | 3 | 8 |
| Both agreed | 3 | 7 |

They split on the remaining lesson. Both valued a linked explanation that the older assessor broke apart, an original example that previously went unrecorded and an independent application placed under the right criterion. They favored the baseline when 0.3.0 mistook givens for help, dropped a table submission or kept an obsolete recap after a later completion. In that last case an empty record was more honest than the confident recap. They raised questions about three reference events between them. The original scores stand. The reviewers could see differences in style and coverage even with the labels hidden. Their preferences are a second perspective on the same lessons.

### Workload and cost

| Held-out replay | Fresh requests | Input | Output | Median | 95th percentile | USD equivalent |
|---|---:|---:|---:|---:|---:|---:|
| 0.2.2 | 63 | 115,684 | 8,331 | 3.77 s | 5.98 s | $0.1573 |
| 0.3.0 | 117 | 148,200 | 11,781 | 2.31 s | 5.84 s | $0.2071 |

These timers use the development convention. Two queued reviews in each version concluded locally. Parallel replay took 117 and 176 seconds respectively with two workers per version. The estimated 95th percentile from save to result rose from 6.9 to 9.0 seconds under the same queue approximation. Reviewing more turns costs about 32% more on this sample even though individual requests often finished faster.

Across all replays, the matched trial and the holdout, **3,284 distinct completed requests** reconciled with the application ledger. They used 4,427,408 input tokens and 408,243 output tokens. After counting reused calls once, the estimated standard API equivalent was **$7.0744** ($4.9729 development, $1.7371 model trial and $0.3644 holdout). The service recorded the requested model and effort, funding and usage. It did not retain an independently returned provider build identifier.

## Recommended next experiment

Keep the current snapshot and this holdout intact. Use different, independently labeled lessons for the next evaluation. No new lesson is needed to reproduce the present results.

1. Prioritize **who supplied the essential step**. Distinguish an ordinary given, a hint supplying the needed inference and feedback repeating the learner’s own work. Check both false independence and unwarranted downgrades. The earlier attempts to mark every possible clue or require a citation for each hint lost too much independent evidence.
2. Align **what a submitted action proves** with the course criterion before inference. Keep verified components when a broader claim exceeds the allowed scope. Reconcile the final recap with the latest valid submission and unresolved evidence.
3. Before a live rollout, compare queue delay and the time at which evidence reaches Live. Keep voice and teaching instructions fixed. A faster individual assessment does not establish that the next spoken turn benefits.

## What this comparison can establish

The archived [0.2.2](../Tutor-Instructions.md#tutor-022) assessor was replayed on the same recorded inputs as 0.3.0. Most lessons were originally taught under older policies. The comparison asks how each assessor reads the same conversation. It cannot tell us how a new conversation would unfold as Live sees different evidence. The newer study resources were not generated anew in this experiment.

- The replay used recorded learner and teacher turns, original tasks, course proofs and the application’s actual review worker. It reconstructed task boundaries and version gaps. Where the original signed display receipts or overlap boundaries could not be recreated, it reused the frozen pre-assessment inputs. Development included eight such illustration snapshots and two verified speech prefixes. The holdout included four snapshots and three prefixes. The 13 explicit graph submissions used the original authorized work snapshots. Free ink was available to reference readers only as stroke counts.
- We evaluated each current objective in its own historical discussion. Cross-topic transfer into another objective, pending live handoffs, reconnect behavior, coaching quality, audio capture, the learner's tone and the counterfactual timing of spoken turns remain outside the accuracy comparison. The review projection was checked in a local copy with the recorded completion state. Late-arriving judgments can change it.
- Replaying the 0.2.2 option in the updated backend with the preserved development responses reproduced all 268 requests, all saved findings excluding elapsed time and all 117 projected reviews. No new graded attempts were created. The 0.3.0 and 0.2.2 teaching instructions also matched across all 117 development records under the same resource settings. There was no deployment or on-device lesson.
- These are historical examples from one learner, with repeated subject matter and previous exposure in earlier project work. We isolated related records and withheld their labels during development. The independent assessments are AI judgments with possible shared biases. They are not measurements of long-term learning.

## Verification notes

Node.js 24 typechecking and the workspace build passed. Xcode 27.3 built the unsigned iOS Simulator app with no reported errors or warnings. The selected backend, contracts and changed Swift sources matched the frozen snapshot after evaluation. The archive includes the original sources, split, grading instructions, adjudications, request accounting and anonymous comparisons. Input, reference and selected-build manifests identify the exact replay. This work added no tests, transcript fixtures or replay harness to the project. Keep that archive out of source control.
