import type { Evidence, LearningObjective, MaterialDelivery, MaterialPart, MaterialScope, JSONObject } from "@knowledge/contracts";
import { DomainError, hash } from "./core.js";
import { readingText } from "./import-context.js";
import type { Database, Transaction } from "./database.js";
import { materialCatalog } from "./material-catalog.js";
import { inseparable, isPrompt } from "./material-reading.js";
import { materialVisual } from "./material-visual.js";
import { asJSON } from "./structured.js";

// Store only the references on the lesson. Re-resolve the exact edition
// from active source records before each use, including a voice reconnect.
export type SourcePin = { proof: string; items: MaterialScope["items"] };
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

export async function resolveLessonSources(tx: Transaction, owner: string, subject: string, goal: LearningObjective,
  sourceIDs: string[], pin?: SourcePin, criteria?: string[]) {
  const proof = hash(goal);
  if (pin && pin.proof !== proof) throw stale();
  const allowed = new Set(sourceIDs), citations = new Map<string,{ id: string; quote: string }[]>();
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
  const matches: { item: MaterialDelivery; criterionIDs: string[]; segmentID: string; score: number }[] = [];
  for (const choice of pin?.items ?? catalog.summaries) {
    const item = candidates.get(choice.id);
    if (!item || item.version !== choice.version || (!item.editable && !item.memberIDs) || !item.canDiscuss || item.task || isPrompt(item.role) ||
        item.sourceIDs.some(id => allowed.size && !allowed.has(id))) {
      if (pin) throw stale();
      continue;
    }
    if (!pin && (item.collectionIDs?.length || !catalog.references(item.id,citations))) continue;
    const delivered = catalog.deliver({ items: [{ id: item.id, version: item.version }], sourceIDs: item.sourceIDs, intent: "tutor" })[0]!;
    if (delivered.help.length || !delivered.parts.every(safe)) {
      if (pin) throw stale();
      continue;
    }
    const witnesses = delivered.parts.flatMap(p => {
      if (p.context || p.concern || p.reading?.uncertainty || p.correction || p.label ||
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
    matches.push({ item: delivered, criterionIDs, segmentID: focus.segmentID,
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
  let size = 0, image: Buffer | undefined;
  for (const { item: delivery, criterionIDs, segmentID } of resolved.matches) {
    const { item, parts } = delivery;
    const project = (p: MaterialPart) => ({ sourceID: p.sourceID, segmentID: p.segmentID, page: p.page,
      region: p.reading?.region, role: p.role, text: p.text, correction: p.correction, uncertainty: p.concern ?? p.reading?.uncertainty,
      context: p.context, author: p.contextAuthor, label: p.label, cells: p.reading?.cells });
    const row = { id: item.id, version: item.version, title: item.title, author: item.author, criterionIDs, segmentID,
      issue: item.issue, parts: parts.map(project), excerpt: false };
    const bytes = Buffer.byteLength(JSON.stringify(row));
    if (size + bytes > 10500) {
      if (size) break;
      const i = parts.findIndex(p => p.segmentID === segmentID && !p.context);
      row.parts = parts.slice(Math.max(0,i-1),i+2).map(project);
      row.excerpt = true;
    }
    size += Buffer.byteLength(JSON.stringify(row));
    readings.push(row);
    if (!image && !row.excerpt && parts.some(p => p.role === "figure")) {
      const visual = await materialVisual(db,owner,subject,delivery,undefined,signal);
      if (visual) {
        image = visual.jpeg;
        Object.assign(row,{ imageSegmentID: visual.segmentID });
      }
    }
  }
  return { pin: resolved.pin, mayQuote: resolved.mayQuote, evidence: { objectiveID: goal.id, objectiveVersion: goal.version,
    proof: resolved.pin.proof, readings: asJSON(readings) }, ...(image && { image }) };
}
