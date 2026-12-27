export const speechAside = /^(?:mm+[- ]?h+m+|m+h+m+|uh[- ]?huh|h+m+|yes|no|okay|ok|right|correct|exactly|sure|fair|fair enough|good|great|thanks|go on|keep going|take your time|ja|genau|richtig|gut|weiter|und|and|but|so|then|well|that|the|next in this topic)[,.!…?？؟ ]*$/iu;
const control = /^(?:ready(?: to| for)?|(?:shall|should) we(?! (?:use|choose|apply|calculate|compare|select|prefer|compute)\b.+\b(?:or|instead of|rather than)\b)|do you want|would you (?:like|prefer)|can you hear me|does (?:this|that|it) make sense|is (?:that|this) clear|are you (?:ready|with me)|sollen wir|möchtest du|alles klar)\b/iu;
const taskStart = /^(?:(?:now|so|please|then|and|okay|ok|also|nun|jetzt|bitte)[, ]+)*(?:what|when|where|why|which|who|how|whose|could you|can you|would you|do you think|compare|choose|classify|calculate|describe|explain|predict|identify|justify|defend|evaluate|interpret|solve|derive|find|give me|tell me|show me|draw|move|select|connect|sketch|label|mark|wie|was|wer|warum|wo|welche[rsn]?|wieso|nenn[e]?|erkläre?|beschreibe|vergleiche|zeichne|berechne|begründe)\b/iu;
const cutoff = /(?:\b(?:the|a|an|to|of|from|with|for|between|and|or|but|that|this|your|can|would|could|und|oder|aber|zwischen)|[,;:…—–]|\.{2,})$/iu;
const feedback = /^(?:what (?:you|we|i) (?:said|described|explained|mean|meant|saw|found|did)|what (?:matters|happened) (?:is|was)|how you (?:got|found|explained|described)|when (?:you|we) (?:look|say|said|see))\b/iu;

// An invitation to explain is a real task only when the tutor gives
// a complete directive. An offer, deferred choice or switch is not.
export function invitesExplanation(text: string) {
  if (/["“”«»…]|\.{2,}/u.test(text)) return false;
  const request = /(?:^|[.!]\s+)if you(?: want| like| would like|['’]d like),\s+(?:please )?(?:explain|describe|compare|summari[sz]e|predict) ([^.!?]+)\.$/iu
    .exec(text.trim())?.[1]?.trim();
  return !!request && !cutoff.test(request) && !/\b(?:or|instead|skip|stop|finish|move on|another time|later|questions)\b/iu.test(request);
}

// An unmarked caption after overlap needs stronger evidence than an
// ordinary spoken task. Look for an independent direct question with an
// inverted auxiliary and a predicate. A fragment, quoted question, hint
// or declarative continuation must not become the new question.
export function directQuestionAfterOverlap(tail: string) {
  if (/[?？؟"“”«»…]|\.{2,}/u.test(tail)) return false;
  const sentences = tail.trim().split(/(?<=[.!。！])(?:\s+|(?=\p{Lu}\p{Ll}))|\n+/u);
  const last = sentences.pop()?.replace(/\.$/u, "").trim() ?? "";
  if (sentences.some(isSpokenTask) || !isSpokenTask(last) ||
      !/[\p{L}\p{N}]$/u.test(last) || /\b(?:if|when|since|because|so|in|at|before|after|about|as|by|than|unless|is|was|are|were|do|does|did|you|we|they|it|he|she|these|those|which|what|how|why)$/iu.test(last) ||
      /\b(?:remember|notice|hint|think about|the answer|for example|never mind|wait|stop)\b/iu.test(last)) return false;
  const clauses = last.split(/,?\s+(?:and|or)\s+(?=(?:what|which|how|why|when|where)\b)/iu);
  return clauses.every(clause =>
    /^(?:(?:what|which)(?:\s+(?!i |you |we |they |it |this |that )[\p{L}’'-]+){0,3}|how|why|when|where)\s+(?:would|will|could|can|should|do|does|did)\s+(?:that|this|it|you|we|they|he|she)\s+[\p{L}]/iu.test(clause));
}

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
