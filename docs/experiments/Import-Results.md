# Import comparison

For an unprimed first lesson, start with the [four-session guide](Import-Tutor-Comparison.md) before reading the comparisons below.

The selected version reads original photographs, retains the location and structure of evidence, and separates study material from the skill being assessed. It is most useful on sources where the layout carries meaning or a questionable claim appears alongside good material. The most important remaining risk is losing a useful idea between a correct reading and a teachable activity.

## Development

The same nine source units cover four subjects, two two-page PDFs and ten original photographs. The old implementation could accept only the two PDFs. The 40 preselected checks give one credit for a complete reading and, separately, one for a sound educational use of the idea. Different usable wordings receive the same credit. Failing to admit a format loses coverage. No judgment of downstream teaching is possible for an unadmitted page.

| Version | Full readings / 40 | Full educational use / observable | Same 11 PDF checks, educational use | Goals / checked openings | Requests | Reported input / output tokens | Active time |
|---|---:|---:|---:|---:|---:|---:|---:|
| Baseline | 2 | 6 / 11 | 6 | 143 / 102 | 112 | 949,498 / 172,835 | 26m 44s |
| 1 · Reconstruct | 35 | 16 / 40 | 6 | 213 / 151 | 202 | 1,237,344 / 256,839 | 58m 22s |
| 2 · Review claims and prepare study material | **36** | 26 / 40 | 7 | 103 / 69 | 154 | 830,987 / 163,753 | 39m 48s |
| 3 · Keep corrections local | 34 | **30 / 40** | **10** | 131 / 108 | 176 | 1,025,395 / 191,588 | 44m 20s |

These are first-pass results for the selected outputs. Round 3 includes five unchanged results and four rerun units. Counting discarded processing takes the round to 230 requests. Eight additional requests explored filling gaps. Across development there were 706 requests on one ChatGPT connection. Active time sums overlapping jobs. See the [development review](Import-Development-Review.md) for wall time, token breakdowns, retries, corrections and per-source failures.

The comparison on the same two PDFs is the least confounded cost comparison. The selected version used 81 requests versus 112 and 37.4% fewer reported tokens. It prepared fewer goals and covered more of the sampled decisions. The third round lost some diagram information and an excellent counterexample from round 2. On [five further handwritten pages](Import-Visual-Holdback.md), 11 of 15 readings received full credit but only 7 did so for educational use. Printed notes, complete derivations and compact pictures present different risks.

## Independent result

The blind reviewer found **74 of 75 distinctions fully usable in Generated**, compared with **73 in each alternative**. The one-check difference is small. The larger gap concerned practice. Handcrafted supported at least part of the decision on 28 of 28 sampled checks. Generated supported 17. The old implementation offered Tutor questions but had no independent study bank. The generated version often offered the clearest short explanation. Handcrafted offered stronger ways to diagnose mistakes and try again.

Generated improved over the old importer on organization, conceptual quality, teaching, application and teacher usability. It lost one layout relationship and did not improve the overall objective rating. The judge also found a contradiction and unsupported addition in Handcrafted, and an answer-revealing prompt in Generated. Both subjects preserve the compared material, including those limitations. The [blind results and scoring details](Import-Final-Evaluation.md) contain no lesson content.

On the complete held-out document, the frozen importer used **47.9% fewer reported tokens** than the preserved baseline, including both completion passes. All 91 authored and 210 generated goals could start through the existing Tutor selector. Generated relied on fallback openings for 41 of them. No live lesson was simulated.

## How to interpret this evidence

The [fixed protocol](Import-Evaluation-Protocol.md) predates the runs. A separate agent inspected the originals and wrote the reference materials. The implementing agent conducted the development comparisons. A fresh agent assessed the [independent evaluation](Import-Final-Evaluation.md) without version labels. No human teacher panel or learner outcomes were measured. One run per version cannot separate all effects of implementation from generation variability. A change in the number of tasks, exact quotes or tokens is not itself a learning benefit.

The [architecture](../Import-Architecture.md) explains how originals, interpretations, accepted claims, authored requirements, criteria, examples, private keys, revisions and learner evidence fit together. Older subjects can continue using their existing material. The new study views do not grade the reader. A private solution does not automatically enter the Tutor briefing. Recall uses accepted course material and retains its own scheduling and assessment.

## Processing ledger

| Work | Requests admitted | Completed / failed | Reported input | Reported output |
|---|---:|---:|---:|---:|
| Development, including discarded work and completion | 706 | 706 / 0 | 4,331,282 | 828,731 |
| Reserved photographs, including the incomplete transfer | 47 | 47 / 0 | 268,124 | 44,610 |
| Complete held-out PDF, baseline | 327 | 327 / 0 | 2,776,847 | 487,147 |
| Complete held-out PDF, frozen importer | 163 | 162 / 1 | 1,445,972 | 253,758 |
| Incidental baseline Recall planning before pause | 16 | 1 / 15 | 13,460 | 119 |
| **Total** | **1,259** | **1,243 / 16** | **8,835,685** | **1,614,365** |

