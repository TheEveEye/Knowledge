import type { Evidence, LearningObjective, MaterialChoice, MaterialPart, MaterialScope, JSONObject } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import { readingText } from "./import-context.js";
import { type Addition, readingOptions } from "./lesson-consultation.js";
import type { Database, Transaction } from "./database.js";
import { focalFigure, publicReading, readingFocus } from "./lesson-reading.js";
import { materialCatalog } from "./material-catalog.js";
import { containsTask, inseparable, isPrompt } from "./material-reading.js";
import { type Exclusion, lessonVisual } from "./material-visual.js";
import { bytes, excerpt, imageReserve, readingBudget, readingLimit, type ReadingSelection } from "./lesson-excerpt.js";
import { evidenceKey as key } from "./material-evidence.js";
import { asJSON } from "./structured.js";

// Store only the references on the lesson. Re-resolve the exact edition
// from active source records before each use, including a voice reconnect.
export type SourcePin = { revisionID?: string; proof: string; items: MaterialScope["items"] };
export type LessonInput = { pin: SourcePin; evidence?: JSONObject; image?: Buffer; mayQuote: (ref: Evidence) => boolean };
const stale = () => new DomainError("TUTOR_STALE", "The source for this lesson changed. Reopen it from the subject.", 409);
const safe = (p: MaterialPart) => p.visibility === "open" && !p.addition && !isPrompt(p.role) &&
  !["notice","work","solution","rubric","hint","original"].includes(p.role) &&
  !["response","deleted","solution","blank"].includes(p.reading?.role ?? "") &&
  (p.reading?.role !== "annotation" || p.label === true) && !inseparable(p);

// During an initial choice between several goals (and on older sessions)
// the ordinary citation path still needs permission checks. No extra item
// or figure is attached until a specific objective has been selected.
export async function quotationAccess(db: Database, owner: string, subject: string, sourceIDs: string[]) {
  const permitted = new Set(sourceIDs);
  const check = await db.transaction(async tx => (await materialCatalog(tx,owner,subject,true)).mayQuote,
    { isolationLevel:"repeatable read",accessMode:"read only" });
  return { mayQuote:(ref: Evidence) => (!permitted.size || permitted.has(ref.sourceID)) && check(ref) };
}

type Witness = { sourceID:string; segmentID:string; id:string };
type Match = ReadingSelection & {
  exclusions?: Exclusion[];
  witnesses?: Witness[];
};

// For an invitation without a task yet, choose the most broadly supported
// passage in the already eligible item. Ties stay in original order.
function sharedWitness(witnesses: Witness[]) {
  const skills = new Map<string, Set<string>>();
  for (const w of witnesses) {
    const k = key(w.sourceID,w.segmentID);
    if (!skills.has(k)) skills.set(k,new Set());
    skills.get(k)!.add(w.id);
  }
  const count = (w: Witness) => skills.get(key(w.sourceID,w.segmentID))!.size;
  return witnesses.reduce<Witness | undefined>((best,w) => !best || count(w) > count(best) ? w : best, undefined);
}

async function readingIndex(tx: Transaction, owner: string, subject: string) {
  const catalog = await materialCatalog(tx,owner,subject,true);
  const byID = new Map(catalog.summaries.map(item => [item.id,item]));
  return { catalog, byID };
}

// A reviewed setup travels with the dependent reading on its own. As
// a companion the reading may only rely on the selected exercise's own
// mandatory lines. Keep them once, in the unabridged exercise.
function withinExercise(main: Match, other: Match) {
  const givens = other.item.item.links.filter(l => l.onlySegments);
  if (!givens.length) return true;
  const { item, parts } = main.item;
  if (!isPrompt(item.role) || givens.some(l => l.targetID !== item.id || l.origin !== "learner")) return false;
  const shared = new Set<string>();
  for (const id of givens.flatMap(l => l.segmentIDs ?? [])) {
    const line = parts.find(p => !p.context && !p.correction && p.segmentID === id);
    if (!line || !main.required?.has(key(line.sourceID,id)) ||
        !other.item.parts.some(p => p.context && p.sourceID === line.sourceID && p.segmentID === id && p.text === line.text))
      return false;
    shared.add(key(line.sourceID,id));
  }
  const focus = other.item.parts.find(p => !p.context && p.segmentID === other.segmentID);
  if (!shared.size || !focus) return false;
  other.item.parts = other.item.parts.filter(p => !p.context || !shared.has(key(p.sourceID,p.segmentID)));
  const required = new Set([...other.required ?? []].filter(id => !shared.has(id)));
  other.required = required.add(key(focus.sourceID,focus.segmentID));
  return true;
}

