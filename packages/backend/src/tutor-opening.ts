import type { LearningObjective, ObjectiveActivity, ObjectiveCriterion } from "@knowledge/contracts";
import { randomUUID } from "node:crypto";
import { courseEntry } from "./course.js";
import { coursePlan, teachingCourse } from "./tutor-planning.js";
import { firstExamples } from "./tutor-course-entry.js";
import { tutor060, tutor062 } from "./tutor-version.js";
import { originalCanvasResource } from "./tutor-canvas.js";
import { DomainError, stringValue } from "./core.js";
import { openingActivity, requiresTreatmentEvaluation, usableActivity } from "./objectives-design.js";
import { openingBoard, validateGeneratedBoard, type TutorBoard } from "./tutor-board.js";
import { balancingExercise, particleActivity } from "./tutor-reaction.js";
import { oneQuestion } from "./tutor-conversation.js";
import { applicationQuestions, freshQuestion, leadingQuestion } from "./tutor-application.js";
import type { TutorMaterial } from "./tutor-material.js";
import { reviewLanguage } from "./tutor-language.js";
import { rateComparison, varyGraph } from "./tutor-graph-variants.js";
import { criterionCurve, curveOpening, rateQuestion } from "./tutor-math-visual.js";
import { practicePriority } from "./tutor-progress.js";
import type { TutorContext, TutorReply } from "./tutor-teaching.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { OpeningTrace } from "./tutor-diagnostic-trace.js";

// Shuffling labels can reverse an instruction that refers to their positions.
// Only recover a relation supported by the selected criterion. The learner
// decides which end is which. An association alone supplies no direction.
function oriented(task: ObjectiveActivity, criterion: ObjectiveCriterion) {
  if (task.kind !== "connections" || !/\b(?:first|left)\b.*\b(?:second|right)\b/iu.test(task.prompt)) return task;
  if (task.labels.length !== 2) return null;
  const meaning = criterion.meaning;
  let prompt: string;
  if (/\b(?:precedes?|before|follows?|comes after)\b/iu.test(meaning)) {
    prompt = "Connect the earlier event to the later one.";
  } else if (/\b(?:influence[sd]?|affects?|contributes? to|leads? to|causes?|regulates?|controls?)\b/iu.test(meaning)) {
    prompt = "Connect the factor that can have an influence to the idea it affects.";
  } else {
    return null;
  }
  return { ...task, prompt };
}

type Questions = { direct: string; application?: string; broad?: boolean };