All 1,259 request IDs were distinct. The Knowledge ledger records a single ChatGPT connection, `gpt-6.1-terra` and `medium` throughout. The 1,243 importer request logs reconcile individually to their ledger entries, including the interrupted extraction. All 803 completed calls on instrumented builds also echoed the requested model and effort. The original implementation recorded only the requested settings. Its outgoing request builder sends both fields, but a provider echo for those historical calls cannot be confirmed. The separate automatic Recall planner did not create a bank.

These are Knowledge processing requests. They exclude the work of the reference and evaluation agents, software builds and any future tutoring. A failed request with no reported usage is counted as a request. Unreported token use and monetary charges cannot be inferred. No additional generation was funded on an alternate model or connection.

## Deployment and preservation

The prior release, source snapshots, worker logs, outputs, independent references and anonymous review records are kept in private, Git-excluded storage. The original source documents and private keys should never be committed. Recover a round with its matching source archive, owner-scoped output and original bytes. Use an isolated schema and file store for inspection. Never restore an old library over the current account to reproduce this comparison.

The Pi was updated through the repository deployment script. The script created a pre-migration backup. Additive migrations 0013–0015 retain the earlier graph and revision history. The deployed release `20261222T234129Z-b4f6a357bf48` matched all 182 backend deployment files. The [C21 policy](../../packages/backend/src/tutor-live-c21.ts), [brief](../../packages/backend/src/tutor-live-c21-brief.ts) and [live configuration](../../packages/backend/src/tutor-live.ts) matched the C21 tag and deployed copies. The experiment made no changes to any Tutor implementation file from the starting commit. The model for live voice remains GPT Live 1.2.

The Node 24 typecheck and build passed. The three migration hashes agree with the database journal and all 13 earlier migrations remain unchanged. The public status and readiness endpoints returned the deployed revision and ready state. The API and worker were healthy after the overnight interval. The package installation reported two existing dependency advisories. The lockfile was unchanged. Those advisories need a separate dependency review.

Xcode 27.3 built the iOS 27.0 target for Simulator and iPhone. The signed Debug build was installed on the paired iPhone 15 under the existing app identifier and version 1.0 (1). Its registered installation path matched the installation receipt. Physical device verification was limited to the installation and package inspection. The Simulator, signed in to the account, exposed the photo picker and reasoning controls in both light and dark mode after deployment. The experiment used explicit GPT-6.1 Terra medium requests. It did not change the account's default model for future imports.

**Delivery correction.** On final inspection a SwiftUI group that started empty failed to request study rows. Evidence sheets attached to a section could also close while loading. The iOS view now loads from its parent screen, shares the existing evidence sheet and waits for source data before reporting a missing passage. I verified the first tap, quote locations, page previews and study controls in the signed-in Simulator, using the authored edition in light mode and the generated one in dark mode. Both Tutor entry screens offered voice and text. The last wireless install succeeded after the phone reconnected. The delivered iOS source archive starts with `bd0a29c2b062` and the installed build's local debug library with `dc10358dcd56`. These display fixes left the frozen importer, C21, study data and anonymous evaluation exports unchanged.

**Library checks.** One transaction published only **AP Psychology Unit 3 — Handcrafted** and **AP Psychology Unit 3 — Generated**. The original bytes matched their staged copies under distinct private storage keys. The comparison found no differences in 732 passages, 1,725 entity versions and their current entries, 1,968 links, four revisions, 207 objective groups, 301 study records and one saved import. Only the displayed subject and file names and private storage keys changed. Existing subjects and learner activity remained unchanged. No experiment jobs were published. See the [four-session guide](Import-Tutor-Comparison.md) for a fair first use.

**Recovery.** The private archive index contains the source and output digests. The Pi retained a second copy of the experiment outputs and the backups from before migration and after delivery. After archive verification, the temporary containers, scratch directories and database schemas were retired. The account held no references to temporary source keys. The restore utility read the post-delivery backup, including the database and source files. No production restore was performed.

## Next decisions

1. **Keep a correct exception usable.** A statement about what is drawn can be mistaken for uncertainty. Distinguish the uncertain mark from the rest of the passage and expose the reason to a reviewer. Prioritize a correct reading that produced no usable learning goal.
2. **Preserve the geometry of a decision.** A sketch may have all its labels but lose the relative directions. Let a reader compare an interpretation with its crop. Evaluate transferred meaning, independently of transcription.
3. **Improve task independence.** A worked example should leave a meaningful decision for the next task. Check missing givens and duplicates across adjacent concepts. Preserve each prior assessment even if a teacher later combines two goals.
4. **Review before assignment.** An imported capability is a proposal. Review changed criteria, restrictions and evidence across versions before publishing them. No classroom management or automatic external enrichment was introduced.

Run the next development comparison on different material. Preserve this holdout and its findings as a record of the frozen build.
