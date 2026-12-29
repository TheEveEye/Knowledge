import type { LearningObjective } from "@knowledge/contracts";
import type { TutorHypothesis, TutorRecognition } from "./tutor-teaching.js";

// Short labels, names, formulae and borrowed technical terms carry little
// language information. Look for ordinary connecting words and review verbs
// instead. Only a known language name can enter model instructions.
const languages = {
  en: {
    name: "English", native: "english",
    words: "the this that these those your you they their we our and or of to is are it its for with from when which why " +
      "what how does do can could would should then than because but not was were have has describes describe described " +
      "explain explains explained identifies identify identified shows showed compares compare compared try next another " +
      "different answer example evidence might may give tell apply use name named states stated recognizes recognize " +
      "recognized links linked distinguishes distinguish distinguished correct correctly",
    shown: "Your answer demonstrated this skill.", partial: "Your answer covered part of this skill.",
    open: "Your answer leaves this point open.", next: "Try a different example and explain your reasoning.",
    alternative: "The wording of the question may have affected the answer.", check: "How would you explain this in a different example?",
  },
  de: {
    name: "German", native: "deutsch",
    words: "der die das ein eine einen einer den dem des im zu zur zum von für mit ist sind wird werden sich ich du deine " +
      "deiner hast wie welche was warum wenn und oder weil nicht noch auch aber bei könnte würde vielleicht beschreibt " +
      "beschreibe erklärt erkläre nennt erkennt ordnet unterscheidet vergleiche versuche antwort beispiel richtig korrekt " +
      "erkannt benannt genannt beschrieben prüfen vergleichen",
    shown: "Deine Antwort zeigt, dass du diesen Punkt verstanden hast.", partial: "Deine Antwort deckt einen Teil ab.",
    open: "Dieser Punkt bleibt noch offen.", next: "Versuche es mit einem neuen Beispiel und begründe deine Antwort.",
    alternative: "Vielleicht lag es an der Formulierung der Frage.", check: "Wie würdest du das an einem anderen Beispiel erklären?",
  },
  es: {
    name: "Spanish", native: "español",
    words: "el la los las un una unos unas de del y que qué cómo por porque para con su sus tu tus tú yo se al en es son " +
      "hay este esta estas estos si pero entre otro otra podría podrías explica explicar identifica identificar identificaste " +
      "reconoces reconoce reconocer distingue distinguir relaciona asocia menciona señala compara comparar prueba intenta " +
      "respuesta ejemplo indica correctamente",
    shown: "Tu respuesta demuestra esta habilidad.", partial: "Tu respuesta cubre una parte.",
    open: "Este punto aún está por aclarar.", next: "Prueba con otro ejemplo y justifica tu respuesta.",
    alternative: "La formulación de la pregunta podría haber influido en la respuesta.", check: "¿Cómo explicarías esto con otro ejemplo?",
  },
  fr: {
    name: "French", native: "français",
    words: "le la les des du une un au aux sur pour avec dans est sont tu vous je il elle on nous ils elles qui que quel quelle comment pourquoi ce cet cette ces et ou mais aussi autre pourrait décrit explique montre identifie reconnaît essaie réponse exemple",
    shown: "Ta réponse montre que tu as compris ce point.", partial: "Ta réponse couvre une partie de ce point.",
    open: "Ce point reste à clarifier.", next: "Essaie un autre exemple et justifie ta réponse.",
    alternative: "La formulation de la question a pu influencer ta réponse.", check: "Comment expliquerais-tu cela avec un autre exemple ?",
  },
  it: {
    name: "Italian", native: "italiano",
    words: "il lo gli la le una un del di della per con che come perché quale sono è se ma anche questo questa tuo tua hai nel altro potrebbe spiega descrive riconosce confronta prova risposta esempio",
    shown: "La tua risposta dimostra questa capacità.", partial: "La tua risposta copre una parte.",
    open: "Questo punto resta da chiarire.", next: "Prova con un altro esempio e giustifica la tua risposta.",
    alternative: "La formulazione della domanda potrebbe aver influito sulla risposta.", check: "Come lo spiegheresti con un altro esempio?",
  },
  pt: {
    name: "Portuguese", native: "português",
    words: "os as um uma da das dos do de que qual quais como porque por com para sua você são este esta mas também outro outra poderia explica descreve identifica reconhece compare tente resposta exemplo",
    shown: "Sua resposta demonstra esta habilidade.", partial: "Sua resposta cobre uma parte.",
    open: "Este ponto ainda precisa ser esclarecido.", next: "Tente outro exemplo e justifique sua resposta.",
    alternative: "A formulação da pergunta pode ter influenciado a resposta.", check: "Como você explicaria isso com outro exemplo?",
  },
} as const;
export type ReviewLanguage = keyof typeof languages;
const codes = Object.keys(languages) as ReviewLanguage[];
const markers = new Map<string, ReviewLanguage[]>();
for (const code of codes) {
  for (const word of new Set(languages[code].words.split(" "))) {
    markers.set(word, [...(markers.get(word) ?? []), code]);
  }
}

