# Tutor 0.2.0

[Release history](Tutor-Version-History.md#releases-on-26-december-2026) · 26 December 2026 · [Current voice behavior](../Tutor-Instructions.md#what-reaches-a-voice-lesson)

**The test of a lesson is what the learner can now do independently.** [Tutor Experience](../Tutor-Experience.md) gives that goal priority over covering the outline. In the [earlier trials](../experiments/Tutor-Improvement-Plan-2026-12-23.md) useful personal examples and doubts could arrive while the phone was preparing a transition. A review could finish after the teacher had already supplied the key inference. The [teaching patterns](Tutor-Teaching-Patterns-2026-12-21.md) and [lessons learned](Tutor-Lessons-Learned.md) argue for giving one speaker responsibility for that judgment.

## Who decides

- **GPT Live 1.2** hears the learner and chooses how to respond. The [policy](../../packages/backend/src/tutor-live-teacher.ts) gives it room to explore uncertainty, use a volunteered example, teach directly or let the learner decide a changed case. It can accept a spontaneous application. Hesitation alone is no evidence of a misconception.
- **The planner** supplies a purpose and [bounded task notes](../../packages/backend/src/tutor-live-notes.ts). It pairs each skill with an intact source quotation or a reference to a shared quotation. Earlier observations, reviewed explanations and a fresh optional case have separate labels. The phone keeps a possible transition separate until a settled contribution or confirmed construction. A route is an option. Verified delivery and display receipts still control the actual workspace.
- **Assessment** works asynchronously on the original evidence. The existing checks for provenance, corrections, assistance and independent success remain authoritative for progress. A replaceable record summarizes current observations by skill and turn. It can retain a previous success alongside a later partial explanation. No assessor-written follow-up becomes a spoken instruction.
- **The phone** sends a changed record silently through the existing journal and progress refresh. The active board and prompt must match. A handoff resets the record and a reconnect rebuilds it from saved evidence. The phone no longer chooses teaching prompts from fragments in this version. No extra inference, grading wait or minimum lesson length was added.
- **Conclusion** belongs to Live. A verified sign-off can leave an optional route unstarted. The service and phone still check pending requests, transitions, voice timing, playback and interruptions. A review cannot force a final quiz or trigger speech. Closing grants no credit for unattempted work.

## Comparing releases

Select **Tutor 0.2.0** or **C21 (baseline)** under **Tutor version** before starting a fresh lesson. The selection persists by account and server. Existing sessions keep their saved policy. This release defaulted to 0.2.0 when no choice was saved. See [current selection and defaults](../Tutor-Instructions.md#comparing-the-voice-versions) for later releases. Older clients omitting the field retain C21. Restricted sessions remain text only.

Use semantic versions for releases. Patch fixes increment the last number and teaching redesigns during early development increment the minor version. A trial number identifies one call. Pin the version to the session and record the Pi release and app build separately.

Keep settings, subject variant and starting familiarity comparable. Alternate which version goes first on similarly difficult material. Note whether Tutor explored a genuine doubt, recognized sound reasoning despite hesitation, developed the learner's own example and left a consequential decision to the learner. Check for awkward gaps, premature endings and needless retesting. Distinguish the saved assessment from what the learner actually demonstrated.

## Release verification

Pi release `20261226T001102Z-5bd09844bd18` follows `20261226T000029Z-8018b621198b`. The latter and the signed C21 build remain available for comparison. The C21 instructions and planner compiled identically across these releases. The new signed iPhone Debug library starts with SHA-256 `304dedba4da3`. The release excluded separate work in progress on voice settings.

Node 24 typecheck and build, the signed device build, backup inventory, deployed module comparison, public readiness and iPhone installation and launch passed. No live lesson was conducted. The model may still misread uncertainty or conclude too early. A late observation may benefit a future turn only. Measure these outcomes before changing the policy again.
