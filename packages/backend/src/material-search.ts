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

// Spaces around signs in transcribed equations are inconsistent. Keep the
// actual signs (including direction) and the spaces between words.
const math = (text: string) => text.replace(/−/gu, "-").replace(/′/gu, "'")
  .replace(/\s*([=<>+*^±≠≤≥∫-])\s*/gu, "$1");

// Locate the hit in the original spelling, never by slicing at an offset
// from a possibly longer or shorter normalized string.
function passageMatch(parts: MaterialPart[], needle: string, terms: Set<string>) {
  let best: { part: MaterialPart; text: string; start: number; term: string; score: number } | undefined;
  for (const part of previewLines(parts)) {
    const text = previewText(displayCells(part)?.join(" · ") ?? part.correction ?? part.text).replace(/\s+/gu, " ").trim();
    const normalized = normalizeName(text);
    const at = normalized.indexOf(needle);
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
  const normalized = normalizeName(query);
  if (!normalized) return summaries;
  const page = /^(?:page|p\.?)\s+(\d+)(?:\s+|$)/u.exec(normalized);
  const needle = normalized.slice(page?.[0].length ?? 0);
  const items = page ? summaries.filter(m => m.pages?.includes(Number(page[1]))) : summaries;
  if (!needle) return items;

  const words = tokens(needle);
  const terms = new Set(words.filter(t => !filler.has(t)));
  // Don't turn an equation, sign, range or long pasted paragraph into
  // a bag of words. The exact match still works for every input.
  const formula = /[=<>+*^±≠≤≥−∫]|(?:^|\s)-|\d-\d/u.test(needle) ? math(needle) : null;
  const broaden = terms.size > 0 && words.length <= 24 && !formula &&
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
      if (text.includes(needle) || formula && math(text).includes(formula)) {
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
    if (exact || weights.size === terms.size) complete = true;
    for (const token of weights.keys()) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    hits.push({ item, weights, exact });
  }
  const ranked: { item: MaterialSummary; group: number; score: number }[] = [];
  for (const { item, weights, exact } of hits) {
    if (exact) {
      ranked.push({ item, group: 2, score: exact });
      continue;
    }
    const partial = weights.size < terms.size;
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
    const match = passageMatch(parts(item.id), needle, broaden ? terms : new Set());
    return match ? { ...item, match } : item;
  });
}
