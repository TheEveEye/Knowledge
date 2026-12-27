import type { TutorLesson } from "./tutor-lesson.js";
import type { Attempt } from "./tutor-progress.js";
import type { LessonResources } from "./tutor-resources.js";
import { hash } from "./core.js";
import { freshQuestion } from "./tutor-application.js";
import { tutorCue, type TutorCue } from "./tutor-conversation.js";
import { repeatsExample, repeatsSetup } from "./tutor-dialogue.js";
import { activeBoundary, stopsTransition } from "./tutor-guided-handoff.js";
import { reviewLanguage } from "./tutor-language.js";
import { conversationRepair, helpRequest, teachingNeed } from "./tutor-live-focus.js";
import { voiceDisplay } from "./tutor-live-question.js";
import { openingExplanation, spokenTaskVersion } from "./tutor-live-support.js";
import { contrastHistory, type TutorMaterial } from "./tutor-material.js";
import { currentFindings, findingKind } from "./tutor-proficiency.js";
import { sessionIntent } from "./tutor-session-intent.js";
import { uses022Teaching } from "./tutor-version.js";

type Option = {
  origin: "compact" | "study"; role: "application" | "evaluation" | "explanation" | "connection" | "misconception";
  text: string; version?: string;
};
type Choice = { target?: string; reason: string; option?: Option; canPractice?: boolean };

type Message = TutorLesson["history"][number];

function clear(live: Message["live"]) {
  return live && !live.uncertain && !live.withdrawn && !live.blocked && !live.visual &&
    !live.endedWithConnection && !live.continued && live.endMs > live.startMs;
}

// Only adjacent, ordered captions can supply missing words of a setup.
// A proposed resource, by itself, is never part of this history.
function spokenPassages(history: Message[]) {
  const passages: string[] = [];
  let prior: Message["live"];
  for (const { role, live, text } of history) {
    if (role !== "tutor" || !live || !clear(live)) {
      prior = undefined;
      continue;
    }
    if (prior && prior.streamID === live.streamID && prior.promptVersion === live.promptVersion &&
        prior.endMs <= live.startMs && live.startMs - prior.endMs < 3000) {
      passages[passages.length - 1] += " " + text;
    } else passages.push(text);
    prior = live;
  }
  return passages;
}

function earlierQuestions(lesson: TutorLesson) {
  const { guide, earlierTasks, current, history } = lesson;
  const previous = [...(guide?.earlierPrompts ?? []), ...(earlierTasks ?? []), current.board.instructions,
    current.prompt.text, ...history.filter(m => m.role === "tutor").map(m => m.text)];
  if (uses022Teaching(lesson.settings.voiceVersion) && lesson.resources?.mode === "study" &&
      (lesson.lastLiveVersion || lesson.spokenOpening)) {
    for (const text of [openingExplanation(lesson), ...spokenPassages(history)]) {
      if (text && !previous.includes(text)) previous.push(text);
    }
  }
  return previous;
}

// A learner can use the current example immediately. Keep the final
// alternative out of the opening until they have the floor. Neither a
// repair nor an interrupted caption needs another task.
function hasReply(lesson: TutorLesson) {
  const task = spokenTaskVersion(lesson);
  return lesson.history.some(({ role, live, text, version }) => role === "student" && version > task &&
    live?.promptVersion === task && clear(live) && !live.requestedVisual &&
    !conversationRepair(text) && !stopsTransition(text) && !sessionIntent(text));
}

// A direct explanation need not end in a question. Only the complete
// aid in a clean reply to this request can make a case available early.
// Leave the teaching need itself (including any handoff hold) untouched.
function explained(history: Message[], version: number, explanation: string) {
  const index = history.findLastIndex(m => m.role === "student");
  const request = history[index], live = request?.live;
  if (!live || !clear(live) || request.version !== version) return false;
  const reply = history.slice(index + 1);
  if (!reply.length || !reply.every(m => m.live && clear(m.live) && !m.live.requestedVisual &&
      m.live.streamID === live.streamID && m.live.promptVersion === live.promptVersion &&
      m.live.startMs >= live.endMs)) return false;
  return spokenPassages(reply).some(text => text.includes(explanation));
}

