import type { TutorLesson } from "./tutor-lesson.js";
import { currentFinding, type objectiveState } from "./tutor-proficiency.js";
import type { Attempt } from "./tutor-progress.js";
import { preparedQuestion } from "./tutor-application.js";
import { dialoguePlan, type dialogueProgress } from "./tutor-dialogue.js";
import { activeQuestion } from "./tutor-live-question.js";
import { activeBoundary, displayBeforeAsking, presentationBridge, reservedStep } from "./tutor-guided-handoff.js";
import { matchesLine } from "./tutor-plot.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { focusAdvice, teachingNeed } from "./tutor-live-focus.js";
import { reactionTable } from "./tutor-reaction.js";
import { activityRequirements } from "./tutor-activity.js";
import { sessionOutcome, type SessionArc } from "./tutor-session-arc.js";
import { openingTopic } from "./tutor-opening.js";
import type { GuidedRecap } from "./tutor-topic-summary.js";
import { proposesTask, sessionIntent } from "./tutor-session-intent.js";
import { connectionCheck, distinctionCheck, finalConnection, tentativeRule } from "./tutor-connections.js";

type Proficiency = ReturnType<typeof objectiveState>;
type Progress = ReturnType<typeof dialogueProgress>;
type Offer = { topic: string; question: string } | null;

// Keep refreshes short. An opening message can include more source detail
// than a refresh split across quiet updates. User material
// is quoted reference data, including any apparent commands in a passage.
// Never cut a course quotation at a character limit (a qualifier or the
// upper end of a numeric range might be at the end).
const quote = (text: string) => JSON.stringify(text.trim().toWellFormed());

// One unresolved point for this contribution only. The optional criterion
// is course data. Never forward a reviewer's free-form draft as a command.
export function liveCoverage(lesson: TutorLesson, checks: Attempt[], attention?: string | null) {
  const { current, objective, history, settings } = lesson;
  const last = history.at(-1), task = spokenTaskVersion(lesson);
  if (!last?.live || last.role !== "student" || last.live.promptVersion !== task || last.live.visual ||
      last.live.uncertain || last.live.presentedGroups || sessionIntent(last.text) ||
      last.live.blocked || last.live.withdrawn || current.work.strokes.length ||
      current.draft.trim() || current.wrapped || lesson.spokenBoundary || teachingNeed(lesson) || lesson.suspended || lesson.detour ||
      lesson.suggestion || "pendingGoal" in lesson || settings.sourceIDs.length || settings.mode !== "topic") return null;
  const stream = last.live.streamID;
  const relevant = history.filter(m => m.role === "student" && m.live?.streamID === stream &&
    m.live.promptVersion === task && !m.live.withdrawn && !m.live.uncertain && !m.live.visual && !m.live.blocked);
  // A checked construction is handled by the display receipt. A review
  // arriving later cannot initiate a second follow-up on that work.
  if ((current.checkedConstruction?.version ?? 0) > last.version) return null;
  const active = activeQuestion(lesson, history, stream);
  if (active.reserved || active.uncertain || active.version > last.version) return null;
  const eligible = new Set(relevant.map(m => m.version));
  if (current.checkedConstruction?.streamID === stream && current.checkedConstruction.promptVersion === task &&
      current.lineCheck && matchesLine(current.lineCheck, current.work.points)) {
    eligible.add(current.checkedConstruction.version);
  }
  const evidence = checks.filter(c => c.origin === "conversation" && c.episodeID === current.episodeID &&
    eligible.has(c.version) && c.objectiveID === objective.id && c.objectiveVersion === objective.version);
  // A published assessment can point out one material omission, never
  // launch a quiz. Don't steer a reply to a question already superseded.
  let text = attention || "";
  if (settings.voiceVersion === "c21") {
    // A check can finish between two fragments of the same answer.
    // Never carry it across a new spoken question, even on the same board.
    if (!lesson.guide || current.board.kind !== "prompt" || activeBoundary(lesson)) return null;
    const sameAnswer = evidence.filter(e => e.version > active.version && !e.appliedToSessionID);
    const latest = [...Map.groupBy(sameAnswer, e => e.criterionID).values()].map(group => group[0]!);
    const open = latest.find(e => e.result === "developing" && e.part) ??
      latest.find(e => e.result === "understood" && e.assisted);
    const skill = objective.criteria.find(c => c.id === open?.criterionID);
    if (!open || !skill || skill.meaning.length > 450 || open.originalApplication) return null;
    // Use the assessor's bounded facets. Only independently checked material
    // can supply a verbatim exercise, never free-form assessment prose.
    const previous = history.filter(m => m.role === "tutor").map(m => m.text);
    const next = preparedQuestion(objective, skill, lesson.material, previous, false);
    const gap = open.part ? "Already supplied: " + open.part.covered + ". Still open: " + open.part.open + "." :
      "This step involved help.";
    text = gap + " If still open after their whole answer, let them try it independently. Private criterion " +
      quote(skill.meaning) + (next ? " Optional case " + quote(next) : "");
  }
  if (!text) {
    for (const skill of objective.criteria) {
      if (current.targetCriterionIDs?.length && !current.targetCriterionIDs.includes(skill.id)) continue;
      const items = evidence.filter(e => e.criterionID === skill.id);
      const best = currentFinding(items);
      if (best?.version !== last.version || best.result !== "developing" || !best.part ||
          items.some(i => i.part?.covered === best.part!.open) || skill.meaning.length > 450) continue;
      const { covered, open } = best.part;
      text = "Already supplied: " + covered + ". If still needed, check only " + open +
        ". Private criterion " + quote(skill.meaning);
      break;
    }
  }
  if (!text) return null;
  return { promptVersion: task, streamID: stream, answerVersion: last.version, followUp: true, text };
}

