import type { Evidence, LearningObjective, MaterialChoice, MaterialDelivery, MaterialPart, MaterialScope, JSONObject } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import { readingText } from "./import-context.js";
import type { Database, Transaction } from "./database.js";
import { focalFigure, publicReading, readingFocus } from "./lesson-reading.js";
import { materialCatalog } from "./material-catalog.js";
import { containsTask, inseparable, isPrompt } from "./material-reading.js";
import { type Exclusion, lessonVisual } from "./material-visual.js";
import { asJSON } from "./structured.js";

// Store only the references on the lesson. Re-resolve the exact edition
// from active source records before each use, including a voice reconnect.
export type SourcePin = { revisionID?: string; proof: string; items: MaterialScope["items"] };
export type LessonInput = { pin: SourcePin; evidence?: JSONObject; image?: Buffer; mayQuote: (ref: Evidence) => boolean };
const stale = () => new DomainError("TUTOR_STALE", "The source for this lesson changed. Reopen it from the subject.", 409);
const key = (source: string, segment: string) => source + "/" + segment;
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

type Match = { item: MaterialDelivery; criterionIDs: string[]; segmentID: string; relation?: "compares" | "related";
  exclusions?: Exclusion[] };

async function readingIndex(tx: Transaction, owner: string, subject: string) {
  const catalog = await materialCatalog(tx,owner,subject,true);
  const byID = new Map(catalog.summaries.map(item => [item.id,item]));
  return { catalog, byID };
}

function readingMatches({ catalog, byID }: Awaited<ReturnType<typeof readingIndex>>, choice: MaterialChoice) {
  const select = (choice: MaterialChoice) => {
    const item = byID.get(choice.id);
    if (!item || item.version !== choice.version || !item.lesson ||
        choice.taskVersion != null && item.task?.version !== choice.taskVersion) return;
    const delivery = catalog.deliver({ items: [{ id: item.id, version: item.version }],
      sourceIDs: item.sourceIDs, intent: "tutor" })[0]!;
    const focus = readingFocus(delivery.parts, item.role, choice.segmentID);
    if (focus) return { item: delivery, segmentID: focus.segmentID, criterionIDs: [], exclusions: catalog.exclusions(item.id) };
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
      for (const p of other.item.parts) seen.add(key(p.sourceID,p.segmentID));
      matches.push({ ...other, relation });
    }
  }
  const items = matches.map(({ item: { item }, segmentID }) => ({ id: item.id, version: item.version, segmentID }));
  const sourceIDs = [...new Set(matches.flatMap(m => m.item.item.sourceIDs))];
  return { matches, items, sourceIDs };
}

// Only the opening projection leaves this module. Retain the original
// delivery internally for visual masking and exact revision checks.
function resolveIndexedReading(index: Awaited<ReturnType<typeof readingIndex>>, choice: MaterialChoice) {
  const { matches, items, sourceIDs } = readingMatches(index,choice);
  return { delivery: publicReading(matches[0]!.item), items, sourceIDs,
    companions: matches.slice(1).map(m => ({ relation: m.relation!, delivery: publicReading(m.item) })) };
}

// Never share this lazy index across transactions, owners or subjects.
// One read snapshot can validate all of the recent session pins.
export function readingResolver(tx: Transaction, owner: string, subject: string) {
  let index: ReturnType<typeof readingIndex> | undefined;
  return async (choice: MaterialChoice) =>
    resolveIndexedReading(await (index ??= readingIndex(tx,owner,subject)),choice);
}

export async function resolveReading(tx: Transaction, owner: string, subject: string, choice: MaterialChoice) {
  return readingResolver(tx,owner,subject)(choice);
}

export async function resolveLessonSources(tx: Transaction, owner: string, subject: string, goal: LearningObjective,
  sourceIDs: string[], pin?: SourcePin, criteria?: string[]) {
  const proof = hash(goal);
  if (pin && pin.proof !== proof) throw stale();
  const allowed = new Set(sourceIDs), citations = new Map<string,{ id: string; quote: string }[]>();
  if (goal.reading) {
    const { matches, items, sourceIDs: used } = readingMatches(await readingIndex(tx,owner,subject),goal.reading);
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
  const catalog = await materialCatalog(tx,owner,subject,true);
  const { mayQuote } = catalog;
  if (pin && !pin.items.length || !citations.size && !pin) return { pin: { proof, items: [] }, matches: [], mayQuote };
  const candidates = new Map(catalog.summaries.map(item => [item.id,item]));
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
      return cited?.filter(e => readingText(p.text).includes(e.quote)).map(e => ({ segmentID:p.segmentID, id:e.id })) ?? [];
    });
    const criterionIDs = [...new Set(witnesses.map(e => e.id))];
    const focus = witnesses.find(e => criteria?.includes(e.id)) ?? witnesses[0];
    if (!focus) {
      if (pin) throw stale();
      continue;
    }
    matches.push({ item: delivered, criterionIDs, segmentID: focus.segmentID, exclusions: catalog.exclusions(item.id),
      score: (criterionIDs.some(id => criteria?.includes(id)) ? 100 : 0) + criterionIDs.length * 5 +
        (delivered.parts.some(p => p.role === "figure" || p.role === "example") ? 3 : 0) + (item.issue ? 0 : 1) });
  }
  matches.sort((a,b) => b.score - a.score);
  const selected = matches.slice(0,3);
  return { pin: pin ?? { proof, items: selected.map(({ item: { item }, segmentID }) => ({ id: item.id, version: item.version, segmentID })) },
    matches: selected, mayQuote };
}

