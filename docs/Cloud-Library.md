# Account-owned cloud library

PostgreSQL owns persistent study data. Original files live in the Pi’s private `knowledge_source_files` volume. Fastify handles authenticated `/api/v1` commands and interactive AI. The [worker](../apps/worker/) runs durable processing jobs. See the [API routes](../apps/api/src/library/routes.ts), [shared backend](../packages/backend/src/), [contracts](../packages/contracts/src/index.ts) and [iOS cloud adapters](../apps/ios/Knowledge/Cloud/).

After sign-in the app loads an account-scoped display cache. It never opens or uploads earlier device-local development libraries. The cloud cutover preserved accounts, sessions, volumes and migrations `0000`–`0002`. Subject and import chats remain session-only. See [library ownership on iOS](../apps/ios/README.md#accounts-and-library-ownership) for refresh and sign-out behavior.

## Ownership and contracts

`POST /api/v1/subjects` accepts an optional `course` value of `ap-psychology` (Unit 3) or `ap-physics-2` ([Unit 9](AP-Physics-2.md)). The [course builder](../packages/backend/src/course.ts) creates account-owned entries and a readable Markdown source for citations in the same subject creation transaction. Its text is generated course content. No student upload or import review is required. Archiving that source withdraws the evidence for the prepared objectives until it is restored. Omitting `course` creates an empty subject.

Native presentation is shared with the original iOS screens. Cloud adapters provide account-scoped chat, import editing, and Recall controllers rather than replacing the established sheets, floating composers, source previews, and study controls. Imports retain field editing, source rechecks, passage acknowledgements, and saved-suggestion undo through versioned, deduplicated server commands. Interactive Recall supports self-reported unknown answers, withdrawal of a pending answer, explanations, and question reports; AI calls remain outside transactions and completion is fenced by the request lease and session version.

Every persistent account-owned record references `knowledge.users.id`. AI-provider subject IDs and AI-connection UUIDs have distinct meanings; neither can establish Knowledge ownership. Application methods receive ownership from a database-validated Knowledge session. Request bodies cannot select an owner. Composite foreign keys constrain subject/source/import, graph endpoints, Recall targets/materials/sessions, revision ancestry, and related learning events to the same owner and subject.

The public contract uses lowercase UUID strings, ISO 8601 dates, plain JSON discriminators, explicit evidence references, and `/api/v1` versioning. It does not expose SwiftData models, device bookmark data, Swift-encoded enums, storage paths, or renewable provider credentials. Entity `fields` use the bounded server domain vocabulary, and manual edits accept only the appropriate kind's editable fields.

Collections of subjects, entries, sources/passages, imports, jobs, history, Recall sessions, and question banks use cursors. Source bytes are fetched separately through authenticated download routes. Model catalogs are provider-returned catalogs; operational summaries and bounded connection/usage lists are account-filtered.

iOS loads subjects, draft summaries, preferences and AI connection metadata through `/library`. Navigation fetches one repeatable-read `/subjects/:subjectID/snapshot` for the selected subject. Matching revision IDs allow reuse of the confirmed entries. Only the open draft can include its body. A client with a confirmed body can send `knownDraftVersion` to omit that body while refreshing metadata and selection. Checkpoints never leave the server. Progress events use a smaller job read. Reconnection and foregrounding still require a successful refresh. Account-scoped snapshots stay in memory and sign-out purges them.

| Area | Selected routes under `/api/v1` |
| --- | --- |
| Subjects/library | `/library`, `/subjects`, `/subjects/:subjectID/snapshot`, `/subjects/:subjectID`, `/subjects/:subjectID/entries`, `/subjects/:subjectID/entries/:entityID`, `/subjects/:subjectID/placements/:conceptID` |
| Sources | `/subjects/:subjectID/sources`, `/sources/:sourceID`, `/sources/:sourceID/passages`, `/sources/:sourceID/download` |
| Import drafts | `/subjects/:subjectID/imports/upload`, `/subjects/:subjectID/imports`, `/imports/:importID`, `/imports/:importID/batches/:index`, `/imports/:importID/recheck`, `/imports/:importID/save`, `/imports/:importID/changes`, `/imports/:importID/changes/:changeID/undo`, `/imports/:importID/chat` |
| Study guides | `/imports/:importID/materials`, `/subjects/:subjectID/materials` and its `/open`, `/figure`, `/sessions` and `/sessions/:sessionID` subpaths |
| Learning objectives and study | `/subjects/:subjectID/objectives`, `/subjects/:subjectID/objectives/prepare`, `/subjects/:subjectID/entries/:entityID/study` |
| [Tutor](../apps/api/README.md#tutor) | `/subjects/:subjectID/tutor/catalog`, `/subjects/:subjectID/tutor/sessions`, `/tutor/sessions/:sessionID`, `/tutor/sessions/:sessionID/readings` |
| [Practice](../apps/api/README.md#independent-practice) | `/study/activity`, `/subjects/:subjectID/practice/catalog`, `/subjects/:subjectID/practice/sessions`, `/practice/sessions/:sessionID` |
| History | `/subjects/:subjectID/history`, `/subjects/:subjectID/history/:revisionID`, `/subjects/:subjectID/history/:revisionID/undo`, `/subjects/:subjectID/decisions` |
| Processing | `/subjects/:subjectID/jobs`, `/jobs/progress`, `/jobs/:jobID`, `/jobs/:jobID/control` |
| [Recall](Recall-Question-System.md) | `/subjects/:subjectID/recall`, `/subjects/:subjectID/recall/materials`, `/subjects/:subjectID/recall/prepare`, `/subjects/:subjectID/recall/reset`, `/subjects/:subjectID/recall/sessions`, `/recall/sessions/:sessionID` and its `/answer`, `/assess`, `/advance`, `/undo`, `/finish` commands; target exclusion and exposure routes |
| Interactive AI/settings | `/subjects/:subjectID/chat`, `/ai/connections`, `/ai/connections/handoff`, `/ai/connections/:connectionID`, `/ai/host`, `/ai/models`, `/ai/usage`, `/preferences` |
| Recovery/operations | `/operations/:operationID`, `/operations/status`, `/events` |

Existing `/api/auth/*`, `/api/me`, `/api/status`, and `/api/ready` remain available. Mutating application requests require a trusted Origin as well as authentication. Library errors use `{code,message,requestID}` without internal database details.

## Transactions, versions, and recovery

Retryable commands carry a UUID `operationID`. A per-user operation lock serializes the command; its input fingerprint and confirmed result are stored in the same transaction as its effect. Repeating the operation returns the saved result. Interactive assessments reserve a durable, heartbeating operation lease before AI admission, so concurrent retries do not start another paid assessment; expired reservations can be retried after interruption. Reusing an ID for different input is rejected. The iOS client retains account-scoped operation metadata for uncertain network outcomes without storing an offline command queue.

Edits carry `expectedVersion` and stale input receives `409 VERSION_CONFLICT`. Save and Recheck also accept the AI selection the editor displayed. Conflict choices bind to the draft version, reviewed subject version, decision ID and exact field values. Undo choices bind to the subject version that produced their review. Pending saves keep their draft read-only until completed or cancelled.

The save worker reuses verified identity decisions when the draft, evidence, candidates and subject are unchanged. It rechecks affected groups and dependent inferences when needed. A different match, warning or selection returns to review. A newer subject revision also triggers comparison of affected non-concept records. Explicit and inferred links retain their different origins. Provider work happens before the final subject lock.

One transaction checks the subject head, validates the graph and original quotations, writes changed entities in batches, records the immutable revision and contributions, and enqueues Recall and any requested objective preparation. Protected edits and newer field changes require explicit choices. An unchanged verified save can finish without a provider request.

Semantic comparisons use server-defined pair IDs and a strict response object requiring every allowed pair. Coverage and proposed update references, fields, and supporting facts are validated inside the three-attempt structured-response repair loop; rejected responses enter the encrypted diagnostic store. Exhausted response validation or oversized contexts split into smaller comparison groups down to individual pairs. Split plans and accepted child results are checkpointed, so retry resumes unfinished work and valid older batch checkpoints remain reusable. Account, provider, cancellation, and lease failures propagate without splitting. A valid unresolved decision preserves both entries; an uncompleted comparison stops saving with its pair ID and retains the draft rather than pretending it was reviewed.

Undo preparation runs as a worker job. It preserves later changes and returns persisted pending decisions for conflicting fields. Its final revision and job completion share the lease-fenced transaction. Revision history is cursor-paginated, including timestamp ties.

### Recall submissions

Recall answers and assessments are durably appended before review. Learning events, all participating target schedules, optional independently verified extra credit, and session advancement commit together. Objective controls use the verified server answer key, including numerical tolerances; AI cannot override that key. Source evidence has stable identifiers, and adding evidence to unchanged knowledge preserves its memory state. Related reviews form one undo group. Undo restores memory only if no later participating target version changed. Changed or excluded material can end a session through an explicit Finish command while retaining saved answers. Progress reset clears current memory/exposure state and ends sessions while preserving append-only records and prepared banks.

When a presentation advertises `inlineAssessment`, the client can send the usual `/answer` body as `submission` inside a streaming `POST /recall/sessions/:sessionID/assess`. The two commands have distinct operation IDs. For session version N, the submission expects N and the assessment expects N + 1. A submission cannot accompany a dispute. The server commits the answer and sends a `saved` event with its version before invoking the assessor. Until that receipt arrives, retries use both original operation IDs. After it arrives, retries send only the assessment with its original ID. The separate `/answer` endpoint remains available.

With `deferUpcoming` enabled, the completion contains the version and session presentation. If the presentation sets `deferredUpcoming`, the client can display feedback immediately and fetch `GET /recall/sessions/:sessionID/upcoming?version=N` using the returned session version. The response includes that version and at most one eligible preview. A stale or failed read has no effect on the grade. Advancing always requires server confirmation.

The API starts one independent extra-credit check after the first assessment commits, only if the answer qualifies. The assessment receipt and feedback are available immediately. The check uses the session's selection and has a 12-second deadline from the initial save of the assessment. Closing the response stream does not cancel it. A replay returns the original receipt and reads the latest presentation without starting another check.

Confirmed evidence enriches the first assessment under the session lock. A `recallSessions` invalidation refreshes the UI without changing the command version or overwriting newer turns. If an award could consume a queued target, the deferred preview waits for the check. A non-skipped advance waits only for any remaining verification time before opening its review transaction. Skips, changed questions, disputes, and closed sessions cannot receive a late award. An interrupted API process can lose an outstanding optional check. The saved grade remains usable and there is no automatic retry.

Interactive assessment also supports an SSE result stream with heartbeats while reasoning, without exposing unfinished feedback. API request timeouts allow bounded large-file uploads and provider work. SSE update events are invalidation notifications. They contain resource IDs and versions, with periodic session checks. Every connection begins with a full invalidation, and the client refetches after reconnecting. Persisted job/status endpoints provide recovery independently of the stream.

## Durable processing and files

Workers claim PostgreSQL jobs with `FOR UPDATE SKIP LOCKED` under a short admission lock. Defaults allow two active jobs across queue consumers, with 60-second leases and 15-second heartbeats. Checkpoints and completion recheck the current lease under the subject lock; expired or disconnected workers cannot overwrite a newer owner. Subject deletion serializes against results and removes its jobs. Shutdown aborts work and returns owned leases to the queue; a killed process recovers through expiry.

Infrastructure failures use bounded backoff and five attempts. Capacity waits do not consume processing attempts. Authentication, disconnected funding, allowance, validation, and infrastructure failures remain distinct. Explicit Pause/Resume/Retry/Cancel controls operate on the server; signing out or closing iOS does not pause jobs. Accepted extraction chunks, reconciliation batches, source review decisions, topic assignments, and verified Recall banks remain checkpointed.

Independent extraction batches still start together. Within each worker, a shared limit applies to matching, source review, organization, save checks and learning objectives. Interactive requests bypass this queue. A waiting request rechecks worker ownership and funding before admission. Save jobs have priority with aging. Recall and objective preparation can yield after in-flight work is checkpointed. Provider limits and API allowances still apply.

### Uploads and storage

The combined upload endpoint accepts the binary source with a base64-encoded JSON `X-Knowledge-Import` header. The operation includes the source digest, subject, title, source kind and AI settings. The response identifies the source, draft and job. The same worker job stores passages and a plan together before starting extraction. Existing ready sources can still be imported separately.

Without an objective selection, the combined import prepares a [study guide](Import-Architecture.md). A PDF can include `readingPages` with the inclusive physical page numbers `first`, `last` and the file’s `total`. The server validates the selection against the uploaded PDF. The original remains complete. To choose another range from an existing source, request `rereadOriginal: true` with a new operation. This creates a separate reading and draft. Archival and cleanup must account for multiple references to the same stored bytes. Partial readings and objective preparation cannot be combined.

The [document reader](Import-Architecture.md) preserves nonempty lines, headings, bullets and passage locations. For readable outlines the worker uses PDF.js text positions. For a scanned, rotated or visually complex page, it sends a rendered image to the selected model. It keeps one reading per page. In the objective workflow, extraction batches target 4,000 characters including preceding context and at most 26 required passages. A heading can start a batch earlier. Original passages provide surrounding context and ancestors. Streamed names are provisional. Only accepted batches enter `import_batch_results`. Each result shares a transaction with the job’s recovery marker. The reviewed draft replaces the temporary rows after full passage accounting. Older inline batch checkpoints retain their original plan. A cancelled initial import can be retried from accepted work. Cancelling a source recheck restores the prior review.

Uploads are finalized with file and directory synchronization before being referenced by usable records. Supported sources are PDF, TXT, Markdown, pasted text and ordered photo sets, limited to 25 MiB and 300,000 characters per source. Standalone source upload does not authorize model work. Use the combined import command for photographs and scanned pages. A locked PDF must be unlocked before upload.

With `photoImportV1`, the combined endpoint accepts kind `images` and an ordered `photos` array of 1–32 entries containing a name and a byte count. The binary body concatenates those original HEIC, JPEG or PNG files in the same order. Keep the encoded header within 6,144 characters. The server verifies boundaries, checks formats and records digests. For an image set, `/sources/:sourceID/download?page=2` streams the second original after checking ownership. The default is page one. Never assume that untrusted image metadata proves the intended page was complete.

With `studyResourcesV1`, the concept study route returns the current revision, visible approved criteria and compatible study resources. It omits solutions and private diagnostic keys. Changing an example, changing a criterion and recording a learner attempt have different version and ownership consequences. See the [architecture and evidence policy](Import-Architecture.md). Existing library records, revisions, objective groups and schedules require no bulk regeneration.

Opaque storage keys never become public paths. Caddy does not mount or expose the source directory. Deleting a subject removes its immutable versions and redacts content-bearing deduplication receipts, while retaining opaque operation tombstones to prevent replay from recreating deleted data. It commits reference removal and a delayed cleanup record first; physical deletion rechecks references after the retention window. Abandoned finalized uploads are queued for cleanup, and old partial uploads are removed. A configurable disk reserve rejects uploads before they consume the final server capacity.

Backups take an exclusive PostgreSQL advisory lock shared with file cleanup. The [deployment guide](Backend-Deployment.md#operations) covers the database, sources and protected configuration. Restore them together to keep encrypted grants readable. Preserve both named volumes.

## AI funding and credentials

Each job/session captures funding, AI connection, model, and reasoning. Each admitted request additionally records a hash of its instruction policy. There is no automatic funding fallback. Resume retains captured settings; a separately labeled retry action can explicitly select a different configured connection/funding source for the next phase while retaining checkpoints. An API-funded import does not implicitly authorize API-funded Recall preparation when that role has no configured funding. Server API credentials are optional, mounted from a private file. API admission enforces a configured per-user UTC-day request allowance; its default is zero. Usage records include funding/model/status/token counts without prompts or answers in routine logs.

An open text Recall session can explicitly switch to an active ChatGPT connection via `POST /recall/sessions/:sessionID/chatgpt` on a personal self-hosted deployment. The versioned command changes funding without grading, resubmitting or deleting the saved answer. Voice sessions are ineligible.

For personal self-hosting, ChatGPT authorization occurs locally followed by an explicit authenticated handoff. The Pi has its own stable host UUID, encrypts grants with AES-256-GCM bound to the Knowledge user and connection, and becomes the sole refresh owner after confirmed handoff. Refresh and disconnection share a PostgreSQL advisory lock across API and worker. Refresh-token rotation is persisted before use. Disconnect immediately blocks associated jobs and cancels request admission; remote revocation is attempted outside the transaction. Failed remote revocation retains only the encrypted inactive grant and exposes an explicit Retry revocation action. Versioned operation results make uncertain disconnect outcomes recoverable.

The ChatGPT adapter uses streamed, non-stored Responses requests and the connected account's model catalog. Broader hosted ChatGPT access stays disabled unless the appropriate provider arrangement exists. See the provider's [self-hosted transfer flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms), [integration overview](https://developers.openai.com/siwc/token-sharing-open-source), and [request restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

Fresh ChatGPT credentials can serve concurrent requests without taking the refresh lock. Expired grants share one refresh per process and remain serialized across API/worker through the database; waiting for another refresh releases the pool connection. Admission rechecks connection ownership/status under a shared row lock so a concurrent disconnect cannot admit new work after cancellation.

## Import review and corrections

Study guides use a versioned material edit endpoint for drafts and a separate subject command after saving. Read the [import reference](Import-Architecture.md) for section selection, original quotations, corrections and sharing. The concept and graph operations below apply to the objective workflow.

The [import matcher](../packages/backend/src/import-matching.ts) uses a subject-scoped index, compact IDs and explicit source witnesses. It checks candidate claims, including selected draft and saved material. It validates direct pairs before resolving aliases and cycles across groups, preserves manual decisions and checks supporting evidence again after warnings and repairs. Reconciliation validates complete, unique batch-concept coverage inside the existing three-attempt repair loop and supplies missing/unexpected IDs as repair feedback.

Naming suggestions are optional during save; concepts without a suggestion retain their wording provenance normally. Pause/Resume controls fetch current job status/version before issuing a versioned command and inspect again on a status race. An already running retry is a no-op; edits and explicit funding/model changes retain their conflict-review requirements.

Import review excludes facts, connections, and placements whose required concepts or supporting facts are excluded or unavailable, cascading through dependent entries without re-including excluded material. Save requests and resumed save jobs repair older inconsistent selections and return the draft to review before committing. Source-extracted connections are selected unless flagged.

Uncited passages can be checked during matching. Source repairs are applied in order. Inferred links are verified after endpoint identities and evidence settle. A supported link needs original citations for every supporting fact, selected and unflagged dependencies and distinct endpoints. Duplicates, unresolved links and failed checks remain available for review. Review results carry fingerprints of their inputs, including selections and relevant saved warnings. Topic organization and inference checks can run concurrently.

The worker checks the direction of explicit `isA`, `partOf`, `influences`, `contributesTo` and `regulates` links against the original passages after source repairs. Both possible readings are shown without the stored arrow. The source and explanation must agree about the named subject, with a verified passage for each supporting fact. Disagreement or missing support excludes the link. A protected link is never silently reversed. The worker preserves exclusions, reuses unchanged proofs on edited drafts and retains the original endpoints on the import.

`POST /imports/:importID/recheck` defaults to the full review. The optional `scope` can be `directions` for all directed source links or `unresolvedDirections` for links still awaiting a verdict. With `directions`, an optional nonempty `connectionIDs` list restricts the review to those directed links in the owned draft. The command keeps version, selection, operation and active-job checks. Direction-only review skips extraction, source rewriting, matching and organization. Affected decisions are checked on Save. The completed job reports checked, confirmed, reversed and flagged counts for that pass.

Discarding a draft checks source references under the subject lock in the same transaction. A source is removed only when no remaining draft, saved/retired entity, immutable version/history, Recall state, learning event, pending decision, or other processing checkpoint uses it. Its passages and extraction jobs are removed and operation receipts are tombstoned. Original bytes enter the existing 24-hour, backup-coordinated cleanup queue after the deletion commits. Sources still referenced elsewhere are retained.

### Chat and history

Import chat cannot newly include flagged entries or flagged prerequisites; manual review controls retain that authority. Source review cannot clear a substantive passage without an individual fact citing it, an explicit passage assessment, and original evidence anchored to the material under review. Recovered facts retain distinct kinds and qualifications. Warnings about already-saved facts remain in `existingFactReviews`, with versioned manual acknowledgements at `/imports/:importID/existing-facts/:factID/review`. New fact warnings discovered during save return the draft to review rather than disappearing or committing silently.

The iOS import editor flushes manual changes before a chat request and holds the manual controls while that request uses the draft. Edit requests made during processing can defer until review without blocking progress questions. Deferred, failed, and cancelled requests are excluded from the context of new goals; retries retain their original operation ID and funding. Both chats can search source passages and retrieve specific segment IDs with original citation URLs. Subject chat exposes recorded review outcomes and filtered progress; recoverable tool failures are returned to the model for correction while cancellation and account/allowance failures propagate.

Revision details expose `isUndone`, the latest `undoJob`, and any `undoDecision`. History responds to server invalidation instead of abandoning undo after a fixed polling timeout, and active undo jobs are reused. Move/rename controls allow explicit review of the latest saved state before retrying a stale version. Topic expansion is stored per account and subject on the device. The 5 November 2026 parity fixes used the existing schema.

## Deployment configuration

Structured-response rejections are retained for operator diagnosis under the private source volume's `.ai-diagnostics/<user UUID>/` directory. Each file is encrypted with the existing AI vault key and bound to its owner and request UUID; it contains the rejected response, schema, bounded request context, policy hash, model, and exact validation error. Source download routes cannot address these files. Keep at most 100 records per owner and prune records older than seven days when recording another rejection. Ordinary container logs contain request identifiers and stage names, not note text or provider credentials. No diagnostic content is added to public job DTOs.

Apply the [pending migrations](../apps/api/README.md#database-and-migrations) for the release with the matching API and worker before updating the app. [0009](../apps/api/drizzle/0009_import_results_and_objectives.sql) introduced provisional extraction storage, objective groups and the `prepareObjectives` job. Document readings and study resources also rely on migrations 0013–0015. Migration 0019 stores material, [0020](../apps/api/drizzle/0020_reading_pages.sql) stores the selected PDF interval and [0021](../apps/api/drizzle/0021_shared_source_files.sql) allows multiple readings to reference the same storage key. Keep earlier migrations and database volumes intact.

Objective preparation runs only with a selection captured by the import or an explicit manual request. Switching the import’s settings clears the earlier automatic grant. A disconnected provider at Save leaves material available for manual preparation. The worker verifies proposed criteria using owned source quotations, checks the group’s revision stamp again before publishing and retains unresolved work for retry. Edits and undo invalidate affected groups. The concept map can read saved connections independently of objective generation. No learner mastery is inferred from import.

| Setting/secret | Default or location |
| --- | --- |
| Runtime | Node.js 24 for contracts, backend, API, worker |
| `SOURCE_DIRECTORY` | `/var/lib/knowledge/sources` in containers |
| `SOURCE_DISK_RESERVE_BYTES` | `536870912` (512 MiB) |
| `WORKER_CONCURRENCY` | `2` |
| `IMPORT_AI_CONCURRENCY` | `4` per worker, configurable from `1` to `8` for post-extraction work and objectives |
| `AI_API_DAILY_REQUEST_LIMIT` | `0`; configure explicitly to admit API-funded requests |
| `CHATGPT_SELF_HOSTED_ENABLED` | `false` in code, `true` in personal self-hosted Compose |
| AI encryption key | `.secrets/ai-encryption-key`, 32 random bytes encoded as 64 hex characters; mounted into API and worker |
| Optional server API key | `.secrets/openai-api-key`; enables the `ai-api.yaml` mount overlay |
| Knowledge authentication secret | Existing `.secrets/auth-secret`; unchanged and mounted only into API |

`init-secrets.sh` creates missing secrets once; deployment archives exclude them. Release packaging builds shared packages before applications and includes the worker. Readiness requires the release's migrations, and Compose separately waits for a fresh worker heartbeat. SIGTERM/SIGINT use bounded graceful shutdown. Application rollback keeps applied migrations and both named data volumes; rolling back to a preceding account-only release also stops the worker.

Authenticated `/operations/status` reports account-filtered queue counts/oldest timestamps, failed/expired lease counts, usage, configured limits, worker heartbeat, and source-volume capacity. Routine logs exclude source content, learner answers, and credentials. Jobs expose their own actionable status through authenticated APIs.

## Verification boundary

For local API, worker and database setup, see the [development stack](../apps/api/README.md#development). Check ownership, transaction boundaries, leases and recovery against the affected commands.

Compilation alone cannot establish account isolation, recovery after reinstall or job interruption, or provider interoperability. The app has no device-side processing fallback.
