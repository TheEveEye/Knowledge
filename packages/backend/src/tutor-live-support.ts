import { repeatsDisclosure, tutorCue } from "./tutor-conversation.js";
import type { TutorLesson } from "./tutor-lesson.js";
import type { LearningObjective } from "@knowledge/contracts";

// A restored board retains the original prompt for attribution. Its new
// presentation has its own version, which the app uses for speech.
export function spokenTaskVersion(lesson: TutorLesson) {
  return lesson.history.findLast(m => m.role === "tutor" && !m.live)?.version ?? lesson.current.prompt.version;
}

// The explanation belongs to the opening attempt, including a reconnect
// or rephrasing of that attempt. Never lend it to a new case or detour.
export function openingExplanation(lesson: TutorLesson) {
  const opening = lesson.spokenOpening;
  return opening?.episodeID === lesson.current.episodeID && !lesson.settings.sourceIDs.length &&
    !lesson.detour && !lesson.suspended ? opening?.lead ?? "" : "";
}

// Use the same rule for new checks and saved notes. Explicitly rehearsing
// words supplied by Tutor is practice, even if those words were repeated
// perfectly. Use syntax supported by both JS and PostgreSQL regular expressions.
export const rehearsalPrompt = "(^|[.!?] +)(using (that|this|my|the same) wording|(can you |could you |please )?(repeat|say|read) (that|this|it|the answer|the sentence) (back|after me|word for word)|repeat after me|sag (das|es) (nach|noch einmal nach))([ ,.!?]|$)";
const rehearsal = new RegExp(rehearsalPrompt, "iu");
export const asksForRehearsal = (prompt: string) => rehearsal.test(prompt);

// Track disclosure directly from the conversation for later checks.
// Only prior speech can affect the *next* opportunity.
const normalized = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
  .replace(/\s+/gu, " ").trim().replace(/[.?!。！？]+$/u, "");
const contextWords = new Set((
  "the and for are this that when where what why how which can you your has have one with from its their or " +
  "they would should about will same some was were could did does example think question answer show help tell " +
  "explain give using use group step previous next notes states describes identifies explains means also now " +
  "und die der das ein eine wie oder ich ist wir sie was mit den dem kannst du"
).split(" "));
const number = /^\p{N}/u;
// Live may spell a value out in speech and use digits in the answer.
// Only exact cardinal matches count. Do not equate similar ranges.
const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const numerals = new Map(small.map((name, value) => [name, value]));
"twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((name, i) => numerals.set(name, (i + 2) * 10));
function cardinals(words: string[]) {
  const values: string[] = [];
  for (let i = 0; i < words.length; i++) {
    let value = numerals.get(words[i]!);
    if (value === undefined) continue;
    if (value > 0 && value <= 9 && words[i + 1] === "hundred") {
      value *= 100;
      i++;
      const offset = words[i + 1] === "and" ? 2 : 1;
      const next = numerals.get(words[i + offset]!);
      if (next !== undefined) { value += next; i += offset; }
    }
    const unit = numerals.get(words[i + 1]!);
    if (value % 100 >= 20 && unit && unit < 10) { value += unit; i++; }
    values.push(String(value));
  }
  return values;
}

const tokens = (text: string) => normalized(text).match(/\p{N}+(?:[.,]\p{N}+)?|\p{L}[\p{L}\p{M}]*/gu) ?? [];
const contentWord = (w: string) => number.test(w) || (w.length > 2 && !contextWords.has(w));
function terms(text: string) {
  const words = tokens(text);
  return new Set([...cardinals(words), ...words.filter(contentWord)]);
}