function readingMatches({ catalog, byID }: Awaited<ReturnType<typeof readingIndex>>, choice: MaterialChoice, additional?: Addition) {
  const select = (choice: MaterialChoice) => {
    const item = byID.get(choice.id);
    if (!item || item.version !== choice.version || !item.lesson ||
        choice.taskVersion != null && item.task?.version !== choice.taskVersion) return;
    const delivery = catalog.deliver({ items: [{ id: item.id, version: item.version }],
      sourceIDs: item.sourceIDs, intent: "tutor" })[0]!;
    const focus = readingFocus(delivery.parts, item.role, choice.segmentID);
    if (focus) return { item: delivery, segmentID: focus.segmentID, criterionIDs: [],
      exclusions: catalog.exclusions(item.id), required:catalog.requiredLines(item.id) };
  };
  const main = select(choice);
  if (!main) throw stale();
  const matches: Match[] = [main];
  const { item, parts } = main.item;
  const seen = new Set(parts.map(p => key(p.sourceID,p.segmentID)));
  // A shared tag, title, source or concept is not a request for another
  // document. Only follow a direct, reviewed edge, never a second hop.
  for (const relation of ["compares","related"] as const) {
    for (const link of item.links) {
      if (link.relation !== relation || matches.length >= 3) continue;
      const target = byID.get(link.targetID);
      if (!target || item.hasCorrectionSource || target.hasCorrectionSource ||
          link.origin === "inferred" && target.sourceIDs.some(id => id !== item.sourceIDs[0])) continue;
      const other = select(target);
      if (!other || other.item.parts.every(p => p.context || seen.has(key(p.sourceID,p.segmentID)))) continue;
      // Suggested exercises remain available for navigation. They are
      // not extra evidence for the selected exercise.
      if (link.origin === "inferred" && containsTask({ role:target.role, parts:other.item.parts })) continue;
      if (!withinExercise(main,other)) continue;
      for (const p of other.item.parts) seen.add(key(p.sourceID,p.segmentID));
      matches.push({ ...other, relation });
    }
  }
  if (additional) {
    const extra = byID.get(additional.id);
    const match = extra?.version === additional.version &&
      readingOptions(catalog,matches,packReadings(matches,true).remaining)?.(extra);
    if (!match) throw stale();
    matches.push(match);
  }
  const items = matches.map(({ item: { item }, segmentID }) => ({ id: item.id, version: item.version, segmentID }));
  const sourceIDs = [...new Set(matches.flatMap(m => m.item.item.sourceIDs))];
  return { matches, items, sourceIDs };
}

// Only the opening projection leaves this module. Retain the original
// delivery internally for visual masking and exact revision checks.
function resolveIndexedReading(index: Awaited<ReturnType<typeof readingIndex>>, choice: MaterialChoice, additional?: Addition,
  previewReading?: true) {
  const { matches, items, sourceIDs } = readingMatches(index,choice,additional);
  const { selectedRows } = packReadings(matches,true);
  return { delivery: projectedReading(selectedRows[0]!,"opening"), items, sourceIDs, additional,
    ...(previewReading && { book: selectedRows.map(row => projectedReading(row,"book")) }),
    companions: selectedRows.slice(1).map(row => ({ relation: row.match.relation!,
      segmentID: row.match.segmentID, delivery: projectedReading(row,"opening") })) };
}

// Never share this lazy index across transactions, owners or subjects.
// One read snapshot can validate all of the recent session pins.
export function readingResolver(tx: Transaction, owner: string, subject: string) {
  let index: ReturnType<typeof readingIndex> | undefined;
  return async (choice: MaterialChoice, additional?: Addition, previewReading?: true) =>
    resolveIndexedReading(await (index ??= readingIndex(tx,owner,subject)),choice,additional,previewReading);
}

export async function resolveReading(tx: Transaction, owner: string, subject: string, choice: MaterialChoice) {
  return readingResolver(tx,owner,subject)(choice);
}

