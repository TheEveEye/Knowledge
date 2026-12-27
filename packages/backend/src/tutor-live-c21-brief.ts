import type { difficultyGuidance } from "./tutor-difficulty.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { objectiveState } from "./tutor-proficiency.js";
import { practiceLadder } from "./tutor-application.js";
import { asksForSuppliedAnswer, dialoguePlan, type dialogueProgress } from "./tutor-dialogue.js";
import { activeQuestion, isSpokenTask } from "./tutor-live-question.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { sessionOutcome, type SessionArc } from "./tutor-session-arc.js";
import { proposesTask, sessionIntent } from "./tutor-session-intent.js";
import { finalConnection, worthDistinguishing } from "./tutor-connections.js";
import { activeBoundary, displayBeforeAsking, presentationBridge, reservedStep } from "./tutor-guided-handoff.js";
import { teachingNeed } from "./tutor-live-focus.js";
import { activityRequirements } from "./tutor-activity.js";
import { reactionTable } from "./tutor-reaction.js";
import type { LivePlan } from "./tutor-live-brief.js";
import type { BriefTrace } from "./tutor-diagnostic-trace.js";

// The per-exercise teaching context paired with the C21 voice instructions.
// This replaces the comparison plan. Later board types still require a
// display receipt before their task can be presented.
const distinctionCheck = "Check the comparison against the material before agreeing. If two ideas or conditions are being conflated, acknowledge only the sound part and ask about one case that separates them. Accept an accurate or self-corrected distinction.";
const connectionCheck = "If this idea is partial or helped, make the next check one case requiring both the current idea and an earlier focus. Reuse their example. Hold one feature fixed and change another so they must distinguish the roles. A topic name alone is insufficient. Skip if already linked, unrelated or stopping. After one attempt, resolve any gap and close.";
const connectionAsked = "This was the connecting case. Let them finish. If they use the ideas correctly, summarize the link and close once. Be honest about help. Save another independent check for a later lesson. Repair a real unresolved point first.";

type Proficiency = ReturnType<typeof objectiveState>;
type Difficulties = ReturnType<typeof difficultyGuidance>;
type Progress = ReturnType<typeof dialogueProgress>;
type Offer = { topic: string; question: string } | null;

// Keep refreshes short. An opening message can include more source detail
// than a refresh split across quiet updates. User material
// is quoted reference data, including any apparent commands in a passage.
// Never cut a course quotation at a character limit (a qualifier or the
// upper end of a numeric range might be at the end).
const quote = (text: string) => JSON.stringify(text.trim().toWellFormed());

// A synchronous teaching hint for the current exchange, independent of any
// assessment. It may affect a future reply but must never start one.
export function liveAdjustment(lesson: TutorLesson, version: number, progress?: Progress, offer?: Offer,
  phase?: SessionArc["phase"]) {
  const { current, settings, history } = lesson;
  const last = history.at(-1);
  if (!last?.live || last.version !== version || last.live.promptVersion !== spokenTaskVersion(lesson) ||
      last.live.uncertain || last.live.visual || last.live.blocked || last.live.withdrawn ||
      settings.sourceIDs.length || current.wrapped || lesson.suspended || lesson.detour || lesson.suggestion ||
      "pendingGoal" in lesson) return null;
  const task = activeQuestion(lesson, history, last.live.streamID);
  if (task.uncertain) return null;
  const guided = lesson.guide && offer && lesson.guidedNext?.guidedPrompt === offer.question;
  const advice = progress?.suggestNext && !guided ? null : progress?.direction;
  if (last.role === "tutor") {
    if (!isSpokenTask(last.text) || task.version !== last.version) return null;
    if (asksForSuppliedAnswer(last.text, history)) {
      return "You supplied the requested fact. Let them finish. Follow with a different decision, without asking for the same fact again.";
    }
    if (!offer && finalConnection(lesson)?.asked) return connectionAsked;
    return progress?.repeated && advice ? advice : null;
  }
  const turns = history.filter(m => !m.live || m.live.promptVersion === last.live?.promptVersion &&
    m.live.streamID === last.live?.streamID && !m.live.withdrawn && !m.live.uncertain);
  const intent = sessionIntent(last.text);
  if (intent === "status") return guided
    ? "Answer the progress question directly. Explain what remains and resume the current decision. No assessment."
    : "Explain where the lesson stands and what remains. A status question alone is not a request to stop.";
  if (intent === "continue") return "Keep teaching. Respect the learner's new direction. Do not close this turn.";
  if (proposesTask(last.text, task.question)) return "They proposed their own test or method. Respond to what it reveals. Don't treat it as a request to do it for them.";
  const plan = dialoguePlan(turns, settings.scope, settings.practice, "c21");
  if (plan.signal === "help" || plan.signal === "clarify") return plan.direction;
  if (worthDistinguishing(last.text)) return distinctionCheck;
  if (!offer && finalConnection(lesson)?.asked) return connectionAsked;
  if (!guided && !offer && !lesson.guidedNext && phase === "consolidation" && plan.signal === "regular") {
    return "Bring the learner's reasoning back to the goal. If it holds, give the personalized close now. Probe only a real remaining gap.";
  }
  if (advice) return advice;
  return plan.signal !== "regular" || plan.level !== "understand" ? plan.direction || null : null;
}

