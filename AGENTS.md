# Project instructions

## How agents work

- Own the requested outcome. Choose implementation details, try reversible alternatives and compare working end-to-end prototypes without waiting for the orchestrator. Use authorized services when useful. There is no default offline-only restriction.
- Ask the user directly and early when feedback, access, examples or a real session would improve the result. Say what you need, what it would settle and whether it blocks progress.
- Reuse approvals within their stated scope. If an action needs permission, explain the specific reason and ask for that action. Continue independent work while waiting.
- Respect explicit pauses and visual checkpoints at the stage the user specifies. Otherwise, explore options freely and get approval before merging meaningful UI changes or committing to a new product direction or architecture.

## Repository layout

- The iOS app, Xcode project, and app configuration live together in `apps/ios/`.
- Shared product documentation lives in `docs/`; detailed iOS documentation lives in `apps/ios/README.md`.
- The Fastify API lives in `apps/api/`, the background worker in `apps/worker/`, shared backend logic in `packages/backend/` and API contracts in `packages/contracts/`. Deployment configuration and scripts live in `infra/`.
- Use Node.js 24 for backend tooling. Build and typecheck commands do not run tests.
- Keep credentials out of Git. Use the documented secret files and deployment scripts; preserve existing database volumes and immutable migrations.
- Keep `.git` and these project-wide instructions at the repository root.
- Add future applications, shared packages, and infrastructure in their own directories as they are implemented.

## Pull requests

- All Knowledge agents have standing permission to merge their own completed, verified work into `main` through a pull request. Use separate branches and worktrees for concurrent tasks. The owner handles fixes and merging without waiting for the orchestrator.
- Check the final diff against the current target, resolve dependencies, and repeat affected checks if the code changes. Record the verification and any remaining limitations in the PR. Merge only the verified revision and confirm it reached `main`.
- Use the authenticated GitHub account’s no-reply address for commits and merge commits. Set the merge author explicitly with `gh pr merge --author-email <no-reply-address> --match-head-commit <verified-sha>` or an equivalent tool.
- Keep unfinished experiments in draft. Merge permission does not include deployment.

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

## Verification

- Verify the changed behavior and the most relevant failure or recovery path. Report what you checked and what still needs a real session.
- Run builds, typechecks, existing local tests and manual or automated iOS Simulator checks without asking. Simulator checks can include launching the app, driving the UI and inspecting screenshots and accessibility information.
- Exercise the real API, worker and database locally without asking when isolated from live services. Use disposable storage, synthetic inputs or already authorized examples. Keep credentials, recordings, transcripts and learner data out of Git. Clean up temporary copies after verification.
- Get explicit authorization before deploying, running trials in production or with learners, spending model credits, sending private examples to a provider, installing or testing on a physical device, or changing live learner data. You can invite the user to run a session without prior approval.
- Keep verification temporary unless asked to add or restore tests, targets, fixtures, probes or harnesses. These rules also apply when following a skill.
