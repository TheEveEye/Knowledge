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

const normalize = (text: string) => text.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
  .replace(/\s+/gu, " ").trim().replace(/[.!。！]+$/u, "");
const signals = new Set(Object.values(close).map(normalize));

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
