import { z } from "zod";
import { DomainError, jsonArray, jsonObject, stringValue } from "./core.js";
import type { Transaction } from "./database.js";
import { objectiveText, sourceKey } from "./objectives-design.js";
import { objectiveMaterial, objectiveTopicConcepts } from "./objectives-worker.js";
import { boardOutput } from "./tutor-board.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { uses022Teaching } from "./tutor-version.js";

const qualifier = /(?:(?:all(?: of)?|the|these|those|different|main|other) ){0,4}(?:[\p{L}-]{2,36}'s )?/u;
const numbered = /(?:\d+|two|three|four|five|six) (?:(?!(?:and|or|to|of|for|my|our|your|more|other) )[\p{L}-]{2,36}(?:'s)? ){0,2}/u;
const family = /(?:stages|phases|types|kinds|terms|concepts|theories|categories|differences|ideas)\b/u;

// The phone routes explicit learner requests through the supporting-visual
// path. Never expand a tutor suggestion or a mention in an answer on its own.
export function requestsOverview(lesson: TutorLesson, message: TutorLesson["history"][number]) {
  if (message.role !== "student" || !message.live?.requestedVisual || message.live.withdrawn ||
      lesson.settings.mode !== "topic" || !uses022Teaching(lesson.settings.voiceVersion)) return false;
  const text = message.text.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'").replace(/[\s,]+/gu, " ").trim();
  if (text.length > 420 || /["“”«»]|\b(?:don't|do not|not|never mind|nevermind|actually no|forget it|cancel|interactive|editable|sortable|draggable)\b/u.test(text) ||
      /\b(?:(?:(?:just|only) )?out loud|(?:just |only )?(?:verbally|orally)|in words only|(?:no|without|not)(?: a| the| on| on the)? (?:table|visual|screen|display)|just say|(?:we|i)(?:'ve| have)? (?:already |just )?(?:done|covered|learned|discussed|missed|did wrong|got wrong)|(?:let me|i want to) try (?:it )?first|my (?:progress|performance|results|mistakes|scores|feedback|grades|abilities|options)|the feedback)\b/u.test(text)) return false;
  const start = /^(?:(?:ok|okay|well|so|yes|please|now|first|just|actually|hey|um|uh|wait) ){0,5}(?:(?:can|could|would|will) you )?(?:(?:please|just|also|like|maybe|um|uh) ){0,4}/u;
  const ask = /^(?:(?:give|show|make|write|display|put(?: up)?|bring up) (?:me |us )?|(?:compare|summari[sz]e) |(?:can|could) (?:i|we) (?:please |just )?(?:see|get|have) |i'd like (?:to see )?|i (?:need|want) )(?:like |just )?\b/u;
  const request = text.replace(start, "");
  // Match the explicit list/table forms in TutorSpeechRouting. A counted
  // set can include a short qualifier. Do not span another clause.
  const kinds = new RegExp("^" + qualifier.source + "(?:" + numbered.source + ")?" + family.source, "u");
  const examples = /^(?:(?:one |concrete |short |an? )?examples? (?:of|for) (?:each of )?)/u;
  const members = (s: string) => kinds.test(s) || examples.test(s) &&
    (kinds.test(s.replace(examples, "")) || /^each (?:stage|phase|type|kind|term|concept|theory|category|idea)\b/u.test(s.replace(examples, "")));
  if (!ask.test(request)) return /^list /u.test(request) && members(request.replace(/^list (?:out )?/u, ""));
  const item = request.replace(ask, "");
  if (kinds.test(item) && /^ (?:side by side )?in a (?:small |comparison )?table\b/u.test(item.replace(kinds, ""))) return true;
  const reference = item.replace(/^(?:(?:an?|the) (?:(?:quick|brief|small|short|simple|visual|little) )?)?/u, "");
  if (/^(?:overview|comparison table)\b/u.test(reference)) return true;
  const table = /^(?:list of |table (?:of |with |about |comparing |listing |that compares |(?:showing|that shows|where (?:i|we) can see) (?:what )?))/u;
  return table.test(reference) && members(reference.replace(table, ""));
}

type Note = { concept: string; passages: string[] };

// Read on demand, from the same active topic and the starting objective's
// sources only. A shared section heading often links several contrasts.
// Never send a reserved question, solution bank or historical learner work.
export async function overviewNotes(tx: Transaction, owner: { userId: string; subjectId: string }, lesson: TutorLesson) {
  const { objective, guide, settings } = lesson;
  if (settings.sourceIDs.length || !guide?.topicID || settings.scope === "required") return [];
  const members = await objectiveTopicConcepts(tx, owner.userId, owner.subjectId, guide.topicID);
  if (!members?.has(objective.conceptID) || members.size > 64) return [];
  const evidence = objective.criteria.flatMap(c => c.evidence);
  const sourceIDs = [...new Set(evidence.map(e => e.sourceID))];
  if (!sourceIDs.length) return [];
  const keys = new Set(evidence.map(e => sourceKey(e.sourceID, e.segmentID)));
  const { records, originals } = await objectiveMaterial(tx, owner, [...members], { sourceIDs });
  const candidates = records.flatMap(({ id, kind, fields }) => {
    if (kind !== "concept" || !members.has(id)) return [];
    const concept = stringValue(fields.name).trim();
    if (!concept || concept.length > 120) return [];
    let related = id === objective.conceptID;
    const passages = new Set<string>();
    for (const raw of jsonArray(fields.evidence)) {
      const e = jsonObject(raw);
      const key = sourceKey(stringValue(e.sourceID), stringValue(e.segmentID));
      const quote = objectiveText(stringValue(e.quote));
      if (!quote || quote.length > 420 || !originals.get(key)?.includes(quote)) continue;
      if (keys.has(key)) related = true;
      if (passages.size < 4) passages.add(quote);
    }
    return passages.size ? [{ concept, passages: [...passages], related }] : [];
  }).sort((a, b) => Number(b.related) - Number(a.related) || a.concept.localeCompare(b.concept));
  const notes: Note[] = [];
  let remaining = 6000;
  for (const { concept, passages } of candidates) {
    const bytes = Buffer.byteLength(JSON.stringify({ concept, passages }));
    if (bytes > remaining) continue;
    remaining -= bytes;
    notes.push({ concept, passages });
    if (notes.length === 16) break;
  }
  return notes;
}

// If a source explicitly enumerates a set, a plausible-looking subset
// still fails a request for all of it. Require a member only when one
// shared heading names the full set and agrees with any name or count.
export function overviewMembers(notes: Note[], request: string) {
  const text = request.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'").replace(/[\s,]+/gu, " ")
    .replace(/\beach (stage|phase|type|kind|term|concept|idea)\b/gu, "all $1s");
  const named = new RegExp("\\b(" + qualifier.source + ")(" + numbered.source + ")?(" + family.source + ")", "u").exec(text);
  if (!named || /\bother\b/u.test(named[1]!)) return;
  const owner = /([\p{L}-]+)'s /u.exec(named[0])?.[1];
  if (!owner && !named[2] && !/\ball\b/u.test(named[1]!)) return;
  const plural = named[3]!;
  const singular = plural.endsWith("ies") ? plural.slice(0, -3) + "y" : plural.slice(0, -1);
  const number = (word: string) => Number(word) || ["", "", "two", "three", "four", "five", "six"].indexOf(word);
  const count = new RegExp("\\b(two|three|four|five|six|[2-6]) " + plural + "\\b", "u");
  const groups = new Map<string, number[]>();
  notes.forEach(({ concept, passages }, index) => {
    if (!concept.toLowerCase().split(/[^\p{L}]+/u).includes(singular)) return;
    for (const passage of passages) {
      const heading = passage.toLowerCase();
      if (owner && !heading.split(/[^\p{L}-]+/u).includes(owner)) continue;
      if (count.test(heading)) groups.set(heading, [...(groups.get(heading) ?? []), index]);
    }
  });
  if (groups.size !== 1) return;
  const [heading, members] = [...groups][0]!;
  const size = number(count.exec(heading)![1]!);
  if (members.length === size && (!named[2] || number(named[2].split(" ")[0]!) === size)) return members;
}

export const overviewInstructions = [
  "Make a concise comparison reference in the conversation language. Use the requested set, in its natural order. Include every member when asked for all. When requiredNoteIndices is provided, cite each of those indices exactly once and no others. If the supplied notes cannot support it or the set will not fit, return table=null.",
  "Use three short localized headings for the member name, deciding difference and Example. For each row cite the zero-based note index supporting the distinction. Keep relevant qualifications such as approximate ages or ranges with the name or distinction, preserving units and uncertainty.",
  "Every row needs its own concrete example, even for a simple overview or list. Write two short complete sentences with punctuation. In situation, set up a specific case. In observation, show what someone does, says or observes that reveals this distinction. A label, definition, age or list of traits is insufficient. For instance, for evaporation use 'A wet towel hangs in the sun.' and 'The damp patch slowly shrinks.'",
  "Use fresh illustrations consistent with the notes. Change the circumstances and deciding details from the learner's current exercise. Never supply its answer. Avoid diagnosing people or claiming an example proves a general ability.",
  "Use the title for the set and the caption for a useful qualification. Write plain text for a narrow screen. No new task, grade, instructions, links or markup.",
  "Return helpedIndices for targets where this reference would supply a clue, using the given target indices.",
].join("\n");

const cell = (max: number) => z.string().trim().min(1).max(max)
  .refine(text => text.isWellFormed() && !/[\p{Cc}<>]|https?:\/\/|\\(?:input|include|href|def|require|newcommand)\b/iu.test(text));

const words = new Intl.Segmenter("und", { granularity: "word" });
const sentence = (max: number) => cell(max).refine(text =>
  /\p{Sentence_Terminal}[\p{Pe}\p{Pf}"']*$/u.test(text) && /\p{L}/u.test(text) && !/[?？؟]/u.test(text),
  "Write a short complete sentence describing the case or what happens in it.");

// Exclude bare lists and pairs of short labels, even if punctuated.
// Count words within a clause, including in languages without spaces.
function clauseLength(text: string) {
  return Math.max(...text.split(/[,;•、，；]/u).map(clause =>
    [...words.segment(clause)].filter(part => part.isWordLike).length));
}

const comparable = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").replace(/\p{Sentence_Terminal}+$/u, "");

export function overviewDraft(notes: Note[], members?: number[]) {
  return z.strictObject({
    table: z.strictObject({
      title: cell(60), caption: cell(120),
      columns: z.strictObject({ name: cell(28), distinction: cell(28),
        example: cell(28).describe("Translate 'Example' into the conversation language.") }),
      rows: z.array(z.strictObject({ note: z.number().int().min(0).max(notes.length - 1),
        name: cell(52), distinction: cell(88),
        example: z.strictObject({ situation: sentence(52), observation: sentence(62) }) })).min(2).max(6),
    }).nullable(),
    helpedIndices: z.array(z.number().int().min(0)).max(12),
  }).transform(({ table, helpedIndices }) => {
    if (!table) throw new DomainError("TUTOR_VISUAL_UNAVAILABLE", "The notes don’t support this overview.", 409);
    if (members && (table.rows.length !== members.length || !members.every(i => table.rows.some(row => row.note === i)))) {
      throw new DomainError("INVALID_TUTOR_BOARD", "Include exactly one row for each of the required note indices.");
    }
    // Keep the phone's three-column reference. Combine both required
    // sentences into one example within the existing 115-character limit.
    const rows = table.rows.map(({ name, distinction, example: { situation, observation } }) => {
      const setup = clauseLength(situation), outcome = clauseLength(observation);
      if (setup < 2 || outcome < 2 || setup + outcome < 5 ||
          new Set([name, distinction, situation, observation].map(comparable)).size !== 4) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Give a specific case and an observable result in full sentences. Avoid lists, labels and repeated definitions.");
      }
      return [name, distinction, situation + " " + observation];
    });
    for (const column of [0, 1, 2]) {
      if (new Set(rows.map(row => comparable(row[column]!))).size !== rows.length) {
        throw new DomainError("INVALID_TUTOR_BOARD", "Give each idea a distinct name, contrast and example.");
      }
    }
    const { name, distinction, example } = table.columns;
    const board = boardOutput(false, true, "table").parse({
      kind: "table", title: table.title, instructions: table.caption, columns: [name, distinction, example], rows,
    });
    return { board, helpedIndices };
  });
}
