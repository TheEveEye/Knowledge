# Knowledge API

Fastify 5, TypeScript, Better Auth, Drizzle ORM, and PostgreSQL. Node.js 24 is the supported runtime; `.nvmrc` records that major version. Dependencies are locked in the repository-root `package-lock.json`.

## Operational routes

| Route | Success | Dependency |
| --- | --- | --- |
| `GET /api/status` | `200`, with service, version, and source revision | API process |
| `GET /api/ready` | `200`, `{"status":"ready"}` | Database reachable and every migration bundled with this release applied |

Readiness returns `503`, `{"status":"unavailable"}` if those conditions fail. Neither route exposes credentials, database errors, hostnames, or connection strings. Replies are not cached. There is no `/health` route.

These endpoints report service health.

## Knowledge accounts

The account foundation provides PostgreSQL-backed users, linked identities, sessions, verification records, and authentication rate limits. `GET /api/me` returns the current user's profile or 401. Session inspection, sign-out, and revocation run under `/api/auth/`. Email/password sign-in and registration are implemented, with required email verification and code-based password recovery. Registration and recovery require configured delivery; verified users can sign in without sending an email. Apple and Google follow later. No development login bypass is available. See [email sign-in](../../docs/Email-Sign-In.md) for the real provider setup and endpoint contracts.

See the [account foundation](../../docs/User-Accounts.md) for endpoint contracts, credential handling, and migration steps.

## Development

From the repository root, with Docker running:

```sh
npm run dev:up
```

The command generates private local database, authentication, and AI-encryption credentials if absent, builds shared packages and applications, applies migrations, and starts PostgreSQL, the API, worker, and Caddy. The local API is available through Caddy at `http://127.0.0.1:8088/api/status`. The development override publishes PostgreSQL at `127.0.0.1:5433` and the API directly at `127.0.0.1:3001`.

```sh
npm run dev:logs
npm run dev:down
```

Stopping the development stack retains its named database volume. Never add `--volumes` to a shutdown command for data you intend to retain.

For host-based development, install Node 24 and run `npm ci` at the repository root. With the development database running:

```sh
DB_PORT=5433 DB_PASSWORD_FILE="$PWD/.secrets/db-app-password" \
AUTH_SECRET_FILE="$PWD/.secrets/auth-secret" AUTH_BASE_URL=http://127.0.0.1:3000 npm run dev
```

The host process listens on `127.0.0.1:3000`; its logging and database limits match the container. Use `npm run build` or `npm run typecheck` for compilation. These commands do not run tests.

## Database and migrations