export async function resolveLessonSources(tx: Transaction, owner: string, subject: string, goal: LearningObjective,
  sourceIDs: string[], pin?: SourcePin, criteria?: string[], skill?: MaterialChoice & { objectiveVersion: string }) {
  const proof = hash(goal);
  if (skill && (pin || sourceIDs.length || goal.reading || skill.objectiveVersion !== goal.version)) throw stale();
  if (pin && pin.proof !== proof) throw stale();
  const allowed = new Set(sourceIDs), citations = new Map<string,{ id: string; quote: string }[]>();
  if (goal.reading) {
    const { matches, items, sourceIDs: used } = readingMatches(await readingIndex(tx,owner,subject),goal.reading,goal.reading.additional);
    if ((pin && hash(pin.items) !== hash(items)) || (allowed.size && used.some(id => !allowed.has(id)))) throw stale();
    matches[0]!.criterionIDs = goal.criteria.map(c => c.id);
    // No synthetic lesson criterion creates new permission to quote.
    return { pin: { proof, items }, matches, mayQuote: (_ref: Evidence) => false };
  }
  for (const criterion of goal.criteria) for (const e of criterion.evidence) {
    if (allowed.size && !allowed.has(e.sourceID)) throw stale();
    const k = key(e.sourceID,e.segmentID);
    const quote = readingText(e.quote);
    if (quote) citations.set(k,[...citations.get(k) ?? [],{ id: criterion.id, quote }]);
  }
  // Recheck the originating link under the subject lock before committing.
  // An exercise can be linked to a skill without being a quotable reading.
  const catalog = await materialCatalog(tx,owner,subject,!skill);
  if (skill && !catalog.summaries.some(item => item.id === skill.id && item.version === skill.version &&
    item.editable && item.canDiscuss && item.objectives.some(o => o.id === goal.id && o.version === goal.version))) throw stale();
  const { mayQuote } = catalog;
  if (pin && !pin.items.length || !citations.size && !pin) return { pin: { proof, items: [] }, matches: [], mayQuote };
  const candidates = new Map(catalog.summaries.map(item => [item.id,item]));
  // For equal target and criterion coverage, keep the chosen passage
  // ahead of other files' examples. Preserve the first pin on reload.
  const preferred = skill?.id ?? pin?.items[0]?.id;
  const matches: (Match & { score: number })[] = [];
  for (const choice of pin?.items ?? catalog.summaries) {
    const item = candidates.get(choice.id);
    if (!item || item.version !== choice.version || !item.editable || !item.canDiscuss || item.task || item.hasCorrectionSource || isPrompt(item.role) ||
        item.sourceIDs.some(id => allowed.size && !allowed.has(id))) {
      if (pin) throw stale();
      continue;
    }
    if (!pin && !catalog.references(item.id,citations)) continue;
    const delivered = catalog.deliver({ items: [{ id: item.id, version: item.version }], sourceIDs: item.sourceIDs, intent: "tutor" })[0]!;
    if (delivered.help.length || !delivered.parts.every(safe)) {
      if (pin) throw stale();
      continue;
    }
    const witnesses = delivered.parts.flatMap(p => {
      if (!mayQuote(p) || p.context || p.concern || p.reading?.uncertainty || p.correction || p.label ||
          p.role === "context" && /[?？]\s*$/u.test(p.text)) return [];
      const cited = citations.get(key(p.sourceID,p.segmentID));
      return cited?.filter(e => readingText(p.text).includes(e.quote))
        .map(e => ({ sourceID:p.sourceID, segmentID:p.segmentID, id:e.id })) ?? [];
    });
    const criterionIDs = [...new Set(witnesses.map(e => e.id))];
    const focus = !pin && !criteria?.length ? sharedWitness(witnesses) :
      witnesses.find(e => criteria?.includes(e.id)) ?? witnesses[0];
    if (!focus) {
      if (pin) throw stale();
      continue;
    }
    const example = delivered.parts.some(p => p.role === "figure" || p.role === "example");
    const priority = !item.issue && preferred === item.id ? 5 : (example ? 3 : 0) + (item.issue ? 0 : 1);
    matches.push({ item: delivered, criterionIDs, witnesses, segmentID: focus.segmentID, exclusions: catalog.exclusions(item.id),
      score: (criterionIDs.some(id => criteria?.includes(id)) ? 200 : 0) + criterionIDs.length * 10 + priority });
  }
  matches.sort((a,b) => b.score - a.score);
  const selected = matches.slice(0,3);
  return { pin: pin ?? { proof, items: selected.map(({ item: { item }, segmentID }) => ({ id: item.id, version: item.version, segmentID })) },
    matches: selected, mayQuote };
}

