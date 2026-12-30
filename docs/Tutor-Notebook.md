# Tutor’s shared notebook

One exercise can use several pages. A page can change as a conversation unfolds. For instance, Tutor can draw a map of a river basin, add a tributary, ask where two flows meet, then circle the learner’s chosen junction. The learner can mark their reasoning in Pencil through all of those changes.

## How a drawing reaches the learner

1. **Request.** In Live, a learner can speak, type or choose **Draw current setup**. Tutor can also initiate a [client delegation](../apps/ios/Knowledge/Cloud/TutorVoice.swift). Live supplies a turn and timing. The app binds it to the saved words and active exercise. A delegation carries no drawing coordinates. The [journal](../apps/ios/Knowledge/Cloud/TutorLiveJournal.swift) and [controller](../apps/ios/Knowledge/Cloud/TutorSessionController.swift) coalesce repeated captions on that turn. A changed target, interruption or different page can invalidate the request.
2. **Choose a surface.** [The illustration service](../packages/backend/src/tutor-illustration.ts) uses exact local constructions and edits when possible. Graphs, manipulable activities, editable tables and staged examples keep their native controls. A general drawing can combine shapes, arrows, curves, Unicode equations, comparison grids and a verified course figure. An explicit diagram request on a verbal task in text Tutor can use the same drawing format within the ordinary teaching reply.
3. **Plan.** A generated Live drawing uses the lesson’s connected ChatGPT selection. The planner gets the task, request, nearby public conversation and applicable Tutor objects. A request for an original figure requires an eligible image from the [lesson’s pinned sources](../packages/backend/src/lesson-sources.ts). The server checks its digest again before delivery. A substitute sketch cannot count as the original. The planner receives neither learner handwriting nor the grading rubric.
4. **Compile.** [The compiler](../packages/backend/src/tutor-canvas.ts) applies a bounded list of operations to a copy of the page. It resolves anchors, recomputes dependent geometry, checks labeled angles, quantities and units, lays out text, and rejects broken references or illegible arrangements. A bad plan gets at most one repair attempt. Failure keeps the previous page. The authenticated reference binds the editable document to its owner, subject, session, exercise, call and page. The display gets only visible geometry and text. Course image bytes stay outside the sealed document.
5. **Present.** The [native renderer](../apps/ios/Knowledge/Cloud/TutorCanvasScene.swift) draws the revision under a separate Pencil layer. The same coordinates apply to the page, enlarged view and shared image. A pending edit waits for the pen to lift. The app scrolls an installed diagram into view, then checks the actual visible bounds. Only a confirmed presentation lets Live refer to the displayed revision. A timeout rolls back the provisional edit and reports a failure.
6. **Review.** The [lesson journal](../packages/backend/src/tutor-live-history.ts) can attach the visible revision to a subsequent contribution. The [review](../packages/backend/src/tutor-recording-context.ts) keeps supplied content distinct from learner work. A prompt redraw can show only givens. A hint or example records help. A clear request with a short overlapping final word can authorize display while the speech remains uncertain for assessment.

## During a spoken exchange

The [presentation state](../packages/backend/src/tutor-live-question.ts) follows the exercise separately from the question at the bottom of the page. A caption can continue after a drawing lands. Asking the learner to start at a mark or to imagine a comparison against the visible drawing keeps that reference in view. A changed assignment, such as a new distance or switching from one changing dimension to both, can open fresh paper even if the prepared exercise ID stays the same. The old drawing remains in history. A queued answer loses an obsolete attachment before its first save. Retries keep the frozen request.

Inviting final questions retires the exercise. A learner can still ask a follow-up. A direct drawing request or Tutor’s new setup can establish a fresh page in the same live exchange. The preceding drawing cannot be used as its parent. A learner’s guess stays separate from the public exercise. Cancelling, finishing or interrupting the exchange cannot authorize a late drawing.

For an open reversal, Tutor asks for a prediction and waits before supplying the deciding step. It can still help a stuck learner, respond to a partial attempt or honor an explicit request for a worked explanation. This is teaching guidance. The app verifies which diagram appeared and which drawing was attached to a reply.

## Editing and privacy

Objects have stable identifiers. A line can use another object’s endpoint, so rotating a vector also moves attached guides. Operations can replace, erase, hide or reveal an object or group. Temporary emphasis can target a single table cell. The server sends resolved coordinates on a 600 × 400 plane. The app runs no generated graphics code.

**Undo Tutor edit** returns to the preceding revision on that paper. Pencil undo and redo have their own history. **Earlier visuals** can restore recent visuals for this exercise. **Notebook pages** shows the in-memory pages for the open lesson. Opening one for inspection leaves the active question alone.

Sharing applies to the whole selected page. Only **This page and new pages** may continue onto fresh paper in the same call. Returning to an existing page requires a fresh sharing choice. A confirmed fresh frame can let Tutor identify a circled label. A hidden drawing, private ink or an ambiguous loop provides no such signal. Shared-page review still requires its separate setting.

## Verification

On macOS, use the [Tutor session lab](../tests/tutor-live/README.md) for a text and screenshot lesson with independent Codex roles, the local backend and a fresh iOS Simulator. Follow the coordinator prompt in the runbook. The runner waits for role decisions and has no paid provider fallback. Compare the screenshot with the next question and saved answer. A successful delivery receipt alone cannot establish that the drawing remained visible while the student worked.

`npm run test:tutor-live` by itself runs five scripted text checks. Use `-- --all` for the full scripted suite. Audio transport is a separate optional check. To run just the compiler checks with Node 24, use `npm run build` then `node --test packages/backend/test/tutor-canvas*.test.mjs`. For an iPad check, use a case outside the set used to design the drawings.

- Ask for a comparison, leave a prediction blank, then highlight one cell. Verify the spoken reference matches the visible row and column.
- Add a guide while writing. Undo Tutor’s edit. The handwriting should remain fixed. Open another page and return to check both pages.
- Change a number while a diagram is pending. The stale version must stay off the new page. Try a short overlapping acknowledgment separately.
- Request an original figure with and without a suitable source. Only a verified image can appear as an original.
- Check visibility with a split window and an offscreen drawing. Verify that sharing stops on an existing page. Check the visible revision and its help in a later review.

The compiler checks geometry and stated quantities. Simulated learners can reveal a hidden picture, a misleading label or a hint that gives the answer away. Real lessons are still needed to evaluate Live’s choices and what people learn.
