import { closingLine, declinedInvitation, exactClosingPair, hasSpokenClose, invitesQuestions,
  quotedInvitation, signedOff } from "./tutor-closing.js";
import { uses022Teaching, usesLiveTeacher } from "./tutor-version.js";
import { tutorCue } from "./tutor-conversation.js";
import { complaintOnly, type DialogueProgress } from "./tutor-dialogue.js";
import { localizedAssessment, reviewLanguage, type ReviewLanguage } from "./tutor-language.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { isSpokenTask, speechAside } from "./tutor-spoken-task.js";
import { spokenTaskVersion } from "./tutor-live-support.js";
import { constructionTurn, reservedStep } from "./tutor-guided-handoff.js";
import { teachingNeed } from "./tutor-live-focus.js";
import { matchesLine } from "./tutor-plot.js";
import type { Attempt } from "./tutor-progress.js";
import { currentFindings, intactSummary } from "./tutor-proficiency.js";
import { resumeRequest, sessionIntent } from "./tutor-session-intent.js";
import { reviewedGoal, type GoalRecap, type GuidedRecap } from "./tutor-topic-summary.js";

type Phase = "orientation" | "diagnosis" | "development" | "application" | "consolidation" | "closing" | "complete";
type Highlight = { topic: string; detail: string; kind: keyof GuidedRecap };
export type SessionArc = {
  phase: Phase;
  outcome: string;
  summary?: string;
  highlights?: Highlight[];
  goals?: GoalRecap[];
  nextTopic?: string;
  preview?: string;
  next?: string;
  // Only for the receipt of the actual closing reply. Neither a timer
  // nor an assessment can promote an unspoken summary to a completed call.
  closeVersion?: number;
  invitingQuestions?: true;
  closingCue?: string;
};

const copy = {
  en: { help: "With help", active: "We’re still working on this.", final: "This is the last part of the lesson.",
    done: "We’ve reached the end of the planned work.", waiting: "We haven’t started a problem yet.", problem: "Your problem" },
  de: { help: "Mit Hilfe", active: "Wir arbeiten noch daran.", final: "Das ist der letzte Teil der Stunde.",
    done: "Wir sind mit dem geplanten Teil fertig.", waiting: "Wir haben noch keine Aufgabe begonnen.", problem: "Deine Aufgabe" },
  es: { help: "Con ayuda", active: "Seguimos trabajando en esto.", final: "Esta es la última parte de la sesión.",
    done: "Ya hemos terminado lo previsto.", waiting: "Todavía no hemos empezado el problema.", problem: "Tu problema" },
  fr: { help: "Avec de l’aide", active: "On travaille encore sur ce point.", final: "C’est la dernière partie de la séance.",
    done: "On a terminé ce qui était prévu.", waiting: "On n’a pas encore commencé le problème.", problem: "Ton problème" },
  it: { help: "Con aiuto", active: "Ci stiamo ancora lavorando.", final: "Questa è l’ultima parte della lezione.",
    done: "Abbiamo finito il lavoro previsto.", waiting: "Non abbiamo ancora iniziato il problema.", problem: "Il tuo problema" },
  pt: { help: "Com ajuda", active: "Ainda estamos trabalhando nesse ponto.", final: "Esta é a última parte da sessão.",
    done: "Já terminamos o que estava previsto.", waiting: "Ainda não começamos o problema.", problem: "Seu problema" },
} satisfies Record<ReviewLanguage, object>;

