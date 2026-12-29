import { and, eq, inArray, or } from "drizzle-orm";
import type { MaterialDelivery, MaterialPart } from "@knowledge/contracts";
import { DomainError, hash, requireValue } from "./core.js";
import type { Database, Transaction } from "./database.js";
import { FileStore } from "./files.js";
import { render } from "./document-vision.js";
import { inseparable, isPrompt, visibility } from "./material-reading.js";
import { readingPagesSchema } from "./reading-pages.js";
import { passages, sources } from "./schema.js";

type Box = [number, number, number, number];
export type Exclusion = Pick<MaterialPart, "sourceID" | "segmentID" | "page" | "visibility"> &
  { region: number[] | undefined; uncertain: boolean };
function rectangle(r?: number[]): r is Box {
  return r?.length === 4 && r.every(v => Number.isInteger(v) && v >= 0 && v <= 1000) && r[0]! < r[2]! && r[1]! < r[3]!;
}
const entirePage = ([left,top,right,bottom]: Box) => left === 0 && top === 0 && right === 1000 && bottom === 1000;

// Copies may share bytes but never a page selection. Use the reading's
// own physical page numbers both for list hints and on each render check.
type PageSource = Pick<typeof sources.$inferSelect, "kind" | "readingPages">;
function permitsPage(source: PageSource | undefined, page: number) {
  if (!source || !Number.isSafeInteger(page) || page < 1) return false;
  const range = source.readingPages;
  if (range == null) return source.kind === "pdf" || source.kind === "images";
  return source.kind === "pdf" && readingPagesSchema.safeParse(range).success &&
    page >= range.first && page <= range.last;
}

// A circled choice can be inside an otherwise perfectly located figure.
// Descriptions can veto pixels, never authorize them. Also check the
// original marks, which aren't present in the filtered Tutor delivery.
const marked = /\b(?:answers?|correct|solutions?|responses?|key|hint|student|work|learner|attempt|filled|circled|selected|checked|crossed out|marked (?:choice|option)|facit|svar(?:et)?|inringat|antwort|respuesta|réponse)\b/iu;
function markedVisual(reading?: MaterialPart["reading"] | null) {
  return !!(reading && (marked.test(reading.diagram ?? "") || marked.test(reading.marks ?? "")));
}
function safe(p: MaterialPart) {
  return p.visibility === "open" && visibility(p.role) === "open" && !p.addition && !p.correction && !p.reading?.marks && !markedVisual(p.reading) &&
    !["response","deleted","solution","annotation","blank"].includes(p.reading?.role ?? "") &&
    !isPrompt(p.role) && !inseparable(p);
}

// Separate adjacent sketches only when one straight cut removes the
// entire guarded overlap and leaves at least four fifths of the figure.
// The ordinary page checks still apply to every row against this inset.
function inset([l,t,r,b]: Box, [x,y,right,bottom]: Box): Box | undefined {
  if (x >= r+8 || right <= l-8 || y >= b+8 || bottom <= t-8) return;
  const cuts: Box[] = [[l,t,x-8,b],[right+8,t,r,b],[l,t,r,y-8],[l,bottom+8,r,b]];
  const area = ([left,top,right,bottom]: Box) => (right-left)*(bottom-top);
  return cuts.filter(rectangle).sort((a,b) => area(b)-area(a)).find(box => area(box) >= (r-l)*(b-t)*0.8);
}

// Page coordinates refer to the displayed original, before rotating for
// reading. Crop inward and mask outward. Unlocated or overlapping private
// content must never turn a region request into permission for a page.
export async function materialVisual(db: Database, owner: string, subject: string, item: MaterialDelivery,
  segmentID: string | undefined, signal: AbortSignal, exclusions?: Exclusion[]) {
  const result = await checkedRender(() => selectVisual(db,owner,subject,item,segmentID,"material",exclusions),signal,render);
  return result && "jpeg" in result ? result : undefined;
}

export async function lessonVisual(db: Database, owner: string, subject: string, item: MaterialDelivery,
  segmentID: string | undefined, signal: AbortSignal, renderPage = render, exclusions?: Exclusion[]) {
  return checkedRender(() => selectVisual(db,owner,subject,item,segmentID,"lesson",exclusions),signal,renderPage);
}

