import type { LibraryEntity, MaterialDraft, MaterialPart } from "@knowledge/contracts";
import { hash } from "./core.js";

const prose = new Set(["reading", "reference", "example", "account"]);
const generic = new Set(`about after also answer answers before below between both carefully chapter compare consider could define describe
discuss during each example examples exercise exercises explain first following from have identify into just lesson more most must
notes objective objectives only other page part passage please practice question questions read review same section should show some study such summary term than that
their them then there these they this through under unit using what when where which while will with would your`.split(/\s+/u));
function terms(text: string) {
  return text.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}]+|[^\s-]/gu) ?? [];
}

// A feature is a source word, a pair of adjacent words, or a full-text
// fingerprint. Values count how many of the words occur in the title.
type Reading = { item: MaterialDraft; position: number; features: Map<string, number> };

// Titles can emphasize words present in the source, never introduce them.
// Avoid fragments of mixed exercises, answers and uncertain transcriptions.
function reading(item: MaterialDraft, position: number, inseparable: (part: MaterialPart) => boolean): Reading | undefined {
  if (!item.selected || item.issue || item.missingContext || !prose.has(item.role) || !item.parts?.length ||
      item.parts.some(p => !prose.has(p.role) || p.visibility !== "open" || p.context || p.addition || p.label ||
        p.correction || p.concern || p.reading?.uncertainty || p.segmentID.startsWith("original-") ||
        p.reading && !["heading", "body"].includes(p.reading.role) || inseparable(p))) return;
  const heading = new Set(terms(item.title));
  const features = new Map<string, number>();
  for (const part of item.parts) {
    let previous: string | undefined;
    for (const word of terms(part.text)) {
      if (word.length < 4 || word.length > 48 || generic.has(word)) {
        previous = undefined;
        continue;
      }
      features.set(word, Number(heading.has(word)));
      if (previous && previous !== word && previous.length + word.length >= 11)
        features.set(previous + " " + word, Number(heading.has(previous)) + Number(heading.has(word)));
      previous = word;
      if (features.size >= 96) break;
    }
    if (features.size >= 96) break;
  }
  if (features.size < 2) return;
  if (features.size >= 12) {
    const text = item.parts.map(p => p.text).join(" ").replace(/\s+/gu, " ").trim();
    if (text.length >= 96) features.set("#" + hash(text), 0);
  }
  return { item, position, features };
}

// Suggestions point backwards into this draft or into a saved edition. They
// are deliberately not "related" edges, which Tutor can follow automatically.
export function proposeNeighbors(items: MaterialDraft[], records: LibraryEntity[], inseparable: (part: MaterialPart) => boolean) {
  const sources = new Set(items.map(item => item.parts[0]?.sourceID));
  const saved = records.filter(r => r.kind === "material" && !r.isRetired);
  // Reimport restores prior boundaries and decisions *after* link proposal.
  if (saved.some(r => typeof r.fields.sourceID === "string" && sources.has(r.fields.sourceID))) return;
  const draft = items.map((item, i) => item.priorVersion || item.protectedFields?.includes("links") ? undefined :
    reading(item, i, inseparable)).filter(r => r !== undefined);
  if (!draft.length) return;

  // Only keep postings for the incoming vocabulary. Drop frequent terms
  // entirely, so repeated templates can't create all-pairs work or arbitrary
  // matches to the first items returned by the database.
  const index = new Map<string, Reading[] | null>();
  const limit = Math.min(24, Math.max(4, Math.ceil((draft.length + saved.length) / 12)));
  function add(row: Reading) {
    for (const word of row.features.keys()) {
      if (row.position >= 0 && !index.has(word)) index.set(word, []);
      const list = index.get(word);
      if (!list) continue;
      if (list.length === limit) index.set(word, null);
      else list.push(row);
    }
  }
  for (const row of draft) add(row);
  for (const record of saved) {
    const row = reading(record.fields as unknown as MaterialDraft, -1, inseparable);
    if (row && row.item.id === record.id) add(row);
  }
  for (const { item, features, position } of draft) {
    if (item.links.some(l => l.relation === "possibleMatch") || item.links.length >= 128) continue;
    const scores = new Map<Reading, { shared: number; headings: number; phrase: number; exact: boolean }>();
    for (const [word, term] of features) for (const row of index.get(word) ?? []) {
      if (row.position >= position || row.item.id === item.id) continue;
      const match = row.features.get(word)!;
      const score = scores.get(row) ?? { shared: 0, headings: 0, phrase: 0, exact: false };
      if (word.startsWith("#")) score.exact = true;
      else if (word.includes(" ")) score.phrase = Math.max(score.phrase, term, match);
      else {
        score.shared++;
        score.headings += term + match;
      }
      scores.set(row, score);
    }
    const candidates = [];
    for (const [row, score] of scores) {
      const { shared, headings, phrase, exact } = score;
      // A shared phrase emphasized by a heading, or several distinct
      // terms corroborating the overlap. No credit for repetition.
      const anchored = phrase === 2 || (phrase === 1 && shared >= 3 && headings >= 2);
      if (!exact && !anchored && !(shared >= 4 && headings >= 4)) continue;
      if (item.links.some(l => l.targetID === row.item.id) || row.item.links.some(l => l.targetID === item.id)) continue;
      candidates.push({ id: row.item.id, score: Number(exact) * 1000 + headings * 2 + shared + phrase });
    }
    candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    for (const candidate of candidates.slice(0, Math.min(2, 128 - item.links.length)))
      item.links.push({ relation: "possibleMatch", targetID: candidate.id, origin: "inferred" });
  }
}
