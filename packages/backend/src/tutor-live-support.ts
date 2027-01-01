import { correctionToSpeech, repeatsDisclosure, tutorCue } from "./tutor-conversation.js";
import { isNumberWord, spokenTokens } from "./tutor-spoken-math.js";
import { uses023Workspace } from "./tutor-version.js";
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

// Compare the public setup, never the rubric, a prepared solution or the
// learner's private work. Reading a label aloud can expand a unit or number.
const reading = (text: string) => spokenTokens(text.replace(/\baway from\b/giu, "from")
  .replace(/(\d)[‐‑-](?=(?:newtons?|met(?:er|re)s?)\b)/giu, "$1 "))
  .map(({ value }) => /^newtons?$/u.test(value) ? "n" : /^meters?$/u.test(value) ? "m" : value);
const surface = /\b(?:screen|board|page|notebook|diagram|drawing|sketch|setup)\b/u;
const displayLanguage = /\b(?:see|hear|show(?:s|ing)?|draw|place|put|write|share|zoom|visible|labels?|marked)\b/u;
const acknowledgment = /^(?:(?:sure|okay)[, ]+)?(?:(?:here|there) it is|here's the question again|let me do that|give me a (?:moment|second))$/u;
// Announcing a visual is separate from delivering its contents.
const announcement = /^(?:let me|i'll|i will) (?:draw|show the formula|make an interactive activity)$/u;
const calculation = /[×÷+*/^=⇒]|\b(?:multiply|divide|subtract|substitute|multiplied by|divided by|equals|times(?= \S))\b/u;
function givenSetup(lesson: TutorLesson, vocabulary: Set<string>) {
  const { prompt, board } = lesson.current;
  const lines = [...new Set([prompt.text, board.instructions])].flatMap(clauses);
  const facts = [...lines, ...board.items.flatMap(item => [item.label, item.detail]), ...board.columns,
    ...board.rows.flat(), ...(board.sketch?.marks.map(m => m.label) ?? [])];
  const supplied = facts.map(s => " " + reading(s).join(" ") + " ");
  // Replacing "what" with a choice can settle the question entirely in
  // the prompt's own vocabulary. Keep the whole predicate in order.
  const predicates = lines.filter(question).flatMap(s =>
    normalized(s).match(/^(?:what|who)(?: else)? ((?:\S+ ){2,}\S+)$/u)?.[1] ?? []);
  const words = new Set(supplied.join(" ").split(/\s+/u));
  return { statements: new Set(supplied.slice(0, lines.length)), supplied, predicates, words, vocabulary, terms: terms(facts.join(" ")) };
}

// A single reply can contain both a placement notice and a worked step.
// Check each clause before the explicit-request and rubric fallbacks.
function spokenStep(setup: ReturnType<typeof givenSetup>, phrase: string, fresh: string[], visual: boolean, requested: boolean) {
  const words = reading(phrase);
  // Match a whole statement or an explicitly placed expression in order.
  // Merely choosing one of the labels on the board can reveal the answer.
  const text = phrase.replace(/^(?:(?:sure|okay|here's|there's|let me|i'll|i will|i've|draw|put|write|show)[, ]+)+/u, "")
    .replace(/ (?:in|on) (?:the |your )?(?:board|page|notebook|screen)$/u, "");
  const copy = " " + (text === phrase ? words : reading(text)).join(" ") + " ";
  if (acknowledgment.test(phrase) || announcement.test(phrase) || setup.statements.has(copy) ||
      text !== phrase && setup.supplied.some(line => line.includes(copy))) return { copied: true };

  // Match the amount and its label together. Swapping the units or
  // introducing a new sign is not a restatement of the supplied values.
  const measures = words.flatMap((w, i) => isNumberWord(w) && /^[a-z°]$/u.test(words[i + 1] ?? "")
    ? [" " + w + " " + words[i + 1] + " "] : []);
  const value = fresh.some(w => number.test(w)) || measures.some(pair => !setup.supplied.some(s => s.includes(pair))) ||
    words.includes("minus") && !setup.words.has("minus");
  const display = displayLanguage.test(phrase) || surface.test(phrase);
  const additions = words.filter(w => contentWord(w) && !setup.words.has(w));
  // "Times" can also count display attempts. Multiplication needs a
  // following operand and is handled separately by the calculation check.
  const topic = additions.some(w => setup.vocabulary.has(w) && !(visual && surface.test(w)) && !(display && w === "times"));
  const instruction = calculation.test(phrase) || /^(?:use|take|notice|focus on)\b/u.test(phrase) && (!display || topic) ||
    value && (requested || /\b(?:is|are|gives|comes to)\b|°/u.test(phrase)) ||
    !display && setup.predicates.some(p => phrase.endsWith(" " + p) && terms(phrase.slice(0, -p.length)).size);
  const labels = !additions.length && (visual || measures.length > 0) ||
    visual && measures.length > 0 && !/\b(?:is|are)\b/u.test(phrase);
  const presentation = !value && !topic && (display || labels || !fresh.length && /\bquestion\b/u.test(phrase));
  return { instruction, presentation };
}

// A learner's explicit correction can be acknowledged verbatim without
// disclosing the corrected value. Never treat a new explanation as an echo.
function repeatsCorrection(phrase: string, correction: string) {
  const words = phrase.replace(/^(?:(?:right|okay|sorry|you said|you meant|i heard)[, ]+)+/u, "");
  return reading(words).join(" ") === reading(correction).join(" ");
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
  const setup = uses023Workspace(lesson.settings.voiceVersion)
    ? givenSetup(lesson, new Set(criteria.flatMap(c => [...c.vocabulary]))) : null;
  const visible = setup?.terms ?? terms(prompt + " " + instructions);
  const response = normalized(answer), responseTerms = terms(answer);
  const ids = new Set<string>();
  const turns = introduction ? [{ role: "tutor", text: introduction, live: undefined }, ...live] : live;
  for (const [index, m] of turns.entries()) {
    if (m.role !== "tutor" || normalized(m.text) === prompt || normalized(m.text) === instructions) continue;
    const previous = turns[index - 1];
    const student = previous?.role === "student" &&
      (!m.live || !previous.live || (m.live.streamID === previous.live.streamID && previous.live.endMs <= m.live.startMs))
      ? previous.text : "";
    const request = student && seeksHelp(student) ? student : "";
    const correction = setup && student && correctionToSpeech(student);
    const visual = !!m.live?.requestedVisual || !!student && (previous?.live?.requestedVisual || surface.test(normalized(student)));
    const lines = clauses(m.text);
    for (const [lineIndex, line] of lines.entries()) {
      const phrase = normalized(line);
      if (!phrase || conversational(phrase) || phrase === prompt || phrase === instructions) continue;
      if (correction && repeatsCorrection(phrase, correction)) continue;
      const content = terms(line);
      const fresh = [...content].filter(w => !visible.has(w));
      const asking = question(line);
      let clue = (m.live?.uncertain && interruptedHint.test(phrase)) ||
        /^(?:hint|remember|notice that|subtract|multiply|divide|substitute|denk daran)\b|\b(?:here's a hint|the answer is|the result is|that gives|that equals|die lösung ist)\b/iu.test(phrase) ||
        (!asking && /[=⇒]/u.test(line));
      if (setup && !asking && m.live) {
        const step = spokenStep(setup, phrase, fresh, visual, !!request);
        clue ||= !!step.instruction;
        if (step.copied || !clue && step.presentation) continue;
      }
      const echo = !!response && (phrase === response || repeatsDisclosure(answer, line));
      const neutral = asking && !clue;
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
      // When only shared terms match, avoid attributing one worked step
      // to every sibling skill with the same supporting quotation.
      const focused = setup && m.live ? related.filter(c => active.includes(c.id)) : [];
      const relevant = described.length ? described : specific.length ? specific : focused.length ? focused : related;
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