type Selection = NonNullable<Awaited<ReturnType<typeof selectVisual>>>;
function pageProof({ source, sourceID, page, rows }: Selection) {
  return hash([sourceID, page, source.readingPages ?? null, source.storageKey, source.digest, source.photos, source.kind,
    rows.toSorted((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)]);
}

// Rendering can outlive a snapshot. Recheck the page immediately after
// decoding. Callers independently re-resolve the approved edition.
async function checkedRender(select: () => Promise<Selection | undefined>, signal: AbortSignal, renderPage: typeof render) {
  const selected = await select();
  if (!selected) return;
  const proof = pageProof(selected);
  const result = await renderVisual(selected, signal, renderPage);
  if (!result) return;
  signal.throwIfAborted();
  const current = await select();
  return current && proof === pageProof(current) ? result : undefined;
}

// Resolve the exact page and its exclusions in one snapshot. The caller
// releases the transaction before reading bytes, then checks a fresh
// snapshot against the same source and every passage on the page.
export async function figurePreview(tx: Transaction, owner: string, subject: string, item: MaterialDelivery,
  sourceID: string, segmentID: string, exclusions?: Exclusion[]) {
  const selected = await selectVisual(tx,owner,subject,item,segmentID,"preview",exclusions);
  if (!selected || selected.sourceID !== sourceID || selected.p.segmentID !== segmentID) return;
  return { proof: pageProof(selected), async crop(signal: AbortSignal, renderPage = render) {
    const result = await renderVisual(selected,signal,renderPage);
    if (result && "jpeg" in result && result.jpeg.length <= 2 * 1024 * 1024)
      return { jpeg: result.jpeg.toString("base64"), partial: !!result.partial,
        ...(result.clippedLabels?.length && { clippedLabels: result.clippedLabels }) };
  } };
}

function candidate(item: MaterialDelivery,
  segmentID: string | undefined, intent: "material" | "lesson" | "preview", exclusions: Exclusion[] = []) {
  if (item.item.task || isPrompt(item.item.role) || item.parts.some(p =>
      inseparable(p) || isPrompt(p.role) || p.reading?.role === "question") ||
      exclusions.some(e => e.visibility !== "answer" || e.uncertain)) return;
  // A worked example can have a separate solution below its drawing.
  // A protected sibling never authorizes a full page, a description,
  // a prompt, or any of the example's other visible equations as pixels.
  const guarded = item.help.length > 0 || exclusions.length > 0;
  if (guarded && (item.item.role !== "example" || !exclusions.length || intent === "material")) return;
  const candidates = item.parts.filter(p => p.page && safe(p) &&
    (p.role === "figure" || p.role === "original" || p.reading?.method === "vision"));
  const focus = item.parts.find(q => q.segmentID === segmentID && !q.context);
  const targetID = focus?.label ? focus.reading?.parentID : segmentID;
  const p = segmentID ? candidates.find(q => q.segmentID === targetID && !q.context) :
    candidates.find(q => q.role === "figure") ?? candidates[0];
  if (!p?.page || p.concern || p.reading?.uncertainty) return;
  return { p, page: p.page, sourceID: p.sourceID, item, intent, guarded, exclusions };
}

type Candidate = NonNullable<ReturnType<typeof candidate>>;
type PageRow = Pick<typeof passages.$inferSelect, "id" | "text" | "reading">;
const pageFields = { id: passages.id, text: passages.text, reading: passages.reading };
function checkPage({ p, page, sourceID, item, intent, guarded, exclusions }: Candidate, rows: PageRow[]) {
  // For a standalone preview, a neighboring passage in the same item
  // has no pixel permission. Only include the sketch and its own labels.
  const available = new Map(item.parts.filter(q => q.sourceID === sourceID && q.page === page && safe(q))
    .map(q => [q.segmentID,q]));
  const inSketch = (q: MaterialPart) => p.role !== "figure" || q === p ||
    !q.context && q.reading?.parentID === p.segmentID && q.reading.role === "body" &&
    !q.concern && !q.reading.uncertainty;
  const byID = new Map(rows.map(row => [row.id, row]));
  if (!byID.has(p.segmentID) || rows.some(row => markedVisual(row.reading) ||
      row.reading?.role === "response" || row.reading?.role === "deleted")) return;
  // A drawing nested in an answer space or response is protected even
  // if the reader put its pixels outside the parent's reported box.
  if (p.reading?.method === "vision") {
    const seen = new Set([p.segmentID]);
    for (let id = p.reading.parentID; id;) {
      const ancestor = byID.get(id);
      if (!ancestor?.reading || seen.has(id) || ["response","solution","deleted","annotation","blank","question"].includes(ancestor.reading.role) ||
          inseparable({ ...p, text: ancestor.text, reading: ancestor.reading })) return;
      seen.add(id);
      id = ancestor.reading.parentID;
    }
  }
  const denied: Box[] = [];
  const region = p.reading?.region;
  // Unrecognized margins can contain personal details even on a page
  // with only one detected figure. All visual paths require a crop.
  if (!rectangle(region) || entirePage(region)) return;
  const protectedIDs = new Set<string>();
  if (guarded) {
    for (const excluded of exclusions) {
      if (excluded.sourceID !== sourceID || !excluded.page) return;
      if (excluded.page !== page) continue;
      const row = byID.get(excluded.segmentID);
      if (!row || row.reading?.uncertainty || row.reading?.marks || available.has(row.id) || !rectangle(excluded.region) ||
          excluded.region.join() !== row.reading?.region?.join()) return;
      protectedIDs.add(row.id);
    }
  }
  let box = region, neighbor: string | undefined;
  const turn = intent === "material" ? 0 : p.reading?.turn ?? 0;
  if (intent !== "material") {
    if (p.role !== "figure" || ![0,90,180,270].includes(turn)) return;
    const present = new Set(rows.map(row => row.id));
    if (item.parts.some(q => q.sourceID === sourceID && q.page === page && !present.has(q.segmentID))) return;
    for (const row of rows) {
      if (row.reading?.turn != null && row.reading.turn !== turn) return;
      if (row.id === p.segmentID || protectedIDs.has(row.id) || row.reading?.role !== "figure" || !rectangle(row.reading.region)) continue;
      const cut = inset(region,row.reading.region);
      if (cut) {
        if (box !== region) return;
        box = cut;
        neighbor = row.id;
      }
    }
  }
  const clippedLabels: string[] = [];
  let complete = !guarded, pixels = true;
  for (const row of rows) {
    const part = row.reading?.marks ? undefined : available.get(row.id);
    const { links: _links, ...original } = row.reading ?? {};
    if (row.id === p.segmentID && !part) return;
    if (part) {
      if (part.text !== row.text || hash(part.reading ?? {}) !== hash(original)) return;
      if (inSketch(part)) {
        // The approved transcript can include a label where a neighboring
        // question forced the crop inward. Report only public locators.
        // Estimated boxes are not evidence of exactly which ink survived.
        const label = part.reading?.region;
        if (p.role === "figure" && part !== p && box !== region && rectangle(label) &&
            part.text.trim().length <= 18 && part.text.trim().split(/\s+/u).length <= 3 &&
            (label[0] < box[0] || label[1] < box[1] || label[2] > box[2] || label[3] > box[3]))
          clippedLabels.push(part.segmentID);
        continue;
      }
    } else complete = false;
    if (!rectangle(row.reading?.region)) {
      if (!part || intent !== "lesson") return;
      pixels = false;
      continue;
    }
    const [x,y,r,b] = row.reading.region;
    // Only the neighboring drawing and its caption lines may benefit
    // from the cut. Check all other exclusions against the full outline.
    const adjacent = neighbor && !protectedIDs.has(row.id) &&
      (row.id === neighbor || row.reading.parentID === neighbor && row.reading.role === "body");
    const bounds = adjacent ? box : region;
    if (x >= bounds[2] + 8 || r <= bounds[0] - 8 || y >= bounds[3] + 8 || b <= bounds[1] - 8) continue;
    // A known label in the selected diagram may have locational markup.
    // Mask that rectangle as well. Never crop through work or another item.
    if (part || !item.parts.some(q => q.label && q.sourceID === sourceID && q.segmentID === row.id &&
        q.visibility === "open" && q.reading?.parentID === p.segmentID && q.text === row.text)) return;
    denied.push([x-8,y-8,r+8,b+8]);
  }
  return { p, page, sourceID, complete, pixels, denied, box, turn, region, rows, clippedLabels, issue: item.item.issue };
}

// Only a hint for choosing a reading. Check all requested pages within
// the same catalog snapshot without opening files. Never use these
// results to serve pixels. Each preview and lesson proves its own crop.
export async function previewCandidates(tx: Transaction, owner: string, subject: string,
  requests: { item: MaterialDelivery; sourceID: string; segmentID: string; exclusions: Exclusion[] }[],
  sourceMap: ReadonlyMap<string, PageSource>) {
  const pending: Candidate[] = [], eligible = new Set<string>();
  const key = (row: { sourceID: string; page: number | null }) => row.sourceID + "/" + row.page;
  for (const { item, sourceID, segmentID, exclusions } of requests) {
    const c = candidate(item,segmentID,"preview",exclusions);
    if (!c || c.sourceID !== sourceID || c.p.segmentID !== segmentID || c.p.role !== "figure" ||
        c.p.label || c.p.reading?.role !== "figure" || !permitsPage(sourceMap.get(sourceID),c.page)) continue;
    pending.push(c);
  }
  const byPage = Map.groupBy(pending,key);
  const pages = Array.from(byPage.values(),group => group[0]!);
  for (let i=0; i<pages.length; i+=128) {
    const batch = pages.slice(i,i+128);
    const bySource = Map.groupBy(batch,row => row.sourceID);
    const predicate = or(...Array.from(bySource, ([source, group]) =>
      and(eq(passages.sourceId,source),inArray(passages.page,group.map(row => row.page)))));
    const rows = await tx.select({ ...pageFields, sourceID: passages.sourceId, page: passages.page }).from(passages)
      .where(and(eq(passages.userId,owner),eq(passages.subjectId,subject),predicate));
    for (const [id,group] of Map.groupBy(rows,key)) {
      for (const c of byPage.get(id) ?? []) {
        if (checkPage(c,group)) eligible.add(c.item.item.id);
      }
    }
  }
  return eligible;
}

async function selectVisual(db: Database | Transaction, owner: string, subject: string, item: MaterialDelivery,
  segmentID: string | undefined, intent: "material" | "lesson" | "preview", exclusions: Exclusion[] = []) {
  const c = candidate(item,segmentID,intent,exclusions);
  if (!c) return;
  const { sourceID, page } = c;
  const rows = await db.select(pageFields).from(passages)
    .where(and(eq(passages.userId,owner),eq(passages.subjectId,subject),eq(passages.sourceId,sourceID),eq(passages.page,page)));
  const selection = checkPage(c,rows);
  if (!selection) return;
  const [source] = await db.select().from(sources).where(and(eq(sources.id,sourceID),eq(sources.userId,owner),
    eq(sources.subjectId,subject),eq(sources.archived,false),eq(sources.status,"ready")));
  if (!source || !permitsPage(source,page)) return;
  return { ...selection, source };
}

async function renderVisual(selected: Selection,
  signal: AbortSignal, renderPage: typeof render) {
  const { p, page, sourceID, source, complete, denied, box, turn, region, issue } = selected;
  signal.throwIfAborted();
  const bytes = await new FileStore().bytes(source);
  signal.throwIfAborted();
  const start = source.photos?.slice(0,page-1).reduce((n,photo) => n + photo.byteCount,0) ?? 0;
  const input = source.photos ? bytes.subarray(start,start + requireValue(source.photos[page-1]).byteCount) : bytes;
  // A description can't be cropped or redacted. Even a withheld row
  // outside the rectangle disqualifies it. Never substitute one for a
  // missing source, a changed edition or a denied visual.
  function fallback() {
    const diagram = p.reading?.diagram?.trim();
    if (!complete || p.role !== "figure" || !diagram || diagram.length > 800 || issue ||
        p.reading?.uncertainty || p.concern || inseparable({ ...p, text: diagram })) return;
    return { segmentID: p.segmentID, sourceID, page, machineInterpretation: diagram };
  }
  if (!selected.pixels) return fallback();
  let jpeg: Buffer;
  try {
    jpeg = await renderPage(input,page,source.kind === "pdf",signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainError && error.code === "UNREADABLE_PAGE") return fallback();
    throw error;
  }
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  // A converter may exit successfully with a damaged JPEG. A failed
  // decoder gets the same disclosure checks as a failed converter.
  const original = await loadImage(jpeg).catch(() => undefined);
  signal.throwIfAborted();
  if (!original) return fallback();
  const sx = original.width/1000, sy = original.height/1000;
  const x = Math.ceil(box[0]*sx), y = Math.ceil(box[1]*sy);
  const w = Math.floor(box[2]*sx)-x, h = Math.floor(box[3]*sy)-y;
  if (w < 8 || h < 8) return fallback();
  // Rotate the crop and its masks together. Coordinates in the reading
  // remain relative to the original page, including for sideways photos.
  const crop = turn === 90 || turn === 270 ? createCanvas(h,w) : createCanvas(w,h);
  const c = crop.getContext("2d");
  if (turn === 90) c.setTransform(0,1,-1,0,h,0);
  if (turn === 180) c.setTransform(-1,0,0,-1,w,h);
  if (turn === 270) c.setTransform(0,-1,1,0,0,w);
  c.drawImage(original,-x,-y);
  c.fillStyle = "white";
  for (const [l,t,r,b] of denied) c.fillRect(Math.floor(l*sx)-x,Math.floor(t*sy)-y,Math.ceil((r-l)*sx)+2,Math.ceil((b-t)*sy)+2);
  signal.throwIfAborted();
  return { jpeg: await crop.encode("jpeg",93), segmentID: p.segmentID, sourceID, page, region: box,
    partial: box !== region || denied.length > 0, clippedLabels: selected.clippedLabels };
}