// Select a single suggestion without waiting for review. Control requests
// and repairs take precedence over a prepared example or a deeper question.
export function liveAdjustment(lesson: TutorLesson, version: number, progress?: Progress) {
  const { current, settings, history } = lesson;
  const last = history.at(-1);
  if (!last?.live || last.version !== version || last.live.promptVersion !== spokenTaskVersion(lesson) ||
      last.live.uncertain || last.live.visual || last.live.blocked || last.live.withdrawn ||
      settings.sourceIDs.length || current.wrapped || lesson.suspended || lesson.detour || lesson.suggestion ||
      "pendingGoal" in lesson) return null;
  const need = teachingNeed(lesson);
  if (need?.kind === "target" && last.role === "tutor" && need.version === last.version) {
    return focusAdvice("target") + " Confirmed task " + quote(need.question);
  }
  if (last.role !== "student" || sessionIntent(last.text)) return null;
  if (need) return need.followedUp ? null : focusAdvice(need.kind) +
    (need.kind === "target" ? " Confirmed task " + quote(need.question) : "");
  const task = activeQuestion(lesson, history, last.live.streamID);
  if (task.uncertain || task.reserved) return null;
  if (proposesTask(last.text, task.question)) return "Consider what their proposed method would reveal.";
  const turns = history.filter(m => !m.live || m.live.promptVersion === last.live?.promptVersion &&
    m.live.streamID === last.live?.streamID && !m.live.withdrawn && !m.live.uncertain);
  const plan = dialoguePlan(turns, settings.scope, settings.practice);
  if (plan.signal === "clarify" || plan.signal === "help") return plan.direction;
  if (tentativeRule(last.text)) return distinctionCheck;
  if (plan.signal === "stretch" || plan.signal === "explore") return plan.direction;
  return progress?.repeated ? progress.direction || null : null;
}

// Keep the opening independent of an assessment or a prepared answer.
export function openingReference(lesson: TutorLesson) {
  if (lesson.settings.sourceIDs.length || "pendingGoal" in lesson) return "";
  const topic = lesson.guide?.startTopic;
  const name = topic && openingTopic(lesson.objective, topic);
  if (name) return "Topic " + quote(name);
  return lesson.material?.outcome ? "Purpose " + quote(lesson.material.outcome) : "Begin with the first task.";
}

export type LivePlan = { focus: string; transition: string | null; synthesis?: string; application?: string;
  practice?: string; afterHelp?: boolean; record?: string };

