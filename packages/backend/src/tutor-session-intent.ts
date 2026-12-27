type SessionIntent = "status" | "finish" | "continue";

const words = (text: string) => text.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'")
  .replace(/[.,!?¿¡…。！？؟:;]+/gu, " ").replace(/\s+/gu, " ").trim();

const status = [
  /^(?:where are we(?: (?:now|in (?:the|this) (?:lesson|session|topic)))?|how much time (?:is left|do we have left)|what(?:'s| is) left in (?:this|the) (?:lesson|session|topic)|wo stehen wir(?: jetzt)?)$/u,
  /^(?:is|was) (?:that|this) (?:really |already )?(?:it|all|everything)(?: for (?:today|now|(?:this|the) (?:tutoring )?(?:lesson|session))| (?:already|then|here))?$/u,
  /^that(?:'s| is) (?:it|all) for (?:this|the) (?:lesson|session)$/u,
  /^are we (?:already |nearly |almost )?(?:done|finished|through)(?: for (?:today|now)| with (?:the|this|our) (?:session|lesson)| (?:already|yet|here)| or (?:what|should i (?:continue|keep going)|is there more))?$/u,
  /^is (?:it|(?:this|the|our) (?:tutoring )?(?:lesson|session)) (?:already |almost )?(?:over|done|complete|finished)(?: (?:already|yet))?$/u,
  /^(?:(?:is|was) (?:that|this) the (?:end|last question)|have we (?:finished|covered everything)|(?:how much|how many questions) (?:is left|are left|do we have left)|(?:are there|do (?:we|you) have) (?:any )?more questions)(?: for today| (?:in|of|for) (?:this|the) (?:lesson|session))?$/u,
  /^(?:does that mean|(?:i(?:'m| am) not sure|i can'?t tell|i don'?t know) (?:if|whether)) (?:we(?:'re| are) (?:done|finished)|(?:it(?:'s| is)|(?:this|the) (?:lesson|session) is) (?:over|finished)|that(?:'s| is) it)$/u,
  /^(?:war(?:'s| es) das|ist das alles|sind wir (?:jetzt |schon )?fertig|ist (?:die (?:stunde|sitzung)|das) (?:schon )?vorbei)(?: schon| für heute| für diese (?:stunde|sitzung)| mit der (?:stunde|sitzung))?$/u,
  /^(?:eso (?:es|era) todo|(?:ya )?hemos terminado|c'est (?:tout|fini)|(?:est-ce qu')?on a fini|è (?:tutto|finita)|abbiamo finito|é só isso|acabamos)(?: por hoy| pour aujourd'hui| per oggi| por hoje)?$/u,
];

const finish = [
  /^(?:end|finish|stop|close|wrap up) (?:(?:the|this|our) )?(?:(?:tutoring|tutor|study) )?(?:session|lesson)(?: for today)?$/u,
  /^(?:open|show|go to) (?:the )?session review$/u,
  /^(?:(?:stop|finish|end|wrap up) (?:here(?: for today| for now)?|for today|for now)|end it here|wrap (?:it|this) up|wrap up|finish up)$/u,
  /^(?:i(?:'m| am) done (?:for today|with (?:the|this) (?:session|lesson))|that(?:'s| is) (?:it|all|enough) for today)$/u,
  /^(?:(?:lass uns|können wir|ich möchte) (?:hier aufhören|(?:die|diese) (?:stunde|sitzung) beenden)|(?:beende|schließe|schliesse) (?:die|diese) (?:stunde|sitzung|lektion))$/u,
  /^(?:(?:termina|terminemos) (?:la )?(?:sesión|clase)|(?:termine|terminons) (?:la )?(?:séance|leçon)|(?:termina|terminiamo) (?:la )?(?:sessione|lezione)|(?:encerre|vamos encerrar) (?:a )?(?:sessão|aula))$/u,
];

const keepGoing = [
  /^(?:continue|keep going|go on|continue (?:the|this|our) (?:session|lesson)|(?:do|try|continue with) (?:one more|another) (?:example|question|exercise))$/u,
  /^(?:don'?t (?:stop|finish|end the session)|not yet keep going|(?:lass uns|können wir) weitermachen|weiter geht's|mach weiter|sigamos|continuemos|on continue|continuons|continuiamo|andiamo avanti|vamos continuar)$/u,
];

// A request to finish the interrupted sentence isn't a request for a new
// exercise. Only the closing code can establish the actual stream change.
export function resumeRequest(text: string) {
  return text.length <= 140 && !/[?？؟\n]/u.test(text) &&
    /^(?:(?:sorry|please|bitte|entschuldigung) )*(?:(?:can|could) you )?(?:continue|go on|finish what you were saying|mach weiter|fahr fort|continúa|continuez|continua|prossiga)(?: (?:sorry|please|bitte|entschuldigung))*$/u.test(words(text));
}

// Match the entire learner turn. An example, conditional, quote, or answer
// containing a control phrase must never end the lesson. "Done" alone can
// offer board work, and "next" can refer to an exercise or a detour.
export function sessionIntent(text: string): SessionIntent | null {
  if (!text || text.length > 200) return null;
  // Permission is explicit only as a statement about the whole lesson.
  // Keep the question mark here, before normalizing spoken commands.
  if (text.length <= 160 && !/[\r\n\v\f\u0085\u2028\u2029]/u.test(text) &&
      /^(?:(?:okay|ok|thanks|thank you|please),? )*you can (?:close|end|finish) (?:the|this|our) (?:session|lesson)(?: now)?(?:,? (?:please|thanks|thank you))?[.!。！]?$/u
        .test(text.toLowerCase().replace(/\s+/gu, " ").trim())) return "finish";
  const phrase = words(text)
    .replace(/^(?:(?:well|so|wait|uh|um|oh|hey|right|okay|ok|alright|actually|please|thanks|thank you|also|bitte) )+/u, "")
    .replace(/(?: (?:please|thanks|thank you|then|bitte|danke|por favor|s'il te plaît|per favore))+$/u, "")
    .replace(/(?<!\bfor) now$/u, "");
  if (!phrase) return null;

  // Asking whether a session is complete never constitutes a request to
  // close it. Use the actual state of the lesson to answer these questions.
  if (status.some(pattern => pattern.test(phrase)) ||
      (/[?？؟]\s*$/u.test(text) && /^(?:that(?:'s| is) (?:all|it|enough) for today|we(?:'re| are) (?:done|finished))$/u.test(phrase))) return "status";
  const command = phrase.replace(/^(?:can we|could we|can you|could you|would you|let'?s|we can|i want to|i'd like to) (?:please |just )?/u, "");
  if (finish.some(pattern => pattern.test(command))) return "finish";
  if (resumeRequest(text) || keepGoing.some(pattern => pattern.test(command))) return "continue";
  return null;
}

// An imperative or question can itself be the requested product. Only
// admit that reading when the actual prompt asks the learner to design a
// task or check. The assessor must still verify what the proposal shows.
export function proposesTask(answer: string, question: string) {
  const prompt = words(question);
  const invitesDesign = /\b(?:what|how) (?:else )?(?:can|could|would|might|should|do) (?:you|we) (?:ask|instruct|have them|tell|invite|test|check|measure|find out|design|assess|verify|distinguish|decide)\b/u.test(prompt) ||
    /\bwhat (?:could|would|might|can) (?:help|let|allow) (?:you|us) (?:to )?(?:decide|distinguish|tell|check|find out|verify)\b/u.test(prompt) ||
    /\bwhat (?:question|task|test|experiment|activity|instruction|check|probe) (?:could|would|might|can|should)\b/u.test(prompt) ||
    /\b(?:design|invent|write|suggest|propose|devise|create|give me) (?:an? |one )?(?:new |different |simple )?(?:question|test|task|experiment|activity|instruction|check|probe)\b/u.test(prompt) ||
    /\b(?:was|wie) (?:könntest|würdest|solltest) du .{0,55}(?:fragen|testen|prüfen)\b/u.test(prompt);
  if (!invitesDesign) return false;
  const proposal = words(answer).replace(/^(?:(?:i'd|i would|i might|you could|we could|well|so|um|like|maybe|perhaps|ich würde) )+/u, "");
  if (sessionIntent(answer) || /\b(?:me|my|please|your question|you mean|you(?:'re| are) asking|are you asking|do you mean|i don't know|mir|bitte)\b/u.test(proposal) ||
      /^(?:(?:can|could|would) (?:you|we) (?:help|explain|repeat|clarify|show|give|continue|stop|start|say|go)|what (?:do i|should i|am i|are we))\b/u.test(proposal) ||
      /^(?:explain|rephrase|clarify|repeat) (?:it|this|that|(?:the|that|this) (?:question|task|problem|wording|request|instructions?))(?: again| first| better| more simply)?$/u.test(proposal)) return false;
  return /^(?:explain|describe|compare|ask|have|show|tell|give|rewrite|draw|predict|rephrase|what|when|where|why|which|how|who|would|could|can|does|do|erkläre?|beschreibe|vergleiche|frage?|was|wie|warum) \S+ \S+/u.test(proposal);
}