const clauses = (text: string) => text.split(/(?<=[.!?。！？؟;])\s+|\n+/u);
export const interruptedHint = /^(?:look for|focus on|think (?:about|of)|remember|consider|notice|here's a hint|achte auf|denk an)\b/iu;
const phraseKey = (text: string) => normalized(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const mentions = (line: string, label: string) => {
  const name = phraseKey(label);
  return name.length >= 2 && (" " + phraseKey(line) + " ").includes(" " + name + " ");
};

// In a handoff, the first sentences often finish the preceding exercise.
// Compare the two verified rubrics while both are available. Keep the
// original words for semantic review. These indices only veto a lexical
// match driven entirely by shared vocabulary from the previous topic.
export function earlierFeedback(lead: string, previous: TutorLesson, goal: LearningObjective, nextTopic: string) {
  const name = previous.guide?.currentTopic ?? previous.guide?.startTopic;
  if (!name || !nextTopic || previous.objective.conceptID === goal.conceptID ||
      phraseKey(name) === phraseKey(nextTopic)) return [];
  const vocabulary = (target: LearningObjective) => terms([target.title,
    ...target.criteria.flatMap(c => [c.meaning, ...c.evidence.map(e => e.quote)])].join(" "));
  const old = vocabulary(previous.objective), current = vocabulary(goal);
  let previousSubject = false;
  return clauses(lead).flatMap((line, index) => {
    const newName = mentions(line, nextTopic), oldName = mentions(line, name);
    const words = [...terms(line)];
    const newDetail = words.some(w => current.has(w) && (!old.has(w) || number.test(w)));
    const oldDetail = words.filter(w => old.has(w) && !current.has(w));
    const continues = previousSubject && /^(?:it|this|that|they|these|those|es|sie)\b/iu.test(line);
    const feedback = /^(?:right|yes|exactly|correct|that covers it|genau|richtig)\b/iu.test(line);
    previousSubject = !newName && !newDetail && (oldName || continues || feedback && oldDetail.length >= 2);
    if (!previousSubject || /[?？؟=⇒]|\b(?:both|each|also|unlike|whereas|compared|in contrast|beide|hingegen)\b/iu.test(line)) return [];
    return [index];
  });
}

/** Repeating a supplied definition with conversational filler is no
 * stronger than a verbatim copy. A new justification, number, decision,
 * contrast, or manipulation of the board can still be assessed. */
export function repeatsSpokenExplanation(answer: string, prompt: string): boolean {
  const sentences = prompt.split(/(?<=[.!?。！？])\s+|\n+/u);
  if (sentences.length < 2 || !/[?？]/u.test(sentences.at(-1)!)) return false;
  const spoken = sentences.slice(0, -1).filter(s => !/[?？]/u.test(s)).join(" ");
  if (!spoken || /[=+×÷*/^<>]|\b(?:because|therefore|instead|unlike|although|whereas|whereby|if|unless|but|not|weil|wenn|aber|nicht)\b/iu.test(answer)) return false;
  const words = (s: string) => tokens(s.replace(/\b(?:well|um|uh|yeah|yes|okay|that's|it's|basically|just|said|like)\b/giu, " "))
    .filter(contentWord);
  const provided = words(spoken), response = words(answer);
  if (new Set(response).size < 3) return false;
  // A role reversal uses the same vocabulary but makes a different claim.
  let cursor = 0;
  for (const word of response) {
    while (cursor < provided.length && provided[cursor] !== word) {
      if (word.length >= 6 && word === provided.slice(cursor, cursor + 2).join("")) {
        cursor++;
        break;
      }
      cursor++;
    }
    if (cursor >= provided.length) return false;
    cursor++;
  }
  return true;
}

function seeksHelp(text: string) {
  return tutorCue(text, null, false, false) === "help" ||
    /\b(?:show me (?:how|the|a worked)|walk me through|give me (?:a hint|the answer)|(?:can|could|would) you (?:please )?(?:explain|show|solve|work out)|zeig mir|erklär mir)\b/iu.test(text);
}

function conversational(text: string) {
  return /^(?:yes|no|sure|indeed|exactly|correct|right|great|thanks|okay|ok|hi|hello|hey|nice|welcome|welcome back|well done|good question|good job|of course|that's right|that's correct|take your time|ja|nein|hallo|genau)[, !.]*$/u.test(text)
    || /^(?:(?:hi|hello|hey|welcome back)[, ]|let's (?:start|begin|compare|talk|discuss|explore|move on|look at)\b|(?:we're|we are) (?:looking|talking|studying|working)\b|(?:would you like|do you want|shall we|can i give you)\b)/u.test(text);
}

function question(text: string) {
  return /[?？؟]\s*$/u.test(text) ||
    /^(?:what|when|where|why|which|how|who|could|can|would|is|are|do|does|did|compare|calculate|describe|explain|predict|identify|tell me|try|draw|wie|was|warum|welche)\b/iu.test(text);
}

/** Match actual course terms and values before falling back to the active
 * targets of an explicitly worked step. Topic vocabulary in a neutral
 * question is not a clue. Don't infer a disclosure from a request alone. */
export function spokenClues(lesson: TutorLesson, through: number, answer = "") {
  const { current, history, objective } = lesson;
  const start = history.findLastIndex(m => m.role === "tutor" && m.action !== "live" && m.version <= through);
  const task = spokenTaskVersion(lesson);
  const live = history.slice(start + 1).filter(m => m.action === "live" && m.version > task &&
    m.version <= through && (m.live?.promptVersion === undefined || m.live.promptVersion === task));
  const introduction = openingExplanation(lesson);
  if ((!introduction && !live.some(m => m.role === "tutor")) || "pendingGoal" in lesson) return [];

  const active = lesson.detourOrigin ? [lesson.detourOrigin.criterionID]
    : current.targetCriterionIDs ?? objective.criteria.map(c => c.id);
  const criteria = objective.criteria.map(c => ({
    id: c.id, meaning: terms(c.meaning), vocabulary: terms([c.meaning, ...c.evidence.map(e => e.quote)].join(" ")),
    example: /\b(?:examples?|illustrates?|illustration|beispiel\w*|ejemplos?|exemples?|esempio|exemplos?)\b/iu.test(c.meaning),
  }));
  const prompt = normalized(current.prompt.text), instructions = normalized(current.board.instructions);
  const visible = terms(prompt + " " + instructions);
  const response = normalized(answer), responseTerms = terms(answer);
  const ids = new Set<string>();
  const turns = introduction ? [{ role: "tutor", text: introduction, live: undefined }, ...live] : live;
  for (const [index, m] of turns.entries()) {
    if (m.role !== "tutor" || normalized(m.text) === prompt || normalized(m.text) === instructions) continue;
    const previous = turns[index - 1];
    const request = previous?.role === "student" && seeksHelp(previous.text) &&
      (!m.live || !previous.live || (m.live.streamID === previous.live.streamID && previous.live.endMs <= m.live.startMs))
      ? previous.text : "";
    const lines = clauses(m.text);
    for (const [lineIndex, line] of lines.entries()) {
      const phrase = normalized(line);
      if (!phrase || conversational(phrase) || phrase === prompt || phrase === instructions) continue;
      const clue = (m.live?.uncertain && interruptedHint.test(phrase)) ||
        /^(?:hint|remember|notice that|subtract|multiply|divide|substitute|denk daran)\b|\b(?:here's a hint|the answer is|the result is|that gives|that equals|die lösung ist)\b/iu.test(phrase) ||
        (!question(line) && /[=⇒]/u.test(line));
      const echo = !!response && (phrase === response || repeatsDisclosure(answer, line));
      const content = terms(line);
      const neutral = question(line) && !clue;
      const fresh = [...content].filter(w => !visible.has(w));
      const repeatedValue = fresh.some(w => number.test(w) && responseTerms.has(w));
      if (neutral && (!repeatedValue || /[=×÷+*/]/u.test(line))) continue;
      const explicit = clue || repeatedValue || (!neutral && (!!request || echo));
      if (!m.live && !explicit && lesson.spokenOpening?.previousFeedback?.includes(lineIndex)) continue;
      if (!explicit && !fresh.length) continue;
      // The topic name can be in one sentence and its definition in
      // the next. Count vocabulary supplied by this sentence separately.
      const antecedent = !m.live && lineIndex && !lesson.spokenOpening?.previousFeedback?.includes(lineIndex - 1) &&
        /^(?:it|this|that|they|these|those|es|sie)\b/u.test(phrase)
        ? lines[lineIndex - 1] : "";
      const context = terms([request, antecedent, line].join(" "));
      const related = criteria.filter(c => {
        const shared = [...context].filter(w => c.vocabulary.has(w));
        if (shared.some(w => number.test(w) && fresh.includes(w))) return true;
        return !neutral && shared.length >= (explicit ? 1 : 2) && (explicit || shared.some(w => fresh.includes(w)));
      });
      // Shared topic terms (e.g. “cycle” and “minutes”) must not spill
      // evidence for one value onto every other part of the same objective.
      const specific = related.filter(c => fresh.some(w => c.vocabulary.has(w) &&
        !related.some(other => other !== c && other.vocabulary.has(w))));
      // Several criteria may cite the same sentence. Giving a definition
      // doesn't also give away every example the learner could invent.
      // Prefer the actual skill named by the explanation to shared proof.
      const described = related.filter(c => fresh.filter(w => c.meaning.has(w)).length >= 2);
      const relevant = described.length ? described : specific.length ? specific : related;
      const definitionOnly = !m.live && !explicit && !/\b(?:example|instance|imagine|suppose|such as|like|if|when|beispiel|etwa|wenn)\b/u.test(phrase);
      if (relevant.length) {
        for (const c of relevant) {
          // A separate application sharing the same reference may
          // still be original. The assessor sees the full introduction.
          if (definitionOnly && c.example && relevant.some(other => !other.example)) continue;
          ids.add(c.id);
        }
      } else if (!neutral && explicit && (content.size || clue)) {
        // A worked example may use new numbers or different notation.
        for (const id of active) ids.add(id);
      }
    }
  }
  return [...ids];
}