function lessonPlan(lesson: TutorLesson, language: ReviewLanguage, preview: boolean) {
  const { guide, guidedNext } = lesson;
  if (!guide || !guidedNext || !guide.outline?.length || lesson.settings.sourceIDs.length ||
      lesson.suggestion || lesson.suspended || lesson.detour) return;
  const step = guide.steps, total = step + guide.outline.length, next = guidedNext.topic;
  if (!preview) return {
    en: `We’re on part ${step} of ${total}. Next up is ${next}.`,
    de: `Wir sind bei Teil ${step} von ${total}. Danach geht es um ${next}.`,
    es: `Vamos por la parte ${step} de ${total}. Después veremos ${next}.`,
    fr: `Nous sommes à la partie ${step} sur ${total}. Ensuite, on verra ${next}.`,
    it: `Siamo alla parte ${step} di ${total}. Poi vedremo ${next}.`,
    pt: `Estamos na parte ${step} de ${total}. Depois veremos ${next}.`,
  }[language];
  if (step !== 1 || !guide.startTopic) return;
  const topics = [next, ...(guidedNext.outlook ?? []).map(item => item.topic)];
  const first = guide.startTopic, rest = new Intl.ListFormat(language).format(topics);
  if (first.length + rest.length > 155) return;
  return {
    en: `We’ll start with ${first} and connect it to ${rest}.`,
    de: `Wir beginnen mit ${first} und schauen uns den Zusammenhang mit ${rest} an.`,
    es: `Empezaremos con ${first} y lo relacionaremos con ${rest}.`,
    fr: `On commencera par ${first} et on fera le lien avec ${rest}.`,
    it: `Inizieremo con ${first} per poi collegarlo a ${rest}.`,
    pt: `Começaremos com ${first} e veremos a ligação com ${rest}.`,
  }[language];
}

export function sessionOutcome(lesson: TutorLesson) {
  if ("pendingGoal" in lesson) return copy[reviewLanguage({ objective: lesson.objective, history: lesson.history }) ?? "en"].problem;
  return lesson.guide?.outcome || (lesson.guide && lesson.guide.steps > 1 ? lesson.guide.title : "") ||
    lesson.material?.outcome || lesson.objective.title;
}

// Use only the active version of each skill, within this session. A later
// correction, challenge or pending review can change the recap on reread.
function latestEvidence(lesson: TutorLesson, checks: Attempt[]) {
  const { objective } = lesson;
  const items = checks.filter(item => item.objectiveID === objective.id && item.objectiveVersion === objective.version &&
    objective.criteria.some(c => c.id === item.criterionID)).sort((a, b) => b.version - a.version);
  return currentFindings(items).filter(a => a.result !== "developing").sort((a, b) => b.version - a.version);
}

const positive = (item: Attempt) => item.result === "met" || item.result === "understood";
export function demonstratedCriterionIDs(lesson: TutorLesson, checks: Attempt[]) {
  return latestEvidence(lesson, checks).filter(item => positive(item) && !item.assisted).map(item => item.criterionID);
}
// A supported success can settle this conversation. It cannot certify
// independent use here, on a later visit or in the proficiency record.
export function settledCriterionIDs(lesson: TutorLesson, checks: Attempt[]) {
  return latestEvidence(lesson, checks).filter(positive).map(item => item.criterionID);
}
const reliable = (message: TutorLesson["history"][number]) =>
  !message.live || !(message.live.uncertain || message.live.withdrawn || message.live.visual || message.live.blocked);

function recap(lesson: TutorLesson, checks: Attempt[], earlier?: GuidedRecap, currentTopic = "") {
  const language = reviewLanguage({ objective: lesson.objective, history: lesson.history });
  const latest = latestEvidence(lesson, checks);
  // A conversational summary can cover several criteria. Don't attribute
  // a mixed or partly superseded explanation to one independent success.
  const evidence = latest.filter(item => intactSummary(item, latest, checks));
  const highlights: Highlight[] = [];
  const include = (kind: Highlight["kind"], detail?: string, topic = currentTopic) => {
    const note = detail?.trim();
    if (!note || note.length > 420 || highlights.length >= 2 || highlights.some(item => item.detail === note)) return;
    highlights.push({ kind, topic, detail: note });
  };
  const best = evidence.find(item => positive(item) && !item.assisted) ?? evidence.find(positive);
  const open = evidence.find(item => !positive(item) && item.hypothesis?.kind !== "slip");
  if (earlier?.demonstrated) include("demonstrated", earlier.demonstrated.detail, earlier.demonstrated.topic);
  if (best) include(best.assisted ? "assisted" : "demonstrated", localizedAssessment(best, lesson.objective, language).reason);
  if (open) include("revisit", localizedAssessment(open, lesson.objective, language).reason);
  if (earlier?.assisted) include("assisted", earlier.assisted.detail, earlier.assisted.topic);
  if (earlier?.revisit) include("revisit", earlier.revisit.detail, earlier.revisit.topic);
  const summary = highlights.map(({ detail, kind }) => kind === "assisted" ? copy[language ?? "en"].help + " · " + detail : detail).join("\n\n");
  return { summary, highlights };
}

