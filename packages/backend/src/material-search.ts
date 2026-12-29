import type { MaterialPart, MaterialSummary } from "@knowledge/contracts";
import { normalizeName } from "./core.js";
import { displayCells } from "./document-tables.js";
import { inseparable, previewLines, previewText } from "./material-reading.js";

// Keep literal phrases (including symbols and short identifiers) ahead of
// word matches. Common question words should not select an unrelated passage.
const filler = new Set((
  "a an the and or of at in for from by to with on about is are was were be do does did have had it its their this that which " +
  "these those what where when why how who my me we i you can will should would could show find vs " +
  "en ett den det vad vilken vilka hur ska jag vi de och att har ar av om med for till pa " +
  "el la los las un una de del en que es y con le les des du sur et est je une pour " +
  "der die das ein eine von und ist im in zu wie ich"
).split(" "));

// Keep subscripts, fractions and decimal literals together. Allow common
// apostrophe variants and singular/plural pairs only for substantial words.
function tokens(s: string) {
  const text = s.replace(/['’]s\b/gu, "").replace(/(?<=\p{L})['’](?=\p{L})/gu, "");
  const words = text.match(/\p{N}+(?:[.,/]\p{N}+)?|[\p{L}\p{M}][\p{L}\p{M}\p{N}]*(?:_[\p{L}\p{N}]+)?/gu) ?? [];
  return words.map(word => word.length > 4 && /[^su]s$/u.test(word) ? word.slice(0,-1) : word);
}

// NFKD followed by accent stripping turns ≠ into = and collapses powers
// and subscripts. Match notation against the original. Only spacing at
// operators and common typographic variants are interchangeable.
function notation(query: string) {
  const operator = /([\p{Sm}*^%/⁄⋅·′−-])/u;
  const symbols = /[\p{Sm}*^%/⁄⋅·′−⁰-₟²³¹]|\p{L}\(|(?:^|\s)-|\d-\d|(?:^|\s)\p{L}-\p{L}(?:$|\s)/u.test(query);
  if (!symbols && !/\p{N}/u.test(query)) return;
  const literal = (text: string) => text.normalize("NFC").split(operator).map(s => s.trim()).filter(Boolean)
    .map(t => t === "-" || t === "−" ? "[-−]" : t === "′" || t === "'" ? "['′]" :
      t === "≠" ? "(?:≠|=\u0338)" : t.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&")).join(" ?");
  const expression = (text: string) => {
    const left = /^\p{N}/u.test(text) ? "(?<![+−±/⁄-] ?)(?<!\\d[.,])" : "";
    return left + "(?<![\\p{L}\\p{M}\\p{N}_])" + literal(text) + "(?![\\p{L}\\p{M}\\p{N}_]| ?[/⁄^]|[.,]\\d)";
  };
  // Accept keyboard spellings for typeset symbols. Keep the written query
  // as an alternative and always highlight the actual source characters.
  const digits = (s: string, alphabet: string) => s.replace(/\d/g, d => alphabet[Number(d)]!);
  const sub = (s:string) => digits(s,"₀₁₂₃₄₅₆₇₈₉");
  const printed = query.replace(/<=/gu,"≤").replace(/>=/gu,"≥").replace(/!=/gu,"≠")
    .replace(/\^(\d+)/gu, (_,n:string) => digits(n,"⁰¹²³⁴⁵⁶⁷⁸⁹"))
    .replace(/_(\d+)/gu, (_,n:string) => sub(n))
    .replace(/(\d)\s+degrees?$/iu,"$1°");
  const forms = new Set([query,printed]);
  if (/^(?:[A-Z][a-z]?\d*)+[+-]?$/u.test(query)) {
    forms.add(sub(query).replace(/\+$/u,"⁺").replace(/-$/u,"⁻"));
  }
  if (/^\d+(?:[.,]\d+)? u\p{L}+$/u.test(query)) {
    forms.add(query.replace(" u"," µ")).add(query.replace(" u"," μ"));
  }
  // Also recognize e.g. “hz 0.64”. Preserve the case of explicit unit
  // prefixes. milli and mega must not select one another.
  const reverse = !symbols && /^(\p{L}+)\s+(\d+(?:[.,]\d+)?)$/u.exec(query);
  if (reverse) {
    const [,unit,number] = reverse;
    forms.add(number + " " + unit);
    if (/^\p{Ll}{2,}$/u.test(unit!)) forms.add(number + " " + unit![0]!.toUpperCase() + unit!.slice(1));
  }
  return new RegExp([...forms].map(expression).join("|"),"u");
}

// Locate the hit in the original spelling, never by slicing at an offset
// from a possibly longer or shorter normalized string.
function passageMatch(parts: MaterialPart[], needle: string, terms: Set<string>, formula?: RegExp) {
  let best: { part: MaterialPart; text: string; start: number; term: string; score: number } | undefined;
  for (const part of previewLines(parts)) {
    const text = previewText(displayCells(part)?.join(" · ") ?? part.correction ?? part.text).replace(/\s+/gu, " ").trim();
    const exact = formula?.exec(text);
    if (exact && exact[0].length <= 100) {
      best = { part, text, start: exact.index, term: exact[0], score: Infinity };
      break;
    }
    if (formula && !terms.size) continue;
    const normalized = normalizeName(text);
    const at = formula ? -1 : normalized.indexOf(needle);
    if (at >= 0 && needle.length <= 100) {
      const literal = text.slice(at, at + needle.length);
      if (normalizeName(literal) === needle) {
        best = { part, text, start: at, term: literal, score: Infinity };
        break;
      }
    }
    const found = new Set(tokens(normalized).filter(word => terms.has(word)));
    if (!found.size || found.size <= (best?.score ?? 0)) continue;
    for (const word of text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’_][\p{L}\p{M}\p{N}]+)*/gu)) {
      if (word[0].length > 100 || !tokens(normalizeName(word[0])).some(t => found.has(t))) continue;
      best = { part, text, start: word.index, term: word[0], score: found.size };
      break;
    }
  }
  if (!best) return;
  const { part, text, start, term } = best;
  let left = Math.max(0, Math.min(start - 48, text.length - 160));
  if (left && text[left - 1] !== " ") {
    const boundary = text.indexOf(" ", left);
    if (boundary >= left && boundary < start) left = boundary + 1;
  }
  let right = Math.min(left + 160, text.length);
  if (right < text.length) {
    const boundary = text.lastIndexOf(" ", right);
    if (boundary >= start + term.length && right - boundary <= 32) right = boundary;
  }
  const excerpt = (left ? "…" : "") + text.slice(left, right).toWellFormed().trim() + (right < text.length ? "…" : "");
  return { segmentID: part.segmentID, excerpt, term, ...(part.correction && { corrected: true as const }) };
}

