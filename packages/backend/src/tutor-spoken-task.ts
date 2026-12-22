export const speechAside = /^(?:mm+[- ]?h+m+|m+h+m+|uh[- ]?huh|h+m+|yes|no|okay|ok|right|correct|exactly|sure|fair|fair enough|good|great|thanks|go on|keep going|take your time|ja|genau|richtig|gut|weiter|und|and|but|so|then|well|that|the|next in this topic)[,.!…?？؟ ]*$/iu;
const control = /^(?:ready(?: to| for)?|shall we|should we|do you want|would you (?:like|prefer)|can you hear me|does (?:this|that|it) make sense|is (?:that|this) clear|are you (?:ready|with me)|sollen wir|möchtest du|alles klar)\b/iu;
const taskStart = /^(?:(?:now|so|please|then|and|okay|ok|also|nun|jetzt|bitte)[, ]+)*(?:what|when|where|why|which|who|how|whose|could you|can you|would you|do you think|compare|choose|classify|calculate|describe|explain|predict|identify|justify|defend|evaluate|interpret|solve|derive|find|give me|tell me|show me|draw|move|select|connect|sketch|label|mark|wie|was|wer|warum|wo|welche[rsn]?|wieso|nenn[e]?|erkläre?|beschreibe|vergleiche|zeichne|berechne|begründe)\b/iu;
const cutoff = /(?:\b(?:the|a|an|to|of|from|with|for|between|and|or|but|that|this|your|can|would|could|und|oder|aber|zwischen)|[,;:…—–]|\.{2,})$/iu;
const feedback = /^(?:what (?:you|we|i) (?:said|described|explained|mean|meant|saw|found|did)|what (?:matters|happened) (?:is|was)|how you (?:got|found|explained|described)|when (?:you|we) (?:look|say|said|see))\b/iu;

/** Categorize the last audible clause, keeping a scenario and its question
 * together in the saved prompt. A hint can supply help without becoming
 * the task. Punctuation alone is not reliable in a live transcript. */
export function isSpokenTask(text: string) {
  const phrase = text.trim().split(/(?<=[.!?。！？؟])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u)
    .findLast(part => !speechAside.test(part.trim()))?.trim() ?? "";
  if (!/[\p{L}\p{N}]/u.test(phrase) || control.test(phrase)) return false;
  if (/[?？؟][”"’»)]*$/u.test(phrase)) return true;
  return taskStart.test(phrase) && !feedback.test(phrase) && !cutoff.test(phrase) && phrase.split(/\s+/u).length > 1;
}
