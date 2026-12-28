import { z } from "zod";
import type { AISelection, LearningObjective } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { structured } from "./structured.js";
import { asksForRehearsal, repeatsSpokenExplanation } from "./tutor-live-support.js";
import { asksForSuppliedAnswer, complaintOnly, originalApplication, repeatsGivenAnswer } from "./tutor-dialogue.js";
import { localizedRecognition, practiceText, reviewLanguage, reviewLanguageInstruction } from "./tutor-language.js";
import { describeWork, readsDisplayedValue, type BoardSnapshot, type TutorBoard, type TutorBoardWork } from "./tutor-board.js";
import { checkTeachingQuestion, correctionToSpeech, oneQuestion, repeatsDisclosure, requestedSkill, tutorCue } from "./tutor-conversation.js";
import { tutorSelection } from "./tutor-model.js";
import { uses022Teaching } from "./tutor-version.js";
import { proposesTask, sessionIntent } from "./tutor-session-intent.js";
import type { EarlierIdea } from "./tutor-topic-guide.js";
import type { RelatedGoal } from "./tutor-topic-summary.js";
import { tentativeRule, worthDistinguishing } from "./tutor-connections.js";
import { thinking, type Thinking } from "./tutor-reasoning.js";
import type { TutorRecognition } from "./tutor-teaching.js";
import { conversationRepair, helpRequest, missingForm } from "./tutor-live-focus.js";
import { activityRequirements, matchGroups, presentsActivity, type GroupCheck } from "./tutor-activity.js";
import type { graphInk } from "./tutor-graph-ink.js";

// Each part retains the learner's own words and the specific unshown
// aspect. A partial observation alone cannot complete a skill.
export type PartialEvidence = {
  criterionID: string; covered: string; open: string; evidence: string[];
  assisted: boolean; next: string; summary?: string;
};
export type PriorEvidence = PartialEvidence & {
  version: number; possibleEcho: boolean; construction?: boolean; question?: string;
};
type Dependency = { version: number; criterionID: string };

// An immutable view of the opportunity BEFORE the answer. In particular,
// question is what Live actually asked and history excludes its later reply.
export type LiveAssessmentInput = {
  objective: LearningObjective;
  // Keep admission and the asynchronous review on the same speech policy.
  voiceVersion?: string | undefined;
  lessonLanguage?: string | undefined;
  question: string;
  answer: string;
  // Only confirmed tutor speech preceding a delivered question. Keep it
  // separate from the learner's witnesses and the active question.
  openingExplanation?: string | undefined;
  earlierIdeas?: EarlierIdea[] | undefined;
  history: { role: "student" | "tutor"; text: string; version?: number }[];
  // A later correction can replace one detail while the rest of the
  // original answer remains valid and predates any intervening help.
  correction?: { text: string; interveningTutor: string[]; assistedCriterionIDs: string[] };
  assistedCriterionIDs: string[];
  // Speech may also demonstrate another part of this objective. Only the
  // original task's designated targets can earn evidence of transfer.
  assignedCriterionIDs?: string[] | undefined;
  targetCriterionIDs: string[];
  boardEvidenceCriterionIDs: string[];
  // A correct construction can show an intermediate step without
  // demonstrating the reasoning or equation that the full criterion asks for.
  constructionCriterionIDs?: string[];
  sharedConstruction?: boolean;
  presentedActivity?: boolean;
  // Server-only proof for an explicitly presented arrangement. No
  // student audio or answer key is sent to the reasoning provider.
  groupCheck?: GroupCheck;
  groupPractice?: string;
  graphInk?: NonNullable<ReturnType<typeof graphInk>>;
  illustration?: { board: TutorBoard; work: TutorBoardWork; restoredAt?: number; suppliedCriterionIDs?: string[] };
  board: TutorBoard;
  work: TutorBoardWork;
  lastShared?: BoardSnapshot | undefined;
  caseKind: "practice" | "transfer";
  previouslyProbed?: string | null;
  prior?: PriorEvidence[] | undefined;
  // Notes and explicit hints stay binding even for a newly invented case.
  directHelp?: string[] | undefined;
  related?: RelatedGoal[] | undefined;
  timingUncertain?: boolean;
  recovery?: { kind: "prefix"; remainder: string } | { kind: "resumed" | "continuation" | "confirmation" | "transition" | "entry" };
};

export type LiveAssessment = {
  recognition: TutorRecognition | null;
  assistedCriterionIDs: string[];
  demonstratedTransfer: boolean;
  // A single, still-relevant conflict may inform the current exchange.
  attention?: string;
  probeCriterionID: string | null;
  conflictCriterionIDs?: string[];
  parts?: PartialEvidence[];
  dependencies?: Dependency[];
  originalApplications?: string[];
  thinkingByCriterion?: Record<string, Thinking>;
  applications?: { goal: RelatedGoal; note: TutorRecognition; assisted: boolean; part?: PartialEvidence }[];
};

function noFinding(): LiveAssessment {
  return { recognition: null, assistedCriterionIDs: [], demonstratedTransfer: false, probeCriterionID: null };
}

const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
  .replace(/[.,!?;:。！？؟]+/gu, " ").replace(/\s+/gu, " ").trim();

