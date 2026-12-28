// Check explicit algebra in prepared material, never a learner's answer.
// Coefficients are exact, with a common denominator for each polynomial.
type Polynomial = [constant: bigint, linear: bigint, quadratic: bigint, denominator: bigint];

function add([a, b, c, d]: Polynomial, [e, f, g, h]: Polynomial, sign: bigint): Polynomial {
  return [a * h + sign * d * e, b * h + sign * d * f, c * h + sign * d * g, d * h];
}

function multiply([a, b, c, d]: Polynomial, [e, f, g, h]: Polynomial): Polynomial | undefined {
  if (c && (f || g) || b && g) return; // Above degree two.
  return [a * e, a * f + b * e, a * g + b * f + c * e, d * h];
}

// Accept a complete equation in at most one variable with integer literals and
// simple fractions. Bound the work even for nested powers of constants.
function equation(text: string) {
  const variable = text.match(/[A-Za-z][₀-₉]*/u)?.[0] ?? "";
  if (/\d\s+\d|[A-Za-z]\s*[A-Za-z]/u.test(text)) return;
  const raw = text.replace(/−/gu, "-").replace(/×/gu, "*").replace(/\s/gu, "");
  const tokens = raw.match(/[A-Za-z][₀-₉]*|\d+|\^2|[-+=()*/²]/gu);
  if (!tokens || tokens.join("") !== raw || tokens.length > 80 ||
      tokens.filter(t => t === "²" || t === "^2").length > 2) return;
  let i = 0;
  const peek = () => tokens[i];
  const take = (s: string) => {
    if (peek() !== s) return false;
    i++;
    return true;
  };
  const integer = () => /^\d{1,6}$/u.test(peek() ?? "") ? BigInt(tokens[i++]!) : undefined;
  function factor(): Polynomial | undefined {
    let value: Polynomial | undefined;
    if (take("(")) {
      value = sum();
      if (!value || !take(")")) return;
    } else if (variable && take(variable)) {
      value = [0n, 1n, 0n, 1n];
    } else {
      const n = integer();
      if (n === undefined) return;
      value = [n, 0n, 0n, 1n];
    }
    return take("²") || take("^2") ? multiply(value, value) : value;
  }
  function term() {
    let value = factor();
    while (value && (take("*") || peek() === "(" || peek() === variable)) {
      const next = factor();
      if (!next) return;
      value = multiply(value, next);
    }
    // A division must end the term. Never choose a reading for e.g. 1/2x.
    if (value && take("/")) {
      const d = integer();
      if (!d) return;
      value[3] *= d;
    }
    return value;
  }
  function sum() {
    let value: Polynomial = [0n, 0n, 0n, 1n];
    do {
      const negative = take("-");
      if (!negative) take("+");
      const next = term();
      if (!next) return;
      value = add(value, next, negative ? -1n : 1n);
    } while (peek() === "+" || peek() === "-");
    return value;
  }
  const left = sum();
  if (!left || !take("=")) return;
  const right = sum();
  if (!right || i !== tokens.length) return;
  const [constant, linear, quadratic] = add(left, right, -1n);
  return { variable, constant, linear, quadratic };
}

// Only inspect solution steps. The question can deliberately present a
// mistaken claim. Approximate, unit-bearing or ambiguous calculations stay
// with the independent reviewer. Never repair an equation by guessing.
export function contradictoryWorkedSteps(steps: string[]) {
  return steps.some((step, i) => {
    const literal = equation(step.trim().replace(/\.$/u, ""));
    if (literal && !literal.variable && literal.constant !== 0n) return true;
    return contradictoryRewrite(step) ||
      i > 0 && contradictoryRewrite(steps[i - 1]!.replace(/[.;]$/u, "") + ". " + step);
  });
}

export function contradictoryRewrite(reasoning: string) {
  const steps = reasoning.split(/[.;]\s+/u);
  if (steps.length !== 2) return false;
  const rewrite = /^(?:expanding(?: and (?:rearranging|collecting like terms))?|rearranging|collecting like terms) (?:gives|yields) (.+?)\.?$/iu.exec(steps[1]!);
  if (!rewrite) return false;
  const a = equation(steps[0]!.replace(/^substitution (?:gives|yields) /iu, ""));
  const b = equation(rewrite[1]!);
  if (!a || !b || a.variable !== b.variable) return false;
  // Moving terms and clearing constant denominators preserve coefficient
  // ratios. A change of degree can involve a domain restriction or a choice
  // of root, so leave those cases to the independent review.
  if (!!a.quadratic !== !!b.quadratic) return false;
  const first = a.quadratic || a.linear, second = b.quadratic || b.linear;
  return !!first && !!second && (a.linear * second !== b.linear * first || a.constant * second !== b.constant * first);
}
