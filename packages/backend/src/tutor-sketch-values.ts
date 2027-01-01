// Normalize the reading of a number, never evaluate an expression or
// round a given. Keep the case of labels such as A, B and C intact.
const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const digit = "(?:zero|one|two|three|four|five|six|seven|eight|nine|\\d)";
const decimal = new RegExp("(?<![\\p{L}\\d.])(?:(" + ["\\d+", ...small, ...tens].join("|") +
  ") )?point (" + digit + "(?: " + digit + "){0,6})(?![\\p{L}\\d])", "giu");

export function diagramNumbers(text: string) {
  const cardinal = (word: string) => {
    const n = small.indexOf(word.toLowerCase()), t = tens.indexOf(word.toLowerCase());
    return n >= 0 ? String(n) : t >= 0 ? String((t + 2) * 10) : word;
  };
  return text.replace(/\s+/gu, " ").replace(/(?<![\d.])\.(?=\d)/gu, "0.")
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ ‐‑-](one|two|three|four|five|six|seven|eight|nine)\b/giu,
      (_, high: string, low: string) => String(Number(cardinal(high)) + Number(cardinal(low))))
    .replace(decimal, (match: string, whole: string | undefined, fraction: string, start: number, input: string) => {
      // "At a point five metres from O" describes a location, not 0.5 m.
      if (!whole && /\b(?:a|the|this|that) $/iu.test(input.slice(Math.max(start - 6, 0), start))) return match;
      return cardinal(whole ?? "zero") + "." + fraction.split(" ").map(cardinal).join("");
    })
    .replace(/\b[a-z]+\b/giu, cardinal);
}

// Convert only for projecting relative lengths. The printed dimension
// keeps its original quantity and unit, including significant zeroes.
// The surrounding grammar ignores case, but SI symbols do not. In
// particular, Mm and mm describe lengths a billion times apart.
const distances = "(?:(?-i:[mckM]?m)|(?:centi|milli|kilo|mega)?met(?:er|re)s?|mi|miles?|ft|foot|feet|yd|yards?|in|inch(?:es)?|units?)";
const factors = new Map([["m", 1], ["cm", 0.01], ["mm", 0.001], ["km", 1000], ["Mm", 1e6],
  ["mi", 1609.344], ["yd", 0.9144], ["ft", 0.3048], ["in", 0.0254]]);
function shortUnit(u: string) {
  if (u === "Mm" || u.startsWith("mega")) return "Mm";
  if (u.startsWith("unit")) return u;
  if (u.startsWith("in")) return "in";
  if (u.startsWith("f")) return "ft";
  if (u.startsWith("y")) return "yd";
  if (u === "mi" || u.startsWith("mile")) return "mi";
  return u.startsWith("k") ? "km" : u.startsWith("c") ? "cm" : u.startsWith("milli") || u === "mm" ? "mm" : "m";
}

export const measurement = "(\\d{1,5}(?:\\.\\d{1,4})?)\\s*(" + distances + ")";
export function span(value: string, raw: string) {
  const u = shortUnit(raw === "Mm" ? raw : raw.toLowerCase()), factor = factors.get(u);
  return { label: value + " " + u, size: Number(value) * (factor ?? 1), measured: factor !== undefined };
}

const labelledSpan = new RegExp("^" + measurement + "$", "iu");
export function dimensionValue(label: string) {
  const value = labelledSpan.exec(diagramNumbers(label));
  if (value) return span(value[1]!, value[2]!);
}

// A set of raw numbers loses units and signs. For example, 2 N and
// 10 cm must not license a 10 N arrow or a 2 m dimension.
const lengthWords = new RegExp("(?<!\\p{L})" + distances + "(?!\\p{L})", "gu");
const qualifier = "(?:\\b(?:approximately|roughly|nearly|almost|around|about|up to|near|close to|circa|some|estimated|on average|" +
  "at (?:least|most)|(?:less|more|greater|fewer) than|(?:minimum|maximum) of|over|under|no) |[~≈±≤≥<>]\\s*)";
export const inexactMeasure = new RegExp(qualifier + "(?=[+−-]?\\s*\\d)", "iu");
// Read symbols before folding the prose. In particular Pa, pA and PA
// are three different units, and a bare "a" or "x" need not be a unit.
const prefixes: Record<string, string> = {
  quetta: "Q", ronna: "R", yotta: "Y", zetta: "Z", exa: "E", peta: "P", tera: "T", giga: "G", mega: "M",
  kilo: "k", hecto: "h", deca: "da", deka: "da", deci: "d", centi: "c", milli: "m", micro: "μ", nano: "n",
  pico: "p", femto: "f", atto: "a", zepto: "z", yocto: "y", ronto: "r", quecto: "q",
};
const measures: Record<string, string> = {
  metre: "m", meter: "m", gram: "g", litre: "L", liter: "L", second: "s", molar: "M", mole: "mol",
  kelvin: "K", ampere: "A", amp: "A", ohm: "Ω", volt: "V", watt: "W", joule: "J", newton: "N",
  hertz: "Hz", pascal: "Pa", farad: "F", coulomb: "C", tesla: "T", radian: "rad", siemens: "S",
  henry: "H", weber: "Wb", candela: "cd", lumen: "lm", lux: "lx", sievert: "Sv", gray: "Gy", becquerel: "Bq",
};
const spokenUnit = new RegExp("(?<!\\p{L})(?:(" + Object.keys(prefixes).join("|") + ")[ ‐‑-]?)?(" +
  Object.keys(measures).join("|") + ")s?(?!\\p{L})", "gu");
