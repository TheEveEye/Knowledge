# Knowledge documentation

Start with the [Tutor vision](Tutor-Experience.md) for product decisions, [longer-term ambitions](Tutor-Experience.md#longer-term-ambitions) and [open questions](Tutor-Experience.md#open-questions-and-evaluation). The implementation still offers separate guide and objective imports. Saved reading discussions currently bypass assessment. The vision calls for one import path and post-lesson assessment across all lessons.

## Current behavior

| Area | Guides |
| --- | --- |
| Import | [Processing, review and recovery](Import-Architecture.md) · [Teaching resources](Tutor-Educational-Resources.md) |
| Courses | [AP Physics 2, Unit 9 · Thermodynamics](AP-Physics-2.md) |
| Tutor | [Instructions and versions](Tutor-Instructions.md) · [Shared notebook](Tutor-Notebook.md) |
| Lesson review | [Material delivery diagnostics](Tutor-Educational-Resources.md#reviewing-material-delivery) · [Audio review](Tutor-Audio-Review.md) |
| Practice | [Independent problems and the home screen](Independent-Practice.md) · [Practice API](../apps/api/README.md#independent-practice) |
| Recall | [Questions and scheduling](Recall-Question-System.md) · [Grading and credit](Recall-Grading-Instructions.md) · [Voice Recall](Voice-Recall.md) |
| Accounts | [Identity and sessions](User-Accounts.md) · [Email sign-in and recovery](Email-Sign-In.md) |

## Development and operations

- [API and worker setup](../apps/api/README.md#development) · [iOS build and review](../apps/ios/README.md#build-and-review) · [Web client](../README.md#web-client)
- [Cloud library, processing and funding](Cloud-Library.md) · [Deployment, backup and rollback](Backend-Deployment.md)
- [Import rehearsal](../tests/import-live/README.md) · [Tutor session lab](../tests/tutor-live/README.md)

## Historical references

The 29 December snapshot preserves the [first-session design](https://github.com/TheEveEye/Knowledge/blob/49ee9c7627b46a49bd8e275a9dea4878fbdfea3e/docs/Tutor-First-Session.md), [subject proposal](https://github.com/TheEveEye/Knowledge/blob/49ee9c7627b46a49bd8e275a9dea4878fbdfea3e/docs/Subject-Resources.md), [worked examples](https://github.com/TheEveEye/Knowledge/blob/49ee9c7627b46a49bd8e275a9dea4878fbdfea3e/docs/Subject-Resource-Examples.md) and [lab results](https://github.com/TheEveEye/Knowledge/blob/49ee9c7627b46a49bd8e275a9dea4878fbdfea3e/tests/tutor-live/RESULTS.md). See the [27 December snapshot](https://github.com/TheEveEye/Knowledge/tree/cc3c0509cc32c8f6c4a2e55dd8f50f9869943600/docs) for earlier trials and release notes.