// A goal can have several supporting lines. Later turns can change their
// ranking, so return the saved focus only if it is still a valid witness.
// This identifies the source of the goal, not what the teacher discussed.
export async function reviewPassage(tx: Transaction, owner: string, subject: string, goal: LearningObjective,
  sourceIDs: string[], pin?: SourcePin) {
  if (goal.reading || !pin?.items.length) return;
  try {
    const { matches } = await resolveLessonSources(tx,owner,subject,goal,sourceIDs,pin);
    for (const { id, version, segmentID } of pin.items) {
      const match = matches.find(m => m.item.item.id === id);
      const witness = match?.witnesses?.find(w => w.segmentID === segmentID);
      if (!match || !witness || match.item.item.issue) continue;
      const part = publicReading(match.item).parts.find(p =>
        !p.context && p.sourceID === witness.sourceID && p.segmentID === witness.segmentID);
      // Use whole, short passages. A table row or a diagram needs the
      // surrounding material to be intelligible on its own.
      if (!part || !["reading","account","reference","example"].includes(part.role) ||
          part.reading && !["body","given","equation"].includes(part.reading.role) ||
          part.text.length > 720) continue;
      return { id, version, sourceID:part.sourceID, segmentID:part.segmentID, page:part.page, text:part.text,
        ...(part.reading?.role === "equation" && { equation:true }) };
    }
  } catch (error) {
    // A material edit may withdraw the passage without invalidating the
    // curriculum. The saved conversation can still be reviewed.
    if (!(error instanceof DomainError) || error.code !== "TUTOR_STALE") throw error;
  }
}

// Decide which text fits once, independently of whether a converter
// succeeds. Study in the lesson, typed turns and Live use this same plan.
function packReadings(matches: Match[], direct: boolean) {
  const selectedRows = [];
  let remaining = readingBudget;
  // An explicit addition must fit in spare space. Never shrink or drop
  // any existing text, table or reserved image to make room for it.
  const fixed = matches.length - Number(matches.at(-1)?.relation === "added");
  for (const [index, match] of matches.entries()) {
    // Leave room for both sides of a comparison. Unused room rolls over.
    let budget = remaining - Math.max(0,fixed - index - 1) * 2100;
    // There is one image slot. Never fill it with a different example
    // when the learner's selected sketch is missing or withheld.
    const reading = publicReading(match.item);
    const target = index === 0 ? focalFigure(reading.parts,match.segmentID) : undefined;
    const reserve = imageReserve(target);
    const selected = { ...match, item: reading };
    let row = excerpt(selected,budget-reserve,target);
    if (match.relation === "added" && (!row || row.excerpt || row.parts.length !== reading.parts.length)) throw stale();
    // Optional companions must never displace a required source line.
    if (!row && !index && match.required?.size && budget < remaining) {
      budget = remaining;
      row = excerpt(selected,budget-reserve,target);
    }
    if (!row) {
      if (!index && direct) throw new DomainError("READING_TOO_LONG",readingLimit,409);
      continue;
    }
    const figure = target && row.parts.find(p => p.sourceID === target.sourceID && p.segmentID === target.segmentID);
    remaining -= bytes(row) + 1 + (figure ? reserve : 0);
    selectedRows.push({ match, reading, row, figure, reserve });
  }
  return { selectedRows, remaining };
}

// The opening and the book see the same passage boundaries as the teacher.
// An incomplete line is useful in the book but cannot be quoted as a claim.
function projectedReading({ reading, row, figure }: ReturnType<typeof packReadings>["selectedRows"][number],
  use: "opening" | "book") {
  const byID = new Map(reading.parts.map(p => [key(p.sourceID,p.segmentID),p]));
  const parts: (MaterialPart & { excerpt?: true; textOnly?: true })[] = [];
  for (const part of row.parts) {
    const original = byID.get(key(part.sourceID,part.segmentID))!;
    const { reading: details, focus, ...rest } = original;
    const clipped = original.text !== part.text;
    const projected: MaterialPart = { ...rest, text: part.text };
    if (details) {
      const { cells: _cells, ...structure } = details;
      projected.reading = part.cells ? { ...structure, cells:part.cells } : structure;
    }
    if (original.correction) projected.correction = part.text;
    if (use === "opening" && !clipped && focus) projected.focus = focus;
    parts.push({ ...projected, ...(clipped && { excerpt:true }),
      ...(details?.role === "figure" && part !== figure && { textOnly:true }) });
  }
  return { ...reading, parts, relation: row.relation, excerpt: row.excerpt };
}