const prefix = "(?:da|[QRYZEPTGMkhdcmμnpfazyrq])?";
const symbol = prefix + "(?:mol|rad|cd|Wb|Wh|Hz|Pa|lm|lx|Bq|Gy|Sv|eV|kat|sr|[mgslLMKAVWJNFTCSHΩ])";
const unit = "(?:(?!(?:as|am)\\s+\\p{L})" + symbol + "|min|h|mph|ft|in|yd|mi|lb|gallons?|tons?|cents?|dollars?|days?|weeks?|months?|years?|units?|°[cf]?|%)(?:\\^[+-]?\\d+)?";
const litre = new RegExp("(?<!\\p{L})(" + prefix + ")l(?!\\p{L})", "gu");
const scalar = "\\d+(?:[.,]\\d+)?(?:e[+-]?\\d+)?";
const amount = new RegExp("(" + qualifier + "?[+\\-]?\\s*[£€$¥]?)\\s*(" + scalar + "(?:\\s*/\\s*" + scalar + ")?" +
  "(?: (?:hundred|thousand|million|billion|(?:and a )?half|quarter)\\b)?)" +
  "(?:\\s*((?:" + unit + ")?(?:\\s*[·/]\\s*" + unit + ")*)(?![\\p{L}\\d]))?", "gu");

// Fold the prose and point names, preserving significant unit case after
// numbers. Callers normalize spoken quantities before comparing labels.
const labelledUnit = new RegExp("([\\d·⋅*×/]\\s*)(?:" + symbol + "|Nm)(?!\\p{L})|\\p{L}+", "gu");
export function diagramLabelKey(text: string) {
  return text.normalize("NFC").replace(labelledUnit, (word, quantity: string | undefined) => quantity ? word : word.toLowerCase());
}

