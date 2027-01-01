import { DomainError } from "./core.js";
import { diagramValues } from "./tutor-sketch-values.js";

function invalid(message: string): never {
  throw new DomainError("INVALID_TUTOR_BOARD", message);
}

// Use the same unit names and case-sensitive prefixes as the grounding
// checks. Keep unknown nouns distinct, including the denominator of a rate.
function unitKey(unit: string) {
  return unit.replace(/\s+per\s+/giu, "/").split(/([/·])/u).map(part => {
    const raw = part.trim().replace(/^(celsius|fahrenheit)$/iu, "°$1");
    const [reading] = diagramValues("1 " + raw);
    const key = reading?.slice(1) || raw;
    return key.replace(/^([a-z]{2,}[a-rt-z])s$/u, "$1");
  }).join("");
}

function explicitUnit(label: string) {
  const named = /(?:\(|\[|\bin\s+)([^()[\]]+?)[)\]]?$/iu.exec(label)?.[1];
  const suffix = /(?:^|\s)(°\s*[cf]|celsius|fahrenheit|%)$/iu.exec(label)?.[1];
  const unit = (named ?? suffix ?? label).trim();
  if (!named && !suffix && /\s/u.test(unit)) return;
  if (!diagramValues("1 " + unit).has("1") || /^(celsius|fahrenheit)$/iu.test(unit)) return unitKey(unit);
}

// Project numeric coordinates only. The original strings remain on paper
// and are checked against the exercise after the layout is expanded.
export function axis(texts: string[], label?: string): number[] {
  let unit: string | undefined;
  const values = texts.map(text => {
    const match = /^([+−-]?\d+(?:[.,]\d+)?)\s*([\p{L}°%µΩ/²³· ]*)$/u.exec(text);
    if (!match) invalid("Use a decimal reading and its original unit on each numeric axis.");
    const number = match[1]!;
    if (/^[+−-]?[1-9]\d{0,2},\d{3}$/u.test(number)) {
      invalid("Use unambiguous readings. A comma could denote thousands or a decimal place.");
    }
    const key = unitKey(match[2]!);
    unit ??= key;
    if (key !== unit) invalid("Keep a consistent unit on each axis.");
    const value = Number(number.replace("−", "-").replace(",", "."));
    if (Math.abs(value) > Number.MAX_SAFE_INTEGER) invalid("Use readings within the exact plotting range.");
    return value;
  });
  const titleUnit = label && explicitUnit(label);
  if (titleUnit && unit && titleUnit !== unit) invalid("Keep the axis label consistent with the unit of its readings.");
  return values;
}
