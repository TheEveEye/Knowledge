import { courseEntry } from "./course.js";
import type { checkObjective } from "./tutor.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { Attempt } from "./tutor-progress.js";
import type { objectiveState } from "./tutor-proficiency.js";
import type { LivePlan } from "./tutor-live-brief.js";
import type { BriefTrace } from "./tutor-diagnostic-trace.js";
import type { GuidedRecap } from "./tutor-topic-summary.js";
import { activityRequirements } from "./tutor-activity.js";
import { preparedQuestion } from "./tutor-application.js";
import { chooseResource } from "./tutor-resource-selection.js";
import { activeBoundary, displayBeforeAsking, presentationBridge, reservedStep } from "./tutor-guided-handoff.js";
import { teachingNeed } from "./tutor-live-focus.js";
import { requiresTreatmentEvaluation } from "./tutor-material.js";
import { sessionOutcome } from "./tutor-session-arc.js";
import { tutor022, tutor040, tutor041, tutor042, usesInvestigation, usesAdvisedTeaching, usesCoursePlanning, uses023Workspace, uses022Teaching } from "./tutor-version.js";
import { liveTeachingPlan } from "./tutor-planning.js";
import { offeredGoal } from "./tutor-transition-language.js";

type State = ReturnType<typeof objectiveState>;
type Offer = { topic: string; question: string } | null;

// A lexical match in earlier speech tells Live to check what it supplied.
// It cannot settle how much of a later decision the learner made alone.
function supportNote(lesson: TutorLesson, kinds: string[] | undefined) {
  return uses023Workspace(lesson.settings.voiceVersion) && kinds?.length === 1 && kinds[0] === "clue"
    ? { possiblePriorCue: true } : { helpGiven: true };
}

// An observation describes only the cited opportunity. Keep a later partial
// alongside an earlier success. No assessor-generated dialogue enters Live.
function observations(lesson: TutorLesson, checks: Attempt[], sessionID: string) {
  const { current, objective } = lesson;
  const here = checks.filter(a => a.sessionID === sessionID && a.episodeID === current.episodeID &&
    a.objectiveID === objective.id && a.objectiveVersion === objective.version && !a.appliedToSessionID &&
    a.result !== "unclear").sort((a, b) => b.version - a.version);
  const items = objective.criteria.flatMap((c, i) => {
    const attempts = here.filter(a => a.criterionID === c.id);
    const latest = attempts[0];
    const success = attempts.find(a => a.result === "met" || a.result === "understood");
    if (!latest && !current.assistedCriterionIDs.includes(c.id)) return [];
    return [{
      skill: i + 1,
      ...(current.assistedCriterionIDs.includes(c.id) && supportNote(lesson, current.support?.[c.id])),
      ...(success && { shown: success.assisted ? "with help" : "unaided", at: success.version,
        ...(success.originalApplication && { ownApplication: true }) }),
      ...(latest && latest !== success && { laterObservation: latest.part ?? latest.result, atTurn: latest.version }),
    }];
  });
  return items;
}

function reservation(lesson: TutorLesson, offer: Offer) {
  if (!offer || lesson.detour || lesson.suggestion || lesson.suspended || lesson.current.wrapped ||
      teachingNeed(lesson) || activeBoundary(lesson)) return null;
  if (!lesson.guide) return "Optional invitation requiring acceptance " + JSON.stringify(offer.question);
  if (lesson.courseInvitation?.offer.question === offer.question) {
    // Keep a reply actionable, but never prompt Live to repeat an invitation
    // the learner has already heard, including after a reconnect or decline.
    if (lesson.history.some(m => m.role === "tutor" && m.live && !m.live.withdrawn && offeredGoal(m.text, offer.topic))) return null;
    return "Optional connection. " + lesson.courseInvitation.link +
      " Only after useful exploration here, if their reasoning is settled and the connection fits, relate it to their example. " +
      "You may ask once, exactly " + JSON.stringify(offer.question) +
      " Wait for acceptance and a new display before switching. Honor a decline or stop.";
  }
  const step = reservedStep(lesson);
  if (!step || step.guidedPrompt !== offer.question) return null;
  const display = displayBeforeAsking(lesson, step);
  const phrase = display ? presentationBridge(lesson) : step.guidedPrompt;
  if (!phrase) return null;
  return "Optional route " + JSON.stringify({ topic: step.topic, [display ? "display announcement" : "question"]: phrase });
}