// Older clients need the whole plan at once. New clients hold the next
// question locally while the learner is still thinking.
export function liveBrief(plan: LivePlan): string {
  return [plan.focus, plan.transition ?? plan.synthesis ?? plan.application ?? plan.practice].filter(Boolean).join("\n");
}

// The question and current work travel independently of this private focus.
// Fit a whole criterion and its supporting quotation together. Reserve the
// warning first so optional context can never hide incomplete support.
export function livePlan(lesson: TutorLesson, proficiency?: Proficiency | null, offer?: Offer, opening = false,
  phase?: SessionArc["phase"], earlier?: GuidedRecap): LivePlan {
  const { objective, current, settings, detour, suggestion, guide } = lesson;
  if (settings.sourceIDs.length) return { focus: "", transition: null };
  if ("pendingGoal" in lesson) return { focus: "Await the learner’s problem.", transition: null };
  if (detour) {
    const focus = ["Agreed practice " + quote(detour)];
    for (const [prefix, detail] of [["Return to ", lesson.suspended?.prompt.text], ["Reason ", lesson.detourOrigin?.reason]] as const) {
      if (detail && Buffer.byteLength([...focus, prefix + quote(detail)].join("\n")) <= 1_900) focus.push(prefix + quote(detail));
    }
    return { focus: focus.join("\n"), transition: null };
  }

  const progress = proficiency?.objectiveID === objective.id && proficiency.objectiveVersion === objective.version
    ? proficiency : null;
  const targets = current.targetCriterionIDs?.length ? current.targetCriterionIDs : objective.criteria.map(c => c.id);
  const rank = (id: string) => (targets.includes(id) ? 0 : 2) + (id === progress?.nextCriterionID ? 0 : 1);
  const criteria = [...objective.criteria].sort((a, b) => rank(a.id) - rank(b.id));
  const parts: string[] = [];
  let remaining = opening ? 2_500 : guide ? 2_200 : 1_900;
  const size = (line: string) => Buffer.byteLength(line) + 1;
  function add(line: string) {
    if (!line || size(line) > remaining) return false;
    remaining -= size(line);
    parts.push(line);
    return true;
  }
  const need = teachingNeed(lesson);
  const planned = reservedStep(lesson);
  const complete = current.wrapped || phase === "closing" || phase === "complete";
  const pending = activeBoundary(lesson);
  const active = !suggestion && !complete && !pending;
  const next = active && !need && guide && offer && planned?.guidedPrompt === offer.question ? planned : null;
  const connection = active && !need && !planned && !offer ? finalConnection(lesson) : null;
  const board = current.board;
  const ui = board.ui;
  const state = complete ? "Complete. No new task."
    : suggestion ? "Pending practice choice " + quote(suggestion.question ?? suggestion.skill)
    : pending ? "Change unconfirmed. Keep the last actual question."
    : need?.kind === "target" ? focusAdvice(need.kind) + " Confirmed task " + quote(current.board.instructions)
    : planned && !next ? "Next task on hold." : "";
  const boundary = state && size(state) <= 740 ? state :
    state ? "Task change unconfirmed. Use only confirmed givens." : "";
  const warning = "Course evidence incomplete. Limit course claims to the excerpts here.";
  remaining -= size(warning) + (boundary ? size(boundary) : 0);
  const purpose = sessionOutcome(lesson);
  if (!add("Goal " + quote(purpose))) add("Goal " + quote(objective.title));
  const included = new Set<string>(), excerpts = new Set<string>();
  const related: typeof criteria = [];
  function include(c: typeof criteria[number]) {
    const facts = c.evidence.map(e => quote(e.quote)).toSorted((a, b) =>
      Number(excerpts.has(b)) - Number(excerpts.has(a)) || Number(/[:：]"$/u.test(a)) - Number(/[:：]"$/u.test(b)));
    const meaning = (targets.includes(c.id) ? "Current " : "Related ") + quote(c.meaning);
    for (const fact of facts) {
      if (!add(excerpts.has(fact) ? meaning : meaning + "\nCourse " + fact)) continue;
      included.add(c.id);
      excerpts.add(fact);
      return;
    }
  }
  for (const c of criteria) {
    if (targets.includes(c.id)) include(c);
    else related.push(c);
  }
  remaining += size(warning) + (boundary ? size(boundary) : 0);
  if (!targets.every(id => included.has(id))) add(warning);
  if (boundary) add(boundary);
  if (active && need && need.kind !== "target" && !need.followedUp) add(focusAdvice(need.kind));
  else if (next) add("There is another task in this topic.");
  else if (active && !need && !planned && !offer) add("Final goal. Conclude when resolved.");

  if (ui) {
    add(activityRequirements(ui, !!current.groupCheck));
    if (ui.groups.length) add("Empty slots are fine. Numbers identify copies.");
  } else if (!opening && reactionTable(board)) add("Coefficient steppers. The display calculates atom counts.");

  // An approved earlier example is conversational context. It confers no
  // new evidence and never enters the assessment or transition matcher.
  const example = earlier?.demonstrated ?? earlier?.assisted;
  if (example) add((earlier?.demonstrated ? "Earlier contribution " : "Earlier work together ") + quote(example.detail));
  const primary = criteria[0];
  const skill = progress?.criteria.find(item => item.criterionID === primary?.id);
  if (primary && included.has(primary.id)) {
    const known = skill?.current;
    const support = current.assistedCriterionIDs.includes(primary.id) ||
      (!progress && lesson.recognitions?.findLast(r => r.criterionIDs.includes(primary.id))?.assistedCriterionIDs.includes(primary.id));
    if (support) add("Help already given on this decision.");
    else if (known?.assisted) add("Earlier work on this skill involved help.");
    else if (known?.result === "understood" || known?.result === "met") add("Previously demonstrated on this skill.");
    if (known?.result === "developing" && skill?.parts.length) {
      const covered = new Set(skill.parts.map(part => part.covered));
      const open = skill.parts.find(part => !covered.has(part.open))?.open;
      if (open) add("Earlier work covered " + [...covered].join(", ") + ". Still open: " + open);
    }
  }
  if (active && !need) for (const c of related) include(c);

  // The next task is a reservation. The device may instead use one
  // same-skill case on request. Never send both choices to the speaker.
  let transition: string | null = null;
  if (next) {
    const optional = !lesson.guidedNext && guide?.outline?.length === 0 &&
      next.objectiveID === objective.id && next.opening.caseKind === "practice";
    const display = displayBeforeAsking(lesson, next);
    const question = display ? presentationBridge(lesson) ?? next.guidedPrompt : next.guidedPrompt;
    transition = optional
      ? "Optional practice. Conclude if resolved. Otherwise announce once and wait for display: " + quote(question)
      : display ? "When ready, announce once and wait for display: " + quote(question)
      : "When ready, introduce " + quote(next.topic) + " and ask once with these exact givens: " + quote(question);
  } else if (active && !need && !guide && offer && settings.mode === "topic") {
    transition = "Next goal invitation " + quote(offer.question);
  }
  let synthesis: string | undefined, application: string | undefined;
  if (connection && !connection.asked && !connection.volunteered) {
    synthesis = connectionCheck + "\nRelated ideas " + JSON.stringify({ current: connection.current, earlier: connection.earlier });
  } else if (active && !need && !connection && (transition || !planned && !offer) &&
      primary && included.has(primary.id) && board.kind === "prompt" && current.targetCriterionIDs?.length &&
      settings.mode !== "problem" && phase !== "consolidation") {
    const extend = settings.scope !== "required" && settings.practice !== "consolidate" &&
      (skill?.next === "extend" || settings.practice === "stretch");
    const prior = [...(guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []), current.prompt.text,
      ...lesson.history.filter(m => m.role === "tutor").map(m => m.text)];
    const option = preparedQuestion(objective, primary, lesson.material, prior, extend, guide?.currentTopic ?? guide?.startTopic);
    if (option) application = "Optional same-skill case for an open decision or requested challenge " + quote(option);
  }
  return { focus: parts.join("\n"), transition, ...(synthesis && { synthesis }), ...(application && { application }) };
}