function freshExamples(lesson: TutorLesson, pin: LessonResources, index: number, previous: string[],
  sameCase: boolean, message = "") {
  const { id, meaning } = lesson.objective.criteria[index]!;
  const contributions = lesson.history.filter(m => m.role === "student" && !m.live?.withdrawn && !m.live?.uncertain &&
    !m.live?.blocked && !m.live?.visual).map(m => m.text);
  if (message) contributions.push(message);
  const opening = pin.examples.some(e => e.criterionID === id && e.openingContrast)
    ? lesson.objective.openingActivity?.prompt : undefined;
  const pairedHistory = contrastHistory(previous, opening);
  const examples = pin.examples.filter(e => e.criterionID === id && freshQuestion(e.openingContrast ? pairedHistory : previous, e.prompt) &&
    !repeatsSetup(e.prompt, previous) && !repeatsExample(e.prompt, contributions, meaning));
  // Keep the author's order away from the original setup. Roles and
  // delivery constraints still take precedence over this preference.
  if (sameCase && opening && lesson.current.board.instructions === opening)
    examples.sort((a, b) => Number(!!b.openingContrast) - Number(!!a.openingContrast));
  return examples;
}

// Only the skill on the page. Keep alternatives server-side in case
// the explanation itself works through the first prepared application.
export function textHelp(lesson: TutorLesson, message = "") {
  return textChoices(lesson, "help", message);
}

function textChoices(lesson: TutorLesson, purpose: "help" | "example", message = "") {
  const { settings, objective, current, resources } = lesson;
  if (!uses022Teaching(settings.voiceVersion) || resources?.mode !== "study" || lesson.lastLiveVersion || lesson.spokenBoundary ||
      settings.mode !== "topic" || settings.sourceIDs.length || current.wrapped || lesson.detour || lesson.suspended ||
      lesson.suggestion || current.board.kind !== "prompt" || current.board.progression || current.supportingGraph || current.work.strokes.length ||
      hash(objective) !== resources.proof) return;
  // A general introduction has no assessment target. On an explicit request
  // for practice, a single-skill lesson can still offer its checked example.
  const targets = current.targetCriterionIDs;
  const intro = purpose === "example" && targets?.length === 0 && objective.criteria.length === 1 &&
    !objective.openingActivity && !settings.question && !settings.continueFrom && current.prompt.version === 1 &&
    lesson.history.length === 1 && lesson.history[0]?.action === "start";
  const id = intro ? objective.criteria[0]!.id : targets?.length === 1 ? targets[0] : undefined;
  if (!id) return;
  const index = objective.criteria.findIndex(c => c.id === id && c.evidence.length);
  if (index < 0 || lesson.declined.includes(id)) return;
  const previous = earlierQuestions(lesson);
  const examples = freshExamples(lesson, resources, index, previous, true, message);
  const explanation = resources.aids.find(a => a.criterionID === id)?.explanation;
  const applications = examples.filter(e => e.role === "application").map(e => e.prompt);
  const material: TutorMaterial = {
    criterionIndices: [index], outcome: "", misconception: "", connection: "",
    explanation: explanation && !previous.some(p => p.includes(explanation)) ? explanation : "",
    application: applications[0] ?? "",
    evaluation: examples.find(e => e.role === "evaluation")?.prompt ?? "",
  };
  const excluded = resources.examples.filter(e => e.criterionID === id && !examples.includes(e)).map(e => e.prompt);
  return { material, applications, excluded };
}

// Narrow an already recognized whole navigation request. A skip, a
// change of topic or an ambiguous "next" isn't a request for practice.
export function requestsExample(cue: TutorCue, message: string) {
  return cue === "next" && /\b(?:another|new|different)\s+(?:example|case|question|exercise|problem)\b/iu.test(message);
}

export function textExample(lesson: TutorLesson) {
  const { objective, history, settings } = lesson;
  const help = textChoices(lesson, "example");
  if (!help) return;
  const focus = objective.criteria[help.material.criterionIndices[0]!]!;
  const stretch = settings.practice === "stretch" && settings.scope !== "required";
  const questions = stretch && help.material.evaluation ? [help.material.evaluation, ...help.applications] : help.applications;
  const language = reviewLanguage({ objective, history });
  const prompt = language && questions.find(question => reviewLanguage({ objective, question }) === language);
  if (prompt) return { focus, prompt };
}

// Offer the optional control only immediately after help. Recheck the
// choice at the version being used when the learner takes it.
export function exampleAfterHelp(lesson: TutorLesson) {
  const { current, history } = lesson;
  const last = history.at(-1), request = history.at(-2);
  if (last?.role !== "tutor" || last.version !== current.prompt.version || last.live || current.draft ||
      !(last.action === "hint" || last.action === "explain" ||
        last.action === "ask" && request?.role === "student" && request.version === last.version &&
        helpRequest(request.text) === "teach")) return;
  const example = textExample(lesson);
  if (example && current.assistedCriterionIDs.includes(example.focus.id)) return example;
}