// Scope belongs to the chosen topic. Keep the exercise outcome untouched for
// selection, review and the user-facing recap. Never disclose a reserved task
// or assume that a second activity has to be completed.
export function pinLivePurpose(lesson: TutorLesson) {
  const { guide, settings, guidedNext } = lesson;
  if (process.env.KNOWLEDGE_TUTOR_LIVE_PURPOSE !== "topic-v1" ||
      !uses022Teaching(settings.voiceVersion) || settings.mode !== "topic" || !settings.guidedTopic ||
      settings.sourceIDs.length || settings.scope === "required" || settings.continueFrom || settings.question ||
      !guide?.topicID || !guide.startTopic || guide.steps !== 1 || guide.livePurpose) return;
  const topic = guide.title.trim().replace(/\s+/gu, " ");
  const start = guide.startTopic;
  if (!topic || topic.length > 100 || start.length >= 100 || topic === start) return;
  const next = guide.outline?.[0];
  const hasRoute = guidedNext && next?.id === guidedNext.objectiveID && next.version === guidedNext.objectiveVersion;
  const text = hasRoute
    ? `For the learner to use “${start}” independently in a new case and explain a connection to another idea in “${topic}”.`
    : `For the learner to apply “${start}” independently in a different situation within “${topic}”.`;
  if (Buffer.byteLength(JSON.stringify(text)) <= 320) guide.livePurpose = { version: "topic-v1", text };
}

function livePurpose(lesson: TutorLesson) {
  if (lesson.settings.scope === "required" || lesson.detour || lesson.suspended || lesson.suggestion ||
      lesson.current.wrapped || activeBoundary(lesson)) return;
  return lesson.guide?.livePurpose?.text;
}

// Carry the same resources into guided handoffs and reconnects. The
// exercise can change during a lesson, so keep its interpretation scoped.
function courseContext(lesson: TutorLesson) {
  const entry = courseEntry(lesson.objective);
  const { settings, current } = lesson;
  if (!entry || lesson.suspended || lesson.detour || settings.sourceIDs.length || settings.reading) return;
  const { topic, spec } = entry;
  const concepts = topic.concepts.filter(c => spec.concepts.includes(c.id));
  const links = topic.connections.filter(c => spec.concepts.includes(c.from));
  const active = settings.mode === "topic" && !lesson.suggestion && !current.wrapped;
  const visible = current.board.instructions === spec.visual.plan.description;
  const withObjectives = settings.voiceVersion === tutor042 || usesCoursePlanning(settings.voiceVersion);
  if ((settings.voiceVersion === tutor041 || withObjectives) && settings.mode === "topic") {
    // Keep questions for the older policies intact. Here the teacher gets
    // the same cases as background, with each solution beside its givens.
    const ref = spec.reference;
    const excerpts = new Set(concepts.map(c => c.description));
    const criteria = lesson.objective.criteria;
    const indexed = criteria.every(c => c.evidence.length && c.evidence.every(e => excerpts.has(e.quote)));
    // Skill numbers connect observations, objectives and evidence. Keep
    // each meaning beside the course reference so both the short opening
    // and later task notes carry it without spending the excerpt budget.
    const objectives = active && withObjectives
      ? Object.fromEntries(criteria.map((c, i) => ["skill " + (i + 1), c.meaning])) : undefined;
    const glossary = concepts.map(c => {
      const skills = criteria.flatMap((criterion, i) =>
        criterion.evidence.some(e => e.quote === c.description) ? [i + 1] : []);
      const key = indexed && skills.length ? " [" + (skills.length === 1 ? "skill " : "skills ") + skills.join(", ") + "]" : "";
      return c.title + key + " — " + c.description;
    });
    const plan = active && !activeBoundary(lesson) ? liveTeachingPlan(lesson) : undefined;
    // A solved parallel example can supply both sides of the very
    // comparison the private plan reserves for independent work.
    const investigating = usesInvestigation(settings.voiceVersion) && plan;
    const lines = [...(plan ? ["Private teaching plan " + JSON.stringify(plan)] : []),
      "Private course reference. Choose what helps with the learner’s idea.",
      ...(objectives ? ["Learning objectives " + JSON.stringify(objectives)] : []),
      topic.overview, spec.resource.explanation,
      ...links.map(c => c.explanation), ...glossary,
      "Optional illustration — " + ref.exampleFocus, spec.resource.example, ref.variation,
      ...(!investigating ? ["Optional worked contrast — " + ref.workedFocus, ref.situation, spec.resource.solution] : [])];
    if (visible) {
      lines.push("Current display", spec.visual.try, spec.visual.data, ref.boardInterpretation);
      if (investigating) lines.push("Optional investigation", spec.visual.notes);
    }
    return { brief: active ? { lessonPurpose: spec.lessonPurpose } : undefined, lines, indexed };
  }
  const brief = active && settings.voiceVersion === tutor040
    ? { lessonPurpose: spec.lessonPurpose, concepts: concepts.map(c => c.title) } : undefined;
  const lines = ["Private course notes. Use selectively. Let the learner reason before giving a solution.",
    topic.overview, ...concepts.map(c => c.title + " — " + c.description),
    ...links.map(c => c.explanation),
    ...Object.entries(spec.resource).map(([role, text]) => role + " — " + text)];
  if (visible) lines.push(spec.visual.try, spec.visual.data, spec.visual.notes);
  return { brief, lines };
}