export function searchMaterials(query: string, summaries: MaterialSummary[], parts: (id: string) => MaterialPart[],
  sourceName: (id: string) => string | undefined) {
  const original = query.trim().replace(/\s+/gu, " ");
  if (!original) return summaries;
  const page = /^(?:page|p\.?)\s+(\d+)(?:\s+|$)/iu.exec(original);
  const phrase = original.slice(page?.[0].length ?? 0);
  const needle = normalizeName(phrase);
  const items = page ? summaries.filter(m => m.pages?.includes(Number(page[1]))) : summaries;
  if (!needle) return items;

  const words = tokens(needle);
  const terms = new Set(words.filter(t => !filler.has(t)));
  // Only broaden a numerical query if there is ordinary language to find.
  // Keep equations and ranges literal even when surrounded by words.
  const formula = notation(phrase);
  const prose = words.length > 3 && /\p{L}{3}/u.test(phrase) &&
    !/[=<>+*^±≠≤≥−∫]|(?:^|\s)-|\d-\d/u.test(phrase);
  const broaden = terms.size > 0 && words.length <= 24 && (!formula || prose) &&
    (words.length >= 2 || needle === words[0]);
  const frequency = new Map<string, number>();
  const hits: { item: MaterialSummary; weights: Map<string, number>; exact: number }[] = [];
  let complete = false;
  for (const item of items) {
    let exact = 0;
    const weights = new Map<string, number>();
    function consider(field: string | null | undefined, weight: number) {
      if (!field) return;
      const text = normalizeName(field);
      if (formula ? formula.test(field.replace(/\s+/gu," ")) : text.includes(needle)) {
        exact = Math.max(exact, weight + Number(text === needle));
      }
      if (!broaden) return;
      for (const token of tokens(text)) {
        if (terms.has(token)) weights.set(token, Math.max(weights.get(token) ?? 0, weight));
      }
    }
    consider(item.title, 3);
    consider(item.author, 2);
    consider(item.collection, 1);
    for (const id of item.sourceIDs) consider(sourceName(id), 1);
    const local = parts(item.id).filter(p => p.visibility === "open" && !p.context);
    // Neither hits nor term statistics may depend on hidden cells, prior
    // versions of a corrected reading, or someone else's supporting material.
    if (!local.some(inseparable)) for (const part of local) {
      consider(part.correction ?? part.text, 2);
      if (!part.correction) for (const cell of part.reading?.cells ?? []) consider(cell, 2);
    }
    if (!exact && !weights.size) continue;
    if (exact || (!formula && weights.size === terms.size)) complete = true;
    for (const token of weights.keys()) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    hits.push({ item, weights, exact });
  }
  const ranked: { item: MaterialSummary; group: number; score: number }[] = [];
  for (const { item, weights, exact } of hits) {
    if (exact) {
      ranked.push({ item, group: 2, score: exact });
      continue;
    }
    const partial = !!formula || weights.size < terms.size;
    if (partial && weights.size < Math.max(2, Math.ceil(terms.size * 0.4))) {
      // One uncommon anchor can be enough in a short request, especially
      // within a page. An incidental occurrence in prose can't carry it.
      const [word] = weights.keys();
      if (complete || !word || terms.size > 3 || word.length < 4 || weights.get(word) !== 3 ||
          frequency.get(word)! > Math.max(1, items.length / 8)) continue;
    }
    let score = 0;
    for (const [word, weight] of weights) {
      const rarity = Math.log((items.length + 1) / (frequency.get(word)! + 1));
      score += (1 + rarity) * (1 + 0.25 * weight);
    }
    ranked.push({ item: partial ? { ...item, partialMatch: true } : item, group: partial ? 0 : 1, score });
  }
  return ranked.sort((a,b) => b.group - a.group || b.score - a.score).map(({ item }) => {
    if (!item.editable || !item.canDiscuss || needle.length < 2) return item;
    const match = passageMatch(parts(item.id), needle, broaden ? terms : new Set(), formula);
    return match ? { ...item, match } : item;
  });
}