export async function lessonSources(db: Database, owner: string, subject: string, goal: LearningObjective, sourceIDs: string[],
  signal: AbortSignal, pin?: SourcePin, criteria?: string[]): Promise<LessonInput> {
  const resolved = await db.transaction(tx => resolveLessonSources(tx,owner,subject,goal,sourceIDs,pin,criteria),
    { isolationLevel: "repeatable read", accessMode: "read only" });
  if (!resolved.matches.length) return { pin: resolved.pin, mayQuote: resolved.mayQuote };
  const readings = [];
  let remaining = 9900, image: Buffer | undefined;
  for (const [index, match] of resolved.matches.entries()) {
    // Leave room for both sides of a comparison. Unused room rolls over.
    const budget = remaining - (resolved.matches.length - index - 1) * 2100;
    // There is one image slot. Never fill it with a different example
    // when the learner's selected sketch is missing or withheld.
    const reading = publicReading(match.item);
    const target = index === 0 ? focalFigure(reading.parts,match.segmentID) : undefined;
    const reserve = target ? bytes({ imageSegmentID: target.segmentID, image: true, partialImage: true,
      imageRegion: [1000,1000,1000,1000], imageTurnApplied: 270 }) : 0;
    const row = excerpt({ ...match, item: reading },budget-reserve,target);
    if (!row) {
      if (!index && goal.reading) throw stale();
      continue;
    }
    const figure = target && row.parts.find(p => p.sourceID === target.sourceID && p.segmentID === target.segmentID);
    if (figure) {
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
    remaining -= bytes(row) + 1;
    readings.push(row);
  }
  return { pin: resolved.pin, mayQuote: resolved.mayQuote, evidence: { objectiveID: goal.id, objectiveVersion: goal.version,
    proof: resolved.pin.proof, readings: asJSON(readings) }, ...(image && { image }) };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
function project(p: MaterialPart) {
  return { sourceID: p.sourceID, segmentID: p.segmentID, page: p.page, region: p.reading?.region,
    method: p.reading?.method, structure: p.reading?.role, parentID: p.reading?.parentID, turn: p.reading?.turn,
    role: p.role, text: p.text, ...(p.correction && { origin: "learner correction", verbatim: false }),
    ...(p.correctionFrom && { basedOn: { sourceID:p.correctionFrom.sourceID, segmentID:p.correctionFrom.segmentID } }),
    uncertainty: p.concern, context: p.context, author: p.contextAuthor, label: p.label, cells: p.reading?.cells };
}

// Limit encoded bytes, not JS characters. Include the selected passage,
// its parent (especially the column header) and local context in source
// order. Never present a shortened line as a complete quotation.
function excerpt({ item: { item, parts }, criterionIDs, segmentID, relation }: Match, budget: number, figure?: MaterialPart) {
  const focus = parts.findIndex(p => p.segmentID === segmentID && !p.context);
  if (focus < 0) return;
  const row = { id: item.id, version: item.version, title: item.title, role: item.role, author: item.author,
    criterionIDs, segmentID, relation, issue: item.issue, parts: [] as ReturnType<typeof project>[], excerpt: false };
  let room = budget - bytes(row);
  // Don't clip a long line or drop its original cells when the complete
  // selection fits. Stop measuring once it is known to need an excerpt.
  let measured = 0;
  for (const p of parts) {
    const part = project(p);
    measured += bytes(part) + 1;
    if (measured > room) break;
    row.parts.push(part);
  }
  if (row.parts.length === parts.length) return row;
  if (item.hasCorrectionSource) return;
  row.parts = [];
  const byID = new Map(parts.map((p,i) => [key(p.sourceID,p.segmentID),i]));
  const selected = new Map<number,ReturnType<typeof project>>();
  const parent = (p: MaterialPart) => p.reading?.parentID ? byID.get(key(p.sourceID,p.reading.parentID)) : undefined;
  function take(i: number, limit = room) {
    if (selected.has(i)) return;
    const p = parts[i]!;
    const header = parent(p);
    if (p.reading?.role === "row" && header != null && !selected.has(header)) return;
    const part = project(p);
    let cost = bytes(part) + 1;
    if (cost > limit) {
      // A very wide table can still be read from its original line.
      part.cells = undefined;
      cost = bytes(part) + 1;
      if (cost > limit) {
        part.text = "";
        Object.assign(part,{ excerpt: true });
        const available = limit - bytes(part) - 1;
        if (available < 64) return;
        let text = p.text.slice(0,available);
        while (bytes(text) > available) text = text.slice(0,Math.floor(text.length * 0.9));
        part.text = text.replace(/[\uD800-\uDBFF]$/u,"");
        cost = bytes(part) + 1;
      }
      row.excerpt = true;
    }
    selected.set(i,part);
    room -= cost;
  }
  const ancestor = parent(parts[focus]!);
  if (ancestor != null) take(ancestor,Math.floor(room * 0.45));
  take(focus,parts.length > 1 ? Math.floor(room * 0.7) : room);
  if (!selected.has(focus)) return;
  if (figure) {
    const index = parts.indexOf(figure);
    take(index);
    // Handwritten labels are often ordinary body lines nested under
    // the sketch. Keep them with it even if a crop trims an edge.
    if (selected.has(index)) for (const [i,p] of parts.entries()) {
      if (parent(p) === index) take(i);
    }
  }
  for (const [i,p] of parts.entries()) {
    if (room < 100) break;
    if (p.reading?.role === "table" || p.reading?.role === "heading" || p.role === "figure") take(i);
  }
  for (let d=1; d<parts.length && room>100; d++) {
    if (focus >= d) take(focus-d);
    if (focus+d < parts.length) take(focus+d);
  }
  row.parts = [...selected].sort(([a],[b]) => a-b).map(([,p]) => p);
  row.excerpt ||= row.parts.length < parts.length;
  return row;
}
