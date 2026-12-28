# Voice Tutor simulator tests

Run `npm run test:tutor-live` from the repository root. To focus on one or two cases, run `npm run test:tutor-live -- valid retry`. The command runs the notebook unit tests first. The simulator tests require a Mac with a signed-in graphical session, Xcode with an iPad Pro 11-inch M5 simulator runtime, macOS speech voices Daniel and Samantha, Node 24, the normal workspace dependencies and local PostgreSQL tools (`initdb`, `pg_ctl`, `psql`). Use a free loopback port 8088. If it is occupied, the command stops before launching the simulator. The test starts its own services.

The first run installs the pinned test-only WebRTC package in this directory and Xcode may need to download the app's dependencies. On this Mac the PostgreSQL 17 tools live in `/opt/homebrew/opt/postgresql@17/bin`. Use a standalone Node 24 distribution with native addon support. A typical run takes a few minutes.

## What the assertions cover

| Case | Intervention | Observable result |
| --- | --- | --- |
| `valid` | A learner asks to draw two carts in two transcript fragments. | One planner response, two colored carts, one visibility confirmation, the next answer includes the drawing. |
| `repair` | A letter passes through three people. The first proposed diagram puts a line off the page. | The validator asks for a repair. The second proposal reaches the iPad and the answer context. |
| `rejected` | Both proposals fail validation. | HTTP 400, a negative receipt, a blank page and no drawing attached to the answer. |
| `retry` | The planner asks for clarification. After the failure the simulator invokes the notebook button's action once. Both replacement plans fail. | HTTP 409 then 400, two unavailable outcomes and no false visibility. The scripted delays are 4.3, 7.9 and 10 seconds. |
| `delegate` | Tutor sends a client delegation after its opening question. | The tutor turn anchors the drawing. The next learner answer includes it without inventing a learner drawing request. |

Each case saves a full iPad screenshot and a JSON report in `.data/outputs/tutor-live/`. The report is written after the app has closed its voice connection and the server has shut down. A nonzero exit fails the run. Review the picture alongside the report. The pixel check looks for the fixture's blue and teal marks within the paper region. It can catch a blank notebook despite a positive app receipt. It cannot judge the correctness of the subject matter or every label.

## What runs locally

- [The runner](run.sh) builds the app with `TUTOR_REHEARSAL` in a simulator Debug build, a separate app identifier, and a fresh simulator. The ordinary app entry point, microphone permissions and audio device are unchanged in regular builds. [The simulator entry point](../../apps/ios/Knowledge/Cloud/TutorRehearsal.swift) accepts only the local API origin.
- [The fixture](fixture.mjs) creates a disposable account, subject, cited note, verified catalog entry and prepared lesson before the voice call. [The local script](local.sh) starts PostgreSQL on a private Unix socket, applies the real migrations and drops the temporary cluster on exit. The app signs in, loads the subject and fetches the lesson from the real API.
- [The peer](peer.mjs) negotiates a WebRTC call with the app, sends and receives synthesized speech and acknowledges client messages. [The media driver](media.mjs) uses local macOS speech synthesis. The learner track feeds a synthetic microphone. The Tutor track arrives over WebRTC. No physical microphone or speaker is used.
- [The test server](server.mjs) runs with a clean environment and disposable credentials. [The driver](session.mjs) intercepts the two provider requests inside this one test process. It answers the Live handshake locally and feeds scripted responses into the real structured output parser and board compiler. There is no forwarding to a remote model. Other fetches fail. No production service setting can enable this test path.
- The app receives timed transcript events over the data channel. It makes the real journal and illustration requests, lays out the SwiftUI notebook, and reports what it displayed. The driver checks the picture, delivery messages, authenticated diagnostics, subsequent answer context, spoken finish, database state and session close.

## Where a live evaluation helps

The script supplies the words, transcription, delegation timing and model proposals. It cannot measure whether a live model will hear the learner accurately, delegate at the right moment, create a sound first drawing or repair a specific invalid response. It starts at a prepared lesson and excludes imports, hardware audio routing, learner camera or page video, Pencil input and the separate post-lesson audio review. The retry case reconstructs a failure pattern. The original model proposals are unavailable.

For a new regression, add synthetic words, timings and expected actions. Make the assertion about the learner-visible result and what reaches the next turn. Keep real session content, recordings, credentials and model output out of source control. Use a short separately authorized live trial only for questions that depend on the actual providers. There is no automatic paid fallback.
