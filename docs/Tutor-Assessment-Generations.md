# Tutor assessment experiments

**The experimental 0.3.0 assessor preserved independent credit when a word match was the only reason to override it.** See the [reliability revision](#reliability-revision) for the paired replays and remaining limitations. The deployed default remains 0.2.2.

## Generation 1 · 26 December 2026

**Reject the extra attribution check.** It corrected some cases where Tutor merely repeated the learner’s idea. It also treated genuine hints as background teaching. The second error is more costly because it can tell Tutor that the learner has already demonstrated a skill independently. Keep the frozen [0.3.0 assessor](Tutor-Assessment-0.3.0.md) as the comparison point. The deployed default remains 0.2.2.

### What changed

We used the earlier scores to choose one policy change and measured its reward on the same development lessons. This was an offline comparison of decision rules. We did not train model weights.

The original assessor still decided what the learner demonstrated. For a positive finding with either a possible clue in the record or a model judgment of help, a second Terra Medium call classified Tutor’s role. It saw the original exchange and relevant criteria without the first grade, explanation, clue flags or reference. It could revise attribution in either direction. Binding help, factual credit, completeness and board checks remained fixed. The voice path stayed unchanged.

### Results on 41 development lessons

The independent reference contains 313 positive findings across 500 events. Exact F1 requires the right criterion, completeness and independence. The [original scoring rules](Tutor-Assessment-0.3.0.md#scoring) give the largest penalty to false full independent credit. These are development results. The previous holdout stayed closed.

| Measure | 0.2.2 | 0.3.0 | Generation 1 |
|---|---:|---:|---:|
| Weighted error, lower is better | 378 | **237** | 246 |
| Exact F1 | 49.35% | 59.79% | **60.84%** |
| Correctly identified criteria | 204 | 249 | 249 |
| Exact findings | 133 | 171 | 174 |
| Assisted findings credited as independent | 9 | 9 | 13 |
| Independent findings labeled assisted | 31 | 35 | 28 |
| False full independent findings | 22 | 9 | 11 |
| Model requests for a full replay | 268 | 427 | 523 |
| Estimated API equivalent | $0.7182 | $0.8134 | $0.9280 |

The 0.2.2 assessor missed 33 of the 49 assisted findings entirely, compared with 21 for both newer versions. The two newer assessors credited the same 259 findings, with 96.14% precision and 79.55% recall.

- Among 105 judgments on 96 turns, 37 changed across 35 turns. Seventeen became exact matches, 14 lost an exact match and six stayed inexact. Three new cases of false independent full credit outweighed the one case corrected. The number of independent findings mistaken for assisted ones fell by seven.
- **What helped.** When Tutor rephrased an idea the learner had already offered, the extra check correctly restored independence in four cases. A fifth such change affected a claim the reference did not credit at all.
- **What hurt.** In one exchange, Tutor’s question contained two required parts of a definition. Supplying the last part earned the learner independent credit for the whole definition. In another, Tutor suggested the mechanism and then asked about an example. The extra check treated that suggestion as general instruction. It also made the opposite error when the learner drew their own conclusion from a comparison Tutor introduced.
- By weighted error, six lessons improved, 26 tied and nine worsened. Spoken prompts accounted for the net increase from 135 to 144. Graph speech stayed at 95 and submitted lines at seven. Across the six most recent lessons, error rose from 24 to 31. The two lessons originally taught with 0.2.2 stayed at six.
- At review time, 178 current criterion findings remained in both versions. Their exact F1 against the strongest historical tier slipped from 65.05% to 64.52%. Weighted error on this secondary measure rose from 122 to 133. Eleven topic summaries changed.

### Confidence and cost

Each original reference reader gave a different answer on overall error. Against their individual labels, error changed from 270 to 274 and from 257 to 256. Both comparisons showed more false independent full credit. Resampling the seven related groups of lessons 10,000 times gave a descriptive 95% range from 7.95 points worse to 1.28 points better per 100 events. These examples come from one learner. The evidence supports rejecting this candidate under the fixed rule, with limited confidence about performance on other learners.

The actual worker reused all 427 identical primary requests by content and occurrence. Only the 96 attribution requests were new. The service ledger matched all 523 IDs, model settings, funding and token counts. The new calls used 78,190 input and 7,280 output tokens, an additional **$0.1146** at the [same uncached comparison rates](Tutor-Assessment-0.3.0.md#comparing-assessment-models). That is a 14.1% increase for the full workload. The requests used ChatGPT funding, so the estimate does not establish an API charge.

| Background assessment time | Median | 95th percentile |
|---|---:|---:|
| Extra request alone | 3.95 s | 7.58 s |
| 96 affected turns, before | 4.74 s | 6.73 s |
| 96 affected turns, combined | 8.83 s | 12.62 s |
| All 427 model-assessed turns, before | 3.21 s | 6.02 s |
| All 427 model-assessed turns, combined | 3.37 s | 10.36 s |

Combined times sum each new request and its matched historical first request. The two sets ran at different times. Estimates exclude queue delay and do not measure spoken response time. Four workers finished the replay in 131 seconds with reuse.

### Verification and decision

Node 24 typechecking and compilation passed in an isolated copy of 0.3.0. All admission inputs, review statuses, evidence references, criterion identities and completeness levels matched the frozen run. Both versions completed 439 of 440 queued reviews, with the same unresolved item. No new lesson, deployment, change to learner history or change to the default assessor occurred. The private archive retains the candidate and results separately from the baseline.

**Approved follow-up.** Return to 0.3.0 and distinguish learner ideas that predate feedback from answers built on a step Tutor supplied. Use a single request.

## Generation 2

26 December 2026

**Keep 0.3.0.** The single assessment call caught six more supported findings than 0.3.0, but credited 11 more findings without reference support. It also gave full independent credit incorrectly 13 times, up from nine. Scoring against each original reader separately also put Generation 2 last on weighted error.

### What changed

We started from the frozen 0.3.0 source and removed the need for Generation 1’s separate attribution request. In the original Terra Medium call, we asked the assessor to distinguish three things for each criterion, in order.

1. What had the learner shown before relevant help, or before this reply if unaided?
2. Which required step, if any, had Tutor supplied first?
3. What did this reply add?

The server retained the original direct-help rules, source checks and handling of submitted work. The assessor still judged completeness in the same response. It could therefore change what received credit as well as who supplied it. We changed no model weights, voice instructions or teaching behavior.

### Comparison on the same development lessons

The model saw the same exchanges, never the independent reference labels. We used the original [scoring rule](Tutor-Assessment-0.3.0.md#scoring) on 500 events from 41 lessons. A false claim of full independent understanding carries five points of error. The old holdout stayed closed.

| Measure | 0.3.0 | Generation 1 | Generation 2 |
|---|---:|---:|---:|
| Weighted error, lower is better | **237** | 246 | 275 |
| Exact F1 | 59.79% | 60.84% | **61.12%** |
| Correctly identified criteria out of 313 | 249 | 249 | **255** |
| Exact findings | 171 | 174 | **180** |
| Precision | **96.14%** | **96.14%** | 92.39% |
| Recall | 79.55% | 79.55% | **81.47%** |
| Credit without reference support | 10 | 10 | 21 |
| Assisted findings called independent | 9 | 13 | 9 |
| Independent findings called assisted | 35 | 28 | 37 |
| False full independent findings | **9** | 11 | 13 |
| Unresolved reviews out of 440 | 1 | 1 | 6 |

Generation 2 improved weighted error in 10 lessons versus 0.3.0, tied 16 and worsened 15. Against Generation 1 it improved 11, tied 16 and worsened 14. Relative to 0.3.0 its exact matches increased by ten for speech about graphs and fell by one on verbal prompts. All 13 deterministic line checks were identical.

### What explains the result

- **Attribution improved over Generation 1 but did not beat 0.3.0.** The three versions shared 235 supported findings. Of the 24 helped findings in that subset, 0.3.0 and Generation 2 recognized help in 16, compared with 11 for Generation 1. Generation 2 incorrectly marked 33 of the remaining independent findings as assisted, compared with 32 for 0.3.0 and 27 for Generation 1.
- **Most of the extra penalty came from unsupported credit.** These errors cost 67 points, up from 32. That accounts for 35 of the 38 additional points relative to 0.3.0. This overlaps with the false independent category. Of 13 newly unsupported findings, seven extended a valid response to a neighboring criterion. Six credited a turn where the reference identified no new positive evidence. In one example, successfully performing an algebraic step also earned credit toward explaining a limiting condition the learner had not discussed.
- **The model often confused the current answer with prior work.** Among 39 first responses to verbal prompts with empty history, 30 received positive findings. In 27 of those 30, the new field described prior partial or complete understanding despite no earlier learner contribution in the input. This also happened in six of seven first replies without opening context or direct-help flags. No invented earlier quotation was stored. The field is unreliable as a record of what the learner knew before answering. This observation alone cannot establish what caused every grade change.
- **Some apparent wins came from omissions.** Across the six recent lessons, weighted error fell from 24 for 0.3.0 and 31 for Generation 1 to 19. One assisted answer that previously received false independent credit was omitted entirely. On the two conversations originally taught with 0.2.2, all three scored six. In the final review projection across all lessons, weighted error against the strongest observed tier per criterion was 122, 133 and 132 respectively.

### Reliability, speed and estimated API cost

| Background workload | 0.3.0 | Generation 1 | Generation 2 |
|---|---:|---:|---:|
| Requests | 427 | 523 | 427 |
| Recorded input tokens | 550,253 | 628,443 | 574,184 |
| Recorded output tokens | 52,623 | 59,903 | 64,807 |
| Median per model-assessed turn | 3.21 s | 3.37 s | 6.47 s |
| 95th percentile | 6.02 s | 10.36 s | 13.44 s |
| Estimated API equivalent | $0.8134 | $0.9280 | $0.8982 |

Five provider interruptions and one invalid partial finding left six reviews unresolved. The model named the same calculation as both demonstrated and still missing. The replay paused twice after provider errors. We resumed only untouched jobs, with four workers each time, preserving all outcomes. Every queued item had exactly one attempt. **Removing the same five interrupted turns from all three runs left weighted errors of 236, 244 and 268.** Removing all seven events unresolved in any version gave 234, 242 and 266.

The timing table includes failed attempts. Generation 1 sums its paired call durations. The runs occurred hours apart. Even on 25 matched requests with identical returned text and output token counts, median time rose from 1.62 to 3.02 seconds versus 0.3.0. The changed schema and instructions added 73 input tokens per exactly matched successful request. Service conditions and model variability could also affect timings. The figures exclude queue delay and do not measure voice latency.

The ledger matched all 427 new requests on the existing ChatGPT connection using GPT-6.1 Terra Medium, including five failures with zero recorded tokens. The [comparison rates](Tutor-Assessment-0.3.0.md#comparing-assessment-models) were held fixed. The estimate is based on recorded tokens. It does not establish a billed amount.

### Verification and decision

Node 24 typechecking and compilation passed in a private copy. All saved admission inputs matched. The same task and learner work reached all 427 assessment requests. Three differed only in which earlier contribution was available for citation after an unresolved result. We checked the source links, prior evidence, direct-help flags and published records. No job remained pending.

Against the two original readers separately, weighted error was 270 and 257 for 0.3.0, 274 and 256 for Generation 1, and 294 and 280 for Generation 2. We resampled the seven groups of related lessons 10,000 times. The central 95% of comparisons ranged from 11.15 points worse to 0.95 points better per 100 events versus 0.3.0. This is development feedback from one learner.

**Do not promote Generation 2.** The candidate and results are archived separately. No deployment took place.

**Approved follow-up.** Return to 0.3.0 and focus on unsupported credit. For each credited criterion, require the assessor to identify the new learner contribution that supports it. Supply the available earlier evidence from the saved exchange. Keep one call and measure how much valid partial work this preserves.

## Generation 3

26 December 2026

**Keep 0.3.0.** Generation 3 recognized 12 more supported findings, including eight more partial answers. It also doubled false full independent credit. A correct quotation could still lead the assessor to credit skills the learner had yet to explain.

### Results on the same 41 development lessons

The [fixed scoring rule](Tutor-Assessment-0.3.0.md#scoring) penalizes false full independent credit most heavily. Exact F1 requires agreement on the criterion, completeness and independence. Unsupported means the reference did not award that criterion on that turn. The two error counts can overlap.

| Measure across 500 events | 0.3.0 | Generation 1 | Generation 2 | Generation 3 |
|---|---:|---:|---:|---:|
| Weighted error, lower is better | **237** | 246 | 275 | 287 |
| Exact F1 | 59.79% | 60.84% | **61.12%** | 60.97% |
| Supported findings recognized out of 313 | 249 | 249 | 255 | **261** |
| Exact findings | 171 | 174 | 180 | **182** |
| Precision | **96.14%** | **96.14%** | 92.39% | 91.90% |
| Recall | 79.55% | 79.55% | 81.47% | **83.39%** |
| Unsupported findings | **10** | **10** | 21 | 23 |
| False full independent findings | **9** | 11 | 13 | 18 |
| Assisted findings called independent | **9** | 13 | **9** | 12 |
| Independent findings called assisted | 35 | **28** | 37 | 39 |
| Partial answers recognized out of 147, any grade | 104 | 104 | **112** | **112** |
| Partial answers graded exactly | 78 | 79 | 84 | **86** |
| Weighted error in the final review record | 122 | 133 | 132 | **120** |

### What changed and what went wrong

We started from frozen 0.3.0. In one Terra Medium request, the assessor identified the learner’s new contribution in a short verbatim excerpt before grading each criterion. Knowledge checked the excerpt against the current answer and saved its position in that answer. It continued to supply only eligible earlier versions for citation and enforce the original direct-help and construction checks. We changed the wording and response format together. This run cannot separate their effects from model variability.

- **Traceability worked.** All 271 accepted verbal findings pointed to the learner’s exact words. The 13 verified graph submissions were unchanged. One proposed excerpt changed the initial capital letter, costing a valid finding. The other finding on that answer survived.
- **The main error was giving extra credit on a good answer.** Of 23 unsupported findings, 20 were on turns with some valid evidence. All 15 newly unsupported findings versus 0.3.0 were on such turns. In 13 of those 15, the quoted words overlapped another finding. The assessor sometimes credited both using an idea in context and explaining the general mechanism when the learner had only done the first. Overlap alone is a poor veto. Of 94 findings with overlapping excerpts, 78 had reference support.
- **Partial work improved.** For example, the assessor correctly recognized an intermediate algebraic expansion after a hint while leaving the larger calculation open. The penalty for omitted evidence fell from 85 to 69. The penalty for unsupported findings rose from 32 to 89. Of the 18 false full independent findings, ten lacked support on that turn, six needed help and two were partial.
- **Timing of credit matters.** A learner could already have demonstrated the skill earlier. The final review record, scored against the strongest historical tier per criterion, improved from 65.05% to 66.49% exact F1. Its small gain leaves the risk that Tutor moves on too soon during the exchange. This replay measures assessment decisions only.

### How consistent was the result?

Generation 3 improved nine lessons, tied 16 and worsened 16 against 0.3.0. Spoken prompts accounted for 51 additional error points. Graph discussion improved by one and submitted work was unchanged. One group of 101 related events accounted for 47 of the 50 extra points. Across the six most recent lessons, the four versions scored 24, 31, 19 and 22 in order. On the two taught with 0.2.2 they scored 6, 6, 6 and 2, with just five reference findings.

The 57 turns where the original readers disagreed accounted for 42 of the 50 extra points. On the 443 that both labeled alike, error rose from 177 to 185. Scoring against each reader separately also put Generation 3 last, at 295 and 289 compared with 270 and 257 for 0.3.0. Paired resampling of the seven related groups 10,000 times gave a central 95% range from 34.48 points worse to 5.56 better per 100 events. These are development results from one learner.

### Speed, cost and reliability

| Background workload | 0.3.0 | Generation 1 | Generation 2 | Generation 3 |
|---|---:|---:|---:|---:|
| Requests | 427 | 523 | 427 | 427 |
| Recorded input tokens | 550,253 | 628,443 | 574,184 | 558,402 |
| Recorded output tokens | 52,623 | 59,903 | 64,807 | 57,242 |
| Median per model-assessed turn | 3.21 s | 3.37 s | 6.47 s | 6.01 s |
| 95th percentile | 6.02 s | 10.36 s | 13.44 s | 12.70 s |
| Estimated API equivalent | $0.8134 | $0.9280 | $0.8982 | $0.8446 |
| Unresolved reviews out of 440 | 1 | 1 | 6 | 6 |

The ledger confirmed 427 fresh GPT-6.1 Terra Medium requests with ChatGPT funding, 424 completed and three provider failures with zero recorded tokens. We used the [same uncached rates](Tutor-Assessment-0.3.0.md#comparing-assessment-models) for comparison. These estimates do not establish a billed amount. Times include failed attempts and sum both calls on affected Generation 1 turns. They exclude queue delay and do not measure voice latency. Even on 49 matched requests with identical responses and output token counts, median time rose from 1.47 to 3.00 seconds versus 0.3.0. The runs occurred at different times.

Four workers finished in 13 minutes 29 seconds including one pause. We resumed only the 161 untouched reviews. Every queued review received one attempt. In addition to three provider failures, two reviews cited unavailable earlier versions and one identified the same aspect as both covered and missing. All six remained unresolved.

All four versions admitted the same work. Removing the eight turns with provider interruptions in any run and five later turns with different evidence availability left 487 events. **The ranking held** with weighted errors of 232, 235, 258 and 274. Node 24 typechecking and compilation passed. The candidate, frozen inputs, request receipts and outputs are archived privately. The holdout stayed closed. No deployment, voice change or learner-history update occurred.

**Withdrawn proposal.** The proposed contribution-first rewrite was set aside to measure variation in the original assessor and isolate a defect in the server’s treatment of help.

## Reliability revision

26 December 2026 · Local 0.3.0 · No deployment

**Keep the correction to how Knowledge records help. Reject the grading rewrite.** The server wrongly overruled the assessor on some independent answers. Correcting that defect improved every comparison on identical responses. The underlying assessor still varies across runs, including on questions that matter for deciding when to move on.

### The defect and the correction

A learner can use a number or a term that Tutor just used in the question. The [lesson](../packages/backend/src/tutor-lesson.ts) detects possible clues, sometimes only when it sees the answer. The [journal](../packages/backend/src/tutor-live-history.ts) took the new list of skill IDs but looked up the kind of help against the earlier state. An ID with no recorded kind is conservatively treated as binding help to protect older records. That could turn a correct independent observation into assisted work and carry the mistake into a later answer that cited it.

The journal now records a newly matched phrase as a possible clue for that skill. The [0.3.0 assessor](../packages/backend/src/tutor-opportunity.ts) gets the same detector signal under its existing wire name `directHelp`. The server stores these possible matches separately in `speechClueIDs` and uses the narrower `directHelp` list when deciding which interventions bind the grade. A model finding that Tutor supplied the reasoning still counts as help. Opened notes, revealed steps, explicit intervention flags and older help with missing labels retain their protections. Those strong interventions were scarce in this sample. The legacy signal can still bias the model, so the change only establishes what the server itself can override. A caption revision keeps the original evidence boundary. No migration or retroactive regrading is required.

### Three comparisons with the exact same model responses

Each pair uses the same 500 development events across 41 lessons, including all 60 events outside the queue. Of 440 admitted reviews, 13 used the verified graph path and 427 used the model. The 31 superseded entries made no attempts. The original [reference and scoring](Tutor-Assessment-0.3.0.md#scoring) apply. The earlier holdout stayed closed.

| Control → corrected | Weighted error ↓ | Exact findings ↑ | Exact F1 ↑ | Independent mislabeled assisted ↓ | Unsupported | False full independent | Unresolved |
|---|---:|---:|---:|---:|---:|---:|---:|
| Archived 0.3.0 | 237 → 230 | 171 → 178 | 59.79% → 62.24% | 35 → 28 | 10 → 10 | 9 → 9 | 1 → 1 |
| Fresh pass 1 | 274 → 267 | 165 → 172 | 58.41% → 60.88% | 33 → 26 | 14 → 14 | 12 → 12 | 10 → 10 |
| Fresh pass 2 | 235 → 226 | 163 → 172 | 58.53% → 61.76% | 30 → 21 | 7 → 7 | 7 → 7 | 10 → 10 |

- Seven judgments improved in all three pairs. Two more improved in the last pair. In one case the correction also restored independent credit to the later explanation that built on the learner’s earlier work. **Both original readers agreed with all nine distinct corrections.** They came from four lessons in two connected groups. The other 37 lessons tied, including the two taught with 0.2.2. Resampling the seven groups 10,000 times gave a descriptive 95% range of 0 to 2.38 points saved per 100 events, averaging the paired differences across passes.
- Every credited criterion, completion level, source, earlier evidence link and graph result stayed the same. No extra help was missed. The three comparisons recognized 249, 238 and 237 of the 313 reference findings respectively, unchanged within each pair. The final review’s weighted error fell from 122 to 119, 126 to 123 and 125 to 120.
- **Repeatability is still limited.** Among 392 identical, successfully assessed requests in both fresh controls, 57 received different positive findings or grades. The corrected versions still differed on 57. Seven false full independent findings recurred in both passes. Four involved help and three were partial. A conversational finding is distinct from a formal mastery award.

### Why the extra grading change was rejected

I had compared new samples against a single archived score selected during development. The unchanged code itself moved from 237 to 274 to 235. We ran two concurrent comparisons with two workers per version, repeating the policies once without further changes. This measured sampling variation on the same lessons. It cannot establish generalization.

The intermediate correction below removed the detector signal from both the model input and the server override. The alternative also replaced one sentence about completeness with a question about which essential part remained unshown. Both used one request per eligible spoken answer.

| Development comparison | Weighted error ↓ | Exact findings ↑ | Supported findings ↑ | Unsupported ↓ | False full independent ↓ |
|---|---:|---:|---:|---:|---:|
| Pass 1 control | 274 | 165 | 238 | 14 | 12 |
| Pass 1 signal removed | 268 | 172 | 241 | 15 | 12 |
| Pass 1 signal removed and simpler rule | 223 | 184 | 238 | 11 | 8 |
| Pass 2 control | 235 | 163 | 237 | 7 | 7 |
| Pass 2 signal removed | 226 | 173 | 241 | 8 | 7 |
| Pass 2 signal removed and simpler rule | 233 | 182 | 244 | 11 | 10 |

The simpler rule recognized more concise answers. On confirmation, it also gave extra credit on otherwise sound answers. Excluding the same interruptions and changes in available prior evidence left 472 comparable events on pass 2. The control scored 219 and the alternative 221. The advantage in weighted error did not hold under that comparison.

Even removing just the signal led to the same extra partial credit on a neighboring criterion in both fresh comparisons. For example, correctly concluding that a derivative did not exist with a mistaken reason earned extra credit for understanding the general condition. I therefore isolated the server override after reviewing those results. This was a **post hoc diagnosis**. I used the original request hashes and responses, including recorded failures, to check the narrower change in the actual worker. No new model sample was selected for it.

### Time, cost and verification

| Fresh model stream | Requests | Input tokens | Output tokens | Median | 95th percentile | API equivalent |
|---|---:|---:|---:|---:|---:|---:|
| Control 1 | 427 | 537,205 | 52,829 | 6.32 s | 14.10 s | $0.8014 |
| Simpler rule 1 | 427 | 543,428 | 51,057 | 6.12 s | 13.61 s | $0.7987 |
| Control 2 | 427 | 539,176 | 51,678 | 7.38 s | 14.61 s | $0.7976 |
| Simpler rule 2 | 427 | 540,609 | 52,980 | 7.20 s | 15.30 s | $0.8055 |

Background request times include interruptions and exclude queue delay. Even on 51 identical requests with identical returned text and output token counts, median time rose from 1.45 seconds in the archive to 3.14 seconds in the first fresh control. Earlier timing comparisons combined changes in the assessment with changes in service conditions. The selected fix adds no requests or tokens. Its end-to-end live latency has not been measured.

The intermediate comparisons reused exact control receipts. Removing the signal in the archived replay changed the score from 237 to 233 but lost a supported finding and missed help once more. They needed 11, 36 and 27 fresh requests respectively for changed inputs, missing responses or changes to available earlier evidence. Across the revision the ledger confirmed **1,782 distinct requests** using GPT-6.1 Terra Medium and ChatGPT funding. Across 1,753 completions and 29 interruptions, the service recorded 2,259,203 input and 219,599 output tokens, an estimated **$3.3572** at the [original comparison rates](Tutor-Assessment-0.3.0.md#comparing-assessment-models). That estimate does not establish a bill. Pauses resumed only untouched jobs. Each fresh control had nine provider interruptions and one invalid partial finding. All remain unresolved in the corresponding corrected replay.

Node 24 typechecking and compilation passed on an isolated copy of the integrated backend. It reproduced all 471 saved review rows apart from timing, all 427 archived model receipts and all 117 projected topic reviews for the selected correction. The current 0.2.2 path produced identical inputs and admission decisions on all 297 rows before and after the edit. The workspace already queued two more reviews than the historical 0.2.2 archive. That compatibility check covered admission and the compiled legacy assessor. It did not rerun the changed 0.2.2 workload through the provider.

This work changed no teaching instructions, voice model, default version or live records. Separate work in the shared workspace changed a conditional instruction for interactive activities during the comparison. The assessment replay uses recorded speech and does not invoke Live. Keep the 0.2.2 default. A future evaluation should use newly labeled lessons to check whether Tutor mistakes a supplied step or one correct component for a complete independent explanation.