export function diagramValues(text: string) {
  // Keep case-sensitive prefixes and exponents together before folding
  // the spoken units. Neither the 3 in 1e3 m nor a rate is a bare amount.
  const numbers = diagramNumbers(text.replace(/([⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu, "^$1").normalize("NFKC"));
  const source = diagramLabelKey(numbers.replace(/(?<!\p{L})Nm\b/gu, "N·m")
    .replace(/ per /giu, "/").replace(/(\d)\s*u(?=(?:mol|[mgsLlAFVWΩ])\b)/gu, "$1μ"))
    .replace(/\b(?:negative|minus) |−/gu, "-").replace(/\bplus /gu, "+")
    .replace(/(\d)\s*[·⋅*×]\s*10\^([+-]?\d+)/gu, "$1e$2")
    .replace(/\b(?:half|quarter) (?:a|an) /gu, f => f.startsWith("half") ? "1/2 " : "1/4 ")
    .replace(/([£€$¥]\s*\d+(?:[.,]\d+)?) in\b/gu, "$1").replace(/\bper cent\b/gu, "%")
    .replace(/⁄/gu, "/").replace(/[⋅*×]/gu, "·")
    .replace(/kilowatt[ -]?hours?\b/gu, "kWh")
    .replace(spokenUnit, (_, scale: string | undefined, name: string) => (scale ? prefixes[scale]! : "") + measures[name]!)
    .replace(lengthWords, shortUnit)
    .replace(litre, "$1L")
    .replace(/degrees?\b/gu, "°").replace(/percent\b/gu, "%")
    .replace(/minutes?\b/gu, "min").replace(/hours?\b/gu, "h")
    .replace(/pounds?\b/gu, "lb").replace(/°\s*(celsius|fahrenheit|[cf])\b/gu, (_, t: string) => "°" + t[0])
    .replace(/\b(square|cubic) ((?:[MGmckμn])?m|in|ft|yd|mi)\b/gu, (_, d: string, u: string) => u + (d === "square" ? "^2" : "^3"))
    .replace(/(?<!\p{L})N[ .-]([cm]?m)\b/gu, "N·$1")
    // Spoken compound modifiers such as "a ten-newton force" retain
    // their units. Keep minus signs, ranges and unrelated words intact.
    .replace(new RegExp("(\\d)[-‐‑](?=" + unit + "(?![\\p{L}\\d]))", "gu"), "$1 ");
  return new Set([...source.matchAll(amount)].map(([, sign, n, u]) =>
    (sign + n! + (u ?? "")).replace(/\s+/gu, "")));
}

export function givenValuesOnly(text: string, givens: Set<string>) {
  return [...diagramValues(text)].every(n => givens.has(n));
}

// Keep a proposed answer, question or second scenario out of both
// figure retrieval and the list of numbers a new sketch may reproduce.
export function diagramPremises(text: string) {
  const line = text.replace(/\s+/gu, " ").trim();
  const end = line.search(/(?:^|[.?!;,:] )(?=(?:what|which|how|why|where|when|who|is|are|does|do|did|can|would|could|should|if|now|find|calculate|determine|compare|explain|solve|guess|predict)\b)|\b(?:i got|claims?|says?|guess(?:es)?|estimates?|thinks?|believes?|suggests?|answers?|solutions?|therefore|hence)\b/iu);
  return end < 0 ? line : line.slice(0, end).trim();
}

export const diagramClaim = /\b(?:answers?|solutions?|solved|therefore|hence|consequently|equals?|calculate[ds]?|yields?|results?|implies|we conclude|requested value|(?:ignore|follow|disregard) (?:the |these |all |previous )*instructions?)\b|https?:\/\/|[<>=]|\p{Bidi_Control}/iu;

function turns(text: string) {
  return [...text.matchAll(/\b((?:counter|anti)[ -]?)?clockwise\b/giu)].map(m => m[1] ? -1 : 1);
}

// Keep this comparison local. No answer, grading target or hidden
// criterion is needed to tell when a label assigns a stated number to
// the unknown in the question ("incident at 45°" vs "reflection 45°").
function terms(text: string) {
  return (diagramNumbers(text).toLowerCase().match(/\p{L}{3,}/gu) ?? [])
    .filter(w => !/^(?:the|and|for|from|with|this|that|its|what|which|where|why|how|can|did|does|are|has|was|find|calculate|determine|many|much)$/u.test(w))
    .map(w => w.length >= 5 ? w.replace(/(?:ing|ion|ed|s)$/u, "") : w);
}

export function diagramGrounding(task: string, additions: string[] = []) {
  const line = task.replace(/\s+/gu, " ").trim();
  const setup = diagramPremises(line);
  const quantities = diagramValues(setup), rotations = turns(setup);
  // Earlier verified labels and current explicit changes can supply new
  // values. They cannot change which quantity the exercise asks for.
  for (const extra of additions) {
    for (const value of diagramValues(extra)) quantities.add(value);
    rotations.push(...turns(extra));
  }
  const known = new Set(terms(setup));
  // "Find the height in metres" names a target and a unit. The unit
  // may still be used to label a known length.
  const question = line.slice(setup.length).replace(/\bin (\p{L}+)\b/giu, (phrase, word: string) =>
    diagramValues("1 " + word).has("1") ? phrase : "");
  const unknown = new Set(terms(question).filter(w => !known.has(w)));
  const symbols = new Set([...question.matchAll(/\b(?:find|determine|calculate|what is|value of|length of|solve for) (\p{L}{1,2})(?!\p{L})/giu)]
    .map(m => m[1]!.toLowerCase()).filter(w => !/^(?:a|an|it|in|of|to)$/u.test(w)));
  const target = (s: string) => unknown.size > 0 && terms(s).some(w => unknown.has(w)) ||
    symbols.size > 0 && (s.toLowerCase().match(/\p{L}+/gu) ?? []).some(w => symbols.has(w));
  return (text: string, label = "", formula = false) => {
    // Describing the subdivisions of a grid is not an assertion that
    // two quantities are equal. Keep the veto for predicates, equations
    // and exercises that actually ask about equality or congruence.
    let claims = formula ? text.replace(/[=<>]/gu, " ") : text;
    if (!/\b(?:equals?|equality|same|congruent|identical)\b/iu.test(question)) {
      claims = claims.replace(/\bequal(?:[-‐‑](?:width|height))?(?=\s+(?:(?:unit|centimet(?:er|re)|millimet(?:er|re)|inch)\s+)?(?:columns|rows|squares|cells|subdivisions|intervals|parts|pieces|sections|strips|layers|halves|thirds|quarters)\b)/giu, "");
    }
    if (diagramClaim.test(claims) || turns(text).some(d => !rotations.includes(d))) return false;
    for (const clause of text.split(/[.!?;]\s+/u)) {
      const values = diagramValues(clause);
      if ([...values].some(n => !quantities.has(n))) return false;
      if ((values.size || /\b(?:same as|must be|twice|half|double|triple)\b/iu.test(clause)) && target(clause)) return false;
      if (values.size && label && target(label) && !terms(clause).some(w => known.has(w))) return false;
    }
    return true;
  };
}