export function openingNotes(lesson: TutorLesson) {
  if (lesson.settings.sourceIDs.length || "pendingGoal" in lesson) return "";
  if (lesson.settings.reading) return "Section focus " + JSON.stringify({ purpose: lesson.objective.teachingIntent,
    scope: lesson.settings.scope, practice: lesson.settings.practice });
  const outcome = JSON.stringify(sessionOutcome(lesson));
  const course = courseContext(lesson);
  if (course?.brief) return ["Lesson brief " + JSON.stringify(course.brief), "Starting exercise " + outcome, ...course.lines].join("\n");
  const purpose = livePurpose(lesson);
  const summary = purpose ? "Lesson purpose " + JSON.stringify(purpose) + "\nStarting exercise " + outcome : "Purpose " + outcome;
  return [summary,...(course?.lines ?? [])].join("\n");
}

function resourceRecord(items: unknown[], skill: number, role: string, text: string) {
  const field = role === "application" || role === "evaluation" ? "optionalCase" :
    role === "misconception" ? "possibleContrast" : role;
  return JSON.stringify({ observations: items, availableResource: { skill, [field]: text } });
}

// Keep room for one active choice before spending on related skills.
// The phone can replace the record but not the original quotations. Use
// the pinned pool, not today's selection, to keep those quotations stable.
function activeRecordSpace(lesson: TutorLesson, grounded: Set<number>, remaining: number) {
  const { current, settings, resources, objective } = lesson;
  if (!resources || !uses022Teaching(settings.voiceVersion) || current.board.kind !== "prompt" || current.board.progression) return 0;
  const study = resources.mode === "study" && settings.mode === "topic";
  let space = 0;
  function consider(id: string, role: string, text: string) {
    if (!text) return;
    const skill = objective.criteria.findIndex(c => c.id === id) + 1;
    if (!grounded.has(skill)) return;
    let bytes = Buffer.byteLength(resourceRecord([{ skill, ...supportNote(lesson, ["clue"]) }], skill, role, text));
    if (study && bytes > remaining) bytes = Buffer.byteLength(resourceRecord([], skill, role, text));
    if (bytes <= remaining) space = Math.max(space, bytes);
  }
  for (const aid of resources.aids) {
    for (const role of ["explanation", "connection", "misconception"] as const) consider(aid.criterionID, role, aid[role]);
  }
  for (const e of resources.examples) consider(e.criterionID, e.role, e.prompt);
  return space;
}

