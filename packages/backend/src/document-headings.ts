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
// A staff appendix may begin on a plain line or on the first answer.
// Require an audience label or an instruction to award credit. Mentioning
// a teacher in an exercise isn't enough.
const staff = [
  /^(?:(?:for )?(?:teachers?|instructors?|graders?|examiners?) (?:use )?only|for (?:the )?(?:teachers?|instructors?)|(?:teacher|instructor|examiner)(?:['’]s|s['’]?)? (?:guide|notes|key|edition)|(?:marking|grading|scoring) (?:guide|scheme|rubric|key)|do not (?:distribute|show) to (?:pupils|students))/iu,
  /^(?:endast för lärare|till (?:läraren|dig som undervisar)|lärar(?:handledning|material|exemplar)|bedömningsanvisningar)/iu,
  /^(?:(?:nur )?für (?:die )?(?:lehrkräfte|lehrpersonen|lehrerinnen und lehrer)|lehrer(?:material|hinweise)|erwartungshorizont)/iu,
  /^(?:(?:solo )?para (?:el profesorado|(?:el |la |los |las )?(?:docentes?|profesor(?:es|a|as)?))|pauta de corrección|guía (?:del docente|de evaluación))/iu,
  /^(?:(?:corrigé |annexe )?réservée? (?:aux? (?:enseignants?|professeurs?)|à la correction)|(?:fiche|guide) (?:du professeur|de l['’]enseignant)|barème de (?:correction|notation))/iu,
];
const score = /^(?:(?:award|give|allow|deduct)\s+(?:up to\s+)?(?:\d+|an?|one|two|three|half a)\s+(?:marks?|points?)\s+(?:for|if|when)\b|do not (?:award|give) credit (?:for|if)\b)/iu;

export function teacherSection(text: string) {
  if (score.test(text)) return true;
  const label = text.slice(0, 200).replace(/\s+/gu, " ").trim()
    .replace(/^(?:(?:appendix|appendice|annexe|anexo|anhang|bilaga) [\p{L}\p{N}]+ ?[:.—–-] ?|(?:instrucciones|orientaciones|notas|material) )/iu, "");
  return staff.some(pattern => {
    const header = pattern.exec(label)?.[0];
    return header && /^(?:$|\s*[:.,;()•/—–-])/u.test(label.slice(header.length));
  });
}

export function protectedSection(text: string) {
  if (personal.test(text)) return "work";
  // Here "answer" is an instruction and "key" modifies "questions".
  if (/^answer key questions? (?:about|on|using|based on)\s/iu.test(text)) return;
  const heading = text.replace(/^(?:(?:chapter|unit|section|part|kapitel|capítulo|chapitre)\s+)?\d+(?:\.\d+)*\s*[.:–—-]\s*/iu, "");
  const prefix = answerPrefix.exec(heading)?.[0];
  if (!prefix) return;
  const tail = heading.slice(prefix.length);
  const suffix = tail.replace(/^[\s:：()–—-]+/u, "");
  if (!suffix || !/^key$/iu.test(prefix) && context.test(suffix)) return "solution";
}
