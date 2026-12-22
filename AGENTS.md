# Project instructions

## Repository layout

- The iOS app, Xcode project, and app configuration live together in `apps/ios/`.
- Shared product documentation lives in `docs/`; detailed iOS documentation lives in `apps/ios/README.md`.
- The Fastify API lives in `apps/api/`; backend deployment configuration and scripts live in `infra/`.
- Use Node.js 24 for backend tooling. Build and typecheck commands do not run tests.
- Keep credentials out of Git. Use the documented secret files and deployment scripts; preserve existing database volumes and immutable migrations.
- Keep `.git` and these project-wide instructions at the repository root.
- Add future applications, shared packages, and infrastructure in their own directories as they are implemented.

## Voice Tutor trial reviews

- Whenever reviewing voice Tutor diagnostics, update the existing local `Tutor-Voice-Review.xlsx` in `.data/outputs/` in the same task. Include each new trial since the last recorded call in chronological order, across all subjects. Locate the workbook in its existing output folder and keep it out of Git.
- Match connection times and linked session records before assigning IDs. Add one call per attempt, keep reconnects in the original lesson and avoid duplicating a call or objective record on a later review.
- Use `docs/Tutor-Experience.md` and the workbook’s Guide. Update Calls, Aspects, Moments, Lessons, Timing, Records and Guide together. Keep the saved assessment separate from the judgment of its accuracy. Mark missing evidence explicitly and leave unavailable timings blank.
- Preserve earlier entries and extend the table ranges, formulas and formatting. Reopen the workbook, reconcile the new entries and return the updated workbook with the review.

## Account architecture

- Knowledge currently uses email/password accounts. Apple, Google, and other OAuth login methods are deferred; do not add provider setup, SDKs, entitlements, or endpoints until requested.
- Keep the permanent Knowledge user UUID independent of login methods. Future provider identities must link to that user without changing ownership of library data, sessions, purchases, or AI usage.
- Future identity linking must require authenticated, explicit proof of both accounts; never merge users solely because email addresses match.
- AI-provider connections are separate from Knowledge account identity.

## File editing

- Use Codex's `apply_patch` tool to create, edit, or delete source and documentation files. Do not use Python, shell redirection, or other scripts to rewrite files.

## Native iOS UI

- Use native SwiftUI components and their standard Apple appearance by default. Keep system typography, colors, spacing, navigation, lists, forms, toolbars and control styles. Avoid decorative themes, custom cards, branded backgrounds and bespoke replacements for system controls.
- Keep Knowledge’s existing accent color for actions and selection. Use semantic label colors for content, including text inside buttons. Check contrast and symbol visibility in light and dark mode. Keep launch actions and mode selectors separate from settings rows.
- Reserve custom drawing and interaction for content that native controls cannot express, such as a graph, diagram or ink surface. Keep the controls around that content native.

## UI copy

- Do not add taglines, promotional copy, or unsolicited explanatory text to suffix views, form footers, or other trailing UI anywhere in the app. Keep these areas free of filler; show necessary validation guidance only when it is relevant to the user's input.
- Keep action-triggered loading feedback inline in the button or row that initiated it, with the spinner and status text on one horizontal line. Do not add a separate loading row, section, or card for that action.

## Testing policy

- Do not write, add, or restore any tests in this project.
- Do not introduce test targets, test fixtures, test-only probes, or test harnesses.
- Manual and automated UI testing in the iOS Simulator is allowed without an explicit request. This includes launching the app, driving UI interactions, and inspecting screenshots and accessibility information.
- All other automated and manual testing requires an explicit user request.
- Follow this project policy even when a skill recommends adding or running tests.
