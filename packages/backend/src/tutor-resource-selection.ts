import type { TutorLesson } from "./tutor-lesson.js";
import type { Attempt } from "./tutor-progress.js";
import type { LessonResources } from "./tutor-resources.js";
import { hash } from "./core.js";
import { freshQuestion } from "./tutor-application.js";
import { tutorCue } from "./tutor-conversation.js";
import { repeatsExample } from "./tutor-dialogue.js";
import { activeBoundary } from "./tutor-guided-handoff.js";
import { helpRequest, teachingNeed } from "./tutor-live-focus.js";
import { currentFindings, findingKind } from "./tutor-proficiency.js";
import { sessionIntent } from "./tutor-session-intent.js";

type Option = {
  origin: "compact" | "study"; role: "application" | "evaluation" | "explanation" | "connection" | "misconception";
  text: string; version?: string;
};
type Choice = { target?: string; reason: string; option?: Option; canPractice?: boolean };

// Work from the same corrected findings as the learner record. Choice of a
// resource can neither award evidence nor turn a failed attempt into help.
export function chooseResource(lesson: TutorLesson, pin: LessonResources, sessionID: string,
  attempts: Attempt[], grounded: Set<number>, next: string | null, closing: boolean): Choice {
  const { current, objective, settings, history } = lesson;
  if (settings.sourceIDs.length || hash(objective) !== pin.proof) return { reason: "unavailable proof" };
  if (closing || current.wrapped || activeBoundary(lesson) || lesson.detour || lesson.suspended || lesson.suggestion)
    return { reason: "paused or closing" };
  if (current.board.kind !== "prompt" || current.board.progression || current.work.strokes.length)
    return { reason: "active workspace" };
  const last = history.at(-1);
  const learner = last?.role === "student" && !last.live?.withdrawn && !last.live?.blocked && !last.live?.uncertain
    ? last.text : "";
  const intent = sessionIntent(learner);
  if (intent === "finish" || tutorCue(learner, null, false, false) === "next") return { reason: "leaving" };
  if (intent === "status") return { reason: "status request" };
  const need = teachingNeed(lesson);
  if (need && !["teach", "clarify", "apply"].includes(need.kind)) return { reason: "pending request" };
  const asked = !!helpRequest(learner) || !!need && !need.followedUp && need.kind !== "apply";
  const evidence = attempts.filter(a => a.sessionID === sessionID && a.objectiveID === objective.id &&
    a.objectiveVersion === objective.version && !a.appliedToSessionID).sort((a, b) => b.version - a.version);
  const findings = new Map(currentFindings(evidence).map(a => [a.criterionID, a]));
  const targets = current.targetCriterionIDs;
  const open = objective.criteria.flatMap(({ id }, index) => {
    if (lesson.declined.includes(id) || settings.mode === "gaps" && id !== settings.gapCriterionID) return [];
    const finding = findings.get(id);
    const kind = finding && findingKind(finding);
    const active = !targets?.length || targets.includes(id);
    const here = finding?.episodeID === current.episodeID ? finding : undefined;
    const helped = current.assistedCriterionIDs.includes(id) || !!here?.assisted;
    const partial = !!here && (kind === "developing" || kind === "revisit");
    // An explicit explanation about the current work is still useful
    // after a success. It must not turn into a retest or a new topic.
    if (kind === "demonstrated" && !(asked && active)) return [];
    if (asked && !active && !here && !helped) return [];
    // A concrete gap in the conversation takes precedence over the fixed
    // opening. Move to an untouched sibling only after the active skills.
    const rank = partial ? 0 : helped ? 1 : active ? 2 : 3;
    return [{ id, index, rank, helped, partial, version: here?.version ?? 0 }];
  }).sort((a, b) => a.rank - b.rank || b.version - a.version || Number(b.id === next) - Number(a.id === next));
  const focus = open[0];
  if (!focus) return { reason: "no open criterion" };
  const { id: target, index, helped, partial } = focus;
  if (!grounded.has(index + 1)) return { target, reason: "no excerpt fitted" };
  const aid = pin.aids.find(a => a.criterionID === target);
  const previous = [...(lesson.guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []),
    current.board.instructions, current.prompt.text, ...history.filter(m => m.role === "tutor").map(m => m.text)];
  // Keep the decision separate from availability. An explanation can
  // also be the only remaining aid when further practice is appropriate.
  const canPractice = !asked && (!partial || helped);
  if (canPractice) {
    const contributions = history.filter(m => m.role === "student" && !m.live?.withdrawn && !m.live?.uncertain &&
      !m.live?.blocked && !m.live?.visual).map(m => m.text);
    const meaning = objective.criteria[index]!.meaning;
    const stretch = settings.practice === "stretch" && settings.scope !== "required";
    const roles = stretch ? ["evaluation", "application"] : ["application"];
    for (const role of roles) {
      const match = pin.examples.find(e => e.criterionID === target && e.role === role &&
        freshQuestion(previous, e.prompt) && !repeatsExample(e.prompt, contributions, meaning));
      if (match) return { target, canPractice, reason: helped ? "after assistance" : "open decision",
        option: { origin: match.origin, role: match.role, text: match.prompt, ...(match.version && { version: match.version }) } };
    }
  }
  if (aid) {
    const order = partial ? ["misconception", "explanation", "connection"] as const
      : ["explanation", "connection", "misconception"] as const;
    for (const role of order) {
      const text = aid[role];
      if (text && !previous.some(p => p.includes(text))) return { target, canPractice,
        reason: asked ? "requested help" : partial ? "partial reasoning" : "no fresh case",
        option: { origin: aid.origin, role, text } };
    }
  }
  return { target, canPractice, reason: canPractice ? "no fresh case" : "no fitting explanation" };
}