// Work from the same corrected findings as the learner record. Choice of a
// resource can neither award evidence nor turn a failed attempt into help.
export function chooseResource(lesson: TutorLesson, pin: LessonResources, sessionID: string,
  attempts: Attempt[], grounded: Set<number>, next: string | null, closing: boolean,
  fits?: (skill: number, role: string, text: string) => boolean): Choice {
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
  const cue = tutorCue(learner, null, false, false);
  const currentTeaching = uses022Teaching(settings.voiceVersion);
  const study = currentTeaching && pin.mode === "study" && settings.mode === "topic";
  const practice = study && (requestsExample(cue, learner) || cue === "stretch") && !current.draft && !current.supportingGraph &&
    (!last?.live || clear(last.live) && !last.live.requestedVisual && last.live.promptVersion === spokenTaskVersion(lesson));
  if (intent === "finish" || cue === "next" && !practice) return { reason: "leaving" };
  if (intent === "status") return { reason: "status request" };
  const need = teachingNeed(lesson);
  if (need && !["teach", "clarify", "apply"].includes(need.kind)) return { reason: "pending request" };
  const request = helpRequest(learner) ?? (!practice && need && !need.followedUp && need.kind !== "apply" ? need.kind : undefined);
  const asked = !!request;
  if (currentTeaching && (request === "clarify" || !practice && !asked && need?.kind === "clarify"))
    return { reason: "clarify the question" };
  // Live can be developing a different case while the opening board
  // stays put. Retire the spare task through that exchange, without
  // judging the learner's answer or interrupting a request for help.
  const spoken = currentTeaching && lesson.lastLiveVersion ? voiceDisplay(lesson).question : undefined;
  const shown = spoken && pin.examples.find(e => spoken.text === e.prompt);
  if (spoken?.sameCase === false && !asked && !practice && (!need || shown) && cue !== "stretch")
    return { reason: "working on a spoken case" };
  const evidence = attempts.filter(a => a.sessionID === sessionID && a.objectiveID === objective.id &&
    a.objectiveVersion === objective.version && !a.appliedToSessionID).sort((a, b) => b.version - a.version);
  const findings = new Map(currentFindings(evidence).map(a => [a.criterionID, a]));
  // A specific request about a known question outranks unfinished work
  // elsewhere. Don't infer a change of skill from an unrecognized paraphrase.
  const question = currentTeaching && asked ? need?.question.trim() : undefined;
  const targets = (asked || practice) && shown ? [shown.criterionID] : current.targetCriterionIDs;
  const anchored = shown || question?.endsWith(current.prompt.text.trim());
  const open = objective.criteria.flatMap(({ id }, index) => {
    if (lesson.declined.includes(id) || settings.mode === "gaps" && id !== settings.gapCriterionID) return [];
    const finding = findings.get(id);
    const kind = finding && findingKind(finding);
    const active = !targets?.length || targets.includes(id);
    const here = finding?.episodeID === current.episodeID ? finding : undefined;
    const helped = current.assistedCriterionIDs.includes(id) || !!here?.assisted;
    const partial = !!here && (kind === "developing" || kind === "revisit");
    // Only the learner can reopen a demonstrated skill. Stay on the
    // requested task even if another finding has higher priority.
    if (practice && !active) return [];
    if (kind === "demonstrated" && !((asked || practice) && active)) return [];
    if (asked && !active && (anchored || !here && !helped)) return [];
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
  const previous = earlierQuestions(lesson);
  if (spoken && !previous.includes(spoken.text)) previous.push(spoken.text);
  // Keep the decision separate from availability. An explanation can
  // also be the only remaining aid when further practice is appropriate.
  const taught = study && need?.kind === "teach" && !need.followedUp && !shown && aid?.explanation &&
    explained(history, need.version, aid.explanation);
  const canPractice = (!asked || !!taught) && (practice || !partial || helped);
  if (canPractice) {
    const examples = freshExamples(lesson, pin, index, previous, spoken?.sameCase !== false);
    const stretch = settings.practice === "stretch" && settings.scope !== "required";
    const roles = stretch ? ["evaluation", "application"] : ["application"];
    const ordered = roles.flatMap(role => examples.filter(e => e.role === role));
    if (study && current.prompt.version === 1 && !practice && !helped && !need &&
        ordered.length === 1 && !hasReply(lesson))
      return { target, canPractice, reason: "awaiting first reply" };
    // Keep an oversized first choice for the omission trace only when
    // no complete same-skill alternative can travel with its evidence.
    const match = ordered.find(e => !fits || fits(index + 1, e.role, e.prompt)) ?? ordered[0];
    if (match) return { target, canPractice, reason: helped ? "after assistance" : "open decision",
      option: { origin: match.origin, role: match.role, text: match.prompt, ...(match.version && { version: match.version }) } };
  }
  if (aid && !practice) {
    const order = partial && !(currentTeaching && asked) ? ["misconception", "explanation", "connection"] as const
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