- [The API schema](src/db/schema.ts) re-exports the shared backend schema. See the [migration journal](drizzle/meta/_journal.json) for the full sequence and [import storage](../../docs/Import-Architecture.md#how-the-document-is-stored) for page ranges and shared originals.
- `drizzle/` holds version-controlled SQL migrations, snapshots, and the migration journal. Generate new migrations with `npm run db:generate -- --name=descriptive_name` from the repository root, then review their SQL.
- The one-shot migration process uses the owner credential. An advisory lock serializes database migrations, and Drizzle applies pending changes transactionally and tracks them in its journal. Shipped migrations are immutable.
- The API connects as `knowledge_api`, a non-superuser role that cannot create roles or databases. It has access to application data and read-only access to the migration journal.
- Additional migrations can remain applied when an older compatible API image is restored. Readiness checks for this release's required migrations without requiring an exact match to the newest database release.
- Never use schema push, drop the database, or recreate its volume as a deployment shortcut. Production changes should remain compatible with the preceding API image during rollout.

The initial role bootstrap runs only on an empty PostgreSQL volume. Changing a credential file later does not rotate an existing database role's password; use an explicit coordinated credential rotation.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Listener; Compose uses `0.0.0.0` inside the container |
| `PORT` | `3000` | HTTP listener port |
| `LOG_LEVEL` | `info` | Structured JSON logging level |
| `APP_REVISION` | `development` | Release identifier returned by status |
| `DB_HOST` | `127.0.0.1` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_NAME` | `knowledge` | PostgreSQL database |
| `DB_USER` | `knowledge_api` | Runtime role; migration service uses `knowledge_owner` |
| `DB_PASSWORD_FILE` | Required unless `DB_PASSWORD` is set | Mounted credential file |
| `AUTH_SECRET_FILE` | Required unless `AUTH_SECRET` is set | Mounted session-signing and provider-token encryption secret |
| `AUTH_BASE_URL` | `https://knowledge.kiwiapps.dev` | Explicit public authentication origin; loopback HTTP allowed for development |
| `AUTH_TRUSTED_ORIGINS` | Empty | Additional exact trusted origins, separated by commas; no CORS configuration implied |
| `AUTH_TRUST_CLOUDFLARE` | `false` in code; `true` in production Compose | Trust edge-set `CF-Connecting-IP` behind the private tunnel origin |
| `EMAIL_AUTH_ENABLED` | `false` | Enable registration, verification emails, and password recovery with a real provider key |
| `EMAIL_API_KEY_FILE` | Required when enabled unless `EMAIL_API_KEY` is set | Mounted Resend sending key |
| `EMAIL_FROM` | `signin@auth.kiwiapps.dev` | Bare sender email on a verified sending domain |
| `EMAIL_DAILY_LIMIT` | `90` | Global application delivery budget per UTC day |

Database connections remain inside the private Docker network in production. There are no public database or API container ports; Caddy is the gateway. Authenticated study routes under `/api/v1` use the validated Knowledge user UUID. Social sign-in is deferred. See [cloud library](../../docs/Cloud-Library.md) for contracts, transaction boundaries, AI funding, storage, worker limits, and client behavior.

Request logging excludes query strings, headers, and bodies; error responses omit internal details. SIGTERM/SIGINT initiate graceful HTTP and database shutdown, with a bounded deadline.

Subject voice chat loads a credential-free WebRTC transport at `GET /api/subject-voice`. Authenticated, origin-checked `POST /api/v1/subjects/:subjectID/voice` validates subject ownership and accepts the captured chat selection, a bounded text history and SDP offer. The server fixes `gpt-live-1`, Marin, client delegation and `store: false`, and resolves only the selected funding credential. There is no fallback or automatic handshake retry. Client delegations use the existing subject chat endpoint with `voice: true`, the captured chat model/funding, and the same read-only retrieval tools and ownership checks as typed chat. That optional flag adds concise voice instructions without changing permissions. API-funded handshakes and backend model calls use the existing request allowance; voice duration/model billing remain separate. ChatGPT-funded Live is experimental and previously returned `401/no_matching_rule`. The standalone demo endpoints are removed. No migration is needed; deploy both API and iOS. See [subject voice chat](../ios/README.md#subject-voice-chat).

The root dependency override updates Drizzle Kit's legacy esbuild helper to a patched esbuild release. Development dependencies are pruned from the runtime image. Platform-specific optional PDF.js dependencies remain available for ARM64 PDF extraction. Required PostgreSQL and Drizzle runtime packages are direct dependencies.

## Independent Practice

[Migration 0016](drizzle/0016_independent_practice.sql) adds account-owned Practice sessions. The library advertises `configuration.practiceV1`. For local development, start the [development stack](#development) to apply pending migrations before launching the [Knowledge Local scheme](../ios/README.md#build-and-review) in the Simulator.

All paths below are relative to `/api/v1` and require a Knowledge session.

| Route | Behavior |
|---|---|
| `GET /study/activity` | Read recent sessions and ranked suggestions, optionally filtered by `subjectID`. This read never calls a model. |
| `POST /subjects/:subjectID/practice/catalog` | List current goals, pending concepts and resumable work in the requested topic or concept. |
| `POST /subjects/:subjectID/practice/sessions` | Generate and verify one new task. Supply the objective ID and version, AI selection, operation ID and optional scope, lesson, previous example, format or request. |
| `GET /practice/sessions/:sessionID` | Load the student view, saved answers, delivered help and feedback. Solution rules and review reservations stay private. |
| `POST /practice/sessions/:sessionID/edit` | Save, submit, retry, skip, open sources, plan or remove a revisit, or accept one eligible Recall review. |
| `POST /practice/sessions/:sessionID/turn` | Ask for help, check a saved submission, explain feedback or reconsider a disputed assessment. |
| `GET /recall/sessions/:sessionID/practice` | Look for a matching application after repeated reasoning misses in Recall. |

For a session start or turn, request `?view=session` to receive the confirmed screen alongside its receipt when the version still matches and the payload fits. The operation retains only its receipt. Fall back to the session GET if the screen is absent. A client can request an event stream for either command.

When `configuration.functionGraphsV1` is available, capable clients send `functionGraphs: true` on Practice starts. A request for `format: "function"` also opts in. This permits bounded curve definitions alongside the existing data graphs. Without either signal the generator excludes function plots. Streaming starts may send `progress` with `phase` set to `checking` or `revising`. These events carry no question, solution or operation receipt. Only `completed` confirms a saved session.

[PracticeService](../../packages/backend/src/practice.ts) checks ownership, source permissions and the objective proof before offering new work. Edits and turns use operation IDs and expected versions. Generation and turns share Tutor's cancellable command handling. The server persists a submission before assessment. An interrupted check can resume on the saved version. Revisions and reconsiderations preserve earlier responses and count as one opportunity.

The [workspace schema](../../packages/backend/src/practice-workspace.ts) bounds graphs, tables, models, excerpts, choices, ordering and written or numeric fields for every subject. [Generation](../../packages/backend/src/practice-design.ts) separates the visible task from private rules and makes a separate verification request. Exact answers are checked on the server. Open work can support several readings. The server revalidates the current source proof before committing generated results. A temporary provider outage during verification can use the second existing attempt to check the same draft. Reapplying a method to fresh evidence counts as practice. The designer and verifier must agree before the server credits transfer or full coverage of a criterion.

Tutor clients that support the same renderer send `workspaceControls: true` alongside `activityControls: true` when starting a lesson or requesting a visual. The server gives the client declarative data. Only the server defines the available tasks, validates answer shapes and records evidence.

Practice contributes [criterion evidence](../../packages/backend/src/practice-evidence.ts) to the appropriate goal version and source scope. Only Recall updates retrieval schedules. Accepting a single review rechecks the verified question, due state, recent exposure and reservations. It opens a one-target text session with no extra credit. See the [product flow](../../docs/Independent-Practice.md).

## Tutor

A saved [study guide](../../docs/Import-Architecture.md) supports a lesson without generating objectives first. The default import omits `objectiveSelection`. Send an explicit selection to request the full objective workflow. PDF intervals and shared originals require migrations 0020 and 0021.

Use the Tutor catalog to check the selected reading. Request `previewReading` for the book and send its `readingVersion` at start to reject a changed selection. An assessed lesson can instead preserve which section led to a verified skill. During a session, `GET /tutor/sessions/:sessionID/readings` returns the current reading. Ask for `?choices=1` or `?preview=<id>` separately. Only a versioned save with the reviewed selection and current draft can add an eligible passage. Neither preview nor save sends a Tutor message. The server validates ownership, source versions and lesson state again when teaching. See [the lesson flow](../../docs/Tutor-Experience.md) and [local import checks](../../tests/import-live/README.md).

[Tutor's model policy](../../packages/backend/src/tutor-model.ts) pins ordinary text inference to `gpt-6.1-terra` with `medium` reasoning. This includes objective and exercise design, independent verification, teaching, workspace changes, source checks and deliberate submissions. The connection and allowance come from the original selection. New voice contributions start no grading requests. GPT Live 1.2 handles the live conversation and video. Import extraction, Recall and subject chat retain their own models.

The optional [post-lesson audio review](../../docs/Tutor-Audio-Review.md) sends both audio tracks and current lesson context to GPT-6.3 Astra Low using the server API allowance. Migration `0018_temporary_tutor_audio` adds a nullable capture owner to the existing review metadata. The catalog signals `temporaryAudioReview: true` when new calls use process memory only. The session summary and review detail signal `retainsAudio: false` for those calls. `expiresAt` refers to the written review. Set `audioReview: true` only with consent at lesson creation. Send the resulting `recordingID` and a fresh `streamID` under `recording` on each voice admission. The stream ID must match the Live journal. The review spans linked goals. It uses one request per section of audio and publishes a single report after all parts succeed. Its observations can inform future course lessons without changing grades.

Migration [0024](drizzle/0024_diagnostic_audio.sql) enables retained diagnostic recordings only for the user selected by `KNOWLEDGE_TUTOR_AUDIO_OWNER`. Setting this to a Knowledge UUID makes the catalog return `diagnosticAudioReview: true` and `temporaryAudioReview: false` for that account. The same diagnostic flag on the session summary and review detail identifies encrypted recordings saved until explicit deletion. Their `expiresAt` sentinel is in year 9999. Existing records keep their own retention. Leaving the variable unset preserves temporary capture. See [retention, playback and analysis](../../docs/Tutor-Audio-Review.md#development-recordings).

For that account, a text start with recording enabled sends `audioReview: "onVoice"`. It reserves an ID for the first voice connection. If the lesson stays entirely in text, Finish releases the unused reservation and queues the ordinary written assessment. Any recorded call, including an interrupted one, keeps the reservation and its audio.

Migration `0010_tutor_sessions` adds owned sessions and append-only turns. The [service](../../packages/backend/src/tutor.ts) uses the authenticated library routes and the existing operation ledger. The subject, active objective version and its proofs are checked before teaching and again at commit. A change to the material can leave the old session available for review. Tutor has no write path to Recall grades, memory or scheduling.

Migration [0012_tutor_live_reviews](drizzle/0012_tutor_live_reviews.sql) holds historical background reviews. Keep that schema for old session recaps, corrections, outstanding jobs and user-confirmed retries. New voice sessions create no continuous or comparison-only review jobs. A recorded lesson can still have a separate [audio review](../../docs/Tutor-Audio-Review.md) after it finishes.

Migration [0023](drizzle/0023_tutor_lesson_profiles.sql) adds an encrypted assessment per completed course visit and its resulting plan. Earlier transcript-based plans in [0022](drizzle/0022_tutor_planning.sql) are isolated. For 0.5.x and 0.6.x AP Psychology and AP Physics 2 topics the [worker](../../packages/backend/src/tutor-planning-worker.ts) waits for the optional audio review. If recording was off, Astra 6.3 Low assesses that visit’s saved exchanges through the linked ChatGPT account. A missing, failed or revoked recording leaves a gap. Astra 6.3 Extra High uses the same ChatGPT account to interpret [written observations](../../packages/backend/src/tutor-lesson-profile.ts) and prepare future lessons. Planning retries once and reuses the saved assessment. A new lesson can start from the prepared course while a review is pending or unavailable. The [planning test](../../tests/tutor-live/planning.test.mjs) exercises the whole cycle with synthetic exchanges and a stub provider. Run `bash tests/tutor-live/local.sh --planning-test` after building.

A 0.6.x, 0.5.3 or 0.5.2 voice session on a prepared course topic with ChatGPT selected advertises `liveAdviser`. In 0.6.x and 0.5.3 the phone checks for a speaker change and sends a snapshot ending at the student’s last words. A snapshot ending with Tutor returns no note. The app can post its voice receipt, stream, board, task version, recent captions and up to three prior suggestions to `/tutor/sessions/:sessionID/advice`. The [adviser](../../packages/backend/src/tutor-live-adviser.ts) uses Astra 6.3 Low through that connection only. A successful response contains a private `note` or null. No speech or session write waits for it. The adviser has a ten-second deadline. Usage metadata follows normal AI accounting. The caption window stays out of the lesson record. Opt-in delivery diagnostics can include the suggestion sent to Live.

Session creation accepts `0.6.2`, `0.6.1`, `0.6.0`, `0.5.3`, `0.5.2`, `0.5.1`, `0.5.0`, `0.4.2`, `0.4.1`, `0.4.0`, `0.2.3`, `0.2.2`, `0.2.1`, `0.2.0`, `c21`, `baseline`, `experimental` or `c30` in the optional `voiceVersion` field. The iOS app defaults to [Tutor 0.6.2](../../docs/Tutor-Instructions.md#tutor-062) when available without a saved choice. Omitting the field on an unrestricted start retains C21 compatibility. Restricted lessons omit the field. The server stores the exact choice and preserves it across reconnects and guided handoffs. Older sessions without a version keep their existing Baseline behavior. The client cannot supply teaching text or change versions mid-lesson.

For 0.2.3, 0.4.x, 0.5.x and 0.6.x, the catalog and start request use the exact revision in `voiceVersion`. In the returned session settings and the voice admission response, `teacherVersion` identifies that revision and `voiceVersion: "0.2.2"` identifies the compatible voice protocol. Older clients can still decode the lesson. Clients should fall back to `voiceVersion` if the revision is absent or unfamiliar.

C21 restores the archived voice policy, opening and exercise guidance. The 0.2, 0.4 and 0.5 releases use `livePlan.record` for supported task context and a verified spoken sign-off for voluntary closure. This backend keeps the 0.3.0 assessment experiment outside the supported version list. A new Topic start can mark `introducePrerequisite` for a short introduction when a starting target lacks a current successful check or practice result. No extra inference or migration is required.

New objective jobs default to [criterion-specific resources](../../docs/Tutor-Educational-Resources.md). New unrestricted topic and gap lessons on 0.2.2, 0.2.3, 0.4.x, 0.5.x or 0.6.x pin the matching study edition and compact note. The JSON string in `livePlan.record` holds either an array of observations or an object with `observations` and a single `availableResource`. This replaces the preceding record on the same task. The resource is optional teaching material. Verifier reasoning stays on the server. An authored course can supply worked solutions in Live’s private reference. Existing jobs and lessons keep their original behavior.

A settled `liveRepair` with `learnerCheck` and `speak: false` can display one check. The next learner event may acknowledge it with `displayedCheckVersion`. The server reconstructs the question from its saved task. The optional `liveQuestion` displays a committed spoken follow-up on the current board and has no assessment or navigation authority.

| Route under `/api/v1` | Behavior |
|---|---|
| `POST /subjects/:subjectID/tutor/catalog` | Read current goals, pending concepts, recent sessions and supported practice suggestions. No inference. |
| `GET /subjects/:subjectID/tutor/activity` | Read private map activity for the signed-in student. Session counts and the most recent session link belong to the current objective version. Criterion observations come from the same recent window as practice suggestions. The response omits answers, work, transcripts and diagnostic events. |
| `POST /subjects/:subjectID/objectives/prepare` | An optional `conceptIDs` list limits preparation to 1–12 active concepts. If supplied, `topicID` must include them. Omitting the list preserves the original subject-wide command. |
| `POST /subjects/:subjectID/tutor/sessions` | Capture the selection, goal, source boundary and learning preferences. A normal topic or empty problem opens without generation. |
| `GET /tutor/sessions/:sessionID` | Get a consistent view of the current task, work, draft, recent conversation and observations. |
| `POST /tutor/sessions/:sessionID/turns` | Check the version and board ID before accepting edits or teaching actions. Only explicit submissions can produce a formal grade. Save, restore, return, finish, preference changes and disputed observations need no inference. |
| `POST /tutor/sessions/:sessionID/voice?dialogue=live` | Open paid `gpt-live-1.2` WebRTC. Optional `voiceOptions` accepts [voice, tone, speed and timing](../../packages/backend/src/tutor-voice-options.ts). Omitting it preserves Marin and medium response timing. The response includes the negotiated mode, a scoped `receiptToken`, and the server durations `planMs` and `admissionMs`. Add `&opening=live` for a short introduction and the prepared first task on a fresh lesson. |
| `POST /tutor/sessions/:sessionID/illustrations` | Prepare a supporting visual for a saved Live phrase. Send the operation ID, expected phrase version, receipt, stream, board, prompt, phrase ID and revision. An optional `parent` carries a sealed reference and current structured edits. Returns the presented board, work and reference without advancing the lesson. |
| `POST /tutor/sessions/:sessionID/live-events` | Journal a contribution from either speaker with its available evidence. Requires the receipt token, operation ID, expected lesson version, stream, phrase revision and task context. |
| `POST /tutor/sessions/:sessionID/live-events/revise` | Withdraw the current correctable contribution from active history and reopen it as an editable draft. The original turn remains in the audit history. |
| `GET /tutor/sessions/:sessionID/live-progress` | Read review counts and any current guidance without triggering inference. Review completion does not increment the lesson version. |
| `POST /tutor/sessions/:sessionID/live-reviews/retry` | After confirmation, queue eligible failed assessments for a finished lesson on the selected ChatGPT connection. Send `operationID`, `expectedVersion`, `connectionID` and the current `token` from `liveProgress.retry`. |
| `POST /tutor/sessions/:sessionID/next` | Confirm the offered `transitionID` at the latest `expectedVersion`. The `liveVersion` identifies the verified delivery or explicit choice. An intentional skip can use `guidedSkip: true` without `liveVersion`. See `resolveTransition` below for an unconfirmed move. |
| `GET /tutor/sessions/:sessionID/examples/:version` | Retrieve the question, board and work behind an active observation. The server verifies ownership and checks for corrections. |
| `GET /tutor/sessions/:sessionID/diagnostics` | Read capture status and unexpired events for the owning account. |
| `POST /tutor/sessions/:sessionID/diagnostics/settings` | Use `enable`, `disable` or `delete` with the current capture ID and an operation ID. The response includes the resulting status. |
| `POST /tutor/sessions/:sessionID/diagnostics` | Append a bounded batch of client events with a capture ID and stable batch ID. The server records its own decisions independently. |
| `GET /tutor/sessions/:sessionID/audio-review` | Read private capture status, calls, frozen evidence and completed runs for this lesson. |
| `POST /tutor/sessions/:sessionID/audio-review/markers` | Submit approximate device events for this recording and stream. End the batch with an ended event when voice stops. |
| `POST /tutor/sessions/:sessionID/audio-review/notebook` | Optional preflight at Finish for a collecting review with `notebookReview: true`. With explicit permission, send `consent: "shared-notebook-review-v1"`, `recordingID`, the pending Finish `operationID` and `expectedVersion`, and up to six `pages` with `sessionID`, `streamID`, `questionVersion`, `elapsedMs` and base64 `jpeg` (110 KiB each). The API keeps a sealed packet in memory for up to 90 seconds and can consume it once for that Finish. Continue finishing if this upload fails. |
| `GET /tutor/sessions/:sessionID/audio-review/:recordingID/audio/:streamID` | Retained recordings only. Fetch a closed call as WAV. Choose `track` from `learner`, `tutor` or `both`. Set `from` and `to` in milliseconds for a window of up to 90 seconds. |
| `POST /tutor/sessions/:sessionID/audio-review/:recordingID/replay` | Retained recordings only. Supply the current `revision` to request another paid run. The server rejects duplicate or stale revisions. |
| `DELETE /tutor/sessions/:sessionID/audio-review/:recordingID` | Stop capture and remove the recording, evidence copies and all its runs. The ordinary lesson remains. |

Start, turn, Live event, revision and next-goal commands support SSE for keepalives and a terminal receipt or error. They require a stable `operationID`. Replaying the same operation retrieves its receipt. Add `?view=session` to request a confirmed session alongside a successful receipt. This skips another round trip when the version matches and the view is under 384,000 bytes. Previews and draft saves always return a compact receipt. When a view is omitted or differs from the expected version, fetch the current session.

The session view advertises `naturalVoice` for eligible sessions. The new app checks support before opening voice and requires `natural: true` and a receipt token in the response. Clients omitting `dialogue=live` use the earlier delegated conversation path. Both paths pin GPT Live 1.2. The server never retries a voice handshake automatically. The opaque token authorizes [conversation writes](../../packages/backend/src/tutor-live-history.ts) for up to 12 hours within this learner's subject and linked lesson sequence. It is separate from authentication and the operation receipt.

A fresh Topic launch can specify `guidedTopic: true`. The chosen concept or objective anchors the first exercise. The [planner](../../packages/backend/src/tutor-topic-guide.ts) remains within the selected topic and sources, checks the next activity in advance and avoids returning to an equivalent claim. Learning evidence stays attached to its own objective and task. When Live asks the prepared question, `liveGoal.spokenVersion` identifies that turn. A [verified transition](../../packages/backend/src/tutor-guided-handoff.ts) keeps the conversation going without a second spoken prompt. Earlier steps stay accessible through `guidedTopic.earlier` on the latest session. A skip never establishes learning.

Eligible lesson views advertise `liveChannelID`. A client that configured that exact WebRTC data channel before the offer sends its ID as `dcid` in the voice request body. The API validates the ID before admission and sends it in `transport.dcid` to GPT Live. Clients using ordinary channel negotiation omit the field. The handshake uses one request in either case.

For a new exercise on any workspace, `&opening=live` can start with the topic, purpose, givens and first task. Clients receiving a split `livePlan` request `&plan=focused`. Deliver `openingPlan.focus` once as silent context on the first meaningful words from either side. The [plan builder](../../packages/backend/src/tutor-live-brief.ts) budgets the active goal and whole course excerpts ahead of optional teaching ideas. Incomplete support gets an explicit limitation. On reconnect, focus is already in Live's input. Bind held options to the connection, board and question. A task or connection change discards them. Clients using `plan=staged` still receive a combined `deferredPlan` for fresh openings.

On a fresh launch with `reuseOpeningPlan`, the phone can request `plan=local`. A `reusedPlan` response selects the plan already delivered to the phone. The server independently checks ownership, source proof, objective and revision. Reuse is limited to a pristine opening less than 15 seconds old. Otherwise the server prepares the normal focused context. The `workspaceIncluded` flag confirms the initial context already includes the current workspace, including graph coordinates or activity controls.

An eligible client receiving `liveIllustrations` opts into `workspace=live`. The [visual service](../../packages/backend/src/tutor-illustration.ts) checks the saved words and active task before and after generation. Simple edits can use native board data directly. Other requests use the lesson’s ChatGPT connection with no API-funded fallback. A sealed visual is scoped to the owner, subject, lesson, call, objective, episode, board and prompt. It expires after 12 hours. On a later learner event the optional `illustration` field identifies the supporting visual that actually appeared. Its values are givens. An invalid reference preserves the words and marks their context uncertain.

With `curveControls: true` on a new lesson, the [graph planner](../../packages/backend/src/tutor-math-visual.ts) prepares supported function plots alongside the current and upcoming activities. A clear visual request can set `requestGraph: true` on a live event. A request without a parent can return a signed `readyVisual` immediately. Otherwise the ordinary illustration endpoint also accepts `curveControls`. The server validates edits against the exact sampled positions in `drawing.track`. No client formula, solution or alternate domain is accepted. A point on a curve and a displayed value are givens.

### Tutor activities

Clients advertise `activityControls: true` at session start and on requests for supporting illustrations. During preparation, an exercise planner can supply an `activity` with a `ui` definition. The verifier checks whether the exercise is solvable from the cited material and whether the controls disclose the answer. Tutor can also design a board during a lesson. Existing exercises remain usable without regeneration. Older clients receive the established board types when starting new sessions.

The [activity schema](../../packages/backend/src/tutor-activity.ts) combines a fixed inventory of up to 24 pieces, up to 8 groups, optional directed or undirected links within each group and up to 4 choice, integer or text fields. Layout can be a cluster, ordered sequence or list. The service validates capacities, indices, links and field values. The iOS app renders native controls. Generated content has no executable code, network access or scoring rules.

`work.activity` contains only group membership in display order, edges and field values. A copy consumes unused pieces and preserves internal links. Moving a piece removes its former links. Live receives structured updates even without video. Rapid taps are combined, and the next typed or spoken turn flushes pending edits immediately. Full trays and matching counts are silent updates. They do not submit the work or start a question. An empty field, a displayed total or a copy alone cannot establish that reasoning. A later explanation can complete a partial observation only for the same unchanged construction.

On a checked grouping exercise, the service keeps the expected groups privately with the assignment. It derives these from the verified quantities, including unused pieces. It compares unordered groups and their contents, so moving a complete model to other slots leaves the result intact. The optional links show the learner’s model and do not establish geometry or bonding.

The lesson and spoken instructions share the same activity requirements. Count-only exercises do not require links or a particular arrangement. When an activity also asks for an explanation, the construction and the explanation provide separate evidence.

A clear request to check a model can present the saved arrangement even after an interrupted conversation. The service binds it to the same task, stream and work revision. An exact grouping check needs no model call. It can establish the construction when the criterion consists entirely of that construction. Other criteria still need interpretation or reasoning. A pause, an intermediate edit, an ambiguous request or an obsolete model cannot stand in for the presentation. Only an actual, verified spoken transition can open the next task.

Repeated checks of the same verified arrangement within one exercise count once. Preserve the board, episode, work, stream and criterion for a later explicit check. Matching an arrangement cannot prove an unseen explanation.

Activity diagnostics distinguish an adapted exercise from an authored layout. A supporting visual records its origin when ready. The device records visibility separately, with the same board identifier. The app logs a board delivery receipt when Live acknowledges every chunk of a revision. This indicates delivery only. The transcript is the separate record of what Tutor said about it.

### Tutor formula and reaction boards

The shared board accepts short delimited LaTeX in its instructions, selectable items and table text. The original source is preserved in the task and work. Only the iOS client typesets it. Spoken prompts and graph controls stay in plain language.

With `stepControls`, a [walkthrough](../../packages/backend/src/tutor-progressive.ts) can return a visible prefix of up to six lines with `progression.index`, `progression.count` and one blank response field. The remaining lines stay inside the sealed illustration reference. A request with `advanceLine` must present the current reference and work. A learner may ask for the next line as help. A tutor-initiated reveal requires an attempt on that exact visible step. An explicit check can submit the learner’s entry against its displayed question. Edits alone do not submit an answer.

A requested formula or worked demonstration can use a reference without `progression`, a blank field or a follow-up question. Supplied target IDs stay inside the sealed reference. The server binds help when a matching learner turn identifies that visible sheet. Generating the reference alone changes no evidence.

For a [supported polynomial secant graph](../../packages/backend/src/tutor-secant-steps.ts), the server can prepare the walkthrough from the exact graph data as part of the live-event receipt. Other walkthroughs can use the lesson’s connected model. In a text session, `canShowStep` permits a `showStep` turn on a supported graph. This turn reveals one line without inference or assessment. It preserves the original graph and its edits for `restore`. Later lines count as assistance. The app displays earlier entries beside their lines. They stay separate from the current answer and are never submitted for a grade by revealing a step.

A one-row table with a `→ ` prefix on the first product heading represents a [balance exercise](../../packages/backend/src/tutor-reaction.ts). Each column names a distinct neutral species, with one to three species per side and five total at most. Coefficients are integers from 1 through 12. The server verifies that at least one solution is possible within the control range. The learner receives the element counts per species and can edit only the coefficients. The current equation and computed totals are context for feedback. The initial solution is never sent. This checks atom conservation only. Charged species, reaction feasibility and molecular geometry are outside its scope.

The [graph sampler](../../packages/backend/src/tutor-graph-ink.ts) computes optional `graphInk` from saved normalized strokes. It interpolates within segments, skips ambiguous crossings and can compare heights on either side of a visible line’s zero. It never infers a formula. The phone may share these readings with Live only for the matching visible graph during board video. A learner event can supply the matching `sharedBoardID` to record which work the learner shared. Supporting graphs use bounded `visualInk` coordinates checked against the signed illustration and axes. Measurements are reference context only. Freehand marks cannot independently demonstrate or disprove a skill.

On a confirmed request to return, `requestPrevious` can attach a saved workspace as `readyVisual` to the live-event receipt. The server selects the previous board within this exercise or the same guided session. The current task and grading targets stay in place. Restoring the board alone supplies no evidence of learning. No image or lesson generation runs on this path. Following a system audio interruption, an explicit new voice request with `opening=resume` supplies the saved context and a single continuation instruction.

Each eligible live event can include up to eight `visualOutcomes`. A receipt names the exact requested phrase and revision on this stream and exercise. The app reports `shown` after layout, `unavailable` on failure or `cancelled` on supersession. These outcomes resolve display requests independently of academic evidence. A valid final sign-off can proceed past a missing display receipt while unresolved teaching needs and remaining objectives still apply.

An explicit learner request for an [overview](../../packages/backend/src/tutor-overview.ts) in an eligible Topic lesson can use the existing `illustrations` route. The service loads verified quotations under the active subject, topic and objective sources only when asked. It declines restricted sources and required-only scope. The structured response uses a sealed `table` with two to six rows. Each row cites a supplied note and pairs a distinction with a short situation and observable result. A missing required member, duplicate example or invalid row prevents display. The first version recognizes explicit English requests. Generation requires a selected ChatGPT connection. The app sends its reference with a learner turn only while the confirmed table is visible. Hiding it preserves prior help on that task.

The [teaching check](../../packages/backend/src/tutor-live-focus.ts) derives `liveFocus` from current-task speech in conversation order. A conflict with the [assigned givens](../../packages/backend/src/tutor-exercise.ts) can return the conversation to the displayed question. A transcript repair corrects the opportunity. A voluntary self-correction or supported answer can settle the exchange without requiring another case. Acknowledgments and standalone audio repair requests supply no evidence of learning. A learner can still explicitly skip or finish. A verified recap and sign-off on the final objective may leave extra practice graphs unused after a checked construction or a positive observation.

For legacy jobs the [review worker](../../packages/backend/src/tutor-live-worker.ts) uses an empty PostgreSQL notification to wake after commit. The durable queue, leases and session ordering remain authoritative. Periodic polling covers missed notifications and disconnects. Older review records can carry `timingMs`. These assessments stay out of current teaching and resource selection.

At a proposed handoff, the service can hold a genuinely unfinished step, required explanation or verified conflict. It never waits for a pending review. A supported success can settle a task without establishing independent proficiency. An explicit skip, a confirmed delivery and a change to a separate agreed practice task remain distinct actions. Recovery can supply the missing verbal question directly. A spoken switch still requires a verified match to the reservation.

Release at most one held option per contribution. `transition` is the proposed next exercise or invitation, `synthesis` is a connection to earlier work, and `application` is a checked case for the current skill. Reconnect uses `heldTransition`, `heldSynthesis` and `heldApplication` where applicable. A request for another example can use the current skill’s case while keeping the next task on the phone. No option independently authorizes a grade, a new objective or a finish.

The spoken handoff preserves a bounded introduction separately from the next question. The [support tracker](../../packages/backend/src/tutor-live-support.ts) retains prior help and distinguishes feedback on the preceding objective from information about the next one.

For earlier sessions the finished view may include `partialObservations`. Each describes what the learner demonstrated and what remains open. Send `challenge.part: true` with its version and criterion to withdraw one. The `developing` status is conversational evidence only. `originalApplications` identifies independently applied criteria in a recognition.

For older teaching policies `liveCoverage` can identify a remaining distinction. It uses current teaching evidence. No new reviewer guidance accompanies a voice turn. The device treats `liveAdjustment` as a silent suggestion and drops it when the learner, task or conversation changes.

A finished review can include `applications` with `targetSessionID`, `topic` and `recognition`. These link the learner's current use of an earlier idea to a verified rubric. A link can show just one part of a skill. To remove an individual link, challenge its version and criterion on the session containing the answer and include `challenge.targetSessionID`. Replacing the underlying answer invalidates all its applications. These are conversational observations and cannot establish formal transfer.

When the grouped review recommends another step, `nextPractice.sessionID`, `objectiveID` and `conceptID` identify the exercise to continue. Use that session ID for `continueFrom` and preserve the original source scope. Wait for outstanding reviews before offering the follow-up.

The [topic planner](../../packages/backend/src/tutor-topic-guide.ts) limits each outline to the starting objective and up to three related ideas. A reserved exercise has a stable `liveGoal.transitionID` tied to the source task, episode, board, objective versions and next board. The client sends `releasedTransitionID` on tutor phrases only after releasing that exercise. The [matcher](../../packages/backend/src/tutor-guided-handoff.ts) checks participation and timing separately. It allows a short introduction, bounded equivalent question frames and clear announcements of the released activity. The [speech matcher](../../packages/backend/src/tutor-spoken-math.ts) preserves the order of numbers, signs, units, powers, operators and conditions. An ID or a delegation alone grants no permission to move.

An apparent change of task leaves the destination of new replies uncertain until the task is confirmed. The stored boundary survives transcript trimming. A verified delivery retains the original stream, phrase revision, end time and version in `liveGoal.delivery`. A later write can confirm that delivery while the task is unchanged. The phone suppresses repeated recovery cues for the same change.

After confirming a spoken verbal objective the same transaction can [link held answers](../../packages/backend/src/tutor-transition-review.ts) whose question, timing, stream and revision are verified. The new session starts at version `1 + recovered`. A pointer to the origin lets the audio review identify the right goal without duplicating the transcript or substituting a later display. An uncertain match, withdrawn contribution or unsupported visual cannot create a link.

In 0.2.2, 0.2.3, 0.4.x, 0.5.x and 0.6.x, the [wording check](../../packages/backend/src/tutor-transition-language.ts) accepts one narrow relocation of “then” around a repeated subject in the released question. If a change stays ambiguous, only a session advertising `canResolveTransition` accepts `resolveTransition` on `/next`. `current` restores the task in the same episode. `next` presents the canonical reservation without carrying a disputed answer. Both require the current version and exact transition identity. Refusal, a superseded offer or an intervening correction can invalidate the choice.

An unanswered exercise can lead to another plain question only when the previous task was spoken on the same stream and the complete reserved question follows in order. An intervening request to wait, a partial match or an uncertain handoff cannot authorize that change. A later hint or rephrasing cannot restore assessment under the old objective. The move itself produces no learner observation.

An offer with `requiresBoard` uses a short spoken transition. Its next question belongs to the confirmed board and the client presents it after installation. This also applies when moving from a graph to a verbal task via `liveGoal.bridge`. When the full verbal question was already spoken, adopt it without repeating it. With `withinGoal` the same session advances one version to a new board and evidence episode. A different objective starts its own linked session.

`liveTaskPending` protects unfinished work from an unsolicited sign-off, even when the next exercise is temporarily withheld. A `liveRepair` belongs only to the matching contribution receipt, stream, board, prompt and lesson version. Give an open question silent context only. After a dangling announcement or premature close, the phone may request one spoken correction after confirming the context and quiet audio. The learner can always finish explicitly.

The [session arc](../../packages/backend/src/tutor-session-arc.ts) is derived for each session view. It reports an outcome, the current teaching phase and an optional checked preview. A completed guided review includes ordered `sessionArc.goals` for the verified sequence of sessions, including skipped, changed, pending and unassessed goals. A short summary, up to two highlights and a next practice suggestion remain available separately. A subsequent correction or a late result can change the review. No extra inference runs to display the summary.

`sessionArc.invitingQuestions` holds the conversation open during the final invitation. Treat consecutive tutor fragments as one turn. After an invitation, a learner's follow-up and the tutor’s immediate answer leave room for another response. An explicit stop takes priority. Only a matching terminal tutor turn can supply `sessionArc.closeVersion`. A `closingCue` can supply a private reference for a conclusion on earlier policies. Neither authorizes a grade. Reopening or polling an old session cannot trigger a finish.

An unconfirmed topic change can leave attribution unresolved. Closing in that state requires the matching invitation and farewell, a clear decline and uninterrupted timing in the same stream. A question about permission to close leaves the lesson open. A direct statement such as “You can close the session” authorizes finishing.

The [question selector](../../packages/backend/src/tutor-live-question.ts) keeps the last actual task through hints and brief acknowledgments. The [journal](../../packages/backend/src/tutor-live-history.ts) retains question and context versions for corrections. A revised caption keeps the original work and help, and can invalidate an earlier attribution. Old sessions can still supply an immutable snapshot from a saved comparison row.

An uninterrupted tutor phrase may carry up to eight `acknowledgments`, each with `text`, `startMs` and `endMs`. They remain part of the transcript and never trigger learner actions or assessments. If the question was already sent in pieces, only a short acknowledgment enclosed by the same spoken question on one stream can bridge them. Each participating version is recorded.

Live transcript fragments and contributions typed during a call enter ordinary lesson history even with diagnostics off. For a current learner turn, `payload.speech` stores the question, context and answer versions, available help, timing uncertainty and any confirmed supporting reference. The existing journal fields identify the board, prompt and work. A delayed handoff never supplies new learner words. Camera and photo content stays outside this journal.

`confirmationOverlap` identifies an otherwise clear explanation whose last packet coincides with a short tutor acknowledgment. A late conflicting revision can retire the earlier interpretation.

An ordered learner phrase with one brief overlap at its end can include `clearPrefix`. Its `length` counts UTF-16 code units delivered wholly before `beforeMs` on that stream. A complete prefix can be kept separately while the uncertain tail stays in the record. Any clues remain attached.

The final learner phrase flushed on disconnect may include `endedWithConnection: true`. A new Live receipt can bind a continuation to that exact saved turn. The continuation must start within 30 seconds of the new stream and reach the server within two minutes of the original save on the same unchanged task. Both fragments and the original help stay available. Correcting a caption replaces its suffix.

An uncertain tutor phrase may include `cleanTail`, a verbatim sentence suffix after overlapping speech. `cleanTailAfterMs` marks the overlap boundary. With 0.2.2 and 0.2.3, a complete direct question without a question mark can anchor a subsequent answer only with corroborating timing and a separate sentence boundary. Preserve the original transcript and earlier help. These fields cannot authorize a task change or clear uncertainty in the learner’s own words.

The [legacy worker](../../packages/backend/src/tutor-live-worker.ts) processes previously queued reviews in session order. It verifies the original objective, source proofs, selection and ownership before inference and publication. Existing jobs and explicit retries can still use `tutor_live_assessment` through the selected ChatGPT connection. The worker has no API fallback. The voice connection and optional post-session audio observer use the server’s API allowance.

An expired lease before inference can be reclaimed. A failed or interrupted assessment after dispatch can leave a review `unresolved` without replaying the provider request. The saved answer survives. Stale reviews can be `ignored`. Replaced and withdrawn reviews lose their effect on progress. A valid late result can inform the original goal after a topic change, but cannot change the active board or initiate speech.

`liveProgress.pending` counts this step. `earlierPending` on the progress endpoint counts prior linked steps. `liveProgress.unresolved` and `issues` cover the verified chain and group failures by session and reason. Older failures can have an unknown cause. Only a full, current review with no checks pending can offer `retry` with a count and a batch token. The server verifies the token again under lock and returns `queued` in the receipt. A changed batch requires a fresh review. Worker preflight rechecks the saved task and sources. Opening a review or changing accounts never resubmits speech.

Each task declares its target criteria and the subset that structured work alone can demonstrate. The match is checked against the task that was visible before the response. A `connections` board starts with two to six named ideas. Its work has a `links` array containing up to twelve distinct, directed pairs of zero-based item indices. A `diagram` has fixed edges. Only an offered construction can support a conversational note without a substantive quotation. Formal checks remain separate. On a continued explanation, one additional exact quote may come from the immediately preceding unfinished exchange on that same task.

The [graph renderer](../../packages/backend/src/tutor-plot.ts) accepts bounded function families and numeric coefficients. It calculates tangents and clips separate paths at the viewport and discontinuities. The session view and historical samples expose `drawing` with paths, labels, motion constraints and annotations. Stored work contains coordinates. The server validates fixed coordinates on every edit. A reviewed opening may reserve up to two independently checked graph cases.

For return visits, [graph variations](../../packages/backend/src/tutor-graph-variants.ts) use numeric data from compatible English exercises. The planner checks the new prompt, visible geometry, grid and any private completion rule together. If no safe variation matches the priority criterion, the original checked activity remains available.

On a curated graph with `acceptsConstruction`, a voice client can attach `sharedGraph` with its stream ID and live receipt to a released edit on `save`. A matching line preserves the points and construction state without invented speech or a background grading request. Other edits remain drafts. Reasoning beyond the construction still needs a separate demonstration. Model-generated exercises cannot supply the private completion key.

The teaching model can request one bounded change on a board. `addStep` appends a step or equation line, `addRow` appends one table row and `revealSlopes` uses the current graph coordinates. The server validates the revision, preserves existing edits and blocks layout changes that would move content under handwriting.

A new Problem sends an empty question and null topic, concept and objective IDs. It opens without a teaching call. The first typed or spoken question selects a goal within the requested sources. Older clients may still pass `askByVoice`, `graph` and `sketch`. A follow-up can pass `continueFrom` to reuse the previous lesson’s objective, source boundary and recommended criterion with a fresh task. The server verifies ownership, subject and prior objective before teaching.

During objective preparation the existing plan and independent verification requests can also produce a first activity. The activity must pass its own review, evidence, geometry and target checks. Omission or rejection leaves the approved learning objective usable. A new task has no grade or recorded assistance. Existing objective signatures, source checks and Recall scheduling are preserved.

An operator can explicitly call `ObjectiveService.prepareActivities` for up to 64 selected concepts and a chosen preparation connection. This queues a separate preparation job and uses that connection's allowance. Pass `fillMissing` as the final argument to skip fully prepared goals and keep existing verified material. The worker drafts up to six exercises at a time and sends valid candidates for independent review. It checks the current revision, source availability, group stamps and the exact approved goal before publishing. Approved prompts and [teaching ideas](../../packages/backend/src/tutor-material.ts) are keyed separately by the complete goal proof. The worker discards the verifier's solutions. Existing sessions retain their original tasks and proofs. This operation has no public route and never runs on session start.

[Structured teaching](../../packages/backend/src/tutor-teaching.ts) and Live share the [teaching principles](../../packages/backend/src/tutor-reasoning.ts). For `/turns`, the server selects legal moves, targets, board actions and response fields before inference. Plain exchanges can use `tutor_exchange`. The server binds the entire short answer to the checked objective and selects a later practice option separately. Explicit submissions keep the assessment fields. Restricted sessions keep independent source verification. Both paths validate the proposed evidence, edits and citations before committing.

Each generated board has a strict format for its kind. Explicit requests can narrow the format to a single surface. The server restores the standard arrays and defaults before validation and persistence, so the client and saved lesson retain the same board format.

For Tutor, each `ai_validation_rejected` service log includes a fixed `reasonCode` and the individual model request’s `elapsedMs`. Codes such as `RECOGNITION_MISSING`, `INVALID_CITATION`, `WRONG_TARGET` and `REPEATED_QUESTION` help identify costly retries. Unclassified failures use `OTHER`. These fields contain no lesson content, validation messages or student identifiers. They leave optional session diagnostics and retention unchanged.

For delegated teaching actions such as a board request, the iOS client uses `preview: true`. The server checks the proposed move, citations and targets, then returns an encrypted three-minute proposal without advancing the session. A second operation carries the same fields and proposal. This commits the reply without another model request. Ordinary Live discussion bypasses that preview. Tentative conversational observations are reversible and guide practice without changing grades. Only separate blocking episodes for the same criterion and objective version can suggest a gap. `later` suppresses that suggestion on unchanged evidence across devices.

A probe is bound to the single criterion it investigates. Only the direct follow-up to that probe can support a tentative difficulty, and the reply must help with that same obstacle. Changing steps replaces the current targets, including when a step has none. Ending a problem clears assessment permissions. Support history stays scoped to the current problem, including the criteria covered by any passages the student opened.

For a delegated voice turn, an interruption during a correction can restore the prior confirmed answer via `restore` with both `interruptedVoice` and `undoCorrection`. A deliberate edit of that delegated turn uses `interruptedVoice` alone to reopen the question. A rollback is version-bound and retains at most one previous correction state. Ordinary Live transcripts use the separate revision route above.

Migration `0011_tutor_diagnostics` adds optional capture metadata and an encrypted, owner-scoped batch table. The API requires explicit enablement. The iOS prototype sends `diagnostics: true` for each new session unless the learner turns it off in Session options. There is a 3 MiB cap per session. Final uploads have a two-minute grace period measured from the finish event. Reviewing work never extends that window. The API filters expired events immediately and prunes them at startup and hourly. The backup archive excludes ephemeral diagnostic rows and retains the schema and ordinary lesson data. Deletion revokes the capture ID, so a delayed upload cannot recreate a deleted log.

Tutor captures the chat model for reasoning. An unrestricted lesson can offer supplementary explanations. A nonempty `sourceIDs` selection limits the eligible goals, requires citations and a separate support check before the app displays a result, and disables live speech. Preparing objectives, generating a response and creating a voice connection consume the corresponding allowances. Voice duration and video are billed separately by the provider. See [the Tutor vision](../../docs/Tutor-Experience.md).

See [backend deployment](../../docs/Backend-Deployment.md) for the Pi, release scripts, and Cloudflare setup.
