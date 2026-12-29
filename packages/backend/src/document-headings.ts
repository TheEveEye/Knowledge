// Use the same vocabulary for inline labels, standalone headings and
// table headers. A section boundary is stronger than an empty line.
const keyWord = String.raw`answers?|answer key|solutions?|model (?:answer|response)s?|correct (?:answer|option)|key|facit|svar|lösning(?:ar)?|réponses?|corrigés?|respuestas?|soluciones|solución|lösung(?:en)?|rispost[ae]|soluzion[ei]|respostas?|gabarito|odpowied[źz]i?|rozwiązani[ae]|antwoord(?:en)?|ответы?|解答|答案|正解|정답`;
export const key = new RegExp(String.raw`^(?:\d+[.)]\s*)?(?:${keyWord})(?:\s*(?:\d+[.:)]?|[:=：–-])|\s*$)`, "iu");
export const keySection = new RegExp(String.raw`^(?:${keyWord}|hints?|clues?|rubric|mark(?:ing)? scheme)\s*[:：]?\s*$`, "iu");
export const taskSection = /^(?:tasks?|questions?|assignments?|exercises?|problems?|uppgifter|frågor|exercices?|ejercicios?|aufgaben?|pytania|zadania|esercizi|exercícios|вопросы|問題|问题|练习|練習)\s*[:：]?\s*$/iu;
export const inlineKey = new RegExp(String.raw`(?:^|\s|[[(])(?:${keyWord}|correct|student (?:answer|work)|my (?:answer|work)|hint)\s*[:=：]|[✓✔☑✅]|\b(?:correct|model answer)\s*[)\]]`, "iu");
