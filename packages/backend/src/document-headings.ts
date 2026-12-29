// Use the same vocabulary for inline labels, standalone headings and
// table headers. A section boundary is stronger than an empty line.
const keyWord = String.raw`answers?|answer key|solutions?|model (?:answer|response)s?|correct (?:answer|option)|key|facit|svar|lösning(?:ar)?|réponses?|corrigés?|respuestas?|soluciones|solución|lösung(?:en)?|rispost[ae]|soluzion[ei]|respostas?|gabarito|odpowied[źz]i?|rozwiązani[ae]|antwoord(?:en)?|ответы?|解答|答案|正解|정답`;
export const key = new RegExp(String.raw`^(?:\d+[.)]\s*)?(?:${keyWord})(?:\s*(?:\d+[.:)]?|[:=：–-])|\s*$)`, "iu");
export const keySection = new RegExp(String.raw`^(?:${keyWord}|hints?|clues?|rubric|mark(?:ing)? scheme)\s*[:：]?\s*$`, "iu");
export const taskSection = /^(?:tasks?|questions?|assignments?|exercises?|problems?|uppgifter|frågor|exercices?|ejercicios?|aufgaben?|pytania|zadania|esercizi|exercícios|вопросы|問題|问题|练习|練習)\s*[:：]?\s*$/iu;
export const inlineKey = new RegExp(String.raw`(?:^|\s|[[(])(?:${keyWord}|correct|student (?:answer|work)|my (?:answer|work)|hint)\s*[:=：]|[✓✔☑✅]|\b(?:correct|model answer)\s*[)\]]`, "iu");

// A page may start with a running header rather than a bare “Answers”.
// Do not treat all uses of “key”, “work” or “solutions” as section breaks.
const personal = /^(?:(?:my|student(?:’s|'s)?|learner(?:’s|'s)?)\s+(?:answers?|work|responses?)|mitt svar|mina svar|mitt arbete|mis respuestas|mes réponses|meine antworten)(?:\s*\(?continued\)?)?\s*[:：]?$/iu;
const context = /^(?:to|for|from|of|continued|cont[.'’]?d?|chapter|section|unit|module|part|page|exercise[s]?|problem[s]?|question[s]?|kapitel|till|fortsättning|a (?:los )?ejercicios|ejercicios|capítulo|exercices|chapitre|aufgaben|fortsetzung)(?:$|[^\p{L}])/iu;
const answerPrefix = new RegExp(String.raw`^(?:answer keys?|${keyWord})(?![\p{L}\p{M}])`, "iu");
export function protectedSection(text: string) {
  if (personal.test(text)) return "work";
  const heading = text.replace(/^(?:(?:chapter|unit|section|part|kapitel|capítulo|chapitre)\s+)?\d+(?:\.\d+)*\s*[.:–—-]\s*/iu, "");
  const prefix = answerPrefix.exec(heading)?.[0];
  if (!prefix) return;
  const tail = heading.slice(prefix.length);
  const suffix = tail.replace(/^[\s:：()–—-]+/u, "");
  if (!suffix || !/^key$/iu.test(prefix) && context.test(suffix)) return "solution";
}