// One bounded reference for entry, handoff and reconnect. A quoted line is
// either intact or omitted. Subsequent reviews replace only the record.
// A stored lesson alone does not grant quotation rights. The caller must
// have checked its entire objective proof in the current read snapshot.
export function lessonNotes({ lesson }: Awaited<ReturnType<typeof checkObjective>>, sessionID: string, checks: Attempt[], state: State | null,
  offer: Offer, earlier?: GuidedRecap, trace?: BriefTrace, closing = false): LivePlan {
  const { objective, current, guide, settings, material, resources } = lesson;
  if (settings.sourceIDs.length) return { focus: "", transition: null };
  if ("pendingGoal" in lesson) return { focus: "Awaiting their own problem.", transition: null };
  if (settings.reading) return { focus: openingNotes(lesson), transition: null };
  const lines: string[] = [];
  let remaining = 2600;
  if (trace) trace.limit = remaining;
  function add(field: string, data: unknown, traceField = field) {
    const line = field + " " + JSON.stringify(data);
    const bytes = Buffer.byteLength(line) + 1;
    if (bytes > remaining) {
      trace?.skipped.push({ field: traceField, line, bytes, remaining });
      return false;
    }
    remaining -= bytes;
    lines.push(line);
    return true;
  }
  const purpose = sessionOutcome(lesson);
  const course = closing ? undefined : courseContext(lesson);
  const brief = course?.brief;
  const hasTaskNotes = add("Task notes", { ...(brief ? { ...brief, startingExercise: purpose } : { purpose }),
    scope: settings.scope, practice: settings.practice });
  if (lesson.detour) {
    add("Agreed detour", lesson.detour);
    return { focus: lines.join("\n"), transition: null };
  }
  if (current.board.ui) add("Workspace", activityRequirements(current.board.ui, !!current.groupCheck));
  if (lesson.suggestion) add("Awaiting agreement", lesson.suggestion.question ?? lesson.suggestion.skill);
  if (current.wrapped) add("Exercise", "closed");
  if (objective.title !== purpose) add("Current aim", objective.title);
  // The phone refreshes the record independently of the task notes. Keep
  // the excerpt order stable as findings arrive so a newly selected skill
  // cannot rely on a quotation that never fitted at entry.
  const skills = objective.criteria.map((c, i) => ({
    c, index: i + 1, active: !current.targetCriterionIDs?.length || current.targetCriterionIDs.includes(c.id),
    prior: state?.criteria.find(s => s.criterionID === c.id)?.current,
  })).sort((a, b) => Number(b.active) - Number(a.active) ||
    (resources ? 0 : Number(b.c.id === state?.nextCriterionID) - Number(a.c.id === state?.nextCriterionID)));
  const sources = new Map<string, number>();
  const grounded = new Set<number>();
  let reserved: number | undefined;
  for (const { c, index, active, prior } of skills) {
    if (course?.indexed) {
      grounded.add(index);
      for (const { quote } of c.evidence) sources.set(quote, index);
      if (!resources && prior && prior.sessionID !== sessionID)
        add("Previous visit for skill " + index, { result: prior.result, assisted: prior.assisted });
      continue;
    }
    if (resources) {
      if (!active && reserved === undefined) {
        reserved = activeRecordSpace(lesson, grounded, remaining);
        remaining -= reserved;
      }
      // Include the complete set atomically. One sentence can qualify
      // another, and a reference may reuse only the identical set.
      const quotes = [...new Set(c.evidence.map(e => e.quote))];
      const key = JSON.stringify(quotes), shared = sources.get(key);
      if (quotes.length && add("Skill " + index, { [active ? "aim" : "related"]: c.meaning,
        ...(shared ? { sourceAsSkill: shared } : { sources: quotes }) })) {
        if (!shared) sources.set(key, index);
        grounded.add(index);
      }
      continue;
    }
    for (const { quote } of c.evidence) {
      const shared = sources.get(quote);
      if (!add("Skill " + index, { [active ? "aim" : "related"]: c.meaning,
        ...(shared ? { sourceAsSkill: shared } : { source: quote }),
        ...(prior && prior.sessionID !== sessionID && { previousVisit: prior.result, assisted: prior.assisted }) })) continue;
      if (!shared) sources.set(quote, index);
      grounded.add(index);
      break;
    }
  }
  remaining += reserved ?? 0;
  if (!grounded.size) add("Source", "No supporting passage available here");
  const items = observations(lesson, checks, sessionID);
  let record = JSON.stringify(items);
  const observationBytes = Buffer.byteLength(record);
  const study = resources?.mode === "study" && uses022Teaching(settings.voiceVersion) && settings.mode === "topic";
  // The initial focus can stay on the phone for the whole task. Reserve
  // the same room even when there were no related excerpts or the first
  // record did not need a case yet.
  const recordBudget = remaining;
  const recordSpace = study ? reserved ?? activeRecordSpace(lesson, grounded, recordBudget) : 0;
  const fits = (skill: number, role: string, text: string) =>
    Buffer.byteLength(resourceRecord(items, skill, role, text)) <= recordBudget;
  if (resources && uses022Teaching(settings.voiceVersion)) remaining = Math.max(0, remaining - observationBytes);
  const choice = resources && !(course && usesAdvisedTeaching(settings.voiceVersion)) ? chooseResource(lesson, resources, sessionID, checks, grounded,
    state?.nextCriterionID ?? null, closing, study ? fits : undefined) : undefined;
  if (resources && choice) {
    const { target, option, reason } = choice;
    const skill = skills.find(s => s.c.id === target)?.index;
    let bytes = 0;
    if (skill && option) {
      const updated = resourceRecord(items, skill, option.role, option.text);
      const cost = Buffer.byteLength(updated) - observationBytes;
      if (cost <= remaining) {
        remaining -= cost;
        bytes = cost;
        record = updated;
      } else trace?.skipped.push({ field: option.role, line: option.text, bytes: cost, remaining });
    }
    if (trace) {
      trace.target = target ?? null;
      trace.hasExcerpt = grounded.size > 0;
      trace.matched = !!option;
      trace.resource = { mode: resources.mode, edition: resources.edition ?? null, reason,
        role: option?.role ?? null, origin: option?.origin ?? null, taskVersion: option?.version ?? null,
        text: option?.text ?? "", bytes };
    }
    remaining = Math.min(remaining, recordBudget - recordSpace);
    for (const { index, prior } of skills) {
      if (prior && prior.sessionID !== sessionID && grounded.has(index))
        add("Previous visit for skill " + index, { result: prior.result, assisted: prior.assisted });
    }
  }
  const target = skills.find(s => s.active && grounded.has(s.index));
  const matched = target && material?.criterionIndices.includes(target.index - 1) ? material : undefined;
  if (trace && !resources) {
    trace.hasExcerpt = grounded.size > 0;
    trace.target = target?.c.id ?? null;
    trace.matched = !!matched;
    trace.practice = "optional";
  }
  if (earlier) add("Earlier observations", earlier);
  const link = guide?.earlierIdeas?.at(-1);
  if (link) add("Earlier idea", { topic: link.topic, aim: link.focus });
  if (!resources && target && !current.wrapped && !lesson.suggestion && !lesson.suspended) {
    if (current.board.kind === "prompt" && !current.board.progression && !current.work.strokes.length) {
      const recent = [...(guide?.earlierPrompts ?? []), ...(lesson.earlierTasks ?? []), current.prompt.text,
        ...lesson.history.filter(m => m.role === "tutor").map(m => m.text)];
      const example = preparedQuestion(objective, target.c, matched, recent,
        settings.practice === "stretch" && settings.scope !== "required", guide?.currentTopic);
      if (example) {
        const included = add("Optional case for skill " + target.index, example, "application");
        if (trace) trace.practice = included ? "prepared case" : "case omitted for space";
      } else if (trace) trace.practice = "no fresh case";
    }
    if (matched?.explanation) add("Explanation", matched.explanation, "explanation");
    if (matched?.connection) add("Possible connection", matched.connection, "connection");
    if (matched?.misconception) add("Possible contrast", matched.misconception, "misconception");
  }
  if (!resources) for (const { c, index } of skills) {
    if (!grounded.has(index)) continue;
    for (const { quote } of c.evidence) {
      if (!sources.has(quote) && add("Source for skill " + index, quote)) sources.set(quote, index);
    }
  }
  // Spend only the remaining bytes. The wider purpose must never displace
  // a quotation, board instruction or available practice case.
  const wider = !brief && !closing && hasTaskNotes && livePurpose(lesson);
  if (wider) {
    const line = "Task notes " + JSON.stringify({ lessonPurpose: wider, startingExercise: purpose,
      scope: settings.scope, practice: settings.practice });
    const bytes = Buffer.byteLength(line) - Buffer.byteLength(lines[0]!);
    if (bytes <= remaining) {
      lines[0] = line;
      if (choice?.canPractice && guide?.livePurpose?.version === "topic-v1" && !requiresTreatmentEvaluation(objective)) {
        remaining -= bytes;
        // This cue can outlive several replacements of the optional case.
        // Its wording cannot assume how the next question differs.
        add("Optional follow-up", settings.voiceVersion === tutor022
          ? "If another case helps, prefer a similar setup where one changed fact warrants " +
            "a different conclusion or method. Give all needed facts. Let them spot what matters and decide."
          : "If using a supplied case, keep its givens and question intact. If you create a contrast, " +
            "change one relevant condition. Let them decide what matters.");
      }
    } else trace?.skipped.push({ field: "Lesson purpose", line, bytes, remaining });
  }
  if (course) lines.push(...course.lines);
  return { focus: lines.join("\n"), transition: closing ? null : reservation(lesson, offer), record };
}
