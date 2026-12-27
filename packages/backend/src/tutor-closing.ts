import type { ReviewLanguage } from "./tutor-language.js";

// A sign-off is a communication cue, never evidence of understanding. Only
// the last complete, unquoted clause of a tutor turn can supply that cue.
const close = {
  en: "We'll stop here for today.",
  de: "Für heute machen wir hier Schluss.",
  fr: "On s'arrête là pour aujourd'hui.",
  es: "Por hoy terminamos aquí.",
  it: "Per oggi ci fermiamo qui.",
  pt: "Por hoje ficamos por aqui.",
} satisfies Record<ReviewLanguage, string>;

export function closingLine(language?: string | null) {
  return language && Object.hasOwn(close, language) ? close[language as ReviewLanguage] : close.en;
}

const invitation = {
  en: "Anything you'd like to clear up before we finish?",
  de: "Möchtest du noch etwas klären, bevor wir aufhören?",
  fr: "Tu veux qu’on éclaircisse quelque chose avant de terminer ?",
  es: "¿Hay algo que quieras aclarar antes de terminar?",
  it: "C’è qualcosa che vorresti chiarire prima di finire?",
  pt: "Há algo que você gostaria de esclarecer antes de terminarmos?",
} satisfies Record<ReviewLanguage, string>;

export function closingInvitation(language?: string | null) {
  return language && Object.hasOwn(invitation, language) ? invitation[language as ReviewLanguage] : invitation.en;
}

const normalize = (text: string) => text.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
  .replace(/\s+/gu, " ").trim().replace(/[.!。！]+$/u, "");
const signals = new Set(Object.values(close).map(normalize));

const words = (s: string) => normalize(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const invitations = Object.values(invitation).map(words);
const quotation = /[“”"«»]|(?<!\p{L})['‘’]|['‘’](?!\p{L})/u;

// A task hold requires stronger evidence than a general offer of help.
// Match the scripted question (possibly following a recap) and the
// separate, complete farewell in the same language.
export function exactClosingPair(question: string, farewell: string) {
  const last = question.trim().split(/(?<=[.!。！])\s+/u).at(-1) ?? "";
  return signedOff(farewell) && Object.entries(invitation).some(([language, line]) =>
    normalize(last) === normalize(line) && normalize(farewell) === normalize(closingLine(language)));
}

export function quotedInvitation(question: string) {
  return quotation.test(question.trim().split(/(?<=[.!。！])\s+/u).at(-1) ?? "");
}

// A caption may lack punctuation or join an invitation to the goodbye.
// A request for questions gives the learner the floor in either case.
export function invitesQuestions(text: string) {
  const spoken = " " + words(text) + " ";
  return invitations.some(line => spoken.includes(" " + line + " ")) ||
    / (?:any (?:last |other |more |final )?questions|anything (?:else )?(?:you(?: d| would)?(?: like| want) to )?(?:ask|clarify|go over|clear up)) before we (?:finish|stop|end|wrap up) /u.test(spoken) ||
    / (?:do you have |are there |have you got )any (?:last |other |more |final )?questions /u.test(spoken) ||
    /(?:^|[.!?]\s*)any (?:last |other |more |final )?questions(?:[?？؟.!]|\s*$)/iu.test(text.trim()) ||
    /^ any (?:last |other |more |final )?questions we (?:ll|will) stop here /u.test(spoken);
}

// Only relevant immediately after an invitation and a separate, verified
// goodbye. Unknown wording leaves the learner free to ask or tap Finish.
// A bare "yes", for example, can mean they still have a question.
export function declinedInvitation(text: string) {
  if (text.length > 200 || /[?？؟]/u.test(text) || quotation.test(text)) return false;
  // A compliment can accompany a decline. Require both in full, so praise
  // alone or a trailing "but..." still leaves the floor with the learner.
  if (/^(?:no|nah|nope)[,.!]?\s+(?:(?:good|great|nice) (?:job|work)|well done)(?:[,.!]?\s+(?:thanks|thank you))?[.!]?$/iu.test(text.trim())) return true;
  const answer = words(text).replace(/^(?:(?:well|uh|um|oh|ok|okay|right|all right|alright|actually) )+/u, "");
  const thanks = /(?:^| )(?:thanks(?: a lot)?|thank you(?: very much)?|danke|merci|gracias|grazie|obrigad[oa])$/u;
  // Strip courtesy first. In "yes, thanks" the affirmative is the
  // entire answer and may mean the learner still has a question.
  const rest = answer.replace(thanks, "").replace(/^(?:(?:yeah|yes) )+/u, "");
  if (!rest) return thanks.test(answer);
  if (/^(?:i have )?no (?:more |further |other )?questions$/u.test(rest)) return true;
  if (/^(?:we can|let s) (?:finish|stop|wrap up)(?: here| now)?$/u.test(rest)) return true;
  // Match a complete decline. A leading “no” or “thanks” can just as
  // easily introduce a last question, especially without punctuation.
  const final = rest.replace(/^(?:(?:no|nah|nope|thanks|thank you) )?(?:i think )?/u, "");
  if (/^that (?:(?:s|is|was) (?:about )?(?:it|all)|covers it)$/u.test(final)) return true;
  if (/^(?:(?:i (?:m|am)|we (?:re|are)) )?(?:all )?(?:good|fine|clear|set|done)$/u.test(final)) return true;
  return /^(?:no|nah|nope|not really|nothing(?: else)?|got it|great|(?:nein |non |não )?(?:nein|keine fragen|alles (?:gut|klar)|non|não))$/u.test(final);
}

function finalClause(text: string) {
  const last = text.trim().split(/(?<=[.!。！])\s+|\n+|[—–]\s*/u).at(-1) ?? "";
  if (/[?？؟“”"«»]/u.test(last)) return "";
  return normalize(last).replace(/^(?:(?:yes|okay|ok|right|so|and|well|great|all right|exactly|alright)[, ]+)+/u, "");
}

// Recognize the agreed sign-off. The lesson still has to authorize a
// close independently of these words and any assessment in progress.
export function signedOff(text: string) {
  return /[.!。！]$/u.test(text.trim()) && signals.has(finalClause(text));
}

export function hasSpokenClose(text: string) {
  const phrase = finalClause(text);
  if (signals.has(phrase)) return true;
  if (/^(?:our|this|the|today's) (?:lesson|session) (?:ends|finishes|concludes) (?:here|there)(?: for today)?$/u.test(phrase)) return true;
  return /^(?:(?:we(?:'ll| will| can)|let's) (?:stop|finish|wrap up|end|leave it) (?:here|there)(?: for (?:today|now|this session))?|(?:that|this) (?:wraps up|concludes|ends|completes) (?:this|our|the|today's) (?:short )?(?:session|lesson)(?: for today)?|(?:our|this|the|today's) (?:session|lesson) is (?:now )?(?:complete|finished|over)|(?:we're|we are) (?:all )?done for (?:today|this session)|that's (?:it|all) for (?:today|this (?:session|lesson)))$/u.test(phrase) ||
    /^(?:das war's für heute|damit ist (?:die|unsere) (?:stunde|lektion|sitzung) beendet|wir machen (?:hier |für heute )?schluss|on s'arrête (?:là|ici)|c'est tout pour aujourd'hui|(?:lo dejamos|terminamos) aquí por hoy|eso es todo por hoy|ci fermiamo qui per oggi|è tutto per oggi|ficamos por aqui (?:por )?hoje|é tudo por hoje)$/u.test(phrase);
}
