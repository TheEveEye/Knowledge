# From an upload to a subject

**Implementation status.** This reference describes the running code. The [agreed design](Tutor-Experience.md#one-import-path-three-things-to-understand) calls for automatic objective preparation and assessment across all lessons. The current implementation still separates the two paths.

The default import builds a **study guide**. The learner reviews sections of the original and saves the ones they want to study. An eligible section can start a Tutor lesson immediately. Preparing concepts and learning objectives is a separate choice at import time.

| Record | What it identifies |
|---|---|
| Source | An owned original, its digest and the pages chosen for this reading |
| Passage | One segment within that source, with literal text or a transcription and available location and structure |
| Material | A section assembled from passages, including its purpose, corrections, protected parts and links |
| Import draft | A versioned proposal with passage coverage and review decisions |
| Subject revision | The saved selection, including any approved changes to the knowledge graph |
| Job | A worker operation with its own status, version, progress and recovery data |

A source can be ready while the import is still processing. A completed analysis leaves a draft in `review`. Only a successful commit makes it `saved`. Clients should check the draft after a save job finishes because a conflict can return it to review.

## Starting an import

All [API routes](../apps/api/src/library/routes.ts) below are relative to `/api/v1`. The owner comes from the authenticated session. The [intake service](../packages/backend/src/import-intake.ts) captures the funding, connection, model and reasoning selection. Repeating an operation ID with the same input returns the recorded result. Changing the bytes, page boundaries or analysis settings requires a new operation.

- `POST /subjects/:subjectID/imports/upload` accepts up to 25 MiB of binary data as `application/octet-stream`. The `x-knowledge-import` header carries base64-encoded UTF-8 JSON with the operation ID, title, kind, selection and optional settings. The response identifies the source, draft and job.
- `POST /subjects/:subjectID/imports` starts analysis from an existing ready, active source. It normally reuses installed passages. Set `rereadOriginal` for a new reading of a PDF or photo set. This creates a separate source with its own passages and citations while sharing the immutable file. A new guide from the original starts unselected.
- `POST /subjects/:subjectID/sources` accepts text, Markdown or PDF for local extraction alone. It queues no guide. A page requiring recognition can fail with `NEEDS_OCR`. The import routes require a selection and reject the retired `materialsOnly` field.

Omit `objectiveSelection` for a guide. Supplying it requests detailed analysis of the whole source and authorizes subsequent objective preparation. It must match the import selection or its [Tutor settings](../packages/backend/src/tutor-model.ts) on the same connection and funding.

### Reading part of a PDF

Pass `readingPages` with integer fields `first`, `last` and `total`. Count physical pages from one, including covers. Both endpoints are inclusive. Omit the field for the whole file. For example, pages 3 through 5 of a 40-page PDF produce passages numbered 3 through 5 and a preparation total of three.

The server stores the full PDF. Only the selected interval supplies page text, images and citations for this guide. A download still returns the complete original, which may contain answers. The [range checks](../packages/backend/src/reading-pages.ts) compare the job with the stored selection, verify the PDF page count during preparation and reject out-of-range passages on analysis. A mismatch stops the job. Reusing the passages retains the selection. Changing it requires a new reading. To prepare objectives from a partial source, reread the entire original.

## How the document is stored

The [file service](../packages/backend/src/files.ts) stores original bytes separately from PostgreSQL metadata and checks the length and SHA-256 digest when loading them for preparation. The reading limit is 300,000 characters. [Migration 0020](../apps/api/drizzle/0020_reading_pages.sql) stores the page interval and [0021](../apps/api/drizzle/0021_shared_source_files.sql) allows readings to share a file.

- Text and Markdown use UTF-8 or byte-order-marked UTF-16. The reader retains nonempty lines, heading and list ancestry, and recognized table headers and cells.
- The [PDF reader](../packages/backend/src/document-layout.ts) uses PDF.js positions for simple layouts. Scans, rotated pages and complex layouts can require a rendered page instead. The worker uses one reading per page.
- A photo upload concatenates up to 32 HEIC, JPEG or PNG originals in page order. The manifest supplies names and lengths. The server checks formats, byte boundaries and duplicate digests. The upload limit applies to the complete set.
- For [visual recognition](../packages/backend/src/document-vision.ts), Poppler or libvips renders a bounded JPEG in a temporary directory. The selected model receives the page inline. The image can include handwriting, answers and identifying details. Protection during study cannot redact the original recognition input.

The [passage contract](../packages/contracts/src/index.ts) keeps roles, parent references, cells, marks, uncertainty and machine descriptions separate. Regions use thousandths of the displayed page measured from the top left. They are estimates. A matching quotation verifies the stored transcription. Check the original to verify handwriting, symbols or geometry.

## Building the guide

1. The [material reader](../packages/backend/src/material-reading.ts) identifies structure and separates hints, answers and private work, including descendants of protected headings. A page with an empty reading gets an original-page locator and a warning. A locator supplies no premise.
2. The [guide planner](../packages/backend/src/study-guide.ts) numbers open lines and groups them into requests of at most 144 main lines. Nearby lines provide context for links. An unread page breaks the sequence, including neighboring context and heading carryover. A protected gap is marked without sending the withheld text.
3. The model proposes ordered section starts, titles, roles, attribution, a focus phrase, links and specific concerns. The server checks boundaries, references and titles. It builds sections from the stored passages and accepts attribution and focus only when supported by literal text. A warning can flag a calculation, definition, condition, contradiction, missing detail or uncertain reading. These checks cannot establish factual accuracy.
4. Assembly keeps required context distinct from related reading and comparisons. A link to shared givens can expose only the approved lines of another exercise. Incomplete tables and missing premises are flagged. An answer with no reliable owner stays protected and unselected. A partial PDF or unread page disables loose answer matching by number or proximity. If a range starts mid-section, the worker can withhold the opening fragment. Reread from the preceding heading to recover its context.

The resulting draft has `guide: true`, materials, passage coverage and review notes. Its graph entries and updates are empty. Similar wording can suggest a [related reading](../packages/backend/src/material-neighbors.ts) across imports. A suggestion grants no permission to quote that reading or use it as required context.

## Detailed analysis and objectives

With objective preparation enabled, the [import service](../packages/backend/src/imports.ts) extracts materials and proposed topics, concepts, facts and connections in batches. Each accepted result and its recovery marker are written together. Batch previews are provisional. The worker accounts for passages, compares proposals with the subject, checks support and link direction, and reviews inferred relationships separately. An exercise, response or key alone cannot establish a course fact.

The learner can request a source or connection recheck on this path. A guide uses direct edits. On save, changes to the subject or edited proposals can require fresh comparisons. A changed decision can reopen review. Protected field conflicts require choices against the current draft and subject versions.

After a graph change, [objective preparation](../packages/backend/src/objectives.ts) can queue for stale groups stamped with the new revision if authorization and funding remain available. It uses the Tutor model and reasoning policy. Some criteria can remain unresolved. [Teaching resources](Tutor-Educational-Resources.md) have their own versions. Saving materials alone queues no objectives. Recall has its own preparation command and funding decision.

## Reviewing and saving

Use `PATCH /imports/:importID/materials` with an operation ID and expected draft version. Send one edit or a guide selection of 1–2,000 distinct section IDs with explicit boolean choices. An invalid choice rejects the whole selection. Review can correct wording, regroup sections, check warnings, approve eligible diagram labels and repair links. A split derives the new section ID from its first passage. A join keeps the first ID. Required links follow the passages they reference.

A repeat analysis of the same source preserves saved boundaries, protected edits and deliberately excluded corrections. Additional sections start unselected. A correction accompanies the literal passage. Confirming a warning cannot erase uncertainty in the underlying transcription.

`POST /imports/:importID/save` requires a nonempty selection. The `prepareCommit` worker performs any model checks outside the final transaction. Under the subject lock it checks the draft version, revision, source availability, original text, prior material versions and links. Excluding required context can leave a section saved with missing context. One revision records selected material and approved graph changes together.

After save, `PATCH /subjects/:subjectID/materials` supports corrections without moving section boundaries. A learner can [support an amendment](../packages/backend/src/material-corrections.ts) to eligible prose or a table with a short, self-contained note from another saved file in the same subject. The reference pins the whole note's version and the cited passage. An altered or unavailable note can block dependent lessons. The original, earlier revisions and attempt history remain intact.

## What goes into a lesson

The [catalog](../packages/backend/src/material-catalog.ts) projects saved readings and available prepared resources. A concept citation cannot create a saved reading. Search uses current visible wording, including corrections, and can return a matching passage or a labeled partial match. [Evidence checks](../packages/backend/src/material-evidence.ts) can withdraw obsolete quotations from dependent claims.

Study, Tutor and Practice resolve the requested editions, sources and required links. Study can still show material that lacks a complete independent task. Practice separates the response from opened help. A [figure request](../packages/backend/src/material-visual.ts) checks the selected region, nearby content and source again after rendering. An unsafe image can be withheld while text remains available.

A [lesson from a reading](../packages/backend/src/source-lesson.ts) uses the selected passage or task as its focus. It has no grading criteria and grants no proficiency credit. The lesson book and Tutor use the same approved excerpts. Required evidence takes priority over optional comparisons. Oversized or ambiguous material may require opening Study or the original. Typed and Live sessions recheck pinned readings as the subject changes. A changed dependency requires reopening the lesson. An unrelated revision can refresh the saved revision ID.

During an eligible discussion the student can preview and [add one more reading](../packages/backend/src/lesson-consultation.ts) from the same file. It must fit in full without displacing existing material. The question and draft stay in place. A voice connection using the old selection must reconnect. The option closes at sign-off and is unavailable for an original question.

The student can revisit the conversation and available readings after finishing. Even an explicit check here is feedback on reasoning. This path has no marking criteria, proficiency update, gap recommendation or assigned next practice.

### Choosing a linked skill

When a saved file or section supports a verified skill, selecting it starts one objective with its own criteria. Tutor checks the link and both versions, then favors the selected passage over equally relevant examples. In review, a short passage can show the source of the goal if it still supports it. That passage alone cannot establish what Tutor said or what the student demonstrated.

## Cost and recovery

A guide normally needs one `document_reading` request per visual page and one `study_guide` request per group of open lines. Each allows one validation retry per invocation. Text extraction is local. Guide review and saving require no further model request. Detailed analysis adds extraction, comparison and verification calls, with possible further work at save and during objective preparation. A fresh reading can incur recognition costs again.

The [worker](../packages/backend/src/worker.ts) defaults to two concurrent jobs. Visual recognition and [guide mapping](../packages/backend/src/study-guide-worker.ts) each allow four outstanding units per job and share the worker's `IMPORT_AI_CONCURRENCY` limit, default four. Detailed extraction has separate scheduling. Use [import metrics](../packages/backend/src/import-work.ts) for request counts, token usage, retries, reuse and elapsed time. Concurrent stages overlap. A replay duration cannot predict provider latency or price.

- Poll `GET /jobs/:jobID`. Preparation counts pages. Mapping counts open lines and can preview up to five sections. Counters apply only to the current stage and phase.
- Accepted visual pages and guide groups can finish out of order. The worker serializes checkpoint writes and validates stored results before reuse. A lost lease prevents late publication. Source readiness and the next processing stage are installed together.
- Use `POST /jobs/:jobID/control` with the job version to pause, resume, retry or cancel. Temporary failures can retry automatically. Authorization, allowance or connection failures can block the job. Explicitly changing the selection on recovery applies to outstanding work and revokes the previous grant for automatic objective preparation.
- A cancelled initial import can resume while the matching draft and source remain available. Cancelling a recheck restores review. Discarding an unsaved draft removes its jobs and decisions. [Source cleanup](../packages/backend/src/source-lifecycle.ts) retains referenced originals and schedules file removal only after the last source releases the file. Use History to undo a saved import.

## Verification

With Node.js 24 and the workspace installed, run from the repository root in Bash or Zsh.

```sh
npm run build
node --test packages/backend/test/{document-pages,guide-gaps,study-guide,material-*,lesson-sources,source-lesson,visual-scope}.test.mjs
```

These tests exercise page boundaries, interrupted work, protected sections, corrections, search, figure access and lesson versions. For an end-to-end check with a disposable PostgreSQL cluster, follow the [offline import rehearsal](../tests/import-live/README.md) prerequisites and run `bash tests/import-live/smoke.sh`. It records and replays a scripted guide through the API and worker and checks the saved text under fresh source IDs.