/** Reconstruct the useful teaching move from what has happened. The phases
 * describe the conversation, not a checklist the learner must complete. */
export function teachingPhase(lesson: TutorLesson, checks: Attempt[], finalGoal: boolean,
  progress?: DialogueProgress): Phase {
  const { current, history } = lesson;
  const last = history.findLast(m => m.role === "student" && reliable(m));
  if ("pendingGoal" in lesson || !last && !lesson.liveRoot && history.length === 1) return "orientation";
  if (lesson.suspended || lesson.detour || lesson.suggestion) return "development";
  if (!last) return "diagnosis";
  const intent = sessionIntent(last.text);
  if (intent === "continue") return "application";
  if (intent === "finish") return "closing";
  const cue = tutorCue(last.text, null, false, lesson.settings.mode === "problem");
  if (cue === "clarify" || cue === "help") return "development";
  const evidence = latestEvidence(lesson, checks);
  const targets = current.targetCriterionIDs ?? lesson.objective.criteria.map(c => c.id);
  const independent = evidence.filter(item => positive(item) && !item.assisted);
  const demonstrated = targets.length > 0 && targets.every(id => independent.some(item => item.criterionID === id));
  if (finalGoal && (current.wrapped || demonstrated && (progress?.repeated || progress?.stage === "evaluate" ||
      current.caseKind === "transfer" || independent.some(item => item.caseKind === "transfer") ||
      lesson.settings.scope === "required"))) return "consolidation";
  if (cue === "stretch" || current.caseKind === "transfer" || demonstrated || progress?.stage === "apply" ||
      progress?.stage === "evaluate") return "application";
  return current.assistedCriterionIDs.length || evidence.length || lesson.settings.mode === "problem" ||
    history.some(m => m.role === "student" && m !== last && reliable(m) && !sessionIntent(m.text))
    ? "development" : "diagnosis";
}

/** A control never supplies academic evidence. Keep the actual active
 * question when the learner asks where they are. */
export function controlText(lesson: TutorLesson, intent: "status" | "finish", checks: Attempt[],
  finalGoal: boolean, question: string) {
  const language = reviewLanguage({ objective: lesson.objective, history: lesson.history });
  const words = copy[language ?? "en"];
  const { summary } = recap(lesson, checks);
  if (intent === "finish") return [summary, closingLine(language)].filter(Boolean).join(" ");
  if ("pendingGoal" in lesson) return words.waiting + " " + lesson.current.board.instructions;
  if (lesson.current.wrapped && finalGoal) return [words.done, summary].filter(Boolean).join(" ");
  const reminder = lesson.suggestion?.question || (lesson.current.wrapped ? "" : question);
  const status = finalGoal && !lesson.detour && !lesson.suggestion ? words.final :
    lessonPlan(lesson, language ?? "en", false) ?? words.active;
  return [status,
    reminder || summary || sessionOutcome(lesson)].filter(Boolean).join(" ");
}

// Closing is a request to articulate a conclusion, never a request for
// another grade. Send only a small private reference via the data channel.
function closingReference(outcome: string, summary: string) {
  const contribution = summary.split("\n\n").find(line => line && Buffer.byteLength(line) <= 360);
  const together = [outcome, contribution].filter(Boolean).join("\n");
  if (Buffer.byteLength(together) <= 360) return together;
  // Don't clip the words that qualify an answer or attribute help.
  return contribution ?? "Use the learner’s actual work on this goal.";
}