function detect(text: string, minimum = 2): ReviewLanguage | undefined {
  const words = new Set(text.slice(0, 3600).normalize("NFC").toLowerCase().match(/\p{L}+/gu));
  const score = new Map<ReviewLanguage, number>();
  for (const word of words) {
    const matches = markers.get(word);
    if (matches) for (const code of matches) score.set(code, (score.get(code) ?? 0) + 1 / matches.length);
  }
  const [best, second] = [...score].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= minimum && best[1] - (second?.[1] ?? 0) >= 0.75 ? best[0] : undefined;
}

function preference(value?: string) {
  const name = value?.trim().toLowerCase().split(/[-_]/u)[0];
  return codes.find(c => name === c || name === languages[c].name.toLowerCase() || name === languages[c].native);
}

// Only an actual learner request can change language. A lesson about
// English literature or Spanish vocabulary isn't a request to switch.
function requested(text: string) {
  const last = text.trim().split(/[.!?]\s+/u).at(-1)?.replace(/[.!?]+$/u, "") ?? "";
  if (!last.includes(" ")) return;
  const match = /^(?:(?:please|can you|can we|could we|could you|let['’]s|bitte)\s+)*(?:(?:speak|switch|continue|reply|answer|(?:do|explain)(?: this| it)?|teach me|weiter|antworte|responde)\s+)?(?:to |in |auf |en )?(\p{L}{4,})(?:,?\s+(?:please|bitte|por favor))?$/iu.exec(last);
  return preference(match?.[1]);
}

type LanguageContext = {
  objective: LearningObjective;
  history?: readonly { role: string; text: string; live?: { uncertain?: boolean; withdrawn?: boolean } }[] | undefined;
  question?: string | undefined;
  answer?: string | undefined;
  lessonLanguage?: string | undefined;
};

function otherScript(text: string) {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length >= 4 &&
    letters.filter(c => !/\p{Script_Extensions=Latin}/u.test(c)).length > letters.length / 2;
}

export function reviewLanguage({ objective, history = [], question = "", answer = "", lessonLanguage }: LanguageContext) {
  const explicit = preference(lessonLanguage) ?? requested(answer);
  if (explicit) return explicit;
  const recent = history.slice(-12).filter(m => !m.live?.withdrawn && !m.live?.uncertain).reverse();
  for (const line of recent) {
    const language = (line.role === "student" || line.role === "user") && requested(line.text);
    if (language) return language;
  }
  const prompt = question || recent.find(m => m.role === "tutor" || m.role === "assistant")?.text || "";
  const dialogue = [answer, prompt, ...recent.slice(0, 6).map(m => m.text)].join(" ");
  const spoken = detect(answer) ?? detect(prompt) ?? detect(dialogue);
  if (spoken || otherScript(dialogue)) return spoken;
  const course = [objective.title, objective.teachingIntent, ...objective.criteria.map(c => c.meaning)].join(" ");
  return detect(course, 1) ?? detect(dialogue, 1);
}

export function reviewLanguageInstruction(language: ReviewLanguage | undefined) {
  const target = language ? languages[language].name : "the language of the current conversation";
  return "Address the student directly in " + target + " about their specific decision. Keep evidence verbatim. " +
    "A borrowed term or short answer does not switch languages.";
}

// Older assessment notes were sometimes written for a teacher. Change
// the subject only where the verb agrees and no pronoun would be stranded.
export function learnerSummary(text: string) {
  if (/\b(?:their|they|them|themselves|his|her)\b/iu.test(text)) return text;
  return text.replace(/^The (?:learner|student) (?=(?:correctly |independently )?(?:identified|named|described|explained|distinguished|recognized|compared|linked|connected|applied|demonstrated|used|showed|gave|proposed|predicted|argued|said|supported|chose|stated)\b)/u, "You ")
    .replace(/^The (?:response|answer) (?=\p{L})/u, "Your answer ");
}

function consistent(text: string, language: ReviewLanguage, target: string) {
  if (!text?.trim() || otherScript(text)) return false;
  // A note can combine independent findings. Don't let a long first
  // sentence mask a language change in the second.
  return text.split(/(?<=[.!?])\s+/u).every(sentence => {
    const candidate = detect(sentence, 1);
    if (candidate) return candidate === language;
    // Keep an exact term from the approved criterion, even without
    // connective words. Unidentified prose gets a local fallback.
    const term = sentence.toLowerCase().replace(/[.!?]+$/u, "").trim();
    return !!term && target.toLowerCase().includes(term);
  });
}

export function practiceText(suggestion: string | undefined, target: string, context: string,
  language = detect(target, 1) ?? detect(context)) {
  if (language) {
    if (language === "en" && suggestion && /\b(?:the learner|the student)\b/iu.test(suggestion)) return languages.en.next;
    if (suggestion && consistent(suggestion, language, target)) return suggestion;
    if (suggestion === undefined && consistent(target, language, target)) return target;
    return languages[language].next;
  }
  if (!suggestion?.trim() || (otherScript(suggestion) && !otherScript(target) && !otherScript(context))) return target;
  return suggestion;
}

type Assessment = {
  criterionID: string; result: string; reason: string; evidence?: string; alternative: string;
  nextStep?: string; hypothesis?: TutorHypothesis;
};

// For a single demonstrated criterion, reuse a straightforward, approved
// description of the action. Never turn partial work into a complete claim.
function demonstratedAction(target: string) {
  const action = /^(identif(?:y|ies)|describes?|explains?|compares?|recognizes?|names?|states?|distinguish(?:es)?|links?) (.+?)\.?$/iu.exec(target);
  if (!action || target.length > 150 || /[.!?;:"“”<>@]|\b(?:and|or) [a-z]+s\b/iu.test(action[2]!)) return;
  const verb = action[1]!.toLowerCase().replace(/s$/u, "");
  const past = verb.startsWith("identif") ? "identified" : verb.replace(/e$/u, "") + "ed";
  return "You " + past + " " + action[2] + ".";
}

// Repair only display text. A language error must neither create nor
// invalidate evidence, alter attribution or advance a learner's progress.
export function localizedAssessment<T extends Assessment>(item: T, objective: LearningObjective,
  language = reviewLanguage({ objective, answer: item.evidence ?? "" })): T {
  // Guided sessions can include a note from a previous objective. Do not
  // infer a claim about the current objective for an unfamiliar criterion.
  const criterion = objective.criteria.find(c => c.id === item.criterionID);
  const target = criterion?.meaning ?? objective.title;
  const next = item.nextStep === undefined ? {} : {
    nextStep: practiceText(item.nextStep, target.length <= 240 ? target : objective.title, item.reason, language),
  };
  if (!language) return { ...item, ...next };
  const copy = languages[language];
  const shown = item.result === "met" || item.result === "understood";
  let reason = language === "en" ? learnerSummary(item.reason) : item.reason;
  if (!consistent(reason, language, target)) {
    const action = shown && criterion && language === "en" &&
      ((detect(target, 1) === "en" && demonstratedAction(target)) ||
       (objective.criteria.length === 1 && detect(objective.title, 1) === "en" &&
         demonstratedAction(objective.title.replace(/^(\w+ the) (?:stated|listed|reported) /iu, "$1 "))));
    reason = action || (shown ? copy.shown : item.result === "partial" ? copy.partial : copy.open);
  }
  // Keep missing or non-distinct explanations non-diagnostic. Localizing
  // a saved observation must never create a new difficulty on reread.
  let alternative = item.alternative;
  if (alternative?.trim() && !consistent(alternative, language, target)) {
    alternative = alternative.trim() === item.reason?.trim() ? reason : copy.alternative;
  }
  const hypothesis = item.hypothesis?.check?.trim() && !consistent(item.hypothesis.check, language, target)
    ? { hypothesis: { ...item.hypothesis, check: copy.check } } : {};
  return { ...item, reason, alternative, ...next, ...hypothesis };
}

export function localizedRecognition<T extends TutorRecognition>(note: T, objective: LearningObjective,
  language = reviewLanguage({ objective, answer: note.evidence })): T {
  const display = localizedAssessment({ ...note, criterionID: note.criterionIDs[0] ?? "", result: note.kind,
    reason: note.summary }, objective, language);
  return { ...note, summary: display.reason, nextStep: display.nextStep, alternative: display.alternative,
    ...(display.hypothesis ? { hypothesis: display.hypothesis } : {}) };
}
