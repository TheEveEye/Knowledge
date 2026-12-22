// Compare the question the learner heard with the confirmed exercise.
// A setup may use the same variable at several inputs. Compare the
// requested clause on its own and abstain on ambiguous references.
const small = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");
const quantity = String.raw`(?:[+\-]?\d+(?:\.\d+)?)`;
const assignment = new RegExp(String.raw`\b([a-z]|input|time|position)\s*(?:=|equals?|is|of)\s*(${quantity})(?![\d.]|\s*[/^×])`, "gu");
const bound = new RegExp(String.raw`\b([a-z]|input|time|position)\s*(<=|>=|≤|≥|<|>|(?:is )?(?:at least|at most|greater than|less than|more than|no more than|no less than))\s*(${quantity})(?![\d.]|\s*[/^×])`, "gu");
const measure = new RegExp(String.raw`(?<![\d.])(${quantity})\s+(%|[a-z]{2,24})\b`, "gu");
const relation = /\b(at least|at most|more than|less than|fewer than|before|after|above|below|greater than|smaller than|no more than|no less than)\s+([+-]?\d+(?:\.\d+)?|[a-z]{3,30})\b/gu;
const normalize = (s: string) => s.toLowerCase().replace(/−/gu, "-")
  .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gu, w => String(small.indexOf(w)))
  .replace(/\b(?:negative|minus)\s+(?=\d)/gu, "-").replace(/(\d+) point (\d+)/gu, "$1.$2");
function targets(text: string) {
  const found = new Map<string, Set<string>>();
  function add(key: string, value: string) {
    const values = found.get(key) ?? new Set<string>();
    values.add(value);
    found.set(key, values);
  }
  const normalized = normalize(text);
  const clause = normalized.trim().replace(/[.?!]+$/u, "").split(/(?<!\d)[.!?]\s*|[.!?]\s+|\n+/u).at(-1) ?? "";
  for (const m of clause.matchAll(assignment)) add("target " + m[1], String(Number(m[2])));
  for (const m of clause.matchAll(bound)) {
    const op = m[2]!.replace(/^is /u, "");
    const relation = ["at least", "no less than", "≥", ">="].includes(op) ? "≥" :
      ["at most", "no more than", "≤", "<="].includes(op) ? "≤" :
      ["greater than", "more than", ">"].includes(op) ? ">" : "<";
    add("bound for " + m[1], relation + Number(m[3]));
  }
  for (const m of normalized.matchAll(measure)) {
    const unit = m[2]!;
    if (!/^(?:and|or|if|then|the|is|was|are|has|by|of|to|on|in|for|per|at|as|from|but|so|with|plus|minus|times|over|equals|more|less|point|can|that|does|do|will|gives|what|how|why|which|through|passes|we|you|it|there)$/u.test(unit)) {
      add("amount " + unit, String(Number(m[1])));
    }
  }
  for (const m of normalized.matchAll(relation)) {
    if (/^(?:the|its|this|that|our|your)$/u.test(m[2]!)) continue;
    const word = m[1]!;
    const axis = word === "before" || word === "after" ? "time " :
      word === "above" || word === "below" ? "position " : "bound ";
    const side = ["at least", "more than", "greater than", "no less than", "after", "above"].includes(word);
    add(axis + m[2], side ? "upper" : "lower");
  }
  return found;
}

export function compareExercise(expected: string, spoken: string) {
  if (expected === spoken || spoken.trim().endsWith(expected.trim())) return "same";
  if (!expected || !spoken || spoken.length > 2000) return "unknown";
  const actual = targets(spoken);
  let same = false;
  for (const [key, values] of targets(expected)) {
    const heard = actual.get(key);
    if (!heard || values.size !== 1 || heard.size !== 1) continue;
    if (!values.has(heard.values().next().value!)) return "conflict";
    same = true;
  }
  return same ? "same" : "unknown";
}