function presentsWork(words: string) {
  return /^(?:(?:well|so|okay|ok|yeah|please|can you|could you|now|just) )*(?:done|like (?:this|that)|here it is|i did it|that'?s my answer|check (?:it|that|this|my (?:work|answer|graph|links))|is (?:that|this|it) (?:right|correct)|fertig|so hier|stimmt das|ist das richtig)$/u.test(words);
}

export function offersWork(text: string) {
  return presentsWork(normalize(text));
}

// A signed, visible step has just one initially empty learner field. The
// gesture authorizes review of that value only, never selected text, steps
// provided by Tutor or a draft on the underlying assignment.
export function presentsEntry(text: string, sheet: NonNullable<LiveAssessmentInput["illustration"]>) {
  const { board, work } = sheet;
  const phrase = normalize(text);
  // Keep the learner's reasoning when a check follows an explanation.
  // Only a stand-alone submission refers to just the edited field.
  const submits = presentsWork(phrase) || presentsActivity(phrase) &&
    /^(?:(?:well|so|okay|ok|yeah|please|now|just) )*(?:is |does |how |how's |ist |stimmt |(?:can |could |would )?you (?:please )?(?:look|check) |look at |check )/u.test(phrase) &&
    !/[.!?。！？؟]\s+\S|\b(?:because|therefore|means|since|weil|deshalb)\b/iu.test(text);
  return !!board.progression && !sheet.restoredAt && (board.kind === "equation" || board.kind === "steps") &&
    board.ui?.fields.length === 1 && board.ui.fields[0]?.kind === "text" && !board.ui.pieces.length &&
    !board.ui.groups.length && work.activity?.fields.length === 1 && !!work.activity.fields[0]?.trim() &&
    !work.strokes.length && submits;
}

// A request to see the givens can span several sentences. The reason for
// needing a display isn't a proposed solution, even if it starts with
// “because”. Keep a separately stated answer in the same contribution.
const filler = /^(?:(?:but|and|or|well|wait|yeah|right|so|ok|okay|um|uh|hey|oh|sorry|actually|please|i mean|like|also|aber|oder) )+/u;
function asksForDisplay(words: string) {
  const phrase = words.replace(filler, "");
  return /^(?:(?:(?:can|could|would|will) (?:we|you|i)|i'd like you to|i want you to) )?(?:(?:just|please|also) )*(?:show|display|draw|plot|sketch|hide|restore|clear|highlight|reveal|shift|change|move|add|bring back|put|overlay|give|create|make|open|write|see)\b.{0,140}\b(?:graphs?|curves?|tables?|diagrams?|canvas|board|workspace|visuals?|plots?|points?|lines?|slope|arrows?|sketch|charts?|equations?|formulas?|formulae|expressions?|images?|pictures?|illustrations?|screen)\b/u.test(phrase) ||
    /^(?:can|could|would|will) (?:we|you) (?:(?:just|please|also) )*(?:draw|sketch|plot|visuali[sz]e|graph|highlight|annotate)\b/u.test(phrase);
}

function afterDisplayRequest(text: string) {
  const first = text.split(/(?<=[.!?。！？؟])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u, 1)[0]!;
  if (!asksForDisplay(normalize(first))) return text;
  for (const mark of text.matchAll(/[.?!。！？؟]\s+|\n+/gu)) {
    const rest = text.slice(mark.index + mark[0].length).trim();
    if (/^(?:(?:but|and|so|anyway)[, ]+)?(?:i (?:think|believe|would|suggest|got|get)|my (?:answer|guess|result) is|is it|could it be)\b|^[^?？؟]{1,60}[=<>]/iu.test(rest)) return rest;
  }
  return "";
}

// Feedback about the tutoring experience can steer Live, but has no
// academic meaning and gives no permission to finish or change tasks.
function sessionFeedback(words: string) {
  const phrase = words.replace(/^(?:(?:well|so|okay|um|honestly|like|i mean|i think|actually) )+/u, "");
  const experience = /^(?:(?:this|the|our|that) (?:tutoring )?(?:session|lesson|session ending|session structure)|the (?:end|ending|structure) of (?:this|the|our|that) (?:session|lesson)) /u;
  if (experience.test(phrase)) {
    return /^(?:is|was|feels?|felt|seems?|seemed|isn'?t|wasn'?t|doesn'?t feel|didn'?t feel) (?:very |too |really |so |kind of |quite |poorly |well |not |pretty )*(?:structured|organized|rounded|rushed|abrupt|weird|confusing|unclear|short|long|unfinished|over|complete|finished)$/u.test(phrase.replace(experience, ""));
  }
  return /^you (?:just |suddenly )?(?:stopped (?:talking|speaking|asking questions)|went (?:quiet|silent))$/u.test(phrase) ||
    /^(?:you|the tutor) (?:never|didn'?t) (?:say|tell me|make (?:it|that) clear) (?:that |whether |if )?(?:the session (?:is|was) over|we (?:were|are) (?:done|finished))$/u.test(phrase) ||
    /^(?:it (?:wasn'?t|isn'?t|was not|is not) (?:really )?clear (?:that |whether |if )?|i couldn'?t tell (?:whether |if ))(?:we (?:were|are) (?:done|finished)|(?:it|the session|the lesson) (?:is|was) over)$/u.test(phrase) ||
    /^(?:there (?:was|is) no|we (?:need|needed)|i expected) (?:a |clear |better |real )*(?:ending|structure|conclusion|recap) (?:to|for|in) (?:the|this|our) (?:session|lesson)$/u.test(phrase) ||
    /^i thought we(?:'d| would| were going to) (?:do|cover|discuss) more$/u.test(phrase);
}

// Recognize the intent of the whole utterance before splitting it into
// witnesses. A list of candidates following “which one?” is still a request.
// “Is it X?” and “I think X” can instead be tentative answers.
function requestOrComment(words: string) {
  const phrase = words.replace(filler, "");
  if (asksForDisplay(words)) return true;
  if (/^(?:i (?:can'?t|cannot|don'?t) see|(?:i )?(?:don'?t know|can'?t tell) (?:what|which|where))\b(?!.*\b(?:but|because|therefore|i think|my answer)\b)/u.test(phrase) ||
      /^.{1,55} (?:of|at|for|from) (?:what|which one|where)$/u.test(phrase)) return true;
  if (/^(?:(?:no|nah|nope|okay|yes|yeah) )?(?:all good|i'm good|that's all|no more|no thanks|nothing else|alles gut|passt schon)$/u.test(phrase)) return true;
  if (/^(?:are you (?:saying|asking|telling me)|is (?:that|this) (?:even |really )?(?:relevant|necessary|the question)|(?:that(?:'s| is)|this is) (?:really )?(?:not|hardly) (?:an? |the )?(?:answer|question|explanation|point)|(?:what's|what is) the point (?:of (?:that|this)|here)|meinst du|ist das (?:wirklich )?relevant)\b/u.test(phrase)) return true;
  // Calling out a tautology in the prompt supplies no answer. Keep
  // explanations that actually introduce a new prediction or reason.
  if (/^(?:no shit|duh|obviously|that's obvious) (?:because |since )?(?:it(?:'s| is)|that(?:'s| is)|.{1,55} (?:is|was)) (?:just |literally |already )?(?:shown|given|stated|in the question|what you said|on the screen)$/u.test(phrase)) return true;
  // “What we said was ...” and “How I'd solve this is ...” introduce
  // answers. A question word in isolation doesn't establish intent.
  if (/^(?:what (?:i|we|you|they|he|she|it) (?:just |already )?(?:said|found|did|noticed|learned|meant|means|shows|does|think|know)|what (?:happens|matters|changes) is|(?:what|how) (?:i|we)(?:'d| would| did| solve| got))\b/u.test(phrase)) return false;
  // A learner can challenge the premise through a counterexample. Route
  // concrete hypotheses to review, leaving requests for help untouched.
  if (/^(?:what if|was wäre wenn) (?!i (?:can'?t|don'?t|need|want)|you |we (?:stop|skip|continue)|(?:this|the) (?:session|lesson))\S+ \S+ \S+/u.test(phrase) ||
      /^(?:(?:how|why) (?:can|could|would|is|does|should)|what about) .+ (?:if|since|given that|because|unless|instead of|rather than) \S+ \S+/u.test(phrase)) return false;
  return /^(?:what(?:'s|s)?|which|who(?:'s)?|whose|why|where|how|wann|warum|welche[rsn]?|wieso|wie|was ist|was kommt)\b/u.test(phrase) ||
    /^(?:when (?:is|are|do|does|did|will|would|can)|do you (?:know|mean|remember)|i (?:want to know|wonder|have a question)|i'm (?:asking|wondering)|(?:can|could|would) (?:we|you) (?:please )?(?:go|move|skip|continue|repeat|explain|show|tell|help|say|give|clarify|try|start|stop))\b/u.test(phrase) ||
    /^(?:you (?:(?:keep|just keep) (?:asking|repeating|interrupting|saying)|(?:already |just )?(?:asked|told me|said|explained)|(?:didn't|did not|haven't) (?:hear|answer|listen|explain))|you're (?:asking|repeating|not listening|talking)|i (?:already|just) (?:said|told|answered|explained)|(?:the |this |my )?(?:ai|tutor|assistant|app|voice mode|chatbot|diagnostics?) (?:is|was|keeps|just|didn't|doesn't|asked|said|won't)|(?:that|this) (?:doesn't|didn't) answer|i'm (?:just )?(?:trying|testing) (?:out )?(?:the |this )?(?:app|tutor|voice|microphone|mic|audio))\b/u.test(phrase) ||
    /^(?:(?:in |for )?(?:the )?diagnostics? (?:note|mark|flag|log|record)|flag (?:this|that)|(?:start|stop|open|enable|disable|turn on|turn off|check) (?:the |my )?(?:diagnostics?|recording|camera|audio|microphone|mic|sharing)|can you (?:hear|see) me|i (?:can't|cannot|can not) hear you|(?:there's|there is) (?:a |an )?(?:delay|lag)|(?:testing|test) (?:one two|1 2)|are you (?:there|listening|recording))\b/u.test(phrase);
}

function fragment(text: string) {
  const words = normalize(text);
  return /^\s*(?:[,;…]|\.{2,})/u.test(text) || incompleteRequest(text) || unfinishedClaim(text) ||
    /^(?:\p{L}+ ){1,3}(?:the|an|their|your|our|my)$/u.test(words) ||
    /^(?:if |when |so )?(?:it|that|this|there) (?:only|just|really|is only|is just)$/u.test(words) ||
    /^(?:the|that|this|these|those|it|it's|that's|you're|my|your|they|you|we|me|and|but|so|or|because|cause|then|just|like|now|right now|maybe|probably|i mean|i think|i guess|i would|i would say|it is|it was|there's|that's the|it's the|i'm not sure|das|also|aber|und|ich|ich denke)$/u.test(words);
}

// Don't grade an unfinished predicate and don't complete it from a later
// tutor turn. A new transcript revision can still supply the missing words.
export function unfinishedClaim(text: string) {
  const words = normalize(text).replace(filler, "");
  return /(?:[—–…]|\.{2,})\s*$/u.test(text) ||
    /^(?:(?:because|since|if|when|that|then|the reason is|i think)(?: that)? )?(?:i|we|you|they|he|she|it|this|that|these|those|there) (?:(?:still|only|just|also|both|all|would|will|could|can|must|might|not) )*(?:have|has|had|need|needs|are|is|was|were|be|mean|means|become|becomes|contain|contains)(?: an?| the| to)?$/u.test(words) ||
    /\b(?:because|so that|instead of|due to|in order to|equal to|divided by|multiplied by|consists? of|refers? to|depends? on|such as|weil|dass)$/u.test(words);
}

export function incompleteRequest(text: string) {
  const phrase = normalize(text).replace(/^(?:(?:oh|okay|um|uh|so|sorry|wait|well|but|and|now) )+/u, "");
  return /^(?:(?:am i|are we|was i|were we|we(?:'re| are)|i(?:'m| am)) (?:just |actually )?(?:supposed|meant|going|trying|about) to|(?:do|did|are|can|should|could) (?:we|you|i)(?: (?:need|have|want) to)?|(?:let me|i need|give me|just) (?:a |one )?(?:sec|second|moment|minute)|(?:one|a) (?:second|moment) then)$/u.test(phrase);
}

// Ignore only whole acknowledgments. A correction or explanation after
// "yes" must still be heard, even when it arrives in another packet.
export function backchannel(answer: string) {
  if (answer.length > 110 || /[?？؟\n]/u.test(answer)) return false;
  const phrase = normalize(answer).replace(/[–—…]+/gu, " ").replace(/\s+/gu, " ").trim();
  return /^(?:(?:uh|um|oh|ok|okay|yeah|yep|yes|right|exactly|mhm|mm|hmm|sure|ja|genau|äh|also|thanks|danke)(?: |$))+$/u.test(phrase) ||
    /^(?:(?:well|yes|yeah|right|okay|exactly) )*(?:that(?:'s| is) (?:exactly )?what i (?:meant|said)|that makes sense|i see|got it|i get it|i understand|thank you|genau das meinte ich|alles klar)$/u.test(phrase);
}

export function nonAnswer(answer: string, question = "") {
  const words = normalize(answer);
  if (!/[\p{L}\p{N}]/u.test(words) || backchannel(answer) || fragment(answer) || sessionIntent(answer) || sessionFeedback(words) || conversationRepair(answer) ||
      tutorCue(answer, null, false, false) || requestedSkill(answer) || complaintOnly(answer) ||
      correctionToSpeech(answer) !== null) return true;
  if (question && proposesTask(answer, question)) return false;
  if (requestOrComment(words)) return true;
  if (/^(?:(?:ok(?:ay)?|hi|hello|hey|yeah|yes|no|right|thanks|sure|um|uh|mhm|yep|nope|ja|nein|danke|bitte|please|well|hmm|cool|great|alright|again|continue|later|weiter|gerne|verstanden)(?: |$))+$/u.test(words)) return true;
  if (/^(?:(?:ok(?:ay)?|yes|yeah|well|sure) )*(?:thank you|got it|of course|let's do it|go ahead|go on|i see|i get it|i understand|i guess so|i think so|(?:that |it )?makes sense|that's it|next goal|sounds good|not now|go back)(?: please| thanks)?$/u.test(words)) return true;
  return /^(?:(?:can|could|would) you (?:please )?(?:show|explain|tell|teach|help|repeat|clarify|go back|give|walk|draw)|(?:please )?(?:show me|explain|teach me|help me|repeat|stop|mute|unmute|end voice|turn off|finish|wait|hold on|let me think|i already answered|i (?:also )?said that|i(?:'m| am) done|i (?:don't|do not) understand|that was my answer|kannst du|ich habe das schon))\b/u.test(words);
}

function statementForm(text: string) {
  return !/[?？؟]/u.test(text) &&
    (normalize(text).split(" ").length >= 4 || /[\p{L}\p{N}]\s*[=<>]\s*[-+]?[\p{L}\p{N}]/u.test(text));
}

// A short answer may establish understanding, but a label, a guessed number
// or a tentative question by itself cannot establish a recurring belief.
function assertedClaim(text: string) {
  const words = normalize(text);
  return !nonAnswer(text) && statementForm(text) &&
    !/^(?:how|why|what if|what about|was wäre wenn)\b/u.test(words) &&
    !/\b(?:maybe|probably|perhaps|not sure|i guess|i think|i wonder|vielleicht|ich glaube|nicht sicher)\b/u.test(words);
}

function suppliedVisualText(input: LiveAssessmentInput) {
  const board = input.illustration?.board;
  return board ? [board.title, board.instructions, ...board.items.flatMap(item => [item.label, item.detail]),
    ...(board.ui?.fields.map(f => f.label) ?? []), ...(board.plot?.annotations.map(a => a.text) ?? [])].filter(Boolean) : [];
}

// Compare the visible math with a plain-text rendition as well. This is a
// veto on readouts, never an equivalence check or a proof of correctness.
function copiedStep(answer: string, input: LiveAssessmentInput) {
  if (!input.illustration?.board.progression && !input.illustration?.suppliedCriterionIDs?.length) return false;
  const compact = (s: string) => s.normalize("NFKC").toLowerCase()
    .replace(/\\(?:d?frac)\{([^{}]+)\}\{([^{}]+)\}/gu, "$1/$2")
    .replace(/\\(?:left|right|mathrm|text|ce)\b/gu, "").replace(/\\(?:times|cdot)\b|[×·]/gu, "*")
    .replace(/−/gu, "-").replace(/[\s\\$(){}\[\]^_]/gu, "").replace(/[.!?。！？]+$/u, "");
  const value = compact(answer.trim().replace(/^(?:(?:well|so|i think|it['’]s|it is|(?:the |my )?(?:answer|result) is)[, ]+)+/iu, ""));
  // A short value can occur inside an unrelated label, a larger number
  // or an unsimplified expression. Only veto an actual readout. A value
  // already suggested in the question still counts as a cue below.
  return !value || suppliedVisualText(input).some(s => {
    const shown = compact(s);
    if (shown === value) return true;
    if (/^[+-]?(?:\d+(?:[.,]\d+)?|\p{L})$/u.test(value)) {
      return shown.split(/[,;]|quad/u).some(part => part.endsWith("=" + value));
    }
    return shown.includes(value);
  });
}

function echo(answer: string, input: LiveAssessmentInput) {
  const words = normalize(answer);
  const repeats = (text: string) => words === normalize(text) || repeatsDisclosure(answer, text);
  if (copiedStep(answer, input) || repeats(input.question) || repeats(input.board.instructions) || suppliedVisualText(input).some(repeats) ||
      input.history.some(m => m.role === "tutor" && repeats(m.text))) return true;
  if (input.openingExplanation && (repeats(input.openingExplanation) ||
      repeatsSpokenExplanation(answer, input.openingExplanation + "\n" + input.board.instructions))) return true;

  // A hint after the actual task can disclose its answer. Keep the
  // chronology intact for the model. For the lookup check alone, compare
  // the question with assertions on either side of it, including a split
  // explanation followed by a brief acknowledgment.
  const index = input.history.findLastIndex(m => m.role === "tutor" && m.text === input.question);
  if (index < 0 || index === input.history.length - 1) return false;
  const prompt = input.history.slice(0, index + 1);
  if (repeatsGivenAnswer(answer, input.question, prompt)) return true;
  return input.history.slice(index + 1).some(m => {
    if (m.role !== "tutor" || /[?？؟]/u.test(m.text)) return false;
    const disclosed = /^(?:(?:yes|right|so|okay)[, ]+)?(?:the (?:answer|solution|result) (?:here )?is|it(?:'s| is)|that(?:'s| is)|die (?:antwort|lösung) ist) (.+)$/u.exec(normalize(m.text));
    return disclosed?.[1] === words || repeatsGivenAnswer(answer, input.question, [m, { role: "tutor", text: input.question }]);
  });
}

// A short answer can legitimately choose between options. Preserve it as
// supported if the exact term or value was already in the spoken prompt.
function cued(words: string, input: LiveAssessmentInput) {
  const span = " " + normalize(words) + " ";
  const contains = (text: string) => (" " + normalize(text) + " ").includes(span);
  return contains(input.question) || contains(input.board.instructions) || suppliedVisualText(input).some(contains) ||
    Boolean(input.openingExplanation && contains(input.openingExplanation)) ||
    input.history.some(m => m.role === "tutor" && contains(m.text));
}

function suppliedInCorrection(words: string, tutor: string[]) {
  // Also recognize an endpoint read out as part of a range.
  const phrase = (text: string) => " " + normalize(text).replace(/\s*[-–—]\s*/gu, " ") + " ";
  return tutor.some(line => phrase(line).includes(phrase(words)));
}

// A suggestion to ask a question is not evidence that it was actually
// asked. A repeated question or a leading restatement cannot confirm a gap.
function neutralFollowUp(input: LiveAssessmentInput) {
  const { question, history } = input;
  const prior = history.findLastIndex(m => m.role === "student");
  if (prior < 0 || !oneQuestion(question) || !assertedClaim(history[prior]!.text) ||
      history.slice(0, prior).some(m => m.role === "tutor" && normalize(m.text) === normalize(question))) return false;
  try { checkTeachingQuestion(question, true, false); }
  catch { return false; }
  return true;
}

function usableSpeech(words: string, input: LiveAssessmentInput, work: ReturnType<typeof describeWork>,
  illustration: ReturnType<typeof describeWork> | undefined) {
  return !nonAnswer(words, input.question) && !presentsWork(normalize(words)) && !echo(words, input) &&
    !repeatsSpokenExplanation(words, input.question) &&
    !repeatsGivenAnswer(words, input.question, input.history) &&
    !readsDisplayedValue(words, work, input.question) &&
    !(illustration && readsDisplayedValue(words, illustration, input.question));
}

// Learners often repeat the last question and continue straight into a
// solution. Keep the transcript intact and cite only verbatim spans after
// an exact restatement. A question with no attempted answer stays a request.
function spokenEvidence(answer: string, question: string) {
  // Keep the journal verbatim. Exclude audio and turn-taking requests
  // from the candidate quotes even if a genuine answer follows.
  for (const mark of answer.matchAll(/[.?!…]+\s+/gu)) {
    if (!conversationRepair(answer.slice(0, mark.index))) continue;
    answer = answer.slice(mark.index + mark[0].length).trim();
    break;
  }
  if (!proposesTask(answer, question)) answer = afterDisplayRequest(answer);
  const comparable = (s: string) => normalize(s).replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, " ").trim();
  const prompt = comparable(question);
  if (!/^(?:what|which|where|why|how|who|when|was|wie|wo|welche)\b/u.test(comparable(answer))) return answer;
  for (const mark of answer.matchAll(/[,?？؟:;—–.!]\s+|\s+(?=\S)/gu)) {
    if (mark.index > 600) break;
    const opening = comparable(answer.slice(0, mark.index));
    if (opening.length < 6 || !/^(?:what|which|where|why|how|who|when|was|wie|wo|welche)\b/u.test(opening) ||
        !(prompt === opening || prompt.endsWith(" " + opening))) continue;
    const remainder = answer.slice(mark.index + mark[0].length).trim();
    // Without punctuation, require an unmistakable start of a solution.
    // A longer question sharing the same prefix remains a question.
    if (!mark[0].trim() && !/^(?:my answer|i think|it is|that is)\b|^[^?？؟]{1,60}(?:[=<>]|\b(?:equals|is equal to)\b)/iu.test(remainder)) continue;
    if (!remainder || sessionIntent(remainder) || correctionToSpeech(remainder) !== null ||
        requestOrComment(normalize(remainder)) || backchannel(remainder) || fragment(remainder)) continue;
    if (/[?？؟]$/u.test(remainder) && !/\b(?:i think|my answer|i believe|is it|could it be|because)\b/iu.test(remainder)) continue;
    return remainder;
  }
  return answer;
}

// Omit routing metadata, empty collections and redundant display values.
// The saved snapshot retains every coordinate and edit for evidence checks.
function assessmentBoard(work: ReturnType<typeof describeWork>) {
  const { id: _id, ...board } = work.board;
  const visible = (value: unknown) => value != null && (!Array.isArray(value) || value.length > 0);
  const surface = Object.fromEntries(Object.entries(board).filter(([, value]) => visible(value)));
  // Keep unsubmitted field contents out of the prompt. Submitted text has
  // a dedicated witness and must never be mistaken for a given.
  if (board.progression) return { board: surface };
  return {
    board: surface,
    ...(work.movedPoints.length && { movedPoints: work.movedPoints, points: work.points }),
    ...(work.segments.length && { segments: work.segments, slopesDisplayed: work.slopesDisplayed }),
    ...(work.selected.length && { selected: work.selected.map(s => s.index) }),
    ...(work.editedCells.length && { editedCells: work.editedCells }),
    ...(work.learnerLinks.length && { learnerLinks: work.learnerLinks }),
    ...(work.interaction && { interaction: work.interaction }),
    ...(work.sincePreviousTurn && { sincePreviousTurn: work.sincePreviousTurn }),
    changed: work.changed, strokeCount: work.strokeCount,
  };
}

function offeredConstruction(input: LiveAssessmentInput) {
  if (input.board.kind === "activity" && !input.sharedConstruction && !input.presentedActivity) return false;
  return [...input.boardEvidenceCriterionIDs, ...(input.constructionCriterionIDs ?? [])]
    .some(id => input.targetCriterionIDs.includes(id));
}

/** Skip calls for controls, private exploration, repetitions and uncertain
 * timing. Short substantive answers (even a single term) remain eligible. */
export function shouldAssessLiveAnswer(input: LiveAssessmentInput): boolean {
  if (input.groupCheck) return !!confirmedGroups(input);
  if (!input.sharedConstruction && !input.correction && (incompleteRequest(input.answer) || unfinishedClaim(input.answer))) return false;
  // The earlier display cannot make a reply into an answer to the hidden
  // exercise. A later spoken question can establish its own context.
  const restoredAt = input.illustration?.restoredAt;
  if (restoredAt && !input.history.some(m => m.role === "tutor" &&
      (m.version ?? 0) > restoredAt && m.text === input.question)) return false;
  if (input.timingUncertain || !input.question.trim() || (!input.answer.trim() && !input.sharedConstruction) || sessionIntent(input.answer) || conversationRepair(input.answer) ||
      !input.sharedConstruction && !input.correction && (backchannel(input.answer) ||
        /^(?:(?:oh|okay|yeah|yes|of course|i see|i get it|sure|that makes sense|i understand|i follow|right|exactly)(?: |$))+$/u.test(normalize(input.answer))) ||
      !input.objective.criteria.some(c => input.targetCriterionIDs.includes(c.id) && c.evidence.length)) return false;
  const entry = input.recovery?.kind === "entry";
  if (entry && (!input.illustration || !presentsEntry(input.answer, input.illustration) ||
      input.correction || input.sharedConstruction || input.graphInk)) return false;
  const boardOnly = !entry && (!!input.sharedConstruction || presentsWork(normalize(input.answer)));
  if (input.correction && (boardOnly || !input.correction.text.trim() || sessionIntent(input.correction.text) ||
      sessionFeedback(normalize(input.correction.text)) || excerpts(input.correction.text).length > 64)) return false;
  if (boardOnly && (input.illustration || !offeredConstruction(input))) return false;
  const answer = entry ? input.illustration!.work.activity!.fields[0]!.trim() : spokenEvidence(input.answer, input.question);
  if (!boardOnly && !input.correction) {
    if (asksForRehearsal(input.question) || repeatsSpokenExplanation(answer, input.question) ||
        repeatsGivenAnswer(answer, input.question, input.history)) return false;
    const prompt = normalize(input.question);
    if ((!prompt.includes(" ") || fragment(input.question)) && !/[?？؟]/u.test(input.question) &&
        normalize(answer).split(" ").length <= 2) return false;
  }
  const work = describeWork(input.board, input.work, input.lastShared);
  if (boardOnly) return boardEvidence(work).length > 0;
  const illustration = input.illustration && describeWork(input.illustration.board, input.illustration.work);
  if (entry) return excerpts(answer).length === 1 && !cued(answer, input) && usableSpeech(answer, input, work, illustration);
  return speechWitnesses(answer, input, work, illustration).some(part => part.eligible);
}

// Keep the full sequence for interpretation. A learner may start by
// asking a question or reading it back, then give a separate explanation.
// The same spans must be eligible at admission and when checking citations.
function speechWitnesses(answer: string, input: LiveAssessmentInput, work: ReturnType<typeof describeWork>,
  illustration: ReturnType<typeof describeWork> | undefined) {
  const spans = excerpts(answer);
  if (spans.length > 64) return [];
  const first = spans[0] ?? "";
  const openRequest = !input.correction && spans.length > 1 && requestOrComment(normalize(first)) &&
    !complaintOnly(first) && !proposesTask(first, input.question) && !spans.slice(1).some(part =>
      /^(?:but |and |so )?(?:i think|i believe|my (?:answer|guess) is|i['’]d|i would|i suggest|maybe|perhaps|is it|could it be|what if|instead)\b|\b(?:because|therefore|means|implies|shows|unless|since|weil|deshalb)\b|[=<>]/iu.test(part));
  const separateRequests = uses022Teaching(input.voiceVersion) && !input.correction;
  if (openRequest && !separateRequests) return [];
  return spans.map((text, index) => {
    // Strip fillers only to recognize a request. Keep the original words
    // for quotation and keep a list of possible answers out of evidence.
    const contextOnly = openRequest && (index === 0 || !statementForm(text)) ||
      separateRequests && helpRequest(normalize(text).replace(filler, ""));
    return { index, text, eligible: !contextOnly && usableSpeech(text, input, work, illustration) };
  });
}

// Stable references avoid asking a model to retype a noisy transcript or a
// source quote. Each evidence snippet is copied from the frozen input here.
function excerpts(answer: string) {
  const parts: string[] = [];
  // Speech transcripts can omit the space between sentences. Keep a
  // protest separate from a real explanation without splitting decimals.
  for (const sentence of answer.trim().split(/(?<=[.!?。！？؟])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+|(?<=[,;:—])\s*(?=(?:but |and |so )?(?:[Ii] (?:think|believe|would|suggest)|[Ii]['’]d|[Mm]y (?:answer|example|guess) is)\b)/u)) {
    let remaining = sentence.trim();
    while (remaining.length > 300) {
      const space = remaining.lastIndexOf(" ", 300);
      const end = space >= 150 ? space : remaining.slice(0, 300).isWellFormed() ? 300 : 299;
      parts.push(remaining.slice(0, end));
      remaining = remaining.slice(end).trimStart();
    }
    if (remaining) parts.push(remaining);
  }
  return parts;
}

export function boardEvidence(work: ReturnType<typeof describeWork>) {
  const delta = work.sincePreviousTurn;
  return [
    ...(work.interaction?.kind === "activity" ? work.interaction.changes : []),
    ...work.movedPoints.filter(p => !delta || delta.movedPoints?.some(m => m.index === p.index))
      .map(p => work.board.points[p.index]!.label + " → (" + p.x + ", " + p.y + ")"),
    ...work.editedCells.filter(c => !delta || delta.cells?.some(m => m.row === c.row && m.column === c.column))
      .map(c => "Row " + (c.row + 1) + ", " + work.board.columns[c.column] + " → “" + c.after + "”"),
    ...work.selected.filter(i => !delta || delta.selected?.includes(i.index))
      .map(i => "Selected " + (i.index + 1) + " · " + i.label),
    ...work.learnerLinks.filter(e => !delta || delta.addedLinks?.some(a => a.from === e.from && a.to === e.to))
      .map(edge => "Linked “" + edge.source + "” → “" + edge.destination + "”"),
  ];
}

// A bounded vocabulary lets Live target just the unshown part of a compound
// criterion, without forwarding a generated question or untrusted excerpts.
const facet = z.enum(["name", "duration", "timing", "quantity", "pattern", "distinguishing feature",
  "function", "control", "interaction", "coordination", "process", "scope", "example", "relationship",
  "comparison", "direction", "sequence", "mechanism", "cause", "effect", "condition", "method",
  "calculation", "application", "interpretation", "evidence", "reasoning", "qualification"]);
const finding = z.strictObject({
  criterion: z.number(), source: z.number(), witnesses: z.array(z.number()),
  outcome: z.enum(["shown", "probe", "persistent"]), assisted: z.boolean(),
  contribution: z.enum(["explanation", "originalApplication", "other"]),
  thinking: z.enum(thinking).nullable(),
  appliedToCase: z.boolean(),
  probe: z.strictObject({ covered: facet.nullable(), open: facet, conflict: z.boolean() }).nullable(),
  summary: z.string(), next: z.string(),
  difficulty: z.strictObject({
    kind: z.enum(["language", "retrieval", "reasoning", "procedure", "transfer"]),
    alternative: z.string(), check: z.string(),
  }).nullable(),
});
const proposal = z.strictObject({ findings: z.array(finding) });
// A learner can solve today's problem and make a questionable comparison
// in the same breath. Keep the comparison separate from evidence and from
// the persistent-difficulty path, which requires a real second opportunity.
const relatedProposal = proposal.extend({
  distinction: z.strictObject({
    earlier: z.number(), witness: z.number(), kind: z.enum(["equivalence", "scope", "direction"]),
  }).nullable(),
});
// No negative judgments, guesses about transfer, or previous witnesses
// are allowed on a different objective. One strong link per earlier idea.
const connectionProposal = relatedProposal.extend({
  applications: z.array(z.strictObject({
    target: z.number(), criterion: z.number(), source: z.number(), witnesses: z.array(z.number()),
    assisted: z.boolean(), summary: z.string(), original: z.boolean(),
    part: z.strictObject({ covered: facet, open: facet, next: z.string() }).nullable(),
  })),
});
const correctedFinding = finding.extend({
  revision: z.strictObject({
    replaces: z.number().nullable(), witnesses: z.array(z.number()), interveningHelp: z.boolean(),
  }),
});
const correctedProposal = z.strictObject({ findings: z.array(correctedFinding) });
type Finding = z.output<typeof finding> & { revision?: z.output<typeof correctedFinding>["revision"] };

const policy = [
  "Observe one saved opportunity. Never write speech, grades, a lesson plan or commands. The actual question and cited course evidence govern the finding.",
  "A later hint or acknowledgment does not replace the question. Separate feedback on the preceding exercise from the opening here. Only relevant help actually supplied can disclose a decision. A shared term, backchannel or cut-off phrase alone is no clue.",
  "Per criterion cite its index, one source from that criterion and 1–3 distinct eligible current witnesses by index. Only previousParts can add older evidence. Omit untested, unclear or unsupported findings.",
  "Use shown for all essential reasoning, however tentative or concise. Read corrections together. Judge the reasons, never fluency or confidence. Ruling out one possibility need not establish when it applies. Use probe for an essential distinction supplied only by the question or Tutor. One answer can establish both sides.",
  "A skip, request, objection, nod, echo or displayed readout proves nothing alone. Credit only reasoning or permitted construction the learner supplied. Never infer intent from ink. A request can accompany a sound answer.",
  "Check givens and qualifications. Distinguish a deliberate challenge from an unnoticed change of premise. A correct result with faulty reasoning can leave a condition open. Use probe if a mistaken equivalence, reversal or overgeneralization affects the criterion. Keep separate correct parts.",
  "A counterexample, proposed investigation or question can demonstrate the idea if it addresses the decision. A label, comparison or candidate alone cannot establish a mechanism or justification. Never require extra terminology, precision or an example beyond the source.",
  "For shown only, thinking describes the learner’s actual reasoning. Use null when ambiguous. Names alone cannot establish a connection.",
  "Set appliedToCase only for shown on a transferTarget used to solve that specific changed case. An incidental observation, volunteered example or different follow-up alone cannot establish transfer.",
  "Mark assisted for a supplied answer, inference or case mapping. A definition alone leaves a new application open. Use originalApplication only for a learner-created case or new interpretation they justified, explanation for a recalled explanation, other otherwise. Omit rehearsals, including paraphrases of hints.",
  "For partial work use probe. Identify the supported part in covered and one essential missing part in open. In next ask one uncued question isolating it, changing the situation after help. Use covered=null if nothing is clear.",
  "Only a substantive conflict with a source warrants conflict=true. Omission, hedging, possible slips or mishearing do not. Use probe=null for other outcomes.",
  "Use persistent only when a prior explicit incorrect rule recurs after a neutral check of that same rule and previouslyProbed is true. Give a plausible alternative and one question that could disprove it. Otherwise difficulty=null.",
  "Keep summary and next under 120 characters each. Identify the particular decision and relevant help. Give one future check across shown findings, otherwise leave next empty. No personal details, quotations, source IDs, character judgments or medical advice.",
].join("\n");

const correctionPolicy = [
  "This is ONE opportunity. The question and top-level witnesses are the original exchange. The learner later corrected part of that transcript. Never assess the fragment by itself.",
  "Return only shown with difficulty=null and probe=null. Do not treat either version as an error or difficulty. Omit a criterion if the correction or its referent is uncertain.",
  "Use top-level witnesses for context from the original answer. For a corrected claim, revision.replaces must identify the original witness containing the conflicting detail and be among those witnesses. Use revision.witnesses for indices in correction.witnesses. The corrected detail supersedes the earlier one. Never count the superseded wording.",
  "For a clearly unaffected criterion use its original evidence, replaces=null, revision.witnesses=[] and interveningHelp=false. The top-level assisted flag only concerns help BEFORE the original answer.",
  "Only for a corrected claim, mark revision.interveningHelp if interveningTutor supplied help with the replacement. Those tutor words are never learner evidence.",
].join("\n");

function quote(pieces: Map<number, string>) {
  return [...pieces].sort(([i], [j]) => i - j).map(([, text]) => text).join(" · ");
}

function brief(value: string, limit: number) {
  const text = value.trim();
  return text && text.length <= limit && text.isWellFormed() &&
    !/[\u0000-\u001f]|<[/!]?[a-z][^>]*>|https?:\/\/|[\w.-]+@[\w.-]+|[“”"]/iu.test(text) ? text : "";
}

function confirmedGroups(input: LiveAssessmentInput) {
  const { groupCheck: check, board, work } = input;
  if (!check || !input.sharedConstruction || input.answer || input.correction || input.illustration ||
      input.timingUncertain || work.strokes.length || board.kind !== "activity" ||
      !input.assignedCriterionIDs?.includes(check.criterionID) || !input.targetCriterionIDs.includes(check.criterionID) ||
      !input.objective.criteria.some(c => c.id === check.criterionID && c.evidence.length)) return;
  return matchGroups(board.ui, work.activity, check);
}

function recognizeGroups(input: LiveAssessmentInput): LiveAssessment {
  const groups = confirmedGroups(input);
  const check = input.groupCheck;
  if (!check || !groups) return noFinding();
  const { evidence, summary } = groups;
  const id = check.criterionID, assisted = input.assistedCriterionIDs.includes(id) || !!input.directHelp?.includes(id);
  const target = input.objective.criteria.find(c => c.id === id)!;
  const question = input.groupPractice || (input.board.instructions.includes("→")
    ? "How could you use the atom counts to check your model of this reaction?"
    : /\bmolecules?\b/iu.test(input.board.instructions) ? "How many molecules does your model show?" : undefined);
  const next = practiceText(question, target.meaning, input.question, reviewLanguage(input));
  if (!check.whole) {
    return { ...noFinding(), parts: [{ criterionID: id, covered: "pattern", open: "interpretation",
      assisted, evidence: [evidence], summary, next: oneQuestion(next) ? next : "" }] };
  }
  return { ...noFinding(), assistedCriterionIDs: assisted ? [id] : [],
    recognition: localizedRecognition({ kind: "understood", criterionIDs: [id], evidence, summary,
      nextStep: next, alternative: "" }, input.objective, reviewLanguage(input)) };
}

export async function assessLiveAnswer(ai: AIService, userID: string, selection: AISelection,
  input: LiveAssessmentInput, signal: AbortSignal): Promise<LiveAssessment> {
  if (input.groupCheck) return recognizeGroups(input);
  if (selection.funding !== "chatgpt" || !selection.connectionID || !shouldAssessLiveAnswer(input)) return noFinding();
  const { objective, question, correction } = input;
  const entry = input.recovery?.kind === "entry";
  const answer = entry ? input.illustration!.work.activity!.fields[0]!.trim() : input.answer;
  const incomplete = !correction && missingForm(question, answer);
  const work = describeWork(input.board, input.work, input.lastShared);
  const boardOnly = !!input.sharedConstruction || presentsWork(normalize(answer));
  const illustration = input.illustration && describeWork(input.illustration.board, input.illustration.work);
  const speech = (text: string, index: number) => ({ index, text, eligible: usableSpeech(text, input, work, illustration) });
  const spoken = boardOnly ? [] : entry ? [{ ...speech(answer, 0), source: "learnerEntry" }]
    : speechWitnesses(spokenEvidence(answer, question), input, work, illustration);
  const construction = !correction && !input.illustration && offeredConstruction(input) && !input.recovery
    ? boardEvidence(work).map((text, index) => ({ index: spoken.length + index, text, eligible: true, source: "board" })) : [];
  const witnesses = [...spoken, ...construction];
  const prior = correction || boardOnly || input.illustration || input.recovery && input.recovery.kind !== "confirmation"
    ? [] : input.prior ?? [];
  const allWitnesses = [...witnesses];
  const origins = new Map<number, PriorEvidence>();
  const previousParts = prior.map(part => ({
    criterion: objective.criteria.findIndex(c => c.id === part.criterionID),
    covered: part.covered, open: part.open, assisted: part.assisted,
    ...(part.question && { earlierQuestion: part.question }),
    ...(part.construction && { source: "board" }),
    witnesses: part.evidence.map(text => {
      const piece = { index: allWitnesses.length, text, eligible: true };
      origins.set(piece.index, part);
      allWitnesses.push(piece);
      return piece;
    }),
  }));
  const setup = [input.openingExplanation ?? "", input.board.instructions, input.question,
    ...input.history.filter(m => m.role === "tutor").map(m => m.text)];
  const revised = correction ? excerpts(correction.text).map(speech) : [];
  const criteria = objective.criteria.flatMap((c, index) => {
    if (!input.targetCriterionIDs.includes(c.id) || !c.evidence.length ||
        (boardOnly && !input.boardEvidenceCriterionIDs.includes(c.id) && !input.constructionCriterionIDs?.includes(c.id))) return [];
    return [{ index, meaning: c.meaning, directHelp: input.directHelp?.includes(c.id) === true,
      construction: input.boardEvidenceCriterionIDs.includes(c.id) ? "whole" :
        input.constructionCriterionIDs?.includes(c.id) ? "part" : "none",
      possibleClue: input.assistedCriterionIDs.includes(c.id) && !prior.some(p => p.criterionID === c.id && p.possibleEcho),
      transferTarget: !input.recovery && input.caseKind === "transfer" && input.assignedCriterionIDs?.includes(c.id) === true,
      previouslyProbed: !correction && !input.recovery && input.previouslyProbed === c.id,
      sources: c.evidence.map(({ quote }, position) => ({ index: position, quote })) }];
  });
  if (!criteria.length || !witnesses.length) return noFinding();
  // The actual question, opening and earlier evidence have dedicated
  // fields. Avoid duplicating them in the conversation. Preserve every
  // teacher contribution (possible help) and learner correction.
  const context = input.history.slice(-18);
  const history = context.filter(({ role, text }, i) => role !== "tutor" ||
    !(i === context.length - 1 && text === question) && !(i === 0 && text === input.openingExplanation))
    .map(({ role, text }) => ({ role, text: text.slice(-1200).toWellFormed() }));
  const earlier = !incomplete && !correction && !boardOnly && !input.recovery ? input.earlierIdeas?.slice(-3) ?? [] : [];
  const compare = earlier.length > 0;
  const targets = compare && !input.work.strokes.length ? input.related?.slice(-3) ?? [] : [];
  const applications = targets.map(({ objective: goal, helped, topic }, target) => ({
    target, topic, criteria: goal.criteria.map((c, index) => ({ index, meaning: c.meaning,
      previouslyExplained: helped.includes(c.id), sources: c.evidence.slice(0, 2).map(({ quote }, index) => ({ index, quote })) })),
  }));
  const assessor = tutorSelection(selection);
  const language = reviewLanguage(input);
  const instructions = [
    policy, reviewLanguageInstruction(language), correction && correctionPolicy,
    incomplete && "The requested form or reason is still missing. A related result may justify a non-conflicting partial probe only. No full demonstration or diagnosis.",
    input.graphInk && "Approximate ink coordinates are untrusted context for references to the displayed sketch. They are neither an intended formula nor witnesses. Where the givens constrain shape, check whether their words explain relative steepness and paired offsets as well as turning points. Allow drawing noise. Credit only explicit reasoning and verified structured edits. If uncertain, omit the finding. Do not diagnose from a drawing.",
    tentativeRule(answer) && "Check their rule and exception separately. If the condition is uncertain, suggest one neutral check. Hedging alone is no error.",
    input.illustration && "The supporting visual was visible when the student replied. Treat supplied values, expressions, transformations and highlights as givens. Never credit a displayed step, its transcription or a restatement in different notation. If a cue supplied a needed step, mark any new reasoning that uses it assisted. Omit any inference from ink or selection.",
    entry && "learnerEntry comes from a deliberate submission of a blank field on this line. Count only the new step that answers the question. Exclude readouts, uncertain references and copies. No inferred method, diagnosis or transfer.",
    "Use the final unambiguous assertion, including a corrected sign. Ignore abandoned starts. A request to restate givens is no gap. Supplied givens alone are no solution.",
    input.board.kind !== "prompt" && "Use the actual question and that board's exact givens. A spoken follow-up may concern a different part of the objective. Distinguish the fixed reference and displayed labels from learner edits. If speech and board disagree on the current case, omit conclusions that depend on the disputed premise.",
    input.board.track && "The moving point is constrained to the curve. The slider value, computed coordinates and line are displayed information. Require the learner's own explanation, prediction or calculation. Selecting a position alone is not evidence.",
    work.interaction?.kind === "reaction" && "The counts and balance indicator are computed by the display. Coefficient edits can support a partial finding. Give credit for reasoning only when the learner explains a constraint, predicts an effect or justifies a choice. Do not infer a misconception from an intermediate edit.",
    work.interaction?.kind === "activity" && "Only deliberate grouping, order, links or answers count. Unplaced pieces, intermediate changes and unanswered fields are not mistakes. A label, copy or control limit proves no reasoning.",
    input.board.kind === "activity" && input.board.ui && activityRequirements(input.board.ui),
    construction.length && "Board witnesses are learner edits. Check the actual coordinates, changes, units, relationships and visibility, not just the presence of edits. When construction=whole a correct completed construction may demonstrate the criterion. For part, use probe for a correct intermediate step unless their words supply the remaining reasoning. For none use only spoken evidence. Never infer intent from a transient or incorrect drag. Do not attribute a learner decision to the display's automatic counts.",
    input.recovery?.kind === "prefix" && "The learner and tutor overlapped near the end. Only earlier complete sentences are eligible. The trailingWords are context ONLY. Omit a finding if they qualify, contradict or cast doubt on it. No negative finding, diagnosis, transfer or inference from the interruption.",
    input.recovery?.kind === "resumed" && "Only the fresh answer after an interruption is eligible. Keep any supplied clue attached to its decision. Ignore earlier fragments as evidence. No negative finding, diagnosis or transfer.",
    input.recovery?.kind === "confirmation" && "The last word coincided with a brief acknowledgment. Credit only reasoning already present in the learner's own words. Omit doubtful claims. No diagnosis or transfer.",
    input.recovery?.kind === "transition" && "This answer was held until its question was confirmed. Assess only the learner’s clear reasoning about that spoken question. Treat earlier speech, displayed information and supplied clues as givens. Omit doubtful claims. No negative finding, diagnosis or transfer.",
    "directHelp is binding. A possibleClue is a vocabulary match. Judge what the tutor actually supplied. When the learner creates and interprets an example, distinguish that achievement from independently recalling its underlying definition. Treat a tutor acknowledgment that only repeats the learner's own idea as neutral.",
    prior.length && "Read previousParts in order. Compare each earlierQuestion to the actual question. Only combine complementary contributions about the SAME case and criterion. A verified construction can supply just the cited action. The student must supply any necessary interpretation or justification. Return shown citing the needed earlier indices AND a new eligible current witness. Do not demand repetition. Never combine changed givens, changed answers, conflicts or an echoed hint. For a partial result cite current evidence only and probe a part not already covered.",
    compare && "Earlier ideas are context only. For a specific questionable comparison to one, return distinction with its zero-based earlier index, one eligible witness index and kind. It may coexist with a valid finding on a different point. Return null for no comparison, a sound distinction, a self-correction or uncertain wording. This suggests a neutral question only.",
    targets.length && "Check each role or decision the learner maps to a different idea in this case, even if they use different wording. For a specific source-backed use of an applicationTarget, cite CURRENT witnesses and its own criterion and source. If only one function of a compound skill is applied, return part with the covered and open aspects and one question for next time. Use part=null only for complete application. Describe the learner's particular decision in summary. Mark original only for their own new reasoning. A previously explained definition alone does not supply their case mapping. Mark assisted if Tutor provided it. One strongest link per target. No credit for names alone, echoes, conflicts or incidental references. [] is normal. Do not diagnose earlier goals.",
    asksForSuppliedAnswer(question, input.history) &&
      "The prompt may already contain the answer. Count only new reasoning or decisions supplied by the learner. Omit a repeated fact even if it is correct.",
  ].filter(Boolean).join("\n");
  const response: { findings: Finding[]; distinction?: z.output<typeof relatedProposal>["distinction"];
    applications?: z.output<typeof connectionProposal>["applications"] } =
    await structured(ai, userID, assessor, "tutor_live_assessment", instructions, {
    objective: objective.title, dimension: objective.dimension, criteria, history, question,
    ...(previousParts.length ? { previousParts } : {}),
    ...(input.recovery?.kind === "prefix" && { trailingWords: input.recovery.remainder }),
    ...(input.openingExplanation ? { openingExplanation: input.openingExplanation } : {}),
    ...(compare ? { earlier } : {}),
    ...(targets.length ? { applicationTargets: applications } : {}),
    board: input.board.kind === "prompt" ? null : assessmentBoard(work), boardOnly, witnesses,
    ...(input.graphInk && { graphInk: input.graphInk }),
    ...(illustration && { supportingVisual: assessmentBoard(illustration) }),
    ...(input.caseKind === "transfer" ? { assignedCase: input.board.instructions } : {}),
    ...(correction ? { correction: { witnesses: revised,
      interveningTutor: correction.interveningTutor.slice(-6).map(text => text.slice(-1200).toWellFormed()) } } : {}),
  }, correction ? correctedProposal : targets.length ? connectionProposal : compare ? relatedProposal : proposal, signal, true, 1);
  signal.throwIfAborted();
  const { findings, distinction } = response;
  const connections: NonNullable<LiveAssessment["applications"]> = [];
  for (const [index, goal] of targets.entries()) {
    const matches = response.applications?.filter(a => a.target === index);
    const f = matches?.[0];
    if (!f || matches?.length !== 1 || !Number.isInteger(f.criterion) || !Number.isInteger(f.source) ||
        !applications[index]?.criteria[f.criterion]?.sources[f.source]?.quote.trim() ||
        !f.witnesses.length || f.witnesses.length > 3 || new Set(f.witnesses).size !== f.witnesses.length ||
        f.witnesses.some(i => !Number.isInteger(i) || !spoken[i]?.eligible)) continue;
    if (distinction && earlier[distinction.earlier]?.topic === goal.topic) continue;
    const criterion = goal.objective.criteria[f.criterion]!;
    const evidence = f.witnesses.toSorted((a, b) => a - b).map(i => witnesses[i]!.text).join(" · ");
    const summary = brief(f.summary, 180);
    // A named skill by itself, or reading back the solution, cannot
    // demonstrate an application in a new setting.
    const content = normalize(evidence).replaceAll(normalize(goal.topic), "").trim();
    if (!summary || !content || input.objective.criteria.some(c => c.id === criterion.id) ||
        (content.split(/\s+/u).length < 3 && !/[=<>+×÷]|[\p{Script=Han}\p{Script=Hiragana}]{3}/u.test(content)) ||
        cued(evidence, input) || normalize(summary) === normalize(evidence)) continue;
    if (f.part && f.part.covered === f.part.open) continue;
    const original = f.original && !f.assisted && originalApplication(evidence, setup, criterion.meaning);
    const assisted = f.assisted || (!original && goal.helped.includes(criterion.id));
    const next = f.part ? brief(f.part.next, 180) : "";
    const note: TutorRecognition = { kind: "understood", criterionIDs: [criterion.id],
      summary, evidence, nextStep: oneQuestion(next) ? next : "", alternative: "" };
    connections.push({ goal, note: f.part ? note : localizedRecognition(note, goal.objective, language), assisted,
      ...(f.part && { part: { criterionID: criterion.id, covered: f.part.covered, open: f.part.open,
        next: note.nextStep, assisted, summary, evidence: [evidence] } }) });
  }

  // Validate each finding separately. A poor reference in one part must not
  // erase a supported answer to another part or trigger a new generation.
  const recognized: string[] = [], assisted: string[] = [];
  const summaries = new Set<string>(), evidence = new Map<number, string>(), corrections = new Map<number, string>();
  const previous = new Map<number, string>();
  const parts: PartialEvidence[] = [], dependencies: Dependency[] = [], originalApplications: string[] = [];
  const conflicts: string[] = [];
  const thinkingByCriterion: Record<string, Thinking> = {};
  let probeCriterionID: string | null = null, revisit: TutorRecognition | null = null, nextStep = "";
  let attention: string | null = null;
  // A note has one case label. Any mixed or incidental evidence keeps it
  // as ordinary practice rather than inflating transfer for every skill.
  let applied = !input.recovery && input.caseKind === "transfer";
  for (const c of criteria) {
    const matches = findings.filter(f => f.criterion === c.index);
    const f = matches[0];
    if (incomplete && (f?.outcome !== "probe" || f.probe?.conflict)) continue;
    if (matches.length !== 1 || !f || !Number.isInteger(f.source) || !c.sources[f.source]?.quote.trim() ||
        !f.witnesses.length || f.witnesses.length > 3 + prior.length) continue;
    if (new Set(f.witnesses).size !== f.witnesses.length ||
        f.witnesses.some(i => !Number.isInteger(i) || !allWitnesses[i]?.eligible)) continue;
    const now = f.witnesses.filter(i => i < witnesses.length);
    if (!now.length || now.length > 3) continue;
    const cited = [...new Set(f.witnesses.flatMap(i => origins.get(i) ?? []))];
    const paired = cited.length > 0;
    const words = now.map(i => witnesses[i]!.text);
    const id = objective.criteria[c.index]!.id;
    const usesBoard = now.some(i => i >= spoken.length);
    if (usesBoard && (c.construction === "none" || f.outcome === "persistent" ||
        f.outcome === "shown" && c.construction === "part" && !now.some(i => i < spoken.length))) continue;
    if (paired && (cited.some(p => p.criterionID !== id) || f.outcome !== "shown" ||
        words.every(w => cited.some(p => p.evidence.some(old => normalize(w) === normalize(old)))))) continue;
    const caseSkill = /\b(?:examples?|illustrat\w*|apply|applies|application|interpret\w*|predict\w*|compare|relate|use|beispiel\w*|ejemplo\w*|exemple\w*|esempio|exemplo\w*)\b/iu.test(c.meaning) ||
      ["application", "analysis", "evaluation"].includes(objective.dimension);
    const original = !correction && !boardOnly && !paired && !c.directHelp && !f.assisted &&
      f.contribution === "originalApplication" && caseSkill &&
      originalApplication(words.join(" "), setup, c.meaning);
    const supplied = (input.directHelp ?? input.assistedCriterionIDs).includes(id) && !original &&
      !(paired && cited.every(p => p.possibleEcho));
    let helped = supplied || c.directHelp || f.assisted || cited.some(p => p.assisted) ||
      (!boardOnly && words.some(w => cued(w, input)));
    if (correction) {
      const revision = f.revision;
      if (!revision || f.outcome !== "shown" || f.difficulty) continue;
      if (revision.replaces === null) {
        if (revision.witnesses.length) continue;
      } else {
        if (!f.witnesses.includes(revision.replaces) || !revision.witnesses.length || revision.witnesses.length > 3 ||
            new Set(revision.witnesses).size !== revision.witnesses.length ||
            revision.witnesses.some(i => !Number.isInteger(i) || !revised[i]?.eligible)) continue;
        const parts = revision.witnesses.map(i => revised[i]!.text);
        helped ||= revision.interveningHelp || correction.assistedCriterionIDs.includes(id) ||
          parts.some(w => cued(w, input) || suppliedInCorrection(w, correction.interveningTutor));
      }
    }
    if (f.outcome !== "persistent" && f.difficulty) continue;
    if (f.outcome === "probe") {
      if (input.recovery && f.probe?.conflict) continue;
      if (f.probe && (!c.previouslyProbed || input.sharedConstruction) && (!boardOnly || usesBoard && !f.probe.conflict)) {
        const { covered, open, conflict } = f.probe;
        if (conflict) attention ??= "If unresolved, check the " + open + " with one neutral contrast.";
        if (covered && covered !== open && !conflict && !correction && !input.work.strokes.length) {
          const next = brief(f.next, 240);
          const summary = brief(f.summary, 180);
          parts.push({ criterionID: id, covered, open, assisted: helped, evidence: words,
            summary: words.some(w => normalize(w) === normalize(summary)) ? "" : summary,
            next: next && oneQuestion(next) && !words.some(w => next.includes(w)) ? next : "" });
        }
        // A missing component can guide teaching without seeding a future
        // diagnosis. Only a clear contrary claim can open that path.
        if (conflict && !input.recovery && !usesBoard && assertedClaim(answer) && assertedClaim(words.join(" "))) {
          // A contrary assertion can qualify earlier credit even when
          // assistance makes it ineligible for a diagnostic follow-up.
          conflicts.push(id);
          if (!helped) probeCriterionID = id;
        }
      }
      continue;
    }
    if (f.probe) continue;
    const summary = brief(f.summary, 180);
    if (!summary && !language) continue;
    const next = brief(f.next, 240);
    if (f.outcome === "shown") {
      recognized.push(id);
      if (!boardOnly && !correction && f.thinking) thinkingByCriterion[id] = f.thinking;
      if (original && !helped) originalApplications.push(id);
      for (const part of cited) dependencies.push({ version: part.version, criterionID: id });
      applied &&= !paired && c.transferTarget && f.appliedToCase;
      if (helped) assisted.push(id);
      for (const i of f.witnesses) (i < witnesses.length ? evidence : previous).set(i, allWitnesses[i]!.text);
      for (const i of f.revision?.witnesses ?? []) corrections.set(i, revised[i]!.text);
      if (summary) summaries.add(summary);
      nextStep ||= next;
      continue;
    }
    const d = f.difficulty;
    if (!d || !c.previouslyProbed || input.recovery || boardOnly || helped || !assertedClaim(answer) ||
        !assertedClaim(words.join(" ")) || !neutralFollowUp(input) ||
        (d.kind === "transfer" && !c.transferTarget)) continue;
    const alternative = brief(d.alternative, 240), check = brief(d.check, 180);
    if (!alternative || alternative === summary || !oneQuestion(check)) continue;
    revisit = { kind: "revisit", criterionIDs: [id], evidence: words.join(" · "), summary,
      nextStep: next || check, alternative, hypothesis: { kind: d.kind, check } };
  }
  // Return fixed factual context. Model text, learner quotes and possible
  // diagnoses never become Live instructions or audible interruptions.
  const recognition: TutorRecognition | null = recognized.length
    ? { kind: "understood", criterionIDs: recognized,
      ...(corrections.size ? { earlierQuote: quote(evidence), evidence: quote(corrections) } : { evidence: quote(evidence) }),
      ...(previous.size ? { earlierQuote: quote(previous) } : {}),
      summary: [...summaries].join(" "), nextStep, alternative: "" }
    : revisit;
  if (distinction && Number.isInteger(distinction.earlier) && Number.isInteger(distinction.witness)) {
    const idea = earlier?.[distinction.earlier], witness = spoken[distinction.witness];
    if (idea && witness?.eligible && !input.previouslyProbed &&
        (worthDistinguishing(witness.text) || (idea.topic.length >= 3 && normalize(witness.text).includes(normalize(idea.topic))))) {
      const difference = distinction.kind === "equivalence" ? "whether the terms really mean the same thing"
        : distinction.kind === "scope" ? "when the claim holds" : "which way the relationship runs";
      const contrast = "If still unresolved, check " + difference + " with one neutral contrast. Do not imply an error.";
      attention ??= contrast;
    }
  }
  if (recognition?.kind === "revisit") attention ??= "The same obstacle recurred. Brief help may be useful.";
  if (input.recovery?.kind === "prefix" || input.recovery?.kind === "transition") attention = null;
  return { recognition: recognition && localizedRecognition(recognition, objective, language),
    demonstratedTransfer: recognized.length > 0 && applied,
    ...(connections.length && { applications: connections }),
    ...(dependencies.length && { dependencies }),
    ...(conflicts.length && { conflictCriterionIDs: conflicts }),
    ...(parts.length && { parts }),
    ...(attention && { attention }),
    ...(originalApplications.length && { originalApplications }),
    ...(Object.keys(thinkingByCriterion).length && { thinkingByCriterion }),
    assistedCriterionIDs: assisted, probeCriterionID };
}
