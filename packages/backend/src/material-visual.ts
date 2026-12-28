import { and, eq } from "drizzle-orm";
import type { MaterialDelivery, MaterialPart } from "@knowledge/contracts";
import { hash, requireValue } from "./core.js";
import type { Database } from "./database.js";
import { FileStore } from "./files.js";
import { render } from "./document-vision.js";
import { inseparable, isPrompt } from "./material-reading.js";
import { passages, sources } from "./schema.js";

type Box = [number, number, number, number];
function rectangle(r?: number[]): r is Box {
  return r?.length === 4 && r.every(v => Number.isInteger(v) && v >= 0 && v <= 1000) && r[0]! < r[2]! && r[1]! < r[3]!;
}
function safe(p: MaterialPart) {
  return p.visibility === "open" && !p.addition && !p.correction && !p.reading?.marks &&
    !["response","deleted","solution","annotation","blank"].includes(p.reading?.role ?? "") &&
    !isPrompt(p.role) && !inseparable(p);
}

// Page coordinates refer to the displayed original, before rotating for
// reading. Crop inward and mask outward. Unlocated or overlapping private
// content must never turn a region request into permission for a page.
export async function materialVisual(db: Database, owner: string, subject: string, item: MaterialDelivery,
  segmentID: string | undefined, signal: AbortSignal) {
  if (item.help.length || item.item.task || isPrompt(item.item.role) || item.parts.some(inseparable)) return;
  const candidates = item.parts.filter(p => p.page && safe(p) &&
    (p.role === "figure" || p.role === "original" || p.reading?.method === "vision"));
  const focus = item.parts.find(q => q.segmentID === segmentID && !q.context);
  const targetID = focus?.label ? focus.reading?.parentID : segmentID;
  const p = segmentID ? candidates.find(q => q.segmentID === targetID && !q.context) :
    candidates.find(q => q.role === "figure") ?? candidates[0];
  if (!p?.page) return;
  const page = p.page, sourceID = p.sourceID;
  const available = new Map(item.parts.filter(q => q.sourceID === sourceID && q.page === page && safe(q)).map(q => [q.segmentID,q]));
  const rows = await db.select({ id: passages.id, text: passages.text, reading: passages.reading }).from(passages)
    .where(and(eq(passages.userId,owner),eq(passages.subjectId,subject),eq(passages.sourceId,sourceID),eq(passages.page,page)));
  if (!rows.some(row => row.id === p.segmentID)) return;
  const denied: Box[] = [];
  const box = p.reading?.region;
  for (const row of rows) {
    const part = row.reading?.marks ? undefined : available.get(row.id);
    const { links: _links, ...original } = row.reading ?? {};
    if (row.id === p.segmentID && !part) return;
    if (part && part.text === row.text && hash(part.reading ?? {}) === hash(original)) continue;
    if (part || !rectangle(box) || !rectangle(row.reading?.region)) return;
    const [x,y,r,b] = row.reading.region;
    if (x >= box[2] + 8 || r <= box[0] - 8 || y >= box[3] + 8 || b <= box[1] - 8) continue;
    // A known label in the selected diagram may have locational markup.
    // Mask that rectangle as well. Never crop through work or another item.
    if (!item.parts.some(q => q.label && q.sourceID === sourceID && q.segmentID === row.id &&
        q.visibility === "open" && q.reading?.parentID === p.segmentID && q.text === row.text)) return;
    denied.push([x-8,y-8,r+8,b+8]);
  }
  const [source] = await db.select().from(sources).where(and(eq(sources.id,sourceID),eq(sources.userId,owner),
    eq(sources.subjectId,subject),eq(sources.archived,false),eq(sources.status,"ready")));
  if (!source || (source.kind !== "images" && source.kind !== "pdf")) return;
  const bytes = await new FileStore().bytes(source.storageKey);
  const start = source.photos?.slice(0,page-1).reduce((n,photo) => n + photo.byteCount,0) ?? 0;
  const input = source.photos ? bytes.subarray(start,start + requireValue(source.photos[page-1]).byteCount) : bytes;
  const jpeg = await render(input,page,source.kind === "pdf",signal);
  if (!rectangle(box)) return { jpeg, segmentID: p.segmentID, sourceID, page };
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const original = await loadImage(jpeg);
  const sx = original.width/1000, sy = original.height/1000;
  const x = Math.ceil(box[0]*sx), y = Math.ceil(box[1]*sy);
  const w = Math.floor(box[2]*sx)-x, h = Math.floor(box[3]*sy)-y;
  if (w < 8 || h < 8) return;
  const crop = createCanvas(w,h), c = crop.getContext("2d");
  c.drawImage(original,-x,-y);
  c.fillStyle = "white";
  for (const [l,t,r,b] of denied) c.fillRect(Math.floor(l*sx)-x,Math.floor(t*sy)-y,Math.ceil((r-l)*sx)+2,Math.ceil((b-t)*sy)+2);
  signal.throwIfAborted();
  return { jpeg: await crop.encode("jpeg",93), segmentID: p.segmentID, sourceID, page, region: box };
}