export async function lessonReadings(tx: Transaction, owner: string, subject: string, goal: LearningObjective,
  pin: SourcePin, options: {choices?: "1" | undefined; preview?: string | undefined}) {
  if (!goal.reading || pin.proof !== hash(goal) || goal.version !== hash(pin.items)) throw stale();
  const index = await readingIndex(tx,owner,subject);
  const current = readingMatches(index,goal.reading,goal.reading.additional);
  if (hash(current.items) !== goal.version) throw stale();
  const { selectedRows, remaining } = packReadings(current.matches,true);
  const items = selectedRows.map(row => projectedReading(row,"book"));
  if (!options.choices && !options.preview) return { items };
  const allowed = !goal.reading.additional && goal.reading.kind !== "question"
    ? readingOptions(index.catalog,current.matches,remaining) : undefined;
  if (options.preview) {
    const offered = index.byID.get(options.preview);
    const extra = allowed && offered && allowed(offered);
    if (!extra) throw additionUnavailable();
    const [row] = packReadings([extra],true).selectedRows;
    return { items, preview:projectedReading(row!,"book") };
  }
  return { items, choices: allowed ? index.catalog.summaries.filter(allowed).map(({id,version}) => ({id,version})) : [] };
}

export const additionUnavailable = () =>
  new DomainError("READING_UNAVAILABLE","This reading cannot be added. Check the available readings and try again.",409);

export async function lessonSources(db: Database, owner: string, subject: string, goal: LearningObjective, sourceIDs: string[],
  signal: AbortSignal, pin?: SourcePin, criteria?: string[]): Promise<LessonInput> {
  const resolved = await db.transaction(tx => resolveLessonSources(tx,owner,subject,goal,sourceIDs,pin,criteria),
    { isolationLevel: "repeatable read", accessMode: "read only" });
  if (!resolved.matches.length) return { pin: resolved.pin, mayQuote: resolved.mayQuote };
  const { selectedRows, remaining } = packReadings(resolved.matches,!!goal.reading);
  const readings = selectedRows.map(s => s.row);
  let image: Buffer | undefined;
  for (const { match, row, figure, reserve } of selectedRows) {
    if (figure) {
      // Additional visual metadata can use spare space, never displace
      // already selected text, and cannot change the active reading list.
      const budget = bytes(row) + reserve + remaining;
      const visual = await lessonVisual(db,owner,subject,match.item,figure.segmentID,signal,undefined,match.exclusions);
      signal.throwIfAborted();
      // Check even when the converter supplied no image. A revision
      // during that wait can invalidate the accompanying text as well.
      await db.transaction(tx => resolveLessonSources(tx,owner,subject,goal,sourceIDs,resolved.pin,criteria),
        { isolationLevel: "repeatable read", accessMode: "read only" });
      if (visual && visual.sourceID === figure.sourceID && visual.segmentID === figure.segmentID) {
        if ("jpeg" in visual) {
          image = visual.jpeg;
          Object.assign(row,{ imageSegmentID: visual.segmentID });
          Object.assign(figure,{ image: true, ...(figure.turn && { imageTurnApplied: figure.turn }),
            ...(visual.partial && { partialImage: true, imageRegion: visual.region }) });
          if (visual.clippedLabels?.length) {
            const clipped = new Set(visual.clippedLabels);
            let room = budget - bytes(row);
            for (const p of row.parts) {
              if (p.sourceID !== visual.sourceID || !clipped.has(p.segmentID)) continue;
              room -= bytes({ mayBeClipped: true });
              if (room >= 0) Object.assign(p,{ mayBeClipped: true });
            }
          }
        } else {
          const diagram = { verbatim: false, machineInterpretation: visual.machineInterpretation };
          if (bytes(row) + bytes(diagram) + 32 <= budget) Object.assign(figure,{ diagram });
        }
      }
    }
  }
  return { pin: resolved.pin, mayQuote: resolved.mayQuote, evidence: { objectiveID: goal.id, objectiveVersion: goal.version,
    proof: resolved.pin.proof, readings: asJSON(readings) }, ...(image && { image }) };
}
