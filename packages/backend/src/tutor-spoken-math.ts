// Compare the *reading* of a prepared question, not algebraic equivalence.
// Never evaluate user text. Preserve offsets for verbatim history and never
// infer a missing sign, operand, parenthesis or unit from a plausible answer.
export type SpokenToken = { value: string; start: number };
const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function cardinal(n: number): string[] {
  if (n < 20) return [small[n]!];
  if (n < 100) return [tens[Math.floor(n / 10)]!, ...(n % 10 ? cardinal(n % 10) : [])];
  const scale = n < 1000 ? 100 : 1000;
  return [...cardinal(Math.floor(n / scale)), scale === 100 ? "hundred" : "thousand",
    ...(n % scale ? cardinal(n % scale) : [])];
}

const operators = new Map([
  ["−", "minus"], ["-", "minus"], ["+", "plus"], ["=", "equals"], ["×", "times"], ["*", "times"],
  ["÷", "over"], ["/", "over"], ["%", "percent"], ["≤", "less than or equal to"],
  ["≥", "greater than or equal to"], ["≠", "not equal to"], ["<", "less than"], [">", "greater than"],
  ["√", "square root of"], ["±", "plus or minus"], ["′", "prime"], ["'", "prime"],
  ["π", "pi"], ["∞", "infinity"], ["^", "to the power of"],
  ["²", "to the power of two"], ["squared", "to the power of two"],
  ["³", "to the power of three"], ["cubed", "to the power of three"],
]);
const aliases = new Map([["litres", "liters"], ["litre", "liter"], ["metres", "meters"], ["metre", "meter"]]);
const numberWord = new Set([...small, ...tens, "hundred", "thousand"]);
export const isNumberWord = (s: string) => numberWord.has(s);
const digitWord = (s: string) => isNumberWord(s) || /^\d/u.test(s);
export const isMathWord = (value: string) =>
  digitWord(value) || /^(?:minus|plus|equals|over|times|prime|power|percent|pi|infinity)$/u.test(value);
// Keep comma-separated coordinates distinct from decimal values. Anything
// outside the supported notation stays literal, including unknown symbols.
const numeric = /^(0|[1-9]\d{0,5})(?:[.](\d{1,12}))?$/u;
const pattern = /\\[()]|\p{L}[\p{L}\p{M}]*(?:['‘’]\p{L}+)*|\p{Nd}+(?:[.]\p{Nd}+)?|[.]\d+|–(?=[.]?\d)|[*/^%'’′()[\]{}-]|\p{S}|\p{No}/gu;
const signable = (s: string) => digitWord(s) || /^[.]\d|^[a-z]$/u.test(s) || s === "(";

export function spokenTokens(text: string): SpokenToken[] {
  const input = [...text.matchAll(pattern)].map(m => ({
    value: m[0].normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'"), start: m.index, raw: m[0],
  }));
  const tokens: SpokenToken[] = [];
  for (let i = 0; i < input.length; i++) {
    const { value, start, raw } = input[i]!;
    const next = input[i + 1]?.value ?? "";
    const previous = tokens.at(-1)?.value ?? "";
    const add = (...values: string[]) => { for (const word of values) tokens.push({ value: word, start }); };
    if (value === "\\(" || value === "\\)") continue;
    // Drop intra-word hyphenation only. A negative value, subtraction
    // and the ends of a numeric range must survive the comparison.
    if (raw === "-" && !(/^\p{Lu}{2,}$/u.test(input[i - 1]?.raw ?? "") && /^\p{Lu}{2,}$/u.test(input[i + 1]?.raw ?? "")) &&
        /\p{L}{2}$/u.test(text.slice(Math.max(start - 4, 0), start)) &&
        /^\p{L}{2}/u.test(text.slice(start + 1, start + 5))) continue;
    if (/^(?:the|an|a)$/u.test(value) && /^\s+(?!(?:and|or|versus|vs|is|was|equals|plus|minus|squared|cubed|times|over|divided|prime|to|at)\b)[\p{L}\p{N}]/iu.test(text.slice(start + raw.length)) &&
        !/^(?:point|line|variable|label|letter|option)$/u.test(previous)) continue;
    if (value === "and" && previous === "hundred" && digitWord(next)) continue;
    const number = numeric.exec(value.startsWith(".") ? "0" + value : value);
    // Keep "20, 1" and "twenty, one" distinct from a single 21.
    const last = input[i - 1];
    if (last && digitWord(last.value) && digitWord(value) &&
        /[,，]/u.test(text.slice(last.start + last.raw.length, start))) add(",");
    if (number) {
      add(...cardinal(Number(number[1])));
      if (number[2]) add("point", ...[...number[2]].map(n => small[Number(n)]!));
    } else if ((value === "negative" || value === "positive") && signable(next)) {
      add(value === "negative" ? "minus" : "plus");
    } else if (value === "to" && next === "the" && input[i + 2]?.value === "power" && input[i + 3]?.value === "of") {
      add("to", "the", "power", "of");
      i += 3;
    } else if (value === "–") {
      add("minus");
    } else if (value === "divided" && next === "by") {
      add("over");
      i++;
    } else if (value === "(" && (/^[fgh]$/u.test(previous) || previous === "prime")) {
      // Only a single variable or signed scalar is an unambiguous "of".
      // Preserve grouping for all longer arguments.
      const signed = next === "−" || next === "-" || next === "+" || next === "–";
      const end = i + (signed ? 2 : 1);
      const arg = input[end];
      if (!arg || input[end + 1]?.value !== ")" || (!/^[a-z]$/u.test(arg.value) && !numeric.test(arg.value))) {
        add("open", "parenthesis");
        continue;
      }
      add("of");
      if (signed) tokens.push({ value: next === "+" ? "plus" : "minus", start: input[i + 1]!.start });
      for (const token of spokenTokens(arg.value)) tokens.push({ ...token, start: arg.start });
      i = end + 1;
    } else if (value === "(" || value === ")") {
      add(value === "(" ? "open" : "close", "parenthesis");
    } else if (/^(?:open|close|opening|closing)$/u.test(value) && /^parenthes[ie]s$/u.test(next)) {
      add(value.startsWith("open") ? "open" : "close", "parenthesis");
      i++;
    } else if (/^(?:what|how|where|when|who)'s$/u.test(value)) {
      add(value.slice(0, -2), "is");
    } else {
      const op = operators.get(value);
      if (op) add(...op.split(" "));
      else add(value === "let's" ? "lets" : aliases.get(value) ?? value);
    }
  }
  return tokens;
}