// Keep a proper name or acronym intact. Only use wording from the
// checked objective for a concept that appears under a user-edited label.
function namedTopic(goal: LearningObjective, visibleTopic: string) {
  const label = visibleTopic.trim().replace(/\s+/gu, " ").replace(/[.。]+$/u, "");
  if (!label || label.length > 96 || /[?!<>。！？]|\p{Cc}|\p{Cf}|https?:\/\//iu.test(label)) return "";
  const lower = label.toLowerCase();
  for (const phrase of [goal.title, ...goal.criteria.map(c => c.meaning),
    ...goal.criteria.flatMap(c => c.evidence.slice(0, 1).map(e => e.quote))]) {
    const index = phrase.toLowerCase().indexOf(lower);
    if (index < 0 || /[\p{L}\p{N}]$/u.test(phrase.slice(0, index)) ||
        /^[\p{L}\p{N}]/u.test(phrase.slice(index + label.length))) continue;
    const name = phrase.slice(index, index + label.length).toWellFormed();
    // Keep an article the course actually used. Guessing one from a label
    // alone produces awkward speech for names and uncountable nouns.
    return /\bthe\s+$/iu.test(phrase.slice(0, index)) ? "the " + name : name;
  }
  return "";
}

function subjectPhrase(phrase: string) {
  return !/^(?:it|they|this|that|how|why|what|when|where|which|whether|use|uses|by)\b|[.,;?!]|(?:^|\s)(?:is|are|has|have|no|not|never|cannot|doesn’t|doesn't)\b/iu.test(phrase);
}

// A checked topic can orient the greeting without scripting its first words.
export function openingTopic(goal: LearningObjective, visibleTopic: string) {
  const topic = namedTopic(goal, visibleTopic);
  if (!topic || !subjectPhrase(topic) || topic.split(/\s+/u).length > 9 ||
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’&()/‑–-]*$/u.test(topic) ||
      /^(?:explain|show|identify|define|compare|give|use|ignore|say|ask|repeat|read|describe)\b/iu.test(topic)) return "";
  return topic;
}

// Older and source-limited lessons may have only a checked capability.
// Ask for the missing relationship or distinction. Never turn
// a criterion's asserted answer into a scenario or read the rubric aloud.
function questionsFor(goal: LearningObjective, criterion: ObjectiveCriterion, topic: string): Questions {
  const clean = (s: string) => s.trim().replace(/\s+/gu, " ").replace(/[.。]+$/u, "");
  const task = clean(goal.title);
  if (oneQuestion(task) && !leadingQuestion(task)) return { direct: task };
  const rate = rateQuestion(criterion.meaning, task);
  if (rate && reviewLanguage({ objective: goal }) === "en") return { direct: rate };
  // An unfamiliar capability may be an assertion, including its answer.
  // Only a checked activity or a usable question can be read verbatim.
  const action = /^(define|explain|describe|identify|recognize|discuss|summari[sz]e|classify|compare|distinguish|differentiate|contrast|calculate|compute|solve|derive|evaluate|apply|analy[sz]e|use|predict|interpret|model|illustrate|demonstrate|justify|assess|determine|outline|relate|show|state|represent|give) (.+)$/iu.exec(task);
  if (!action) {
    if (reviewLanguage({ objective: goal }) !== "en") return { direct: "" };
    return { direct: topic ? "How would you explain " + topic + " in your own words?" : "", broad: true };
  }
  const skill = action[2]!.replace(/^(?:a |the )?(?:noted|stated|reported|listed) /iu, "");
  const claim = clean(criterion.meaning).replace(/^(?:states?|identif(?:y|ies)|explains?|describes?|recognizes?|defines?) (?:(?:that|how) )?/iu, "");
  // A timing or order objective needs a temporal decision. Asking for an
  // example of the subject alone can never recover the requested duration.
  const timing = /^(?:the )?(?:timing|duration|length|order|position)(?: and (?:duration|position|order|timing))? of (.{2,80})$/iu.exec(skill);
  if (timing && subjectPhrase(timing[1]!)) {
    const event = timing[1]!;
    const duration = /\b(?:lasts?|duration|length of time|how long)\b/iu.test(claim);
    const order = /\b(?:before|after|precedes?|follows?|during|begins?|starts?|first|last in)\b/iu.test(claim);
    if (duration && order) return {
      direct: "When does " + event + " occur, and for how long?",
      application: "How would you place " + event + " on a timeline, including its duration?",
    };
    if (duration) return { direct: "How long does " + event + " last?" };
    if (order) return { direct: "When does " + event + " occur?" };
  }
  const features = /^(?:the )?(?:main |key |distinguishing )?(?:features|characteristics|properties) of (.{2,70})$/iu.exec(skill);
  if (features && subjectPhrase(features[1]!)) return {
    direct: "What are the main features of " + features[1] + "?",
    application: "What clues would help you recognize " + features[1] + "?",
  };
  const role = /^(.{2,65}?)['’]s (?:role|function) (?:in|within) (.{2,65})$/iu.exec(skill);
  if (role && subjectPhrase(role[1]!) && subjectPhrase(role[2]!)) return {
    direct: "What role does " + role[1] + " play in " + role[2] + "?",
    application: "How could you tell whether " + role[1] + " is involved in " + role[2] + "?",
  };
  const relationship = /^how (.{2,55}?) (?:combines|links|connects|integrates) (.{2,55}?) (?:with|to) (.{2,55})$/iu.exec(skill);
  if (relationship && relationship.slice(1).every(subjectPhrase)) {
    const [, process, first, second] = relationship;
    return { direct: "How do " + first + " and " + second + " work together in " + process + "?" };
  }
  // Use only a situation already named in this criterion. Leave the
  // connection for the learner to explain, even on a return visit.
  const illustration = /^(\p{L}+ing [^,;.?!]{3,110}) (?:illustrates|demonstrates) (?:its use|this (?:idea|process|concept))$/iu.exec(claim);
  if (illustration && topic) return { direct: "How does " + illustration[1] + " illustrate " + topic + "?" };
  const object = /\bof ([\p{L} -]{3,46})$/iu.exec(skill)?.[1];
  if (topic && object && subjectPhrase(object) && !/\b(?:and|or|in|by|from|without|to|with|for)\b/iu.test(object) &&
      claim.toLowerCase().startsWith(topic.toLowerCase() + " ") &&
      claim.toLowerCase().endsWith(" " + object.toLowerCase())) {
    const process = claim.slice(topic.length + 1, -object.length - 1);
    if (/^(?:\p{L}+ly )?\p{L}{3,}s and \p{L}{3,}s$/iu.test(process)) {
      return { direct: "What does " + topic + " do with " + object + "?" };
    }
  }
  const example = /^uses? (.{2,70}?) as an example of\b/iu.exec(claim);
  if (example && topic) return { direct: "What role does " + topic + " play in " + example[1] + "?" };

  const condition = /^(.{2,65}?) (?:is|are) [\p{L}-]+ ((?:during|when|while) [^,;.]{2,70})$/iu.exec(claim);
  if (condition && subjectPhrase(condition[1]!)) return {
    direct: "What happens to " + condition[1] + " " + condition[2] + "?",
    application: "If you monitored " + condition[1] + " " + condition[2] + ", what would you expect to observe?",
  };
  const effect = /^(.{2,58}?) (?:(may|might|can|could) )?(?:blocks?|prevents?|controls?|regulates?|inhibits?|stimulates?|increases?|decreases?) (.{2,70})$/iu.exec(claim);
  if (effect && subjectPhrase(effect[1]!)) return {
    direct: "How " + (effect[2] ?? "can") + " " + effect[1] + " affect " + effect[3] + "?",
    application: "What might happen to " + effect[3] + " if " + effect[1] + " changed?",
  };
  const contrast = /^(?:distinguish|differentiate|compare|contrast) (?:between )?(.{2,65}?) (?:and|from|with|to) (.{2,65})$/iu.exec(task);
  if (contrast && subjectPhrase(contrast[1]!) && subjectPhrase(contrast[2]!)) {
    const pair = contrast[1] + " and " + contrast[2];
    return {
      direct: "What’s one important difference between " + pair + "?",
      application: "What clue would help you tell " + pair + " apart in an example?",
    };
  }
  // Keep both sides even after the prepared question has been used.
  // A membership relation calls for the part's place in the whole.
  const link = /^(?:the )?(?:association|relationship|connection|link) between (.{2,65}?) and (.{2,65})$/iu.exec(skill) ??
    /^relate (.{2,65}?) to (.{2,65})$/iu.exec(task);
  if (link && subjectPhrase(link[1]!) && subjectPhrase(link[2]!)) {
    const pair = link[1] + " and " + link[2];
    const whole = /\b(?:part|step|stage|phase|component|element) (?:in|of|within) (.+)$/iu.exec(claim)?.[1];
    if (whole && whole.split(/[,;:]/u)[0]?.trim().toLowerCase() === link[2]!.toLowerCase()) {
      return { direct: "Where would you place " + link[1] + " within " + link[2] + "?",
        application: "How would you show the role of " + link[1] + " in " + link[2] + "?" };
    }
    return { direct: "How are " + pair + " connected?",
      application: "What example illustrates the link between " + pair + "?" };
  }
  const sequence = /^(?:the )?(?:timing and position|place|position|role) of (.{2,65}?) (?:within|in) (.{2,65})$/iu.exec(skill);
  if (sequence) return { direct: "Where does " + sequence[1] + " fit in " + sequence[2] + "?" };
  if (/^(?:calculate|compute|solve|derive|determine|apply|use)$/iu.test(action[1]!) && task.length < 145 &&
      subjectPhrase(skill) && !/\b(?:because|therefore|hence|using|since|that|by|so)\b|[=<>]/iu.test(skill)) {
    const procedure = action[1]!.toLowerCase() + " " + action[2];
    return { direct: "What’s the first step you’d take to " + procedure + "?",
      application: "How would you check your work if you had to " + procedure + "?" };
  }

  const definition = /^(.{2,65}?) as [^,.;]+/iu.exec(claim)?.[1];
  const name = definition && subjectPhrase(definition) ? definition : "";
  const noun = /^(?:define|describe|explain|identify)$/iu.test(action[1]!) && skill.length <= 78 &&
    subjectPhrase(skill) && !/\b(?:as|that|because|by|with|for|to|into|from)\b|[=<>]/iu.test(skill) ? skill : "";
  const subject = name || topic || noun;
  if (subject) return {
    direct: "How would you explain “" + subject + "” in your own words?",
    application: "What’s a good example of “" + subject + "”?",
    broad: !name || name.toLowerCase() === topic.toLowerCase(),
  };
  // An imperative can still give away a proposition ("State that …").
  // Leave this opportunity open rather than asking for repetition.
  return { direct: "" };
}

// No usable case was prepared. Invite a choice instead of asking the
// learner to explain an unnamed idea or repeating the assessment key.
function clarification(goal: LearningObjective) {
  switch (reviewLanguage({ objective: goal })) {
    case "de": return "Möchtest du mit einem kurzen Beispiel anfangen oder zuerst etwas fragen?";
    case "es": return "¿Quieres empezar con un ejemplo breve o prefieres hacer una pregunta?";
    case "fr": return "Tu veux commencer par un exemple ou poser une question d’abord ?";
    case "it": return "Vuoi iniziare con un breve esempio o preferisci fare una domanda?";
    case "pt": return "Quer começar com um exemplo curto ou fazer uma pergunta primeiro?";
    default: return "Would you like to try a short example or ask a question first?";
  }
}

export function offerFirstCase(lesson: TutorLesson) {
  const { current, settings, history } = lesson;
  // A typed status interruption preserves the original prompt version.
  // A spoken task may already have replaced it without changing the board.
  return current.firstCase === true && current.prompt.version === 1 && !lesson.spokenOpening && !lesson.lastLiveVersion &&
    history[0]?.action === "start" && history.slice(1).every(m => m.action === "ask" && !m.live) &&
    settings.mode === "topic" && !settings.reading &&
    !("pendingGoal" in lesson) && !lesson.suspended && !lesson.detour && !lesson.suggestion &&
    !current.wrapped && !current.draft && !current.work.strokes.length && current.board.kind === "prompt";
}

type Opportunity = { task: ObjectiveActivity; focus: ObjectiveCriterion; supplemental: boolean; board?: TutorBoard;
  origin?: string };
function verbal(text: string, goal: LearningObjective, focus: ObjectiveCriterion): ObjectiveActivity {
  return { kind: "prompt", prompt: text, labels: [], points: [], criterionIndices: [goal.criteria.indexOf(focus)] };
}

function opening(choice: Opportunity, goal: LearningObjective, assessable = true): TutorReply {
  const targets = assessable ? [choice.focus] : [];
  const construction = choice.task.graph?.construction;
  const boardCases = (choice.task.cases ?? []).map(({ points, prompt, graph, criterionIndex }) =>
    opening({ task: { kind: "graph", labels: [], points, prompt, graph, criterionIndices: [criterionIndex] },
      focus: goal.criteria[criterionIndex]!, supplemental: choice.supplemental }, goal, assessable));
  return {
    objectiveID: goal.id, text: choice.task.prompt, move: "stay", caseKind: "practice", pointer: null,
    edit: null, probeCriterionID: null, board: choice.board ?? openingBoard(choice.task),
    targetCriterionIDs: targets.map(c => c.id), helpedCriterionIDs: [],
    boardEvidenceCriterionIDs: construction === "whole" ? targets.map(c => c.id) : [],
    ...((construction === "part" || choice.task.kind === "activity") && { constructionCriterionIDs: targets.map(c => c.id) }),
    ...(assessable && choice.task.graph?.lineCheck && { lineCheck: choice.task.graph.lineCheck }),
    ...(boardCases.length && { boardCases }),
    assessments: [], recognition: null, suggestion: null,
    citations: targets.flatMap(c => c.evidence), supplemental: choice.supplemental,
  };
}

// The learner chose a new case. Keep the assisted exercise available
// through Switch board without marking it understood.
export function practiceExample(goal: LearningObjective, { focus, prompt }: { focus: ObjectiveCriterion; prompt: string }): TutorReply {
  const task = verbal(prompt, goal, focus);
  return { ...opening({ task, focus, supplemental: true }, goal), move: "moveOn" };
}

// Older exercises and local alternatives must pass the same interaction
// checks as newly prepared boards. A rejected one leaves the goal usable.
function firstValid(choices: Opportunity[], goal: LearningObjective, accept: (prompt: string) => boolean, trace?: OpeningTrace) {
  for (const choice of choices) {
    if (!accept(choice.task.prompt)) continue;
    try {
      const reply = opening(choice, goal);
      if (trace && choice.origin) trace.origin = choice.origin;
      return reply;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== "INVALID_TUTOR_BOARD") throw error;
    }
  }
  return null;
}

// Validate the assigned task independently of optional follow-on cases.
// A bad extension can be dropped, never the main question's own givens.
function availableOpening(candidate: ObjectiveActivity | null | undefined, goal: LearningObjective,
  topic: string, activities: boolean) {
  if (!candidate) return;
  const parsed = openingActivity.safeParse(candidate);
  if (parsed.success && usableActivity(parsed.data, goal.criteria, topic, goal)) {
    const task = parsed.data;
    if (task.kind !== "activity" || activities) return task;
    // A standalone question with only free entry can still be answered
    // aloud. Never hide inventory, options or an interaction it requires.
    const ui = task.ui;
    if (!ui || ui.pieces.length || ui.groups.length || ui.links !== "none" ||
        ui.fields.length !== 1 || ui.fields[0]?.kind !== "text" ||
        /\b(?:drag|tap|enter|type|select|click|field|box|shown|below|above)\b/iu.test(task.prompt)) return;
    const question = { ...task, kind: "prompt" as const, ui: null };
    if (usableActivity(question, goal.criteria, topic, goal)) return question;
    return;
  }
  if (candidate.kind !== "graph" || !candidate.cases?.length) return;
  const base = openingActivity.safeParse({ ...candidate, cases: [] });
  if (base.success && usableActivity(base.data, goal.criteria, topic, goal)) return base.data;
}

// Prefer the verified activity. Older objectives have no prepared activity.
// Build a question from the goal without calling a second model on launch.
export function topicOpening(context: TutorContext, goal: LearningObjective, lastPrompt?: string,
  refreshed?: ObjectiveActivity | null, visibleTopic = "", workedOn: string[] = [], opened: string[] = [],
  material?: TutorMaterial, curveControls = false, observation?: OpeningTrace): TutorReply {
  // Keep the selection path outside the reply, including for a reserved
  // handoff. This records the successful branch, never a proposed answer.
  function selected<T extends TutorReply | null | undefined>(reply: T, path: string): T {
    if (reply && observation) observation.path = path;
    return reply;
  }
  const state = !context.restricted && context.proficiency?.objectiveID === goal.id &&
    context.proficiency.objectiveVersion === goal.version ? context.proficiency : null;
  const prior = context.previousEvidence.filter(e => e.objectiveID === goal.id);
  const priority = (id: string) => {
    // On a first encounter nextCriterionID only reflects storage order.
    // Let all unseen criteria tie so a checked exercise can win.
    if (state?.nextCriterionID === id && state.next !== "introduce") return -1;
    const item = prior.find(e => e.criterionID === id);
    return practicePriority(stringValue(item?.result), item?.assisted === true, stringValue(item?.caseKind));
  };
  const criteria = [...goal.criteria].sort((a, b) => priority(a.id) - priority(b.id));
  // The next opportunity belongs to a particular criterion. Success on
  // one part of a compound goal does not move its other parts up a level.
  const firstStep = (target: ObjectiveCriterion) => {
    const skill = state?.criteria.find(c => c.criterionID === target.id);
    if (!skill || skill.next === "resolve" || skill.next === "introduce") return "direct";
    if (context.scope !== "required" && context.practice !== "consolidate" &&
        (skill.next === "extend" || (skill.next === "transfer" && context.practice === "stretch"))) return "review";
    return "application";
  };
  const focus = criteria[0]!;
  const eligible = criteria.filter(c => priority(c.id) === priority(focus.id));
  const discussed = [...(context.earlierTasks ?? []), ...workedOn];
  const previous = [...opened, ...discussed, ...(lastPrompt ? [lastPrompt] : [])];
  const course = !context.restricted && courseEntry(goal);
  // A first look can start with one concrete action before interpreting
  // a display. Keep the display available on a later visit. Unreviewed
  // work is never treated as proof of familiarity.
  if (course && context.courseVisit?.voiceVersion === tutor062 && !context.courseVisit.reviewed &&
      !prior.length && !previous.length) {
    const example = firstExamples.get(course.spec.code);
    const target = example && goal.criteria[example.criterion];
    if (example && target && eligible.includes(target)) {
      return selected(opening({ task: verbal(example.question, goal, target), focus: target, supplemental: true }, goal),
        "prepared course introduction");
    }
  }
  if (course && context.workspaceControls && context.activityControls) {
    const { visual, visualTargets } = course.spec;
    const targets = visualTargets.map(i => goal.criteria[i]!);
    if (targets.some(t => eligible.includes(t)) && !previous.includes(visual.plan.description)) {
      const { board } = originalCanvasResource(visual.plan, visual.plan.description, goal);
      validateGeneratedBoard(board);
      const task = verbal(board.instructions,goal,targets[0]!);
      const reply = opening({task, focus:targets[0]!, supplemental:true, board:{...board,id:randomUUID()}},goal);
      reply.targetCriterionIDs = targets.map(t => t.id);
      reply.citations = targets.flatMap(t => t.evidence);
      return selected(reply,"prepared course visual");
    }
  }
  if (course && context.courseVisit) {
    const options = (context.courseVisit.voiceVersion === tutor060
      ? teachingCourse(goal)?.returnCases : coursePlan(goal, context.courseVisit.voiceVersion)?.prepared.returnCases) ?? [];
    const preferred = options[(context.courseVisit.returnCase ?? 1) - 1];
    const cases = preferred ? [preferred, ...options.filter(item => item !== preferred)] : options;
    // Keep an untouched display on the first visit. Once seen, choose a
    // different case with a real criterion and the original course proof.
    const next = cases.find(item => eligible.includes(goal.criteria[item.criterion]!) && !previous.includes(item.question));
    if (next) {
      const target = goal.criteria[next.criterion]!;
      return selected(opening({ task: verbal(next.question, goal, target), focus: target, supplemental: true }, goal),
        "prepared course investigation");
    }
  }
  const prepared: Opportunity[] = [];
  const familiar: TutorReply[] = [];
  const verified: ObjectiveActivity[] = context.restricted ? [] : [refreshed, goal.openingActivity]
    .flatMap(task => availableOpening(task, goal, visibleTopic, !!context.activityControls) ?? []);
  const english = !context.restricted && reviewLanguage({ objective: goal }) === "en";
  // Keep the vetted criterion, with a controllable representation of
  // its quoted quantities. Only some tasks require an explanation.
  if (english) {
    for (const criterion of eligible) {
      const index = goal.criteria.indexOf(criterion);
      if (context.activityControls) {
        const task = verified.find(t => t.criterionIndices[0] === index);
        const adapted = task?.kind !== "activity" ? particleActivity(criterion, index, task ?? undefined) : undefined;
        const activity = task?.kind === "activity" ? task : adapted?.task;
        if (activity) {
          const ready = firstValid([{ task: activity, focus: criterion, supplemental: false }], goal, () => true);
          if (ready) {
            if (adapted) ready.groupCheck = { criterionID: criterion.id, groups: adapted.expected, whole: adapted.whole };
            if (freshQuestion(discussed, ready.text)) return selected(ready, adapted ? "adapted activity" : "prepared activity");
            familiar.push(ready);
          }
        }
      }
      const prompt = verified.find(t => t.kind === "prompt" && t.criterionIndices[0] === index)?.prompt;
      const board = balancingExercise(goal, criterion, previous, prompt) ??
        (previous.length ? balancingExercise(goal, criterion, [], prompt) : undefined);
      if (!board) continue;
      try { validateGeneratedBoard(board); }
      catch (error) {
        if (error instanceof DomainError && error.code === "INVALID_TUTOR_BOARD") continue;
        throw error;
      }
      const reply = opening({ task: verbal(board.instructions, goal, criterion), focus: criterion, supplemental: false, board }, goal);
      const exercise = { ...reply, constructionCriterionIDs: [criterion.id] };
      if (freshQuestion(discussed, exercise.text)) return selected(exercise, "constructed board");
      familiar.push(exercise);
    }
  }
  for (const candidate of verified) {
    if (candidate.kind === "graph" && candidate.graph) {
      const { points, graph, prompt, cases = [], criterionIndices } = candidate;
      const original = { points, graph, prompt, criterionIndex: criterionIndices[0]! };
      const originals = [original, ...cases];
      const chain = originals.map(c => varyGraph(c, goal, previous, visibleTopic));
      const focusIndex = goal.criteria.indexOf(focus);
      if (!chain.some(c => c.criterionIndex === focusIndex)) {
        const comparison = rateComparison(original, goal, focusIndex, previous, visibleTopic);
        // A comparison displays the completed line. Never queue its
        // original construction as an independent attempt afterward.
        if (comparison) prepared.push({ task: { kind: "graph", labels: [], points: comparison.points,
          graph: comparison.graph, prompt: comparison.prompt, criterionIndices: [focusIndex] },
          focus, supplemental: true, origin: "graph comparison" });
      }
      // A later board can address a different, still-open criterion.
      // Start there instead of silently turning it into a verbal task.
      for (const [index, exercise] of chain.entries()) {
        const target = goal.criteria[exercise.criterionIndex]!;
        if (!eligible.includes(target)) continue;
        prepared.push({ task: { kind: "graph", labels: [], points: exercise.points, graph: exercise.graph,
          prompt: exercise.prompt, criterionIndices: [exercise.criterionIndex], cases: chain.slice(index + 1, index + 3) },
          focus: target, supplemental: false, origin: exercise !== originals[index] ? "graph variation" :
            index ? "prepared graph case" : "prepared graph" });
      }
      continue;
    }
    const target = goal.criteria[candidate.criterionIndices[0]!]!;
    if (!eligible.includes(target)) continue;
    const task = oriented(candidate, target);
    if (!task || (task.kind === "prompt" && leadingQuestion(task.prompt))) continue;
    prepared.push({ task, focus: target, supplemental: false, origin: task !== candidate ? "oriented variation" : "prepared task" });
  }

  // A verified application can open a return visit. A reviewed challenge
  // is an option only after independent use and within the intended scope.
  const target = material && goal.criteria[material.criterionIndices[0]!];
  if (!context.restricted && target && eligible.includes(target)) {
    const cases = applicationQuestions(goal, target, material, visibleTopic);
    const step = firstStep(target);
    if (cases?.application) {
      const option = { task: verbal(cases.application, goal, target), focus: target, supplemental: true, origin: "application" };
      if (step === "direct") prepared.push(option);
      else prepared.unshift(option);
    }
    if (cases?.review && step === "review") {
      prepared.unshift({ task: verbal(cases.review, goal, target), focus: target, supplemental: true, origin: "evaluation" });
    }
  }
  const visuals = prepared.filter(c => c.task.kind !== "prompt");
  if (curveControls && english && !requiresTreatmentEvaluation(goal)) {
    // Keep an approved setup available even when the learner now needs
    // another part of the same skill. Never use a transcript as a source.
    const sources = prepared.filter(c => c.task.kind === "prompt");
    for (const task of verified) {
      const owner = goal.criteria[task.criterionIndices[0]!]!;
      if (task.kind === "prompt" && !eligible.includes(owner) && !leadingQuestion(task.prompt)) {
        sources.push({ task, focus: owner, supplemental: false });
      }
    }
    for (const criterion of eligible) {
      function offer(board: TutorBoard, supplemental: boolean) {
        const task = verbal(board.instructions, goal, criterion);
        if (leadingQuestion(task.prompt) || !usableActivity(task, goal.criteria, visibleTopic, goal)) return;
        visuals.push({ task, focus: criterion, supplemental, board, origin: "curve representation" });
      }
      for (const source of sources) {
        const board = curveOpening(source.task.prompt, source.focus, criterion, previous);
        if (board) offer(board, source.supplemental || board.instructions !== source.task.prompt);
      }
      if (!visuals.some(c => c.focus === criterion)) {
        const prompts = sources.filter(c => c.focus === criterion).map(c => c.task.prompt);
        const board = criterionCurve(criterion, previous, prompts);
        if (board) offer(board, true);
      }
    }
  }

  // An exercise can change geometry while using the same vocabulary.
  // Prefer unseen visuals, then skipped ones, then the least recent work.
  // Reusing a helpful workspace still requires a fresh learner response.
  const recency = ({ task }: Opportunity) => {
    const seen = (text: string) => text.toLowerCase().includes(task.prompt.toLowerCase());
    return previous.findLastIndex(seen) + (discussed.some(seen) ? previous.length : 0);
  };
  const visual = firstValid(visuals.sort((a, b) => recency(a) - recency(b)), goal, prompt =>
    freshQuestion(discussed, prompt), observation);
  if (visual) return selected(visual, "visual");
  const fresh = (prompt: string) => freshQuestion(previous, prompt);
  const ready = firstValid(prepared, goal, fresh, observation);
  if (ready) return selected(ready, "prepared");

  const topic = namedTopic(goal, visibleTopic);
  if (requiresTreatmentEvaluation(goal)) {
    // A proposed treatment is a claim to qualify, never a recommendation.
    const text = topic
      ? "What evidence would you need to evaluate the claim about “" + topic + "”?"
      : "What evidence would you look for before accepting this claim?";
    return selected(opening({ task: verbal(text, goal, focus), focus, supplemental: false }, goal, false), "qualification fallback");
  }

  // If the first tied skill has already been practised, prefer a fresh,
  // equally useful one. Retain the exact selected task for guided handoff.
  const specific: Opportunity[] = [], broad: Opportunity[] = [];
  for (const criterion of eligible) {
    const { direct, application, broad: general } = questionsFor(goal, criterion, topic);
    const variants = context.restricted ? [direct] :
      firstStep(criterion) === "direct" ? [direct, application] : [application, direct];
    for (const text of variants) {
      if (!text || leadingQuestion(text)) continue;
      const task = verbal(text, goal, criterion);
      if (/[?？؟]/u.test(text) && !usableActivity(task, goal.criteria, visibleTopic, goal)) continue;
      (general ? broad : specific).push({ task, focus: criterion, supplemental: text !== direct });
    }
  }
  // Prefer a previously skipped question over one the learner worked on.
  // Changing only the concept name can still feel like asking the same
  // question twice. Prefer another valid move within this lesson.
  const lastTask = context.earlierTasks?.at(-1) ?? "";
  const moves = [/\bin your own words\b/iu, /\b(?:an?|good) example (?:of|that)\b/iu];
  const previousMove = moves.find(pattern => pattern.test(lastTask));
  if (previousMove) broad.sort((a, b) => Number(previousMove.test(a.task.prompt)) - Number(previousMove.test(b.task.prompt)));
  const options = [...specific, ...broad];
  const skipped = (prompt: string) => prompt !== lastPrompt && freshQuestion(discussed, prompt);
  return selected(firstValid(specific, goal, fresh), "specific fallback") ??
    selected(firstValid(prepared, goal, skipped, observation), "skipped prepared case") ??
    selected(familiar[0], "familiar board") ?? selected(firstValid(visuals, goal, () => true, observation), "repeated visual") ??
    selected(firstValid(broad, goal, fresh), "broad fallback") ??
    selected(firstValid(options, goal, skipped), "skipped fallback") ??
    selected(firstValid(options, goal, prompt => prompt !== lastPrompt), "alternate fallback") ??
    selected(firstValid(options, goal, () => true), "repeated fallback") ??
    selected(firstValid(prepared, goal, () => true, observation), "repeated prepared case") ??
    selected({ ...opening({ task: verbal(clarification(goal), goal, focus), focus, supplemental: false }, goal, false),
      firstCase: true as const }, "clarification fallback");
}