// Send the question and its purpose first. The phone already has the full
// current exercise and releases it on the first words in either direction.
export function openingReference(lesson: TutorLesson) {
  if (lesson.settings.sourceIDs.length || "pendingGoal" in lesson) return "";
  const topic = lesson.guide?.startTopic;
  return [topic ? "Start with " + quote(topic) : "", "Purpose " + quote(sessionOutcome(lesson))].filter(Boolean).join("\n");
}

export function livePlan(lesson: TutorLesson, proficiency?: Proficiency | null, difficulties?: Difficulties,
  offer?: Offer, opening = false, coaching?: Progress, phase?: SessionArc["phase"], trace?: BriefTrace): LivePlan {
  if (lesson.settings.sourceIDs.length) return { focus: "", transition: null };
  // Problem mode's temporary objective has no relationship to the question
  // the student is about to bring. Never send that goal or its answers.
  if ("pendingGoal" in lesson) return { focus: "Await the student's own problem. No active topic or offer.", transition: null };

  const { objective, current, settings, detour, suggestion } = lesson;
  const progress = proficiency?.objectiveID === objective.id && proficiency.objectiveVersion === objective.version
    ? proficiency : null;
  const focus = current.targetCriterionIDs?.length ? current.targetCriterionIDs : objective.criteria.map(c => c.id);
  const rank = (id: string) => (focus.includes(id) ? 0 : 2) + (id === progress?.nextCriterionID ? 0 : 1);
  const criteria = [...objective.criteria].sort((a, b) => rank(a.id) - rank(b.id));
  const parts: string[] = [];
  let remaining = opening ? 2_500 : lesson.guide ? 2_200 : 1_900;
  if (trace) trace.limit = remaining;
  function add(line: string, field = "guidance") {
    const bytes = Buffer.byteLength(line) + 1;
    if (trace && bytes > remaining) trace.skipped.push({ field, line, bytes, remaining });
    if (bytes > remaining) return false;
    remaining -= bytes;
    parts.push(line);
    return true;
  }

  add("Private plan. " + settings.mode + " · " + settings.scope + " · " + settings.practice + " · " + settings.feedback);
  if (phase) add("Current phase " + phase + ". Adapt to what the learner actually does.");
  const planned = reservedStep(lesson);
  const next = lesson.guide && offer && planned?.guidedPrompt === offer.question &&
    !detour && !suggestion && !current.wrapped && !activeBoundary(lesson) && !teachingNeed(lesson) &&
    phase !== "closing" && phase !== "complete" ? planned : null;
  let transition: string | null = null;
  const connection = !planned && !offer && phase !== "closing" && phase !== "complete" ? finalConnection(lesson) : null;
  if (detour) add("Agreed practice " + quote(detour));
  else if (suggestion) add("Pending practice " + quote(suggestion.question ?? suggestion.skill));
  else if (next) {
    add("Give them one low-pressure attempt. If unfamiliar, orient briefly and let them use it. Do not force a guess.");
    const bridge = displayBeforeAsking(lesson, next) ? presentationBridge(lesson) : null;
    transition = bridge
      ? "Join their answers. Probe one missing part before explaining. Once clear, announce once and wait for display: " + quote(bridge)
      : "Join their answers. Probe one missing part before explaining. Once clear, bridge by name to " + quote(next.topic) +
        ". If unfamiliar, orient briefly. Otherwise ask once without hints, verbatim " + quote(next.guidedPrompt);
  }
  else if (planned) add("Stay on this activity. No transition or automatic close while work is pending.");
  else if (connection?.asked) add(connectionAsked);
  else if (connection) add("Final idea. Leave the key link for them to make in a case before summarizing it. Count a link they already made.");
  else if (!offer) add("Final idea. Let them use any new help. If already shown or a connecting case was tried, connect their reasoning to the purpose and conclude without another question.");
  const outcome = sessionOutcome(lesson);
  if (lesson.guide?.outline) add("Lesson part " + lesson.guide.steps + " of " + (lesson.guide.steps + lesson.guide.outline.length));
  add("Lesson purpose " + quote(outcome));
  if (outcome !== objective.title) add("This step " + quote(objective.title));
  if (current.wrapped) add("Current exercise closed. No more questions unless the learner continues.");
  if (current.board.ui) add(activityRequirements(current.board.ui, !!current.groupCheck));
  else if (reactionTable(current.board)) add("Coefficient steppers. The display calculates atom counts.");
  if (detour) return { focus: parts.join("\n"), transition: null };

  // Give each current idea a chance to appear before adding supporting
  // excerpts. The short status describes evidence on this exact criterion,
  // never an inferred grade, diagnosis, or a quote from a student's history.
  const seen = new Set<string>();
  const groups = criteria.map(c => {
    const latest = progress?.criteria.find(skill => skill.criterionID === c.id)?.latest;
    const note = !proficiency ? lesson.recognitions?.findLast(item => item.criterionIDs.includes(c.id)) : undefined;
    const difficulty = difficulties?.find(item => item.criterionID === c.id);
    const tags = [focus.includes(c.id) ? "current" : "related"];
    if (latest?.result === "understood" || latest?.result === "met") {
      tags.push(latest.assisted ? "shown with help" : "shown unaided");
    } else if (note?.kind === "understood") {
      tags.push(note.assistedCriterionIDs.includes(c.id) ? "shown with help" : "shown unaided");
    }
    if (current.assistedCriterionIDs.includes(c.id)) tags.push("help already given");
    if (difficulty) tags.push("possible " + difficulty.kind + " difficulty");
    const key = "C" + (objective.criteria.indexOf(c) + 1);
    return { key, label: key + " course (" + tags.join(", ") + ") ", meaning: c.meaning,
      supported: current.assistedCriterionIDs.includes(c.id) || latest?.assisted === true,
      excerpts: c.evidence.toSorted((a, b) => Number(/[:：]\s*$/u.test(a.quote)) - Number(/[:：]\s*$/u.test(b.quote)))
        .map(e => quote(e.quote)) };
  });
  const represented = new Map<string, string>();
  for (const { label, excerpts, key } of groups) {
    for (const excerpt of excerpts) {
      const source = represented.get(excerpt);
      if (source && add(label + "same excerpt as " + source, key + " shared citation")) break;
      if (!add(label + excerpt, key + " excerpt")) continue;
      represented.set(excerpt, key);
      seen.add(excerpt);
      break;
    }
  }
  const target = criteria[0];
  if (trace) {
    trace.target = target?.id ?? null;
    trace.hasExcerpt = seen.size > 0;
    trace.connection = !!connection;
  }
  // Give the actual decision priority over later topic names. A first
  // exercise can cover several abilities in the same explanation.
  if (!current.wrapped && !suggestion && seen.size) {
    for (const { key, meaning, excerpts, supported } of groups) {
      if (!excerpts.some(excerpt => seen.has(excerpt))) continue;
      add(key + (supported ? " check in a changed case " : " listen for ") + quote(meaning), key + " criterion");
    }
    if (objective.criteria.length > 1) add("Accept several ideas in one answer. A partial answer calls for a question about just the missing link.");
  }
  const material = !detour && !suggestion && !current.wrapped && target && focus.includes(target.id) &&
    lesson.material?.criterionIndices.some(index => objective.criteria[index]?.id === target.id)
    ? lesson.material : undefined;
  if (trace) trace.matched = !!material;
  if (material && seen.size) {
    if (material.explanation) add("If needed, another explanation " + quote(material.explanation), "explanation");
    if (material.misconception) add("Possible confusion, never assume " + quote(material.misconception), "misconception");
    if (material.connection) add("Possible link " + quote(material.connection), "connection");
  }
  for (const idea of lesson.guide?.earlierIdeas ?? []) {
    add("Earlier idea for comparison only " + quote(idea.topic) + " · " + quote(idea.focus));
  }
  if (opening && lesson.lastLiveVersion) {
    const direction = liveAdjustment(lesson, lesson.lastLiveVersion, coaching, offer, phase);
    if (direction) add(direction);
  }
  let practice: string | undefined;
  if (target && seen.size && !suggestion && !current.wrapped && phase !== "closing" && phase !== "consolidation" && phase !== "complete") {
    const skill = progress?.criteria.find(c => c.criterionID === target.id);
    const recent = [...(lesson.guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []),
      ...lesson.history.filter(m => m.role === "tutor").map(m => m.text)];
    const verbal = lesson.guide && current.board.kind === "prompt" && !current.board.progression &&
      !current.work.strokes.length && !lesson.suspended && !activeBoundary(lesson) && !connection?.asked;
    const ladder = practiceLadder(objective, target, current.prompt.text, recent, material, trace);
    const evaluate = settings.scope !== "required" && settings.practice !== "consolidate";
    if (verbal) {
      // Available with the current task, even if the spoken answer overlaps
      // feedback. The reserved next objective stays on its own channel.
      const checked = ladder.checkedApplication ?? (evaluate ? ladder.checkedEvaluation : undefined);
      if (trace) trace.practice = "current decision";
      practice = "After help, explicit doubt or repeated guesses, affirm what holds and leave the open part for them to decide in a changed case. Ignore speech fluency. " +
        "Vary their example first. Invite an everyday example if easy and impersonal, otherwise give a hypothetical. " +
        (connection && !connection.volunteered ? "Let them link it to a relevant earlier idea from " + JSON.stringify(connection.earlier.map(i => i.topic)) + ". " : "") +
        "Skip if demonstrated or stopping. Optional fallback if relevant " +
        (checked ? quote(checked) : ladder.apply);
    }
    if (trace) trace.evaluate = evaluate;
    if (!connection) {
      if (skill?.next === "extend" && evaluate) add("Already applied. Prefer a judgment over basic recall.");
      else if (skill?.next === "transfer" || skill?.next === "independent") add("Try an independent case before giving clues.");
    }
    const narrowReview = next && criteria.length === 1 && skill &&
      (skill.next === "transfer" || skill.next === "extend" || skill.next === "retention" ||
        (skill.next === "independent" && (skill.supported || skill.discussedWithHelp)));
    if (connection) {
      // A prepared case remains an option even on the last goal.
      if (trace) trace.practice = "connecting case";
    } else if (narrowReview) {
      if (trace) trace.practice = "return visit";
      add("This is a return visit. Accept sufficient independent reasoning quickly. Clarify only a specific gap.");
    } else if (!practice && !coaching?.repeated && !coaching?.suggestNext) {
      if (trace) trace.practice = "considered";
      add("Optional application idea " + quote(ladder.apply), "application");
      if (evaluate) add("Optional harder decision " + quote(ladder.evaluate), "evaluation");
    }
  }
  if (!lesson.guide && offer && !suggestion && settings.mode === "topic") add("Only after independent use, next goal " + quote(offer.question));
  for (const { excerpts, key } of groups) {
    for (const excerpt of excerpts) {
      if (!seen.has(excerpt) && add(key + " course " + excerpt, key + " excerpt")) seen.add(excerpt);
    }
  }
  if (opening) add("Purpose " + quote(objective.teachingIntent), "purpose");
  if (!seen.size) add("No course excerpts available here.");
  return { focus: parts.join("\n"), transition,
    ...(practice && { practice, afterHelp: criteria.some(c => focus.includes(c.id) && current.assistedCriterionIDs.includes(c.id)) }),
    ...(!practice && connection && !connection.asked && { synthesis: connectionCheck + "\nRelated topics " + JSON.stringify({ current: connection.current, earlier: connection.earlier, asked: connection.asked }) }) };
}
