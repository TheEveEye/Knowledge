import type { TutorLesson } from "./tutor-lesson.js";
import { isSpokenTask } from "./tutor-live-question.js";
import { sessionIntent } from "./tutor-session-intent.js";

const plain = (value: string) => value.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'")
  .replace(/[^\p{L}\p{N}']/gu, " ").trim().replace(/\s+/gu, " ");

// A language cue is an invitation to check meaning, never a negative
// finding. Only the assessor can propose a source-backed difficulty.
export function tentativeRule(value: string) {
  const words = plain(value);
  if (sessionIntent(value) || !words.includes(" ")) return false;
  return /\b(?:except (?:for|when|if)|only (?:if|when|exception|case|time)|(?:it|they|that|this|there|you|we) (?:can |would |will )?(?:never|always)|always (?:has|does|is)|never (?:has|does|is)|no matter (?:what|how)|in every case|under no circumstances|without exception|ausser wenn|außer (?:wenn|bei)|nur wenn|immer wenn)\b/u.test(words) ||
    /\b(?:always|never|every|all|none|only|necessarily|must|can't|cannot|immer|nie|alle)\b.{0,110}\b(?:i guess|i suppose|i think|probably|maybe|not sure|glaube ich|vielleicht)\b/u.test(words);
}

export function worthDistinguishing(value: string) {
  if (tentativeRule(value)) return true;
  const words = plain(value);
  return !sessionIntent(value) && !/\b(?:not the same|isn't the same|aren't the same|not always|nicht immer)\b/u.test(words) &&
    /\b(?:(?:is|are|means?) (?:basically |exactly |simply )?(?:the same(?: thing)? as|identical to|interchangeable with|always|never)|which is (?:basically |just )?the \p{L}{3,}|there'?s no difference between|must (?:always|therefore)|(?:ist|sind) (?:genau )?(?:das gleiche wie|dasselbe wie|immer|nie))\b/u.test(words);
}

export const distinctionCheck = "If their claim still seems too broad, check one exception in their example.";

// Keep this independent of review timing. Live can use the learner's own
// example already in the call. A text tutor gets only the approved recap.
// Neither path reopens an earlier goal or borrows an earlier answer.
export function finalConnection(lesson: TutorLesson, contribution?: string) {
  const { current, settings, guide, history } = lesson;
  const ideas = guide?.earlierIdeas;
  if (!ideas?.length || !guide?.currentTopic || !guide.outline || guide.outline.length ||
      lesson.guidedNext || settings.mode !== "topic" || settings.sourceIDs.length ||
      current.wrapped || current.boardCases?.length ||
      lesson.suspended || lesson.detour || lesson.suggestion || "pendingGoal" in lesson) return null;
  const currentTopic = guide.currentTopic;
  const previous = ideas.filter(i => plain(i.topic) !== plain(currentTopic));
  if (!previous.length) return null;
  const last = history.findLast(m => m.role === "student" && !m.live?.withdrawn);
  if (last && sessionIntent(last.text)) return null;

  // Don't restart a connection exercise on a reconnect, a paraphrase or a
  // progress refresh. Match the actual task, never an old assessment.
  const anchor = (value: string) => plain(value).split(" ").filter(t => t.length >= 4 &&
    !/^(?:explain|describe|identify|define|state|compare|apply|recognize|stated|given|what|when|where|with|from|using|example|their|that|this)$/u.test(t));
  const shared = new Set(anchor([lesson.objective.title, ...lesson.objective.criteria.map(c => c.meaning)].join(" ")));
  const topics = previous.map(i => {
    const topic = plain(i.topic);
    const name = new Set(anchor(topic));
    const focus = anchor(i.focus).filter(term => !name.has(term) && !shared.has(term));
    if (focus.some(t => /^(?:timing|duration|order|sequence|chronology)$/u.test(t))) {
      focus.push("before", "after", "earlier", "later", "lasts", "timeline");
    }
    return { topic, focus };
  }).filter(i => i.topic.length >= 3);
  const joint = /\b(?:together|each (?:one|part|idea)|both|different (?:jobs|roles)|interact|work with|combine|in your (?:own )?example|zusammen|jeweils|zusammenspiel)\b/u;
  const link = { current: currentTopic, earlier: previous.slice(-2), volunteered: false };
  // Only suppress an optional question. A volunteered comparison is
  // never proof of either role, and does not change any task permissions.
  const volunteered = (text: string) => {
    const words = " " + plain(text) + " ";
    return !/[?？؟]/u.test(text) && words.includes(" " + plain(currentTopic) + " ") &&
      /\b(?:whereas|while|because|so that|instead|unlike|compared with|both|together|weil|während|hingegen|zusammen)\b/u.test(words) &&
      topics.some(({ topic }) => words.includes(" " + topic + " "));
  };
  let latest = true;
  for (const m of history.toReversed()) {
    const text = m.live?.uncertain ? m.live.cleanTail : m.text;
    if (m.role !== "tutor" || m.live?.withdrawn || m.live?.blocked || m.live?.visual ||
        !text || !isSpokenTask(text)) continue;
    const question = plain(text.split(/(?<=[.!。！])\s+|\n+/u).at(-1) ?? "");
    const task = " " + plain(text) + " ";
    const refersBack = topics.some(({ topic, focus }) => task.includes(" " + topic + " ") &&
      (joint.test(question) || focus.some(term => task.includes(" " + term + " "))));
    if (refersBack || (m.action !== "start" && joint.test(question))) {
      return latest ? { ...link, asked: true } : null;
    }
    latest = false;
  }
  // A name alone can be incidental to the new question. Include the
  // actual earlier distinction so the learner has to use both ideas.
  const supplied = Boolean(contribution && volunteered(contribution)) || history.some(m => m.role === "student" &&
    !m.live?.withdrawn && !m.live?.blocked && !m.live?.visual && !m.live?.uncertain && volunteered(m.text));
  return { ...link, asked: false, volunteered: supplied };
}

export const connectionCheck = "Optional link: reuse their example to distinguish the roles only if still open.";
export const connectionAsked = "Use their comparison. If it settles the question, conclude without another case.";