// The phone can request one verbal close if Live supplied a real synthesis
// and omitted the sign-off. Plain factual feedback, pauses and unanswered
// questions cannot trigger this. The student can always interrupt it.
function synthesis(text: string) {
  if (!/[.!。！]\s*$/u.test(text) || /[?？؟]/u.test(text) || isSpokenTask(text)) return false;
  return /\b(?:the (?:key|main|central) (?:point|idea|connection|difference|distinction|takeaway)|what we (?:set out to|wanted to|learned|covered)|that(?:'s| is) (?:exactly )?(?:why|how|the distinction)|you (?:showed|demonstrated|explained|connected|distinguished)|to sum up|in summary|der entscheidende (?:punkt|unterschied)|zusammengefasst|en resumen|en résumé|in sintesi|em resumo)\b/iu.test(text);
}

// On reconnect a brief request to resume can inherit the interrupted
// stream's uncertainty. It supplies no academic evidence. Only allow the
// exact spoken sign-off after a continuation of that unfinished reply.
function resumedConclusion(lesson: TutorLesson) {
  const [cut, request, reply] = lesson.history.slice(-3);
  if (!cut?.live || !request?.live || !reply?.live || !lesson.guide ||
      cut.role !== "tutor" || request.role !== "student" || reply.role !== "tutor" ||
      !reliable(cut) || !reliable(reply) || request.live.blocked || request.live.visual || request.live.withdrawn ||
      cut.live.streamID === request.live.streamID || request.live.streamID !== reply.live.streamID ||
      cut.live.promptVersion !== request.live.promptVersion || request.live.promptVersion !== reply.live.promptVersion ||
      request.live.endMs > reply.live.startMs || !resumeRequest(request.text) ||
      /[?？؟]|[.!。！]\s*$/u.test(cut.text) || !signedOff(reply.text)) return false;
  return !lesson.spokenBoundary && !reservedStep(lesson) && !lesson.guide.outline?.length &&
    reply.text.trim().split(/(?<=[.!。！])\s+/u).length > 1;
}

// Live can extend an already saved question with its own explanation and
// goodbye. The question stays unanswered. Only a separate, complete piece
// of feedback before the exact closing sentence can end that turn.
function concludedAfterQuestion(text: string) {
  const tail = text.split(/[?？؟]/u).at(-1)!.trim();
  const sentences = tail.split(/(?<=[.!。！])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u);
  if (!signedOff(sentences.pop() ?? "")) return false;
  const feedback = sentences.findLast(s => !speechAside.test(s.trim()));
  return !!feedback && /[\p{L}\p{N}].*[.!。！]$/u.test(feedback) && !isSpokenTask(feedback);
}

// Closure is a property of the delivered tutor speech. An earlier question
// may be unsafe to assess even when the sign-off itself is unambiguous.
// Never relax assessment timing or infer a control from an uncertain reply.
function verifiedSpokenEnding(lesson: TutorLesson, clearDecline: boolean) {
  const { history, current } = lesson;
  const last = history.at(-1), learner = history.findLast(m => m.role === "student");
  const live = last?.live, input = learner?.live;
  if (!last || !live || !signedOff(last.text) ||
      (/[?？؟]/u.test(last.text) && !concludedAfterQuestion(live.uncertain ? live.cleanTail ?? "" : last.text)) ||
      last.role !== "tutor" || live.blocked || live.visual || live.withdrawn ||
      live.promptVersion !== spokenTaskVersion(lesson) || live.endMs <= live.startMs ||
      current.draft.trim() || (lesson.spokenBoundary && !clearDecline) ||
      lesson.suspended || lesson.detour || lesson.suggestion || "pendingGoal" in lesson) return false;
  if (!constructionTurn(lesson, live.streamID, last.version) &&
      (!input || !learner || input.withdrawn || input.visual || (input.blocked && !clearDecline) ||
        input.streamID !== live.streamID || input.promptVersion !== live.promptVersion ||
        input.uncertain && sessionIntent(learner.text))) return false;
  // When the tutor turn itself overlaps speech, require a separately timed
  // clean suffix containing the complete sign-off. Never rely on a prefix.
  let boundary = live.startMs;
  if (live.uncertain) {
    if (!live.cleanTail || live.cleanTailAfterMs === undefined || live.cleanTailAfterMs < live.startMs ||
        live.cleanTailAfterMs >= live.endMs || !last.text.endsWith(live.cleanTail) ||
        !signedOff(live.cleanTail)) return false;
    boundary = live.cleanTailAfterMs;
  }
  return !history.some(m => m.role === "student" && m.live?.streamID === live.streamID &&
    m.live.endMs > boundary);
}

// A bank of additional practice graphs is distinct from the guided outline.
// Only an actual recap and sign-off on the final objective can leave these
// unused. This does not turn an unassessed response or ink into mastery.
function canLeavePractice(lesson: TutorLesson, checks: Attempt[]) {
  const { current, guide, guidedNext, history, objective } = lesson;
  const last = history.at(-1), checked = current.checkedConstruction;
  if (!last?.live || !guide?.outline || guide.outline.length || guidedNext ||
      !current.boardCases?.length || !current.boardCases.every(c => c.objectiveID === objective.id && c.caseKind === "practice") ||
      !synthesis(last.text)) return false;
  if (checked && current.lineCheck && !current.lineCheck.followUp && checked.streamID === last.live.streamID &&
      checked.promptVersion === last.live.promptVersion && checked.version < last.version &&
      matchesLine(current.lineCheck, current.work.points)) return true;
  return checks.some(c => positive(c) && c.version > spokenTaskVersion(lesson) &&
    current.targetCriterionIDs?.includes(c.criterionID));
}

// Either side of the invitation can arrive over several caption writes.
// An unanswered invitation and an answer to a learner's follow-up both
// leave the floor with the learner. A later exchange can still finish.
export function finalExchange(lesson: TutorLesson) {
  const { history } = lesson;
  const last = history.at(-1);
  if (!last?.live || !uses022Teaching(lesson.settings.voiceVersion)) return;
  const { streamID, promptVersion } = last.live;
  const start = history.findLastIndex(m => m.live?.streamID !== streamID || m.live.promptVersion !== promptVersion);
  const recent = history.slice(start + 1).filter(m => !m.live?.withdrawn);
  const replies = recent.findLastIndex(m => m.role === "student");
  if (invitesQuestions(recent.slice(replies + 1).map(m => m.text).join(" "))) return "inviting";
  if (replies < 0 || last.role === "tutor" && !signedOff(last.text)) return;
  const exchange = recent.slice(0, replies + 1);
  const previous = exchange.findLastIndex(m => m.role === "tutor");
  if (previous < 0) return;
  const tutor = exchange.slice(0, previous + 1);
  const invitation = tutor.slice(tutor.findLastIndex(m => m.role === "student") + 1);
  const question = invitation.map(m => m.text).join(" ");
  if (!invitesQuestions(question)) return;
  const input = exchange.slice(previous + 1);
  const reply = input.map(m => m.text).join(" ").trim();
  if (sessionIntent(reply) === "finish") return;
  // Keep optional practice out of the pause before the goodbye. A
  // question or request for more help can resume teaching immediately.
  if (last.role === "student") return declinedInvitation(reply) ? "inviting" : undefined;
  if (!declinedInvitation(reply) || quotedInvitation(question) || input.some(m => m.live?.requestedVisual) ||
      !invitation.every(reliable) || invitation.at(-1)!.live!.endMs > input[0]!.live!.startMs) return "followup";
  const boundary = lesson.spokenBoundary;
  // Ordinary declines still use the standard sign-off checks. Lifting
  // a hold requires a stronger match, even on an otherwise clean stream.
  const fallback = !boundary && input.every(reliable) ? undefined : "followup";
  // An unconfirmed proposal can obscure which exercise an answer belongs
  // to. It cannot grant credit or supply consent. Require independent
  // proof of clear speech and an uninterrupted final exchange.
  const first = invitation[0]!;
  if (boundary && (boundary.delivery || boundary.streamID !== streamID || boundary.promptVersion !== promptVersion ||
      boundary.anchorVersion === undefined || boundary.anchorVersion >= first.version ||
      boundary.anchorEndMs === undefined || boundary.anchorEndMs > first.live!.startMs)) return "followup";
  if (replies !== recent.length - 2 || !exactClosingPair(question, last.text)) return fallback;
  const turns = history.slice(history.indexOf(first));
  if (turns.some((m, i) => {
    const live = m.live!;
    if (m.copiedFrom !== undefined || live.withdrawn || live.visual || live.requestedVisual ||
        live.endedWithConnection || live.continued || live.endMs <= live.startMs ||
        i > 0 && turns[i - 1]!.live!.endMs > live.startMs) return true;
    return !reliable(m) && !(m.role === "student" && live.clearSpeech && (!live.blocked || live.heldForTransition));
  })) return fallback;
  return "declined";
}

export function sessionArc(lesson: TutorLesson, checks: Attempt[], state: {
  version: number; finished: boolean; outdated: boolean; finalGoal: boolean;
  sessionID?: string; goals?: GoalRecap[] | undefined; pending?: number | undefined;
  progress?: DialogueProgress | undefined; earlier?: GuidedRecap | undefined; next?: string | null | undefined;
  currentTopic?: string | undefined;
}): SessionArc {
  const { version, finished, finalGoal, outdated, progress } = state;
  const { history, current } = lesson;
  const outcome = sessionOutcome(lesson);
  const evidence = latestEvidence(lesson, checks);
  const { summary, highlights } = !outdated && !("pendingGoal" in lesson)
    ? recap(lesson, checks, state.earlier, state.currentTopic) : { summary: "", highlights: [] };
  if (finished) {
    const complete: SessionArc = { phase: "complete", outcome, ...(summary && { summary }),
      ...(state.currentTopic && { highlights, nextTopic: state.currentTopic }),
      ...(state.next && !outdated && state.next !== outcome && { next: state.next }) };
    if (!outdated && state.goals?.length && state.sessionID && !("pendingGoal" in lesson)) {
      const final = recap(lesson, checks, undefined, state.currentTopic).highlights[0];
      const status = reviewedGoal(lesson.objective, checks);
      // Keep the verified action visible when a later answer has left
      // the rest of the same criterion open. A withdrawn or changed
      // construction cannot supply this detail.
      const placement = !final && current.checkedConstruction && current.lineCheck &&
        reviewLanguage(lesson) === "en" && matchesLine(current.lineCheck, current.work.points) &&
        checks.some(item => item.result === "developing" && item.part &&
          item.version === current.checkedConstruction?.version && item.episodeID === current.episodeID &&
          current.constructionCriterionIDs?.includes(item.criterionID));
      const detail = final?.detail ?? (placement ? "You placed the line correctly. The reasoning behind it is still open." : undefined);
      complete.goals = [...state.goals, { sessionID: state.sessionID,
        topic: state.currentTopic ?? lesson.objective.title, objective: lesson.objective.title,
        ...(state.pending ? { kind: "pending" as const } : status),
        ...(!state.pending && detail && { detail }) }];
    }
    return complete;
  }
  const phase = teachingPhase(lesson, checks, finalGoal, progress);
  const ongoing: SessionArc = { phase, outcome };
  if (phase === "orientation" && !lesson.liveRoot && !outdated && !("pendingGoal" in lesson)) {
    // The verified one-line outcome can orient a single skill too. The
    // broader session outcome may fall back to an answer-bearing title.
    const preview = lessonPlan(lesson, reviewLanguage(lesson) ?? "en", true) ??
      (!lesson.settings.sourceIDs.length && !lesson.settings.reading && lesson.settings.mode === "topic" &&
        !lesson.detour && !lesson.suspended && !lesson.suggestion && lesson.material?.outcome);
    if (preview) ongoing.preview = preview;
  }
  const last = history.at(-1);
  const exchange = finalExchange(lesson);
  if (exchange === "inviting") return { ...ongoing, invitingQuestions: true };
  if (exchange === "followup") return ongoing;
  const signedEnding = verifiedSpokenEnding(lesson, exchange === "declined");
  if (outdated || !last || last.version !== version || last.role !== "tutor" || (!reliable(last) && !signedEnding) ||
      last.copiedFrom !== undefined || current.draft.trim()) return ongoing;
  const boardReply = signedEnding && last.live && constructionTurn(lesson, last.live.streamID, version);
  const learner = boardReply ? undefined : history.findLast(m => m.role === "student");
  const resumed = resumedConclusion(lesson);
  if (learner && ((!reliable(learner) && !resumed && !signedEnding) || learner.version > version)) return ongoing;
  const intent = learner && sessionIntent(learner.text);
  const askedToEnd = intent === "finish";
  // In 0.2 an unstarted route is optional. Only a verified spoken sign-off
  // may leave it unused. Pending actions, consent and user requests still win.
  const teacher = usesLiveTeacher(lesson.settings.voiceVersion);
  const leavePractice = signedEnding && (teacher || canLeavePractice(lesson, evidence));
  // A missed display receipt must not reopen an already concluded final
  // exercise. A new task, unresolved reasoning, or actual speech still wins.
  const atEnd = signedEnding && finalGoal && !reservedStep(lesson);
  const need = teachingNeed(lesson, atEnd && !teacher);
  // An explanation can be enough for today. Only the complete, ordered
  // invitation, decline and sign-off supersede that earlier request. A
  // courtesy reply during an exercise cannot clear it or imply success.
  const declinedMoreHelp = signedEnding && exchange === "declined" &&
    (need?.kind === "teach" || need?.kind === "clarify");
  const waiting = declinedMoreHelp || (atEnd && need?.kind === "verify") ? undefined : need;
  if (!askedToEnd && (waiting || !leavePractice && ((!finalGoal && (!!lesson.guide || !signedEnding)) ||
      reservedStep(lesson)) || (lesson.spokenBoundary && exchange !== "declined") ||
      lesson.suspended || lesson.detour || lesson.suggestion ||
      "pendingGoal" in lesson || (intent === "continue" && !resumed) || intent === "status")) return ongoing;
  const closing: SessionArc = { phase: "closing", outcome, ...(summary && { summary }) };
  if (!last.live) {
    // A prepared spoken response isn't proof that Live actually said it.
    if (last.action === "voice" || last.action === "start" || last.action === "restore" ||
        last.action === "challenge" || !current.wrapped) return ongoing;
    return { ...closing, closeVersion: version };
  }
  const stream = last.live.streamID;
  if (lesson.lastLiveVersion !== version || last.live.promptVersion !== spokenTaskVersion(lesson) ||
      learner?.live && (learner.live.streamID !== stream || (!signedEnding && learner.live.endMs > last.live.startMs)) ||
      (/[?？؟]/u.test(last.text) && !atEnd) || isSpokenTask(last.text)) return ongoing;
  if (!boardReply && !askedToEnd && !resumed && !current.wrapped && (!learner || complaintOnly(learner.text) ||
      tutorCue(learner.text, null, false, false))) return ongoing;
  if (teacher && !askedToEnd) return signedEnding ? { ...closing, closeVersion: version } : ongoing;
  if (hasSpokenClose(last.text)) return { ...closing, closeVersion: version };
  // A supported application can justify a conclusion without establishing independence.
  const targets = current.targetCriterionIDs ?? lesson.objective.criteria.map(c => c.id);
  const reached = targets.length > 0 && targets.every(id => evidence.some(item => positive(item) &&
    item.criterionID === id && item.episodeID === current.episodeID));
  if (askedToEnd || current.wrapped || reached && synthesis(last.text)) {
    return { ...closing, closingCue: closingReference(outcome, summary) };
  }
  return ongoing;
}
